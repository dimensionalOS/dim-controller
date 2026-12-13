// Camera latency/quality presets (core/videoQuality.ts) reach the bridge as subscription options; a change updates it in place.
import { assertEquals } from "jsr:@std/assert@1"
import { DEPTH_OPTIONS, DEPTH_PREVIEW_OPTIONS, needsNewReceiver, optionChanges, panelStreams, PREVIEW_OPTIONS, setHiddenGraceMs, streamOptions, VideoSources } from "../src/core/video.ts"
import { loadQuality, presetFor, QUALITY_PRESETS, saveQuality } from "../src/core/videoQuality.ts"
import type { Connection, Message, SubscribeOptions, SubscriptionUpdate } from "../src/core/transport.ts"
import { PRIORITY_TIERS } from "../src/core/bandwidth.ts"

/** a camera not in the main view (none of these tests put one there) */
const SIDE = PRIORITY_TIERS.viewed

function fakeConnection({ refuseUpdates = false } = {}) {
    const subscriptions: { key: string; options: SubscribeOptions; open: boolean; openBefore: number; updates: SubscriptionUpdate[]; onMessage: (message: Message) => void }[] = []
    const connection = {
        subscribe(key: string, options: SubscribeOptions, onMessage: (message: Message) => void) {
            const openBefore = subscriptions.filter((other) => other.open).length
            const entry = { key, options, open: true, openBefore, updates: [] as SubscriptionUpdate[], onMessage }
            subscriptions.push(entry)
            const stop = () => (entry.open = false)
            return Object.assign(stop, {
                update(changes: SubscriptionUpdate) {
                    if (refuseUpdates) {
                        return Promise.reject(new Error("unknown op updateSubscription"))
                    }
                    entry.updates.push(changes)
                    const options: Record<string, unknown> = { ...entry.options }
                    for (const [name, value] of Object.entries(changes)) {
                        value === null ? delete options[name] : (options[name] = value)
                    }
                    entry.options = options as SubscribeOptions
                    return Promise.resolve()
                },
            })
        },
    }
    return { connection: connection as unknown as Connection, subscriptions }
}

const camera = { key: "dimos/color_image/sensor_msgs.Image", name: "/color_image", type: "sensor_msgs.Image" }
const preset = (id: string) => QUALITY_PRESETS.find((preset) => preset.id === id)!.options


/** past the task a release happened in, and a grace time of 0: when a stream let go of really closes (core/video.ts) */
const settled = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
}
// a stream nobody shows closes at once in these tests (the app keeps it Settings → Cameras → Keep when hidden; another
// test file's app may have set that, so each test sets its own)

Deno.test("a color camera subscribes with the viewer's preset; changing it updates the running subscription and is remembered", async () => {
    setHiddenGraceMs(0)
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    const source = sources.acquire(camera)
    assertEquals(subscriptions.length, 1)
    assertEquals(subscriptions[0].options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image" }, "balanced: the gateway's defaults at the camera's rate")
    sources.setQuality(camera, "latency")
    await Promise.resolve()
    assertEquals(subscriptions.length, 1, "no resubscribe: the same subscription takes the preset")
    assertEquals(subscriptions[0].options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image", ...preset("latency") })
    assertEquals(source.quality.get().quality, "latency")
    assertEquals(loadQuality(camera.key), "latency")
    sources.setQuality(camera, "quality")
    await Promise.resolve()
    // what Low latency set and High quality doesn't goes back to the gateway's default
    assertEquals(subscriptions[0].updates[1].maxResolution, null)
    assertEquals(subscriptions[0].options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image", ...preset("quality") })
    assertEquals(subscriptions[0].options.playoutDelay, [100, 400], "High quality buffers for smooth playout")
    sources.setQuality(camera, "balanced")
    await Promise.resolve()
    // leaving High quality's buffered playout takes a fresh receiver (Firefox froze on the change in place)
    assertEquals(subscriptions.map((entry) => entry.open), [false, true])
    assertEquals(subscriptions[1].openBefore, 0, "the old subscription closes first")
    assertEquals(subscriptions[1].options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image" })
    sources.setQuality(camera, "latency")
    await Promise.resolve()
    assertEquals(subscriptions.length, 2, "between low-latency presets: in place again")
    assertEquals(subscriptions[1].options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image", ...preset("latency") })
    sources.setQuality(camera, "quality")
    sources.release(camera)
    await settled()
    assertEquals(subscriptions.every((entry) => !entry.open), true)
    // the next viewer session starts on the saved preset
    const again = new VideoSources(connection)
    again.acquire(camera)
    assertEquals(subscriptions.at(-1)!.options.maxBitrate, 20_000_000)
    assertEquals(subscriptions.at(-1)!.options.maxHz, undefined, "no preset caps the rate (only a stream nobody shows runs slow)")
})

Deno.test("a gateway that refuses the update gets a new subscription with the preset", async () => {
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection({ refuseUpdates: true })
    const sources = new VideoSources(connection)
    sources.acquire(camera)
    sources.setQuality(camera, "latency")
    await new Promise((resolve) => setTimeout(resolve, 0))
    assertEquals(subscriptions.map((entry) => entry.open), [false, true])
    assertEquals(subscriptions[1].openBefore, 0, "the old subscription closes first (the client gives the new one a fresh transceiver)")
    assertEquals(subscriptions[1].options, { delivery: "latest", bandwidthPriority: SIDE, ...preset("latency"), encoding: "dimos_lcm_image" })
})

Deno.test("needsNewReceiver: only a change from buffered playout back to low-latency rendering", () => {
    assertEquals(needsNewReceiver(preset("quality"), preset("latency")), true)
    assertEquals(needsNewReceiver(preset("quality"), preset("balanced")), true)
    assertEquals(needsNewReceiver(preset("quality"), PREVIEW_OPTIONS), true)
    assertEquals(needsNewReceiver(preset("balanced"), preset("quality")), false)
    assertEquals(needsNewReceiver(preset("latency"), preset("balanced")), false)
    assertEquals(needsNewReceiver({ playoutDelay: [0, 400] }, {}), false, "min 0 and max <= 500 ms is low latency too")
    assertEquals(needsNewReceiver({ playoutDelay: [0, 600] }, {}), true)
})

Deno.test("optionChanges: the new preset's options, null for the ones only the old set", () => {
    assertEquals(optionChanges(presetFor("latency").options, presetFor("balanced").options), { maxResolution: null, qualityToHzTradeoff: null })
    assertEquals(optionChanges(presetFor("balanced").options, presetFor("latency").options), preset("latency"))
})

Deno.test("a saved preset from before the latency/quality axis maps to its nearest", () => {
    localStorage.clear()
    for (const [old, now] of [["auto", "balanced"], ["smooth", "latency"], ["sharp", "quality"], ["nonsense", "balanced"]]) {
        saveQuality(camera.key, old as never)
        assertEquals(loadQuality(camera.key), now)
    }
    assertEquals(presetFor(undefined).id, "balanced")
})

Deno.test("depth stays lossless whatever the preset", () => {
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    const depth = { key: "dimos/depth_image/sensor_msgs.Image", name: "/depth_image", type: "sensor_msgs.Image" }
    sources.acquire(depth)
    sources.setQuality(depth, "latency")
    assertEquals(subscriptions.length, 1)
    assertEquals(subscriptions[0].options.encoding, "dimos_lcm_depth")
})

Deno.test("an H.264/H.265 camera (foxglove_msgs.CompressedVideo) is a color camera the gateway decodes, whatever its name", () => {
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire({ key: "dimos/front_camera/foxglove_msgs.CompressedVideo", name: "/front_camera", type: "foxglove_msgs.CompressedVideo" })
    sources.acquire({ key: "dimos/depth_cam/foxglove_msgs.CompressedVideo", name: "/depth_cam", type: "foxglove_msgs.CompressedVideo" })
    assertEquals(subscriptions.map((subscription) => [subscription.options.encoding, subscription.options.delivery]), [["dimos_lcm_compressed_video", "latest"], ["dimos_lcm_compressed_video", "latest"]])
})

// Cameras in 3D: the 3D view's projection and a camera panel share one subscription per topic. Alone, the 3D view
// takes a small, slow stream; a panel opening over it switches that same subscription to the panel's preset, and
// closing it switches back; the last user going stops it.
const depthCamera = { key: "dimos/depth_image/sensor_msgs.Image", name: "/depth_image", type: "sensor_msgs.Image" }

Deno.test("cameras in 3D: alone, the 3D view subscribes small and slow", async () => {
    setHiddenGraceMs(0)
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire(camera, "preview")
    assertEquals(subscriptions.length, 1)
    assertEquals(subscriptions[0].options, { delivery: "latest", bandwidthPriority: SIDE, ...PREVIEW_OPTIONS, encoding: "dimos_lcm_image" })
    assertEquals(subscriptions[0].options.maxHz! <= 5, true)
    sources.release(camera, "preview")
    await settled()
    assertEquals(subscriptions[0].open, false, "setting off or the 3D view collapsed: the preview is dropped")
})

Deno.test("cameras in 3D: a panel opening shares the 3D view's subscription at its preset, closing it goes back to the preview", async () => {
    setHiddenGraceMs(0)
    localStorage.clear()
    saveQuality(camera.key, "quality")
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    const preview = sources.acquire(camera, "preview")
    const viewed = sources.acquire(camera, "view")
    await Promise.resolve()
    assertEquals(viewed, preview, "one source: the 3D view's texture and the panel play the same stream")
    assertEquals(subscriptions.length, 1, "no second subscription")
    assertEquals(subscriptions[0].options, { delivery: "latest", bandwidthPriority: SIDE, ...preset("quality"), encoding: "dimos_lcm_image" })
    // a preset change while viewed applies to the shared stream (from High quality's buffered playout: a fresh receiver)
    sources.setQuality(camera, "latency")
    await Promise.resolve()
    assertEquals(subscriptions.map((entry) => entry.open), [false, true])
    assertEquals(subscriptions[1].options, { delivery: "latest", bandwidthPriority: SIDE, ...preset("latency"), encoding: "dimos_lcm_image" })
    // the panel collapses: back to the preview on the same subscription
    sources.release(camera, "view")
    await settled()
    await Promise.resolve()
    assertEquals(subscriptions.length, 2)
    assertEquals(subscriptions[1].open, true)
    assertEquals(subscriptions[1].options, { delivery: "latest", bandwidthPriority: SIDE, ...PREVIEW_OPTIONS, encoding: "dimos_lcm_image" })
    // a preset change while only previewed is remembered for when a panel opens, the preview unchanged
    sources.setQuality(camera, "balanced")
    await Promise.resolve()
    assertEquals(subscriptions[1].options, { delivery: "latest", bandwidthPriority: SIDE, ...PREVIEW_OPTIONS, encoding: "dimos_lcm_image" })
    sources.release(camera, "preview")
    await settled()
    assertEquals(subscriptions[1].open, false)
})

Deno.test("cameras in 3D: a panel already open keeps its stream when the 3D view joins and leaves", async () => {
    setHiddenGraceMs(0)
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire(camera, "view")
    sources.acquire(camera, "preview")
    sources.release(camera, "preview")
    await settled()
    await Promise.resolve()
    assertEquals(subscriptions.length, 1)
    assertEquals(subscriptions[0].updates, [], "the panel's stream never changes for the 3D view")
    assertEquals(subscriptions[0].open, true)
    // a release by a user that holds none changes nothing
    sources.release(camera, "preview")
    await settled()
    assertEquals(subscriptions[0].open, true)
    sources.release(camera, "view")
    await settled()
    assertEquals(subscriptions[0].open, false)
})

Deno.test("cameras in 3D: a depth camera previews at a few Hz, full rate while its panel is open", async () => {
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire(depthCamera, "preview")
    assertEquals(subscriptions[0].options.maxHz, DEPTH_PREVIEW_OPTIONS.maxHz)
    sources.acquire(depthCamera, "view")
    await Promise.resolve()
    assertEquals(subscriptions.length, 1)
    assertEquals(subscriptions[0].options.maxHz, DEPTH_OPTIONS.maxHz)
})

Deno.test("streamOptions: any panel on screen means the full stream", () => {
    assertEquals(streamOptions(false, { view: 0, preview: 1 }, "quality"), { ...PREVIEW_OPTIONS, bandwidthPriority: SIDE })
    assertEquals(streamOptions(false, { view: 1, preview: 1 }, "quality"), { ...preset("quality"), bandwidthPriority: SIDE })
    assertEquals(streamOptions(true, { view: 0, preview: 2 }, "balanced"), { ...DEPTH_PREVIEW_OPTIONS, bandwidthPriority: PRIORITY_TIERS.bulk })
    assertEquals(streamOptions(true, { view: 1, preview: 0 }, "balanced"), { ...DEPTH_OPTIONS, bandwidthPriority: PRIORITY_TIERS.bulk })
    // the main view's camera is raised (as the lidar), the others keep the default
    assertEquals(streamOptions(false, { view: 1, preview: 0 }, "quality", true).bandwidthPriority, PRIORITY_TIERS.sensors)
})

Deno.test("panelStreams: a camera panel holds its stream only while on screen in a visible tab", () => {
    const shown = { hidden: false, collapsed: false }
    assertEquals(panelStreams(shown, false), true)
    assertEquals(panelStreams({ ...shown, collapsed: true }, false), false, "minimized")
    assertEquals(panelStreams({ ...shown, hidden: true }, false), false, "a shut drawer, a rail hidden by focus")
    assertEquals(panelStreams(shown, true), false, "a hidden browser tab")
    assertEquals(panelStreams(undefined, false), false, "not laid out")
})

// what a camera panel does as it's minimized and shown again: its stream and its quality hook each hold a "view" use
Deno.test("minimizing a camera panel unsubscribes it; showing it subscribes again", async () => {
    setHiddenGraceMs(0)
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire(camera, "view")
    sources.acquire(camera, "view")
    assertEquals(subscriptions.filter((entry) => entry.open).length, 1)
    sources.release(camera, "view")
    await settled()
    sources.release(camera, "view")
    await settled()
    assertEquals(subscriptions.filter((entry) => entry.open).length, 0, "minimized: nothing left for the gateway to send")
    sources.acquire(camera, "view")
    assertEquals(subscriptions.filter((entry) => entry.open).length, 1, "shown: one subscription again")
    assertEquals(subscriptions.at(-1)!.options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image" })
})

Deno.test("minimizing a camera panel leaves the 3D view's projection of it subscribed (at the preview), and the other way round", async () => {
    setHiddenGraceMs(0)
    localStorage.clear()
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    const projection = sources.acquire(camera, "preview")
    sources.acquire(camera, "view")
    sources.acquire(camera, "view")
    sources.release(camera, "view")
    await settled()
    sources.release(camera, "view")
    await settled()
    await Promise.resolve()
    const open = subscriptions.filter((entry) => entry.open)
    assertEquals(open.length, 1, "the 3D view's texture keeps its stream")
    assertEquals(open[0].options, { delivery: "latest", bandwidthPriority: SIDE, ...PREVIEW_OPTIONS, encoding: "dimos_lcm_image" }, "down to the small, slow preview")
    assertEquals(sources.acquire(camera, "preview"), projection, "still the same source the texture plays")
    sources.release(camera, "preview")
    await settled()
    // the 3D view leaving doesn't touch a shown panel's stream
    sources.acquire(camera, "view")
    await Promise.resolve()
    sources.release(camera, "preview")
    await settled()
    assertEquals(subscriptions.filter((entry) => entry.open).length, 1)
    assertEquals(subscriptions.filter((entry) => entry.open)[0].options, { delivery: "latest", bandwidthPriority: SIDE, encoding: "dimos_lcm_image" })
})

Deno.test("a source's frame_id comes off its images' message header; null when they carry none (an older gateway)", () => {
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    const source = sources.acquire(camera, "preview")
    assertEquals(source.frame.get().frameId, undefined, "nothing yet")
    const message = (header?: { frameId: string }) => ({ key: camera.key, kind: "put", bytes: new Uint8Array(), timestamp: 0, seq: 0, ...(header ? { header: { stamp: 1, sec: 1, nanosec: 0, ...header } } : {}) }) as Message
    subscriptions[0].onMessage(message())
    assertEquals(source.frame.get().frameId, null)
    let changes = 0
    source.frame.subscribe(() => changes++)
    subscriptions[0].onMessage(message({ frameId: "camera_optical" }))
    subscriptions[0].onMessage(message({ frameId: "camera_optical" }))
    assertEquals(source.frame.get().frameId, "camera_optical")
    assertEquals(changes, 1, "set only when it changes, not every frame")
})

Deno.test("a camera letting go of its stream and taking it back in the same task (a move main ⇄ mini) keeps the running subscription", async () => {
    setHiddenGraceMs(0)
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire(camera)
    sources.release(camera)
    sources.acquire(camera)
    await settled()
    assertEquals(subscriptions.map((entry) => entry.open), [true], "no close, no second subscription")
    sources.release(camera)
    await settled()
    assertEquals(subscriptions.map((entry) => entry.open), [false], "let go for good: it closes")
})

Deno.test("a camera nobody shows keeps its stream, small, slow and given up first, for the grace time; shown again it's the same subscription at full", async () => {
    const { connection, subscriptions } = fakeConnection()
    const sources = new VideoSources(connection)
    sources.acquire(camera)
    const full = subscriptions[0].options
    setHiddenGraceMs(60_000)
    try {
        sources.release(camera)
        await settled()
        assertEquals(subscriptions.map((entry) => entry.open), [true], "still open in the grace time")
        assertEquals(subscriptions[0].options.bandwidthPriority, PRIORITY_TIERS.bulk)
        assertEquals(subscriptions[0].options.maxHz, PREVIEW_OPTIONS.maxHz)
        sources.acquire(camera)
        await settled()
        assertEquals(subscriptions.length, 1, "no new subscription")
        assertEquals(subscriptions[0].options, full, "back to its full options in place")
    } finally {
        setHiddenGraceMs(0)
        sources.release(camera)
        await settled()
    }
})
