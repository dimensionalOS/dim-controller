// The viewer's render numbers, shown inside the Network panel (not floating over the main view): fps, CPU per frame,
// bridge→screen latency, arrival→frame, the control round trip, what three.js drew, and (with an odometry layer on) the
// delay from a drive command's step to odometry moving (core/controlLatency.ts).
import type { ViewerApp } from "../core/app.ts"
import { useStore } from "../core/store.ts"
import { controlLatencyLog, median } from "../core/controlLatency.ts"

/** the readout's window: the last few steps, so a change (a new network, a new setting) shows soon */
const RECENT = 20

export function RenderStats({ app }: { app: ViewerApp }) {
    const stats = useStore(app.viewer.stats)
    const connection = useStore(app.connection.status)
    const ms = (value: number | null) => value === null ? "–" : `${value.toFixed(1)} ms`
    const steps = useStore(controlLatencyLog).samples
    const recent = steps.slice(-RECENT)
    return (
        <div className="net-render dr-mono" data-testid="render-stats">
            <div>{stats.fps} fps · {stats.frameMs.toFixed(2)} ms/frame CPU</div>
            <div>latency p50 {ms(stats.latencyP50)} · p95 {ms(stats.latencyP95)}</div>
            <div>arrival→frame {ms(stats.arrivalToFrameMs)} · rtt {ms(connection.rttMs)}</div>
            <div>{stats.points.toLocaleString()} points · {stats.drawCalls} draws</div>
            {steps.length > 0 && (
                <div data-testid="control-latency" title="Drive command step → odometry moving the same way (median of the last steps; all are in GET api/settings, lv.controlLatency)">
                    command→odom p50 {ms(median(recent.map((step) => step.delayMs)))} ({recent.length} of {steps.length}) · last {ms(steps.at(-1)!.delayMs)} {steps.at(-1)!.axis}
                </div>
            )}
        </div>
    )
}
