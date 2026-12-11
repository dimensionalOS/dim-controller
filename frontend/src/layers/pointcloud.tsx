// sensor_msgs.PointCloud2: lidar scans and maps. The gateway's dimos_lcm_pointcloud2 encoding sends quantized xyz (+ u8
// intensity); the points go straight into preallocated GPU buffers (a ring when accumulating) and are colored in
// the shader, so a new scan costs one buffer upload and nothing is allocated per frame.
import * as THREE from "three"
import { registerLayer, type LayerContext } from "../core/layers/registry.ts"
import { placeMatrix } from "../core/layers/helpers.ts"
import { headerFrameId } from "../core/lcm/lcm.ts"
import { applyLook, GRADIENTS, makePointMaterial, RAMPS } from "dimos-react/three"
import { Store } from "../core/store.ts"
import { type Topic, TOPIC_FORGET_MS } from "../core/transport.ts"
import { stripFrame } from "../core/namespace.ts"
import type { MessageHeader } from "../vendor/zenoh-gateway/zenoh_gateway.ts"
import { PointLookEditor } from "../ui/PointLookEditor.tsx"
import { AccumulateControls } from "../ui/AccumulateControls.tsx"
import { materialLook, type PointLook, rendering, splatFallback } from "../core/render/rendering.ts"
import { Field, Select, Slider, Toggle } from "dimos-react"
import { useStore } from "../core/store.ts"
import { addCameraColor, CameraDepthPass, type CameraUniforms, setCameraModel } from "dimos-react/three"
import { CameraFeed } from "../core/render/cameraFeed.ts"
import { ClearVoxels } from "../core/render/clearVoxels.ts"
import { isImage, pickDefault } from "../core/cameraChoice.ts"
import { isDepthTopic } from "../core/video.ts"
import { hasDiffTopic, isDiffTopic, sampleDiffMap, subscribeDiffMap } from "../core/mapDiff.ts"
import { CLOUD_PRESETS, cloudQualities, cloudQualityOf, CloudStream, type CloudQuality, formatBytes, formatCount, setCloudQuality, setCloudRate } from "../core/cloudQuality.ts"

export interface CloudSettings {
    look: PointLook
    /** "latest": only the newest scan; "accumulate": scans stay kept. Either way a scan is placed by TF as of when it was seen. */
    mode: "latest" | "accumulate"
    /** accumulate: forget points older than this (0 = never) */
    windowSeconds: number
    /** accumulating: only the newest this many scans are drawn (0: no limit but the window) */
    frames?: number
    /** the topic's point budget: accumulating, its frames' rings split it; a topic holding more than this in its
     * frames' newest scans drops the frame quiet longest */
    maxPoints: number
    /** color the points with a live camera picture where the camera sees them */
    camera?: CameraColorSettings
}

export interface CameraColorSettings {
    on: boolean
    /** image topic key; "" = the profile's preferred color camera */
    topic: string
    /** meters a point may sit behind the nearest one the camera sees and still take its color */
    tolerance: number
}

const CAMERA_DEFAULTS: CameraColorSettings = { on: false, topic: "", tolerance: 0.08 }

/** the color cameras on the bus, for the settings' camera menu (the layers keep it current) */
const colorCameras = new Store<{ topics: Topic[] }>({ topics: [] })

/** a topic name's last part (/planner/surface_map → surface_map) */
const lastName = (topic: Topic) => topic.name.split("/").pop() ?? ""

const isMap = (topic: Topic) => /map|global|voxel|terrain|costmap/i.test(topic.name)

const DEFAULTS: CloudSettings = {
    look: { style: "default", size: 0.04, colorMode: "height", gradient: "memworld", axis: 2, rangeMin: null, rangeMax: null, solid: "#7fd4ff", opacity: 1 }, // theme-ok: a layer setting's default the user can change
    mode: "latest",
    windowSeconds: 10,
    frames: 10,
    maxPoints: 2_000_000,
    camera: CAMERA_DEFAULTS,
}

const SPLAT_BUDGET = 3_000_000

/** cloud topic → its default gradient: each new cloud takes the first one no other has yet (memworld first), so two clouds
 * read apart without anyone picking colors; only a cloud with no saved look uses it */
const defaultGradients = new Map<string, string>()
/** A ramp whose low end is near black draws a cloud's lowest band (usually the floor) as a black hole, so clouds aren't given one unasked. */
const startsBright = (name: string) => Math.max(...[1, 3, 5].map((at) => parseInt(RAMPS[name][0][1].slice(at, at + 2), 16))) >= 0x80
function defaultGradient(topic: Topic): string {
    if (!defaultGradients.has(topic.key)) {
        const used = [...defaultGradients.values()]
        const ordered = [DEFAULTS.look.gradient, ...GRADIENTS.filter((name) => name !== DEFAULTS.look.gradient && startsBright(name))]
        defaultGradients.set(topic.key, ordered.find((name) => !used.includes(name)) ?? ordered[defaultGradients.size % ordered.length])
    }
    return defaultGradients.get(topic.key)!
}

/** How often the cloud's frame_id is re-read from one raw message, when a cloud comes with neither a message header (zenoh-gateway 0.5.32+) nor a frameId in the encoding's output (zenoh-dimos-codecs 0.3.5+). */
/**
 * A cloud's capture time in ms, or null with a word about it.
 *
 * `takenAt` treats a missing stamp as "place it by arrival", which is the right fallback and an
 * invisible one: a header that stops carrying a stamp turns the correction off and nothing says
 * so. Hours were spent today on a smear that this would have named in a line.
 */
function captureMsOf(header: MessageHeader | undefined): number | null {
    const stamp = header?.stamp
    if (typeof stamp === "number" && Number.isFinite(stamp)) {
        return stamp * 1000
    }
    if (!warnedNoStamp) {
        warnedNoStamp = true
        console.warn("[dim-controller] a point cloud carries no capture stamp; placing it by arrival", header)
    }
    return null
}

let warnedNoStamp = false

/** What the most recent cloud carried, read out through debugHook when placement looks wrong. */
export let lastCloudShape: {
    headerKeys: string[] | null
    decodedKeys: string[] | null
    messageKeys: string[]
    /** what it was placed at, and what it arrived at: the two clocks, side by side */
    takenAtMs: number | null
    arrivedAtMs: number | null
    frame: string | null
} | null = null


const FRAME_RECHECK_MS = 30_000

/** Where the last scan was put: its own time, the pose used, and some of its points. */
export let lastPlacedSample: { stamp: number; matrix: number[]; points: number[] } | null = null

/** Every nth point, so a probe can carry a scan out of the page without carrying all of it. */
function sampleOf(positions: Float32Array, wanted: number): number[] {
    const count = Math.floor(positions.length / 3)
    const step = Math.max(1, Math.floor(count / wanted))
    const out: number[] = []
    for (let index = 0; index < count; index += step) {
        out.push(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2])
    }
    return out
}

/** What a topic's frames share, so its lidars read as one cloud and its memory stays the topic's. */
interface TopicShare {
    /** points one frame may keep when accumulating: the topic's maxPoints split between its frames */
    budget(): number
    /** the auto color range, eased over every frame's scans; null until the first */
    range: [number, number] | null
}

/** One frame's cloud on a topic: its points placed by that frame's own transform. A topic can carry several frames (a
 * lidar and a camera's depth on the R1's /lidar), and each gets one of these, so one doesn't replace the other. */
class FrameCloud {
    readonly root = new THREE.Group()
    #points: THREE.Points
    /** the "clear" color's see-through boxes, a child of the points so they're placed and hidden with them */
    #boxes: ClearVoxels
    #geometry = new THREE.BufferGeometry()
    #material: THREE.ShaderMaterial
    #capacity = 0
    #write = 0
    #filled = 0
    #unsubscribe: (() => void)[] = []
    #fixedFrame: string
    /** the newest scan's timestamp (gateway ms): its TF is looked up as of then */
    #stamp: number | null = null
    #settings: Store<CloudSettings>
    #mode: CloudSettings["mode"]
    #camera: CameraUniforms
    #cameraPass: CameraDepthPass
    #feed: CameraFeed | null = null
    /** the camera's picture, pose or the points changed since the depth pass last ran */
    #cameraDirty = true
    #cameraPose = new THREE.Matrix4()
    /** when each kept scan was written (s, the shader's aTime clock), oldest first, for the frame count */
    #scanTimes: number[] = []
    /** the newest scan's point count */
    lastCount = 0
    /** when its newest scan came (performance.now): a frame quiet for TOPIC_FORGET_MS is dropped, as a topic is */
    lastSeen = performance.now()
    /** why it isn't drawn (no TF path), or null */
    problem: string | null = null

    #shared: TopicShare

    constructor(readonly context: LayerContext, readonly topic: Topic, readonly frame: string, settings: Store<CloudSettings>, shared: TopicShare) {
        this.#settings = settings
        this.#shared = shared
        this.#mode = settings.get().mode
        this.#fixedFrame = context.viewer.fixedFrame // a scan before the first frame isn't cleared as a fixed frame change
        this.#material = makePointMaterial(context.viewer.pixelsPerMeter)
        this.#camera = addCameraColor(this.#material)
        this.#cameraPass = new CameraDepthPass(this.#camera)
        this.#points = new THREE.Points(this.#geometry, this.#material)
        this.#points.frustumCulled = false
        this.#points.matrixAutoUpdate = false
        this.#points.name = frame
        this.root.add(this.#points)
        this.#boxes = new ClearVoxels(this.#points)
        const retheme = () => {
            this.#boxes.theme()
            this.context.viewer.requestRender()
        }
        addEventListener("dimos-react-theme", retheme)
        this.#unsubscribe.push(() => removeEventListener("dimos-react-theme", retheme))
        this.#resize(1024)
        this.#unsubscribe.push(settings.subscribe(() => this.#onSettings()))
        this.#unsubscribe.push(rendering.subscribe(() => this.#onSettings()), splatFallback.subscribe(() => this.#onSettings()))
        this.#onSettings()
    }

    /** points kept (accumulating), for the status line */
    get filled() {
        return this.#filled
    }

    /** the camera coloring it, and whether its colors are on yet */
    get cameraStatus() {
        return this.#feed ? (this.#camera.uCamColor.value ? this.#feed.topic.name : `waiting for ${this.#feed.waitingFor ?? "a TF path"}`) : null
    }

    #onSettings() {
        const settings = this.#settings.get()
        if (settings.mode !== this.#mode) {
            this.#mode = settings.mode
            this.clear()
        }
        this.#material.uniforms.uWindow.value = this.#window(this.#material.uniforms.uNow.value)
        applyLook(this.#material, this.#look(), this.#shared.range ?? [0, 2])
        this.#syncSplatBudget()
        this.syncCamera()
        this.#syncBoxes()
        this.context.viewer.requestRender()
    }

    /** "clear": the points' own shader is hidden and each kept point is a box instead; any other color draws no boxes. */
    #syncBoxes() {
        const look = this.#settings.get().look
        const clear = look.colorMode === "clear"
        this.#material.visible = !clear
        if (!clear) {
            this.#boxes.empty()
            return
        }
        const times = this.#geometry.getAttribute("aTime").array as Float32Array
        const window = this.#material.uniforms.uWindow.value as number
        const now = performance.now() / 1000
        this.#boxes.place(this.#geometry.getAttribute("position").array, this.#filled, look.size, window < 0 ? undefined : (index) => now - times[index] <= window)
    }

    #cameraSettings(): CameraColorSettings {
        return { ...CAMERA_DEFAULTS, ...this.#settings.get().camera }
    }

    /** The camera to color from: the chosen topic while it's on the bus, else the profile's preferred color camera. */
    #cameraTopic(): Topic | null {
        const images = this.context.topics().filter((topic) => isImage(topic) && !isDepthTopic(topic))
        const chosen = this.#cameraSettings().topic
        return images.find((topic) => topic.key === chosen) ?? pickDefault(this.context.profile.cameras.preferred, images)
    }

    /** Opens, swaps or closes the camera feed to match the settings. */
    syncCamera() {
        const settings = this.#cameraSettings()
        const topic = settings.on ? this.#cameraTopic() : null
        if (this.#feed && this.#feed.topic.key !== topic?.key) {
            this.#feed.dispose()
            this.#feed = null
        }
        if (topic && !this.#feed) {
            this.#feed = new CameraFeed(this.context, topic, () => {
                this.#cameraDirty = true
                this.context.viewer.requestRender()
            })
            this.#camera.uCamImage.value = this.#feed.texture
        }
        this.#camera.uCamTolerance.value = settings.tolerance
        this.#camera.uCamColor.value = 0
        this.#cameraDirty = true
    }

    /** The camera pass for this frame: where the camera is, then which points it sees nearest; off when it can't run. */
    #updateCamera(fixedFrame: string) {
        const feed = this.#feed
        const renderer = this.context.viewer.renderer
        if (!feed || !renderer) {
            return
        }
        const waiting = feed.waitingFor
        const pose = feed.frame ? this.context.tf.lookup(feed.frame, fixedFrame) : null
        if (waiting || !feed.model || !pose) {
            if (this.#camera.uCamColor.value) {
                this.#camera.uCamColor.value = 0
                this.context.viewer.requestRender()
            }
            return
        }
        if (!pose.equals(this.#cameraPose)) {
            this.#cameraPose.copy(pose)
            this.#camera.uCamFromWorld.value.copy(pose).invert()
            this.#cameraDirty = true
        }
        if (!this.#cameraDirty || !this.#points.visible) {
            return
        }
        this.#cameraDirty = false
        setCameraModel(this.#camera, feed.model)
        const look = this.#look()
        this.#points.updateMatrixWorld()
        this.#camera.uCamDepth.value = this.#cameraPass.render(renderer, this.#points, look.size, look.style === "voxel", feed.model)
        this.#camera.uCamColor.value = 1
        this.context.viewer.requestRender()
    }

    /** the look with "default" and the splat fallback resolved */
    #look() {
        return materialLook(this.#settings.get().look)
    }

    /** Glow is fill-bound: over SPLAT_BUDGET points a stable random subset is drawn (see the vertex shader). */
    #syncSplatBudget() {
        this.#material.uniforms.uKeep.value = Math.min(1, SPLAT_BUDGET / Math.max(1, this.#filled))
    }

    #resize(capacity: number) {
        this.#capacity = capacity
        const position = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage)
        const time = new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage)
        // u8 like the bridge sends it (the shader reads 0..255 as a float): 17 bytes a point with position and time
        const intensity = new THREE.BufferAttribute(new Uint8Array(capacity), 1).setUsage(THREE.DynamicDrawUsage)
        this.#geometry.dispose()
        this.#geometry = new THREE.BufferGeometry()
        this.#geometry.setAttribute("position", position)
        this.#geometry.setAttribute("aTime", time)
        this.#geometry.setAttribute("aIntensity", intensity)
        this.#geometry.setDrawRange(0, 0)
        this.#points.geometry = this.#geometry
        this.#write = 0
        this.#filled = 0
    }

    /** The shader's age cutoff (s): the window, or tighter, the age of the oldest of the newest `frames` scans; -1: none. */
    #window(now: number) {
        const { mode, windowSeconds, frames = 10 } = this.#settings.get()
        if (mode !== "accumulate" || (windowSeconds <= 0 && frames <= 0)) {
            return -1
        }
        if (frames <= 0) {
            return windowSeconds
        }
        // the frame count rules over the time window; a huge window keeps the shader's window code compiled in until `frames` scans have come
        return this.#scanTimes.length >= frames ? now - this.#scanTimes[this.#scanTimes.length - frames] + 1e-4 : 1e9
    }

    clear() {
        this.#scanTimes = []
        this.#stamp = null
        this.#write = 0
        this.#filled = 0
        this.#shared.range = null
        this.#geometry.setDrawRange(0, 0)
        this.#boxes.empty()
        this.context.viewer.requestRender()
    }

    onCloud(positions: Float32Array, intensity: Uint8Array | undefined, timestamp: number, arrivedAt = timestamp) {
        this.lastSeen = performance.now()
        const settings = this.#settings.get()
        const count = positions.length / 3
        this.lastCount = count
        const accumulate = settings.mode === "accumulate"
        // Instant (the default): looked up once, as of the scan's own time, then frozen: odom at 50 Hz must not drag a
        // 10 Hz scan along. Accumulated scans are always that way (each is written into the fixed frame where it was
        // taken); a latest scan that is Attached rides its frame instead (update re-places it every frame)
        const placement = accumulate
            ? this.context.tfHistory.lookupAt(this.frame, this.context.viewer.fixedFrame, timestamp)
            : placeMatrix(this.context, this.frame, this.context.viewer.fixedFrame, timestamp)
        if (!placement) {
            this.#unplaced()
            return
        }
        this.#stamp = timestamp
        // A sample of the scan where the viewer actually puts it, for checking the placement
        // against the room itself rather than against an opinion about how it looks.
        lastPlacedSample = { stamp: timestamp, matrix: placement.elements.slice(), points: sampleOf(positions, 900) }
        const transform = accumulate ? placement : null
        const budget = this.#shared.budget()
        const wanted = accumulate ? Math.max(count, budget) : count
        // accumulating, a ring over its share (another frame came) shrinks to it, losing what it kept, once
        const overShare = accumulate && this.#capacity > budget && budget >= count
        if (wanted > this.#capacity || overShare || (!accumulate && this.#capacity > 4 * Math.max(wanted, 1024))) {
            this.#resize(accumulate ? wanted : Math.max(1024, 2 ** Math.ceil(Math.log2(wanted))))
        }
        const position = this.#geometry.getAttribute("position") as THREE.BufferAttribute
        const time = this.#geometry.getAttribute("aTime") as THREE.BufferAttribute
        const strength = this.#geometry.getAttribute("aIntensity") as THREE.BufferAttribute
        const now = performance.now() / 1000
        const start = accumulate ? this.#write : 0
        const xyz = position.array as Float32Array
        const times = time.array as Float32Array
        const values = strength.array as Uint8Array
        const e = transform?.elements
        for (let index = 0; index < count; index++) {
            const slot = (start + index) % this.#capacity
            const x = positions[index * 3], y = positions[index * 3 + 1], z = positions[index * 3 + 2]
            if (e) {
                xyz[slot * 3] = e[0] * x + e[4] * y + e[8] * z + e[12]
                xyz[slot * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
                xyz[slot * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
            } else {
                xyz[slot * 3] = x
                xyz[slot * 3 + 1] = y
                xyz[slot * 3 + 2] = z
            }
            times[slot] = now
            values[slot] = intensity ? intensity[index] : 0
        }
        if (accumulate) {
            this.#scanTimes.push(now)
            const frames = settings.frames ?? 10
            if (frames > 0 && this.#scanTimes.length > frames) {
                this.#scanTimes.splice(0, this.#scanTimes.length - frames)
            }
        }
        // upload only what changed (a wrapped write is two ranges)
        for (const attribute of [position, time, strength]) {
            attribute.clearUpdateRanges()
            const size = attribute.itemSize
            const firstLength = Math.min(count, this.#capacity - start)
            attribute.addUpdateRange(start * size, firstLength * size)
            if (firstLength < count) {
                attribute.addUpdateRange(0, (count - firstLength) * size)
            }
            attribute.needsUpdate = true
        }
        if (accumulate) {
            this.#write = (start + count) % this.#capacity
            this.#filled = Math.min(this.#capacity, this.#filled + count)
            this.#place(new THREE.Matrix4())
        } else {
            this.#filled = count
            this.#place(placement)
        }
        this.#material.uniforms.uSensor.value.setFromMatrixPosition(placement)
        this.#geometry.setDrawRange(0, this.#filled)
        this.#syncSplatBudget()
        this.#syncBoxes()
        this.#updateRange(positions, intensity, placement)
        this.#cameraDirty = true
        this.context.viewer.noteData(arrivedAt)
    }

    #place(matrix: THREE.Matrix4) {
        this.#points.matrix.copy(matrix)
        this.#points.matrixWorldNeedsUpdate = true
        this.#points.visible = true
        this.context.viewer.requestRender()
        this.problem = this.frame === "" ? "no frame_id: drawn in the fixed frame" : null
    }

    /** No TF path: a latest scan is hidden (it would sit at the wrong pose), kept scans stay where they were placed. */
    #unplaced() {
        if (this.#settings.get().mode === "latest" && this.#points.visible) {
            this.#points.visible = false
            this.context.viewer.requestRender()
        }
        this.problem = `no TF path from "${this.frame}" to "${this.context.viewer.fixedFrame}"`
    }

    /** Auto color range: 5th-95th percentile (MemWorld's) of a sample, eased so it doesn't flicker scan to scan. */
    #updateRange(positions: Float32Array, intensity: Uint8Array | undefined, transform: THREE.Matrix4 | null) {
        const look = this.#settings.get().look
        const count = positions.length / 3
        if (!count) {
            return
        }
        let low: number, high: number
        if (look.colorMode === "intensity") {
            ;[low, high] = intensity ? [0, 255] : [0, 1]
        } else {
            const e = transform?.elements ?? new THREE.Matrix4().elements
            const step = Math.max(1, Math.floor(count / 2048))
            const samples: number[] = []
            const sensor = [e[12], e[13], e[14]]
            for (let index = 0; index < count; index += step) {
                const x = positions[index * 3], y = positions[index * 3 + 1], z = positions[index * 3 + 2]
                const world = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]
                samples.push(look.colorMode === "range" ? Math.hypot(world[0] - sensor[0], world[1] - sensor[1], world[2] - sensor[2]) : world[look.axis])
            }
            samples.sort((a, b) => a - b)
            low = samples[Math.floor(samples.length * 0.05)]
            high = samples[Math.floor(samples.length * 0.95)]
            if (look.colorMode === "range") {
                low = 0
            }
        }
        const range = this.#shared.range
        this.#shared.range = range ? [range[0] + (low - range[0]) * 0.2, range[1] + (high - range[1]) * 0.2] : [low, high]
    }

    /** the topic's color range onto this frame's points (any frame's scan moves it) */
    applyRange() {
        applyLook(this.#material, this.#look(), this.#shared.range ?? [0, 2])
    }

    /** `checkCamera`: once a second, whether the camera to color from came onto the bus or left it */
    update(frame: { now: number; fixedFrame: string }, checkCamera: boolean) {
        const attached = this.context.placement() === "attached" && this.#settings.get().mode !== "accumulate"
        if (frame.fixedFrame !== this.#fixedFrame || (attached && this.#points.visible)) {
            this.#fixedFrame = frame.fixedFrame
            if (this.#settings.get().mode === "accumulate") {
                this.clear()
            } else if (this.#stamp !== null) {
                // the shown scan re-placed: in a new fixed frame, still as of its own time (Instant), or where its
                // frame is now (Attached)
                const placement = placeMatrix(this.context, this.frame, frame.fixedFrame, this.#stamp)
                if (placement) {
                    this.#place(placement)
                    this.#material.uniforms.uSensor.value.setFromMatrixPosition(placement)
                } else {
                    this.#unplaced()
                }
            }
        }
        this.#material.uniforms.uNow.value = frame.now / 1000
        if (this.#settings.get().mode === "accumulate") {
            this.#material.uniforms.uWindow.value = this.#window(frame.now / 1000)
        }
        if (this.#cameraSettings().on) {
            if (checkCamera) {
                if (this.#feed?.topic.key !== this.#cameraTopic()?.key) {
                    this.syncCamera() // the camera came onto the bus, or the chosen one left it
                }
                this.#feed?.findInfo()
            }
            this.#updateCamera(frame.fixedFrame)
        }
        if (this.#settings.get().mode === "accumulate" && this.#settings.get().windowSeconds > 0) {
            this.context.viewer.requestRender() // old points fade out by time even with no new scans
        }
    }

    dispose() {
        this.#unsubscribe.forEach((stop) => stop())
        this.#feed?.dispose()
        this.#cameraPass.dispose()
        this.#boxes.dispose()
        this.#geometry.dispose()
        this.#material.dispose()
        this.root.removeFromParent()
    }
}

/** A cloud topic: one subscription, each scan handed to its frame's FrameCloud (made on the frame's first scan, dropped
 * when the frame has sent nothing for TOPIC_FORGET_MS, the rule a topic is forgotten by). */
class CloudLayer {
    readonly root = new THREE.Group()
    #clouds = new Map<string, FrameCloud>()
    #shared: TopicShare = {
        budget: () => Math.floor(this.settings.get().maxPoints / Math.max(1, this.#clouds.size)),
        range: null,
    }
    #unsubscribe: (() => void)[] = []
    /** the bridge subscription at this viewer's preset (core/cloudQuality.ts) */
    #stream: CloudStream | null = null
    /** a map_update: the global map kept from a keyframe and the diffs after it, in place of #stream */
    #diff = false
    /** a global_map with a map_update beside it, which draws the map instead */
    #drawnByDiffs = false
    #rateSince = performance.now()
    /** the bridge's rate, sampled once a second */
    #rate = { hz: 0, pointsPerSecond: 0, bytesPerSecond: 0 }
    /** the raw re-reads of the frame_id, running only while clouds come without one */
    #frameTimer: ReturnType<typeof setInterval> | null = null
    /** the frame an older gateway's clouds are in (they carry none): read off a raw message */
    #rawFrame: string | null = null

    constructor(readonly context: LayerContext, readonly topic: Topic, readonly settings: Store<CloudSettings>) {
        if (isDiffTopic(topic)) {
            this.#diff = true
            this.#unsubscribe.push(subscribeDiffMap(context.connection, topic, (map, stampMs, arrivedAt) => {
                // one map: a new keyframe in another frame replaces it
                for (const frame of this.#clouds.keys()) {
                    if (frame !== map.frameId) {
                        this.#forget(frame)
                    }
                }
                this.#onCloud(map.frameId, map.positions(), undefined, stampMs ?? arrivedAt, arrivedAt)
            }))
        } else {
            this.#stream = this.#openStream()
        }
        this.#unsubscribe.push(cloudQualities.subscribe(() => this.#stream?.setQuality(cloudQualityOf(topic.key))))
    }

    /** the frame's cloud, made on its first scan */
    #cloud(frame: string): FrameCloud {
        let cloud = this.#clouds.get(frame)
        if (!cloud) {
            cloud = new FrameCloud(this.context, this.topic, frame, this.settings, this.#shared)
            this.#clouds.set(frame, cloud)
            this.root.add(cloud.root)
        }
        return cloud
    }

    /** A scan to its frame's cloud; a problem it starts or ends shows at once. */
    #onCloud(frame: string, positions: Float32Array, intensity: Uint8Array | undefined, takenAt: number, arrivedAt: number) {
        const cloud = this.#cloud(frame)
        const problem = cloud.problem
        cloud.onCloud(positions, intensity, takenAt, arrivedAt)
        this.#keepWithinBudget(cloud)
        for (const each of this.#clouds.values()) {
            each.applyRange()
        }
        if (cloud.problem !== problem) {
            this.#report()
        }
    }

    /** More frames' newest scans than the topic's maxPoints (frame_ids that keep changing): the quietest go first. */
    #keepWithinBudget(newest: FrameCloud) {
        const maxPoints = this.settings.get().maxPoints
        let held = 0
        for (const cloud of this.#clouds.values()) {
            held += cloud.lastCount
        }
        const quietestFirst = [...this.#clouds.values()].filter((cloud) => cloud !== newest).sort((a, b) => a.lastSeen - b.lastSeen)
        for (const cloud of quietestFirst) {
            if (held <= maxPoints) {
                break
            }
            held -= cloud.lastCount
            this.#forget(cloud.frame)
        }
    }

    #forget(frame: string) {
        this.#clouds.get(frame)?.dispose()
        this.#clouds.delete(frame)
        this.context.viewer.requestRender()
    }

    /** The bridge subscription at this viewer's preset, each scan placed by its own frame_id and stamp. */
    #openStream(): CloudStream {
        return new CloudStream(this.context.connection, this.topic.key, cloudQualityOf(this.topic.key), (message) => {
            const decoded = message.decoded as
                | { positions?: Float32Array; intensity?: Uint8Array; frameId?: string }
                | undefined
            // each cloud's own frame_id, off its message header or else the encoding's output (both without the
            // robot namespace's prefix, as decoded messages are: core/lcm/lcm.ts), else an older gateway's raw read
            const header = message.header?.frameId ?? decoded?.frameId
            const frameId = typeof header === "string" ? stripFrame(header) : this.#rawFrame
            // What a cloud actually arrives carrying, for debugHook. The capture stamp has been
            // read off `message.header` and that header turned out never to be attached, so the
            // fallback to arrival time ran every single time and nothing said so. This records
            // what is really on the wire rather than what the code hopes is.
            lastCloudShape = {
                headerKeys: message.header ? Object.keys(message.header) : null,
                decodedKeys: decoded ? Object.keys(decoded) : null,
                messageKeys: Object.keys(message),
                takenAtMs: captureMsOf(message.header),
                arrivedAtMs: message.timestamp,
                frame: frameId,
            }
            if (typeof header === "string") {
                this.#stopFrameReads()
            } else if (this.#frameTimer === null) {
                // an older gateway: one raw message's header now and every FRAME_RECHECK_MS
                this.#readFrame()
                this.#frameTimer = setInterval(() => this.#readFrame(), FRAME_RECHECK_MS)
            }
            // placed without its frame it would ride the wrong pose; the raw read arrives within a second
            if (decoded?.positions && frameId !== null) {
                // Placed by when the scan was taken, not by when it got here: a cloud is big and
                // slow next to a TF message, and the difference is a pose the robot has already
                // moved past. Its own stamp is enough, because tf is recorded at its stamp too --
                // one clock on both sides of the lookup, nothing estimated between them.
                const takenAt = captureMsOf(message.header) ?? message.timestamp
                this.#onCloud(frameId, decoded.positions, decoded.intensity, takenAt, message.timestamp)
            }
        })
    }

    #stopFrameReads() {
        if (this.#frameTimer !== null) {
            clearInterval(this.#frameTimer)
            this.#frameTimer = null
        }
    }

    /** One raw message for its header's frame_id, then unsubscribe (a raw cloud is big). */
    #readFrame() {
        let stop: (() => void) | null = null
        stop = this.context.connection.subscribe(this.topic.key, { delivery: "latest", maxHz: 1 }, (message) => {
            const frame = headerFrameId(this.topic.type, message.bytes)
            if (frame !== null) {
                this.#rawFrame = frame
            }
            stop?.()
            stop = null
        })
        this.#unsubscribe.push(() => stop?.())
    }

    update(frame: { now: number; fixedFrame: string }) {
        const second = frame.now - this.#rateSince > 1000
        for (const [name, cloud] of this.#clouds) {
            if (performance.now() - cloud.lastSeen > TOPIC_FORGET_MS) {
                this.#forget(name)
            } else {
                cloud.update(frame, second)
            }
        }
        if (second) {
            const cameras = this.context.topics().filter((topic) => isImage(topic) && !isDepthTopic(topic))
            if (cameras.map((topic) => topic.key).join() !== colorCameras.get().topics.map((topic) => topic.key).join()) {
                colorCameras.set({ topics: cameras })
            }
            this.#rateSince = frame.now
            this.#watchForDiffs()
            this.#rate = (this.#diff ? sampleDiffMap(this.topic, frame.now) : this.#stream?.sample(frame.now)) ?? { hz: 0, pointsPerSecond: 0, bytesPerSecond: 0 }
            setCloudRate(this.topic.key, this.#rate)
            this.#report()
        }
    }

    /** The status line: the rate, then each frame's points (several frames: each named), and what's wrong with any. */
    #report() {
        const rate = this.#rate
        const clouds = [...this.#clouds.values()]
        const accumulate = this.settings.get().mode === "accumulate"
        const shown = this.#drawnByDiffs ? "drawn by map_update · " : this.#diff ? "from diffs · " : ""
        const each = clouds.map((cloud) => `${cloud.frame || "no frame"}: ${accumulate && !this.#diff ? `${formatCount(cloud.filled)} kept, ` : ""}${formatCount(cloud.lastCount)} pts`)
        const camera = clouds.map((cloud) => cloud.cameraStatus).find((status) => status !== null)
        const problems = clouds.filter((cloud) => cloud.problem).map((cloud) => clouds.length > 1 ? `${cloud.frame}: ${cloud.problem}` : cloud.problem)
        // the TF check flags one frame: the first with a problem, else the newest
        const flagged = clouds.find((cloud) => cloud.problem) ?? clouds.toSorted((a, b) => b.lastSeen - a.lastSeen)[0]
        this.context.setStatus({
            info: clouds.length ? `${shown}${each.join(" · ")} · ${rate.hz.toFixed(1)} Hz · ${formatBytes(rate.bytesPerSecond)}/s${camera ? ` · camera colors: ${camera}` : ""}` : "waiting for frame_id…",
            problem: problems.length ? problems.join("; ") : null,
            ...(flagged ? { frame: flagged.frame } : {}),
        })
    }

    /** A global map whose ray tracer is in diff mode (a map_update beside it) leaves drawing to the map_update. */
    #watchForDiffs() {
        if (this.#drawnByDiffs || lastName(this.topic) !== "global_map" || !hasDiffTopic(this.topic, this.context.topics())) {
            return
        }
        this.#drawnByDiffs = true
        this.#stream?.close()
        this.#stream = null
        this.#stopFrameReads()
        for (const frame of [...this.#clouds.keys()]) {
            this.#forget(frame)
        }
    }

    dispose() {
        this.#stopFrameReads()
        this.#unsubscribe.forEach((stop) => stop())
        this.#stream?.close()
        setCloudRate(this.topic.key, null)
        for (const cloud of this.#clouds.values()) {
            cloud.dispose()
        }
        this.#clouds.clear()
    }
}

/** This viewer's bandwidth preset for a cloud (shared with the 3D panel's cloud menu). */
export function CloudQualitySelect({ topicKey }: { topicKey: string }) {
    useStore(cloudQualities)
    return <Select value={cloudQualityOf(topicKey)} options={CLOUD_PRESETS.map((preset) => [preset.id, preset.label])} onChange={(quality: string) => setCloudQuality(topicKey, quality as CloudQuality)} />
}

/** On the layer's row: keep every scan (within the window) instead of only the newest. */
function CloudSettingsEditor({ settings, topic }: { settings: Store<CloudSettings>; topic: Topic }) {
    const value = useStore(settings)
    return (
        <>
            <PointLookEditor look={value.look} onChange={(look) => settings.update({ look })} />
            {value.mode === "accumulate" && value.frames === 0 && (
                <Field inline label="Window">
                    <Select value={String(value.windowSeconds)} options={[["5", "5 s"], ["10", "10 s"], ["30", "30 s"], ["120", "2 min"], ["0", "forever"]]} onChange={(seconds: string) => settings.update({ windowSeconds: Number(seconds) })} />
                </Field>
            )}
            <Field inline label="Bandwidth" title={`this viewer's: ${CLOUD_PRESETS.map((preset) => `${preset.label}: ${preset.about}`).join("; ")}`}>
                <CloudQualitySelect topicKey={topic.key} />
            </Field>
            <CameraColorEditor settings={settings} />
        </>
    )
}

function CameraColorEditor({ settings }: { settings: Store<CloudSettings> }) {
    const value = useStore(settings)
    const camera = { ...CAMERA_DEFAULTS, ...value.camera }
    const update = (change: Partial<CameraColorSettings>) => settings.update({ camera: { ...camera, ...change } })
    const images = useStore(colorCameras).topics
    return (
        <>
            <Field inline label="Camera colors" title="color the points with the live camera picture where the camera sees them (nearest surface only)">
                <Toggle value={camera.on} onChange={(on: boolean) => update({ on })} />
            </Field>
            {camera.on && (
                <>
                    <Field inline label="Camera">
                        <Select value={camera.topic} options={[["", "auto (main camera)"], ...images.map((topic) => [topic.key, topic.name] as [string, string])]} onChange={(topic: string) => update({ topic })} />
                    </Field>
                    <Field inline label="Occlusion" title="how far behind the nearest surface the camera sees a point may be and still take its color">
                        <Slider min={0.02} max={0.5} step={0.01} value={camera.tolerance} format={(meters: number) => `${Math.round(meters * 100)} cm`} onChange={(tolerance: number) => update({ tolerance })} />
                    </Field>
                </>
            )}
        </>
    )
}

registerLayer<CloudSettings>({
    id: "pointcloud",
    // a scan stays where it was taken (core/layers/placement.ts)
    placement: "instant",
    label: "Point cloud",
    types: ["sensor_msgs.PointCloud2"],
    // MemWorld's look: lit spheres (a map's at its 10 cm voxel size), lit cubes as the "voxel" style
    defaults: (topic) => ({
        ...structuredClone(DEFAULTS),
        // the MLS planner's surfaces build up over many scans
        ...(lastName(topic) === "surface_map" ? { mode: "accumulate" as const, frames: 100 } : {}),
        look: {
            ...DEFAULTS.look,
            gradient: defaultGradient(topic),
            ...(isMap(topic) ? { size: 0.1 } : {}),
            // the global map in glass, so the robot, its paths and the named locations inside it show through
            ...(lastName(topic) === "global_map" ? { colorMode: "glass" as const } : {}),
            // a graph's nodes read as balls, not voxels
            ...(lastName(topic) === "nodes" ? { style: "disc" as const } : {}),
        },
    }),
    create: (context, topic, settings) => new CloudLayer(context, topic, settings),
    Settings: CloudSettingsEditor,
    RowControls: AccumulateControls,
})
