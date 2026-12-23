// Keeps the TF tree fed: every tf2_msgs.TFMessage topic named tf or tf_static (namespaced too: /robot/tf) on the bridge,
// always (the tf layer only draws it); one named like tf_static is treated as static (exempt from staleness). Other
// TFMessage topics are side channels, not the tree: a planner's own tip frames (manipulation_tf) would give links a
// second parent. The feed starts with the page; the tree is three.js's and comes with the 3D view (src/scene.ts), so
// until then a TfReceiver keeps the newest of each edge and hands them over when the tree attaches.
import { decode } from "./lcm/lcm.ts"
import type { Connection, Message } from "./transport.ts"
import type { TfTree } from "dimos-react/three"
import type { Viewer } from "dimos-react/three"
import type { TfHistory } from "./tfHistory.ts"

/** one transform as it arrived */
export interface TfEdge {
    parent: string
    child: string
    position: [number, number, number]
    quaternion: [number, number, number, number]
    isStatic: boolean
    /** its own capture stamp (ms), null when it carries none */
    stampMs: number | null
    /** when it arrived (ms, the gateway's clock) */
    arrival: number
    /** the edge's newest so far: the tree takes it (a late one from the reliable backlog only goes into the history) */
    current: boolean
}

/** Where the feed's edges go: kept (the newest of each, so as many as the tree has edges) until `attach` hands them to the tree and sends every later one straight there. */
export class TfReceiver {
    #held = new Map<string, TfEdge>()
    #target: ((edge: TfEdge) => void) | null = null

    receive(edge: TfEdge) {
        if (this.#target) {
            this.#target(edge)
        } else if (edge.current) {
            this.#held.set(`${edge.parent}\n${edge.child}`, edge)
        }
    }

    attach(target: (edge: TfEdge) => void) {
        for (const edge of this.#held.values()) {
            target(edge)
        }
        this.#held.clear()
        this.#target = target
    }
}

/** The tree's own receiver: the tree, its history and the view's data clock. */
export function intoTree(tf: TfTree, viewer: Viewer, history: TfHistory): (edge: TfEdge) => void {
    return (edge) => {
        if (edge.current) {
            tf.set(edge.parent, edge.child, edge.position, edge.quaternion, edge.isStatic)
        }
        // recorded at the time the transform says it is for, not the time it landed: both sides of a lookup are then on
        // the robot's own clock and a cloud is placed by its own stamp; an edge without one falls back to arrival
        history.record(edge.parent, edge.child, edge.position, edge.quaternion, edge.stampMs ?? edge.arrival, edge.isStatic)
        viewer.noteData(edge.arrival)
    }
}

/**
 * Whether tf arrives with usable capture stamps, read out of `__dim.tfStampReport()`.
 *
 * Measured on this sim: 197530 transforms, 197530 of them stamped, none missing, and a median gap
 * to arrival of 115580.9 ms against the clouds' offset of 115612.9 ms -- the same pair of clocks,
 * to within 32 ms. That is what makes feeding the clock from tf sound.
 */
export const tfStampHealth = {
    transforms: 0,
    withStamp: 0,
    /** arrival - stamp, ms: the same gap a cloud shows if they share a clock. */
    gapMs: [] as number[],
    /**
     * The smallest gap ever seen, which is NOT just the median's quicker tail.
     *
     * Measured here: the median gap is ~115581 ms and the quickest is ~8 ms. Those are two
     * populations, not one spread -- tf carries edges stamped on the sim's clock and edges stamped
     * on wall time, from different publishers. It matters because an offset is read off the
     * QUICKEST sample, so feeding this traffic to the clock reads the wall-stamped edges and puts
     * every cloud two minutes in the past. The median hid that completely.
     */
    quickestGapMs: Number.POSITIVE_INFINITY,
    /**
     * Which edges are on which clock, since there are two and that is the bug.
     *
     * A sim-stamped edge lags arrival by the sim's accumulated slowdown -- a minute and more here.
     * A wall-stamped one lags only by its transit, milliseconds. Nothing between the two, so the
     * split is unambiguous, and naming the edges on each side names the publishers to fix.
     */
    simStamped: new Map<string, number>(),
    wallStamped: new Map<string, number>(),
    /**
     * Which topics each edge arrives on. More than one means two publishers are both claiming it,
     * and the tree then holds whichever landed last -- so a stamp, a pose, or both can flip
     * between them from message to message.
     */
    topicsPerEdge: new Map<string, Set<string>>(),
    edgesWithout: new Set<string>(),
}

/** A TransformStamped's own capture time in ms, or null where it carries none. */
function stampMsOf(header: { stamp?: { sec?: number; nsec?: number } } | undefined): number | null {
    const stamp = header?.stamp
    if (!stamp || typeof stamp.sec !== "number" || !stamp.sec) {
        return null // ROS publishers that never fill it leave sec at 0
    }
    return stamp.sec * 1000 + (stamp.nsec ?? 0) / 1e6
}

/** One warning if any edge arrives unstamped: mixing clocks in one tree is silent and ruinous. */
let warnedUnstamped = false

export function feedTf(connection: Connection, receiver: TfReceiver) {
    const subscribed = new Set<string>()
    /** each child frame's newest stamp so far (ms) */
    const newestStamp = new Map<string, number>()
    const sync = () => {
        for (const topic of connection.status.get().topics) {
            if (topic.type !== "tf2_msgs.TFMessage" || !isTreeTopic(topic.name) || subscribed.has(topic.key)) {
                continue
            }
            subscribed.add(topic.key)
            const isStatic = /static/i.test(topic.name)
            // reliable: one tf topic often carries different edges from different publishers, so none may be dropped;
            // latest too: on a busy link the reliable queue ran seconds behind (M20: p50 1 s, p90 6 s), and the tree must be current
            const onMessage = (message: Message) => {
                let decoded
                try {
                    decoded = decode("tf2_msgs.TFMessage", message.bytes)
                } catch {
                    return
                }
                for (const stamped of decoded.transforms ?? []) {
                    const { translation, rotation } = stamped.transform ?? {}
                    if (!translation || !rotation) {
                        continue
                    }
                    const parent = stamped.header?.frame_id ?? "", child = stamped.child_frame_id ?? ""
                    const position: [number, number, number] = [translation.x, translation.y, translation.z]
                    const quaternion: [number, number, number, number] = [rotation.x, rotation.y, rotation.z, rotation.w]
                    const stampMs = stampMsOf(stamped.header)
                    // the two subscriptions overlap: an edge only moves forward in time, so the reliable backlog can't pull it back
                    const newest = newestStamp.get(child)
                    const current = isStatic || stampMs === null || newest === undefined || stampMs >= newest
                    if (current && stampMs !== null) {
                        newestStamp.set(child, stampMs)
                    }
                    tfStampHealth.transforms++
                    receiver.receive({ parent, child, position, quaternion, isStatic, stampMs, arrival: message.timestamp, current })
                    if (stampMs === null) {
                        tfStampHealth.edgesWithout.add(`${parent}->${child}`)
                        if (!warnedUnstamped) {
                            warnedUnstamped = true
                            console.warn(
                                "[dim-controller] a tf edge carries no capture stamp, so it is placed by arrival " +
                                    "while the rest of the tree is on the robot's clock; see __dim.tfStampReport()",
                                `${parent}->${child}`,
                            )
                        }
                    } else {
                        tfStampHealth.withStamp++
                        const gap = message.timestamp - stampMs
                        tfStampHealth.gapMs.push(gap)
                        if (tfStampHealth.gapMs.length > 200) {
                            tfStampHealth.gapMs.shift()
                        }
                        if (gap < tfStampHealth.quickestGapMs) {
                            tfStampHealth.quickestGapMs = gap
                        }
                        const edge = `${parent}->${child}`
                        const side = gap < 1000 ? tfStampHealth.wallStamped : tfStampHealth.simStamped
                        side.set(edge, gap)
                        const seenOn = tfStampHealth.topicsPerEdge.get(edge) ?? new Set<string>()
                        seenOn.add(topic.name)
                        tfStampHealth.topicsPerEdge.set(edge, seenOn)
                    }
                }
            }
            connection.subscribe(topic.key, { delivery: "reliable" }, onMessage)
            if (!isStatic) {
                connection.subscribe(topic.key, { delivery: "latest", maxHz: 50 }, onMessage)
            }
        }
    }
    connection.status.subscribe(sync)
    sync()
}

/** A tf tree topic: its last path part is tf or tf_static. */
export function isTreeTopic(name: string): boolean {
    return /^tf(_static)?$/.test(name.split("/").filter(Boolean).pop() ?? "")
}
