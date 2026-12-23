// The command-step → odometry matcher: which steps it measures, against odometry's own noise, and the delay it reports.
import { assertEquals } from "jsr:@std/assert@1"
import { type LatencySample, LatencyMatcher, median, type Velocity } from "../src/core/controlLatency.ts"

const still: Velocity = { vx: 0, vy: 0, wz: 0 }
const forward = (vx: number): Velocity => ({ vx, vy: 0, wz: 0 })

function matcher() {
    const samples: LatencySample[] = []
    return { samples, match: new LatencyMatcher("odom", (sample) => samples.push(sample)) }
}

Deno.test("still → moving: the first odometry past the standing noise, in the step's direction", () => {
    const { samples, match } = matcher()
    // standing: odometry jitters within ±0.01
    for (const [t, v] of [[0, 0.01], [50, -0.01], [100, 0.005], [150, -0.005]]) {
        match.odometry(forward(v), t)
    }
    match.command(forward(0.5), 200)
    match.odometry(forward(0.008), 250) // still noise
    match.odometry(forward(-0.2), 300) // past the noise, but backwards
    match.odometry(forward(0.05), 380) // forward, past the noise
    match.odometry(forward(0.3), 430)
    assertEquals(samples.map((sample) => [sample.axis, sample.from, sample.to, sample.delayMs]), [["vx", 0, 0.5, 180]])
})

Deno.test("a stop and a direction flip are steps, measured past the jitter (not the speeding up before it); easing within one direction isn't", () => {
    const { samples, match } = matcher()
    let t = 0
    const feed = (values: number[]) => values.forEach((v) => match.odometry(forward(v), t += 50))
    const jitter = (around: number) => [0, 0.01, -0.01, 0.01, 0, -0.01, 0, 0.01, -0.01, 0].map((noise) => around + noise)
    feed(jitter(0))
    match.command(forward(0.5), t + 10)
    feed([0.005, 0.2]) // the first sample is jitter; the second has moved: 90 ms
    feed([0.4, 0.5])
    match.command(forward(0.3), t + 10) // same direction: not a step
    feed(jitter(0.5))
    match.command(forward(-0.5), t + 10) // flip
    feed([0.49, 0.3]) // 90 ms
    feed([-0.2, -0.5, ...jitter(-0.5)])
    match.command(still, t + 10) // stop
    feed([-0.495, -0.3, -0.1, 0, ...jitter(0)]) // -0.3: 90 ms
    assertEquals(samples.map((sample) => [sample.from, sample.to, sample.delayMs]), [[0, 0.5, 90], [0.3, -0.5, 90], [-0.5, 0, 90]])
})

Deno.test("no odometry before a step: no noise to measure against, so no measurement", () => {
    const { samples, match } = matcher()
    match.command(forward(0.5), 0)
    match.odometry(forward(0.5), 100)
    assertEquals(samples, [])
})

Deno.test("median", () => {
    assertEquals(median([]), null)
    assertEquals(median([3, 1, 2]), 2)
    assertEquals(median([4, 1, 3, 2]), 2.5)
})
