// The theme-test page's sections (?section=<name>): each is the page with one layout and, for some, one thing opened
// (a drawer, an overlay, a modal), so every themed part shows on the first screen at desktop and phone size.
// docs/theme-inventory.md lists them. Imports nothing of the app's.

export interface Arrangement {
    stage: string | null
    left: string[]
    right: string[]
    collapsed?: string[]
}

export interface Section {
    name: string
    /** what it shows (docs) */
    about: string
    desktop: Arrangement
    /** the phone's one panel */
    phone: string
    /** no blueprint running (the first-run message) */
    noRun?: boolean
    /** what to open once the page is up: a store action or a click (main.tsx) */
    open?: "drawer" | "palette" | "help" | "network" | "gamepad" | "menu" | "layers" | "folds" | "cog:scene" | "cog:map" | "cog:camera:1" | "cog:plot:1"
    /** extra localStorage entries, raw strings */
    local?: Record<string, string>
    settings(mobile: boolean): Record<string, unknown>
}

const FIXED = ["map", "scene", "settings", "tf", "logs"]

export const KEYS = {
    tf: "dimos/tf/tf2_msgs.TFMessage",
    map: "dimos/global_map/sensor_msgs.PointCloud2",
    lidar: "dimos/lidar/sensor_msgs.PointCloud2",
    costmap: "dimos/global_costmap/nav_msgs.OccupancyGrid",
    path: "dimos/path/nav_msgs.Path",
    odom: "dimos/odom/nav_msgs.Odometry",
    markers: "dimos/markers/visualization_msgs.MarkerArray",
    poses: "dimos/frontiers/geometry_msgs.PoseArray",
    robot: "dimos/render_file_request/std_msgs.String",
    cmdVel: "dimos/cmd_vel/geometry_msgs.Twist",
    color: "dimos/color_image/sensor_msgs.Image",
    depth: "dimos/depth_image/sensor_msgs.Image",
    speed: "dimos/speed/std_msgs.Float32",
    battery: "dimos/battery/sensor_msgs.BatteryState",
    nav: "dimos/nav_status/actionlib_msgs.GoalStatus",
    detections: "dimos/detections/vision_msgs.Detection3DArray",
}

function arrangement(layout: Arrangement) {
    const used = new Set([layout.stage, ...layout.left, ...layout.right])
    return {
        stage: layout.stage,
        left: layout.left,
        right: layout.right,
        floating: [],
        collapsed: layout.collapsed ?? [],
        leftWidth: 340,
        rightWidth: 360,
        weights: {},
        floatMemory: {},
        closed: FIXED.filter((id) => !used.has(id)),
    }
}

const phoneArrangement = (panel: string) => ({ ...arrangement({ stage: panel, left: [], right: [] }) })

const PLOT = {
    id: 1,
    title: "Speed",
    series: [
        { id: "a", key: KEYS.speed, field: "data", color: "#4fc3f7", label: "speed (m/s)" }, // theme-ok: theme-test sample data
        { id: "b", key: KEYS.odom, field: "twist.twist.angular.z", color: "#ffb74d", label: "turn (rad/s)", right: true }, // theme-ok: theme-test sample data
    ],
    historyS: 30,
    legend: true,
    grid: true,
    stats: true,
}

/** this viewer's own copy of the layout (localStorage lv.workspace) */
export const workspaceOf = (section: Section, mobile: boolean) => mobile ? phoneArrangement(section.phone) : arrangement(section.desktop)

/** the backend settings (api/settings) a section starts from */
function settingsFor(layout: Arrangement, phone: string) {
    const used = new Set([layout.stage, ...layout.left, ...layout.right, phone])
    return (_mobile: boolean) => {
        return {
            "lv.layout.desktop": { arrangement: arrangement(layout) },
            "lv.layout.phone": { arrangement: phoneArrangement(phone) },
            // only the cameras the layout shows (a camera it doesn't name would go to the top of the left rail)
            "lv.cameras": { panels: [{ id: 1, key: KEYS.color, overlay: "" }, { id: 2, key: KEYS.depth, overlay: "" }].filter((camera) => used.has(`camera:${camera.id}`)) },
            "lv.plots": { plots: used.has("plot:1") ? [PLOT] : [] },
            // a still picture never counts as a stalled camera (Settings → Advanced's stall and reconnect times)
            "lv.view": { fixedFrame: "world", follow: true, followTurns: false, robotModel: true, viewCube: true, cameraStallS: 3600, cameraReconnectS: 3600 },
        }
    }
}

function section(name: string, about: string, desktop: Arrangement, phone: string, more: Partial<Section> = {}): Section {
    return { name, about, desktop, phone, settings: settingsFor(desktop, phone), ...more }
}

/** the 2D map: the costmap drawn over the lidar map (ui/mapLayout.ts) */
const COSTMAP_OVER = { "lv.map2d": JSON.stringify({ source: "lidar", overlay: KEYS.costmap }) }

/** Settings' folds (dimos-react Disclosure persistKey, JSON booleans), open */
const FOLDS_OPEN = Object.fromEntries(["keys", "gamepad", "joy", "profile", "robotModel"].map((fold) => [`lv.settings.advanced.${fold}`, "true"]))

const MAIN: Arrangement = { stage: "scene", left: ["map", "camera:1"], right: ["plot:1", "tf"], collapsed: ["tf"] }

export const SECTIONS: Section[] = [
    section("main", "the 3D view (point cloud map, lidar, costmap, robot, path, markers, poses, TF axes, grid) with the 2D map, a camera, a plot, the bottom bar; phone: the 3D view with its corner buttons and thumb sticks", MAIN, "scene"),
    section("panels", "the 2D map (costmap over the lidar map) in the main view, color and depth cameras, TF tree, logs", { stage: "map", left: ["camera:1", "camera:2"], right: ["tf", "logs"] }, "map", { local: COSTMAP_OVER }),
    section("settings", "the Settings panel (every group) beside the 3D view and the logs", { stage: "settings", left: ["scene"], right: ["logs"] }, "settings"),
    section("cameras", "camera panels (color, depth with its colormap) and the plot", { stage: "camera:1", left: ["camera:2"], right: ["plot:1"] }, "camera:1"),
    section("depth", "the depth camera panel", { stage: "camera:2", left: ["map"], right: ["scene"] }, "camera:2"),
    section("tf", "the TF tree panel and the logs", { stage: "tf", left: ["scene"], right: ["logs"] }, "tf"),
    section("logs", "the Logs panel at every level (debug to error, a record's chips) and the plot", { stage: "logs", left: ["plot:1"], right: ["tf"] }, "logs", { local: { "lv.logs.filter.v2": JSON.stringify({ level: "debug", query: "", group: "" }) } }),
    section("plot", "the plot panel (two series, legend, stats, right axis)", { stage: "plot:1", left: ["camera:1"], right: ["map"] }, "plot:1"),
    section("settings-open", "the Settings panel with every fold open (keyboard, gamepad, joystick topic, robot controls, robot model)", { stage: "settings", left: ["tf"], right: ["logs"] }, "settings", { open: "folds", local: FOLDS_OPEN }),
    section("drawer", "the Settings drawer (panel thumbnails, badges); phone: the panel list", MAIN, "scene", { open: "drawer" }),
    section("view-settings", "the 3D view's cog (follow, point style cards, shading, meshes, toggles); phone: the 3D view", MAIN, "scene", { open: "cog:scene" }),
    section("layers", "the 3D view's layers menu (point cloud rows, layer groups, per-type switches)", MAIN, "scene", { open: "layers" }),
    section("map-settings", "the 2D map's cog (source, overlay, colors); phone: the map", { stage: "map", left: ["scene"], right: ["tf"] }, "map", { open: "cog:map", local: COSTMAP_OVER }),
    section("camera-settings", "a camera's cog (topic, quality, overlay); phone: the camera", { stage: "camera:1", left: ["scene"], right: ["tf"] }, "camera:1", { open: "cog:camera:1" }),
    section("plot-settings", "the plot's cog (series picker, styles); phone: the plot", { stage: "plot:1", left: ["scene"], right: ["tf"] }, "plot:1", { open: "cog:plot:1" }),
    section("palette", "the / command palette", MAIN, "scene", { open: "palette" }),
    section("help", "the ? keyboard shortcut list", MAIN, "scene", { open: "help" }),
    section("network", "the Network modal (link history, consumers)", MAIN, "scene", { open: "network" }),
    section("gamepad", "the gamepad remapping modal (Settings → Gamepad → Remap buttons)", { stage: "settings", left: ["scene"], right: ["tf"] }, "settings", { open: "gamepad", local: FOLDS_OPEN }),
    section("menu", "the 3D view's right-click menu", MAIN, "scene", { open: "menu" }),
    section("onboarding", "the first-run message (no blueprint running) over an empty main view", { stage: null, left: [], right: [] }, "scene", { noRun: true }),
]
