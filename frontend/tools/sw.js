// The page's service worker (tools/service_worker.ts writes it into the build as sw.js, with BUILD and PRECACHE set):
// a reload is served from this browser, not the network. index.html comes from the cache of the build this worker
// belongs to, and the hashed assets/ from any cache (a name is its content, so no build can serve another's file under
// it). A new build is a new sw.js (BUILD covers every file, index.html too): the browser notices that on its own check
// at each load (core/serviceWorker.ts registers it), installs the new worker with the new build's index.html and the
// files it starts with in a cache of their own, and the new worker waits until the page lets it take over (the page's
// "Updated" notice, or the next load) and then drops every older cache. So a page never gets one build's index.html
// with another's assets. Only GETs inside this worker's scope (the Controller's own path) and Desktop's /theme.css are
// answered here; the API and Desktop's gateways go to the network as before.
// The answers the page starts from (settings, what runs, ...: server/src/startup.rs) are in the page the server sends,
// so the cached copy is asked for without them (x-controller-shell), and each load served from the cache also asks the
// network for the fresh page and hands the page its answers when it asks (index.html's first script): one round trip.
// /theme.css is served from the cache too and refreshed behind it, so nothing waits on the network before the first frame.
/* global BUILD, PRECACHE */
const CACHE = `controller-${BUILD}`
const scope = new URL(self.registration.scope)
const index = scope.href

self.addEventListener("install", (event) => {
    // index.html revalidated (its server says no-cache), the hashed files straight from the HTTP cache when there
    // and Desktop's theme.css, which index.html links under Desktop (/apps/...) only
    event.waitUntil(
        caches.open(CACHE).then((cache) =>
            Promise.all([
                cache.addAll(PRECACHE.map((path) => new Request(new URL(path, scope).href, path === "./" ? { cache: "no-cache", headers: { "x-controller-shell": "1" } } : {}))),
                scope.pathname.startsWith("/apps/") ? cache.add(new URL("/theme.css", scope).href).catch(() => {}) : null,
            ])
        ),
    )
})

/** each served page's answers, by its client id, until it asks for them */
const answers = new Map()

self.addEventListener("message", (event) => {
    if (event.data?.type === "activate") {
        self.skipWaiting()
    } else if (event.data?.type === "startup") {
        const pending = answers.get(event.source.id)
        answers.delete(event.source.id)
        event.waitUntil(Promise.resolve(pending).then((found) => event.source.postMessage({ type: "startup", answers: found ?? null })))
    }
})

/** The answers in a page the server sent (#startup), or null. */
async function answersIn(response) {
    if (!response.ok) {
        return null
    }
    const found = /<script type="application\/json" id="startup">([\s\S]*?)<\/script>/.exec(await response.text())
    try {
        return found ? JSON.parse(found[1]) : null
    } catch {
        return null
    }
}

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((names) => Promise.all(names.filter((name) => name.startsWith("controller-") && name !== CACHE).map((name) => caches.delete(name))))
            .then(() => self.clients.claim()),
    )
})

self.addEventListener("fetch", (event) => {
    const request = event.request
    if (request.method !== "GET") {
        return
    }
    const url = new URL(request.url)
    if (url.origin === scope.origin && url.pathname === "/theme.css") {
        const fresh = fetch(request).then(async (response) => {
            if (response.ok) {
                await caches.open(CACHE).then((cache) => cache.put(request, response.clone()))
            }
            return response
        })
        event.waitUntil(fresh.catch(() => {}))
        event.respondWith(caches.match(request).then((hit) => hit ?? fresh))
        return
    }
    if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) {
        return
    }
    const path = url.pathname.slice(scope.pathname.length)
    if (request.mode === "navigate" && (path === "" || path === "index.html")) {
        const served = caches.open(CACHE).then((cache) => cache.match(index))
        // from the cache: the fresh page's answers, for when the page asks; from the network: they're in it
        const fresh = served.then((hit) => hit ? fetch(request).then(answersIn).catch(() => null) : null)
        answers.set(event.resultingClientId, fresh)
        event.waitUntil(fresh)
        event.respondWith(served.then((hit) => hit ?? fetch(request)))
        return
    }
    if (path.startsWith("assets/")) {
        event.respondWith(
            caches.match(request).then((hit) =>
                hit ?? fetch(request).then((response) => {
                    if (response.ok) {
                        const copy = response.clone()
                        event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)))
                    }
                    return response
                })
            ),
        )
    }
})
