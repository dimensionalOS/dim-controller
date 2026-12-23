// A phone's mini view: a small diamond over the main view that drags anywhere. A tap opens it into a picture in
// picture of another panel (live: the workspace lays that panel out in the mini view's box, ui/workspace.ts), a tap on
// that grows it and shows its options (× back to the diamond, the panel wheel for what it shows, ⇄ to trade places with
// the main view); a tap outside it, or a few quiet seconds, shrinks it back. Where it sits and what it shows are kept on
// this device (ui/phoneLayout.ts), apart for a phone held upright and on its side.
import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { PageApp } from "../core/page.ts"
import { useStore } from "../core/store.ts"
import { Icon } from "./icons.tsx"
import { DRAG_SLOP } from "./panelDrag.ts"
import { PanelList } from "./PhoneCorners.tsx"
import { boxAround, fromFraction, miniHome, miniSlot, miniView, orientationNow, type Point, rpcListBox, toFraction } from "./phoneLayout.ts"
import { kindOf } from "./panelCatalog.ts"
import { addCameraPanel, cameraLayout, cameraPanels, showCameraTopic } from "./CameraPanels.tsx"
import { isImage, pickDefault } from "../core/cameraChoice.ts"
import type { Topic } from "../core/transport.ts"
import type { WorkspaceApi } from "./Workspace.tsx"
import { phonePanel, type Rect } from "./workspace.ts"

/** how long the grown mini view waits, untouched, before it shrinks back */
const GROWN_MS = 4000
/** a finger tap wobbles more than a mouse click: under this many px it is still a tap, not a drag */
const TOUCH_TAP_SLOP = 12
/** the diamond's box (its square turned 45°: its corners touch this box's edges) */
const DIAMOND = 34

/** the mini view's size: a 4:3 picture, small or grown, that fits the screen it's on */
function miniSize(bounds: Rect, grown: boolean) {
    const width = grown
        ? Math.min(bounds.width * 0.56, 300, bounds.height * 0.6 * 4 / 3)
        : Math.max(120, Math.min(bounds.width * 0.36, 190, bounds.height * 0.3 * 4 / 3))
    return { width, height: width * 3 / 4 }
}

/** what the mini view shows when it has nothing (or the main view took its panel): the robot's other video stream when it
 * has two or more (a camera panel on it, made if there's none), else another camera panel, else the 3D view, else the map */
function defaultMini(api: WorkspaceApi, main: string | null, app: PageApp, topics: Topic[]): string | null {
    const panels = cameraPanels(cameraLayout.get())
    const mainKey = panels.find((panel) => `camera:${panel.id}` === main)?.key
    const other = topics.filter(isImage).length > 1 ? pickDefault(app.profile.cameras.preferred, topics, new Set(mainKey ? [mainKey] : [])) : null
    if (other) {
        const existing = panels.find((panel) => panel.key === other.key && `camera:${panel.id}` !== main)
        return existing ? `camera:${existing.id}` : addCameraPanel(topics, app.profile.cameras.preferred, other.key)
    }
    const choices = [api.ids.find((id) => kindOf(id) === "camera" && id !== main), "scene", "map"]
    return choices.find((id): id is string => !!id && id !== main && api.ids.includes(id)) ?? null
}

export function MiniView({ app, api }: { app: PageApp; api: WorkspaceApi }) {
    const state = useStore(miniView)
    const [grown, setGrown] = useState(false)
    const boundsElement = useRef<HTMLDivElement>(null)
    const [bounds, setBounds] = useState<Rect | null>(null)
    const [orientation, setOrientation] = useState(orientationNow)
    const main = phonePanel(api.arrangement)
    const { topics } = useStore(app.connection.status)

    // the room it moves in: the page inside the status bar, the notch and Desktop's dock (styles.css .mini-bounds)
    useLayoutEffect(() => {
        const measure = () => {
            const element = boundsElement.current
            if (element) {
                const next = { x: element.offsetLeft, y: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight }
                setBounds((now) => JSON.stringify(now) === JSON.stringify(next) ? now : next)
            }
            setOrientation(orientationNow())
        }
        measure()
        addEventListener("resize", measure)
        const observer = new ResizeObserver(measure)
        if (boundsElement.current) {
            observer.observe(boundsElement.current)
        }
        return () => {
            removeEventListener("resize", measure)
            observer.disconnect()
        }
    }, [])

    // what it shows: never the main view's panel (the main view took it: it gets the one the main view had)
    const lastMain = useRef(main)
    useEffect(() => {
        const previous = lastMain.current
        lastMain.current = main
        if (!state.open) {
            return
        }
        if (!state.id || !api.ids.includes(state.id) || state.id === main) {
            // (not Settings: the main view leaving it isn't a swap)
            const swapped = state.id && state.id === main && previous && previous !== main && previous !== "settings" && api.ids.includes(previous) ? previous : null
            const next = swapped ?? defaultMini(api, main, app, topics)
            if (next !== state.id) {
                miniView.update({ id: next })
            }
        }
    }, [state.open, state.id, main, api.ids.join("|"), topics.length])
    // the main view turned to the stream the mini view shows (a camera panel switched streams): they trade places, so the
    // two never show the same thing
    const cameras = cameraPanels(useStore(cameraLayout))
    const keyOf = (id: string | null) => cameras.find((panel) => `camera:${panel.id}` === id)?.key
    const mainKey = keyOf(main)
    const lastShown = useRef({ main, key: mainKey })
    useEffect(() => {
        const before = lastShown.current
        lastShown.current = { main, key: mainKey }
        if (!state.open || !state.id || state.id === main || !mainKey || mainKey === before.key || keyOf(state.id) !== mainKey) {
            return
        }
        if (before.key) {
            showCameraTopic(state.id, before.key)
        } else if (before.main && before.main !== "settings" && api.ids.includes(before.main)) {
            miniView.update({ id: before.main })
        }
    }, [main, mainKey])
    // the same the other way: the mini view's wheel turned it to the stream the main view shows, so the main view takes the
    // stream the mini view had
    const miniKey = keyOf(state.id)
    const lastMiniKey = useRef(miniKey)
    useEffect(() => {
        const before = lastMiniKey.current
        lastMiniKey.current = miniKey
        if (!state.open || !main || !miniKey || miniKey === before || mainKey !== miniKey || !before || state.id === main) {
            return
        }
        showCameraTopic(main, before)
    }, [miniKey])
    // opened by itself (never closed with ×) it waits as the diamond until it has something other than the main view to show
    const showing = state.open && (state.dismissed || (!!state.id && state.id !== main && api.ids.includes(state.id)))

    // laid out at its small size always; grown is a scale (and a shift to stay on screen) of that box, so the panel inside
    // never re-lays out
    const size = bounds ? (showing ? miniSize(bounds, false) : { width: DIAMOND, height: DIAMOND }) : null
    const rpcList = useStore(rpcListBox).rect
    const saved = state.at[orientation]
    const center = bounds && size ? (saved ? fromFraction(saved, bounds) : miniHome(orientation, bounds, size, rpcList)) : null
    const rect = bounds && center && size ? boxAround(center, size, bounds) : null
    const grownRect = bounds && center && rect && showing && grown ? boxAround(center, miniSize(bounds, true), bounds) : null
    const scale = grownRect && rect ? grownRect.width / rect.width : 1
    const shift = grownRect && rect ? { x: grownRect.x + grownRect.width / 2 - (rect.x + rect.width / 2), y: grownRect.y + grownRect.height / 2 - (rect.y + rect.height / 2) } : { x: 0, y: 0 }
    // the panel in the mini view takes the same transform (styles.css .lv-panel.mini reads it from the page)
    useEffect(() => {
        const root = document.documentElement.style
        root.setProperty("--mini-transform", `translate(${shift.x}px, ${shift.y}px) scale(${scale})`)
        root.setProperty("--mini-scale", String(scale))
    }, [shift.x, shift.y, scale])
    const shownId = showing && state.id && state.id !== main ? state.id : null

    // the workspace places the mini view's panel in this box
    useEffect(() => {
        const slot = shownId && rect ? { id: shownId, rect } : null
        if (JSON.stringify(miniSlot.get().slot) !== JSON.stringify(slot)) {
            miniSlot.set({ slot })
        }
    }, [shownId, rect?.x, rect?.y, rect?.width, rect?.height])
    useEffect(() => () => miniSlot.set({ slot: null }), [])

    // grown: a tap anywhere else, or a few quiet seconds, shrinks it (not while its panel menu is open)
    const [touchedAt, setTouchedAt] = useState(0)
    useEffect(() => {
        if (!grown) {
            return
        }
        const outside = (event: Event) => {
            if (!(event.target as HTMLElement).closest?.(".mini-view, .view-menu")) {
                setGrown(false)
            }
        }
        const timer = setTimeout(() => {
            if (!document.querySelector(".view-menu")) {
                setGrown(false)
            }
        }, GROWN_MS)
        addEventListener("pointerdown", outside, true)
        return () => {
            clearTimeout(timer)
            removeEventListener("pointerdown", outside, true)
        }
    }, [grown, touchedAt])
    useEffect(() => {
        if (!showing) {
            setGrown(false)
        }
    }, [showing])

    // a drag moves it (the panel's box follows by hand while the finger is down: no re-layout per move), a tap acts
    const drag = useRef<{ pointer: number; start: Point; center: Point; moved: boolean; box: Rect | null } | null>(null)
    const justDragged = useRef(false)
    const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
        if (!center || (event.target as HTMLElement).closest(".mini-controls")) {
            return
        }
        try {
            event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
            // a pointer the browser no longer tracks: the drag still works while it stays over the mini view
        }
        drag.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, center, moved: false, box: null }
        // a finger's drag ends with no click: the next touch starts fresh, so its tap isn't taken for a drag's
        justDragged.current = false
        setTouchedAt(event.timeStamp)
    }
    const dragged = (event: ReactPointerEvent<HTMLElement>) => {
        const now = drag.current
        return now && bounds && size ? boxAround({ x: now.center.x + event.clientX - now.start.x, y: now.center.y + event.clientY - now.start.y }, size, bounds) : null
    }
    const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
        const now = drag.current
        if (!now || now.pointer !== event.pointerId) {
            return
        }
        now.moved ||= Math.hypot(event.clientX - now.start.x, event.clientY - now.start.y) >= (event.pointerType === "touch" ? TOUCH_TAP_SLOP : DRAG_SLOP)
        const box = now.moved ? dragged(event) : null
        if (box) {
            now.box = box
            for (const element of [event.currentTarget, shownId ? document.querySelector<HTMLElement>(`.lv-panel.mini[data-panel="${CSS.escape(shownId)}"]`) : null]) {
                if (element) {
                    element.style.left = `${box.x}px`
                    element.style.top = `${box.y}px`
                    element.classList.add("mini-dragging")
                }
            }
        }
    }
    // the drag's end, a release or a cancel (a phone's WebView often cancels a finger's drag): keeps where it was dropped
    const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
        const now = drag.current
        if (!now || now.pointer !== event.pointerId) {
            return
        }
        drag.current = null
        document.querySelectorAll(".mini-dragging").forEach((element) => element.classList.remove("mini-dragging"))
        const box = now.moved ? (event.type === "pointercancel" ? now.box : dragged(event) ?? now.box) : null
        if (box && bounds) {
            miniView.update({ at: { ...miniView.get().at, [orientation]: toFraction({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, bounds) } })
            justDragged.current = true
        }
    }
    // a tap acts on the click (a phone's WebView can cancel the pointer of a tap, but still clicks); a drag's click is ignored
    const onClick = (event: ReactMouseEvent<HTMLElement>) => {
        if (justDragged.current || (event.target as HTMLElement).closest(".mini-controls")) {
            justDragged.current = false
            return
        }
        setTouchedAt(event.timeStamp)
        if (!showing) {
            miniView.update({ open: true, dismissed: true })
        } else {
            setGrown(!grown)
        }
    }

    // × closes it to the diamond at the side of the main view it was nearer, at the same height (inside the view)
    const close = () => {
        const stage = document.querySelector(".lv-panel.zone-stage")?.getBoundingClientRect()
        const at = { ...miniView.get().at }
        if (stage && bounds && center) {
            const margin = DIAMOND / 2 + 8
            const x = center.x < stage.left + stage.width / 2 ? stage.left + margin : stage.right - margin
            const y = Math.min(stage.bottom - margin, Math.max(stage.top + margin, center.y))
            at[orientation] = toFraction({ x, y }, bounds)
        }
        miniView.update({ open: false, dismissed: true, at, id: null })
    }
    const swap = () => {
        if (shownId && main) {
            miniView.update({ id: main })
            api.act(shownId, "main")
        }
        setTouchedAt(performance.now())
    }
    const handlers = { onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onClick }
    const box = rect ? { left: rect.x, top: rect.y, width: rect.width, height: rect.height } : { visibility: "hidden" as const }
    return (
        <>
            <div ref={boundsElement} className="mini-bounds" aria-hidden />
            {!showing
                ? (
                    <button type="button" className="mini-diamond" style={box} aria-label="Mini view" title="Mini view: tap to open, drag to move" data-testid="mini-diamond" {...handlers}>
                        <span className="mini-diamond-shape" />
                    </button>
                )
                : (
                    <div className={`mini-view ${grown ? "grown" : ""} ${shownId ? "" : "empty"}`} style={box} data-testid="mini-view" {...handlers}>
                        {!shownId && <span className="mini-empty">Nothing else to show</span>}
                        {grown && (
                            <div className="mini-controls">
                                <button type="button" className="mini-button close" aria-label="Close the mini view" title="Close" data-testid="mini-close" onClick={close}>
                                    <Icon name="close" size={16} />
                                </button>
                                <button type="button" className="mini-button swap" aria-label="Swap with the main view" title="Swap with the main view" data-testid="mini-swap" disabled={!shownId} onClick={swap}>
                                    <Icon name="swap" size={16} />
                                </button>
                                <div className="mini-wheel" onPointerDown={() => setTouchedAt(performance.now())}>
                                    <PanelList app={app} api={api} wheel target={{ id: shownId, show: (id) => id === main ? swap() : miniView.update({ id }) }} />
                                </div>
                            </div>
                        )}
                    </div>
                )}
        </>
    )
}
