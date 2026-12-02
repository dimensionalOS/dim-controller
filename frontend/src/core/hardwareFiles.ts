// Each dimos HardwareModule's own USD and assets (dimos/core/hardware_module.py), one model per module namespace, found from tf with no polling
// A new frame `a/b/link` asks root.usda on a/b, a and the top level's hardware_file_request; every answer comes on **/hardware_file_response
// root.usda is asked for at start and on reconnect, and comes with every announcement; any other file only when the cache lacks the sha256 its USD declares
// A request is a std_msgs.String naming the uri; an answer is dimos's files.File (decodeMeshFile's layout), its data empty when the module can't provide the file
import type * as THREE from "three"
import { decodeMeshFile, meshGeometry, meshTextures, meshUris, type TfTree } from "dimos-react/three"
import type { Kinematics } from "./robotDescription.ts"
import { Store } from "./store.ts"
import { type Connection, dimosKey, Priority, type Publisher } from "./transport.ts"
import { encode } from "./lcm/lcm.ts"
import { cachedBytes, storeBytes } from "./hardwareCache.ts"
import { framesFromPrimPaths, reachedBy, rebaseLayer, usdDeclaredHashes, usdNamedFrames, usdParser, usdPrimPaths } from "./usd.ts"
import { imageTexture, isImage } from "./imageTexture.ts"
import { meshLog } from "./meshCache.ts"
import { stripFrame } from "./namespace.ts"
import type { RobotDescription } from "./robotDescription.ts"
import type { TfGraph } from "./tf.ts"

export const FILE_TYPE = "files.File"
const REQUEST_TYPE = "std_msgs.String"

/** one answer: the file's uri relative to its module, and its bytes (empty: the module can't provide it) */
interface HardwareFile {
    uri: string
    data: Uint8Array
}

/** the name every HardwareModule serves its USD as */
export const HARDWARE_USD = "root.usda"
/** every module's answers, at any depth (zenoh's `**` also matches none: the top level's) */
export const HARDWARE_RESPONSES = dimosKey("/**/hardware_file_response", FILE_TYPE)
/** the layer list's one entry for all modules (the top level's response topic, listed whether or not it exists) */
export const HARDWARE_TOPIC = dimosKey("/hardware_file_response", FILE_TYPE)

/** where the module in `namespace` takes requests ("" = the top level) */
export const requestKey = (namespace: string) => dimosKey(`${namespace}/hardware_file_request`, REQUEST_TYPE)

/** `dimos/go2/lidar/hardware_file_response/files.File` → go2/lidar, the top level's → "", anything else → null */
export function namespaceOfKey(key: string): string | null {
    const match = key.match(/^dimos\/(?:(.+)\/)?hardware_file_response\/files\.File$/)
    return match ? (match[1] ?? "") : null
}

/** the namespaces a frame could be a module's frame in, innermost first: `a/b/link` → a/b, a, "" */
export function framePrefixes(frame: string): string[] {
    const parts = frame.split("/").filter(Boolean).slice(0, -1)
    return parts.map((_, index) => parts.slice(0, parts.length - index).join("/")).concat("")
}

/** a link's tf frame: the one its module names it by (usdNamedFrames), else its prim path (framesFromPrimPaths), the page's own namespace off as it is off tf's */
export const moduleFrame = (link: string, named?: ReadonlyMap<string, string>) => stripFrame(named?.get(link) ?? link)

/** Every link of a module's USD in the fixed frame: at its own tf frame, else its root's through the joints; null while tf has no root frame. */
export function modulePoses(kinematics: Kinematics, inFixed: (frame: string) => THREE.Matrix4 | null, named?: ReadonlyMap<string, string>): Map<string, THREE.Matrix4> | null {
    const at = (link: string) => inFixed(moduleFrame(link, named))
    const rootPose = at(kinematics.root)
    if (!rootPose) {
        return null
    }
    const relative = (child: string, parent: string) => {
        const childPose = at(child), parentPose = at(parent)
        return childPose && parentPose ? parentPose.clone().invert().multiply(childPose) : null
    }
    const poses = new Map<string, THREE.Matrix4>()
    for (const [link, pose] of kinematics.linkPoses(kinematics.positionsFrom(relative))) {
        poses.set(link, at(link) ?? rootPose.clone().multiply(pose))
    }
    return poses
}

export interface HardwareModule {
    namespace: string
    /** null until its USD is read */
    description: RobotDescription | null
    /** its meshes and images by the uri its USD names (relative to the module), filled in as they come */
    geometries: Map<string, THREE.BufferGeometry>
    textures: Map<string, THREE.Texture>
    /** every file its USD names, and the images its mesh layers name (relative to the module) */
    files: string[]
    /** each file's sha256 as the prim naming it declares (usdDeclaredHashes); a file not in it is always asked for, never cached */
    hashes: Map<string, string>
    /** files the module names but answered it can't provide (a reply with empty data), or whose bytes weren't their declared hash */
    unservable: Set<string>
    /** prim path → the tf frame its USD names it by (dimos:frame:* rels); a prim not in it is its path */
    namedFrames: Map<string, string>
    /** every prim of its USD as a tf frame (named, else its prim path): the frames tf calls hardware (core/tf.ts) */
    frames: string[]
    /** its root.usda's text, and the sublayers that have come in by uri, each with its names rewritten to the module-relative uris they reach (rebaseLayer) */
    source: string
    layers: Map<string, string>
    problem: string | null
}

export interface HardwareState {
    modules: ReadonlyMap<string, HardwareModule>
    /** bumped on every change, a file coming in included */
    version: number
}

const nameKey = (namespace: string, uri: string) => `${namespace}\n${uri}`
const splitName = (key: string) => {
    const at = key.indexOf("\n")
    return { namespace: key.slice(0, at), uri: key.slice(at + 1) }
}
const blank = (namespace: string, problem: string | null = null): HardwareModule => ({ namespace, description: null, geometries: new Map(), textures: new Map(), files: [], hashes: new Map(), unservable: new Set(), namedFrames: new Map(), frames: [], problem, source: "", layers: new Map() })

export class HardwareSource {
    readonly state = new Store<HardwareState>({ modules: new Map(), version: 0 })
    #users = 0
    #stops: (() => void)[] = []
    #publishers = new Map<string, Publisher>()
    /** the subscription is open: requests can be answered */
    #open = false
    #scanQueued = false
    /** frames already looked at */
    #frames = new Set<string>()
    /** requests without a reply yet, by nameKey: sent again on a reconnect */
    #outstanding = new Map<string, { namespace: string; uri: string }>()
    /** sha256 → the module files (nameKey) waiting for those bytes, so a file two modules share is asked for once */
    #waiting = new Map<string, Set<string>>()
    /** sha256 → its mesh or image, decoded once for every module that names it */
    #decoded = new Map<string, Promise<THREE.BufferGeometry | THREE.Texture | string>>()
    /** module files already said in the console to be unservable */
    #saidUnservable = new Set<string>()

    /**
     * This app's backend (server/src/hardware.rs): every module file it heard on the bus or read from a recording, by
     * sha256. Asked after IndexedDB and before the module, so a replay (no module running) still draws the hardware.
     * Tests put a fake in its place.
     */
    backend: (path: string) => Promise<Response> = async (path) => await fetch(new URL(path, globalThis.location?.href).href)
    /** the backend's modules (namespace → uri → sha256), asked once per acquire */
    #backendModules: Promise<Record<string, Record<string, string>>> | null = null

    constructor(readonly connection: Connection, readonly tf: TfTree) {}

    /** a file's bytes from the backend's cache, null when it hasn't them (or there's no backend) */
    async #fromBackend(sha256: string): Promise<Uint8Array | null> {
        try {
            const response = await this.backend(`api/hardware/files/${encodeURIComponent(sha256)}`)
            return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
        } catch {
            return null
        }
    }

    /** the hash the backend knows `namespace`'s root.usda by, or null */
    async #backendUsd(namespace: string): Promise<string | null> {
        this.#backendModules ??= this.backend("api/hardware").then((response) => response.ok ? response.json() : {}).then((answer: { modules?: Record<string, Record<string, string>> }) => answer?.modules ?? {}).catch(() => ({}))
        return (await this.#backendModules)[namespace]?.[HARDWARE_USD] ?? null
    }

    /** Starts listening (first user); the returned function lets go (the last one stops it, keeping what's loaded). */
    acquire(): () => void {
        if (this.#users++ === 0) {
            const handle = this.connection.subscribe(HARDWARE_RESPONSES, { delivery: "reliable", compress: "zstd", priority: Priority.BACKGROUND, bandwidthPriority: 0.2 }, (message) => this.#onMessage(message.key, message.bytes))
            const opened = () => {
                if (this.#users && !this.#open) {
                    this.#open = true
                    this.#outstanding.forEach((request) => this.#send(request))
                    // an announcement missed while away: every module drawn is asked for its USD again
                    for (const module of this.state.get().modules.values()) {
                        if (module.description && !this.#outstanding.has(nameKey(module.namespace, HARDWARE_USD))) {
                            this.#request(module.namespace, HARDWARE_USD)
                        }
                    }
                    this.#scan()
                }
            }
            this.#stops.push(handle, this.tf.onChange(() => this.#queueScan()))
            let state = this.connection.status.get().state
            this.#stops.push(this.connection.status.subscribe(() => {
                const now = this.connection.status.get().state
                // what went out while the link was down is lost: sent again once the subscription is back
                const up = (name: string) => name === "connected" || name === "degraded"
                if (up(now) && !up(state)) {
                    handle.ready().then(opened)
                } else if (!up(now)) {
                    this.#open = false
                }
                state = now
            }))
            handle.ready().then(opened)
        }
        let released = false
        return () => {
            if (released) {
                return
            }
            released = true
            if (--this.#users === 0) {
                this.#backendModules = null
                this.#stops.splice(0).forEach((stop) => stop())
                this.#publishers.forEach((publisher) => publisher.close())
                this.#publishers.clear()
                this.#open = false
                this.#frames.clear()
                this.#outstanding.clear()
                this.#waiting.clear()
            }
        }
    }

    /** one scan per burst of tf changes (a message's transforms land one by one) */
    #queueScan() {
        if (!this.#open || this.#scanQueued) {
            return
        }
        this.#scanQueued = true
        queueMicrotask(() => {
            this.#scanQueued = false
            this.#scan()
        })
    }

    /** asks root.usda of every namespace a new frame could be in that hasn't answered yet */
    #scan() {
        const namespaces = new Set<string>()
        for (const frame of this.tf.frames()) {
            if (this.#frames.has(frame)) {
                continue
            }
            this.#frames.add(frame)
            for (const namespace of framePrefixes(frame)) {
                if (!this.state.get().modules.has(namespace)) {
                    namespaces.add(namespace)
                }
            }
        }
        namespaces.forEach((namespace) => this.#askForUsd(namespace))
    }

    async #askForUsd(namespace: string) {
        this.#request(namespace, HARDWARE_USD)
        // the backend may hold it (heard earlier, or read from a recording): drawn from there if no module answers first
        const held = await this.#backendUsd(namespace)
        const bytes = held && this.#users && !this.state.get().modules.has(namespace) ? await this.#fromBackend(held) : null
        if (bytes && this.#users && !this.state.get().modules.has(namespace)) {
            this.#onUsd(namespace, { uri: HARDWARE_USD, data: bytes })
        }
    }

    #request(namespace: string, uri: string) {
        const request = { namespace, uri }
        this.#outstanding.set(nameKey(namespace, uri), request)
        if (this.#open) {
            this.#send(request)
        }
    }

    #send({ namespace, uri }: { namespace: string; uri: string }) {
        const client = this.connection.client
        const key = requestKey(namespace)
        try {
            if (client && !this.#publishers.has(key)) {
                this.#publishers.set(key, client.publisher(key, { delivery: "reliable" }))
            }
            this.#publishers.get(key)?.put(encode(REQUEST_TYPE, { data: uri }))
        } catch {
            // not connected: the reconnect sends it
        }
    }

    #onMessage(key: string, bytes: Uint8Array) {
        const namespace = namespaceOfKey(key)
        if (namespace === null) {
            return
        }
        let info: HardwareFile
        try {
            const file = decodeMeshFile(bytes)
            // a copy, so caching it doesn't keep the whole message
            info = { uri: file.uri, data: file.data.slice() }
        } catch (error) {
            meshLog(`${key}: ${error}`)
            return
        }
        if (info.uri === HARDWARE_USD) {
            this.#onUsd(namespace, info)
        } else {
            this.#onAsset(namespace, info)
        }
    }

    /** A reply or announcement: the USD replaces what's drawn there unless it's the same text; empty data means the module can't serve it. */
    #onUsd(namespace: string, info: HardwareFile) {
        if (!this.#users) {
            return
        }
        this.#outstanding.delete(nameKey(namespace, HARDWARE_USD))
        if (!info.data.length) {
            this.#sayUnservable(namespace, HARDWARE_USD)
            this.#setModule(blank(namespace, `${namespace || "the top level"} names ${HARDWARE_USD} but can't serve it (no pxr there?)`))
            return
        }
        // its names as the uris they reach, like every sublayer (rebaseLayer)
        const text = rebaseLayer(HARDWARE_USD, new TextDecoder().decode(info.data))
        const drawn = this.state.get().modules.get(namespace)
        if (drawn?.source === text && (drawn.description || drawn.problem)) {
            return
        }
        const parser = usdParser()
        if (!parser) {
            this.#setModule(blank(namespace, "this build's dimos-react has no USD parser"))
            return
        }
        this.#describe({ ...blank(namespace), source: text }, parser)
    }

    /** reads a module's USD with the sublayers in so far, and asks for those it names and hasn't got (each then reads it again) */
    #describe(base: HardwareModule, parser: NonNullable<ReturnType<typeof usdParser>>) {
        const { namespace, source: text, layers } = base
        let description: RobotDescription
        try {
            // each mesh prim drawn from the USD layer it references (a .usdc crate)
            description = framesFromPrimPaths(parser.parseUsda(text, { layers, meshLayers: true }), [text, ...layers.values()])
        } catch (error) {
            this.#setModule(blank(namespace, `${namespace || "/"}${HARDWARE_USD}: ${error}`))
            return
        }
        // a sublayer's own sublayers are named as authored too, and composed under it
        const sublayers = [text, ...layers.values()].flatMap((layer) => parser.usdaSublayers?.(layer) ?? [])
        const missing = [...new Set(sublayers)].filter((path) => !layers.has(path))
        // every layer is rebased (its names are module-relative), so each is read as if at the top
        const hashes = usdDeclaredHashes([text, ...layers.values()].map((layer) => [HARDWARE_USD, layer] as const))
        const namedFrames = usdNamedFrames([text, ...layers.values()])
        const module: HardwareModule = { ...base, description, files: [...meshUris(description), ...missing], hashes, namedFrames, frames: usdPrimPaths([text, ...layers.values()]).map((path) => moduleFrame(path, namedFrames)), geometries: base.geometries, textures: base.textures }
        this.#setModule(module)
        meshLog(`hardware ${namespace || "(top level)"}: ${module.files.length} files, ${module.files.filter((uri) => declaredHash(module, uri)).length} hashed`)
        module.files.forEach((uri) => this.#wantAsset(module, uri))
    }

    /** a hashed file from what's decoded, then the cache, then the backend, then the module (once however many modules wait for it); an unhashed one always from the module */
    async #wantAsset(module: HardwareModule, uri: string) {
        const name = nameKey(module.namespace, uri)
        const sha256 = declaredHash(module, uri)
        if (!sha256) {
            if (this.#isWanted(module.namespace, uri) && !this.#outstanding.has(name)) {
                this.#request(module.namespace, uri)
            }
            return
        }
        const decoded = this.#decoded.get(sha256)
        if (decoded) {
            this.#attach(module.namespace, uri, decoded)
            return
        }
        const waiting = this.#waiting.get(sha256)
        if (waiting) {
            waiting.add(name)
            return
        }
        this.#waiting.set(sha256, new Set([name]))
        const fromBackend = async () => {
            const bytes = await this.#fromBackend(sha256)
            return bytes && await isHash(sha256, bytes) ? bytes : null
        }
        const kept = await cachedBytes(sha256) ?? await fromBackend()
        if (kept) {
            this.#deliver(module.namespace, uri, sha256, kept)
        } else if (this.#users) {
            this.#request(module.namespace, uri)
        }
    }

    /** a module's current USD names this file, it isn't in yet, and the module hasn't said it can't serve it */
    #isWanted(namespace: string, uri: string): boolean {
        const module = this.state.get().modules.get(namespace)
        return !!module?.files.includes(uri) && !module.geometries.has(uri) && !module.textures.has(uri) && !module.layers.has(uri) && !module.unservable.has(uri)
    }

    #sayUnservable(namespace: string, uri: string) {
        const name = nameKey(namespace, uri)
        if (!this.#saidUnservable.has(name)) {
            this.#saidUnservable.add(name)
            meshLog(`hardware ${namespace || "(top level)"} names ${uri} but can't serve it: not drawn`)
        }
    }

    /** a reply with empty data (or the wrong bytes): given up on, and another module waiting for the same bytes asks its own */
    #onUnservable(namespace: string, uri: string) {
        const module = this.state.get().modules.get(namespace)
        if (module?.files.includes(uri)) {
            module.unservable.add(uri)
            module.problem = `can't be served: ${[...module.unservable].join(", ")}`
            this.#changed()
        }
        const name = nameKey(namespace, uri)
        for (const [sha256, names] of this.#waiting) {
            if (names.delete(name)) {
                const next = [...names][0]
                if (next) {
                    this.#request(splitName(next).namespace, splitName(next).uri)
                } else {
                    this.#waiting.delete(sha256)
                }
            }
        }
    }

    async #onAsset(namespace: string, info: HardwareFile) {
        const module = this.state.get().modules.get(namespace)
        const sha256 = module ? declaredHash(module, info.uri) : null
        // another page's answer, or a file nothing here waits for
        if (!this.#isWanted(namespace, info.uri) && !(sha256 && this.#waiting.has(sha256))) {
            return
        }
        this.#outstanding.delete(nameKey(namespace, info.uri))
        if (!info.data.length) {
            this.#sayUnservable(namespace, info.uri)
            this.#onUnservable(namespace, info.uri)
            return
        }
        if (sha256) {
            if (!(await isHash(sha256, info.data))) {
                console.error(`[mesh-cache] hardware ${namespace || "(top level)"}: ${info.uri} isn't the ${sha256.slice(0, 19)}… its USD declares: not drawn`)
                this.#onUnservable(namespace, info.uri)
                return
            }
            storeBytes(sha256, info.data)
        }
        this.#deliver(namespace, info.uri, sha256, info.data)
    }

    /** decodes the bytes once and hands them to this module file and every other one waiting for the same hash */
    #deliver(namespace: string, uri: string, sha256: string | null, bytes: Uint8Array) {
        // a sublayer is text for the USD to be read again with; anything else is a mesh or an image
        const sublayer = [...this.state.get().modules.values()].some((module) => module.namespace === namespace && module.description && this.#sublayerOf(module, uri))
        const decoded = (sublayer ? Promise.resolve(new TextDecoder().decode(bytes)) : isImage(uri) ? imageTexture(bytes, uri) : Promise.resolve().then(() => meshGeometry(uri, bytes))) as Promise<THREE.BufferGeometry | THREE.Texture | string>
        const names = new Set([nameKey(namespace, uri)])
        if (sha256) {
            this.#decoded.set(sha256, decoded)
            this.#waiting.get(sha256)?.forEach((name) => names.add(name))
            this.#waiting.delete(sha256)
            // one that won't decode is decoded again from the next copy
            decoded.catch(() => this.#decoded.delete(sha256))
        }
        for (const name of names) {
            const waiter = splitName(name)
            this.#attach(waiter.namespace, waiter.uri, decoded)
        }
    }

    /** whether `uri` is a layer the module's USD (or one of its sublayers) names in its subLayers */
    #sublayerOf(module: HardwareModule, uri: string): boolean {
        const parser = usdParser()
        return [module.source, ...module.layers.values()].some((layer) => parser?.usdaSublayers?.(layer).includes(uri))
    }

    #attach(namespace: string, uri: string, decoded: Promise<THREE.BufferGeometry | THREE.Texture | string>) {
        const module = this.state.get().modules.get(namespace)
        if (!module || !this.#isWanted(namespace, uri)) {
            return
        }
        decoded.then((value) => {
            if (this.state.get().modules.get(namespace) !== module) {
                return
            }
            if (typeof value === "string") {
                // a sublayer: the USD is read again with it composed in
                // its names rewritten to the uris they reach from its own uri, so the parser finds them as the module serves them
                module.layers.set(uri, rebaseLayer(uri, value))
                const parser = usdParser()
                if (parser) {
                    this.#describe(module, parser)
                }
                return
            } else if (isImage(uri)) {
                module.textures.set(uri, value as THREE.Texture)
            } else {
                module.geometries.set(uri, value as THREE.BufferGeometry)
                // a mesh layer's images, named against the layer's own uri and so relative to the module too
                for (const image of meshTextures(value as THREE.BufferGeometry)) {
                    if (!module.files.includes(image)) {
                        module.files.push(image)
                        this.#wantAsset(module, image)
                    }
                }
            }
            this.#changed()
        }, (error) => {
            if (this.state.get().modules.get(namespace) === module) {
                module.problem = `${uri}: ${error}`
                this.#changed()
            }
        })
    }

    #setModule(module: HardwareModule) {
        const modules = new Map(this.state.get().modules)
        modules.set(module.namespace, module)
        // its prims are the hardware frames tf's edges are classified by (core/tf.ts): none until its USD is read
        const graph = this.tf as Partial<Pick<TfGraph, "setHardware">>
        graph.setHardware?.(module.namespace, module.frames.length ? module.frames : null)
        this.state.set({ modules, version: this.state.get().version + 1 })
    }

    #changed() {
        this.state.update({ version: this.state.get().version + 1 })
    }
}

/** the sha256 the module's USD declares for this file, or null */
const declaredHash = (module: HardwareModule, uri: string) => module.hashes.get(reachedBy(HARDWARE_USD, uri)) ?? null

/** whether the bytes are this `sha256:<hex>` (true when it can't be checked: no WebCrypto, another algorithm) */
async function isHash(sha256: string, bytes: Uint8Array): Promise<boolean> {
    const [algorithm, hex] = sha256.split(":")
    if (algorithm !== "sha256" || !hex || !globalThis.crypto?.subtle) {
        return true
    }
    const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer)
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") === hex
}

const sources = new WeakMap<Connection, HardwareSource>()

/** The page's one HardwareSource for its connection. */
export function hardwareSource(connection: Connection, tf: TfTree): HardwareSource {
    let source = sources.get(connection)
    if (!source) {
        source = new HardwareSource(connection, tf)
        sources.set(connection, source)
    }
    return source
}
