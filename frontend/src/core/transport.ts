// The page's one connection to Desktop's zenoh-gateway (dim-app's getZenoh(): the backend's events ride it too), and
// topic discovery. dimos names a channel
// `dimos/<topic>/<msg type>`, so the key itself says what a topic carries.
import { connect, type Message, type VideoLatency, Priority, type Publisher, type SubscribeOptions, type Subscription, type SubscriptionUpdate, type ZenohGateway } from "../vendor/zenoh-gateway/zenoh_gateway.ts"
import { getZenoh } from "dimos-react/dim-app/zenoh.js"
import { Store } from "./store.ts"
import { readLocal, writeLocal } from "./videoQuality.ts"
import { NetHistory, wireCounts, type WireCounts } from "./netHistory.ts"
import { LeaseKeeper, type LeaseClient } from "./lease.ts"
import { activeDomain, chooseDomain, domainChange, domainOf, hasPlainStreams, namespacedClient, namespacedTopics, seenDomains, seenNamespaces, sentKeys, toWire, undomained } from "./namespace.ts"
import { applyOverride, bandwidthOverrides, defaultBandwidthPriority, isVideoOptions, localLinkBandwidth, optionDiff, type StreamOverride, withChanges } from "./bandwidth.ts"
import { icePath, linkTiming, markStream, onPhone, streamTimings } from "./connectTiming.ts"

export { Priority }
export type { Message, Publisher, SubscribeOptions, SubscriptionUpdate }

/**
 * Calling it unsubscribes; `update` changes the running subscription's options in place (same channel and video track);
 * `ready` resolves once the gateway accepts the open subscription (after a reconnect: the new one), `watchVideoLatency` times the frames a <video> of it shows (kept across resubscribes; returns a function that stops),
 * `videoLatency` reads them (null before any, or from a gateway before 0.5.21).
 */
export type LiveHandle = (() => void) & {
    update(changes: SubscriptionUpdate): Promise<void>
    ready(): Promise<void>
    watchVideoLatency(element: HTMLVideoElement): () => void
    videoLatency(windowMs?: number): VideoLatency | null
    /** why nothing comes: the gateway refused it, or can't encode what arrives (its lastEncodingError); else null */
    problem(): string | null
}

export interface Topic {
    /** the full zenoh key, e.g. dimos/lidar/sensor_msgs.PointCloud2 */
    key: string
    /** the dimos topic name, e.g. /lidar */
    name: string
    /** the message type, e.g. sensor_msgs.PointCloud2 */
    type: string
}

/** `dimos/<name>/<type>` → Topic; anything else (wildcards, other prefixes) → null. */
export function parseKey(key: string): Topic | null {
    const parts = key.split("/")
    if (parts.length < 3 || parts[0] !== "dimos" || key.includes("*")) {
        return null
    }
    const type = parts[parts.length - 1]
    if (!/^\w+\.\w+$/.test(type)) {
        return null
    }
    return { key, name: "/" + parts.slice(1, -1).join("/"), type }
}

/** The key dimos's zenoh transport uses for a topic of a type. */
export const dimosKey = (topic: string, type: string) => `dimos/${topic.replace(/^\/+/, "")}/${type}`

export interface ConnectionState {
    state: "connecting" | "connected" | "degraded" | "lost"
    /** the topics this page sees (a robot namespace's by their plain names: core/namespace.ts) */
    topics: Topic[]
    /** the robot namespaces on the bus (Settings → Namespace picks one) */
    namespaces: string[]
    /** the run domain this page runs under ("" = none: core/namespace.ts) */
    domain: string
    droppedPerSecond: number
    rttMs: number | null
    /** bytes per second reaching this page over the wire (the WebRTC transport's received bytes), else the gateway's own count; null before the first sample */
    throughputBytesPerSec: number | null
    error: string | null
}

/** Ten beats a second; the gateway fires a publisher's deadman after `heartbeatMisses` silent beats. */
export const HEARTBEAT_HZ = 10
/** a tab back from hidden this long or less keeps its connection (and its cameras' tracks) instead of opening a fresh one (zenoh-gateway's default 2 s rebuilt it on any tab switch: a 2 s gap in every camera) */
export const FRESH_AFTER_MS = 30_000
const DISCOVERY_MS = 2000
/** A topic stays listed this long after discovery last saw it: a slow publisher (a 0.5 Hz map) can miss a round's probe. */
export const TOPIC_FORGET_MS = 20000

/** the last topics this device saw, per run domain: the page starts on them (cameras subscribe as it connects) instead of waiting for discovery's first round */
const TOPICS_KEY = "lv.topics.v1"

function cachedTopics(domain: string | null): Topic[] {
    const saved = readLocal<Record<string, Topic[]>>(TOPICS_KEY, {})[domain ?? ""]
    return Array.isArray(saved) ? saved.filter((topic) => typeof topic?.key === "string" && typeof topic.name === "string" && typeof topic.type === "string") : []
}

function cacheTopics(domain: string | null, topics: Topic[]) {
    writeLocal(TOPICS_KEY, { ...readLocal<Record<string, Topic[]>>(TOPICS_KEY, {}), [domain ?? ""]: topics.map(({ key, name, type }) => ({ key, name, type })) })
}

/** Folds one discovery round into `lastSeen` (key → topic and when it was last found) and returns the topics still listed. */
export function rememberTopics(lastSeen: Map<string, { topic: Topic; at: number }>, found: Topic[], now: number, forgetMs = TOPIC_FORGET_MS): Topic[] {
    for (const topic of found) {
        lastSeen.set(topic.key, { topic, at: now })
    }
    for (const [key, seen] of lastSeen) {
        if (now - seen.at > forgetMs) {
            lastSeen.delete(key)
        }
    }
    return [...lastSeen.values()].map((seen) => seen.topic).sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type))
}

/** Bytes per second the gateway got through to this page: its delivered data plus the video it sent (null without stats). */
export function throughputOf(stats: Record<string, Record<string, unknown> | null> | null): number | null {
    const bandwidth = stats?.bandwidth
    const delivered = bandwidth?.deliveredBytesPerSec
    if (typeof delivered !== "number") {
        return null
    }
    const video = bandwidth?.videoSentBytesPerSec
    return delivered + (typeof video === "number" ? video : 0)
}

/** The page's WebRTC counters so far (core/netHistory.ts): the wire's bytes (data, video and overhead) and each part's; null without a connection. */
export async function peerCounts(peer: RTCPeerConnection | null | undefined): Promise<WireCounts | null> {
    if (!peer || peer.connectionState === "closed") {
        return null
    }
    return wireCounts(await peer.getStats())
}

/** Bytes the page's WebRTC transport has received so far (wire bytes: data, video and overhead); null without a connection. */
export async function transportBytesReceived(peer: RTCPeerConnection | null | undefined): Promise<number | null> {
    return (await peerCounts(peer))?.wire ?? null
}

/** What the page subscribes to on one key (the Network modal's Bandwidth Consumers): every subscription the app holds on it, paused or not. */
export interface Consumer {
    /** the page's key for it (the one its bandwidth override and the panels use); the map is by its key on the wire */
    key: string
    subscriptions: number
    /** the app's own options (the first subscription's), before this viewer's override */
    base: SubscribeOptions
    /** a video track (delivery stays "latest"; maxBitrate applies) */
    video: boolean
}

/** every how many 1 s stats ticks a subscription refused for another client's lease is asked again */
const LEASE_RETRY_TICKS = 3

export class Connection {
    client: ZenohGateway | null = null
    readonly status = new Store<ConnectionState>({ state: "connecting", topics: cachedTopics(activeDomain()), namespaces: [], domain: activeDomain(), droppedPerSecond: 0, rttMs: null, throughputBytesPerSec: null, error: null })
    #subscriptions = new Set<LiveSubscription>()
    #lastDropped = 0
    /** the gateway stats poll the drop rates were last taken from, and when (polls come every 1-10 s on a thin link) */
    #lastPoll: { stats: object; at: number } | null = null
    #shared: ReturnType<typeof getZenoh>
    /** the last RTT sample seen and when (performance.now()): a link that stops answering stops changing it */
    #lastRtt: { value: number | null; at: number } = { value: null, at: 0 }
    #reconnecting: Promise<void> | null = null
    /** the last few minutes of throughput, latency and each stream's rate (the Network panel), sampled from start */
    readonly network = new NetHistory()
    /** the page's lease on the keys it sends commands on (core/lease.ts); watching needs none */
    readonly lease = new LeaseKeeper()
    /** key on the wire → the page's subscriptions on it (core/bandwidth.ts's overrides apply under each) */
    readonly consumers = new Store<Record<string, Consumer>>({})
    /** what runs (core/runs.ts's RunWatch state): its domain (or else its runId and the bus) says which run domain is the page's; unset = never leave the one it started in */
    #run: (() => { known: boolean; runId: string | null; domain?: string }) | null = null
    /** topic key → messages the gateway dropped for the link in the last second (queue full, too old, part-sent), and since subscribing */
    readonly drops = new Store<Record<string, { perSecond: number; total: number }>>({})

    /**
     * Makes the page's shared connection (the first getZenoh() call: its options win), with the heartbeat drive needs;
     * its deadline (misses / hz, e.g. 0.4 s) is also the lease's, which the gateway caps at 60 s.
     */
    constructor(deadmanMs = 400) {
        const heartbeatMisses = Math.max(2, Math.round((deadmanMs / 1000) * HEARTBEAT_HZ))
        this.#shared = getZenoh({ connect: connect as never, connectOptions: { heartbeatHz: HEARTBEAT_HZ, heartbeatMisses, freshAfterMs: FRESH_AFTER_MS } })
        bandwidthOverrides.subscribe(() => this.#overridesChanged())
    }

    /** This viewer changed a stream's override (Network → Bandwidth Consumers): each subscription on its key takes it. */
    #overridesChanged() {
        const overrides = bandwidthOverrides.get()
        for (const subscription of this.#subscriptions) {
            subscription.setOverride(overrides[subscription.key])
        }
        this.#refreshConsumers()
    }

    #refreshConsumers() {
        const consumers: Record<string, Consumer> = {}
        for (const subscription of this.#subscriptions) {
            const wire = toWire(subscription.key)
            const consumer = consumers[wire]
            if (consumer) {
                consumer.subscriptions++
                consumer.video ||= subscription.video
            } else {
                consumers[wire] = { key: subscription.key, subscriptions: 1, base: subscription.base, video: subscription.video }
            }
        }
        if (JSON.stringify(consumers) !== JSON.stringify(this.consumers.get())) {
            this.consumers.set(consumers)
        }
    }

    /** The client a subscription may open on now: once connected. */
    #openable(): ZenohGateway | null {
        return this.client
    }

    /** Follows the run (its domain, else its id and the bus, picks the run domain: core/namespace.ts's domainChange); call before start. */
    followRun(run: () => { known: boolean; runId: string | null; domain?: string }) {
        this.#run = run
    }

    /** A command is about to go out on `key` (drive, Joy, controls, arm, clicked point): the drive lease covers it. */
    command(key: string) {
        this.lease.command(this.client as unknown as LeaseClient | null, key)
    }

    async start() {
        // every dimos key the page uses goes into the robot namespace, when one is picked
        const client = namespacedClient((await this.#shared.ready).client as unknown as ZenohGateway)
        this.client = client
        linkTiming.update({ connected: performance.now() })
        this.status.update({ state: "connected", error: null })
        // the streams' path (Network → Connect), read again on each connect: a reconnect may take another
        const readPath = () => client._peer?.getStats().then((report) => linkTiming.update({ path: icePath(report.values() as Iterable<Record<string, unknown>>) }), () => {})
        readPath()
        client.onState((state) => {
            this.status.update({ state })
            if (state === "connected") {
                readPath()
            }
        })
        // the phone app's remote tunnel is a loopback origin too, but its link is the phone's network
        const local = onPhone(navigator.userAgent, navigator.maxTouchPoints) ? null : localLinkBandwidth(location.hostname, navigator.hardwareConcurrency || 1)
        if (local !== null) {
            // a gateway older than 0.5.30 answers "unknown op": forget it, or every reconnect would re-send it and fail
            client.setLinkBandwidth(local).catch(() => client.setLinkBandwidth(undefined).catch(() => {}))
        }
        for (const subscription of this.#subscriptions) {
            subscription.open(client)
        }
        this.#refreshConsumers()
        let lastWire: { bytes: number; at: number } | null = null
        let tick = 0
        setInterval(async () => {
            if (++tick % LEASE_RETRY_TICKS === 0) {
                this.#retryLeaseRefused(client)
            }
            // the gateway counts payload before it is compressed and framed, so the wire is the true rate
            const counts = await peerCounts((client as unknown as { _peer?: RTCPeerConnection | null })._peer).catch(() => null)
            const bytes = counts?.wire ?? null
            const now = performance.now()
            const wire = bytes !== null && lastWire !== null && bytes >= lastWire.bytes ? ((bytes - lastWire.bytes) * 1000) / (now - lastWire.at) : null
            lastWire = bytes === null ? null : { bytes, at: now }
            // drops count up only when a stats poll lands, so each rate is over the time between polls, held until the next
            const polled = this.#lastPoll?.stats !== client.stats
            const pollSecs = this.#lastPoll ? Math.max(1, (now - this.#lastPoll.at) / 1000) : 1
            const droppedPerSecond = polled ? this.#pollDrops(client, pollSecs) : this.status.get().droppedPerSecond
            if (polled) {
                this.#lastPoll = { stats: client.stats, at: now }
            }
            this.status.update({ droppedPerSecond, rttMs: client.rttMs ?? null, throughputBytesPerSec: wire ?? throughputOf(client.gatewayStats) })
            this.network.sample(now, counts, this.latencyMs(now))
        }, 1000)
        this.#lastRtt = { value: client.rttMs ?? null, at: performance.now() }
        const lastSeen = new Map<string, { topic: Topic; at: number }>()
        // each run domain's keys, by when last seen (TOPIC_FORGET_MS, as topics)
        const domainsSeen = new Map<string, number>()
        for (;;) {
            try {
                const [plain, domained] = await Promise.all([client.listTopics("dimos/**", { probeMs: 800 }), client.listTopics("dimos-domains/**", { probeMs: 800 }).catch(() => [])])
                const now = Date.now()
                for (const name of seenDomains(domained.map((topic) => topic.key), sentKeys)) {
                    domainsSeen.set(name, now)
                }
                for (const [name, at] of domainsSeen) {
                    if (now - at > TOPIC_FORGET_MS) {
                        domainsSeen.delete(name)
                    }
                }
                const run = this.#run?.()
                if (run?.known) {
                    const next = domainChange([...domainsSeen.keys()], run, activeDomain(), hasPlainStreams(plain.map((topic) => topic.key), sentKeys))
                    if (next !== null) {
                        this.#moveDomain(next, run.runId)
                        lastSeen.clear()
                    }
                }
                const domain = activeDomain()
                // the page's run domain's streams by their dimos/ keys; with one, the plain dimos/ ones are Desktop's and other runs'
                const ours = domain ? domained.filter((topic) => domainOf(topic.key) === domain).map((topic) => ({ ...topic, key: undomained(topic.key) })) : plain
                const seen = rememberTopics(lastSeen, ours.map((topic) => parseKey(topic.key)).filter((topic): topic is Topic => topic !== null), now)
                const topics = namespacedTopics(seen)
                const namespaces = seenNamespaces(seen)
                const before = this.status.get()
                if (topics.length !== before.topics.length || topics.some((topic, index) => topic.key !== before.topics[index].key) || namespaces.join() !== before.namespaces.join()) {
                    this.status.update({ topics, namespaces })
                    cacheTopics(domain, topics)
                }
            } catch {
                // the gateway is reconnecting; the next round tries again
            }
            await new Promise((resolve) => setTimeout(resolve, DISCOVERY_MS))
        }
    }

    /**
     * Moves the page to another run domain in place (no reload): every subscription is made again under it, the
     * publishers follow on their next use (core/namespace.ts's followingPublisher), the drive lease is taken again on
     * the new keys with the next command, and the topic list starts from what was seen there last.
     */
    #moveDomain(name: string, runId: string | null) {
        chooseDomain(name, runId)
        for (const subscription of this.#subscriptions) {
            subscription.reopen()
        }
        this.lease.sessionReplaced()
        this.status.update({ domain: activeDomain(), topics: cachedTopics(activeDomain()) })
        this.#refreshConsumers()
    }

    /**
     * The control link's latency now (ms): the heartbeat's round trip, or, once replies stop coming, how long since the
     * last one (a stalled link keeps its last RTT forever). Null before the first sample.
     */
    latencyMs(now = performance.now()): number | null {
        const client = this.client
        if (!client || this.#reconnecting) {
            return null
        }
        const rtt = client.rttMs ?? null
        if (rtt !== this.#lastRtt.value) {
            this.#lastRtt = { value: rtt, at: now }
        }
        if (rtt === null) {
            return null
        }
        const heartbeat = client.options?.heartbeatHz ?? 0
        // without a heartbeat RTT is sampled only now and then, so its age says nothing
        const silence = heartbeat > 0 ? now - this.#lastRtt.at - 1000 / heartbeat : 0
        return Math.max(rtt, silence)
    }

    /**
     * Measure latency again from now.
     *
     * Without a heartbeat change the reported latency is the silence since the RTT last moved, so a
     * starved link carries its whole stall forward. An operator who has acknowledged a hold should be
     * judged on what the link does next, not on the stall already banked -- otherwise the hold comes
     * straight back, with a larger number every time.
     */
    resetLatency(): void {
        this.#lastRtt = { value: this.client?.rttMs ?? null, at: performance.now() }
    }

    /**
     * Drops the gateway session and opens a new one the way the first connect does (the client's _open: a new peer,
     * every subscription and publisher re-attached, declarations remade). If that fails the client keeps retrying.
     */
    reconnect(): Promise<void> {
        const client = this.client
        if (!client) {
            return Promise.resolve()
        }
        this.#reconnecting ??= (async () => {
            this.status.update({ state: "connecting", rttMs: null, throughputBytesPerSec: null })
            // the old peer's close events come after _open bumps the client's generation, so they're ignored
            client._peer?.close()
            try {
                await client._open()
                this.lease.sessionReplaced()
            } finally {
                this.#lastRtt = { value: client.rttMs ?? null, at: performance.now() }
                this.status.update({ state: client.state, rttMs: client.rttMs ?? null })
                this.#reconnecting = null
            }
        })()
        return this.#reconnecting
    }

    /**
     * Subscribes now or once connected (not while this viewer paused the key in Network); the returned function
     * unsubscribes, its `update` changes the options in place. This viewer's override for the key (core/bandwidth.ts)
     * applies on top of `options`, now and whenever it changes.
     */
    subscribe(key: string, options: SubscribeOptions, onMessage: (message: Message) => void): LiveHandle {
        const tier = options.bandwidthPriority === undefined ? defaultBandwidthPriority(parseKey(key)?.type ?? "", parseKey(key)?.name ?? (key.startsWith("dimos/") ? "/" + key.split("/")[1] : "")) : undefined
        if (tier !== undefined) {
            options = { ...options, bandwidthPriority: tier }
        }
        const subscription: LiveSubscription = new LiveSubscription(key, options, onMessage, (reason) => this.#rejected(subscription, reason), () => this.#openable(), bandwidthOverrides.get()[key])
        this.#subscriptions.add(subscription)
        const client = this.#openable()
        if (client) {
            subscription.open(client)
        }
        this.#refreshConsumers()
        const unsubscribe = () => {
            this.#subscriptions.delete(subscription)
            subscription.close()
            this.#refreshConsumers()
        }
        // the app's own option changes show in Bandwidth Consumers as its defaults
        const update = (changes: SubscriptionUpdate) => subscription.update(changes).finally(() => this.#refreshConsumers())
        return Object.assign(unsubscribe, { update, ready: () => subscription.ready(), watchVideoLatency: (element: HTMLVideoElement) => subscription.watchVideoLatency(element), videoLatency: (windowMs?: number) => subscription.videoLatency(windowMs), problem: () => subscription.problem })
    }

    /** The page's drops per second since the last stats poll (`secs` ago), and each stream's link drops (#sampleDrops). */
    #pollDrops(client: ZenohGateway, secs: number): number {
        const dropped = Object.values(client.stats).reduce((sum, stats) => sum + (stats.dropped || 0), 0)
        const perSecond = Math.round(Math.max(0, dropped - this.#lastDropped) / secs)
        this.#lastDropped = dropped
        this.#sampleDrops(client, secs)
        return perSecond
    }

    /** Each stream's link drops from the gateway's own counts: not its maxHz thinning, which is asked for. */
    #sampleDrops(client: ZenohGateway, secs: number) {
        const previous = this.drops.get()
        const next: Record<string, { perSecond: number; total: number }> = {}
        for (const [key, stats] of Object.entries(client.stats as Record<string, { gateway?: { stats?: Record<string, unknown> } | null }>)) {
            const counts = stats.gateway?.stats
            if (!counts) {
                continue
            }
            const total = ["droppedQueue", "droppedAge", "abandonedPartial"].reduce((sum, name) => sum + Number(counts[name] ?? 0), 0)
            next[key] = { total, perSecond: Math.round(Math.max(0, total - (previous[key]?.total ?? total)) / secs) }
        }
        if (JSON.stringify(next) !== JSON.stringify(previous)) {
            this.drops.set(next)
        }
    }

    /** A subscription the gateway refused (an ended one is found by #retryLeaseRefused). */
    #rejected(subscription: LiveSubscription, reason: string) {
        console.warn(`[zenoh] ${subscription.key} refused: ${reason}`)
    }

    /**
     * Subscriptions refused or ended for another client's lease (an older Controller, < v0.1.52, leased its cameras
     * and clouds) are asked again, so this page gets them once that one's lease is gone.
     */
    #retryLeaseRefused(client: ZenohGateway) {
        for (const subscription of this.#subscriptions) {
            if (/is leased by another client/.test(subscription.rejection ?? "")) {
                subscription.close()
                subscription.open(client)
            }
        }
    }

    /** "Take control back": takes the drive lease over from the viewer driving now. Resolves whether it's ours. */
    takeBack(): Promise<boolean> {
        return this.client ? this.lease.takeBack(this.client as unknown as LeaseClient) : Promise.resolve(false)
    }

    /** The gateway's own stats for the page's subscription on `key` (its video stages, bytes sent), else null. */
    gatewayStats(key: string): Record<string, unknown> | null {
        const stats = (this.client?.stats as Record<string, { gateway?: { stats?: Record<string, unknown> } | null }> | undefined)?.[key]
        return stats?.gateway?.stats ?? null
    }

    /** Gateway clock now (ms), the clock message timestamps are in. */
    bridgeNow(): number {
        const client = this.client
        return client ? client.now() + (client.clockOffsetMs ?? 0) : performance.timeOrigin + performance.now()
    }
}

/**
 * One subscription the app holds: its own options (`base`) with this viewer's override on top (core/bandwidth.ts).
 * Paused, it has no gateway subscription; unpaused it opens again. An override or app change goes in place where the
 * gateway can (Subscription.update), else as a new subscription (closed, then opened: delivery can't change in place).
 */
export class LiveSubscription {
    #handle: Subscription | null = null
    /** ready() calls waiting for the subscription to open */
    #opened: (() => void)[] = []
    /** the options the open gateway subscription runs with */
    #running: SubscribeOptions = {}
    #override: StreamOverride | undefined
    /** <video> elements timing this stream's frames, each with what stops it on the open gateway subscription */
    #watched = new Map<HTMLVideoElement, (() => void) | null>()
    /**
     * `openable()`: the client to open on now, or null (not connected: Connection opens it
     * then); `override`: this viewer's for the key.
     */
    constructor(
        readonly key: string,
        public base: SubscribeOptions,
        readonly onMessage: (message: Message) => void,
        readonly onRejected: (reason: string) => void,
        readonly openable: () => ZenohGateway | null,
        override?: StreamOverride,
    ) {
        this.#override = override
    }
    get paused(): boolean {
        return !!this.#override?.paused
    }
    get video(): boolean {
        return isVideoOptions(this.base, this.#handle?.channelName)
    }
    /** what it runs with (or will when opened): the app's options, the override on top */
    get options(): SubscribeOptions {
        return applyOverride(this.base, this.#override, this.video)
    }
    get isOpen(): boolean {
        return this.#handle !== null
    }
    /** Resolves once the gateway accepts the open subscription (waiting for it to open first). */
    async ready(): Promise<void> {
        while (!this.#handle) {
            await new Promise<void>((resolve) => this.#opened.push(resolve))
        }
        await this.#handle.ready()
    }
    open(client: ZenohGateway) {
        if (this.paused || this.#handle) {
            return
        }
        this.#running = this.options
        const key = this.key
        markStream(streamTimings, key, "sent", performance.now())
        let heard = false
        const handle = client.subscribe(key, this.#running, (message) => {
            if (!heard) {
                heard = true
                markStream(streamTimings, key, "first", performance.now())
            }
            this.onMessage(message)
        })
        handle.ready().then(() => markStream(streamTimings, key, "accepted", performance.now()), () => {})
        this.#handle = handle
        this.#opened.splice(0).forEach((resolve) => resolve())
        for (const element of this.#watched.keys()) {
            this.#watch(element)
        }
        // refused when it opens (not authorized, or another client leased the key)
        handle.ready().catch(() => handle === this.#handle && handle.rejectionReason !== null && this.onRejected(handle.rejectionReason))
    }
    /** why the gateway refused or ended it, else null */
    get rejection(): string | null {
        return this.#handle?.state === "rejected" ? this.#handle.rejectionReason : null
    }
    /** the rejection, else the gateway's last error encoding what arrives (a frame it can't decode is skipped) */
    get problem(): string | null {
        const stats = this.#handle?.gatewayStats?.stats
        return this.rejection ?? (Number(stats?.encodingErrors ?? 0) > 0 && stats?.lastEncodingError ? String(stats.lastEncodingError) : null)
    }
    /** The app's change (zenoh-gateway >= 0.5.1: in place); a refused update throws, so the caller can resubscribe. */
    async update(changes: SubscriptionUpdate) {
        this.base = withChanges(this.base, changes)
        await this.#apply()
    }
    /** This viewer's override changed: pause, resume, or run with the new options (a refused update resubscribes). */
    setOverride(override: StreamOverride | undefined) {
        if (JSON.stringify(override) === JSON.stringify(this.#override)) {
            return
        }
        this.#override = override
        this.#apply().catch((error) => {
            console.warn(`[bandwidth] ${this.key}: the gateway refused the change (${error?.message ?? error}); resubscribing`)
            this.reopen()
        })
    }
    async #apply() {
        if (this.paused) {
            this.close()
            return
        }
        const handle = this.#handle
        if (!handle) {
            const client = this.openable()
            if (client) {
                this.open(client)
            }
            return
        }
        const next = this.options
        const { update, resubscribe } = optionDiff(this.#running, next)
        if (resubscribe) {
            return this.reopen()
        }
        if (!Object.keys(update).length) {
            return
        }
        this.#running = next
        await handle.update(update)
    }
    /** Closes it and opens it again (on a run domain move: the same key, now under the new domain). */
    reopen() {
        const client = this.openable()
        this.close()
        if (client) {
            this.open(client)
        }
    }
    close() {
        for (const [element, stop] of this.#watched) {
            stop?.()
            this.#watched.set(element, null)
        }
        this.#handle?.close()
        this.#handle = null
    }
    /** Times the frames `element` shows of this stream, now and on every subscription it reopens with. */
    watchVideoLatency(element: HTMLVideoElement): () => void {
        if (!this.#watched.has(element)) {
            this.#watched.set(element, null)
            this.#watch(element)
        }
        return () => {
            this.#watched.get(element)?.()
            this.#watched.delete(element)
        }
    }
    #watch(element: HTMLVideoElement) {
        this.#watched.get(element)?.()
        // requestVideoFrameCallback: Chrome, Firefox 132+, Safari; without it there's nothing to time
        if (!this.#handle || typeof element.requestVideoFrameCallback !== "function") {
            this.#watched.set(element, null)
            return
        }
        this.#watched.set(element, this.#handle.watchVideoLatency(element))
    }
    /** The frames watched lately (zenoh-gateway >= 0.5.21), else null. */
    videoLatency(windowMs?: number): VideoLatency | null {
        return this.#handle?.videoLatency(windowMs) ?? null
    }
}
