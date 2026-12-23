// A phone's speed under each thumb stick as a dial: a small knob with ticks around it. A drag left or right turns it
// (down or up, in Settings' 0.05 steps, never below 0.05 and with no top), showing the speed big in the middle of the
// screen while the finger is down (driving in mph and kph, turning in degrees a second); a tap only says how to use it, in
// a bubble over the dial itself, gone with the next touch or after HINT_MS. Faint while idle, like the rest of the HUD.
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { PageApp } from "../core/page.ts"
import { useStore } from "../core/store.ts"
import { DRAG_SLOP } from "./panelDrag.ts"

// the same grid as Settings' steppers (ui/DrivePanel.tsx SpeedStepper)
const MIN = 0.05
/** the speed at which the knob has gone round its sweep once (it keeps turning past it: there is no top speed) */
const SWEEP_AT = 3
const STEP = 0.05
const MPH_PER_MS = 2.236936
const KPH_PER_MS = 3.6
const DEGREES_PER_RADIAN = 180 / Math.PI
/** how far a finger moves sideways for one step */
const PX_PER_STEP = 7
/** the knob's sweep: from the bottom left round the top to the bottom right */
const SWEEP_DEGREES = 270
const TICKS = 13
/** how long the big number stays up after the finger lifts (it fades out in CSS) */
const LINGER_MS = 1200
/** how long the "drag for …" hint stays after a tap: long enough to read */
const HINT_MS = 3000

const snap = (value: number) => Math.max(MIN, MIN + Math.round((value - MIN) / STEP) * STEP)
const angleOf = (value: number) => -SWEEP_DEGREES / 2 + SWEEP_DEGREES * (Math.max(MIN, value) - MIN) / (SWEEP_AT - MIN)

export function SpeedDial({ app, kind }: { app: PageApp; kind: "drive" | "turn" }) {
    const settings = useStore(app.drive.settings)
    const value = kind === "drive" ? settings.linear : settings.angular
    const unit = kind === "drive" ? "m/s" : "rad/s"
    const set = (next: number) => app.drive.settings.update(kind === "drive" ? { linear: snap(next) } : { angular: snap(next) })
    const drag = useRef<{ pointer: number; x: number; start: number; moved: boolean } | null>(null)
    const dial = useRef<HTMLDivElement>(null)
    const bubble = useRef<HTMLDivElement>(null)
    // what shows over the screen: the hint after a tap, the big number while turning (and a moment after)
    const [shown, setShown] = useState<{ what: "hint" | "value"; until: number; held: boolean } | null>(null)
    useEffect(() => {
        if (!shown || shown.held) {
            return
        }
        const timer = setTimeout(() => setShown(null), Math.max(0, shown.until - performance.now()))
        // the hint goes with the next touch anywhere, too
        const touched = () => setShown((now) => now?.what === "hint" ? null : now)
        if (shown.what === "hint") {
            addEventListener("pointerdown", touched, true)
        }
        return () => {
            clearTimeout(timer)
            removeEventListener("pointerdown", touched, true)
        }
    }, [shown])
    // the hint's bubble sits over the dial, centered on it and kept on the screen, the dial's own gap (styles.css) clear of both
    useLayoutEffect(() => {
        const element = bubble.current
        const anchor = dial.current?.getBoundingClientRect()
        if (!element || !anchor) {
            return
        }
        const margin = parseFloat(getComputedStyle(dial.current!).columnGap) || 0
        const width = element.offsetWidth
        const left = Math.min(Math.max(margin, anchor.left + anchor.width / 2 - width / 2), innerWidth - width - margin)
        element.style.left = `${left}px`
        element.style.top = `${anchor.top - element.offsetHeight - margin}px`
    }, [shown])
    const label = `${value.toFixed(2)} ${unit}`
    const name = kind === "drive" ? "drive speed" : "turn speed"
    const angle = angleOf(value)
    const ticks = Array.from({ length: TICKS }, (_, index) => -SWEEP_DEGREES / 2 + SWEEP_DEGREES * index / (TICKS - 1))
    return (
        <>
            <div
                ref={dial}
                className={`speed-dial ${shown?.held ? "held" : ""}`}
                role="slider"
                tabIndex={0}
                aria-label={kind === "drive" ? "Driving speed" : "Turning speed"}
                aria-valuemin={MIN}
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
            {shown?.what === "hint" && createPortal(
                <div ref={bubble} key="hint" className="speed-dial-bubble fading" role="status" data-testid={`speed-dial-hint-${kind}`}>← drag for {name} →</div>,
                document.body,
            )}
            {shown?.what === "value" && createPortal(
                <div key={`${shown.what}-${shown.held}`} className={`speed-dial-overlay ${shown.what} ${shown.held ? "held" : "fading"}`} aria-live="polite">
                    {(
                            <>
                                <span className="speed-dial-title">{kind === "drive" ? "driving speed" : "turning speed"}</span>
                                {kind === "drive"
                                    ? (
                                        <>
                                            <span className="speed-dial-line"><b>{(value * MPH_PER_MS).toFixed(1)}</b> <span>mph</span></span>
                                            <span className="speed-dial-line"><b>{(value * KPH_PER_MS).toFixed(1)}</b> <span>kph</span></span>
                                        </>
                                    )
                                    : <span className="speed-dial-line"><b>{Math.round(value * DEGREES_PER_RADIAN)}</b> <span>°/s</span></span>}
                            </>
                        )}
                </div>,
                document.querySelector(".app") ?? document.body,
            )}
        </>
    )
}
