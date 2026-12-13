// A phone's speed under each thumb stick as a dial: a small knob with ticks around it. A drag left or right turns it
// (down or up, in the same 0.05 steps and limits as Settings' − / +), showing the speed big in the middle of the screen
// while the finger is down; a tap only says how to use it. Faint while idle, like the rest of the HUD.
import { type CSSProperties, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { ViewerApp } from "../core/app.ts"
import { useStore } from "../core/store.ts"
import { DRAG_SLOP } from "./panelDrag.ts"

// the same grid as Settings' steppers (ui/DrivePanel.tsx SpeedStepper)
const MIN = 0.05
const MAX = 3
const STEP = 0.05
/** how far a finger moves sideways for one step */
const PX_PER_STEP = 7
/** the knob's sweep: from the bottom left round the top to the bottom right */
const SWEEP_DEGREES = 270
const TICKS = 13
/** how long the big number stays up after the finger lifts (it fades out in CSS) */
const LINGER_MS = 1200
/** how long the "drag for …" hint stays after a tap: long enough to read */
const HINT_MS = 3000

const snap = (value: number) => Math.min(MAX, Math.max(MIN, MIN + Math.round((value - MIN) / STEP) * STEP))
const angleOf = (value: number) => -SWEEP_DEGREES / 2 + SWEEP_DEGREES * (Math.min(MAX, Math.max(MIN, value)) - MIN) / (MAX - MIN)

export function SpeedDial({ app, kind }: { app: ViewerApp; kind: "drive" | "turn" }) {
    const settings = useStore(app.drive.settings)
    const value = kind === "drive" ? settings.linear : settings.angular
    const unit = kind === "drive" ? "m/s" : "rad/s"
    const set = (next: number) => app.drive.settings.update(kind === "drive" ? { linear: snap(next) } : { angular: snap(next) })
    const drag = useRef<{ pointer: number; x: number; start: number; moved: boolean } | null>(null)
    // what shows over the screen: the hint after a tap, the big number while turning (and a moment after)
    const [shown, setShown] = useState<{ what: "hint" | "value"; until: number; held: boolean } | null>(null)
    useEffect(() => {
        if (!shown || shown.held) {
            return
        }
        const timer = setTimeout(() => setShown(null), Math.max(0, shown.until - performance.now()))
        return () => clearTimeout(timer)
    }, [shown])
    const label = `${value.toFixed(2)} ${unit}`
    const name = kind === "drive" ? "drive speed" : "turn speed"
    const angle = angleOf(value)
    const ticks = Array.from({ length: TICKS }, (_, index) => -SWEEP_DEGREES / 2 + SWEEP_DEGREES * index / (TICKS - 1))
    return (
        <>
            <div
                className={`speed-dial ${shown?.held ? "held" : ""}`}
                role="slider"
                tabIndex={0}
                aria-label={kind === "drive" ? "Driving speed" : "Turning speed"}
                aria-valuemin={MIN}
                aria-valuemax={MAX}
                aria-valuenow={Number(value.toFixed(2))}
                aria-valuetext={label}
                title={`${label}: drag left or right to change`}
                data-testid={`speed-dial-${kind}`}
                style={{ "--dial-angle": `${angle}deg` } as CSSProperties}
                onKeyDown={(event) => {
                    const direction = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0
                    if (direction) {
                        event.preventDefault()
                        set(value + direction * STEP)
                    }
                }}
                onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId)
                    drag.current = { pointer: event.pointerId, x: event.clientX, start: value, moved: false }
                }}
                onPointerMove={(event) => {
                    const now = drag.current
                    if (!now || now.pointer !== event.pointerId) {
                        return
                    }
                    const dx = event.clientX - now.x
                    if (!now.moved && Math.abs(dx) < DRAG_SLOP) {
                        return
                    }
                    now.moved = true
                    set(now.start + Math.round(dx / PX_PER_STEP) * STEP)
                    if (!shown?.held || shown.what !== "value") {
                        setShown({ what: "value", until: 0, held: true })
                    }
                }}
                onPointerUp={(event) => {
                    const now = drag.current
                    if (!now || now.pointer !== event.pointerId) {
                        return
                    }
                    drag.current = null
                    setShown({ what: now.moved ? "value" : "hint", until: performance.now() + (now.moved ? LINGER_MS : HINT_MS), held: false })
                }}
                onPointerCancel={() => {
                    drag.current = null
                    setShown((now) => now && { ...now, held: false, until: performance.now() + LINGER_MS })
                }}
            >
                <svg className="speed-dial-ticks" viewBox="-30 -30 60 60" aria-hidden>
                    <circle className="speed-dial-ring" r="29" />
                    {ticks.map((tick) => (
                        <line key={tick} className={tick <= angle + 0.01 ? "on" : ""} x1="0" y1="-27" x2="0" y2="-23" transform={`rotate(${tick})`} />
                    ))}
                </svg>
                <span className="speed-dial-knob"><span className="speed-dial-mark" /></span>
                <span className="speed-dial-value">{value.toFixed(2)}</span>
            </div>
            {shown && createPortal(
                <div key={`${shown.what}-${shown.held}`} className={`speed-dial-overlay ${shown.what} ${shown.held ? "held" : "fading"}`} aria-live="polite">
                    {shown.what === "hint" ? <span>← drag for {name} →</span> : <><span className="speed-dial-title">{kind === "drive" ? "driving speed" : "turning speed"}</span><b>{value.toFixed(2)}</b> <span>{unit}</span></>}
                </div>,
                document.querySelector(".app") ?? document.body,
            )}
        </>
    )
}
