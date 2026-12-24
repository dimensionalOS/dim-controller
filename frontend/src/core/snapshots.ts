// Snapshots (server/src/snapshots.rs): the 3D view's snapshot button saves the picture as a PNG on the backend, a color
// camera panel's has the backend take one from the camera's topic (a depth camera's is its colormap, drawn here), so
// every open page's gallery (ui/SnapshotGallery.tsx) shows the same ones; it follows the backend's `snapshots` events
// (core/pageEvents.ts).
import { Store } from "./store.ts"
import { earlyFetch } from "./earlyFetch.ts"

export interface Snapshot {
    /** its file name on the backend */
    name: string
    /** "3d" or "camera" */
    view: string
    /** the camera topic it came from, punctuation as "-" ("" for the 3D view) */
    source: string
    /** unix ms */
    created: number
    bytes: number
}

export const snapshots = new Store<{ list: Snapshot[]; galleryOpen: boolean }>({ list: [], galleryOpen: false })

const url = (path: string) => new URL(path, location.href).href

/** the picture's URL (a PNG) */
export const snapshotUrl = (name: string) => url(`api/snapshots/${encodeURIComponent(name)}`)

async function call(method: string, path: string, body?: Blob) {
    const response = await fetch(url(path), { method, headers: body ? { "content-type": "image/png" } : undefined, body })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
        throw new Error(result.error ?? `${response.status}`)
    }
    return result
}

export async function loadSnapshots() {
    const response = await earlyFetch(url("api/snapshots"))
    if (!response.ok) {
        throw new Error(`${response.status}`)
    }
    const { snapshots: list } = await response.json()
    snapshots.update({ list: list ?? [] })
}

/** Saves a PNG; returns the saved snapshot. */
export async function saveSnapshot(png: Blob, view: "3d" | "camera", source = ""): Promise<Snapshot> {
    const { snapshot, snapshots: list } = await call("POST", `api/snapshots?${new URLSearchParams({ view, source })}`, png)
    snapshots.update({ list })
    return snapshot
}

/** Has the backend take a camera's next picture from its topic (full resolution; a video camera's next keyframe) and save it. `key` is the topic's zenoh key. */
export async function saveCameraSnapshot(key: string, source: string): Promise<Snapshot> {
    const { snapshot, snapshots: list } = await call("POST", `api/snapshots/camera?${new URLSearchParams({ topic: key, source })}`)
    snapshots.update({ list })
    return snapshot
}

export async function deleteSnapshot(name: string) {
    const { snapshots: list } = await call("DELETE", `api/snapshots/${encodeURIComponent(name)}`)
    snapshots.update({ list })
}

/** The pictures drawn over each other, in order, each stretched to `width` × `height` (a camera's picture, then its
 * overlay), over `background` if given (the 3D view's canvas is transparent: its backdrop is the page's). */
export function composeSnapshot(layers: CanvasImageSource[], width: number, height: number, background?: string): HTMLCanvasElement {
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")!
    if (background) {
        context.fillStyle = background
        context.fillRect(0, 0, width, height)
    }
    for (const layer of layers) {
        context.drawImage(layer, 0, 0, width, height)
    }
    return canvas
}

/** The 3D view as it looks now, over the scene's backdrop color, as a PNG. */
export async function snapshot3d(capture: () => string): Promise<Blob> {
    const picture = new Image()
    picture.src = capture()
    await picture.decode()
    const style = getComputedStyle(document.body)
    const background = style.getPropertyValue("--dimos-desktop--view--bg").trim() || style.getPropertyValue("--dimos-desktop--primary--bg--page").trim()
    return canvasToPng(composeSnapshot([picture], picture.naturalWidth, picture.naturalHeight, background))
}

export const canvasToPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
    new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("the picture couldn't be encoded"))), "image/png"))

/** In the saved PNG's pixels. A point has no width or height. */
export type SnapshotMark = { x: number; y: number; width: number; height: number }
type PictureSize = Pick<HTMLImageElement, "naturalWidth" | "naturalHeight">

/** Keep the press in picture coordinates, even if the image moves or resizes before release. */
export function snapshotMark(
    picture: PictureSize,
    box: Pick<DOMRect, "left" | "top" | "width" | "height">,
    pointer: { clientX: number; clientY: number },
    start?: SnapshotMark,
): SnapshotMark {
    const scaleX = picture.naturalWidth / box.width
    const scaleY = picture.naturalHeight / box.height
    const x = Math.max(0, Math.min(picture.naturalWidth, (pointer.clientX - box.left) * scaleX))
    const y = Math.max(0, Math.min(picture.naturalHeight, (pointer.clientY - box.top) * scaleY))
    if (!start) {
        return { x, y, width: 0, height: 0 }
    }
    const width = Math.abs(start.x - x)
    const height = Math.abs(start.y - y)
    // A tap can wander a few screen pixels. A box needs room on both axes.
    if (width < 4 * scaleX || height < 4 * scaleY) {
        return start
    }
    return { x: Math.min(start.x, x), y: Math.min(start.y, y), width, height }
}

/** One outline for both the gallery's SVG and the exported PNG. Leave the object itself visible. */
export function snapshotOutline(picture: PictureSize, { x, y, width, height }: SnapshotMark) {
    const unit = Math.max(1, Math.max(picture.naturalWidth, picture.naturalHeight) / 320)
    const r = 6 * unit
    // A hollow ring with four ticks pointing at its center.
    const path = width
        ? `M${x} ${y}h${width}v${height}h${-width}Z`
        : `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z` +
          `M${x - 9 * unit} ${y}h${5 * unit}M${x + 9 * unit} ${y}h${-5 * unit}` +
          `M${x} ${y - 9 * unit}v${5 * unit}M${x} ${y + 9 * unit}v${-5 * unit}`
    const strokes = [
        { color: "#101419", width: 2.5 * unit }, // theme-ok: dark keyline on light parts of the saved image
        { color: "#ffdf00", width: 1.25 * unit }, // theme-ok: bright ink on dark parts of the saved image
    ]
    return { path, strokes }
}

export function markedSnapshot(picture: HTMLImageElement, outline: ReturnType<typeof snapshotOutline>): Promise<Blob> {
    const canvas = composeSnapshot([picture], picture.naturalWidth, picture.naturalHeight)
    const context = canvas.getContext("2d")!
    const path = new Path2D(outline.path)
    for (const stroke of outline.strokes) {
        context.strokeStyle = stroke.color
        context.lineWidth = stroke.width
        context.stroke(path)
    }
    return canvasToPng(canvas)
}

/** A file name for downloading a snapshot: the view or camera and when it was taken. */
export function downloadName(snapshot: Snapshot): string {
    const when = new Date(snapshot.created).toISOString().replace(/\.\d+Z$/, "").replaceAll(":", "-")
    return `${snapshot.view === "3d" ? "3d-view" : snapshot.source || "camera"}_${when}.png`
}
