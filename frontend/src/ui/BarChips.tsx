// The one bar's status chips (ui/barStatus.ts says when and what): the link's live throughput and latency (coloured
// when it's a problem; quiet, low contrast, when it isn't), TF and render warnings (each opens what fixes it), the
// batteries (a quiet chip per stream, by name), the robot computer's CPU (only when it's really high), the dimos log's unseen
// warnings and errors (a click floats the Logs panel) and the gamepad's state. A
// phone shows the same chips in a row under its top buttons.
import type { ViewerApp } from "../core/app.ts"
import { useStore } from "../core/store.ts"
import { splatFallback } from "../core/render/rendering.ts"
import { useEffect, useRef, useState } from "react"
import { gamepadChip, leaseChip, LINK_REDRAW_MS, LINK_SAMPLE_MS, linkChip, navChip, smoothed } from "./barStatus.ts"
import { Modal } from "dimos-react"
import { Icon } from "./icons.tsx"
import { later } from "./later.tsx"
import { GamepadModal } from "./GamepadModal.tsx"
import { glassWindow } from "./glassWindow.ts"
import { gamepadStatus } from "./useGamepad.ts"
import type { WorkspaceApi } from "./Workspace.tsx"
import { batteryChips, batteryReadings } from "../core/batteryFeed.ts"
import { slowestVideo, type VideoLatency } from "../core/videoLatency.ts"
import { maxLatencyOf } from "../core/linkWatch.ts"
import { navStatus } from "../core/navStatusFeed.ts"
import { logFeed, unseenProblems } from "../core/logFeed.ts"

const NetworkPanel = later(() => import("./NetworkPanel.tsx").then((module) => module.NetworkPanel))
import { floatBoxFor, locate } from "./workspace.ts"

/** The robot's batteries (a chip per BatteryState stream, by its name; core/batteryFeed.ts), Go2-app style: the outline filled to the charge, a bolt while charging. */
export function BatteryChips() {
    const { readings } = useStore(batteryReadings)
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
    }, [])
    return (
        <>
            {batteryChips(readings, now).map((chip, index, chips) => {
                const name = shortBatteryNames(chips.map((each) => each.label))[index]
                const fill = chip.percent === null ? 0 : (Math.max(chip.percent, 4) / 100) * 15
                return (
                    <span key={chip.topic} className={`bar-chip bar-battery battery-${chip.tone} ${chip.tone === "ok" ? "quiet" : ""}`} title={chip.detail} data-testid="bar-battery" data-battery={chip.label} aria-label={`${chip.label} ${chip.text}${chip.charging ? ", charging" : ""}`}>
                        <svg className="battery-icon" width="24" height="13" viewBox="0 0 24 13" aria-hidden="true">
                            <rect x="0.75" y="0.75" width="19.5" height="11.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                            <rect x="21" y="4" width="2.25" height="5" rx="1" fill="currentColor" />
                            <rect className="battery-fill" x="3" y="3" width={fill} height="7" rx="1" />
                            {chip.charging && <path className="battery-bolt" d="M11.5 1.5 7.5 7h3l-1 4.5 4-5.5h-3z" />}
                        </svg>
                        {name && <span className="battery-name">{name}</span>}
                        <span className="bar-value">{chip.text}</span>
                    </span>
                )
            })}
        </>
    )
}

const SEPARATOR = /[_\-./\s]/
/** The batteries' names without the part they all share, whichever of the common start or end is longer, cut at a word
 * boundary (battery_left, battery_right → left, right; battery_1, battery_10 → 1, 10). One battery gets no name. */
export function shortBatteryNames(names: string[]): string[] {
    if (names.length < 2) {
        return names.map(() => "")
    }
    const shared = (texts: string[]) => {
        let length = 0
        while (length < texts[0].length && texts.every((text) => text[length] === texts[0][length])) {
            length += 1
        }
        return texts[0].slice(0, length)
    }
    // keep a shared part only up to its last word boundary (a separator, else the start of a capitalised word)
    const toBoundary = (part: string, reversed: boolean) => {
        for (let index = part.length; index > 0; index--) {
            const capital = reversed ? /[A-Z]/.test(part[index - 1]) : index < part.length && /[A-Z]/.test(part[index])
            if (SEPARATOR.test(part[index - 1]) || capital) {
                return index
            }
        }
        return 0
    }
    const reverse = (text: string) => [...text].reverse().join("")
    const start = toBoundary(shared(names), false)
    const end = toBoundary(shared(names.map(reverse)), true)
    return names.map((name) => {
        const short = start >= end ? name.slice(start) : name.slice(0, name.length - end)
        return short.replace(/^[_\-./\s]+|[_\-./\s]+$/g, "") || name
    })
}

/** CPU busy at or over this (percent of all cores) shows the CPU chip */
export const CPU_HIGH_PERCENT = 90
/** how often the page asks for the backend's sample (api/host; the backend samples every 5 s) */
const CPU_POLL_MS = 5000

/** The robot computer's CPU (api/host, sampled by the backend): only while it's really high. */
function CpuChip() {
    const [busy, setBusy] = useState<{ percent: number; cores: number } | null>(null)
    useEffect(() => {
        let alive = true
        const poll = async () => {
            try {
                const { cpu } = await (await fetch(new URL("api/host", location.href))).json()
                if (alive) {
                    setBusy(cpu ? { percent: cpu.busyPercent, cores: cpu.cores } : null)
                }
            } catch {
                // an older backend (no api/host) or a blip: no chip
            }
        }
        poll()
        const timer = setInterval(poll, CPU_POLL_MS)
        return () => {
            alive = false
            clearInterval(timer)
        }
    }, [])
    if (!busy || busy.percent < CPU_HIGH_PERCENT) {
        return null
    }
    return (
        <span className={`bar-chip tone-${busy.percent >= 98 ? "bad" : "warn"} bar-cpu`} title={`The robot's computer: ${Math.round(busy.percent)}% of its ${busy.cores} cores busy (sampled every 5 s)`} data-testid="bar-cpu">
            <span className="bar-value">CPU {Math.round(busy.percent)}%</span>
        </span>
    )
}

/** The running blueprint's warnings and errors no one has seen in the Logs panel (core/logFeed.ts): only when there are
 * some. Fixed width (the count in a fixed slot), so the chips beside it don't move; a click floats the Logs panel (a
 * phone, one panel at a time: makes it the one). */
export function LogsChip({ api }: { api: WorkspaceApi }) {
    useEffect(() => logFeed.start(), [])
    const { records, seen, running } = useStore(logFeed.state)
    if (!running) {
        return null
    }
    const { warnings, errors } = unseenProblems(records, seen)
    const count = warnings + errors
    if (!count) {
        return null
    }
    const open = () => {
        if (api.mobile || locate(api.arrangement, "logs")) {
            api.act("logs", "show")
        } else {
            api.place("logs", { zone: "float", box: floatBoxFor(api.arrangement, "logs", api.layout) })
        }
    }
    const parts = [errors && `${errors} error${errors === 1 ? "" : "s"}`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`].filter(Boolean).join(", ")
    return (
        <button type="button" className={`bar-chip tone-${errors ? "bad" : "warn"} bar-button bar-logs`} title={`dimos log: ${parts} since the Logs panel last showed (open it)`} data-testid="bar-logs" onClick={open}>
            <Icon name="logs" size={13} />
            <span className="bar-value bar-logs-value">Logs <span className="bar-num bar-num-logs">{count > 999 ? "999+" : count}</span></span>
        </button>
    )
}

/** The link's throughput and latency averaged over a few seconds and redrawn once a second, so the chip is readable; driving's latency gate still uses the raw round trip. */
function useSmoothedLink(app: ViewerApp): { rate: number | null; latency: number | null; video: VideoLatency | null } {
    const average = useRef<{ rate: number | null; latency: number | null }>({ rate: null, latency: null })
    const [shown, setShown] = useState<{ rate: number | null; latency: number | null; video: VideoLatency | null }>({ ...average.current, video: null })
    useEffect(() => {
        const sample = setInterval(() => {
            const { rate, latency } = average.current
            average.current = {
                rate: smoothed(rate, app.connection.status.get().throughputBytesPerSec, LINK_SAMPLE_MS),
                latency: smoothed(latency, app.connection.latencyMs(), LINK_SAMPLE_MS),
            }
        }, LINK_SAMPLE_MS)
        // the video's is already over its last few seconds of frames
        const redraw = setInterval(() => setShown({ ...average.current, video: slowestVideo(Object.values(app.video.latencies())) }), LINK_REDRAW_MS)
        return () => {
            clearInterval(sample)
            clearInterval(redraw)
        }
    }, [app])
    return shown
}

/** The link's chip (the top bar's middle): throughput and latency, a click opens the Network modal. */
export function LinkChip({ app }: { app: ViewerApp }) {
    const [networkOpen, setNetworkOpen] = useState(false)
    const connection = useStore(app.connection.status)
    const average = useSmoothedLink(app)
    const link = linkChip({ ...connection, throughputBytesPerSec: average.rate }, average.latency, average.video, maxLatencyOf(useStore(app.settings).maxLatencyMs))
    return (
        <>
            <button type="button" className={`bar-chip tone-${link.tone} bar-button bar-link ${link.tone === "ok" ? "quiet" : ""}`} title={`${link.detail} (open Network: history and who's using the link)`} data-testid="bar-link" onClick={() => setNetworkOpen(true)}>
                <span className="bar-dot" />
                {/* fixed-width number slots in a fixed-width box, so neither this chip nor its neighbours move as the numbers change */}
                <span className="bar-value bar-link-value">
                    {link.numbers ? <><span className="bar-num bar-num-rate">{link.numbers.rate}</span><span className="bar-unit">Mbps</span><span className="bar-sep">·</span><span className="bar-num bar-num-ms">{link.numbers.ms}</span><span className="bar-unit">ms</span></> : link.text}
                </span>
            </button>
            <Modal open={networkOpen} onClose={() => setNetworkOpen(false)} title="Network" size="lg" data-testid="network-modal">
                {networkOpen && <NetworkPanel app={app} onGlass={() => {
                    setNetworkOpen(false)
                    glassWindow.set({ open: true })
                }} />}
            </Modal>
        </>
    )
}

/** The chips that show only when they matter: the lease, TF trouble, the splat fallback, the battery, a busy CPU, log problems, the gamepad. */
export function StatusChips({ app, api, battery = true, gamepad = true }: { app: ViewerApp; api: WorkspaceApi; battery?: boolean; gamepad?: boolean }) {
    const { issues: tfIssues } = useStore(app.tfIssues)
    const fallback = useStore(splatFallback)
    const pad = gamepadChip(useStore(gamepadStatus))
    const lease = leaseChip(useStore(app.connection.lease.state), api.mobile)
    return (
        <>
            {lease && (
                <button type="button" className={`bar-chip tone-${lease.tone} bar-button bar-lease`} title={lease.detail} data-testid="bar-lease" onClick={() => void app.connection.takeBack()}>
                    <Icon name="warn" size={13} />
                    <span className="bar-value">{lease.text}</span>
                </button>
            )}
            {tfIssues.length > 0 && (
                <button type="button" className="bar-chip tone-warn bar-button" title={`TF: ${tfIssues[0].summary} (open the TF panel)`} data-testid="bar-tf" onClick={() => api.act("tf", "show")}>
                    <Icon name="warn" size={13} />
                    <span className="bar-value">TF {tfIssues.length}</span>
                </button>
            )}
            {fallback.active && !api.mobile && (
                <button type="button" className="bar-chip tone-warn bar-button" title={`splat frames took ${fallback.frameMs.toFixed(0)} ms (over 16 ms): drawing cubes instead. Click to try splats again.`} onClick={() => splatFallback.set({ active: false, frameMs: 0 })}>
                    <span className="bar-value">splats → cubes</span>
                </button>
            )}
            <NavStatusChip />
            {battery && <BatteryChips />}
            <CpuChip />
            <LogsChip api={api} />
            {gamepad && pad && (
                <span className={`bar-chip tone-${pad.tone} bar-gamepad`} title={`Gamepad · ${pad.detail}`} data-testid="bar-gamepad">
                    <Icon name="gamepad" size={14} />
                    <span className="bar-value">{pad.text}</span>
                </span>
            )}
        </>
    )
}

/**
 * What the planner is doing with the goal (core/navStatusFeed.ts): "navigating" while it drives, and the reason when
 * it stops -- "no route" is the one worth having, since otherwise a goal it cannot plan looks like a robot that
 * simply halted. Nothing to say: no chip.
 */
export function NavStatusChip() {
    const { latest } = useStore(navStatus)
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
    }, [])
    const chip = navChip(latest, now)
    if (!chip) {
        return null
    }
    return (
        <span className={`bar-chip tone-${chip.tone} bar-nav`} title={`Navigation · ${chip.detail}`} data-testid="bar-nav">
            <span className="bar-value">{chip.text}</span>
        </span>
    )
}

/** The gamepad (the top bar's, beside STOP): its state, and a click opens the remapping (ui/GamepadModal.tsx). */
export function GamepadChip() {
    const pad = gamepadChip(useStore(gamepadStatus))
    const [open, setOpen] = useState(false)
    if (!pad) {
        return null
    }
    return (
        <>
            <button type="button" className={`bar-chip tone-${pad.tone} bar-button bar-gamepad`} title={`Gamepad · ${pad.detail} (click to remap)`} data-testid="bar-gamepad" onClick={() => setOpen(true)}>
                <Icon name="gamepad" size={14} />
                <span className="bar-value">{pad.text}</span>
            </button>
            <GamepadModal open={open} onClose={() => setOpen(false)} />
        </>
    )
}

/** Every chip in one row (a phone's, under its top buttons). */
export function BarChips({ app, api }: { app: ViewerApp; api: WorkspaceApi }) {
    return (
        <>
            <LinkChip app={app} />
            <StatusChips app={app} api={api} />
        </>
    )
}
