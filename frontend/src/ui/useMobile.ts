// Phone layout when the screen is narrow or the only pointer is a finger, unless the browser was asked for the desktop
// site ("Desktop site" / "Request Desktop Website"): then the desktop layout, at the width a browser gives a desktop
// page (index.html drops the viewport's device width and marks <html data-desktop-site>).
import { useEffect, useState } from "react"

const NARROW = "(max-width: 720px)"
const TOUCH = "(pointer: coarse) and (max-width: 1024px)"

/** The browser asked for the desktop site on a touch device (index.html decides, before the first layout). */
export const desktopSite = () => document.documentElement.hasAttribute("data-desktop-site")

/** Phone layout now: a narrow screen, or a finger on a tablet-sized one that didn't ask for the desktop site. */
export const mobileNow = () => matchMedia(NARROW).matches || (!desktopSite() && matchMedia(TOUCH).matches)
/** a phone on its side: the main view fills the screen under the thumb sticks (styles.css repeats this query) */
export const PHONE_LANDSCAPE = "(orientation: landscape) and (max-height: 520px)"

export function useMobile(): boolean {
    const [mobile, setMobile] = useState(mobileNow)
    useEffect(() => {
        const queries = [matchMedia(NARROW), matchMedia(TOUCH)]
        const onChange = () => setMobile(mobileNow())
        queries.forEach((media) => media.addEventListener("change", onChange))
        return () => queries.forEach((media) => media.removeEventListener("change", onChange))
    }, [])
    return mobile
}

/** The places a finger may still scroll on a phone (panels, any dr-scroll list like the Logs', the action bar, menus, dialogs like Network, the 3D view's layers menu); everywhere else is the view or a stick. */
const SCROLLABLE = ".panel-body, .rpc-list, .corner-chips, .layout-sheet-list, .dr-scroll, .action-bar-scroll, .record-options, .record-topics, .quality-menu, .dr-modal-body, .cloud-menu, select"

/**
 * While driving from a phone the page must never pan or zoom under a thumb: iOS ignores user-scalable=no, so pinch
 * (gesture*) and a moving finger are stopped here outside the panels that scroll; double-tap zoom is touch-action's.
 */
export function useLockedViewport(enabled: boolean) {
    useEffect(() => {
        if (!enabled) {
            return
        }
        const outsideScrollable = (event: Event) => !(event.target instanceof Element && event.target.closest(SCROLLABLE))
        const gesture = (event: Event) => event.preventDefault()
        const touchMove = (event: TouchEvent) => {
            if (event.touches.length > 1 || outsideScrollable(event)) {
                event.preventDefault()
            }
        }
        document.addEventListener("gesturestart", gesture, { passive: false })
        document.addEventListener("gesturechange", gesture, { passive: false })
        document.addEventListener("touchmove", touchMove, { passive: false })
        document.documentElement.classList.add("locked-viewport")
        return () => {
            document.removeEventListener("gesturestart", gesture)
            document.removeEventListener("gesturechange", gesture)
            document.removeEventListener("touchmove", touchMove)
            document.documentElement.classList.remove("locked-viewport")
        }
    }, [enabled])
}

/** A phone on its side (PHONE_LANDSCAPE), kept up to date as it turns. */
export function usePhoneLandscape(): boolean {
    const [landscape, setLandscape] = useState(() => matchMedia(PHONE_LANDSCAPE).matches)
    useEffect(() => {
        const media = matchMedia(PHONE_LANDSCAPE)
        const onChange = () => setLandscape(media.matches)
        media.addEventListener("change", onChange)
        return () => media.removeEventListener("change", onChange)
    }, [])
    return landscape
}
