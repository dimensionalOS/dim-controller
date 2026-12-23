// The robot namespace (Settings → Namespace; dimos's Blueprint.namespace("robot1"), one per robot when a blueprint runs
// several): a namespaced blueprint's topics are
// `dimos/robot1/<topic>/<type>` and its TF frames `robot1/<frame>` (nested: fleet/robot1). With one picked, the page works as if the namespace
// weren't there: the zenoh client it uses maps every dimos key into the namespace and back (namespacedClient), the
// topic list shows the namespace's topics by their plain names (plus the shared ones no namespace has), and decoded
// messages lose the frames' `robot1/` (it goes back on what the page sends). Desktop's own keys (dimos/events, the
// gateways) are left alone. It's this page's own (this browser's, or the link's ?namespace=), so two windows can each
// have a robot. A change reloads the page, so every subscription and publisher is made again under it.
// The run domain is the same idea one level out: a hosted run (`dimos host`, every fragment pinned to its run's
// zenoh_domain) puts its streams at `dimos-domains/<run id>/<topic>/<type>`; with one active the page sees them at
// `dimos/<topic>/<type>` (toWire adds it last, fromWire takes it off first). Which one: what Desktop's gateway says the
// running run's is (/active domain), else the bus's call (pickDomain); a change moves the page in place (chooseDomain:
// subscriptions and publishers are made again under it, no reload).
// Pure parts: test/namespace.test.ts.
import { Store } from "./store.ts"
import { parseKey, type Topic } from "./transport.ts"
import { earlyFetch } from "./earlyFetch.ts"
import { readLocal, writeLocal } from "./videoQuality.ts"

const STORAGE_KEY = "lv.namespace"
/** the run domain the page last ran under: only where it starts, discovery corrects it (in place) */
const DOMAIN_KEY = "lv.runDomain"
/** the running run's id when the page last chose its domain: that run's choice (none, for a plain run) is kept */
const DOMAIN_RUN_KEY = "lv.runDomainRun"

/** letters, digits and underscores, as dimos allows; nested ones joined by "/" (fleet/robot1); "" = none */
export const cleanNamespace = (name: unknown) => {
    const text = typeof name === "string" ? name.trim().replace(/^\/+|\/+$/g, "") : ""
    return /^[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*$/.test(text) ? text : ""
}

/** a namespace and the ones around it, innermost first, then "" (global): dimos resolves a name in that order */
export const levelsOf = (namespace: string) => namespace ? namespace.split("/").map((_, index, parts) => parts.slice(0, parts.length - index).join("/")).concat("") : [""]

/** the namespace this page runs under (fixed until it reloads) */
let active = ""
export const activeNamespace = () => active

/** Takes this page's namespace (the link's ?namespace=, else this browser's; call once, before connecting). */
export function startNamespace() {
    const linked = new URLSearchParams(location.search).get("namespace")
    active = cleanNamespace(linked ?? readLocal<string>(STORAGE_KEY, ""))
    namespaceChoice.set({ name: active })
}

/** what Settings shows: the namespace this page runs under */
export const namespaceChoice = new Store<{ name: string }>({ name: "" })

/** Picks a namespace ("" = none): kept for this browser, the link's ?namespace= follows, and the page reloads under it. */
export function chooseNamespace(name: string) {
    const clean = cleanNamespace(name)
    writeLocal(STORAGE_KEY, clean)
    const url = new URL(location.href)
    if (clean) {
        url.searchParams.set("namespace", clean)
    } else {
        url.searchParams.delete("namespace")
    }
    location.replace(url.href)
}

/** for tests */
export function setActiveNamespace(name: string) {
    active = cleanNamespace(name)
}

// ---- the run domain: `dimos-domains/<run id>/…` ----

/** the run domain this page runs under ("" = none: streams at dimos/…); it moves in place (chooseDomain) */
let domain = ""
export const activeDomain = () => domain

/** dimos's zenoh_domain: letters, digits, `_`, `.`, `-`; "" = none */
export const cleanDomain = (name: unknown) => typeof name === "string" && /^[A-Za-z0-9_.-]+$/.test(name) ? name : ""

/**
 * Takes the run domain the page starts under (call once, before connecting): the running run's as Desktop's gateway
 * says it (/active domain; "" = a plain run, streams at dimos/), else from a gateway that doesn't say: the one chosen
 * last under this run, else the running run's id, else the one it last ran under. A wrong start costs no reload:
 * discovery moves the page in place.
 */
export function startDomain(run: RunningRun | string | null = null) {
    const { runId, domain: said } = typeof run === "string" || run === null ? { runId: run, domain: undefined } : run
    domain = said !== undefined ? said : startingDomain(cleanDomain(readLocal<string>(DOMAIN_KEY, "")), runId, readLocal<string | null>(DOMAIN_RUN_KEY, null))
}

/** the running run as Desktop's gateway (/active) says: its id, and its run domain ("" = plain dimos/; undefined = a gateway that doesn't say) */
export type RunningRun = { runId: string | null; domain?: string }

/** /active's domain: a string the run's ("" = plain), undefined when nothing runs or the gateway doesn't say */
export const saidDomain = (active: { running?: unknown; domain?: unknown } | null | undefined) =>
    active?.running && typeof active.domain === "string" ? cleanDomain(active.domain) : undefined

/** the domain chosen last when it was chosen under this run, else the running run's domain when a run is known, else the last one */
export const startingDomain = (last: string, runningRunId: string | null, lastRunId: string | null = null) =>
    runningRunId && lastRunId === runningRunId ? last : runningRunId ?? last

/** /active as runningRun read it, kept for runs.ts's first load (it needs the whole answer) so it isn't asked again */
let startupAnswer: unknown = null

/** /active as the page started with it, once (then null: later loads ask again) */
export function startupActive(): unknown {
    const answer = startupAnswer
    startupAnswer = null
    return answer
}

/** the running run from Desktop's dimos gateway (/active): runId null when none runs or there's no Desktop to ask */
export async function runningRun(url: URL): Promise<RunningRun> {
    try {
        const response = await earlyFetch(url)
        const active = response.ok ? await response.json() : null
        startupAnswer = active
        return { runId: active?.running && typeof active.runId === "string" && active.runId ? active.runId : null, domain: saidDomain(active) }
    } catch {
        return { runId: null }
    }
}

/** for tests */
export function setActiveDomain(name: string) {
    domain = cleanDomain(name)
}

/** The page moves to another run domain ("" = none), in place: kept for this browser (with the run it was chosen under); new keys go there at once, the transport makes its subscriptions and publishers again under it. */
export function chooseDomain(name: string, runningRunId: string | null = null) {
    domain = cleanDomain(name)
    writeLocal(DOMAIN_KEY, domain)
    writeLocal(DOMAIN_RUN_KEY, runningRunId)
}

const DOMAIN_KEY_PATTERN = /^dimos-domains\/([A-Za-z0-9_.-]+)\//

/** `dimos-domains/<d>/…` → d; else "" */
export const domainOf = (key: string) => DOMAIN_KEY_PATTERN.exec(key)?.[1] ?? ""

/** `dimos-domains/<d>/…` → `dimos/…`; anything else unchanged */
export const undomained = (key: string) => key.replace(DOMAIN_KEY_PATTERN, "dimos/")

/** the plain keys the Controller's server sends on (its URDF and named-location asks: server/src/asks.rs, recorder.rs) */
const SERVER_SENT = new Set(["dimos/file_request/std_msgs.String", "dimos/render_file_request/std_msgs.String", "dimos/named_locations_request/std_msgs.String"])

/** a plain key a Controller sends itself (this page, another tab, its server): it never says where a run's streams are */
const controllerSent = (plain: string, sent: ReadonlySet<string>) => sent.has(plain) || SERVER_SENT.has(plain)

/** the run domains keys are in, sorted; a key a Controller sends itself doesn't count (Controllers asking into a domain would keep it alive, and move every Controller into it) */
export const seenDomains = (keys: string[], sent: ReadonlySet<string> = new Set()) =>
    [...new Set(keys.filter((key) => !controllerSent(fromWire(key, active, domainOf(key)), sent)).map(domainOf).filter(Boolean))].sort()

/** the plain dimos keys this page has sent on (puts, publishers, the lease's publish keys), each tab sending the same kinds */
export const sentKeys = new Set<string>()

/** whether streams are at plain dimos/ (not Desktop's keys or dimos's RPCs, and not ones a Controller sends itself) */
export const hasPlainStreams = (keys: string[], sent: ReadonlySet<string> = new Set()) =>
    keys.some((key) => key.startsWith("dimos/") && !SPECIAL.test(key) && !controllerSent(fromWire(key, active, ""), sent))

/**
 * The run domain the page belongs in, from what the bus shows: the running run's own (Desktop's /active runId) when
 * it's on the bus; none when streams are at plain dimos/ (a plain `dimos run`, a robot's own drivers, a board's
 * fragment); while neither shows yet (the run still starting), where it is; with no run known and nothing plain, the
 * current one while it's there, else the newest (run ids start with their date and time).
 */
export function pickDomain(domains: string[], runId: string | null, current: string, plainStreams = false): string {
    if (runId) {
        return domains.includes(runId) ? runId : plainStreams ? "" : current
    }
    if (plainStreams) {
        return ""
    }
    if (current && domains.includes(current)) {
        return current
    }
    return [...domains].sort().at(-1) ?? ""
}

/** After a discovery round: the domain to move to, or null to stay. What the gateway says wins; else the bus's call. */
export function domainChange(domains: string[], run: RunningRun, current: string, plainStreams = false): string | null {
    const wanted = run.domain !== undefined ? run.domain : pickDomain(domains, run.runId, current, plainStreams)
    return wanted === current ? null : wanted
}

/** dimos keys that aren't topics: Desktop's events and the like, never namespaced; dimos's RPCs (dimos/rpc/<name>) stay out of a run domain too */
const SPECIAL = /^dimos\/(events|gateway|rpc)(\/|$)/

/** where each topic the page sees is on the wire (its plain key → the wire key), set from discovery (namespacedTopics) */
let routes = new Map<string, string>()

/**
 * The page's key → the key on the wire: a topic the page sees goes where it was found (the robot's own, or a shared
 * one from an enclosing namespace or the global level); anything else (a topic only the page publishes, like cmd_vel)
 * into the namespace itself: `dimos/<topic>/<type>` → `dimos/<ns>/<topic>/<type>`.
 */
export function toWire(key: string, namespace = active, runDomain = domain): string {
    if (!key.startsWith("dimos/") || SPECIAL.test(key)) {
        return key
    }
    const named = namespace ? routes.get(key) ?? `dimos/${namespace}/${key.slice("dimos/".length)}` : key
    return runDomain ? `dimos-domains/${runDomain}/${named.slice("dimos/".length)}` : named
}

/** The key on the wire → the page's key: the run domain, then the namespace (or the enclosing one it came from) taken off. */
export function fromWire(key: string, namespace = active, runDomain = domain): string {
    if (runDomain && key.startsWith(`dimos-domains/${runDomain}/`)) {
        key = `dimos/${key.slice(`dimos-domains/${runDomain}/`.length)}`
    }
    for (const level of levelsOf(namespace)) {
        if (level && key.startsWith(`dimos/${level}/`)) {
            return `dimos/${key.slice(`dimos/${level}/`.length)}`
        }
    }
    return key
}

const NAME_PART = /^[A-Za-z0-9_]+$/

/**
 * The namespaces on the bus, nested ones too (fleet, fleet/robot1): every leading run of a topic name's parts, unless
 * that run is a topic itself (`/file_info` and its `/file_info/go2` answers).
 */
export function seenNamespaces(topics: Topic[]): string[] {
    const names = new Set(topics.map((topic) => topic.name.replace(/^\/+/, "")))
    const found = new Set<string>()
    for (const name of names) {
        const parts = name.split("/")
        for (let length = 1; length < parts.length && NAME_PART.test(parts[length - 1]); length++) {
            found.add(parts.slice(0, length).join("/"))
        }
    }
    return [...found].filter((prefix) => !names.has(prefix)).sort()
}

/** the innermost namespace a topic is in ("" = none) */
const ownerOf = (name: string, namespaces: string[]) => namespaces.filter((namespace) => name.startsWith(`${namespace}/`)).sort((a, b) => b.length - a.length)[0] ?? ""

/**
 * The topics the page sees under `namespace`, as dimos resolves names there: the namespace's own by their plain names,
 * then the enclosing namespaces' and the global ones (each only where nothing nearer has the same name). Topics of
 * any other namespace (another robot) aren't seen. Also sets where each one is on the wire (toWire).
 */
export function namespacedTopics(topics: Topic[], namespace = active): Topic[] {
    if (!namespace) {
        routes = new Map()
        return topics
    }
    // the picked one and those around it count even when too few topics are there yet to be seen as namespaces
    const namespaces = [...new Set([...seenNamespaces(topics), ...levelsOf(namespace).filter(Boolean)])]
    const seen = new Map<string, Topic>()
    const nextRoutes = new Map<string, string>()
    for (const level of levelsOf(namespace)) {
        for (const topic of topics) {
            const name = topic.name.replace(/^\/+/, "")
            if (ownerOf(name, namespaces) !== level) {
                continue
            }
            const plain = parseKey(level ? `dimos/${topic.key.slice(`dimos/${level}/`.length)}` : topic.key)
            if (plain && !seen.has(plain.key)) {
                seen.set(plain.key, plain)
                nextRoutes.set(plain.key, topic.key)
            }
        }
    }
    routes = nextRoutes
    return [...seen.values()]
}

// ---- TF frames: `robot1/base_link` in, `base_link` in the page, `robot1/base_link` out ----

/** each frame the page saw with a namespace, by its plain name (only those get theirs back on the way out: shared frames stay shared) */
const strippedFrames = new Map<string, string>()

/** `fleet/robot1/base_link` → base_link (the namespace's own, or an enclosing one's), else unchanged */
function plainFrame(frame: string, namespace: string): string {
    for (const level of levelsOf(namespace)) {
        if (level && frame.startsWith(`${level}/`)) {
            const plain = frame.slice(level.length + 1)
            strippedFrames.set(plain, frame)
            return plain
        }
    }
    return frame
}
const FRAME_KEYS = new Set(["frame_id", "child_frame_id"])

const walkable = (value: unknown): value is Record<string, unknown> | unknown[] =>
    typeof value === "object" && value !== null && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)

/** A decoded message with the namespace taken off its frames (in place: the message is the page's own). */
export function stripFrames<T>(value: T, namespace = active): T {
    if (!namespace) {
        return value
    }
    const walk = (node: unknown, depth: number) => {
        if (!walkable(node) || depth > 8) {
            return
        }
        if (Array.isArray(node)) {
            // a long array of numbers (or of plain values) has no frames
            if (node.length && walkable(node[0])) {
                node.forEach((item) => walk(item, depth + 1))
            }
            return
        }
        for (const [key, child] of Object.entries(node)) {
            if (FRAME_KEYS.has(key) && typeof child === "string") {
                node[key] = plainFrame(child, namespace)
            } else {
                walk(child, depth + 1)
            }
        }
    }
    walk(value, 0)
    return value
}

/** A frame id read straight from the bytes, without the namespace. */
export function stripFrame(frame: string, namespace = active): string {
    return namespace ? plainFrame(frame, namespace) : frame
}

/** A message about to be sent, its frames that came with the namespace given it back (a copy: the caller's is untouched). */
export function prefixFrames<T>(value: T, namespace = active): T {
    if (!namespace || !strippedFrames.size) {
        return value
    }
    const walk = (node: unknown, depth: number): unknown => {
        if (!walkable(node) || depth > 8) {
            return node
        }
        if (Array.isArray(node)) {
            if (!node.length || !walkable(node[0])) {
                return node
            }
            const items = node.map((item) => walk(item, depth + 1))
            return items.some((item, index) => item !== node[index]) ? items : node
        }
        let copy: Record<string, unknown> | null = null
        for (const [key, child] of Object.entries(node)) {
            const next = FRAME_KEYS.has(key) && typeof child === "string" && strippedFrames.has(child) ? strippedFrames.get(child)! : walk(child, depth + 1)
            if (next !== child) {
                copy ??= { ...node }
                copy[key] = next
            }
        }
        return copy ?? node
    }
    return walk(value, 0) as T
}

/** for tests */
export function forgetFrames() {
    strippedFrames.clear()
    routes = new Map()
}

// ---- the zenoh client the page uses ----

/** methods whose first argument is a key */
const KEYED = new Set(["publisher", "get", "querier", "put", "delete", "declareQueryable", "declareToken", "livelinessGet", "matchingStatus", "matchingListener"])

/**
 * The zenoh-gateway client with every dimos key mapped into the namespace and the run domain: subscriptions (their
 * messages come back with the page's key), publishers, puts, gets, the lease's keys. Topic discovery (listTopics) stays
 * raw: the transport lists everything and picks (namespacedTopics). Also notes the keys the page sends on (sentKeys).
 */
export function namespacedClient<T extends object>(client: T, namespace = active, runDomain?: string): T {
    // the run domain now (it moves in place): a subscription keeps the one it was made under (the transport makes it again on a move)
    const domainNow = () => runDomain ?? domain
    const toWireKey = (key: string) => toWire(key, namespace, domainNow())
    return new Proxy(client, {
        get(target, prop) {
            const value = Reflect.get(target, prop, target)
            if (typeof value !== "function") {
                return value
            }
            if (prop === "subscribe" || prop === "livelinessSubscribe") {
                return (key: string, options: unknown, callback: (message: { key: string }) => void) => {
                    const under = domainNow()
                    return value.call(target, toWire(key, namespace, under), options, (message: { key: string }) =>
                        callback(message && typeof message.key === "string" ? Object.assign(message, { key: fromWire(message.key, namespace, under) }) : message))
                }
            }
            if (prop === "publisher") {
                return (key: string, ...rest: unknown[]) => {
                    sentKeys.add(key)
                    return followingPublisher(() => value.call(target, toWireKey(key), ...rest), domainNow)
                }
            }
            if (KEYED.has(prop as string)) {
                return (key: unknown, ...rest: unknown[]) => {
                    if (prop === "put" && typeof key === "string") {
                        sentKeys.add(key)
                    }
                    return value.call(target, typeof key === "string" ? toWireKey(key) : key, ...rest)
                }
            }
            if (prop === "lease") {
                return (options: unknown, ...rest: unknown[]) => {
                    if (options && typeof options === "object") {
                        const lease = options as { publish?: string[]; subscribe?: string[] }
                        lease.publish?.forEach((key) => sentKeys.add(key))
                        options = { ...lease, publish: lease.publish?.map((key) => toWireKey(key)), subscribe: lease.subscribe?.map((key) => toWireKey(key)) }
                    }
                    return value.call(target, options, ...rest)
                }
            }
            return value.bind(target)
        },
    })
}

/**
 * A publisher that follows the run domain: the page keeps one for good (drive, Joy, the arm), so when the domain moves
 * it closes the one on the old key and declares the same on the new key the next time it's used.
 */
function followingPublisher<P extends object>(declare: () => P, domainNow: () => string): P {
    let current = { under: domainNow(), publisher: declare() }
    const now = () => {
        if (current.under !== domainNow()) {
            ;(current.publisher as { close?: () => void }).close?.()
            current = { under: domainNow(), publisher: declare() }
        }
        return current.publisher
    }
    return new Proxy(current.publisher, {
        get(_target, prop) {
            const publisher = now()
            const value = Reflect.get(publisher, prop, publisher)
            return typeof value === "function" ? value.bind(publisher) : value
        },
    })
}
