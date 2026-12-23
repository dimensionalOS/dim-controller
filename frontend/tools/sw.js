// The page's service worker (tools/service_worker.ts writes it into the build as sw.js, with BUILD and PRECACHE set):
// a reload is served from this browser, not the network. index.html comes from the cache of the build this worker
// belongs to, and the hashed assets/ from any cache (a name is its content, so no build can serve another's file under
// it). A new build is a new sw.js (BUILD covers every file, index.html too): the browser notices that on its own check
// at each load (core/serviceWorker.ts registers it), installs the new worker with the new build's index.html and the
// files it starts with in a cache of their own, and the new worker waits until the page lets it take over (the page's
// "Updated" notice, or the next load) and then drops every older cache. So a page never gets one build's index.html
// with another's assets. Only GETs inside this worker's scope (the Controller's own path) are answered here; the
// API, Desktop's gateways and /theme.css go to the network as before.
/* global BUILD, PRECACHE */
const CACHE = `controller-${BUILD}`
const scope = new URL(self.registration.scope)
const index = scope.href

self.addEventListener("install", (event) => {
    // index.html revalidated (its server says no-cache), the hashed files straight from the HTTP cache when there
    event.waitUntil(
        caches.open(CACHE).then((cache) =>
            cache.addAll(PRECACHE.map((path) => new Request(new URL(path, scope).href, { cache: path === "./" ? "no-cache" : "default" })))
        ),
    )
})

self.addEventListener("message", (event) => {
    if (event.data?.type === "activate") {
        self.skipWaiting()
    }
})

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
    if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) {
        return
    }
    const path = url.pathname.slice(scope.pathname.length)
    if (request.mode === "navigate" && (path === "" || path === "index.html")) {
        event.respondWith(caches.open(CACHE).then((cache) => cache.match(index)).then((hit) => hit ?? fetch(request)))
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
