// The backend's events for this page (server/src/annotations.rs; they arrive on zenoh: dim-app's appEvents, the frontend
// topic `events`), from the page's start: settings, action buttons, snapshots, drive and arm events here; the shared
// annotations kept for the 3D view, and camera moves and capture requests handed to it once it's here (core/agent.ts).
// What the events change is read on connect (from the answers the page started with: core/earlyFetch.ts) and again on
// every reconnect (events sent meanwhile are gone). The page also
// reports itself (POST api/pages/<id>) so the agent's captures come to the one the user is looking at.
import { appEvents } from "dimos-react/dim-app/events.js"
import { applyRemoteSetting, loadSettings, Store } from "./store.ts"
import { earlyFetch } from "./earlyFetch.ts"
import type { Drive, DriveEvent } from "./drive.ts"
import type { Manipulation } from "./manipulation.ts"
import { type ActionButton, actionButtons, loadActionButtons } from "./actionButtons.ts"
import { loadSnapshots, type Snapshot, snapshots } from "./snapshots.ts"

export interface Annotation {
    id: string
    label: string
    center: [number, number, number]
    size: [number, number, number]
    yaw: number
    frame: string
    color?: string | null
    note?: string | null
}

export type CameraEvent = { action: string; target?: number[] | null; distance?: number | null }

/** What only the 3D view can do with an event (core/agent.ts, once it's here). */
export interface SceneEvents {
    camera(event: CameraEvent): void
    capture(request: string, kind: string, args: unknown): void
}

export const pageId = Math.random().toString(36).slice(2, 10)
/** the backend forgets a page it hasn't heard from in 15 s */
const REPORT_MS = 5000

const url = (path: string) => new URL(path, location.href).href

export class PageEvents {
    /** the annotations every open viewer shares */
    readonly annotations = new Store<{ list: Annotation[] }>({ list: [] })
    /** the 3D view's part, null until it's here */
    scene: SceneEvents | null = null

    constructor(readonly page: { drive: Drive; manipulation: Manipulation }) {
        this.#listen()
        this.#reportActivity()
    }

    #listen() {
        appEvents((raw) => {
            // deno-lint-ignore no-explicit-any
            const event = raw as { type: string; page?: string; annotations?: Annotation[]; request?: string; kind?: string; args?: unknown; key?: string; value?: unknown; action?: string; target?: any; distance?: any }
            if (event.type === "annotations" && event.annotations) {
                this.annotations.set({ list: event.annotations })
            } else if (event.type === "action_buttons" && Array.isArray((raw as { buttons?: unknown }).buttons)) {
                actionButtons.set({ buttons: (raw as { buttons: ActionButton[] }).buttons })
            } else if (event.type === "snapshots" && Array.isArray((raw as { snapshots?: unknown }).snapshots)) {
                snapshots.update({ list: (raw as { snapshots: Snapshot[] }).snapshots })
            } else if (event.type === "settings" && event.key) {
                applyRemoteSetting(event.key, event.value)
            } else if (event.type === "drive") {
                this.page.drive.applyEvent(event as unknown as DriveEvent)
            } else if (event.type === "manipulation") {
                this.page.manipulation.applyEvent(event as unknown as Record<string, unknown>)
            } else if (event.type === "camera" && event.action) {
                this.scene?.camera({ action: event.action, target: event.target, distance: event.distance })
            } else if (event.type === "capture" && event.request && event.page === pageId) {
                if (this.scene) {
                    this.scene.capture(event.request, event.kind ?? "", event.args)
                } else {
                    answerCapture(event.request, { error: "the 3D view is still loading" })
                }
            }
        }, { onOpen: () => this.#resync() })
    }

    #opened = false

    #resync() {
        loadActionButtons().catch(() => {})
        loadSnapshots().catch(() => {})
        earlyFetch(url("api/annotations"))
            .then((response) => response.json())
            .then((body) => this.annotations.set({ list: body.annotations ?? [] }))
            .catch(() => {})
        // the first time, the settings are the ones the page started with (src/main.tsx)
        if (this.#opened) {
            loadSettings()
        }
        this.#opened = true
    }

    /** Tells the server this page is open (every REPORT_MS) and when it's the one the user is looking at (it answers
     * the agent's captures); the page's going away is a beacon. */
    #reportActivity() {
        const report = (active: boolean) => {
            fetch(url(`api/pages/${pageId}`), {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ visible: document.visibilityState === "visible", active }),
            }).catch(() => {})
        }
        addEventListener("pointerdown", () => report(true))
        addEventListener("focus", () => report(true))
        document.addEventListener("visibilitychange", () => report(document.visibilityState === "visible"))
        setInterval(() => report(document.hasFocus()), REPORT_MS)
        addEventListener("pagehide", () => navigator.sendBeacon(url(`api/pages/${pageId}/close`)))
        report(true)
    }
}

/** Sends a capture's answer back to the server. */
export function answerCapture(request: string, body: unknown): Promise<unknown> {
    return fetch(url(`api/captures/${request}`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {})
}
