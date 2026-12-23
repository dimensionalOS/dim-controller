// What's missing before the Controller can show or drive a robot, as one short line over the top of the main view. Live:
// it follows Desktop's `runs` events (core/runs.ts) and the bridge's state, so it goes away as soon as a blueprint starts.
import { useEffect, useState } from "react"
import type { ViewerApp } from "../core/app.ts"
import { useStore } from "../core/store.ts"

/** A lost connection is usually Desktop restarting or a network blip that heals by itself: warn only past this. */
const LOST_WARN_AFTER_MS = 8000

/** True once `on` has held for `ms` without a break. */
function useSustained(on: boolean, ms: number): boolean {
    const [sustained, setSustained] = useState(false)
    useEffect(() => {
        setSustained(false)
        if (!on) {
            return
        }
        const timer = setTimeout(() => setSustained(true), ms)
        return () => clearTimeout(timer)
    }, [on, ms])
    return on && sustained
}

export type Notice = { text: string; testId: string; tone?: "warn"; busy?: boolean }

/** The one-line notice over the main view: small, never in the way of the view or the controls under it. */
export function StageNotice({ text, testId, tone, busy }: Notice) {
    return (
        <div className={`stage-notice${tone === "warn" ? " warn" : ""}${busy ? " busy" : ""}`} data-testid={testId} role="status">
            {text}
        </div>
    )
}

/** The notice over the main view (null: none), and whether the phone's sticks should step aside (nothing to drive). */
export type Onboarding = { message: Notice | null; blocksDriving: boolean }

/** Which notice applies now (null: none), and whether there is anything to drive. */
export function useOnboarding(app: ViewerApp): Onboarding {
    const runs = useStore(app.runs.state)
    const connection = useStore(app.connection.status)
    const isArm = useStore(app.robot).type === "arm"
    const arm = useStore(app.arm.state)
    const lostAWhile = useSustained(connection.state === "lost", LOST_WARN_AFTER_MS)

    if (lostAWhile) {
        return { blocksDriving: false, message: { testId: "onboard-bridge-lost", tone: "warn", text: "Can't reach the robot data gateway, retrying" } }
    }
    if (!runs.known || !runs.desktop) {
        // not inside Desktop (dev server, remote robot): nothing to say
        return { message: null, blocksDriving: false }
    }
    if (runs.dimosInstalled === false) {
        return { blocksDriving: true, message: { testId: "onboard-no-dimos", tone: "warn", text: "dimOS isn't installed" } }
    }
    if (runs.running.length === 0 && runs.starting) {
        return { blocksDriving: true, message: { testId: "onboard-starting", busy: true, text: `Starting ${runs.starting}…` } }
    }
    // nothing Desktop started, but robot data is flowing: a blueprint run from a terminal (dimos run)
    const outside = runs.running.length === 0 && connection.topics.some((topic) => !/^\/rpc\b|^\/dimos\//.test(topic.name))
    if (runs.running.length === 0 && !outside) {
        return { blocksDriving: true, message: { testId: "onboard-no-blueprint", text: isArm ? "No arm blueprint running" : "No blueprint running" } }
    }
    const names = runs.running.join(", ")
    // an arm, and nothing running takes an arm command (joint_command, ee_twist_command, gripper_command)
    const armInputs = arm.topics.jointCommand || arm.topics.eeTwist || arm.topics.grippers.length
    if (isArm && arm.topics.fromMetadata && !armInputs) {
        return { blocksDriving: true, message: { testId: "onboard-no-arm-input", tone: "warn", text: `${names} takes no arm commands` } }
    }
    if (connection.topics.length === 0) {
        return { blocksDriving: false, message: { testId: "onboard-waiting-topics", busy: true, text: `Waiting for ${names}'s topics…` } }
    }
    return { message: null, blocksDriving: false }
}
