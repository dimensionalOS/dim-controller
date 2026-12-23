// The answers the page starts from (its settings, what runs, dimos's info, the RPCs, the robots, Desktop's settings) come
// in the one request the page already makes: the server puts them in index.html (server/src/startup.rs), and a page the
// service worker served gets them from the fresh index.html the worker asks for meanwhile (tools/sw.js). index.html's
// first script reads them into `window.__startup`; without them (Vite's dev server) it asks for the settings and the
// running run itself, before this JS arrives. `earlyFetch` hands out each such answer once, else fetches. The last
// answer of each is kept in this browser (`lastKnown`), which is what the first render shows before any answer is in.
import { readLocal, writeLocal } from "./videoQuality.ts"

declare global {
    interface Window {
        /** the answers index.html started with, by path relative to the page (null: none) */
        __startup?: Promise<Record<string, unknown> | null>
        /** index.html's early requests, by absolute URL (null: it failed) */
        __earlyFetches?: Record<string, Promise<Response | null>>
    }
}

let answers: Promise<Map<string, unknown>> | null = null

/** index.html's answers by absolute URL */
function startupAnswers(): Promise<Map<string, unknown>> {
    answers ??= (globalThis.window?.__startup ?? Promise.resolve(null)).then(
        (found) => new Map(Object.entries(found ?? {}).map(([path, value]) => [new URL(path, location.href).href, value])),
        () => new Map(),
    )
    return answers
}

export async function earlyFetch(url: URL | string): Promise<Response> {
    const href = new URL(url, location.href).href
    const found = await startupAnswers()
    if (found.has(href)) {
        const value = found.get(href)
        found.delete(href)
        return new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } })
    }
    const early = globalThis.window?.__earlyFetches?.[href]
    if (early) {
        delete window.__earlyFetches![href]
        const response = await early
        if (response) {
            return response
        }
    }
    return fetch(href)
}

const LAST_KNOWN = "lv.lastKnown."

/** This browser's last answer for `name` (from `remember`), or undefined. */
export function lastKnown<T>(name: string): T | undefined {
    return readLocal<T | undefined>(LAST_KNOWN + name, undefined)
}

/** Keeps `value` as the last answer for `name`, for the next load's first render. */
export function remember(name: string, value: unknown) {
    writeLocal(LAST_KNOWN + name, value)
}
