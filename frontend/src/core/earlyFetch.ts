// The answers the page waits for before it starts (src/main.tsx: the settings and the running run) are asked for by
// index.html while it is parsed, before this JS has arrived or the stylesheets it waits on: on a slow link that's a round
// trip saved on every load. `earlyFetch` hands out such an early answer once, else (or when it failed) fetches.
declare global {
    interface Window {
        /** index.html's early requests, by absolute URL (null: it failed) */
        __earlyFetches?: Record<string, Promise<Response | null>>
    }
}

export async function earlyFetch(url: URL | string): Promise<Response> {
    const href = new URL(url, location.href).href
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
