// What's running, for the first-run messages and the drive topic: Desktop's GET /gateways/dimos/active (+ the running
// blueprint's modules and streams), refreshed live on Desktop's zenoh `runs` and the dimos server's `launch` events, and again
// after the zenoh-gateway connection comes back (docs/events.md: snapshot + live). GET /gateways/dimos/info says if dimOS is there.
// Until the first answer it's what this browser saw last (core/earlyFetch.ts's lastKnown), so the first render already
// has the drive or arm controls and the run domain it had.
import { getZenoh } from "dimos-react/dim-app/zenoh.js"
import { Store } from "./store.ts"
import type { Module } from "./cmdvel.ts"
import { saidDomain } from "./namespace.ts"
import { earlyFetch, lastKnown, remember } from "./earlyFetch.ts"

export interface RunState {
    /** false until the first answer (or when there's no Desktop dimos API here: dev server, remote robot) */
    known: boolean
    /** Desktop's /dimos API answered */
    desktop: boolean
    /** null = unknown */
    dimosInstalled: boolean | null
    /** blueprints running now */
    running: string[]
    /** a blueprint the Launcher is starting, or null */
    starting: string | null
    /** the running run's id (Desktop's /active runId; a hosted run's streams are in its run domain, core/namespace.ts); null = none or unknown */
    runId: string | null
    /** its run domain as Desktop's gateway says (/active domain; "" = plain dimos/), undefined when nothing runs or the gateway doesn't say */
    domain?: string
    /** each running blueprint's modules and their streams (Desktop's /gateways/dimos/catalog/blueprints/<name>); null = unknown */
    blueprints: Record<string, Module[] | null>
}

type Active = { running?: boolean; runId?: string | null; domain?: string | null; blueprint?: string | null; launch?: { blueprint?: string; phase?: string } | null }
type Blueprint = { modules?: Module[] }

const desktopUrl = (path: string) => new URL(`../../${path}`, location.href)

export class RunWatch {
    readonly state = new Store<RunState>(lastKnown<RunState>("runs") ?? { known: false, desktop: false, dimosInstalled: null, running: [], starting: null, runId: null, blueprints: {} })
    /** how many answers have come in (0: the state is still this browser's last-known one) */
    answers = 0
    #pending: Promise<void> | null = null
    #again = false
    #blueprints = new Map<string, Module[]>()

    start() {
        const zenoh = getZenoh()
        zenoh.subscribeDesktop("runs", () => this.refresh())
        zenoh.subscribeDimos("launch", () => this.refresh())
        zenoh.onReconnect(() => this.refresh())
        this.refresh()
        // a slow safety net only: the events above are what make it live
        setInterval(() => this.refresh(), 30_000)
    }

    /** Re-GETs (coalesced: a call while one is in flight runs once more after it). */
    refresh(): Promise<void> {
        if (this.#pending) {
            this.#again = true
            return this.#pending
        }
        this.#pending = this.#load().finally(() => {
            this.#pending = null
            if (this.#again) {
                this.#again = false
                this.refresh()
            }
        })
        return this.#pending
    }

    async #modulesOf(name: string): Promise<Module[]> {
        const cached = this.#blueprints.get(name)
        if (cached) {
            return cached
        }
        const response = await earlyFetch(desktopUrl(`gateways/dimos/catalog/blueprints/${encodeURIComponent(name)}?fields=modules`))
        if (!response.ok) {
            throw new Error(String(response.status))
        }
        const blueprint: Blueprint = await response.json()
        const modules = blueprint.modules ?? []
        this.#blueprints.set(name, modules)
        return modules
    }

    async #load() {
        // info and active at once, not one after another (a round trip each on a slow link); the first of each is the one
        // the page started with (core/earlyFetch.ts)
        const [info, activeAnswer] = await Promise.allSettled([
            earlyFetch(desktopUrl("gateways/dimos/info")).then((response) => response.json()),
            earlyFetch(desktopUrl("gateways/dimos/active")).then((response) => {
                if (!response.ok) {
                    throw new Error(String(response.status))
                }
                return response.json()
            }),
        ])
        // no Desktop here: keep what we knew
        const dimosInstalled = info.status === "fulfilled" ? !!(info.value.found && info.value.installed) : this.state.get().dimosInstalled
        try {
            if (activeAnswer.status === "rejected") {
                throw activeAnswer.reason
            }
            const active: Active = activeAnswer.value
            const phase = active.launch?.phase
            const running = new Set<string>()
            if (active.running && active.blueprint) {
                running.add(active.blueprint)
            }
            if (phase === "running" && active.launch?.blueprint) {
                running.add(active.launch.blueprint)
            }
            const starting = phase === "starting" ? active.launch?.blueprint ?? null : null
            // a blueprint whose metadata isn't available is null: auto falls back to the standard topics
            const blueprints: Record<string, Module[] | null> = Object.fromEntries(
                await Promise.all([...running].map(async (name) => [name, await this.#modulesOf(name).catch(() => null)] as const)),
            )
            const runId = active.running && typeof active.runId === "string" && active.runId ? active.runId : null
            this.answers++
            this.state.set({ known: true, desktop: true, dimosInstalled, running: [...running], starting, runId, domain: saidDomain(active), blueprints })
            remember("runs", this.state.get())
        } catch {
            // no Desktop dimos API here (dev server, remote robot): the profile's list and the bridge are enough
            this.answers++
            this.state.update({ known: true, desktop: false, dimosInstalled, runId: null, domain: undefined })
        }
    }
}

/** A running blueprint has dimos's ManipulationModule (the arm planner viser sits on): the controller's Plan and move
 * shows whatever the controller format, since a robot that drives can have arms too (an R1 Pro's nav). */
export function plannerRunning(state: RunState): boolean {
    return Object.values(state.blueprints).some((modules) => (modules ?? []).some((module) => module.name?.toLowerCase() === "manipulationmodule"))
}
