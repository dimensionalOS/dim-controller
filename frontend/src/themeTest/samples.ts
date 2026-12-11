// The theme-test page's robot: fixed sample messages (no randomness; one seeded sequence), each topic's bytes as the
// bus would carry them. A small room: walls and furniture as a point cloud map, a lidar sweep, a costmap, the robot
// (a URDF of boxes and cylinders) part way along a planned path, markers, frontier poses, detections.
import { encode } from "../core/lcm/lcm.ts"
import { KEYS } from "./sections.ts"
import { T0 } from "./env.ts"

const stamp = { sec: Math.floor(T0 / 1000), nsec: 0 }
const header = (frame_id: string) => ({ seq: 0, stamp, frame_id })

/** a fixed pseudo-random sequence (same numbers every load) */
function seeded(seed: number) {
    let state = seed >>> 0
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0
        return state / 2 ** 32
    }
}

const yawQuaternion = (yaw: number) => ({ x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) })

/** where the robot is: 1/3 of the way along its path */
export const ROBOT = { x: 1.2, y: 0.6, yaw: 0.5 }

function cloud(frame: string, points: number[][]) {
    const data = new Uint8Array(points.length * 16)
    const view = new DataView(data.buffer)
    points.forEach(([x, y, z], index) => {
        view.setFloat32(index * 16, x, true)
        view.setFloat32(index * 16 + 4, y, true)
        view.setFloat32(index * 16 + 8, z, true)
        view.setFloat32(index * 16 + 12, z, true)
    })
    return encode("sensor_msgs.PointCloud2", {
        header: header(frame),
        height: 1,
        width: points.length,
        fields: [
            { name: "x", offset: 0, datatype: 7, count: 1 },
            { name: "y", offset: 4, datatype: 7, count: 1 },
            { name: "z", offset: 8, datatype: 7, count: 1 },
            { name: "intensity", offset: 12, datatype: 7, count: 1 },
        ],
        is_bigendian: false,
        point_step: 16,
        row_step: 16 * points.length,
        data,
        is_dense: true,
    })
}

/** the room: walls 2.4 m high around (-3..7, -3..5), a table, a shelf, a box, a sparse floor */
function roomPoints(): number[][] {
    const random = seeded(7)
    const points: number[][] = []
    const wall = (x0: number, y0: number, x1: number, y1: number, top = 2.4) => {
        const length = Math.hypot(x1 - x0, y1 - y0)
        for (let s = 0; s <= length; s += 0.08) {
            for (let z = 0; z <= top; z += 0.1) {
                const t = s / length
                points.push([x0 + (x1 - x0) * t + (random() - 0.5) * 0.02, y0 + (y1 - y0) * t + (random() - 0.5) * 0.02, z])
            }
        }
    }
    wall(-3, -3, 7, -3)
    wall(7, -3, 7, 5)
    wall(7, 5, -3, 5)
    wall(-3, 5, -3, 1.2)
    wall(-3, -0.2, -3, -3)
    // a doorway's frame and a low wall splitting the room
    wall(2.5, 5, 2.5, 2.2, 1.1)
    const box = (cx: number, cy: number, sx: number, sy: number, sz: number) => {
        for (let x = -sx / 2; x <= sx / 2; x += 0.06) {
            for (let y = -sy / 2; y <= sy / 2; y += 0.06) {
                points.push([cx + x, cy + y, sz])
            }
        }
        for (let z = 0; z <= sz; z += 0.08) {
            for (let x = -sx / 2; x <= sx / 2; x += 0.08) {
                points.push([cx + x, cy - sy / 2, z], [cx + x, cy + sy / 2, z])
            }
            for (let y = -sy / 2; y <= sy / 2; y += 0.08) {
                points.push([cx - sx / 2, cy + y, z], [cx + sx / 2, cy + y, z])
            }
        }
    }
    box(4.5, 3.6, 1.6, 0.8, 0.75)
    box(6.4, -1.0, 0.5, 1.8, 1.9)
    box(-1.6, 3.6, 0.6, 0.6, 0.5)
    for (let x = -3; x <= 7; x += 0.6) {
        for (let y = -3; y <= 5; y += 0.6) {
            points.push([x + (random() - 0.5) * 0.1, y + (random() - 0.5) * 0.1, 0])
        }
    }
    return points
}

/** one lidar sweep from the robot (in lidar_link): rays to the room's walls */
function lidarPoints(): number[][] {
    const points: number[][] = []
    for (let ring = 0; ring < 8; ring++) {
        const pitch = -0.25 + ring * 0.05
        for (let step = 0; step < 360; step += 1.5) {
            const angle = (step * Math.PI) / 180
            const range = 2.2 + 1.2 * Math.abs(Math.sin(angle * 2)) + 0.4 * Math.cos(angle * 5)
            points.push([range * Math.cos(angle), range * Math.sin(angle), Math.max(-0.4, range * Math.tan(pitch))])
        }
    }
    return points
}

function costmap() {
    const resolution = 0.1
    const width = 100, height = 80
    const origin = { x: -3, y: -3 }
    const data = new Int8Array(width * height)
    for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
            const x = origin.x + column * resolution, y = origin.y + row * resolution
            const toWall = Math.min(x + 3, 7 - x, y + 3, 5 - y, x > 4.5 - 1.2 && x < 4.5 + 1.2 && y > 3.6 - 0.8 ? Math.max(Math.abs(x - 4.5) - 0.8, Math.abs(y - 3.6) - 0.4) : 9, Math.max(Math.abs(x - 6.4) - 0.25, Math.abs(y + 1) - 0.9))
            const cell = toWall <= 0.1 ? 100 : toWall < 0.6 ? Math.round(99 - (toWall - 0.1) * 160) : 0
            data[row * width + column] = x > 6.5 && y > 3.5 ? -1 : cell
        }
    }
    return encode("nav_msgs.OccupancyGrid", {
        header: header("world"),
        info: { map_load_time: stamp, resolution, width, height, origin: { position: { x: origin.x, y: origin.y, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } },
        data,
    })
}

const PATH = Array.from({ length: 40 }, (_, index) => {
    const t = index / 39
    return { x: -0.5 + t * 5.2, y: -0.4 + 2.6 * Math.sin(t * Math.PI * 0.9), z: 0 }
})

function path() {
    return encode("nav_msgs.Path", {
        header: header("world"),
        poses: PATH.map((position) => ({ header: header("world"), pose: { position, orientation: { x: 0, y: 0, z: 0, w: 1 } } })),
    })
}

function tf() {
    const edge = (parent: string, child: string, x: number, y: number, z: number, yaw = 0) => ({
        header: header(parent),
        child_frame_id: child,
        transform: { translation: { x, y, z }, rotation: yawQuaternion(yaw) },
    })
    return encode("tf2_msgs.TFMessage", {
        transforms: [
            edge("world", "odom", 0, 0, 0),
            edge("odom", "base_link", ROBOT.x, ROBOT.y, 0, ROBOT.yaw),
            edge("base_link", "lidar_link", 0.12, 0, 0.32),
            edge("base_link", "camera_link", 0.28, 0, 0.22),
            edge("camera_link", "camera_optical", 0, 0, 0, 0),
        ],
    })
}

function odometry(turn = 0.18) {
    return encode("nav_msgs.Odometry", {
        header: header("world"),
        child_frame_id: "base_link",
        pose: { pose: { position: { x: ROBOT.x, y: ROBOT.y, z: 0 }, orientation: yawQuaternion(ROBOT.yaw) }, covariance: new Array(36).fill(0) },
        twist: { twist: { linear: { x: 0.42, y: 0, z: 0 }, angular: { x: 0, y: 0, z: turn } }, covariance: new Array(36).fill(0) },
    })
}

function markers() {
    const marker = (id: number, type: number, x: number, y: number, z: number, scale: number[], color: number[], text = "") => ({
        header: header("world"),
        ns: "theme_test",
        id,
        type,
        action: 0,
        pose: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        scale: { x: scale[0], y: scale[1], z: scale[2] },
        color: { r: color[0], g: color[1], b: color[2], a: color[3] },
        lifetime: { sec: 0, nsec: 0 },
        frame_locked: false,
        points: [],
        colors: [],
        text,
        mesh_resource: "",
        mesh_use_embedded_materials: false,
    })
    return encode("visualization_msgs.MarkerArray", {
        markers: [
            marker(1, 1, 4.7, 2.2, 0.25, [0.5, 0.5, 0.5], [0.95, 0.35, 0.3, 0.9]),
            marker(2, 2, 2.6, -1.8, 0.3, [0.4, 0.4, 0.4], [0.3, 0.8, 0.45, 0.9]),
            marker(3, 3, -1.5, 1.8, 0.4, [0.3, 0.3, 0.8], [0.35, 0.55, 0.95, 0.9]),
            marker(4, 9, 4.7, 2.2, 0.85, [0.3, 0.3, 0.3], [1, 1, 1, 1], "goal"),
        ],
    })
}

function poses() {
    const list = [[5.5, -2.2, 2.4], [-2.2, 4.2, -0.8], [6.2, 4.2, 3.6], [0.5, 4.3, 1.6]]
    return encode("geometry_msgs.PoseArray", {
        header: header("world"),
        poses: list.map(([x, y, yaw]) => ({ position: { x, y, z: 0.05 }, orientation: yawQuaternion(yaw) })),
    })
}

function detections() {
    const detection = (id: string, label: string, x: number, y: number, z: number, sx: number, sy: number, sz: number) => ({
        header: header("world"),
        results: [{ hypothesis: { class_id: label, score: 0.91 }, pose: { pose: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, covariance: new Array(36).fill(0) } }],
        bbox: { center: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, size: { x: sx, y: sy, z: sz } },
        id,
    })
    return encode("vision_msgs.Detection3DArray", {
        header: header("world"),
        detections: [detection("1", "chair", -1.6, 3.6, 0.45, 0.6, 0.6, 0.9), detection("2", "person", 3.4, 0.4, 0.85, 0.5, 0.4, 1.7)],
    })
}

const URDF = `<?xml version="1.0"?>
<robot name="theme_test_rover">
  <material name="body"><color rgba="0.82 0.84 0.88 1"/></material>
  <material name="tire"><color rgba="0.12 0.12 0.14 1"/></material>
  <material name="sensor"><color rgba="0.2 0.5 0.9 1"/></material>
  <link name="base_link"><visual><origin xyz="0 0 0.16"/><geometry><box size="0.6 0.4 0.16"/></geometry><material name="body"/></visual></link>
  <link name="lidar_link"><visual><geometry><cylinder radius="0.06" length="0.07"/></geometry><material name="sensor"/></visual></link>
  <joint name="lidar_joint" type="fixed"><parent link="base_link"/><child link="lidar_link"/><origin xyz="0.12 0 0.32"/></joint>
  ${[[0.2, 0.23], [0.2, -0.23], [-0.2, 0.23], [-0.2, -0.23]].map(([x, y], index) => `
  <link name="wheel_${index}"><visual><origin rpy="1.5708 0 0"/><geometry><cylinder radius="0.09" length="0.06"/></geometry><material name="tire"/></visual></link>
  <joint name="wheel_${index}_joint" type="continuous"><parent link="base_link"/><child link="wheel_${index}"/><origin xyz="${x} ${y} 0.09"/><axis xyz="0 1 0"/></joint>`).join("")}
</robot>`

/** a files.File reply: f64 stamp, u32 uri length, uri, data (dimos-react decodeMeshFile) */
function file(uri: string, text: string) {
    const name = new TextEncoder().encode(uri)
    const data = new TextEncoder().encode(text)
    const bytes = new Uint8Array(12 + name.length + data.length)
    const view = new DataView(bytes.buffer)
    view.setFloat64(0, T0 / 1000, true)
    view.setUint32(8, name.length, true)
    bytes.set(name, 12)
    bytes.set(data, 12 + name.length)
    return bytes
}

/** the clouds as the gateway's dimos_lcm_pointcloud2 encoding hands them over (positions, u8 intensity, frame) */
export function decodedClouds(): Record<string, { frameId: string; positions: Float32Array; intensity: Uint8Array }> {
    const of = (frameId: string, points: number[][]) => ({
        frameId,
        positions: new Float32Array(points.flat()),
        intensity: new Uint8Array(points.map(([, , z]) => Math.min(255, Math.max(0, Math.round(z * 100))))),
    })
    return { [KEYS.map]: of("world", roomPoints()), [KEYS.lidar]: of("lidar_link", lidarPoints()) }
}

/** each topic's messages (most have one; a plotted one has a history) */
export function samples(): Record<string, Uint8Array[]> {
    return {
        [KEYS.tf]: [tf()],
        [KEYS.map]: [cloud("world", roomPoints())],
        [KEYS.lidar]: [cloud("lidar_link", lidarPoints())],
        [KEYS.costmap]: [costmap()],
        [KEYS.path]: [path()],
        [KEYS.odom]: Array.from({ length: 60 }, (_, index) => odometry(0.18 + 0.12 * Math.cos(index / 9))),
        [KEYS.markers]: [markers()],
        [KEYS.poses]: [poses()],
        [KEYS.detections]: [detections()],
        [KEYS.speed]: Array.from({ length: 60 }, (_, index) => encode("std_msgs.Float32", { data: 0.35 + 0.25 * Math.sin(index / 6) + 0.05 * Math.sin(index * 1.7) })),
        [KEYS.battery]: [encode("sensor_msgs.BatteryState", { header: header("base_link"), voltage: 25.1, percentage: 0.64, present: true, cell_voltage: [], cell_temperature: [], location: "", serial_number: "" })],
        [KEYS.nav]: [encode("actionlib_msgs.GoalStatus", { goal_id: { stamp, id: "goal-1" }, status: 1, text: "driving to (4.20, 2.10)" })],
        [KEYS.robot]: [],
        [KEYS.cmdVel]: [],
        "dimos/file_info": [file("theme_test_rover.urdf", URDF)],
    }
}

/** the plot's samples arrive this far apart (ms), ending at T0 */
export const SAMPLE_SPACING_MS = 250
