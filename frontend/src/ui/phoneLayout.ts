// A phone's own layout, kept on this device (localStorage): the mini view (its diamond's place, what it shows), where
// the user dragged the sticks, STOP, FAST, the speeds, the wheel and the corner buttons (Settings → Customize layout),
// and the RPC buttons they placed on the screen. Places are fractions of the screen, so a phone held upright and on its
// side each keep their own. Pure except for the stores.
import { Store } from "../core/store.ts"
import { readLocal, writeLocal } from "../core/videoQuality.ts"
import type { Rect } from "./workspace.ts"

export type Orientation = "portrait" | "landscape"
export interface Point {
    x: number
    y: number
}

export const orientationNow = (): Orientation => typeof innerWidth === "number" && innerWidth > innerHeight ? "landscape" : "portrait"

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const isPoint = (value: unknown): value is Point => !!value && typeof value === "object" && finite((value as Point).x) && finite((value as Point).y)

/** A box of `size` centred on `center` (pixels), moved inside `bounds` (a box bigger than bounds sits at its top left). */
export function boxAround(center: Point, size: { width: number; height: number }, bounds: Rect): Rect {
    const x = clamp(center.x - size.width / 2, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - size.width))
    const y = clamp(center.y - size.height / 2, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - size.height))
    return { x: Math.round(x), y: Math.round(y), width: Math.round(size.width), height: Math.round(size.height) }
}

/** a place as fractions of `bounds`, and back */
export const toFraction = (point: Point, bounds: Rect): Point => ({ x: (point.x - bounds.x) / (bounds.width || 1), y: (point.y - bounds.y) / (bounds.height || 1) })
export const fromFraction = (fraction: Point, bounds: Rect): Point => ({ x: bounds.x + clamp(fraction.x, 0, 1) * bounds.width, y: bounds.y + clamp(fraction.y, 0, 1) * bounds.height })

// ---- the mini view ----

export interface MiniState {
    /** the diamond (false) or the mini view (true): open from the start, until the user first closes it with × */
    open: boolean
    /** the user closed it with × at least once: it no longer opens by itself */
    dismissed: boolean
    /** the panel the mini view shows (null: it picks one that isn't the main view) */
    id: string | null
    /** the diamond's / mini view's centre, a fraction of the screen, for each way the phone is held */
    at: Partial<Record<Orientation, Point>>
}

export const MINI_KEY = "lv.phone.mini"
/** where the diamond starts: upright, at the right under the top buttons; on its side, over the left stick (the wheel is over the right one) */
export const MINI_HOME: Record<Orientation, Point> = { portrait: { x: 0.86, y: 0.16 }, landscape: { x: 0.12, y: 0.3 } }

/** the RPC buttons' list between the sticks (ui/RpcShortcuts.tsx RpcList), in the page's coordinates; null: not shown */
export const rpcListBox = new Store<{ rect: Rect | null }>({ rect: null })

/**
 * The mini view's center until it's dragged: MINI_HOME, except on its side with the RPC list shown, where the list sits
 * over the left stick too: then just right of the list, as far from it as the room's own margin from the page's edge.
 */
export function miniHome(orientation: Orientation, bounds: Rect, size: { width: number; height: number }, rpcList: Rect | null): Point {
    const home = fromFraction(MINI_HOME[orientation], bounds)
    if (orientation !== "landscape" || !rpcList) {
        return home
    }
    return { x: Math.max(home.x, rpcList.x + rpcList.width + bounds.x + size.width / 2), y: home.y }
}

/** a placed RPC button's height and the gap under it (styles.css .rpc-placed: 36px tall) */
const PLACED_ROW_PX = 44
/** where a placed RPC button sits until it's dragged: the upper middle, the nth a row under the one before */
export const placedHome = (index: number): Point => ({ x: 0.5, y: 0.3 + (index % 6) * PLACED_ROW_PX / (typeof innerHeight === "number" && innerHeight > 0 ? innerHeight : 800) })

export function normalizeMini(saved: unknown): MiniState {
    const value = (saved && typeof saved === "object" ? saved : {}) as Partial<MiniState>
    const at: MiniState["at"] = {}
    for (const orientation of ["portrait", "landscape"] as const) {
        const point = value.at?.[orientation]
        if (isPoint(point)) {
            at[orientation] = { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) }
        }
    }
    const dismissed = value.dismissed === true
    return { open: typeof value.open === "boolean" ? value.open : !dismissed, dismissed, id: typeof value.id === "string" ? value.id : null, at }
}

export const miniView = new Store<MiniState>(normalizeMini(readLocal(MINI_KEY, null)))
miniView.subscribe(() => writeLocal(MINI_KEY, miniView.get()))

/** The panel in the mini view and its box (in the page's coordinates), for the phone's layout to place it; null: none. */
export const miniSlot = new Store<{ slot: { id: string; rect: Rect } | null }>({ slot: null })

// ---- Customize layout: what can be moved, and how far it was ----

export interface Movable {
    key: string
    label: string
    selector: string
}

/** Everything Customize layout can move: found by the classes the phone's controls already have. */
export const MOVABLES: Movable[] = [
    { key: "stick-left", label: "Left stick", selector: ".drive-hud.mobile > .stick-zone.left" },
    { key: "stick-right", label: "Right stick", selector: ".drive-hud.mobile > .stick-zone.right" },
    { key: "stop", label: "STOP", selector: ".drive-hud.mobile .stop-button" },
    { key: "fast", label: "FAST", selector: ".drive-hud.mobile .boost-button" },
    { key: "speed-left", label: "Driving speed", selector: ".drive-hud.mobile > .hud-speed.left" },
    { key: "speed-right", label: "Turning speed", selector: ".drive-hud.mobile > .hud-speed.right" },
    { key: "wheel", label: "View wheel", selector: ".drive-hud.mobile .hud-panel-wheel" },
    { key: "clip", label: "Clip that", selector: ".drive-hud.mobile .clip-that-button" },
    { key: "rpc-list", label: "RPC buttons", selector: '.drive-hud.mobile [data-testid="rpc-list"]' },
    // (the top row stays where it is: it isn't customizable)
]

/** An RPC button the user put on the screen: one tap calls it (with no arguments, as the action bar does). */
export interface PlacedRpc {
    module: string
    name: string
    label: string
    /** a palette slot ("palette-3": --dimos-desktop--palette--3) or a colour the user picked ("#a1b2c3") */
    color: string
    /** its centre, a fraction of the screen, for each way the phone is held */
    at: Partial<Record<Orientation, Point>>
}

export interface PhoneLayout {
    /** how far each movable was dragged from where it sits by default, as fractions of the screen's width and height */
    moved: Record<Orientation, Record<string, Point>>
    rpcs: PlacedRpc[]
}

export const LAYOUT_KEY = "lv.phone.layout"
export const EMPTY_LAYOUT: PhoneLayout = { moved: { portrait: {}, landscape: {} }, rpcs: [] }
export const rpcKey = (rpc: { module: string; name: string }) => `${rpc.module}/${rpc.name}`

export function normalizeLayout(saved: unknown): PhoneLayout {
    const value = (saved && typeof saved === "object" ? saved : {}) as Partial<PhoneLayout>
    const moved: PhoneLayout["moved"] = { portrait: {}, landscape: {} }
    for (const orientation of ["portrait", "landscape"] as const) {
        for (const [key, point] of Object.entries(value.moved?.[orientation] ?? {})) {
            if (isPoint(point) && MOVABLES.some((one) => one.key === key)) {
                moved[orientation][key] = { x: clamp(point.x, -1, 1), y: clamp(point.y, -1, 1) }
            }
        }
    }
    const rpcs = (Array.isArray(value.rpcs) ? value.rpcs : []).filter((rpc): rpc is PlacedRpc => !!rpc && typeof rpc.module === "string" && typeof rpc.name === "string")
        .map((rpc) => ({
            module: rpc.module,
            name: rpc.name,
            label: typeof rpc.label === "string" ? rpc.label : rpc.name,
            color: typeof rpc.color === "string" && /^(palette-[1-9]|#[0-9a-f]{6})$/i.test(rpc.color) ? rpc.color : "palette-1",
            at: Object.fromEntries((["portrait", "landscape"] as const).filter((one) => isPoint(rpc.at?.[one])).map((one) => [one, rpc.at[one]])),
        }))
    return { moved, rpcs: rpcs.filter((rpc, index) => rpcs.findIndex((other) => rpcKey(other) === rpcKey(rpc)) === index) }
}

export const phoneLayout = new Store<PhoneLayout>(normalizeLayout(readLocal(LAYOUT_KEY, null)))
phoneLayout.subscribe(() => writeLocal(LAYOUT_KEY, phoneLayout.get()))

/** Customize layout is on (the screen's controls drag instead of acting) */
export const layoutEditing = new Store<{ on: boolean }>({ on: false })

/** The moves as CSS: each movable shifted by its fractions of the screen (`translate`, so the controls' own transforms stay), upright and on its side apart. */
export function layoutCss(layout: PhoneLayout): string {
    return (["portrait", "landscape"] as const).map((orientation) => {
        const rules = MOVABLES.filter(({ key }) => layout.moved[orientation][key])
            .map(({ key, selector }) => {
                const { x, y } = layout.moved[orientation][key]
                return `.app.mobile ${selector} { translate: calc(${x.toFixed(4)} * 100vw) calc(${y.toFixed(4)} * 100vh); }`
            })
        return rules.length ? `@media (orientation: ${orientation}) {\n${rules.join("\n")}\n}` : ""
    }).filter(Boolean).join("\n")
}

/** the CSS colour of a placed button's colour */
export const rpcColor = (color: string) => color.startsWith("palette-") ? `var(--dimos-desktop--palette--${color.slice("palette-".length)})` : color

// ---- the RPC buttons pressed on this device, newest first ----

export interface PressedRpc {
    module: string
    name: string
    label: string
    doc: string
    at: number
}

export const RPC_HISTORY_KEY = "lv.rpcHistory"
export const RPC_HISTORY_MAX = 20

export function addToHistory(history: PressedRpc[], pressed: PressedRpc): PressedRpc[] {
    return [pressed, ...history.filter((other) => rpcKey(other) !== rpcKey(pressed))].slice(0, RPC_HISTORY_MAX)
}

const loadHistory = (): PressedRpc[] => {
    const saved = readLocal<unknown>(RPC_HISTORY_KEY, [])
    return Array.isArray(saved) ? saved.filter((one) => one && typeof one.module === "string" && typeof one.name === "string").slice(0, RPC_HISTORY_MAX) : []
}
export const rpcHistory = new Store<{ pressed: PressedRpc[] }>({ pressed: loadHistory() })
rpcHistory.subscribe(() => writeLocal(RPC_HISTORY_KEY, rpcHistory.get().pressed))

export function rememberRpc(button: { module: string; name: string; label: string; doc?: string }) {
    rpcHistory.set({ pressed: addToHistory(rpcHistory.get().pressed, { module: button.module, name: button.name, label: button.label, doc: button.doc ?? "", at: Date.now() }) })
}

/** Every RPC button to offer: the ones pressed on this device first (newest first), then the running blueprint's others */
export function rpcChoices<T extends { module: string; name: string; label: string }>(pressed: T[], running: T[]): T[] {
    const seen = new Set(pressed.map(rpcKey))
    return [...pressed, ...running.filter((button) => !seen.has(rpcKey(button)))]
}
