// How long the page took to get its streams going, in ms from page start (performance.timeOrigin), and which way the
// page and its streams reach Desktop: the Network panel's Connect section. Each mark is the first of its kind on the
// page (a reconnect or resubscribe doesn't move it), so it answers "where did the start-up time go".
import { Store } from "./store.ts"

/** One stream's start-up (ms from page start): its subscribe sent to the gateway, accepted, and its first message. */
export interface StreamTiming {
    sent: number
    accepted?: number
    first?: number
}

/** page key → its stream's start-up */
export const streamTimings = new Store<Record<string, StreamTiming>>({})

/** Records `mark` for `key` at `at`, unless it already has one (or, for accepted / first, was never sent). */
export function markStream(timings: Store<Record<string, StreamTiming>>, key: string, mark: keyof StreamTiming, at: number) {
    const known = timings.get()[key]
    if (mark === "sent" ? known : !known || known[mark] !== undefined) {
        return
    }
    timings.set({ ...timings.get(), [key]: { ...known, [mark]: at } })
}

export type Way = "same machine" | "LAN" | "Tailscale" | "remote access" | "internet" | "relay"

/** The way an address is reached by its range: loopback, Tailscale's 100.64/10, a private range; else null (public, or a name). */
export function wayOfAddress(address: string): Way | null {
    const host = address.replace(/^\[|\]$/g, "").toLowerCase()
    if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host)) {
        return "same machine"
    }
    const v4 = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/)?.slice(1).map(Number)
    if ((v4 && v4[0] === 100 && v4[1] >= 64 && v4[1] < 128) || host.startsWith("fd7a:115c:a1e0:") || host.endsWith(".ts.net")) {
        return "Tailscale"
    }
    if ((v4 && (v4[0] === 10 || (v4[0] === 192 && v4[1] === 168) || (v4[0] === 172 && v4[1] >= 16 && v4[1] < 32) || (v4[0] === 169 && v4[1] === 254))) || /^f[c-e][0-9a-f]{2}:/.test(host) || host.endsWith(".local")) {
        return "LAN"
    }
    return null
}

/** Whether the page runs on a phone or tablet (Desktop never does, so a loopback page there is the phone app's remote tunnel). */
export function onPhone(userAgent: string, touchPoints: number): boolean {
    return /Android|iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)
}

/**
 * The way this page reached Desktop, from its host: remote access is the browser's remote site (`<robot>.<meet
 * point>`, the default meet point on sslip.io) or the phone app's tunnel (a loopback origin on a phone). null: a host
 * it can't tell (a custom meet point, a public name): the panel shows the host.
 */
export function pageWay(hostname: string, phone: boolean): Way | null {
    const way = wayOfAddress(hostname)
    if (way === "same machine" && phone) {
        return "remote access"
    }
    return way ?? (hostname.endsWith(".sslip.io") ? "remote access" : null)
}

/** The streams' WebRTC path: the ICE candidate pair in use, its way (relay, or by the far end's address) and that address. */
export interface IcePath {
    way: Way
    address: string | null
    /** the far end's candidate type: host, srflx (its public address, through NAT), prflx, relay */
    type: string | null
}

type StatsEntry = Record<string, unknown> & { id?: string; type?: string }

/** The selected ICE pair from a getStats() report (Chrome/Safari: the transport's selectedCandidatePairId; Firefox: `selected`). */
export function icePath(report: Iterable<StatsEntry>): IcePath | null {
    const entries = [...report]
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    const selectedId = entries.find((entry) => entry.type === "transport" && entry.selectedCandidatePairId)?.selectedCandidatePairId
    const pair = (selectedId ? byId.get(selectedId as string) : undefined) ?? entries.find((entry) => entry.type === "candidate-pair" && (entry.selected || (entry.nominated && entry.state === "succeeded")))
    if (!pair) {
        return null
    }
    const local = byId.get(pair.localCandidateId as string)
    const remote = byId.get(pair.remoteCandidateId as string)
    const address = (remote?.address ?? remote?.ip ?? null) as string | null
    const type = (remote?.candidateType ?? null) as string | null
    const relayed = type === "relay" || local?.candidateType === "relay"
    return { way: relayed ? "relay" : (address && wayOfAddress(address)) || "internet", address, type }
}

/** The page's own start-up (ms from page start), from navigation and resource timing; a step not seen yet is absent. */
export interface PageSteps {
    /** first byte of the page */
    firstByte?: number
    domReady?: number
    /** Desktop answered where the zenoh-gateway is (dim-app's discovery) */
    discovered?: number
    /** the gateway's ICE servers in */
    ice?: number
    /** the WebRTC offer sent (after gathering ICE candidates) and its answer in */
    offerSent?: number
    answered?: number
}

type Timing = { name: string; startTime: number; responseEnd: number }

/** The steps, each from its first request (later ones are reconnects). */
export function pageSteps(navigation: { responseStart: number; domContentLoadedEventEnd: number } | undefined, resources: Timing[]): PageSteps {
    const first = (pattern: RegExp) => resources.filter((entry) => pattern.test(new URL(entry.name, "http://x").pathname)).sort((a, b) => a.startTime - b.startTime)[0]
    const discovery = first(/\/gateways\/desktop\/management\/gateways\/zenoh$/)
    const ice = first(/\/zenoh-gateway\/ice$/)
    const offer = first(/\/offer$/)
    const positive = (value: number | undefined) => value && value > 0 ? value : undefined
    return {
        firstByte: positive(navigation?.responseStart),
        domReady: positive(navigation?.domContentLoadedEventEnd),
        discovered: positive(discovery?.responseEnd),
        ice: positive(ice?.responseEnd),
        offerSent: positive(offer?.startTime),
        answered: positive(offer?.responseEnd),
    }
}

/** The connection's own marks: when it was first up (ms from page start) and the streams' path (read on each connect). */
export const linkTiming = new Store<{ connected: number | null; path: IcePath | null }>({ connected: null, path: null })
