// Settings → Customize layout on a phone: the sticks, STOP, FAST, the speed dials, the view wheel and the top row's
// buttons drag anywhere (each kept as a shift from where it sits by default, a fraction of the screen, upright and on its
// side apart: ui/phoneLayout.ts), and the RPC buttons pressed on this device can be put on the screen as their own
// buttons, each in a colour from the theme's palette (or any colour). While it's on, a sheet over the whole screen takes
// every touch, so nothing drives or calls an RPC; Done leaves it, Reset puts this orientation back as it was.
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useLayoutEffect, useState } from "react"
import { useStore } from "../core/store.ts"
import { rpcButtons } from "../core/rpcButtons.ts"
import { Icon } from "./icons.tsx"
import { DRAG_SLOP } from "./panelDrag.ts"
import { layoutCss, layoutEditing, MOVABLES, orientationNow, type Orientation, phoneLayout, type PlacedRpc, type Point, rpcColor, rpcHistory, rpcKey } from "./phoneLayout.ts"

/** the theme's palette slots a placed button can take */
const PALETTE = Array.from({ length: 9 }, (_, index) => `palette-${index + 1}`)
/** the screen's edge a dragged control keeps from */
const EDGE = 4

/** The moves, applied: one style element, rebuilt when the layout changes. */
export function PhoneLayoutStyle() {
    const layout = useStore(phoneLayout)
    return <style data-phone-layout="">{layoutCss(layout)}</style>
}

interface Handle {
    key: string
    label: string
    rect: DOMRect
    rpc?: PlacedRpc
}

/** what's on screen to drag: the movables that are shown now, then the placed RPC buttons */
function measure(): Handle[] {
    const handles: Handle[] = []
    for (const movable of MOVABLES) {
        const element = document.querySelector(`.app.mobile ${movable.selector}`)
        const rect = element?.getBoundingClientRect()
        if (rect && rect.width > 0 && rect.height > 0 && getComputedStyle(element!).visibility !== "hidden") {
            handles.push({ key: movable.key, label: movable.label, rect })
        }
    }
    for (const rpc of phoneLayout.get().rpcs) {
        const element = document.querySelector(`[data-layout-rpc="${CSS.escape(rpcKey(rpc))}"]`)
        const rect = element?.getBoundingClientRect()
        if (rect) {
            handles.push({ key: `rpc:${rpcKey(rpc)}`, label: rpc.label, rect, rpc })
        }
    }
    return handles
}

export function LayoutEditor() {
    const { on } = useStore(layoutEditing)
    const layout = useStore(phoneLayout)
    const { pressed } = useStore(rpcHistory)
    const { buttons } = useStore(rpcButtons)
    const [handles, setHandles] = useState<Handle[]>([])
    const [orientation, setOrientation] = useState<Orientation>(orientationNow)
    const [sheet, setSheet] = useState(false)
    const [selected, setSelected] = useState<string | null>(null)
    const [dragging, setDragging] = useState<string | null>(null)
    // measured after every change (the moves' style is already applied by then), on a turn, and once more a frame later
    useLayoutEffect(() => {
        if (!on) {
            return
        }
        const again = () => {
            setOrientation(orientationNow())
            setHandles(measure())
        }
        again()
        const frame = requestAnimationFrame(again)
        addEventListener("resize", again)
        return () => {
            cancelAnimationFrame(frame)
            removeEventListener("resize", again)
        }
    }, [on, layout])
    if (!on) {
        return null
    }

    const moveBy = (handle: Handle, start: { offset: Point; rect: DOMRect }, dx: number, dy: number) => {
        // kept on the screen: the box where it would land, pulled back inside the edges
        const left = Math.min(Math.max(start.rect.left + dx, EDGE), innerWidth - EDGE - start.rect.width)
        const top = Math.min(Math.max(start.rect.top + dy, EDGE), innerHeight - EDGE - start.rect.height)
        const shift = { x: left - start.rect.left, y: top - start.rect.top }
        const now = phoneLayout.get()
        if (handle.rpc) {
            const center = { x: (left + start.rect.width / 2) / innerWidth, y: (top + start.rect.height / 2) / innerHeight }
            phoneLayout.set({ ...now, rpcs: now.rpcs.map((rpc) => rpcKey(rpc) === rpcKey(handle.rpc!) ? { ...rpc, at: { ...rpc.at, [orientation]: center } } : rpc) })
            return
        }
        const offset = { x: start.offset.x + shift.x / innerWidth, y: start.offset.y + shift.y / innerHeight }
        phoneLayout.set({ ...now, moved: { ...now.moved, [orientation]: { ...now.moved[orientation], [handle.key]: offset } } })
    }
    const startDrag = (handle: Handle, event: ReactPointerEvent<HTMLElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        const start = { x: event.clientX, y: event.clientY, offset: layout.moved[orientation][handle.key] ?? { x: 0, y: 0 }, rect: handle.rect }
        let moved = false
        const element = event.currentTarget
        const move = (pointer: PointerEvent) => {
            moved ||= Math.hypot(pointer.clientX - start.x, pointer.clientY - start.y) >= DRAG_SLOP
            if (moved) {
                setDragging(handle.key)
                moveBy(handle, start, pointer.clientX - start.x, pointer.clientY - start.y)
            }
        }
        const end = () => {
            element.removeEventListener("pointermove", move)
            element.removeEventListener("pointerup", end)
            element.removeEventListener("pointercancel", end)
            setDragging(null)
            // a tap on a placed RPC button opens its colours
            if (!moved) {
                setSelected(handle.rpc && selected !== handle.key ? handle.key : null)
            }
        }
        element.addEventListener("pointermove", move)
        element.addEventListener("pointerup", end)
        element.addEventListener("pointercancel", end)
    }
    const reset = () => {
        const now = phoneLayout.get()
        const rpcs = now.rpcs.map((rpc) => {
            const at = { ...rpc.at }
            delete at[orientation]
            return { ...rpc, at }
        })
        phoneLayout.set({ ...now, moved: { ...now.moved, [orientation]: {} }, rpcs })
        setSelected(null)
    }
    const place = (rpc: { module: string; name: string; label: string }) => {
        const now = phoneLayout.get()
        const color = PALETTE[now.rpcs.length % PALETTE.length]
        // each new one a row under the last, in the upper middle of the screen
        phoneLayout.set({ ...now, rpcs: [...now.rpcs, { module: rpc.module, name: rpc.name, label: rpc.label, color, at: { [orientation]: { x: 0.5, y: 0.3 + (now.rpcs.length % 6) * 0.07 } } }] })
    }
    const unplace = (key: string) => {
        const now = phoneLayout.get()
        phoneLayout.set({ ...now, rpcs: now.rpcs.filter((rpc) => rpcKey(rpc) !== key) })
        setSelected(null)
    }
    const recolor = (key: string, color: string) => {
        const now = phoneLayout.get()
        phoneLayout.set({ ...now, rpcs: now.rpcs.map((rpc) => rpcKey(rpc) === key ? { ...rpc, color } : rpc) })
    }
    const chosen = selected ? handles.find((handle) => handle.key === selected) : null
    const placedKeys = new Set(layout.rpcs.map(rpcKey))
    return (
        <div className="layout-editor" data-testid="layout-editor" onPointerDown={(event) => event.target === event.currentTarget && setSelected(null)}>
            {handles.map((handle) => (
                <div
                    key={handle.key}
                    className={`layout-handle ${handle.rpc ? "rpc" : ""} ${dragging === handle.key ? "dragging" : ""} ${selected === handle.key ? "selected" : ""}`}
                    style={{ left: handle.rect.left - 3, top: handle.rect.top - 3, width: handle.rect.width + 6, height: handle.rect.height + 6 }}
                    onPointerDown={(event) => startDrag(handle, event)}
                    data-layout-key={handle.key}
                >
                    <span className="layout-handle-label">{handle.label}</span>
                </div>
            ))}
            {chosen?.rpc && (
                <div className="layout-colors" style={{ left: Math.min(Math.max(8, chosen.rect.left + chosen.rect.width / 2 - 130), innerWidth - 268), top: chosen.rect.bottom + 12 > innerHeight - 70 ? chosen.rect.top - 62 : chosen.rect.bottom + 12 }} data-testid="layout-colors">
                    {PALETTE.map((color) => (
                        <button type="button" key={color} className={`layout-swatch ${chosen.rpc!.color === color ? "on" : ""}`} style={{ "--swatch": rpcColor(color) } as CSSProperties} aria-label={`Colour ${color.slice("palette-".length)}`} onClick={() => recolor(rpcKey(chosen.rpc!), color)} />
                    ))}
                    <label className={`layout-swatch custom ${chosen.rpc.color.startsWith("#") ? "on" : ""}`} title="Any colour" style={chosen.rpc.color.startsWith("#") ? { "--swatch": chosen.rpc.color } as CSSProperties : undefined}>
                        <input type="color" value={chosen.rpc.color.startsWith("#") ? chosen.rpc.color : "#808080" /* theme-ok: the colour picker's starting value */} onChange={(event) => recolor(rpcKey(chosen.rpc!), event.target.value)} />
                    </label>
                    <button type="button" className="layout-swatch remove" aria-label="Take it off the screen" title="Take it off the screen" onClick={() => unplace(rpcKey(chosen.rpc!))}>
                        <Icon name="close" size={14} />
                    </button>
                </div>
            )}
            <div className="layout-bar" role="toolbar" aria-label="Customize layout">
                <span className="layout-bar-note"><Icon name="move" size={15} />Drag to move</span>
                <button type="button" className={`layout-bar-button ${sheet ? "on" : ""}`} onClick={() => setSheet(!sheet)} data-testid="layout-rpcs">RPC buttons</button>
                <button type="button" className="layout-bar-button" onClick={reset} data-testid="layout-reset">Reset</button>
                <button type="button" className="layout-bar-button done" onClick={() => {
                    layoutEditing.set({ on: false })
                    setSheet(false)
                    setSelected(null)
                }} data-testid="layout-done">Done</button>
            </div>
            {sheet && (
                <div className="layout-sheet" data-testid="layout-sheet">
                    <div className="layout-sheet-head">
                        <b>Recent RPC buttons</b>
                        <button type="button" className="layout-sheet-close" aria-label="Close" onClick={() => setSheet(false)}><Icon name="close" size={15} /></button>
                    </div>
                    <div className="layout-sheet-list">
                        {pressed.length === 0 && <p className="layout-sheet-empty">None yet: the RPC buttons you press (the action bar, bottom left) show up here.</p>}
                        {pressed.map((rpc) => {
                            const key = rpcKey(rpc)
                            const placed = placedKeys.has(key)
                            const running = buttons.some((button) => rpcKey(button) === key)
                            return (
                                <div key={key} className="layout-sheet-row">
                                    <span className="layout-sheet-name"><b>{rpc.label}</b><span>{rpc.module}{running ? "" : " · not running"}</span></span>
                                    <button type="button" className={`layout-bar-button ${placed ? "on" : ""}`} onClick={() => placed ? unplace(key) : place(rpc)} data-testid="layout-place">
                                        {placed ? "On screen ✓" : "Place"}
                                    </button>
                                </div>
                            )
                        })}
                    </div>
                </div>
            )}
        </div>
    )
}
