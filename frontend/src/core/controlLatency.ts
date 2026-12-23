// Control latency, measured from odometry: when a drive command steps like a square wave on an axis (still to moving,
// a direction flip, or a stop), the delay until that axis' odometry velocity first moves the same way, past its own
// noise. Both arrive here on the page's clock (the command as it's published, odometry as it arrives), so the delay is
// what a driver feels: command out, robot moves, odometry back.
//
// Noise: odometry's own jitter while the command kept its direction before the step: the largest change from one sample
// to the next, leaving out the few that are the robot still speeding up or slowing down (Tukey's fences). The step is
// matched to the first odometry sample that moved from the last one before the step by more than that, in the step's
// direction. A stretch with fewer than two samples says nothing about noise, so that step isn't measured; a newer step on
// the same axis replaces one still waiting. Nothing here runs without an odometry layer on (layers/odometry.tsx).
import { persistentStore } from "./store.ts"

export type Axis = "vx" | "vy" | "wz"
export const AXES: Axis[] = ["vx", "vy", "wz"]
export type Velocity = Record<Axis, number>

export type LatencySample = {
    /** when the command stepped (ms since the epoch) */
    at: number
    axis: Axis
    /** command before and after the step (m/s or rad/s) */
    from: number
    to: number
    /** command published → odometry moved, ms */
    delayMs: number
    /** the odometry topic */
    topic: string
}

/** the stored measurements, newest last (a backend setting, so they outlive the page: GET api/settings, lv.controlLatency) */
const KEPT = 200
export const controlLatencyLog = persistentStore<{ samples: LatencySample[] }>("lv.controlLatency", { samples: [] })

/** the sign class of a command: a square-wave step changes it (0 → moving, + → -, moving → 0) */
const signOf = (value: number) => Math.sign(value)

type Pending = { at: number; wall: number; from: number; to: number; base: number; spread: number }

/** One odometry topic's matcher: pure, so tests drive it with their own clock. */
export class LatencyMatcher {
    #command: Velocity = { vx: 0, vy: 0, wz: 0 }
    /** each axis' odometry since its command last changed direction (or stopped, or started) */
    #steady: Record<Axis, number[]> = { vx: [], vy: [], wz: [] }
    #pending: Partial<Record<Axis, Pending>> = {}

    constructor(readonly topic: string, readonly onSample: (sample: LatencySample) => void) {}

    /** a published command (`now` on the same clock as odometry's) */
    command(velocity: Velocity, now: number, wall = Date.now()) {
        for (const axis of AXES) {
            const from = this.#command[axis]
            const to = velocity[axis]
            if (signOf(to) === signOf(from)) {
                // a stick easing within one direction: the same stretch, and a step still waiting keeps waiting
                continue
            }
            const steady = this.#steady[axis]
            this.#steady[axis] = []
            delete this.#pending[axis]
            if (steady.length < 2) {
                continue
            }
            // from where odometry is now, past the largest sample-to-sample change it made before the step that isn't
            // the robot still speeding up or slowing down (Tukey's fences: above Q3 + 1.5 IQR is an outlier)
            const changes = steady.slice(1).map((value, index) => Math.abs(value - steady[index])).sort((a, b) => a - b)
            const [q1, q3] = [quantile(changes, 0.25), quantile(changes, 0.75)]
            const spread = Math.max(...changes.filter((change) => change <= q3 + 1.5 * (q3 - q1)))
            this.#pending[axis] = { at: now, wall, from, to, base: steady.at(-1)!, spread }
        }
        this.#command = { ...velocity }
    }

    /** an odometry velocity sample, as it arrives */
    odometry(velocity: Velocity, now: number) {
        for (const axis of AXES) {
            const value = velocity[axis]
            const pending = this.#pending[axis]
            if (pending && now >= pending.at && (value - pending.base) * Math.sign(pending.to - pending.from) > pending.spread) {
                delete this.#pending[axis]
                this.onSample({ at: pending.wall, axis, from: pending.from, to: pending.to, delayMs: now - pending.at, topic: this.topic })
            }
            this.#steady[axis].push(value)
        }
    }
}

/** the q-quantile of sorted values, linearly between ranks */
function quantile(sorted: number[], q: number): number {
    const at = (sorted.length - 1) * q
    const below = Math.floor(at)
    return sorted[below] + (sorted[Math.min(below + 1, sorted.length - 1)] - sorted[below]) * (at - below)
}

/** median of a list (null: empty) */
export function median(values: number[]): number | null {
    if (!values.length) {
        return null
    }
    const sorted = [...values].sort((a, b) => a - b)
    const middle = sorted.length >> 1
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** The page's matchers, one per odometry topic that's on; the drive feeds every one its commands. */
class ControlLatency {
    #matchers = new Map<string, LatencyMatcher>()

    /** an odometry layer is on for `topic` (layers/odometry.tsx); returns its off */
    watch(topic: string): { odometry: (velocity: Velocity, now: number) => void; stop: () => void } {
        const matcher = new LatencyMatcher(topic, (sample) => this.#record(sample))
        this.#matchers.set(topic, matcher)
        return {
            odometry: (velocity, now) => matcher.odometry(velocity, now),
            stop: () => this.#matchers.get(topic) === matcher && this.#matchers.delete(topic),
        }
    }

    /** a drive command as published (core/drive.ts) */
    command(velocity: Velocity, now: number) {
        for (const matcher of this.#matchers.values()) {
            matcher.command(velocity, now)
        }
    }

    #record(sample: LatencySample) {
        console.info(`[control latency] ${sample.axis} ${sample.from} → ${sample.to}: ${sample.delayMs.toFixed(0)} ms (${sample.topic})`)
        const samples = [...controlLatencyLog.get().samples, sample].slice(-KEPT)
        controlLatencyLog.update({ samples })
    }
}

export const controlLatency = new ControlLatency()
