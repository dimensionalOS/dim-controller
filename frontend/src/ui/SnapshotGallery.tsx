// Snapshots (core/snapshots.ts): the snapshot and gallery buttons the 3D view and each camera panel carry in their tools,
// and the gallery itself: a click shows a saved picture full size, where a mark can be copied with it or downloaded.
import { type KeyboardEvent, type PointerEvent, useState } from "react"
import { Button, EmptyState, Modal, toast } from "dimos-react"
import { useStore } from "../core/store.ts"
import { deleteSnapshot, downloadName, markedSnapshot, type Snapshot, type SnapshotMark, snapshotMark, snapshotOutline, snapshots, snapshotUrl } from "../core/snapshots.ts"
import { formatBytes } from "../core/cloudQuality.ts"
import { Icon } from "./icons.tsx"

const openGallery = () => snapshots.update({ galleryOpen: true })

/** A snapshot button (`take` makes the picture and saves it) and the gallery's, with how many there are. */
export function SnapshotTools({ what, take }: { what: string; take: () => Promise<unknown> }) {
    const { list } = useStore(snapshots)
    const [busy, setBusy] = useState(false)
    const shoot = async () => {
        setBusy(true)
        try {
            await take()
            toast.ok(`Snapshot of the ${what} saved`, { action: { label: "Gallery", onClick: openGallery } })
        } catch (error) {
            toast.error(`Couldn't take a snapshot of the ${what}: ${(error as Error).message}`)
        } finally {
            setBusy(false)
        }
    }
    return (
        <>
            <Button className="dr-btn--icon icon-button snapshot-take" disabled={busy} title={`Snapshot: save the ${what} as it looks now to the gallery`} aria-label={`Snapshot of the ${what}`} onClick={shoot}>
                <Icon name="camera" size={15} />
            </Button>
            <Button className="dr-btn--icon icon-button snapshot-gallery" title={`Snapshot gallery (${list.length})`} aria-label="Snapshot gallery" onClick={openGallery}>
                <Icon name="grid" size={15} />
                {list.length > 0 && <span className="scene-count">{list.length}</span>}
            </Button>
        </>
    )
}

const describe = (snapshot: Snapshot) => `${snapshot.view === "3d" ? "3D view" : snapshot.source || "camera"} · ${new Date(snapshot.created).toLocaleString()}`

/** The gallery (one for the page): open from any gallery button. */
export function SnapshotGallery() {
    const { list, galleryOpen } = useStore(snapshots)
    const [shown, setShown] = useState<string | null>(null)
    const current = list.find((snapshot) => snapshot.name === shown) ?? null
    const close = () => {
        setShown(null)
        snapshots.update({ galleryOpen: false })
    }
    const remove = (snapshot: Snapshot) => {
        deleteSnapshot(snapshot.name).catch((error) => toast.error(`Couldn't delete the snapshot: ${error.message}`))
        if (shown === snapshot.name) {
            setShown(null)
        }
    }
    return (
        <Modal
            open={galleryOpen}
            onClose={close}
            title={current ? describe(current) : `Snapshots (${list.length})`}
            size="xl"
            className="snapshot-viewer"
            data-testid="snapshot-gallery"
            footer={current && (
                <>
                    <Button icon="chevron-left" aria-label="All snapshots" title="All snapshots" onClick={() => setShown(null)}><span>All snapshots</span></Button>
                    <SnapshotActions snapshot={current} onDelete={() => remove(current)} />
                </>
            )}
        >
            {current
                ? <SnapshotDetail key={current.name} snapshot={current} />
                : !list.length
                ? <EmptyState icon="camera" title="No snapshots yet" message="The camera button in the 3D view's or a camera panel's tools saves what it shows here." />
                : (
                    <div className="snapshot-grid">
                        {list.map((snapshot) => (
                            <figure key={snapshot.name} className="snapshot-tile">
                                <button type="button" className="snapshot-thumb" title={`${describe(snapshot)} (${formatBytes(snapshot.bytes)}): click for full size`} onClick={() => setShown(snapshot.name)}>
                                    <img src={snapshotUrl(snapshot.name)} alt={describe(snapshot)} loading="lazy" />
                                </button>
                                <figcaption>
                                    <span className="snapshot-caption">{describe(snapshot)}</span>
                                    <SnapshotActions snapshot={snapshot} onDelete={() => remove(snapshot)} compact />
                                </figcaption>
                            </figure>
                        ))}
                    </div>
                )}
        </Modal>
    )
}

function canCopyPng() {
    try {
        return globalThis.isSecureContext && typeof navigator.clipboard?.write === "function" &&
            typeof ClipboardItem === "function" && ClipboardItem.supports?.("image/png") !== false
    } catch {
        return false
    }
}

// Start the write in the click itself (before encoding finishes) to keep the browser's user activation.
async function copyPng(png: Promise<Blob>) {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
}

type Drag = { id: number; start: SnapshotMark; preview: SnapshotMark }

/** Keep a drag separate from the last finished mark: cancellation puts that one back. */
function SnapshotDetail({ snapshot }: { snapshot: Snapshot }) {
    const [picture, setPicture] = useState<HTMLImageElement | null>(null)
    const [failed, setFailed] = useState(false)
    const [mark, setMark] = useState<SnapshotMark | null>(null)
    const [drag, setDrag] = useState<Drag | null>(null)
    const [canCopy, setCanCopy] = useState(canCopyPng)
    const [status, setStatus] = useState<"ready" | "copy" | "download" | "copied" | "blocked" | "error">("ready")
    if (failed) {
        return <p className="problem" role="alert">Couldn't load this snapshot.</p>
    }
    const busy = status === "copy" || status === "download"
    const shown = drag?.preview ?? mark
    const outline = picture && shown && snapshotOutline(picture, shown)
    const change = (next: SnapshotMark | null) => {
        setMark(next)
        setStatus("ready")
    }
    const track = (event: PointerEvent) => {
        if (!picture || !drag || drag.id !== event.pointerId) {
            return
        }
        const preview = snapshotMark(picture, picture.getBoundingClientRect(), event, drag.start)
        if (event.type === "pointerup") {
            change(preview)
            setDrag(null)
        } else {
            setDrag({ ...drag, preview })
        }
    }
    const cancel = (event: PointerEvent) => {
        if (drag?.id === event.pointerId) {
            setDrag(null)
        }
    }
    const nudge = (event: KeyboardEvent) => {
        const dx = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
        const dy = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
        if (!picture || drag || !(dx || dy) || event.metaKey || event.ctrlKey || event.altKey) {
            return
        }
        event.preventDefault()
        const { naturalWidth: w, naturalHeight: h } = picture
        const from = mark ?? { x: w / 2, y: h / 2, width: 0, height: 0 }
        const x = Math.max(0, Math.min(w - from.width, from.x + dx * w / 100))
        const y = Math.max(0, Math.min(h - from.height, from.y + dy * h / 100))
        change({ ...from, x, y })
    }
    const exportPng = async (action: "copy" | "download") => {
        if (!picture || !outline || busy || drag) {
            return
        }
        setStatus(action)
        try {
            const png = markedSnapshot(picture, outline)
            if (action === "copy") {
                await Promise.all([png, copyPng(png)])
                setStatus("copied")
            } else {
                const blob = await png
                if (!picture.isConnected) {
                    return
                }
                const link = document.createElement("a")
                link.href = URL.createObjectURL(blob)
                link.download = downloadName(snapshot).replace(/\.png$/, "-marked.png")
                link.click()
                setTimeout(() => URL.revokeObjectURL(link.href), 0)
                setStatus("ready")
            }
        } catch {
            if (action === "copy") {
                setCanCopy(false)
                setStatus("blocked")
            } else {
                setStatus("error")
            }
        }
    }
    const disabled = !mark || !!drag || busy
    return (
        <>
            <div className="snapshot-stage">
                <div className="snapshot-frame" style={{ width: picture ? `${100 * picture.naturalWidth / picture.naturalHeight}cqh` : undefined }}>
                    <img className="snapshot-full" src={snapshotUrl(snapshot.name)} alt={describe(snapshot)} draggable={false} onLoad={(event) => setPicture(event.currentTarget)} onError={() => setFailed(true)} />
                    {picture && (
                        // An input keeps arrow keys here, out of the controller's drive bindings (keymap.ts).
                        <input
                            type="button"
                            value=""
                            aria-label="Mark snapshot. Enter marks the center. Arrow keys move the mark."
                            disabled={busy}
                            onClick={(event) => {
                                if (event.detail === 0 && !drag) {
                                    change({ x: picture.naturalWidth / 2, y: picture.naturalHeight / 2, width: 0, height: 0 })
                                }
                            }}
                            onKeyDown={nudge}
                            onPointerDown={(event) => {
                                if (event.button !== 0 || !event.isPrimary || drag || busy) {
                                    return
                                }
                                event.currentTarget.setPointerCapture(event.pointerId)
                                const start = snapshotMark(picture, picture.getBoundingClientRect(), event)
                                setDrag({ id: event.pointerId, start, preview: start })
                            }}
                            onPointerMove={track}
                            onPointerUp={track}
                            onPointerCancel={cancel}
                            onLostPointerCapture={cancel}
                            onBlur={() => setDrag(null)}
                        />
                    )}
                    {picture && outline && (
                        <svg viewBox={`0 0 ${picture.naturalWidth} ${picture.naturalHeight}`} fill="none" aria-hidden="true">
                            {outline.strokes.map(({ color, width }) => <path key={color} d={outline.path} stroke={color} strokeWidth={width} />)}
                        </svg>
                    )}
                </div>
            </div>
            <div className="snapshot-mark-tools">
                {canCopy && <Button variant="primary" icon="copy" disabled={disabled} loading={status === "copy"} onClick={() => exportPng("copy")}>Copy marked PNG</Button>}
                <Button icon="download" variant={canCopy ? "default" : "primary"} aria-label="Download marked PNG" title="Download marked PNG" disabled={disabled} loading={status === "download"} onClick={() => exportPng("download")}>
                    <span className={canCopy ? "snapshot-secondary" : undefined}>Download marked PNG</span>
                </Button>
                <Button variant="ghost" disabled={disabled} onClick={() => change(null)}>Clear mark</Button>
                <span role="status" className="hint">
                    {status === "copied" ? "Copied. Paste into chat or a report."
                        : status === "blocked" ? "Couldn't copy. Download the marked PNG instead."
                        : status === "error" ? "Couldn't download the marked PNG."
                        : !picture ? "Loading snapshot…"
                        : !mark ? "Click or tap for a point. Drag for a box."
                        : "Tap or drag again to replace the mark."}
                </span>
            </div>
        </>
    )
}

function SnapshotActions({ snapshot, onDelete, compact = false }: { snapshot: Snapshot; onDelete: () => void; compact?: boolean }) {
    return (
        <span className="snapshot-actions">
            <a className={`dr-btn ${compact ? "dr-btn--icon icon-button" : ""}`} href={snapshotUrl(snapshot.name)} download={downloadName(snapshot)} title="Download the original PNG" aria-label={compact ? "Download" : "Download original"}>
                <Icon name="download" size={14} />
                {!compact && " Download original"}
            </a>
            <Button className={compact ? "dr-btn--icon icon-button" : ""} title="Delete this snapshot for good" aria-label="Delete" onClick={onDelete}>
                <Icon name="trash" size={14} />
                {!compact && <span>Delete</span>}
            </Button>
        </span>
    )
}
