// The theme-test page past its setup (main.tsx loads it once env.ts has run): the real Controller (App.tsx, every layer
// type) on a stand-in bus that carries fixed samples (samples.ts), in one of its sections (sections.ts).
import { at, section, T0 } from "./env.ts"
import { createRoot } from "react-dom/client"
import { AppProvider } from "dimos-react"
import "../styles.css"
import "../layers/index.ts"
import { loadSettings } from "../core/store.ts"
import { startDomain, startNamespace } from "../core/namespace.ts"
import { DriveCore } from "../core/driveCore.ts"
import { Connection, type LiveHandle, type Message, parseKey, type SubscribeOptions, type Topic } from "../core/transport.ts"
import { RunWatch } from "../core/runs.ts"
import { CloudStream } from "../core/cloudQuality.ts"
import { App } from "../App.tsx"
import type { ViewerApp } from "../core/app.ts"
import { openSettingsDrawer } from "../ui/settingsDrawerState.ts"
import { openOverlay } from "../ui/overlay.ts"
import { KEYS } from "./sections.ts"
import { decodedClouds, SAMPLE_SPACING_MS, samples } from "./samples.ts"

const messages = samples()
const clouds = decodedClouds()
const topics: Topic[] = Object.values(KEYS).map((key) => parseKey(key)!).sort((a, b) => a.name.localeCompare(b.name))

/** a still test card as a camera's video (a canvas stream: the panel shows it as it would H.264) */
function cameraStream(): MediaStream | null {
    const canvas = document.createElement("canvas")
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext("2d")
    if (!context || !canvas.captureStream) {
        return null
    }
    const bars = ["#c0c0c0", "#c0c000", "#00c0c0", "#00c000", "#c000c0", "#c00000", "#0000c0"] // theme-ok: theme-test sample data
    bars.forEach((color, index) => {
        context.fillStyle = color
        context.fillRect((index * 640) / 7, 0, 640 / 7 + 1, 260)
    })
    const ramp = context.createLinearGradient(0, 0, 640, 0)
    ramp.addColorStop(0, "#000") // theme-ok: theme-test sample data
    ramp.addColorStop(1, "#fff") // theme-ok: theme-test sample data
    context.fillStyle = ramp
    context.fillRect(0, 260, 640, 100)
    return canvas.captureStream(0)
}
let stream: MediaStream | null | undefined
const pictured = new Set<string>()

/** a depth frame (16UC1, mm): a floor ramp and a box */
function depthImage() {
    const width = 160, height = 120
    const data = new Uint16Array(width * height)
    for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
            const inBox = column > 60 && column < 110 && row > 40 && row < 95
            data[row * width + column] = inBox ? 1400 : row < 30 ? 0 : 6000 - row * 35 + column * 3
        }
    }
    return { width, height, encoding: "16UC1", data }
}

function messageOf(key: string, bytes: Uint8Array, extra: Partial<Message> = {}): Message {
    return { key, kind: "put", bytes, timestamp: T0, seq: 0, ...extra } as Message
}

/** what the page measures against the clock, fixed: TF ages (the TF panel's "ms"), the renderer's fps and frame time */
const pinned = new WeakSet<ViewerApp>()
function pinClocks(app: ViewerApp) {
    if (pinned.has(app)) {
        return
    }
    pinned.add(app)
    app.tf.now = () => T0
    const stats = app.viewer.stats
    const real = stats.get.bind(stats)
    // one object per real snapshot (useSyncExternalStore wants the same one back until it changes)
    let last: { from: ReturnType<typeof real>; shown: ReturnType<typeof real> } | null = null
    stats.get = () => {
        const from = real()
        if (last?.from !== from) {
            last = { from, shown: { ...from, fps: 60, frameMs: 1.25 } }
        }
        return last.shown
    }
}

/** the samples on `key` (a `**` key: every sample key under it) */
function deliver(key: string, options: SubscribeOptions, onMessage: (message: Message) => void) {
    if (window.__lv) {
        pinClocks(window.__lv)
    }
    const encoding = (options as { encoding?: string }).encoding ?? ""
    if (encoding === "dimos_lcm_pointcloud2") {
        const cloud = clouds[key]
        if (cloud) {
            onMessage(messageOf(key, new Uint8Array(), { decoded: cloud, header: { frameId: cloud.frameId, stamp: T0 / 1000 } } as Partial<Message>))
        }
        return
    }
    if (encoding.endsWith("depth")) {
        onMessage(messageOf(key, new Uint8Array(), { decoded: depthImage(), header: { frameId: "camera_optical" } } as Partial<Message>))
        return
    }
    if (encoding.endsWith("image")) {
        // once per camera: a second delivery (a resubscribe) would count as a frame rate, which depends on timing
        if (pictured.has(key)) {
            return
        }
        pictured.add(key)
        stream ??= cameraStream()
        onMessage(messageOf(key, new Uint8Array(), { mediaStream: stream, video: { width: 640, height: 360 }, header: { frameId: "camera_optical" } } as Partial<Message>))
        return
    }
    if (key.includes("**")) {
        if (key.endsWith("/files.File")) {
            const prefix = key.slice(0, key.indexOf("/**"))
            for (const [sampleKey, list] of Object.entries(messages)) {
                if (sampleKey.startsWith(prefix)) {
                    list.forEach((bytes) => onMessage(messageOf(sampleKey, bytes)))
                }
            }
        }
        return
    }
    const list = messages[key] ?? []
    // a history (plots): spaced out, ending now
    list.forEach((bytes, index) => at(T0 - (list.length - 1 - index) * SAMPLE_SPACING_MS, () => onMessage(messageOf(key, bytes, { timestamp: T0 - (list.length - 1 - index) * SAMPLE_SPACING_MS, seq: index }))))
}

// the stand-in bus: connected at once, every sample topic listed, a subscription answered with its samples
Connection.prototype.start = function (this: Connection) {
    // with no blueprint running, no streams either (streams would read as a blueprint run from a terminal)
    this.status.update({ state: "connected", topics: section.noRun ? [] : topics, namespaces: [], droppedPerSecond: 0, rttMs: 24, throughputBytesPerSec: 1_840_000, error: null })
    return Promise.resolve()
}
Connection.prototype.subscribe = function (key: string, options: SubscribeOptions, onMessage: (message: Message) => void): LiveHandle {
    let open = true
    setTimeout(() => open && deliver(key, options, onMessage), 0)
    const handle = () => {
        open = false
    }
    return Object.assign(handle, {
        update: () => Promise.resolve(),
        ready: () => Promise.resolve(),
        watchVideoLatency: () => () => {},
        videoLatency: () => null,
        problem: () => null,
    })
}
Connection.prototype.bridgeNow = () => T0 + 40
Connection.prototype.latencyMs = () => 24
Connection.prototype.reconnect = () => Promise.resolve()
Connection.prototype.takeBack = () => Promise.resolve(true)
Connection.prototype.gatewayStats = () => null
Connection.prototype.command = () => {}
// a cloud's rate is measured against the clock: a fixed one instead
CloudStream.prototype.sample = () => ({ hz: 2, pointsPerSecond: 31_200, bytesPerSecond: 264_000 })
RunWatch.prototype.start = function (this: RunWatch) {
    const running = section.noRun ? [] : ["unitree-go2"]
    this.state.set({ known: true, desktop: true, dimosInstalled: true, running, starting: null, runId: section.noRun ? null : "theme-test", blueprints: Object.fromEntries(running.map((name) => [name, null])) })
}
RunWatch.prototype.refresh = () => Promise.resolve()

/** once the page is up: what the section opens */
function openSection() {
    const click = (selector: string) => document.querySelector<HTMLElement>(selector)?.click()
    const phone = !!document.querySelector('[data-testid="phone-corners"]')
    const open = section.open ?? ""
    if (open.startsWith("cog:")) {
        return click(`.panel-cog[data-for="${open.slice(4)}"]`)
    }
    switch (open) {
        case "drawer":
            return phone ? click('[data-testid="panel-list"]') : openSettingsDrawer()
        case "folds":
            // a phone's one panel is short: its body scrolled to the open folds
            return phone && document.querySelector(".set-advanced-title")?.scrollIntoView({ block: "start" })
        case "layers":
            return click(".scene-clouds")
        case "palette":
            return openOverlay("palette")
        case "help":
            return openOverlay("help")
        case "network":
            click('[data-testid="bar-link"]')
            // its first focusable button scrolls a phone's modal to the bottom: back to the top
            return setTimeout(() => document.querySelectorAll('[data-testid="network-modal"], [data-testid="network-modal"] *').forEach((element) => (element.scrollTop = 0)), 300)
        case "gamepad":
            return [...document.querySelectorAll<HTMLElement>(".set-link")].find((link) => link.textContent?.includes("Remap buttons"))?.click()
        case "menu": {
            const canvas = document.querySelector("canvas")
            if (!canvas) {
                return
            }
            const box = canvas.getBoundingClientRect()
            const init = { bubbles: true, clientX: box.left + box.width * 0.45, clientY: box.top + box.height * 0.55, button: 2, buttons: 2, pointerId: 1, pointerType: "mouse" }
            canvas.dispatchEvent(new PointerEvent("pointerdown", init))
            canvas.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }))
            canvas.dispatchEvent(new MouseEvent("contextmenu", init))
        }
    }
}

await loadSettings()
startNamespace()
startDomain(section.noRun ? null : "theme-test")
const core = new DriveCore()
createRoot(document.getElementById("root")!).render(
    <AppProvider url={false}>
        <App core={core} />
    </AppProvider>,
)
// once the 3D view is in (it loads after the page: src/scene.ts) and the samples are drawn: open what the section shows,
// then, two frames later, say the page is ready (html[data-theme-test-ready], what the screenshot tool waits for)
const view3d = new Promise<void>((resolve) => {
    const check = () => (window.__page?.view3d.get().app ? resolve() : requestAnimationFrame(check))
    check()
})
view3d.then(() => setTimeout(() => {
    openSection()
    window.__lv?.viewer.requestRender()
    setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => (document.documentElement.dataset.themeTestReady = "1"))), 500)
}, 1500))
