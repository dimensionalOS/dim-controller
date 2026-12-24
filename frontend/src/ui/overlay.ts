// The one overlay open over the page (the `/` palette or the `?` shortcut list), or none. While one is open the drive
// keys are off (Space still stops); Escape closes it.
import { snapshots } from "../core/snapshots.ts"
import { Store } from "../core/store.ts"

export type OpenOverlay = "palette" | "help" | null

export const overlay = new Store<{ open: OpenOverlay }>({ open: null })

export const openOverlay = (open: OpenOverlay) => overlay.set({ open })
export const closeOverlay = () => overlay.set({ open: null })

/** The snapshot modal takes precedence over the page overlays for keyboard input. */
export const keyboardOverlay = () => snapshots.get().galleryOpen ? "gallery" : overlay.get().open

/** Snapshot list changes notify subscribers too. Release keys only on entering the gallery. */
export function onGalleryOpen(release: () => void) {
    let open = snapshots.get().galleryOpen
    return snapshots.subscribe(() => {
        const { galleryOpen } = snapshots.get()
        if (galleryOpen && !open) {
            release()
        }
        open = galleryOpen
    })
}
