// The three.js model of a robot description (dimos-react's RobotDescription: a URDF read by parseUrdf), posed by its Kinematics, with its links' groups, meshes and Gaussian splats shown or hidden. The
// description itself, its forward kinematics and IK are dimos-react's (dimos-react/three).
import * as THREE from "three"
import type { DescriptionGeometry, JointPositions, Origin, RobotDescription } from "dimos-react/three"
import { Kinematics, meshLooks } from "dimos-react/three"
import type { SplatAsset, SplatObject } from "./splats.ts"

export { basePose, Kinematics, urdfPositions } from "dimos-react/three"
export type { DescriptionGeometry, DescriptionJoint, DescriptionLink, JointPositions, Origin, RobotDescription } from "dimos-react/three"

const originMatrix = (origin: Origin) =>
    new THREE.Matrix4().compose(new THREE.Vector3(...origin.xyz), new THREE.Quaternion(...origin.quat), new THREE.Vector3(1, 1, 1))

export type DisplayMode = "visual" | "collision" | "both"

/** A material's finish as the description states it (UsdPreviewSurface's roughness, metallic and ior). */
type Finish = Pick<DescriptionGeometry, "roughness" | "metallic" | "ior">

/** How much of a surface one tile of its texture covers. Concrete at a couple of metres a tile
 * reads as a slab; stretched whole over a room it is a smear. */
const TEXTURE_TILE_METRES = 2

/** How far a shape reaches across the two axes a texture is laid along. */
function spanOf(item: DescriptionGeometry): [number, number] {
    const scale = item.scale ?? [1, 1, 1]
    if (item.size) {
        return [Math.abs(item.size[0] * scale[0]), Math.abs(item.size[1] * scale[1])]
    }
    const across = (item.radius ?? 0.5) * 2
    return [Math.abs(across * scale[0]), Math.abs((item.length ?? across) * scale[1])]
}
/** A UsdUVTexture's image on its material, for a top-level shape and a mesh layer alike: the material's colour is the texture's scale, which multiplies it as USD has it. */
function hangTexture(material: THREE.MeshStandardMaterial, texture: THREE.Texture) {
    material.map = texture
    material.needsUpdate = true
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
    readonly materials: THREE.MeshPhysicalMaterial[] = []

    /** `splats`: splat files by URI (core/urdfSource.ts), drawn where a visual names one; none for ghosts */
    constructor(readonly kinematics: Kinematics, geometries: Map<string, THREE.BufferGeometry>, look: { color?: string; opacity?: number; collisionColor?: string } = {}, readonly splats?: Map<string, SplatAsset>, readonly textureFiles?: Map<string, THREE.Texture>) {
        const material = (color: THREE.ColorRepresentation, alpha: number, finish: Finish = {}) => {
            // the material's own finish where the description states one (a USD material does), else a dull plastic
            const made = new THREE.MeshPhysicalMaterial({ color, roughness: finish.roughness ?? 0.55, metalness: finish.metallic ?? 0.1, transparent: alpha < 1, opacity: alpha, depthWrite: alpha >= 1 })
            if (finish.ior !== undefined) {
                made.ior = Math.max(1, finish.ior)
                // an ior of 1 is no interface at all: no reflection at any angle, as Blender renders it
                made.specularIntensity = finish.ior <= 1 ? 0 : 1
            }
            this.materials.push(made)
            return made
        }
        const shapeOf = (geometry: DescriptionGeometry, geometries: Map<string, THREE.BufferGeometry>): THREE.BufferGeometry | null => {
            switch (geometry.type) {
                case "mesh":
                    return geometry.geometry ?? (geometry.mesh ? geometries.get(geometry.mesh) ?? null : null)
                case "box":
                    return new THREE.BoxGeometry(...(geometry.size ?? [0.1, 0.1, 0.1]))
                case "sphere":
                    return new THREE.SphereGeometry(geometry.radius ?? 0.05, 24, 16)
                case "plane":
                    return new THREE.PlaneGeometry(geometry.size?.[0] ?? 1, geometry.size?.[1] ?? 1)
                case "cylinder": {
                    // URDF cylinders run along z; three's along y
                    const cylinder = new THREE.CylinderGeometry(geometry.radius ?? 0.05, geometry.radius ?? 0.05, geometry.length ?? 0.1, 24)
                    cylinder.rotateX(Math.PI / 2)
                    return cylinder
                }
                case "capsule": {
                    // a USD capsule: `length` between its caps, along z
                    const capsule = new THREE.CapsuleGeometry(geometry.radius ?? 0.05, geometry.length ?? 0.1, 8, 24)
                    capsule.rotateX(Math.PI / 2)
                    return capsule
                }
                case "cone": {
                    // a USD cone, along z
                    const cone = new THREE.ConeGeometry(geometry.radius ?? 0.05, geometry.length ?? 0.1, 24)
                    cone.rotateX(Math.PI / 2)
                    return cone
                }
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
    readonly #material: (color: THREE.ColorRepresentation, alpha: number, finish?: Finish) => THREE.MeshPhysicalMaterial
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
                ? this.#look.collisionColor ?? "#ff8a3d" // theme-ok: data color (a palette or a message's look), not style
                : this.#look.color ?? (item.color ? new THREE.Color(item.color[0], item.color[1], item.color[2]) : "#d9dde3") // theme-ok: data color (a palette or a message's look), not style
            const made = this.#material(color, kind === "collision" ? Math.min(opacity, 0.45) : opacity * (item.color?.[3] ?? 1), kind === "visual" ? item : {})
            // a file of many parts colours each by its own material (a USD mesh layer does), with no colour over it
            const own = kind === "visual" && !this.#look.color && !item.color
            if (own && shape.attributes.color) {
                made.vertexColors = true
                made.color.setRGB(1, 1, 1)
            }
            // a USD mesh layer's groups each in their own material, its texture hung once that file is in
            const looks = own ? meshLooks(shape) : []
            const parts = looks.map((look) => {
                const [red, green, blue, alpha] = look.color ?? [1, 1, 1, 1]
                const part = this.#material(new THREE.Color(red, green, blue), opacity * alpha, look)
                part.userData.textureUri = look.texture
                return part
            })
            const mesh = new THREE.Mesh(shape, parts.length ? parts : made)
            // A room drawn from a description has to take part in the lighting. Without these nothing
            // occludes anything: a desk's recessed panel comes out brighter than its own side,
            // because all that is left is which way a face points at the lights.
            mesh.castShadow = kind === "visual"
            mesh.receiveShadow = kind === "visual"
            mesh.userData.kind = kind
            mesh.userData.meshFile = item.type === "mesh"
            // the picture the material named, hung on once the file is in (it arrives after the shape)
            mesh.userData.textureUri = item.texture
            mesh.userData.textureSpan = spanOf(item)
            mesh.userData.textured = mesh.material
            mesh.userData.textureHung = parts.length > 0 && parts.every((part) => !part.userData.textureUri)
            mesh.matrixAutoUpdate = false
            mesh.matrix.copy(originMatrix(item.origin))
            if (item.scale) {
                mesh.matrix.scale(new THREE.Vector3(...item.scale))
            }
            group.add(mesh)
            added = true
        }
        added = this.#hangTextures() || added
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

    /** Each visual mesh in its own material (URDF colours), or with textures off a flat-shaded grey at the same opacity. */
    /**
     * Give each shape the picture its material named, once that file has arrived.
     *
     * The shape is drawn before its image is fetched, so this runs on every fill rather than at
     * build time. One tile is cloned per shape because the repeat differs: a tile stretched whole
     * across eighteen metres of floor is a blur, so it is laid at a fixed size in metres and the
     * shape's own extent says how many times that is.
     */
    #hangTextures(): boolean {
        if (!this.textureFiles?.size) {
            return false
        }
        let hung = false
        for (const link of this.links.values()) {
            for (const object of link.children) {
                const mesh = object as THREE.Mesh
                const uri = mesh.userData.textureUri as string | undefined
                if (mesh.isMesh && Array.isArray(mesh.userData.textured) && !mesh.userData.textureHung) {
                    hung = this.#hangLayerTextures(mesh, mesh.userData.textured) || hung
                }
                if (!mesh.isMesh || !uri || mesh.userData.textureHung) {
                    continue
                }
                const source = this.textureFiles.get(uri)
                if (!source) {
                    continue
                }
                const span = (mesh.userData.textureSpan as [number, number] | undefined) ?? [1, 1]
                const tile = source.clone()
                tile.needsUpdate = true
                tile.repeat.set(Math.max(1, span[0] / TEXTURE_TILE_METRES), Math.max(1, span[1] / TEXTURE_TILE_METRES))
                for (const material of [mesh.userData.textured, mesh.material] as (THREE.MeshStandardMaterial | undefined)[]) {
                    if (material && "map" in material) {
                        hangTexture(material, tile)
                    }
                }
                mesh.userData.textureHung = true
                hung = true
            }
        }
        return hung
    }

    /** A mesh layer's images on the materials naming them, laid by the layer's own uvs. */
    #hangLayerTextures(mesh: THREE.Mesh, materials: THREE.MeshStandardMaterial[]): boolean {
        let hung = false
        for (const material of materials) {
            const source = material.userData.textureUri ? this.textureFiles?.get(material.userData.textureUri) : undefined
            if (source && material.map !== source) {
                hangTexture(material, source)
                hung = true
            }
        }
        mesh.userData.textureHung = materials.every((material) => !material.userData.textureUri || material.map)
        return hung
    }

    #applyTextures() {
        this.root.traverse((object) => {
            const mesh = object as THREE.Mesh
            if (!mesh.isMesh || mesh.userData.kind !== "visual" || !mesh.userData.textured) {
                return
            }
            const textured = mesh.userData.textured as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[]
            if (!this.#textures && !mesh.userData.plain) {
                const plain = this.#material(this.#tint?.color ?? "#9aa0a6", [textured].flat()[0].opacity) // theme-ok: data color (a palette or a message's look), not style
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
