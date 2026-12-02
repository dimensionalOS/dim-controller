// HardwareSource (core/hardwareFiles.ts) against a fake gateway and fake HardwareModules answering as dimos's do: found from tf frames, no polling,
// a file asked for only when the cache lacks the sha256 its USD declares, an IndexedDB cache that survives a reload, a mesh two modules share fetched once, an announcement replacing a model
import { assert, assertEquals } from "jsr:@std/assert@1"
import { IDBFactory } from "npm:fake-indexeddb@6.0.0"
import * as THREE from "three"
import { decodeMeshFile, Kinematics } from "dimos-react/three"
import { TfGraph } from "../src/core/tf.ts"
import { Store } from "../src/core/store.ts"
import type { Connection, ConnectionState } from "../src/core/transport.ts"
import { decode, encode } from "../src/core/lcm/lcm.ts"
import { cachedBytes, resetHardwareCache } from "../src/core/hardwareCache.ts"
import { forgetFrames, setActiveNamespace } from "../src/core/namespace.ts"
import { reachedBy, usdDeclaredHashes } from "../src/core/usd.ts"
import { framePrefixes, HARDWARE_RESPONSES, HARDWARE_USD, HardwareSource, moduleFrame, modulePoses, namespaceOfKey, requestKey } from "../src/core/hardwareFiles.ts"

const global = globalThis as { indexedDB?: IDBFactory }

/** a binary STL of one triangle */
function stl(seed = 0): Uint8Array {
    const bytes = new Uint8Array(84 + 50)
    const view = new DataView(bytes.buffer)
    view.setUint32(80, 1, true)
    ;[0, 0, 1, 0, 0, 0, 1 + seed, 0, 0, 0, 1, 0].forEach((value, index) => view.setFloat32(84 + index * 4, value, true))
    return bytes
}

async function sha256(bytes: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer)
    return "sha256:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/**
 * A module's USD as dimos serves it: its prims nested under the module's namespace, so a link's prim path is its tf
 * frame (`/go2/lidar/base_link` is go2/lidar/base_link); the displayName only a label, which must not name the frame. One
 * mesh named "files/<prim path>/<file>" relative to the module and hashed in assetInfo.
 */
const usd = (hash: string, { frame = "base_link", mesh = MESH_NAME, also = "", note = "" } = {}) => {
    const parts = frame.split("/")
    const link = parts.pop()!
    const open = parts.map((part) => `def Xform "${part}"\n{\n`).join("")
    const close = parts.map(() => "}\n").join("")
    return `#usda 1.0
(
    defaultPrim = "${parts[0] ?? link}"
    metersPerUnit = 1
    upAxis = "Z"
)
${note}
${open}
    def Xform "${link}" (
        prepend apiSchemas = ["PhysicsRigidBodyAPI"]
        displayName = "Base Link (a label)"
    )
    {
        def Mesh "visual_0" (
            assetInfo = {
                asset identifier = @${mesh}@
                string version = "${hash}"
            }
            prepend references = @${mesh}@
        )
        {
            ${also}
        }
    }
${close}`
}

const MESH_NAME = "files/arm/base_link/visual_0/arm.stl"
const MESH = stl()
const MESH_HASH = await sha256(MESH)
const usdBytes = (...args: Parameters<typeof usd>) => new TextEncoder().encode(usd(...args))
const DOG = usdBytes(MESH_HASH, { frame: "go2/base_link" })
const LIDAR = usdBytes(MESH_HASH, { frame: "go2/lidar/base_link" })

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(done: () => boolean) {
    for (let tries = 0; tries < 200 && !done(); tries++) {
        await wait(5)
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

/** one fresh IndexedDB for a test (kept across its reloads), put back after it; null: none at all */
async function withCache(factory: IDBFactory | null, run: () => Promise<void>) {
    if (factory) {
        global.indexedDB = factory
    } else {
        delete global.indexedDB
    }
    resetHardwareCache()
    try {
        await quietly(run)
    } finally {
        await wait(20)
        delete global.indexedDB
        resetHardwareCache()
    }
}

/** a file a module names; null: named but it can't provide it (it answers with empty data) */
type Files = Map<string, Uint8Array | null>

/** dimos's files.File (dimos/msgs/files/File.py): `<f64 ts><u32 uri length><uri><data>`, little-endian */
function encodeFile(ts: number, uri: string, data: Uint8Array): Uint8Array {
    const name = new TextEncoder().encode(uri)
    const bytes = new Uint8Array(12 + name.length + data.length)
    const view = new DataView(bytes.buffer)
    view.setFloat64(0, ts, true)
    view.setUint32(8, name.length, true)
    bytes.set(name, 12)
    bytes.set(data, 12 + name.length)
    return bytes
}

type Request = { namespace: string; uri: string }

/** A gateway with HardwareModules on it: each answers on its own namespace as dimos's HardwareModule does (the file, or empty data for one it names but can't provide; nothing for a uri it doesn't name). */
function bus(modules: Record<string, Files>) {
    const requests: Request[] = []
    let onResponse: ((message: { key: string; bytes: Uint8Array }) => void) | null = null
    const respond = (namespace: string, ts: number, uri: string, data: Uint8Array) =>
        setTimeout(() => onResponse?.({ key: `dimos/${namespace ? `${namespace}/` : ""}hardware_file_response/files.File`, bytes: encodeFile(ts, uri, data) }))
    const connection = {
        client: {
            publisher: (key: string) => ({
                put(bytes: Uint8Array) {
                    const namespace = key.replace(/^dimos\/?/, "").replace(/\/?hardware_file_request\/std_msgs\.String$/, "")
                    assertEquals(requestKey(namespace), key)
                    const uri = String(decode("std_msgs.String", bytes).data)
                    requests.push({ namespace, uri })
                    const file = modules[namespace]?.get(uri)
                    if (file === undefined) {
                        return
                    }
                    respond(namespace, 1, uri, file ?? new Uint8Array())
                },
                close() {},
            }),
        },
        status: new Store({ state: "connected" } as ConnectionState),
        subscribe(key: string, _options: unknown, callback: (message: { key: string; bytes: Uint8Array }) => void) {
            assertEquals(key, HARDWARE_RESPONSES)
            onResponse = callback
            return Object.assign(() => {
                onResponse = null
            }, { ready: () => Promise.resolve() })
        },
    } as unknown as Connection
    /** the module restarting with this file changed: its announcement, carrying the bytes */
    const restart = (namespace: string, uri: string, bytes: Uint8Array) => {
        modules[namespace].set(uri, bytes)
        respond(namespace, 2, uri, bytes)
    }
    return { connection, requests, restart }
}

const identity: [number, number, number, number] = [0, 0, 0, 1]
/** a dog and the lidar mounted on it, each a module in its own namespace, as their tf has them */
function robotTf(): TfGraph {
    const tf = new TfGraph()
    tf.set("world", "go2/base_link", [1, 0, 0], identity)
    tf.set("go2/base_link", "go2/lidar/base_link", [0, 0, 0.3], identity)
    return tf
}

const usdRequests = (requests: Request[]) => requests.filter((request) => request.uri === HARDWARE_USD)
const loaded = (source: HardwareSource, namespace: string) => source.state.get().modules.get(namespace)?.geometries.size ?? 0

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
const fromHex = (text: string) => new Uint8Array(text.match(/../g)!.map((pair) => parseInt(pair, 16)))

Deno.test("the wire is dimos main's: a request is String.py's bytes, an answer File.py's (empty data: can't provide)", () => {
    // String("root.usda").lcm_encode(), File("meshes/base.obj", b"\x01\x02\x03", 1.5) and File("root.usda", b"", 1.5)
    assertEquals(hex(encode("std_msgs.String", { data: HARDWARE_USD })), "21bf37099b9d5e150000000a726f6f742e7573646100")
    const file = "000000000000f83f0f0000006d65736865732f626173652e6f626a010203"
    const empty = "000000000000f83f09000000726f6f742e75736461"
    assertEquals(decodeMeshFile(fromHex(file)), { ts: 1.5, uri: "meshes/base.obj", data: new Uint8Array([1, 2, 3]) })
    assertEquals(decodeMeshFile(fromHex(empty)), { ts: 1.5, uri: HARDWARE_USD, data: new Uint8Array() })
    assertEquals([hex(encodeFile(1.5, "meshes/base.obj", new Uint8Array([1, 2, 3]))), hex(encodeFile(1.5, HARDWARE_USD, new Uint8Array()))], [file, empty], "the fake modules here answer the same bytes")
})

Deno.test("pure parts: a response's namespace from its key, a frame's candidate namespaces, a link's frame", () => {
    assertEquals(namespaceOfKey("dimos/go2/lidar/hardware_file_response/files.File"), "go2/lidar")
    assertEquals(namespaceOfKey("dimos/hardware_file_response/files.File"), "")
    assertEquals(namespaceOfKey("dimos/go2/file_info/files.File"), null)
    assertEquals(requestKey("go2/lidar"), "dimos/go2/lidar/hardware_file_request/std_msgs.String")
    assertEquals(requestKey(""), "dimos/hardware_file_request/std_msgs.String")
    assertEquals(framePrefixes("a/b/link"), ["a/b", "a", ""])
    assertEquals(framePrefixes("base_link"), [""])
    assertEquals(moduleFrame("go2/lidar/base_link"), "go2/lidar/base_link", "a served USD's link names are already tf's")
    setActiveNamespace("robot1")
    try {
        assertEquals(moduleFrame("robot1/go2/base_link"), "go2/base_link", "the page's own namespace comes off, as it does tf's")
    } finally {
        setActiveNamespace("")
        forgetFrames()
    }
})

// made by dimos's files_version (dimos/robot/assets/usd_utils/assets.py); the .json is dimos's declared_hashes of it (dimos/core/hardware_files.py)
const DECLARED_USD = Deno.readTextFileSync(new URL("./fixtures/declared_hashes.usda", import.meta.url))
const DECLARED = JSON.parse(Deno.readTextFileSync(new URL("./fixtures/declared_hashes.json", import.meta.url))) as Record<string, string | null>

Deno.test("a prim's assetInfo version: one sha256 per file it names, in resolved-path order, as dimos declares them", async () => {
    const declared = usdDeclaredHashes([["root.usda", DECLARED_USD]])
    const expected = Object.entries(DECLARED).filter(([, hash]) => hash !== null)
    assertEquals(Object.fromEntries([...declared].sort()), Object.fromEntries(expected.sort()), "the same files and hashes as dimos's declared_hashes")
    assertEquals(declared.get("meshes/a.usdc"), DECLARED["meshes/a.usdc"], "one file: sha256:<hex>")
    // each fixture file's hash is of its resolved path, so every hex is checked to be the right file's, whatever the authored order
    for (const [path, hash] of declared) {
        assertEquals(hash, await sha256(new TextEncoder().encode(path)), `${path} gets its own hex`)
    }
    assertEquals(["decals/c.png", "decals/d.png", "meshes/b.png", "meshes/m.usdc", "meshes/z.usdc"].every((path) => declared.has(path)), true, "five files, from arcs, identifier, asset and asset[] attributes")
    assertEquals(declared.has("meshes/s1.usdc") || declared.has("meshes/s2.usdc"), false, "a version listing too few files declares none")
    assertEquals(usdDeclaredHashes([["parts/arm.usda", DECLARED_USD]]).get("parts/meshes/a.usdc"), DECLARED["meshes/a.usdc"], "a sublayer's files are reached from its own folder")
    assertEquals([reachedBy("root.usda", "./a/../b/c.usdc"), reachedBy("x/y.usda", "../z.png"), reachedBy("y.usda", "../z.png")], ["b/c.usdc", "z.png", "../z.png"])
})

Deno.test("tf frames find the modules: root.usda asked once per namespace, a mesh two modules share fetched once, nothing more without a new frame", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, DOG], [MESH_NAME, MESH]]), "go2/lidar": new Map([[HARDWARE_USD, LIDAR], [MESH_NAME, MESH]]) })
        const tf = robotTf()
        const source = new HardwareSource(connection, tf)
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1 && loaded(source, "go2/lidar") === 1)
        assertEquals(usdRequests(requests).map((request) => request.namespace).sort(), ["", "go2", "go2/lidar"], "every prefix of every frame, each once")
        assertEquals([...source.state.get().modules.keys()].sort(), ["go2", "go2/lidar"], "the top level never answered, so it has no module")
        assertEquals(source.state.get().modules.get("go2")?.description?.links.map((link) => link.name), ["go2/base_link"], "links by their prim paths, which are their tf frames, not by displayName")
        assertEquals(tf.kindOf("go2/base_link", "go2/lidar/base_link"), "hardware", "both ends are prims of loaded USDs")
        assertEquals(tf.kindOf("world", "go2/base_link"), "imaginary", "world is no module's prim: an estimate")
        assert(tf.isHardwareFrame("go2/lidar"), "every prim counts, not only the rigid bodies")
        const meshRequests = requests.filter((request) => request.uri === MESH_NAME)
        assertEquals(meshRequests.length, 1, "one mesh both modules name: asked for once")
        assertEquals(source.state.get().modules.get("go2")?.geometries.get(MESH_NAME), source.state.get().modules.get("go2/lidar")?.geometries.get(MESH_NAME), "and decoded once")
        assertEquals((await cachedBytes(MESH_HASH))?.length, MESH.length, "cached under its sha256")
        const before = requests.length
        tf.set("world", "go2/base_link", [2, 0, 0], identity)
        await wait(20)
        assertEquals(requests.length, before, "tf moving with no new frame asks nothing")
        tf.set("go2/base_link", "go2/foot", [0, 0, -0.3], identity)
        await wait(20)
        assertEquals(usdRequests(requests.slice(before)).map((request) => request.namespace), [""], "a new frame asks only the namespace that never answered")
        release()
    })
})

Deno.test("a reload: the USD asked for again, the mesh whose declared hash is cached never asked for", async () => {
    await withCache(new IDBFactory(), async () => {
        const modules = { "go2": new Map([[HARDWARE_USD, DOG], [MESH_NAME, MESH]]) }
        const first = bus(modules)
        const one = new HardwareSource(first.connection, robotTf())
        const releaseOne = one.acquire()
        await until(() => loaded(one, "go2") === 1)
        releaseOne()
        await wait(20)
        resetHardwareCache()
        const second = bus(modules)
        const two = new HardwareSource(second.connection, robotTf())
        const releaseTwo = two.acquire()
        await until(() => loaded(two, "go2") === 1)
        assertEquals(usdRequests(second.requests).filter((request) => request.namespace === "go2").length, 1, "the USD has no declared hash: asked for")
        assertEquals(second.requests.filter((request) => request.uri !== HARDWARE_USD), [], "the mesh's hash is cached: never asked for")
        assertEquals(loaded(two, "go2"), 1, "drawn from the cache")
        releaseTwo()
    })
})

Deno.test("an announcement carries the USD: a changed one replaces what's drawn there, the unchanged mesh from the cache; the same one changes nothing", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection, requests, restart } = bus({ "go2": new Map([[HARDWARE_USD, DOG], [MESH_NAME, MESH]]) })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        const old = source.state.get().modules.get("go2")
        const edited = usdBytes(MESH_HASH, { frame: "go2/base_link", note: "# the module restarted with an edited USD" })
        const before = requests.length
        restart("go2", HARDWARE_USD, edited)
        await until(() => source.state.get().modules.get("go2") !== old && loaded(source, "go2") === 1)
        assertEquals(loaded(source, "go2"), 1, "drawn again")
        const now = source.state.get().modules.get("go2")!
        assertEquals(now.source, new TextDecoder().decode(edited), "the announced USD is the one drawn")
        assertEquals(requests.slice(before), [], "nothing asked: the USD came with the announcement, the mesh's hash didn't change")
        const sameAgain = source.state.get().modules.get("go2")
        const beforeSame = requests.length
        restart("go2", HARDWARE_USD, edited)
        await wait(20)
        assertEquals(requests.slice(beforeSame), [], "nothing asked")
        assertEquals(source.state.get().modules.get("go2"), sameAgain, "the same USD changes nothing")
        release()
    })
})

Deno.test("no IndexedDB: everything is fetched and still drawn", async () => {
    await withCache(null, async () => {
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, DOG], [MESH_NAME, MESH]]) })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        assertEquals(loaded(source, "go2"), 1)
        assertEquals(requests.filter((request) => request.uri === MESH_NAME).length, 1)
        release()
    })
})

Deno.test("a file whose bytes aren't the hash its USD declares is not drawn, not cached, and said loudly", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection } = bus({ "go2": new Map([[HARDWARE_USD, DOG], [MESH_NAME, stl(1)]]) })
        const errors: unknown[] = []
        const error = console.error
        console.error = (...args: unknown[]) => errors.push(args.join(" "))
        try {
            const source = new HardwareSource(connection, robotTf())
            const release = source.acquire()
            await until(() => !!source.state.get().modules.get("go2")?.unservable.size)
            await wait(20)
            assertEquals(loaded(source, "go2"), 0, "not drawn")
            assertEquals(await cachedBytes(MESH_HASH), null, "not kept under a hash it isn't")
            assertEquals(errors.length, 1)
            assert(String(errors[0]).includes(MESH_NAME))
            release()
        } finally {
            console.error = error
        }
    })
})

Deno.test("a file whose USD declares no hash: asked for on every load, never cached", async () => {
    await withCache(new IDBFactory(), async () => {
        const modules = { "go2": new Map([[HARDWARE_USD, usdBytes("", { frame: "go2/base_link" })], [MESH_NAME, MESH]]) }
        for (let load = 0; load < 2; load++) {
            resetHardwareCache()
            const { connection, requests } = bus(modules)
            const source = new HardwareSource(connection, robotTf())
            const release = source.acquire()
            await until(() => loaded(source, "go2") === 1)
            assertEquals(requests.filter((request) => request.uri === MESH_NAME).length, 1, `load ${load}: asked for once`)
            release()
            await wait(20)
        }
        assertEquals(await cachedBytes(MESH_HASH), null)
    })
})

Deno.test("the link coming back: what nobody answered is asked again, a drawn module's USD asked again", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, DOG], [MESH_NAME, MESH]]) })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        await wait(20)
        const before = requests.length
        connection.status.update({ state: "lost" })
        connection.status.update({ state: "connected" })
        await wait(20)
        const again = usdRequests(requests.slice(before))
        assertEquals(again.map((request) => request.namespace).sort(), ["", "go2", "go2/lidar"], "each once: the two that never answered, and go2 in case it restarted unseen")
        await wait(20)
        assertEquals(requests.slice(before).filter((request) => request.uri !== HARDWARE_USD), [], "an unchanged USD: nothing fetched again")
        release()
    })
})

Deno.test("a reply with empty data is a file named but not providable: given up on, not cached, asked no more", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, null]]), "go2/lidar": new Map([[HARDWARE_USD, LIDAR], [MESH_NAME, null]]) })
        const tf = robotTf()
        const source = new HardwareSource(connection, tf)
        const release = source.acquire()
        await until(() => source.state.get().modules.size === 2 && !!source.state.get().modules.get("go2/lidar")?.unservable.size)
        const dog = source.state.get().modules.get("go2")!
        assertEquals([dog.description, dog.problem?.includes("can't serve")], [null, true], "a module without pxr: answered, nothing drawn")
        const lidar = source.state.get().modules.get("go2/lidar")!
        assertEquals([lidar.description?.links.length, [...lidar.unservable], loaded(source, "go2/lidar")], [1, [MESH_NAME], 0])
        await wait(20)
        assertEquals(usdRequests(requests).filter((request) => request.namespace === "go2").length, 1, "its no-data USD reply is never asked again")
        const before = requests.length
        tf.set("go2/base_link", "go2/foot", [0, 0, -0.3], identity)
        await wait(20)
        assertEquals(requests.slice(before).map((request) => `${request.namespace}:${request.uri}`), [":root.usda"], "go2 answered, so isn't asked again; nor the mesh")
        assertEquals(await cachedBytes(MESH_HASH), null)
        release()
    })
})

Deno.test("a mesh layer's image is fetched by the module, named against the layer's own uri", async () => {
    await withCache(new IDBFactory(), async () => {
        const layer = new Uint8Array(Deno.readFileSync(new URL("./fixtures/textured.usda", import.meta.url)))
        const name = "arm/base_link/visual_0/geometry/textured.usda"
        const module = usdBytes(await sha256(layer), { frame: "go2/base_link", mesh: name })
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, module], [name, layer]]) })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => requests.some((request) => request.uri.endsWith(".png")))
        assertEquals(loaded(source, "go2"), 1, "the mesh layer read as a mesh")
        assertEquals(requests.filter((request) => request.uri.endsWith(".png")).map((request) => `${request.namespace}:${request.uri}`), ["go2:arm/base_link/visual_0/textures/wood.png"], "its ../textures/wood.png, from the same module")
        release()
    })
})

// dimos's own layout: the prim references a .usdc mesh layer, which its assetInfo names and hashes; the crate is one of the office's (6 quads)
const CRATE = new Uint8Array(Deno.readFileSync(new URL("./fixtures/office_box.usdc", import.meta.url)))
const CRATE_NAME = "files/meshes/office_box.usdc"
const CRATE_HASH = await sha256(CRATE)
const CRATE_DOG = usdBytes(CRATE_HASH, { frame: "go2/base_link", mesh: CRATE_NAME })
const crateFiles = () => new Map([[HARDWARE_USD, CRATE_DOG], [CRATE_NAME, CRATE]])

Deno.test("a mesh prim referencing a .usdc layer is drawn from the crate, asked for once and cached under the hash its USD declares", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection, requests } = bus({ "go2": crateFiles() })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        const geometry = source.state.get().modules.get("go2")!.geometries.get(CRATE_NAME)!
        assertEquals(geometry.attributes.position.count, 6 * 2 * 3, "pxr's 6 quads, as triangles")
        assertEquals(requests.filter((request) => request.uri === CRATE_NAME).length, 1, "nothing kept yet: asked for once")
        await wait(20)
        assert(await cachedBytes(CRATE_HASH), "kept under its declared hash")
        release()
    })
})

Deno.test("a reload: a .usdc whose hash the USD declares is drawn from the cache without asking the module", async () => {
    await withCache(new IDBFactory(), async () => {
        const modules = { "go2": crateFiles() }
        const first = bus(modules)
        const one = new HardwareSource(first.connection, robotTf())
        const releaseOne = one.acquire()
        await until(() => loaded(one, "go2") === 1)
        releaseOne()
        await wait(20)
        resetHardwareCache()
        const second = bus(modules)
        const two = new HardwareSource(second.connection, robotTf())
        const releaseTwo = two.acquire()
        await until(() => loaded(two, "go2") === 1)
        assertEquals(second.requests.filter((request) => request.uri === CRATE_NAME).length, 0, "a cache hit: never asked")
        assertEquals(loaded(two, "go2"), 1, "drawn from the cache")
        releaseTwo()
    })
})

Deno.test("a prim naming several files: the crate gets its own hex of the joined version (a cache hit on reload) and the bytes it's sent are checked against that", async () => {
    await withCache(new IDBFactory(), async () => {
        const decal = new TextEncoder().encode("a decal the description never draws")
        const hexes = [await sha256(decal), CRATE_HASH].map((hash) => hash.split(":")[1])
        // "files/meshes/a_decal.png" sorts before "files/meshes/office_box.usdc", so its hex comes first
        const joined = `sha256:${hexes.join(":")}`
        const module = usdBytes(joined, { frame: "go2/base_link", mesh: CRATE_NAME, also: "asset primvars:decal = @files/meshes/a_decal.png@" })
        const modules = { "go2": new Map([[HARDWARE_USD, module], [CRATE_NAME, CRATE]]) }
        const first = bus(modules)
        const one = new HardwareSource(first.connection, robotTf())
        const releaseOne = one.acquire()
        await until(() => loaded(one, "go2") === 1)
        releaseOne()
        await wait(20)
        assert(await cachedBytes(CRATE_HASH), "kept under the crate's own hex")
        resetHardwareCache()
        const second = bus(modules)
        const two = new HardwareSource(second.connection, robotTf())
        const releaseTwo = two.acquire()
        await until(() => loaded(two, "go2") === 1)
        assertEquals(second.requests.filter((request) => request.uri === CRATE_NAME).length, 0, "a cache hit: never asked")
        releaseTwo()
    })
    await withCache(new IDBFactory(), async () => {
        // the order swapped: the crate's bytes don't match the hex now in its place, so it's neither drawn nor kept
        const swapped = usdBytes(`sha256:${CRATE_HASH.split(":")[1]}:${MESH_HASH.split(":")[1]}`, { frame: "go2/base_link", mesh: CRATE_NAME, also: "asset primvars:decal = @files/meshes/a_decal.png@" })
        const { connection } = bus({ "go2": new Map([[HARDWARE_USD, swapped], [CRATE_NAME, CRATE]]) })
        const source = new HardwareSource(connection, robotTf())
        const error = console.error
        console.error = () => {}
        const release = source.acquire()
        await until(() => !!source.state.get().modules.get("go2")?.unservable.size)
        console.error = error
        assertEquals(loaded(source, "go2"), 0, "not drawn")
        await wait(20)
        assertEquals([await cachedBytes(MESH_HASH), await cachedBytes(CRATE_HASH)], [null, null], "kept under neither hash")
        release()
    })
})

Deno.test("a replay (no module answers): a .usdc comes from the backend by the hash its USD declares", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection } = bus({})
        const source = new HardwareSource(connection, robotTf())
        const DOG_HASH = await sha256(CRATE_DOG)
        const held = new Map([[DOG_HASH, CRATE_DOG], [CRATE_HASH, CRATE]])
        source.backend = (path) => {
            if (path === "api/hardware") {
                return Promise.resolve(Response.json({ modules: { go2: { [HARDWARE_USD]: DOG_HASH } } }))
            }
            const bytes = held.get(decodeURIComponent(path.replace("api/hardware/files/", "")))
            return Promise.resolve(bytes ? new Response(bytes as unknown as BodyInit) : new Response("{}", { status: 404 }))
        }
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        assertEquals(loaded(source, "go2"), 1, "the crate drawn from the backend's copy")
        release()
    })
})

Deno.test("a replay (no module answers): the hardware comes from the backend's cache, which a recording filled", async () => {
    await withCache(new IDBFactory(), async () => {
        const { connection, requests } = bus({})
        const tf = robotTf()
        const source = new HardwareSource(connection, tf)
        const DOG_HASH = await sha256(DOG)
        const held = new Map([[DOG_HASH, DOG], [MESH_HASH, MESH]])
        const asked: string[] = []
        source.backend = (path) => {
            asked.push(path)
            if (path === "api/hardware") {
                return Promise.resolve(Response.json({ modules: { go2: { [HARDWARE_USD]: DOG_HASH, [MESH_NAME]: MESH_HASH } } }))
            }
            const bytes = held.get(decodeURIComponent(path.replace("api/hardware/files/", "")))
            return Promise.resolve(bytes ? new Response(bytes as unknown as BodyInit) : new Response("{}", { status: 404 }))
        }
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        assertEquals(loaded(source, "go2"), 1, "the dog drawn from the backend's copies")
        assertEquals(source.state.get().modules.has("go2/lidar"), false, "the backend never had the lidar")
        assertEquals(asked.filter((path) => path === "api/hardware").length, 1, "the backend's list asked once")
        assert(usdRequests(requests).length >= 1, "the modules were asked first, as always")
        release()
    })
})

Deno.test("a module's links placed at their tf frames, its root by tf", () => {
    const tf = robotTf()
    const kinematicsOf = (root: string) => new Kinematics({ name: "arm", base_link: root, base_frame: root, base_pose: { xyz: [0, 0, 0], quat: [0, 0, 0, 1] }, joint_names: [], joints: [], links: [{ name: root, visuals: [], collisions: [] }] })
    const poses = modulePoses(kinematicsOf("go2/lidar/base_link"), (frame) => tf.lookup(frame, "world"))!
    assertEquals(new THREE.Vector3().setFromMatrixPosition(poses.get("go2/lidar/base_link")!).toArray(), [1, 0, 0.3], "the lidar's base_link under the dog's")
    assertEquals(modulePoses(kinematicsOf("spot/base_link"), (frame) => tf.lookup(frame, "world")), null, "no tf for its root: not placed")
})

Deno.test("a USD naming a sublayer: the sublayer is asked for, and the USD read again with it composed in", async () => {
    await withCache(new IDBFactory(), async () => {
        const root = new TextEncoder().encode(`#usda 1.0
(
    defaultPrim = "go2"
    subLayers = [@./files/body.usda@]
)
`)
        const body = new TextEncoder().encode(usd(MESH_HASH, { frame: "go2/base_link" }).replace(/^#usda 1.0\n\(\n[^)]*\)\n/, "#usda 1.0\n"))
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, root], ["files/body.usda", body], [MESH_NAME, MESH]]) })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 1)
        assertEquals(requests.filter((request) => request.uri === "files/body.usda").length, 1, "the sublayer asked for once")
        assertEquals(source.state.get().modules.get("go2")?.description?.links.map((link) => link.name), ["go2/base_link"], "its body drawn from the sublayer")
        release()
    })
})

Deno.test("a nested layer's ../ names are asked for as the uris they reach from its own uri (files/parts/g.usda + ../y.usda is files/y.usda)", async () => {
    await withCache(new IDBFactory(), async () => {
        const root = new TextEncoder().encode(`#usda 1.0
(
    defaultPrim = "go2"
    subLayers = [@files/parts/g.usda@]
)
`)
        const strip = (text: string) => text.replace(/^#usda 1.0\n\(\n[^)]*\)\n/, "#usda 1.0\n")
        const nested = new TextEncoder().encode(strip(usd(MESH_HASH, { frame: "go2/base_link", mesh: "../meshes/arm.stl" })).replace("#usda 1.0\n", "#usda 1.0\n(\n    subLayers = [@../y.usda@]\n)\n"))
        const weaker = new TextEncoder().encode(strip(usd("", { frame: "go2/head", mesh: "meshes/head.stl" })))
        const { connection, requests } = bus({ "go2": new Map([[HARDWARE_USD, root], ["files/parts/g.usda", nested], ["files/y.usda", weaker], ["files/meshes/arm.stl", MESH], ["files/meshes/head.stl", MESH]]) })
        const source = new HardwareSource(connection, robotTf())
        const release = source.acquire()
        await until(() => loaded(source, "go2") === 2)
        const asked = requests.map((request) => request.uri)
        assert(asked.includes("files/y.usda"), "the nested sublayer, resolved against files/parts/g.usda")
        assert(asked.includes("files/meshes/head.stl"), "a mesh the weaker layer names, resolved against files/y.usda")
        assertEquals(asked.filter((uri) => uri.includes("..") || uri.startsWith("meshes/")), [], "nothing asked for as authored")
        const module = source.state.get().modules.get("go2")!
        assert(module.geometries.has("files/meshes/arm.stl"), "the nested layer's ../meshes/arm.stl")
        assertEquals(module.hashes.get("files/meshes/arm.stl"), MESH_HASH, "its declared sha256 by the uri it reaches")
        assert(["go2/base_link", "go2/head"].every((frame) => module.frames.includes(frame)), "both layers composed in")
        release()
    })
})

Deno.test("a module naming a frame (DimosFramesAPI): that link is looked up by its named tf frame, an unnamed one by its prim path", async () => {
    await withCache(new IDBFactory(), async () => {
        const named = new TextEncoder().encode(`#usda 1.0
(
    defaultPrim = "arm"
)
def Xform "left"
{
    def Xform "arm" (
        prepend apiSchemas = ["DimosFramesAPI"]
    )
    {
        string dimos:namespace = "left"
        rel dimos:frame:left:cuff = </left/arm/wrist>
        def Xform "wrist" (
            prepend apiSchemas = ["PhysicsRigidBodyAPI"]
        )
        {
        }
    }
}
`)
        const { connection } = bus({ "left": new Map([[HARDWARE_USD, named]]) })
        const tf = new TfGraph()
        tf.set("world", "left/arm", [1, 0, 0], identity)
        tf.set("left/arm", "left/cuff", [0, 0, 0.5], identity)
        const source = new HardwareSource(connection, tf)
        const release = source.acquire()
        await until(() => !!source.state.get().modules.get("left")?.description)
        const module = source.state.get().modules.get("left")!
        assertEquals(moduleFrame("left/arm/wrist", module.namedFrames), "left/cuff", "the named prim is its rel's tf frame")
        assertEquals(moduleFrame("left/arm", module.namedFrames), "left/arm", "an unnamed prim is its prim path")
        assert(module.frames.includes("left/cuff") && !module.frames.includes("left/arm/wrist"), "tf's hardware frames are the named ones")
        assert(tf.isHardwareFrame("left/cuff"))
        const links = module.description!.links.map((link) => link.name)
        const kinematics = new Kinematics({ name: "arm", base_link: "left/arm", base_frame: "left/arm", base_pose: { xyz: [0, 0, 0], quat: [0, 0, 0, 1] }, joint_names: [], joints: [], links: links.map((name) => ({ name, visuals: [], collisions: [] })) })
        const poses = modulePoses(kinematics, (frame) => tf.lookup(frame, "world"), module.namedFrames)!
        assertEquals(new THREE.Vector3().setFromMatrixPosition(poses.get("left/arm/wrist")!).toArray(), [1, 0, 0.5], "the wrist drawn at left/cuff")
        release()
    })
})
