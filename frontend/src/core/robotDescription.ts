// The three.js model of a robot description (dimos-react's RobotDescription: a URDF read by parseUrdf), posed by its Kinematics, with its links' groups, meshes and Gaussian splats shown or hidden. The
// description itself, its forward kinematics and IK are dimos-react's (dimos-react/three).
import * as THREE from "three"
import type { DescriptionGeometry, JointPositions, Origin, RobotDescription } from "dimos-react/three"
import { Kinematics } from "dimos-react/three"
import type { SplatAsset, SplatObject } from "./splats.ts"
import { hangImages, type Surface, surfaceImages, surfaceMaterial } from "./usdMaterial.ts"
import { meshLooks } from "dimos-react/three"

export { basePose, Kinematics, urdfPositions } from "dimos-react/three"
export type { DescriptionGeometry, DescriptionJoint, DescriptionLink, JointPositions, Origin, RobotDescription } from "dimos-react/three"

const originMatrix = (origin: Origin) =>
    new THREE.Matrix4().compose(new THREE.Vector3(...origin.xyz), new THREE.Quaternion(...origin.quat), new THREE.Vector3(1, 1, 1))

export type DisplayMode = "visual" | "collision" | "both"

/** A gprim (a Cube, a Plane) has no st of its own: its image is laid a repeat per this many metres, as nothing says otherwise. */
const GPRIM_TILE_METRES = 2

/** How far a shape reaches across the two axes a texture is laid along. */
function spanOf(item: DescriptionGeometry): [number, number] {
    const scale = item.scale ?? [1, 1, 1]
    if (item.size) {
        return [Math.abs(item.size[0] * scale[0]), Math.abs(item.size[1] * scale[1])]
    }
    const across = (item.radius ?? 0.5) * 2
    return [Math.abs(across * scale[0]), Math.abs((item.length ?? across) * scale[1])]
}
/** What the model draws, each shown or not: the links in no group (the robot's own), each group's links (by name;
 * unset: shown), and across those, mesh files (those of moving links and of static ones, staticLinks, apart) and Gaussian
 * splat files. */
export interface ModelParts {
    robot: boolean
    groups: Record<string, boolean>
    /** mesh files on links that move (the robot, moving objects) */
    meshes: boolean
    /** mesh files on links fixed to the world (an env) */
    staticMeshes: boolean
    splats: boolean
}

/** The parts a layer's saved settings show (unset: shown). */
export function modelPartsOf(saved: Partial<ModelParts>): ModelParts {
    return { robot: saved.robot ?? true, groups: saved.groups ?? {}, meshes: saved.meshes ?? true, staticMeshes: saved.staticMeshes ?? saved.meshes ?? true, splats: saved.splats ?? true }
}

/** The links that never move (an env): fixed to the root only through fixed joints, when the root is a world that
 * something hangs off by a floating joint (a robot's own URDF, rooted at its base, has none). */
export function staticLinks(description: RobotDescription): Set<string> {
    if (!description.joints.some((joint) => joint.type === "floating")) {
        return new Set()
    }
    const children = new Set(description.joints.map((joint) => joint.child))
    const still = new Set(description.links.filter((link) => !children.has(link.name)).map((link) => link.name))
    for (let grew = true; grew;) {
        grew = false
        for (const joint of description.joints) {
            if (joint.type === "fixed" && still.has(joint.parent) && !still.has(joint.child)) {
                still.add(joint.child)
                grew = true
            }
        }
    }
    return still
}

/** Each link's group: its own `<group>`, else that of the link it's fixed to (the parent of a fixed joint), else none. */
export function linkGroups(description: RobotDescription): Map<string, string> {
    const groups = new Map(description.links.filter((link) => link.group).map((link) => [link.name, link.group!]))
    const fixed = description.joints.filter((joint) => joint.type === "fixed")
    for (let grew = true; grew;) {
        grew = false
        for (const joint of fixed) {
            const inherited = groups.get(joint.parent)
            if (inherited && !groups.has(joint.child)) {
                groups.set(joint.child, inherited)
                grew = true
            }
        }
    }
    return groups
}

/** The groups the description's links name, first seen first. */
export function groupNames(description: RobotDescription): string[] {
    return [...new Set(description.links.map((link) => link.group).filter((group): group is string => !!group))]
}

/** The three.js arm: a group per link (named by it) placed by `pose`, holding its visual and collision meshes. */
export class RobotModel {
    readonly root = new THREE.Group()
    readonly links = new Map<string, THREE.Group>()
    readonly materials: THREE.MeshStandardMaterial[] = []

    /** `splats`: splat files by URI (core/urdfSource.ts), drawn where a visual names one; none for ghosts */
    constructor(readonly kinematics: Kinematics, geometries: Map<string, THREE.BufferGeometry>, look: { color?: string; opacity?: number; collisionColor?: string } = {}, readonly splats?: Map<string, SplatAsset>, readonly textureFiles?: Map<string, THREE.Texture>) {
        const material = (color: THREE.ColorRepresentation, alpha: number, surface: Surface = {}) => {
            const made = surfaceMaterial(color, alpha, surface)
            this.materials.push(made)
            return made
        }
        const shapeOf = (geometry: DescriptionGeometry, geometries: Map<string, THREE.BufferGeometry>): THREE.BufferGeometry | null => {
            switch (geometry.type) {
                case "mesh":
                    // a mesh the layer authors itself comes built; a file's arrives later
                    return geometry.geometry ?? (geometry.mesh ? geometries.get(geometry.mesh) ?? null : null)
                case "box":
                    return new THREE.BoxGeometry(...(geometry.size ?? [0.1, 0.1, 0.1]))
                case "sphere":
                    return new THREE.SphereGeometry(geometry.radius ?? 0.05, 24, 16)
                case "cylinder": {
                    // URDF cylinders run along z; three's along y
                    const cylinder = new THREE.CylinderGeometry(geometry.radius ?? 0.05, geometry.radius ?? 0.05, geometry.length ?? 0.1, 24)
                    cylinder.rotateX(Math.PI / 2)
                    return cylinder
                }
                case "plane":
                    // a size[0] by size[1] face in xy facing +z, which is how three lays out PlaneGeometry
                    return new THREE.PlaneGeometry(geometry.size?.[0] ?? 1, geometry.size?.[1] ?? 1)
                case "capsule":
                    // its length between the caps, along z as a cylinder's
                    return new THREE.CapsuleGeometry(geometry.radius ?? 0.05, geometry.length ?? 0.1, 8, 24).rotateX(Math.PI / 2)
                case "cone":
                    // three's apex is up its y, USD's up its axis: z here
                    return new THREE.ConeGeometry(geometry.radius ?? 0.05, geometry.length ?? 0.1, 24).rotateX(Math.PI / 2)
            }
        }
        this.#shapeOf = shapeOf
        this.#material = material
        this.#look = look
        this.#groups = linkGroups(kinematics.description)
        this.#static = staticLinks(kinematics.description)
        for (const link of kinematics.description.links) {
            const group = new THREE.Group()
            group.name = link.name
            group.matrixAutoUpdate = false
            for (const [kind, items] of [["visual", link.visuals], ["collision", link.collisions]] as const) {
                for (const item of items) {
                    this.#pending.push({ group, kind, item })
                }
            }
            this.links.set(link.name, group)
            this.root.add(group)
        }
        this.fill(geometries)
    }

    readonly #pending: { group: THREE.Group; kind: "visual" | "collision"; item: DescriptionGeometry }[] = []
    readonly #shapeOf: (geometry: DescriptionGeometry, geometries: Map<string, THREE.BufferGeometry>) => THREE.BufferGeometry | null
    readonly #material: (color: THREE.ColorRepresentation, alpha: number, surface?: Surface) => THREE.MeshStandardMaterial
    readonly #look: { color?: string; opacity?: number; collisionColor?: string }
    #display: DisplayMode = "visual"
    #parts: ModelParts = { robot: true, groups: {}, meshes: true, staticMeshes: true, splats: true }
    readonly #groups: Map<string, string>
    readonly #static: Set<string>
    #textures = true
    #cutAbove: number | null = null
    #tint: { color: THREE.ColorRepresentation; opacity: number } | null = null

    /** Adds the meshes that have arrived since (a URDF's meshes load one by one); true if any was added. */
    fill(geometries: Map<string, THREE.BufferGeometry>): boolean {
        const opacity = this.#look.opacity ?? 1
        let added = false
        for (let index = this.#pending.length - 1; index >= 0; index--) {
            const { group, kind, item } = this.#pending[index]
            const splats = item.mesh ? this.splats?.get(item.mesh) : undefined
            if (splats) {
                this.#pending.splice(index, 1)
                const splatMesh = splats.mesh()
                splatMesh.opacity = opacity
                splatMesh.setCutAbove(this.#cutAbove)
                splatMesh.userData.kind = kind
                splatMesh.userData.splat = true
                splatMesh.matrixAutoUpdate = false
                splatMesh.matrix.copy(originMatrix(item.origin))
                if (item.scale) {
                    splatMesh.matrix.scale(new THREE.Vector3(...item.scale))
                }
                group.userData.hasSplats = true
                group.add(splatMesh)
                added = true
                continue
            }
            const shape = this.#shapeOf(item, geometries)
            if (!shape) {
                continue
            }
            this.#pending.splice(index, 1)
            const color = kind === "collision"
                ? this.#look.collisionColor ?? "#ff8a3d"
                : this.#look.color ?? (item.color ? new THREE.Color(item.color[0], item.color[1], item.color[2]) : "#d9dde3")
            const alpha = kind === "collision" ? Math.min(opacity, 0.45) : opacity * (item.color?.[3] ?? item.opacity ?? 1)
            // a USD mesh layer's groups each in their own material, its corners in their own colours (the colour attribute)
            const looks = kind === "visual" && !this.#look.color ? meshLooks(shape) : []
            const own: Surface = kind === "visual" ? { ...item, ...(item.texture && !item.textures ? { textures: { diffuse: legacyTexture(item.texture) } } : {}) } : {}
            // a group the layer gives no look of its own is drawn in the referencing prim's, as USD composes it
            const surfaces: Surface[] = looks.length ? looks.map((look) => look.unauthored ? own : { ...look, vertexColors: true }) : [own]
            const materials = looks.length
                ? looks.map((look, index) => look.unauthored ? this.#material(color, alpha, surfaces[index]) : this.#material("#ffffff", opacity * (look.color?.[3] ?? 1), surfaces[index]))
                : [this.#material(color, alpha, surfaces[0])]
            const mesh = new THREE.Mesh(shape, materials.length === 1 ? materials[0] : materials)
            // A room drawn from a description has to take part in the lighting. Without these nothing
            // occludes anything: a desk's recessed panel comes out brighter than its own side,
            // because all that is left is which way a face points at the lights.
            mesh.castShadow = kind === "visual"
            mesh.receiveShadow = kind === "visual"
            mesh.userData.kind = kind
            mesh.userData.meshFile = item.type === "mesh"
            // the images each material reads, hung on once the files are in (they arrive after the shape)
            mesh.userData.surfaces = surfaces
            // a gprim has no st of its own: its images are laid over its extent
            mesh.userData.textureSpan = item.type === "mesh" ? null : spanOf(item)
            mesh.userData.textured = mesh.material
            mesh.matrixAutoUpdate = false
            mesh.matrix.copy(originMatrix(item.origin))
            if (item.scale) {
                mesh.matrix.scale(new THREE.Vector3(...item.scale))
            }
            group.add(mesh)
            added = true
        }
        this.#hangTextures()
        if (added) {
            this.#applyVisibility()
            this.#applyTextures()
            if (this.#tint) {
                this.tint(this.#tint.color, this.#tint.opacity)
            }
        }
        return added
    }

    /** true once any link draws splats */
    get hasSplats(): boolean {
        return [...this.links.values()].some((group) => group.userData.hasSplats)
    }

    /** Each object shown by the display mode (visual / collision), its link's group (or, in none, the robot's) toggle,
     * and its file's: splats, or meshes (a static link's by the static meshes toggle). */
    #applyVisibility() {
        for (const [name, link] of this.links) {
            const group = this.#groups.get(name)
            const linkShown = group === undefined ? this.#parts.robot : this.#parts.groups[group] ?? true
            const meshesShown = this.#static.has(name) ? this.#parts.staticMeshes : this.#parts.meshes
            for (const object of link.children) {
                const kind = object.userData.kind as string | undefined
                if (!kind) {
                    continue
                }
                const fileShown = object.userData.splat ? this.#parts.splats : object.userData.meshFile ? meshesShown : true
                object.visible = (this.#display === "both" || this.#display === kind) && linkShown && fileShown
            }
        }
    }

    /** Places every link for these joint positions. */
    pose(positions: JointPositions) {
        for (const [name, pose] of this.kinematics.linkPoses(positions)) {
            const group = this.links.get(name)
            if (group) {
                group.matrix.copy(pose)
                group.matrixWorldNeedsUpdate = true
            }
        }
    }

    /** Hides each link that sits where `other`'s does (within ~3 mm and ~1°): a ghost shows only what would move, and
     * never z-fights the real robot where they coincide. */
    showOnlyMoved(other: RobotModel) {
        for (const [name, group] of this.links) {
            const there = other.links.get(name)?.matrix.elements
            const here = group.matrix.elements
            group.visible = !there || here.some((value, index) => Math.abs(value - there[index]) > (index >= 12 ? 0.003 : 0.02))
        }
    }

    /** One color for every visual mesh (viser's target and preview ghosts). */
    tint(color: THREE.ColorRepresentation, opacity: number) {
        this.#tint = { color, opacity }
        this.root.traverse((object) => {
            const mesh = object as THREE.Mesh
            if (mesh.isMesh && mesh.userData.kind === "visual") {
                for (const material of [mesh.userData.textured, mesh.userData.plain].flat() as (THREE.MeshStandardMaterial | undefined)[]) {
                    if (material) {
                        material.color.set(color)
                        material.opacity = opacity
                        material.transparent = opacity < 1
                        material.depthWrite = opacity >= 1
                    }
                }
            }
        })
    }

    /** Gives each material the images it reads once their files have arrived (the shape is drawn before them). */
    #hangTextures() {
        if (!this.textureFiles?.size) {
            return
        }
        for (const link of this.links.values()) {
            for (const object of link.children) {
                const mesh = object as THREE.Mesh
                const surfaces = mesh.userData.surfaces as Surface[] | undefined
                if (!mesh.isMesh || !surfaces || mesh.userData.textureHung || !surfaces.some((surface) => surfaceImages(surface).length)) {
                    continue
                }
                const materials = [mesh.userData.textured].flat() as THREE.MeshStandardMaterial[]
                const span = mesh.userData.textureSpan as [number, number] | null
                const tile = span ? { span, metres: GPRIM_TILE_METRES } : undefined
                mesh.userData.textureHung = materials.every((material, index) => hangImages(material, surfaces[index] ?? {}, this.textureFiles!, tile))
            }
        }
    }

    #applyTextures() {
        this.root.traverse((object) => {
            const mesh = object as THREE.Mesh
            if (!mesh.isMesh || mesh.userData.kind !== "visual" || !mesh.userData.textured) {
                return
            }
            const textured = mesh.userData.textured as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[]
            if (!this.#textures && !mesh.userData.plain) {
                const plain = this.#material(this.#tint?.color ?? "#9aa0a6", [textured].flat()[0].opacity)
                plain.flatShading = true
                mesh.userData.plain = plain
            }
            mesh.material = this.#textures ? textured : mesh.userData.plain
        })
    }

    setDisplay(mode: DisplayMode) {
        this.#display = mode
        this.#applyVisibility()
    }

    /** Which parts show: the robot, each group, moving and static links' mesh files, splat files, each on or off. */
    setParts(parts: ModelParts) {
        this.#parts = { ...parts, groups: { ...parts.groups } }
        this.#applyVisibility()
    }

    /** Visual meshes in their materials (on) or plain flat grey, to see the geometry (off). */
    setTextures(on: boolean) {
        this.#textures = on
        this.#applyTextures()
    }

    /** Hides splats above this height (m) in their file's frame (a scene's is the world); null shows them all. */
    setSplatCutAbove(height: number | null) {
        this.#cutAbove = height
        this.root.traverse((object) => object.userData.splat && (object as SplatObject).setCutAbove(height))
    }

    dispose() {
        this.root.traverse((object) => {
            const mesh = object as THREE.Mesh
            // mesh geometries are shared between the real arm and the ghost: the owner disposes those
            if (mesh.isMesh && !mesh.geometry.userData.shared) {
                mesh.geometry.dispose()
            }
        })
        this.materials.forEach((material) => material.dispose())
    }
}

/** an image named only as a visual's `texture` (a description from before `textures`): a diffuse colour, tiled */
function legacyTexture(file: string): NonNullable<NonNullable<DescriptionGeometry["textures"]>["diffuse"]> {
    return { file, channel: "rgb", wrapS: "repeat", wrapT: "repeat", colorSpace: "auto" }
}
