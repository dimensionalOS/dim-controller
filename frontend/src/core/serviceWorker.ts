// The page's service worker (tools/sw.js): a reload is served from this browser (index.html and its hashed files)
// instead of waiting on the network for them. Registering it at each load is also the browser's check for a new build
// (sw.js changes with every one). A new build found while the page runs is offered ("Updated: Reload"), never forced
// on a page that may be driving; one found by an earlier load and still waiting is taken at once, as the page starts.
// When the worker changes under a page that had one, the page reloads, so it never runs one build's index.html with
// another's assets (the new worker drops the old build's files). A browser without service workers here (a page that
// isn't a secure context: http:// other than localhost, so a phone on Desktop's plain-HTTP port) loads as before.

/** Registers the worker; `onUpdate(apply)` is called when a new build is ready, `apply()` switches to it (a reload). */
export async function startServiceWorker(onUpdate: (apply: () => void) => void): Promise<void> {
    const workers = globalThis.navigator?.serviceWorker
    // Vite's dev server has no sw.js (it's written by the build)
    if (!workers || (import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
        return
    }
    const hadWorker = workers.controller !== null
    workers.addEventListener("controllerchange", () => {
        if (hadWorker) {
            location.reload()
        }
    })
    try {
        const registration = await workers.register(new URL("sw.js", location.href))
        const activate = (worker: ServiceWorker) => worker.postMessage({ type: "activate" })
        if (registration.waiting && hadWorker) {
            activate(registration.waiting)
        }
        registration.addEventListener("updatefound", () => {
            const worker = registration.installing
            worker?.addEventListener("statechange", () => {
                if (worker.state === "installed" && workers.controller) {
                    onUpdate(() => activate(worker))
                }
            })
        })
    } catch (error) {
        console.warn("the service worker didn't register: every load asks the network", error)
    }
}

/** A reload onto the newest build (reloadWatch.ts): the worker checks for a new sw.js first and switches to it (the switch reloads), else a plain reload. */
export async function reloadToLatest(): Promise<void> {
    const workers = globalThis.navigator?.serviceWorker
    const registration = workers?.controller ? await workers.getRegistration().catch(() => undefined) : undefined
    if (registration) {
        await registration.update().catch(() => {})
        const worker = registration.installing ?? registration.waiting
        if (worker) {
            await new Promise<void>((resolve) => {
                const settled = () => worker.state !== "installing" && (resolve(), true)
                if (!settled()) {
                    worker.addEventListener("statechange", settled)
                }
            })
            if (worker.state === "installed") {
                worker.postMessage({ type: "activate" })
                return
            }
        }
    }
    location.reload()
}
