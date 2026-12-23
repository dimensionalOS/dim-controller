// visualization_msgs.Marker / MarkerArray: every marker type RViz draws except meshes (MESH_RESOURCE shows its
// bounding box and is reported). Markers are kept by (ns, id), replaced on ADD, removed on DELETE/DELETEALL or when
// their lifetime runs out, and each is placed by its own header's frame every frame.
import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Points, PointsMaterial, SphereGeometry, Vector3 } from "three"
import type { Color, Material, Object3D } from "three"
import { registerLayer, type LayerContext } from "../core/layers/registry.ts"
import { disposeTree, poseMatrix, rgba, subscribeDecoded, placeMatrix } from "../core/layers/helpers.ts"
import { stampMsOf } from "../core/layers/placement.ts"
import { FatLines } from "dimos-react/three"
import { LabelPool } from "dimos-react/three"
import type { LcmValue } from "../core/lcm/lcm.ts"
import type { Store } from "../core/store.ts"
import type { Topic } from "../core/transport.ts"

const TYPE = { ARROW: 0, CUBE: 1, SPHERE: 2, CYLINDER: 3, LINE_STRIP: 4, LINE_LIST: 5, CUBE_LIST: 6, SPHERE_LIST: 7, POINTS: 8, TEXT: 9, MESH: 10, TRIANGLES: 11 }
const ACTION = { ADD: 0, DELETE: 2, DELETEALL: 3 }

const unitBox = new BoxGeometry(1, 1, 1)
const unitSphere = new SphereGeometry(0.5, 20, 14)
// three's cylinders run along Y; markers' along Z
const unitCylinder = new CylinderGeometry(0.5, 0.5, 1, 24).rotateX(Math.PI / 2)
const unitCone = new ConeGeometry(0.5, 1, 20)
const shared = new Set<BufferGeometry>([unitBox, unitSphere, unitCylinder, unitCone])

interface Kept {
    object: Object3D
    frame: string
    pose: Matrix4
    expiresAt: number
    /** the marker's header stamp (ms): where an Instant placement holds it */
    stamp: number | null
    label?: { text: string; position: Vector3; color: string }
}

function material(color: LcmValue): Material {
    const { color: rgb, alpha } = rgba(color)
    return new MeshLambertMaterial({ color: rgb, transparent: alpha < 1, opacity: alpha, side: DoubleSide })
}

function arrow(marker: LcmValue): Object3D {
    const group = new Group()
    const scale = marker.scale ?? {}
    let start = new Vector3(), end = new Vector3(scale.x || 1, 0, 0)
    let shaft = scale.y || 0.05, head = scale.z || 0.1, headLength = 0
    if ((marker.points ?? []).length >= 2) {
        // points form: start→end, scale = shaft diameter, head diameter, head length
        start = new Vector3(marker.points[0].x, marker.points[0].y, marker.points[0].z)
        end = new Vector3(marker.points[1].x, marker.points[1].y, marker.points[1].z)
        shaft = scale.x || 0.05
        head = scale.y || shaft * 2
        headLength = scale.z || 0
    }
    const direction = end.clone().sub(start)
    const length = direction.length() || 1e-3
    headLength = headLength || Math.min(length * 0.3, head * 1.5)
    const paint = material(marker.color)
    const body = new Mesh(unitCylinder, paint)
    body.scale.set(shaft, shaft, Math.max(1e-3, length - headLength))
    body.position.set(0, 0, (length - headLength) / 2)
    const tip = new Mesh(unitCone, paint)
    tip.rotation.x = Math.PI / 2
    tip.scale.set(head, headLength, head)
    tip.position.set(0, 0, length - headLength / 2)
    group.add(body, tip)
    group.position.copy(start)
    group.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), direction.normalize())
    const wrapper = new Group()
    wrapper.add(group)
    return wrapper
}

function points(marker: LcmValue): Vector3[] {
    return (marker.points ?? []).map((point: LcmValue) => new Vector3(point.x, point.y, point.z))
}

function colors(marker: LcmValue, count: number): Color[] | null {
    const list = marker.colors ?? []
    return list.length === count ? list.map((color: LcmValue) => rgba(color).color) : null
}

class MarkerLayer {
    readonly root = new Group()
    #kept = new Map<string, Kept>()
    #labels = new LabelPool()
    #stop: () => void
    #unsupported = 0

    constructor(readonly context: LayerContext, readonly topic: Topic) {
        this.root.add(this.#labels.group)
        const isArray = topic.type === "visualization_msgs.MarkerArray"
        this.#stop = subscribeDecoded(context, topic, { maxHz: 30, reliable: isArray }, (message, timestamp) => {
            for (const marker of isArray ? message.markers ?? [] : [message]) {
                this.#apply(marker)
            }
            context.viewer.noteData(timestamp)
        })
    }

    #apply(marker: LcmValue) {
        const key = `${marker.ns}/${marker.id}`
        if (marker.action === ACTION.DELETEALL) {
            for (const [other] of this.#kept) {
                if (!marker.ns || other.startsWith(`${marker.ns}/`)) {
                    this.#remove(other)
                }
            }
            return
        }
        this.#remove(key)
        if (marker.action === ACTION.DELETE) {
            return
        }
        const object = this.#build(marker)
        if (!object) {
            return
        }
        object.matrixAutoUpdate = false
        const lifetime = (marker.lifetime?.sec ?? 0) + (marker.lifetime?.nsec ?? 0) / 1e9
        const kept: Kept = { object, frame: marker.header?.frame_id ?? "", pose: poseMatrix(marker.pose), expiresAt: lifetime > 0 ? performance.now() + lifetime * 1000 : Infinity, stamp: stampMsOf(marker) }
        if (marker.type === TYPE.TEXT) {
            const { color } = rgba(marker.color)
            kept.label = { text: marker.text ?? "", position: new Vector3(), color: `#${color.getHexString()}` }
        }
        this.#kept.set(key, kept)
        this.root.add(object)
    }

    #build(marker: LcmValue): Object3D | null {
        const scale = marker.scale ?? { x: 1, y: 1, z: 1 }
        const sized = (geometry: BufferGeometry) => {
            const mesh = new Mesh(geometry, material(marker.color))
            mesh.scale.set(scale.x || 1e-3, scale.y || 1e-3, scale.z || 1e-3)
            const group = new Group()
            group.add(mesh)
            return group
        }
        switch (marker.type) {
            case TYPE.ARROW:
                return arrow(marker)
            case TYPE.CUBE:
                return sized(unitBox)
            case TYPE.SPHERE:
                return sized(unitSphere)
            case TYPE.CYLINDER:
                return sized(unitCylinder)
            case TYPE.MESH:
                this.#unsupported++
                this.context.setStatus({ problem: `${this.#unsupported} MESH_RESOURCE marker(s) drawn as their bounding box` })
                return sized(unitBox)
            case TYPE.LINE_STRIP:
            case TYPE.LINE_LIST: {
                const list = points(marker)
                const perPoint = colors(marker, list.length)
                const lines = new FatLines(this.context.viewer.resolution, { width: Math.max(0.005, scale.x || 0.02), worldUnits: true, vertexColors: !!perPoint, color: rgba(marker.color).color })
                const step = marker.type === TYPE.LINE_LIST ? 2 : 1
                for (let index = 0; index + 1 < list.length; index += step) {
                    const a = list[index], b = list[index + 1]
                    lines.push(a.x, a.y, a.z, b.x, b.y, b.z, perPoint?.[index])
                }
                lines.commit()
                const group = new Group()
                group.add(lines.object)
                return group
            }
            case TYPE.CUBE_LIST:
            case TYPE.SPHERE_LIST: {
                const list = points(marker)
                const mesh = new InstancedMesh(marker.type === TYPE.CUBE_LIST ? unitBox : unitSphere, material(marker.color), Math.max(1, list.length))
                const perPoint = colors(marker, list.length)
                const matrix = new Matrix4()
                list.forEach((point, index) => {
                    mesh.setMatrixAt(index, matrix.makeScale(scale.x || 0.05, scale.y || 0.05, scale.z || 0.05).setPosition(point))
                    if (perPoint) {
                        mesh.setColorAt(index, perPoint[index])
                    }
                })
                mesh.count = list.length
                mesh.frustumCulled = false
                const group = new Group()
                group.add(mesh)
                return group
            }
            case TYPE.POINTS: {
                const list = points(marker)
                const geometry = new BufferGeometry().setFromPoints(list)
                const perPoint = colors(marker, list.length)
                if (perPoint) {
                    geometry.setAttribute("color", new Float32BufferAttribute(perPoint.flatMap((color) => [color.r, color.g, color.b]), 3))
                }
                const { color, alpha } = rgba(marker.color)
                const cloud = new Points(geometry, new PointsMaterial({ size: scale.x || 0.05, color: perPoint ? 0xffffff : color, vertexColors: !!perPoint, transparent: alpha < 1, opacity: alpha })) // theme-ok: white so the marker's per-point colors show unchanged
                const group = new Group()
                group.add(cloud)
                return group
            }
            case TYPE.TEXT:
                return new Group()
            case TYPE.TRIANGLES: {
                const list = points(marker)
                const geometry = new BufferGeometry().setFromPoints(list)
                const perPoint = colors(marker, list.length)
                if (perPoint) {
                    geometry.setAttribute("color", new Float32BufferAttribute(perPoint.flatMap((color) => [color.r, color.g, color.b]), 3))
                }
                geometry.computeVertexNormals()
                const paint = material(marker.color) as MeshLambertMaterial
                paint.vertexColors = !!perPoint
                const mesh = new Mesh(geometry, paint)
                mesh.scale.set(scale.x || 1, scale.y || 1, scale.z || 1)
                const group = new Group()
                group.add(mesh)
                return group
            }
        }
        this.context.setStatus({ problem: `unknown marker type ${marker.type}` })
        return null
    }

    #remove(key: string) {
        const kept = this.#kept.get(key)
        if (!kept) {
            return
        }
        this.#kept.delete(key)
        kept.object.traverse((child) => {
            const mesh = child as Mesh
            if (mesh.geometry && shared.has(mesh.geometry)) {
                ;(mesh as { geometry: BufferGeometry | null }).geometry = null
            }
        })
        disposeTree(kept.object)
    }

    update(frame: { now: number; fixedFrame: string }) {
        const missing = new Set<string>()
        this.#labels.begin()
        const scratch = new Vector3()
        for (const [key, kept] of this.#kept) {
            if (frame.now > kept.expiresAt) {
                this.#remove(key)
                this.context.viewer.requestRender()
                continue
            }
            const world = placeMatrix(this.context, kept.frame, frame.fixedFrame, kept.stamp)
            kept.object.visible = !!world
            if (!world) {
                missing.add(kept.frame)
                continue
            }
            kept.object.matrix.multiplyMatrices(world, kept.pose)
            kept.object.matrixWorldNeedsUpdate = true
            if (kept.label) {
                this.#labels.place(kept.label.text, scratch.setFromMatrixPosition(kept.object.matrix), kept.label.color)
            }
        }
        this.#labels.end()
        this.context.setStatus({
            info: `${this.#kept.size} markers`,
            problem: missing.size ? `no TF path to "${frame.fixedFrame}" from ${[...missing].map((name) => `"${name}"`).join(", ")}` : null,
            // the TF check flags one frame per layer: the first unplaced one
            frame: [...missing][0] ?? "",
        })
    }

    dispose() {
        this.#stop()
        for (const key of [...this.#kept.keys()]) {
            this.#remove(key)
        }
        this.#labels.dispose()
    }
}

registerLayer({
    id: "marker",
    label: "Markers",
    types: ["visualization_msgs.Marker", "visualization_msgs.MarkerArray"],
    defaults: {},
    create: (context: LayerContext, topic: Topic, _settings: Store<object>) => new MarkerLayer(context, topic),
})
