// Parts of the page nobody needs in its first seconds (the map, plots, settings, the arm's panels, ...): each is its own
// chunk, so the drive controls, the camera and the 3D view arrive first. `later` makes such a part a component that shows
// nothing until its chunk is here; `loadTheRest` (App, once the page has painted) asks for every one of them, so they
// are usually here before anyone opens them.
import { type ComponentType, lazy, Suspense } from "react"

const loaders: (() => Promise<unknown>)[] = []

/** A component loaded from its own chunk: renders nothing until it's here. A failed load is tried again next render. */
// deno-lint-ignore no-explicit-any
export function later<P extends Record<string, any>>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
    let loading: Promise<{ default: ComponentType<P> }> | null = null
    const get = () =>
        loading ??= load().then(
            (component) => ({ default: component }),
            (error: unknown) => {
                loading = null
                throw error
            },
        )
    loaders.push(() => get().catch(() => {}))
    const Lazy = lazy(get)
    return (props: P) => (
        <Suspense fallback={null}>
            <Lazy {...props} />
        </Suspense>
    )
}

/** Asks for every later part's chunk (after the page's first paint). */
export function loadTheRest() {
    for (const load of loaders) {
        load()
    }
}
