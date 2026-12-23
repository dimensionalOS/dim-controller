// A phone has no bar across the top or a dock (the thumb sticks and STOP take the bottom): the panel list, Record, Go
// to (dimos's named locations, when it has them), the palette and Settings sit over the main view's top corners, and the problem and gamepad chips between them. A phone
// shows one panel at a time (no layout): the list switches between one of each kind, and to any camera stream. On a
// portrait phone the list sits between the thumb sticks as a wheel: a tap opens it, a drag up or down flicks through it.
import { later } from "./later.tsx"
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { ViewerApp } from "../core/app.ts"
import { BarChips } from "./BarChips.tsx"
import { Button, Card } from "dimos-react"
import { panelTitle } from "./commands.ts"
import { Icon } from "./icons.tsx"
import { openOverlay } from "./overlay.ts"
import { popoverPosition } from "./panelDrag.ts"
import { RecordControl } from "./RecordControl.tsx"
import { GoToNamed } from "./GoToNamed.tsx"
import type { WorkspaceApi } from "./Workspace.tsx"
import { phonePanel } from "./workspace.ts"
import { kindOf, PANEL_KINDS, type PanelKind } from "./panelCatalog.ts"
import { addCameraPanel, cameraLayout, cameraPanels, showCameraTopic } from "./CameraPanels.tsx"
import { cameraTabs } from "../core/cameraChoice.ts"
import { addPlot } from "./plots.ts"
import { Store, useStore } from "../core/store.ts"
import { usePhoneLandscape } from "./useMobile.ts"

const SettingsPanel = later(() => import("./SettingsPanel.tsx").then((module) => module.SettingsPanel))
import { layoutEditing } from "./phoneLayout.ts"

/** Where a portrait phone's panel list goes instead of the corner: the column between the thumb sticks (ui/DriveHud.tsx sets it while it's shown). */
export const panelWheelSlot = new Store<{ element: HTMLElement | null }>({ element: null })

export function PhoneCorners({ app, api }: { app: ViewerApp; api: WorkspaceApi }) {
    const shown = phonePanel(api.arrangement)
    const slot = useStore(panelWheelSlot).element
    const [settings, setSettings] = useState(false)
    // Customize layout (from Settings) shows the screen it edits
    const { on: editing } = useStore(layoutEditing)
    useEffect(() => {
        if (editing) {
            setSettings(false)
        }
    }, [editing])
    return (
        // the panel list in the wheel (between the sticks, or over the right one on its side) leaves the top row to the buttons
        <div className={`phone-corners${slot ? " wheeled" : ""}`} data-testid="phone-corners">
            {slot ? createPortal(<PanelList app={app} api={api} wheel />, slot) : <PanelList app={app} api={api} />}
            <div className="corner-chips"><BarChips app={app} api={api} /></div>
            <RecordControl app={app} />
            <GoToNamed app={app} className="corner-button" />
            <Button className="dr-btn--icon corner-button" aria-label="Command palette" title="Command palette (/)" onClick={() => openOverlay("palette")} data-testid="open-palette">
                <Icon name="search" size={17} />
            </Button>
            <Button className="dr-btn--icon corner-button" pressed={settings} aria-label="Settings" title="Settings" data-testid="open-settings" onClick={() => setSettings(true)}>
                <Icon name="settings" size={18} />
            </Button>
            {/* Settings fill the screen over everything, leaving the views as they were */}
            {settings && createPortal(
                <div className="phone-settings" role="dialog" aria-label="Settings" data-testid="phone-settings">
                    <header>
                        <h2>Settings</h2>
                        <Button className="dr-btn--icon" aria-label="Close settings" onClick={() => setSettings(false)}>
                            <Icon name="close" size={18} />
                        </Button>
                    </header>
                    <div className="panel-body"><SettingsPanel app={app} /></div>
                </div>,
                document.body,
            )}
        </div>
    )
}

/** On its side a phone's main view is only a camera or the 3D view: the drive controls cover the rest (they still fit the mini view). */
const LANDSCAPE_MAIN: PanelKind[] = ["camera", "scene"]

/** the first open panel of this kind (cameras and plots can be many: the phone shows the first) */
const firstOf = (api: WorkspaceApi, kind: PanelKind) => api.ids.find((id) => kindOf(id) === kind) ?? null

const MENU_WIDTH = 260

/** One choice in the panel list: a panel kind, or a camera stream when there are several. */
interface ViewOption {
    key: string
    icon: string
    label: string
    title?: string
    on: boolean
    choose: () => void
}

/** Where the panel list puts what it picks: the main view (by default), or the mini view (ui/MiniView.tsx). */
export interface ViewTarget {
    /** the panel it shows now */
    id: string | null
    show: (id: string) => void
}

/** One of each kind of panel (a phone's main view has no header), then every camera stream: a tap shows it, making a camera or plot if there's none. */
export function PanelList({ app, api, wheel = false, target }: { app: ViewerApp; api: WorkspaceApi; wheel?: boolean; target?: ViewTarget }) {
    const [open, setOpen] = useState(false)
    const button = useRef<HTMLElement>(null)
    const landscape = usePhoneLandscape()
    const { topics } = useStore(app.connection.status)
    useEffect(() => {
        if (!open) {
            return
        }
        const close = (event: Event) => {
            if (!(event.target as HTMLElement).closest?.(".view-switch, .view-menu")) {
                setOpen(false)
            }
        }
        addEventListener("pointerdown", close, true)
        return () => removeEventListener("pointerdown", close, true)
    }, [open])
    const main = phonePanel(api.arrangement)
    const shown = target ? target.id : main
    const shownKind = shown ? kindOf(shown) : null
    const pick = (kind: PanelKind) => {
        if (target) {
            // the mini view takes a panel of that kind that isn't the main view's (the main view's own: they swap)
            const other = api.ids.find((id) => kindOf(id) === kind && id !== main)
            target.show(other ?? (kind === "camera" ? addCameraPanel(topics, app.profile.cameras.preferred) : kind === "plot" ? addPlot() : kind))
            return
        }
        const id = firstOf(api, kind) ?? (kind === "camera" ? addCameraPanel(topics, app.profile.cameras.preferred) : kind === "plot" ? addPlot() : kind)
        api.act(id, "main")
    }
    // nothing to show: a phone starts on a camera
    useEffect(() => {
        if (!target && !shown) {
            pick("camera")
        }
    }, [shown])
    // turned on its side with another kind showing (Settings, opened from its own button, stays): back to a camera
    useEffect(() => {
        if (!target && landscape && shownKind && shownKind !== "settings" && !LANDSCAPE_MAIN.includes(shownKind)) {
            pick("camera")
        }
    }, [landscape, shownKind])
    const iconOfKind = (kind: PanelKind | null) => PANEL_KINDS.find((one) => one.kind === kind)?.icon ?? "panels"
    // a camera stream goes on the camera that's showing (else the first one, else a new one)
    const panels = useStore(cameraLayout)
    const tabs = cameraTabs(topics)
    const shownKey = shownKind === "camera" ? cameraPanels(panels).find((panel) => `camera:${panel.id}` === shown)?.key : undefined
    const shownLabel = tabs.length > 1 ? tabs.find((tab) => tab.topic.key === shownKey)?.label : undefined
    const pickStream = (key: string) => {
        // a camera already showing that stream moves here whole (its stream keeps running), instead of a second one switching to it
        const showing = cameraPanels(panels).find((panel) => panel.key === key)
        if (showing && api.ids.includes(`camera:${showing.id}`)) {
            const id = `camera:${showing.id}`
            if (target) {
                target.show(id)
            } else if (id !== main) {
                api.act(id, "main")
            }
            return
        }
        if (target) {
            // the mini view's camera, else another camera than the main view's, else a new one
            target.show(showCameraTopic(shownKind === "camera" ? shown : api.ids.find((id) => kindOf(id) === "camera" && id !== main) ?? null, key))
            return
        }
        api.act(showCameraTopic(shownKind === "camera" ? shown : firstOf(api, "camera"), key), "main")
    }
    const options: ViewOption[] = [
        ...(tabs.length > 1 ? tabs.map((tab) => ({ key: `camera=${tab.topic.key}`, icon: "camera", label: tab.label, title: `${tab.topic.name} (${tab.topic.type})`, on: tab.topic.key === shownKey, choose: () => pickStream(tab.topic.key) })) : []),
        ...PANEL_KINDS.filter(({ kind }) => (kind !== "camera" || tabs.length <= 1) && (target || !landscape || LANDSCAPE_MAIN.includes(kind))).map(({ kind, title, icon }) => ({ key: kind, icon, label: title, on: shownKind === kind, choose: () => pick(kind) })),
    ]
    // the corner button's menu hangs from its edge; the wheel's is centred over it, between the sticks
    const menuPosition = () => {
        const style = popoverPosition(button.current, MENU_WIDTH)
        const box = button.current?.getBoundingClientRect()
        return wheel && box ? { ...style, left: Math.round(Math.max(8, Math.min(box.left + box.width / 2 - MENU_WIDTH / 2, innerWidth - MENU_WIDTH - 8))) } : style
    }
    const menu = open && createPortal(
        <Card padded={false} className="quality-menu view-menu" role="menu" aria-label="Panels" style={menuPosition()}>
            {options.map((option) => (
                <div key={option.key} className={`view-row ${option.on ? "on" : ""}`}>
                    <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={option.on}
                        className={`quality-option ${option.on ? "on" : ""}`}
                        title={option.title}
                        data-camera={option.key.startsWith("camera=") ? option.key.slice("camera=".length) : undefined}
                        data-kind={option.key.startsWith("camera=") ? undefined : option.key}
                        onClick={() => {
                            option.choose()
                            setOpen(false)
                        }}
                    >
                        <span className="quality-name"><Icon name={option.icon} size={14} />{option.label}</span>
                    </button>
                </div>
            ))}
        </Card>,
        document.body,
    )
    const title = `Panels${shown ? `: showing ${panelTitle(shown)}` : ""}`
    if (wheel) {
        return <>
            <ViewWheel options={options} open={open} title={title} anchor={button} onTap={() => setOpen(!open)} />
            {menu}
        </>
    }
    return (
        <>
            <Button
                ref={button as RefObject<HTMLButtonElement>}
                className="dr-btn--icon corner-button view-switch"
                pressed={open}
                aria-label="Panels"
                title={title}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                data-testid="panel-list"
            >
                <Icon name={iconOfKind(shownKind)} size={17} />
                {shownLabel && <span className="view-switch-label">{shownLabel}</span>}
                <Icon name="chevron-down" size={12} />
            </Button>
            {menu}
        </>
    )
}

// UIScrollView's normal deceleration (per ms): a flick lands where it would coast to (Apple, "Designing Fluid Interfaces")
const DECELERATION_RATE = 0.998
// a finger's jitter on a tap: less than this from where it landed (in rows) is still a tap, not a drag
const TAP_SLOP_ROWS = 0.25
// how far a finger drags per row the wheel turns, in rows: 2 = half as sensitive as the rows under the finger (Jeff 12-17)
const DRAG_ROWS_PER_ROW = 2

/**
 * The panel list as a wheel: the shown view in the middle row, its neighbours above and below. A drag turns the rows
 * half as far as the finger moves (DRAG_ROWS_PER_ROW), lighting the row in the middle, but shows nothing new until it ends: on release it snaps to the
 * nearest row (a flick coasting on first) and shows that view. A tap opens the same menu as the corner button.
 */
function ViewWheel({ options, open, title, anchor, onTap }: { options: ViewOption[]; open: boolean; title: string; anchor: RefObject<HTMLElement | null>; onTap: () => void }) {
    const rows = useRef<HTMLDivElement>(null)
    const shownIndex = Math.max(0, options.findIndex((option) => option.on))
    // the drag in progress: where it started, the row it's on (fractional), the last two samples for the flick's speed
    const drag = useRef<{ pointer: number; startY: number; startIndex: number; position: number; moved: boolean; samples: { y: number; time: number }[] } | null>(null)
    const rowHeight = () => (rows.current?.firstElementChild as HTMLElement | null)?.offsetHeight || 1
    const lit = useRef(-1)
    const place = (position: number) => {
        rows.current?.style.setProperty("--wheel-position", String(position))
        // the row in the middle lights up as the rows move (touched only when it changes: a class change repaints the
        // faded wheel, a move alone doesn't); the view itself changes only when the drag ends
        const middle = Math.round(position)
        if (middle !== lit.current) {
            lit.current = middle
            for (const [index, row] of [...(rows.current?.children ?? [])].entries()) {
                row.classList.toggle("on", index === middle)
            }
        }
    }
    // not dragging: the rows sit on the shown view (a menu pick or a panel opened elsewhere moves them too)
    useEffect(() => {
        if (!drag.current) {
            place(shownIndex)
        }
    }, [shownIndex, options.length])
    const clamp = (position: number) => Math.min(options.length - 1, Math.max(0, position))
    const choose = (index: number) => {
        if (!options[index]?.on) {
            options[index]?.choose()
        }
    }
    return (
        <div
            ref={anchor as RefObject<HTMLDivElement>}
            className={`view-switch view-wheel ${open ? "open" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Panels"
            title={title}
            aria-haspopup="menu"
            aria-expanded={open}
            data-testid="panel-list"
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    onTap()
                }
            }}
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId)
                drag.current = { pointer: event.pointerId, startY: event.clientY, startIndex: shownIndex, position: shownIndex, moved: false, samples: [{ y: event.clientY, time: event.timeStamp }] }
                event.currentTarget.classList.add("dragging")
            }}
            onPointerMove={(event) => {
                const state = drag.current
                if (!state || state.pointer !== event.pointerId) {
                    return
                }
                const fingerRows = (state.startY - event.clientY) / rowHeight()
                state.moved ||= Math.abs(fingerRows) >= TAP_SLOP_ROWS
                if (!state.moved) {
                    return
                }
                state.position = clamp(state.startIndex + fingerRows / DRAG_ROWS_PER_ROW)
                state.samples = [state.samples[state.samples.length - 1], { y: event.clientY, time: event.timeStamp }]
                place(state.position)
            }}
            onPointerUp={(event) => {
                const state = drag.current
                if (!state || state.pointer !== event.pointerId) {
                    return
                }
                event.currentTarget.classList.remove("dragging")
                if (!state.moved) {
                    drag.current = null
                    place(shownIndex)
                    onTap()
                    return
                }
                // the finger's speed over its last move up to the release: a finger held still before letting go has none
                const [before, last] = state.samples.length > 1 ? state.samples : [state.samples[0], state.samples[0]]
                const elapsed = event.timeStamp - before.time
                const rowsPerMs = elapsed > 0 ? (before.y - last.y) / rowHeight() / DRAG_ROWS_PER_ROW / elapsed : 0
                const landing = Math.round(clamp(state.position + rowsPerMs * DECELERATION_RATE / (1 - DECELERATION_RATE)))
                choose(landing)
                drag.current = null
                place(landing)
            }}
            onPointerCancel={(event) => {
                const state = drag.current
                if (!state || state.pointer !== event.pointerId) {
                    return
                }
                event.currentTarget.classList.remove("dragging")
                const nearest = Math.round(state.position)
                choose(nearest)
                drag.current = null
                place(nearest)
            }}
        >
            <div ref={rows} className="view-wheel-rows">
                {options.map((option, index) => (
                    <div key={option.key} className={`view-wheel-row ${index === shownIndex ? "on" : ""}`} style={{ "--wheel-index": index } as CSSProperties}>
                        <Icon name={option.icon} size={14} />
                        <span className="view-wheel-label">{option.label}</span>
                    </div>
                ))}
            </div>
        </div>
    )
}
