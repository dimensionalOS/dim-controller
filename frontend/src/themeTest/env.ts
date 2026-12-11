// The theme-test page's world, set up before any of the app's modules load: a frozen clock, no network (fetch answers
// from fixed samples, sockets and peers never open) and the backend settings (the layout) of the section asked for
// (?section=<name>). Imports nothing of the app's, so it runs first.
import { SECTIONS, type Section, workspaceOf } from "./sections.ts"

/** the frozen wall clock (ms): every Date.now() on the page, and the sample messages' stamps */
export const T0 = Date.UTC(2026, 11, 1, 17, 30, 0)
let now = T0
/** runs `run` with Date.now() at `at` (a plot sample's arrival), then back to T0 */
export function at<T>(time: number, run: () => T): T {
    now = time
    try {
        return run()
    } finally {
        now = T0
    }
}
Date.now = () => now

const params = new URLSearchParams(location.search)
const wanted = params.get("section") ?? "main"
export const section: Section = SECTIONS.find((each) => each.name === wanted) ?? SECTIONS[0]
// ui/useMobile.ts QUERY
export const mobile = matchMedia("(max-width: 720px), (pointer: coarse) and (max-width: 1024px)").matches

// per-viewer conveniences the page keeps in localStorage: a clean, fixed start every load
try {
    const skin = localStorage.getItem("portal.theme")
    const corners = localStorage.getItem("portal.corners")
    localStorage.clear()
    if (skin) {
        localStorage.setItem("portal.theme", skin)
    }
    if (corners) {
        localStorage.setItem("portal.corners", corners)
    }
    // the right-click tip and the Steam Deck banner: seen; the section's layout
    localStorage.setItem("controller.rightClickTip.done", "1")
    localStorage.setItem("lv.steamDeckBanner.dismissed", "1")
    localStorage.setItem("lv.workspace", JSON.stringify(workspaceOf(section, mobile)))
    for (const [key, value] of Object.entries(section.local ?? {})) {
        localStorage.setItem(key, value)
    }
} catch {
    // no storage: defaults
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })

const LOG_LINES: [string, string, string][] = [
    ["info", "dimos.core", "Blueprint unitree-go2 started (14 modules)"],
    ["info", "dimos.robot.unitree", "Connected to Go2 at 192.168.123.161"],
    ["debug", "dimos.perception", "Detector warm-up done in 412 ms"],
    ["warning", "dimos.mapping.voxels", "Dropped 3 lidar frames: TF from lidar_link arrived late"],
    ["info", "dimos.navigation", "Planner ready: global costmap 12.0 x 10.0 m"],
    ["error", "dimos.agents", "Tool call failed: camera snapshot timed out after 5 s"],
    ["info", "dimos.navigation", "Goal accepted: (4.20, 2.10) facing 90 deg"],
    ["warning", "dimos.robot.unitree", "Battery at 31%: consider docking"],
]
const logRecords = LOG_LINES.map(([level, logger, event], index) => ({
    timestamp: new Date(T0 - (LOG_LINES.length - index) * 7000).toISOString(),
    level,
    logger,
    event,
    extra: index === 3 ? { frames: 3, lag_ms: 84 } : undefined,
}))

/** what Desktop and the app's own backend would answer, by path (after /apps/<name>/ or /gateways/...) */
function answer(path: string): Response | null {
    if (path.endsWith("api/settings")) {
        return json(section.settings(mobile))
    }
    if (path.endsWith("gateways/dimos/active")) {
        return json(section.noRun ? { running: false } : { running: true, runId: "theme-test", blueprint: "unitree-go2" })
    }
    if (path.endsWith("gateways/dimos/info")) {
        return json({ found: true, installed: true })
    }
    if (path.includes("gateways/dimos/catalog/blueprints/")) {
        return json({ modules: [] })
    }
    if (path.includes("gateways/dimos/history/")) {
        return json({ runId: "theme-test", records: logRecords, loggers: [], offset: 1, watched: true })
    }
    if (path.endsWith("api/host")) {
        return json({ cpu: { busyPercent: 92, cores: 8 }, ip: "192.168.1.42", wifi: { interface: "wlan0", signalDbm: -52 } })
    }
    if (path.endsWith("api/annotations") || path.includes("gateways/desktop/recordings") || path.endsWith("active/modules")) {
        return json([])
    }
    return null
}

const realFetch = globalThis.fetch.bind(globalThis)
const appBase = new URL(".", location.href).pathname
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href)
    const canned = answer(url.pathname)
    if (canned) {
        return Promise.resolve(canned)
    }
    // the app's own static files (robot icons, arm shading): served as built
    if (url.origin === location.origin && url.pathname.startsWith(appBase) && /^(robots|assets)\//.test(url.pathname.slice(appBase.length))) {
        return realFetch(input, init)
    }
    return Promise.resolve(json({ error: "theme-test: no backend" }, 404))
}

/** a socket, peer or event stream that never opens (nothing leaves the page) */
class Inert extends EventTarget {
    readyState = 0
    onopen = null
    onclose = null
    onerror = null
    onmessage = null
    // deno-lint-ignore no-explicit-any
    constructor(..._args: any[]) {
        super()
    }
    send() {}
    close() {}
}
const inert = Inert as unknown
Object.assign(globalThis, { WebSocket: inert, EventSource: inert, RTCPeerConnection: inert })
