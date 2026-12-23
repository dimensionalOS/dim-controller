// A phone's RPC buttons: every one the running blueprint has (those pressed on this device first) as a list under the view wheel
// between the thumb sticks, and any the user placed on the screen themselves (Settings → Customize layout, which takes
// it out of the list). Only those the running blueprint has; a tap calls it with no arguments, as the action bar does,
// and nothing ever calls one without a tap.
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react"
import { useStore } from "../core/store.ts"
import { callRpc, moduleHues, type RpcButton, rpcButtons } from "../core/rpcButtons.ts"
import { fromFraction, layoutEditing, rpcListBox, orientationNow, phoneLayout, placedHome, type PlacedRpc, rpcChoices, rpcColor, rpcHistory, rpcKey } from "./phoneLayout.ts"

/** how long a pressed button shows how its call went */
const OUTCOME_MS = 1500

/** One tap, one call: the button shows it running, then whether it worked (the error as its title). */
function useRpcCalls() {
    const [state, setState] = useState<Record<string, { phase: "running" | "ok" | "failed"; error?: string }>>({})
    const call = async (button: RpcButton) => {
        const key = rpcKey(button)
        if (state[key]?.phase === "running") {
            return
        }
        setState((now) => ({ ...now, [key]: { phase: "running" } }))
        const outcome = await callRpc(button)
        setState((now) => ({ ...now, [key]: { phase: outcome.ok ? "ok" : "failed", error: outcome.error } }))
        setTimeout(() => setState((now) => {
            const next = { ...now }
            if (next[key]?.phase !== "running") {
                delete next[key]
            }
            return next
        }), OUTCOME_MS)
    }
    return { state, call }
}

/** The running blueprint's RPCs, the pressed ones first, minus the ones placed elsewhere on the screen: a list that scrolls, faded at an end only while there's more that way. */
export function RpcList() {
    const { buttons } = useStore(rpcButtons)
    const { pressed } = useStore(rpcHistory)
    const { rpcs: placed } = useStore(phoneLayout)
    const hues = moduleHues(buttons)
    const items = rpcChoices(pressed, buttons)
        .map((one) => buttons.find((button) => rpcKey(button) === rpcKey(one)))
        .filter((button): button is RpcButton => !!button && !placed.some((other) => rpcKey(other) === rpcKey(button)))
    const { state, call } = useRpcCalls()
    const list = useRef<HTMLDivElement>(null)
    const [more, setMore] = useState({ above: false, below: false })
    const check = () => {
        const element = list.current
        if (element) {
            const above = element.scrollTop > 1
            const below = element.scrollTop + element.clientHeight < element.scrollHeight - 1
            setMore((now) => now.above === above && now.below === below ? now : { above, below })
        }
    }
    useLayoutEffect(() => {
        const element = list.current
        // where it is, for the mini view to start beside it (ui/phoneLayout.ts miniHome), in the page's coordinates
        const publish = () => {
            const box = element?.getBoundingClientRect()
            const page = element?.closest(".app")?.getBoundingClientRect()
            const rect = box && page ? { x: box.x - page.x, y: box.y - page.y, width: box.width, height: box.height } : null
            if (JSON.stringify(rect) !== JSON.stringify(rpcListBox.get().rect)) {
                rpcListBox.set({ rect })
            }
        }
        const changed = () => (check(), publish())
        changed()
        if (!element) {
            return
        }
        const observer = new ResizeObserver(changed)
        observer.observe(element)
        addEventListener("resize", changed)
        return () => {
            observer.disconnect()
            removeEventListener("resize", changed)
            rpcListBox.set({ rect: null })
        }
    }, [items.length])
    if (!items.length) {
        return null
    }
    return (
        <div ref={list} className={`rpc-list ${more.above ? "more-above" : ""} ${more.below ? "more-below" : ""}`} onScroll={check} data-testid="rpc-list">
            {items.map((button) => {
                const key = rpcKey(button)
                const now = state[key]
                return (
                    <button
                        type="button"
                        key={key}
                        className={`rpc-chip ${now?.phase ?? ""}`}
                        title={now?.error ?? `${button.module}${button.doc ? `\n\n${button.doc}` : ""}`}
                        onClick={() => call(button)}
                        data-testid="rpc-list-button"
                    >
                        {/* the module's hue, as on the action bar's buttons (a data colour) */}
                        <span className="rpc-chip-dot" style={{ background: `hsl(${hues.get(button.module)} 65% 55%)` }} /* theme-ok */ />
                        <span className="rpc-chip-label">{button.label}</span>
                    </button>
                )
            })}
        </div>
    )
}

/** The RPC buttons the user placed on the screen, each where they put it for the way the phone is held (centred by default). */
export function PlacedRpcs() {
    const { buttons } = useStore(rpcButtons)
    const { rpcs } = useStore(phoneLayout)
    const { on: editing } = useStore(layoutEditing)
    const { state, call } = useRpcCalls()
    const [, setTick] = useState(0)
    useLayoutEffect(() => {
        const again = () => setTick((tick) => tick + 1)
        addEventListener("resize", again)
        return () => removeEventListener("resize", again)
    }, [])
    const orientation = orientationNow()
    const screen = { x: 0, y: 0, width: innerWidth, height: innerHeight }
    return (
        <>
            {rpcs.map((rpc: PlacedRpc, index) => {
                const key = rpcKey(rpc)
                const live = buttons.find((button) => rpcKey(button) === key)
                const at = fromFraction(rpc.at[orientation] ?? placedHome(index), screen)
                const now = state[key]
                return (
                    <button
                        type="button"
                        key={key}
                        className={`rpc-placed ${now?.phase ?? ""} ${live ? "" : "gone"}`}
                        data-layout-rpc={key}
                        style={{ left: at.x, top: at.y, "--rpc-color": rpcColor(rpc.color) } as CSSProperties}
                        title={now?.error ?? (live ? `${rpc.module}${live.doc ? `\n\n${live.doc}` : ""}` : `${rpc.module} isn't running`)}
                        disabled={!live && !editing}
                        onClick={() => live && !editing && call(live)}
                        data-testid="rpc-placed"
                    >
                        {rpc.label}
                    </button>
                )
            })}
        </>
    )
}
