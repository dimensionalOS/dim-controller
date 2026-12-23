// A tiny observable value: the core (no React) writes it, the UI reads it with useStore (dimos-react's 3D stores, e.g.
// viewer.stats, have the same shape).
import { useSyncExternalStore } from "react"
import { earlyFetch, lastKnown, remember } from "./earlyFetch.ts"

export class Store<T extends object> {
    #value: T
    #listeners = new Set<() => void>()
    constructor(value: T) {
        this.#value = value
    }
    get(): T {
        return this.#value
    }
    set(value: T) {
        this.#value = value
        for (const listener of [...this.#listeners]) {
            listener()
        }
    }
    update(patch: Partial<T>) {
        this.set({ ...this.#value, ...patch })
    }
    subscribe = (listener: () => void): (() => void) => {
        this.#listeners.add(listener)
        return () => this.#listeners.delete(listener)
    }
}

export function useStore<T extends object>(store: { subscribe: (listener: () => void) => () => unknown; get: () => T }): T {
    return useSyncExternalStore(store.subscribe, () => store.get())
}

// Settings live in the backend (GET / PATCH api/settings, server/src/settings.rs), not in the browser, so the agent can
// read and change them and every open viewer follows (a `settings` event). The page starts from this browser's copy of
// them (the last ones it saw) and `loadSettings()` brings the backend's: every store takes them as they arrive.
const stores = new Map<string, { store: Store<object>; defaults: object; pushing: number }>()
let loaded: Record<string, object> = lastKnown<Record<string, object>>("settings") ?? {}
/** while a remote value is applied, the store's own change isn't sent back */
let applying = false
/** whether the backend's settings are in: until then a change stays on this page, so a stale copy never overwrites them */
let fresh = false
let arrived = () => {}
/** Resolves once the backend's settings are in (or it didn't answer): the startup answers are here. */
export const settingsArrived = new Promise<void>((resolve) => (arrived = resolve))
const PUSH_MS = 150

function settingsUrl(): string {
    return new URL("api/settings", location.href).href
}

/** Fetches every setting; the stores take them as they arrive. */
export async function loadSettings(): Promise<void> {
    try {
        const response = await earlyFetch(settingsUrl())
        if (response.ok) {
            loaded = await response.json()
            remember("settings", loaded)
            for (const [key, value] of Object.entries(loaded)) {
                applyRemoteSetting(key, value)
            }
        }
    } catch {
        // no backend (a static preview): this browser's copy, or defaults
    }
    fresh = true
    arrived()
}

/** A setting changed in the backend (by another page, or the agent): the store takes it. */
export function applyRemoteSetting(key: string, value: unknown) {
    if (!value || typeof value !== "object") {
        return
    }
    loaded[key] = value as object
    remember("settings", loaded)
    const entry = stores.get(key)
    // our own change on its way back: newer local edits win
    if (!entry || entry.pushing > 0) {
        return
    }
    applying = true
    try {
        entry.store.set({ ...entry.defaults, ...value })
    } finally {
        applying = false
    }
}

/** A setting as loaded from the backend (undefined: never saved). */
export function loadedSetting(key: string): object | undefined {
    return loaded[key]
}

/** Saves fields of a setting now (PATCH api/settings), e.g. before a reload. */
export async function saveSetting(key: string, value: object): Promise<void> {
    await fetch(settingsUrl(), { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, value }) })
}

/** A store whose value is the backend setting `key` (defaults filled in); a local change is sent to the backend. */
export function persistentStore<T extends object>(key: string, defaults: T): Store<T> {
    const existing = stores.get(key)
    if (existing) {
        return existing.store as Store<T>
    }
    const store = new Store<T>({ ...defaults, ...(loaded[key] ?? {}) })
    const entry = { store: store as Store<object>, defaults, pushing: 0 }
    stores.set(key, entry)
    let timer = 0
    store.subscribe(() => {
        // a remote value being applied; the backend's not in yet; or no page around it (unit tests)
        if (applying || !fresh || typeof location === "undefined") {
            return
        }
        entry.pushing++
        clearTimeout(timer)
        timer = setTimeout(async () => {
            loaded[key] = store.get()
            remember("settings", loaded)
            try {
                await fetch(settingsUrl(), {
                    method: "PATCH",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ key, value: store.get() }),
                })
            } catch {
                // backend down: the page keeps its value
            } finally {
                // the echo of this change arrives about now; later remote changes apply again
                setTimeout(() => (entry.pushing = 0), 500)
            }
        }, PUSH_MS) as unknown as number
    })
    return store
}
