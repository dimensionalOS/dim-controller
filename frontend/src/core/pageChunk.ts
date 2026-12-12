// The page's second chunk (FullPage: the 3D view and panels) failing to load: one request of it failing (a slow robot
// link, a dev server's hundreds of module requests) used to reject React's lazy() with no boundary, so React emptied the
// whole page (black). Now the page reloads itself once, and if the chunk fails again the boot shell stays with a Reload.
const RELOADED_KEY = "lv.reloadedForPageChunk"

type Session = Pick<Storage, "getItem" | "setItem" | "removeItem">

const session = (): Session | null => {
    try {
        return sessionStorage
    } catch {
        return null
    }
}

/** The chunk failed: reloads once (true), or false when this tab already reloaded for it (or can't remember that). */
export function reloadOnceForPageChunk(storage: Session | null = session(), reload = () => location.reload()): boolean {
    if (!storage || storage.getItem(RELOADED_KEY)) {
        return false
    }
    try {
        storage.setItem(RELOADED_KEY, "1")
    } catch {
        return false
    }
    reload()
    return true
}

/** The chunk loaded: a later failure gets its one reload again. */
export function pageChunkLoaded(storage: Session | null = session()) {
    try {
        storage?.removeItem(RELOADED_KEY)
    } catch {
        // storage unavailable: nothing remembered
    }
}
