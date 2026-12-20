// UrdfSource with a USD robot (core/usd.ts, core/urdfSource.ts): `*.usd` asked for beside `*.urdf` when this build has
// a USD parser and not when it hasn't, a `.usda` reply read as the description, and its meshes asked for by the plain
// path the layer names (never with `&have=`, which only a `?hash=` name can carry) and cached under the content hash
// the layer carries in `assetInfo`, so a second load asks for nothing. A layer whose assets have no hash is fetched
// every load instead of failing.
//
// The parser itself is dimos-react's and has its own tests there; the stand-in below is only enough of one to drive
// this app's half, and is what a build whose pinned dimos-react predates the parser has in place of it. The layer is a
// real one: fixtures/little_arm.usda is what dimos's urdf_to_usd wrote, hash and all, and the STL here is the file
// that hash is of.
import { assertEquals } from "jsr:@std/assert@1"
import { DOMParser } from "npm:@xmldom/xmldom@0.8.10"
import { IDBFactory } from "npm:fake-indexeddb@6.0.0"
import { Store } from "../src/core/store.ts"
import type { Connection, ConnectionState } from "../src/core/transport.ts"
import { cachedFile, resetCacheConnection } from "../src/core/meshCache.ts"
import { indexedDbIdle, until } from "./settle.ts"
import { decode } from "../src/core/lcm/lcm.ts"
import { FILE_INFO, FILE_REQUEST, UrdfSource } from "../src/core/urdfSource.ts"
import { anchorLayer, installUsdParser, isUsdName, servedVersions, type UsdParser } from "../src/core/usd.ts"
import type { RobotDescription } from "../src/core/robotDescription.ts"

;(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser
const global = globalThis as { indexedDB?: IDBFactory }
const LAYER = Deno.readTextFileSync(new URL("./fixtures/little_arm.usda", import.meta.url))
/** the one asset fixtures/little_arm.usda names, and the hash it names it by */
const MESH = "/tmp/dim-controller-usd-fixture/meshes/arm.stl"
const HASH = "sha256:f58fac8359d3cd2936682d4730f955acd5f899a224d343337d7acdb3f3e124a6"

/** a binary STL of one triangle: the file fixtures/little_arm.usda's hash is of */
function stl(): Uint8Array {
    const bytes = new Uint8Array(84 + 50)
    const view = new DataView(bytes.buffer)
    view.setUint32(80, 1, true)
    ;[0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => view.setFloat32(84 + index * 4, value, true))
    return bytes
}

/** files.File's wire form: `<f64 ts><u32 name length><name><file bytes>` */
function fileInfo(uri: string, data: Uint8Array): Uint8Array {
    const name = new TextEncoder().encode(uri)
    const bytes = new Uint8Array(12 + name.length + data.length)
    new DataView(bytes.buffer).setUint32(8, name.length, true)
    bytes.set(name, 12)
    bytes.set(data, 12 + name.length)
    return bytes
}

/**
 * Enough of dimos-react's USD parser to drive this app: the layer's meshes and their assetInfo hashes, and a
 * description with one link per mesh. Deliberately not a USD reader — that is dimos-react's, tested there.
 */
function standIn(hashes = true): UsdParser {
    const meshesOf = (text: string) => [...text.matchAll(/prepend references = @([^@]+)@/g)].map((match) => match[1])
    return {
        isUsda: (text) => /^\s*#usda\s/.test(text),
        usdaMeshUris: meshesOf,
        usdaAssetHashes: (text) => {
            const found = new Map<string, string>()
            if (!hashes) {
                return found
            }
            for (const [, path, version] of text.matchAll(/asset identifier = @([^@]+)@\s*\n\s*string version = "([^"]+)"/g)) {
                found.set(path, version)
            }
            return found
        },
        parseUsda(text): RobotDescription {
            if (!this.isUsda(text)) {
                throw new Error("not a USD layer")
            }
            const origin = { xyz: [0, 0, 0] as [number, number, number], quat: [0, 0, 0, 1] as [number, number, number, number] }
            return {
                name: "little_arm",
                base_link: "base_link",
                base_frame: "base_link",
                base_pose: origin,
                joint_names: [],
                joints: [],
                links: [{ name: "base_link", visuals: meshesOf(text).map((mesh) => ({ type: "mesh" as const, origin, mesh })), collisions: [] }],
            }
        },
    }
}

const quietly = async (run: () => Promise<void>) => {
    const info = console.info
    console.info = () => {}
    try {
        await run()
    } finally {
        console.info = info
    }
}

/** a fresh, empty IndexedDB and a USD parser in place for one test, both put back after it */
async function withUsd(parser: UsdParser | null, run: () => Promise<void>) {
    const factory = new IDBFactory()
    global.indexedDB = factory
    resetCacheConnection()
    const previous = installUsdParser(parser)
    try {
        await quietly(run)
    } finally {
        // fake-indexeddb's work runs on its own tasks: all of it done
        await indexedDbIdle()
        delete global.indexedDB
        resetCacheConnection()
        installUsdParser(previous)
    }
}

/** a page load: a UrdfSource on a fake connection, the layer sent as the reply to `*.usd`, each asset served once */
async function load({ served = true, layer = LAYER, mesh = MESH } = {}) {
    const requests: string[] = []
    const handlers = new Map<string, (message: { bytes: Uint8Array }) => void>()
    const connection = {
        client: {
            publisher: (key: string) => ({
                put(bytes: Uint8Array) {
                    const asked = String(decode("std_msgs.String", bytes).data)
                    if (key !== FILE_REQUEST) {
                        // the older dimos's /file_request, asked with an empty name until a description comes
                        return
                    }
                    requests.push(asked)
                    if (asked === "*.usd") {
                        setTimeout(() => handlers.get(FILE_INFO)?.({ bytes: fileInfo("*.usd", new TextEncoder().encode(layer)) }))
                    } else if (asked === mesh && served) {
                        const reply = fileInfo(mesh, stl())
                        setTimeout(() => handlers.get(FILE_INFO)?.({ bytes: reply }))
                    }
                },
                close() {},
            }),
        },
        status: new Store({ state: "connected" } as ConnectionState),
        subscribe(key: string, _options: unknown, onMessage: (message: { bytes: Uint8Array }) => void) {
            handlers.set(key, onMessage)
            return () => handlers.delete(key)
        },
    } as unknown as Connection
    const source = new UrdfSource(connection)
    const release = source.acquire()
    await until(source.state, (state) => state.meshesLoaded >= 1)
    const state = source.state.get()
    release()
    // the store's transaction commits
    await indexedDbIdle()
    return { requests: [...new Set(requests)], description: state.description, loaded: state.meshesLoaded, wanted: state.meshesWanted, problem: state.problem }
}

Deno.test("a name says whether a reply is a USD layer", () => {
    assertEquals([".usd", ".usda", "*.usd"].map((name) => isUsdName(`scene${name}`)), [true, true, true])
    assertEquals(isUsdName("scene.USDA"), true, "the name's case isn't the robot's to get right")
    assertEquals([isUsdName("robot.urdf"), isUsdName("a.stl"), isUsdName("x.usdc.gz")], [false, false, false])
})

Deno.test("a USD robot: the layer read, its mesh asked for by the plain path, drawn and cached under its assetInfo hash", async () => {
    await withUsd(standIn(), async () => {
        const first = await load()
        assertEquals(first.problem, null)
        assertEquals(first.description?.name, "little_arm", "the layer became the description")
        assertEquals([first.loaded, first.wanted], [1, 1])
        assertEquals(first.requests, ["*.urdf", "*.usd", MESH], "both names asked for, then the asset by the path the layer names")
        assertEquals((await cachedFile(MESH))?.hash, HASH, "under its own content hash, not the layer's")
        // a reload: the page's connection to the database is gone, the database isn't
        resetCacheConnection()
        const second = await load()
        assertEquals(second.loaded, 1, "drawn again")
        assertEquals(second.requests, ["*.urdf", "*.usd"], "the cached copy is used: nothing asked for the mesh")
    })
})

Deno.test("a layer whose assets carry no hash is cached under the layer's own hash, not refused", async () => {
    await withUsd(standIn(false), async () => {
        const first = await load()
        assertEquals([first.loaded, first.problem], [1, null])
        assertEquals(first.requests, ["*.urdf", "*.usd", MESH], "nothing cached yet")
        assertEquals((await cachedFile(MESH))?.hash === HASH, false, "nothing says what the file is, so the layer's hash keys it")
        // a reload of the same layer: nothing identifies the file but the layer it came with, and that hasn't changed
        resetCacheConnection()
        const second = await load()
        assertEquals(second.loaded, 1, "drawn again")
        assertEquals(second.requests, ["*.urdf", "*.usd"], "from the cache, keyed by the layer's own hash")
        // an edited layer may name edited files, so a copy kept under the old layer's hash is no longer the one it names
        resetCacheConnection()
        const third = await load({ layer: `${LAYER}\n# edited\n` })
        assertEquals(third.requests, ["*.urdf", "*.usd", MESH], "asked for again")
    })
})

Deno.test("three robots in one layer sharing one mesh: the file is asked for once", async () => {
    // fixtures/three_arms.usda is a real grafted scene: one arm plus a "left/…" and a "right/…" copy of it, its assets
    // renamed to the public paths publish_usd_assets hands out. The three name one file between them (51 references to
    // 17 files on a scene of m20s), so a page that asked per mount point would fetch the same megabytes three times.
    await withUsd(standIn(), async () => {
        const layer = Deno.readTextFileSync(new URL("./fixtures/three_arms.usda", import.meta.url))
        const mesh = "/dimos/assets/little_arm/base_link/upper_arm/visual_0/arm.stl"
        assertEquals(layer.split(`references = @${mesh}@`).length - 1, 3, "the fixture is three mounts of one file")
        const first = await load({ layer, mesh })
        assertEquals([first.loaded, first.wanted], [1, 1], "one file wanted and loaded, not three")
        assertEquals(first.requests.filter((request) => request === mesh).length, 1, "asked for once")
    })
})

Deno.test("a blueprint answering both names: the first description is the one in use", async () => {
    await withUsd(standIn(), async () => {
        const handlers = new Map<string, (message: { bytes: Uint8Array }) => void>()
        const connection = {
            client: { publisher: () => ({ put() {}, close() {} }) },
            status: new Store({ state: "connected" } as ConnectionState),
            subscribe(key: string, _options: unknown, onMessage: (message: { bytes: Uint8Array }) => void) {
                handlers.set(key, onMessage)
                return () => handlers.delete(key)
            },
        } as unknown as Connection
        const source = new UrdfSource(connection)
        const release = source.acquire()
        const urdf = `<?xml version="1.0"?><robot name="box"><link name="base_link"/></robot>`
        handlers.get(FILE_INFO)!({ bytes: fileInfo("*.urdf", new TextEncoder().encode(urdf)) })
        assertEquals(source.state.get().description?.name, "box")
        handlers.get(FILE_INFO)!({ bytes: fileInfo("*.usd", new TextEncoder().encode(LAYER)) })
        assertEquals(source.state.get().description?.name, "box", "the layer that came second doesn't replace it")
        assertEquals(source.state.get().problem, null)
        release()
    })
})

Deno.test("a build with no USD parser asks only for the URDF, and ignores a layer that comes anyway", async () => {
    await withUsd(null, async () => {
        const requests: string[] = []
        const handlers = new Map<string, (message: { bytes: Uint8Array }) => void>()
        const connection = {
            client: { publisher: () => ({ put: (bytes: Uint8Array) => requests.push(String(decode("std_msgs.String", bytes).data)), close() {} }) },
            status: new Store({ state: "connected" } as ConnectionState),
            subscribe(key: string, _options: unknown, onMessage: (message: { bytes: Uint8Array }) => void) {
                handlers.set(key, onMessage)
                return () => handlers.delete(key)
            },
        } as unknown as Connection
        const source = new UrdfSource(connection)
        const release = source.acquire()
        assertEquals(requests, ["*.urdf", ""], "no *.usd: nothing could be done with the answer")
        handlers.get(FILE_INFO)!({ bytes: fileInfo("scene.usda", new TextEncoder().encode(LAYER)) })
        assertEquals(source.state.get().description, null, "the layer is ignored")
        assertEquals(source.state.get().problem, null, "and nothing is wrong with the page")
        release()
    })
})

/** sha256 "sha256:<hex>" of text, as the server versions a file */
async function versionOf(text: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
    return `sha256:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`
}

/** a layer of one Xform per mesh it references */
const meshLayer = (meshes: string[], sublayers: string[] = [], versions: Map<string, string> = new Map()) =>
    `#usda 1.0\n(\n${versions.size ? `    customLayerData = {\n        dictionary "dimos:fileVersions" = {\n${[...versions].map(([name, version]) => `            string "${name}" = "${version}"\n`).join("")}        }\n    }\n` : ""}${sublayers.length ? `    subLayers = [${sublayers.map((name) => `@${name}@`).join(", ")}]\n` : ""})\n` +
    meshes.map((mesh, index) => `def Xform "part${index}" (prepend references = @${mesh}@) {}\n`).join("")

/** the stand-in with sublayers: each layer's meshes, its own sublayers' under it (the parser's flat name → text map) */
function layeredStandIn(): UsdParser {
    const base = standIn()
    const sublayersOf = (text: string) => [...(text.match(/subLayers = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/@([^@]+)@/g)].map((match) => match[1])
    const composed = (text: string, layers: ReadonlyMap<string, string>, depth = 0): string =>
        depth > 8 ? text : [text, ...sublayersOf(text).flatMap((name) => layers.has(name) ? [composed(layers.get(name)!, layers, depth + 1)] : [])].join("\n")
    return {
        ...base,
        usdaSublayers: sublayersOf,
        parseUsda: (text, options) => base.parseUsda(composed(text, options?.layers ?? new Map())),
    }
}

/** a page load over a root with sublayers: every file it names served from `files` (name → text), until `meshes` are drawn */
async function loadLayered(root: string, files: Map<string, string>, meshes: number) {
    const requests: string[] = []
    const handlers = new Map<string, (message: { bytes: Uint8Array }) => void>()
    const connection = {
        client: {
            publisher: (key: string) => ({
                put(bytes: Uint8Array) {
                    const asked = String(decode("std_msgs.String", bytes).data)
                    if (key !== FILE_REQUEST) {
                        return
                    }
                    requests.push(asked)
                    const text = asked === "*.usd" ? root : files.get(asked)
                    if (text !== undefined) {
                        setTimeout(() => handlers.get(FILE_INFO)?.({ bytes: fileInfo(asked, asked === MESH ? stl() : new TextEncoder().encode(text)) }))
                    }
                },
                close() {},
            }),
        },
        status: new Store({ state: "connected" } as ConnectionState),
        subscribe(key: string, _options: unknown, onMessage: (message: { bytes: Uint8Array }) => void) {
            handlers.set(key, onMessage)
            return () => handlers.delete(key)
        },
    } as unknown as Connection
    const source = new UrdfSource(connection)
    const release = source.acquire()
    await until(source.state, (state) => state.meshesLoaded >= meshes)
    const state = source.state.get()
    release()
    await indexedDbIdle()
    return { requests: [...new Set(requests)].filter((name) => name !== "*.urdf" && name !== "*.usd"), description: state.description }
}

Deno.test("a root's sublayers, at any depth, are fetched by served name, composed, and cached by the version the root gives", async () => {
    await withUsd(layeredStandIn(), async () => {
        // parts/a.usda names its own sublayer relative to itself: served as parts/deeper/b.usda
        const b = meshLayer([MESH])
        const a = meshLayer([], ["./deeper/b.usda"])
        const files = new Map([["parts/a.usda", a], ["parts/deeper/b.usda", b], [MESH, ""]])
        const versions = async (changedB: string) => new Map([["parts/a.usda", await versionOf(a)], ["parts/deeper/b.usda", await versionOf(changedB)], [MESH, HASH]])
        const root = meshLayer([], ["parts/a.usda"], await versions(b))

        const first = await loadLayered(root, files, 1)
        assertEquals(first.requests, ["parts/a.usda", "parts/deeper/b.usda", MESH], "each sublayer by its served name, then the mesh the deepest names")
        assertEquals(first.description?.links[0].visuals.map((visual) => visual.mesh), [MESH], "composed under the root")
        assertEquals((await cachedFile("parts/deeper/b.usda"))?.hash, await versionOf(b), "cached under its version")

        resetCacheConnection()
        const second = await loadLayered(root, files, 1)
        assertEquals(second.requests, [], "nothing asked while every version is unchanged")

        // b changed on the server: the root names its new version, so b (and only b) is fetched again
        const changedB = `${b}# edited\n`
        files.set("parts/deeper/b.usda", changedB)
        resetCacheConnection()
        const third = await loadLayered(meshLayer([], ["parts/a.usda"], await versions(changedB)), files, 1)
        assertEquals(third.requests, ["parts/deeper/b.usda"], "the changed layer refetched, the unchanged one and the mesh from the cache")
        assertEquals((await cachedFile("parts/deeper/b.usda"))?.hash, await versionOf(changedB))
    })
})

Deno.test("a sublayer the root gives no version is fetched every load, never drawn stale from the cache", async () => {
    await withUsd(layeredStandIn(), async () => {
        const files = new Map([["a.usda", meshLayer([MESH])], [MESH, ""]])
        const root = meshLayer([], ["a.usda"])
        assertEquals((await loadLayered(root, files, 1)).requests, ["a.usda", MESH])
        resetCacheConnection()
        files.set("a.usda", meshLayer([MESH, MESH]))
        // the mesh has no version either, so it is keyed by the composed layers' text, which changed with a.usda
        assertEquals((await loadLayered(root, files, 1)).requests, ["a.usda", MESH], "asked again: nothing says the copy it had is current")
    })
})

Deno.test("a sublayer reply that isn't the version the root names is ignored, not cached or composed", async () => {
    await withUsd(layeredStandIn(), async () => {
        const good = meshLayer([MESH])
        const root = meshLayer([], ["a.usda"], new Map([["a.usda", await versionOf(good)], [MESH, HASH]]))
        const handlers = new Map<string, (message: { bytes: Uint8Array }) => void>()
        const connection = {
            client: { publisher: () => ({ put() {}, close() {} }) },
            status: new Store({ state: "connected" } as ConnectionState),
            subscribe(key: string, _options: unknown, onMessage: (message: { bytes: Uint8Array }) => void) {
                handlers.set(key, onMessage)
                return () => handlers.delete(key)
            },
        } as unknown as Connection
        const source = new UrdfSource(connection)
        const release = source.acquire()
        handlers.get(FILE_INFO)!({ bytes: fileInfo("*.usd", new TextEncoder().encode(root)) })
        await until(source.state, (state) => state.description !== null)
        // another publisher answering the name with its own stage (dimos's UsdManager answers any *.usda)
        handlers.get(FILE_INFO)!({ bytes: fileInfo("a.usda", new TextEncoder().encode(meshLayer(["/other.stl"]))) })
        await indexedDbIdle()
        assertEquals(source.state.get().description?.links[0].visuals.length, 0, "not composed")
        assertEquals(await cachedFile("a.usda"), null, "not cached")
        handlers.get(FILE_INFO)!({ bytes: fileInfo("a.usda", new TextEncoder().encode(good)) })
        await until(source.state, (state) => state.description?.links[0].visuals.length === 1)
        assertEquals(source.state.get().description?.name, "little_arm", "a sublayer reply is never taken for the description")
        await source.cacheLookup
        release()
        await indexedDbIdle()
    })
})

Deno.test("a served root's versions are read as pxr writes them, and a sublayer's paths anchored at its served name", () => {
    // what dimos's world_files serves: pxr's ExportToString of customLayerData["dimos:fileVersions"]
    const root = `#usda 1.0\n(\n    customLayerData = {\n        dictionary "dimos:fileVersions" = {\n            string "files/a b.usda" = "sha256:00"\n            string "x.usda" = "sha256:11"\n        }\n    }\n    defaultPrim = "r"\n)\n`
    assertEquals([...servedVersions(root)], [["files/a b.usda", "sha256:00"], ["x.usda", "sha256:11"]])
    assertEquals(servedVersions(LAYER).size, 0, "a server that sends none")
    const layer = `#usda 1.0\n(\n    doc = "mail me@x.com @y@"\n    subLayers = [@./s.usda@, @@@q/r.usda@@@]\n)\ndef X "a" (prepend references = @../m.usda@) { asset f = @http://x/y.png@\n asset g = @/abs/g.png@ }`
    assertEquals(
        anchorLayer(layer, "w/v/l.usda"),
        `#usda 1.0\n(\n    doc = "mail me@x.com @y@"\n    subLayers = [@w/v/s.usda@, @@@w/v/q/r.usda@@@]\n)\ndef X "a" (prepend references = @w/m.usda@) { asset f = @http://x/y.png@\n asset g = @/abs/g.png@ }`,
        "relative paths named as the server serves them (files/parts/g.usda + ../y.usda is files/y.usda); strings, URLs and absolute paths left alone",
    )
})
