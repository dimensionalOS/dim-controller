// The page without its 3D view (no three.js, no WebGL): the drive core (core/driveCore.ts) and what the bar, the drive
// controls, the cameras and the RPC buttons need: video, the backend's events, the arm planner, named locations, and the
// tf feed, held until the 3D view's tree takes it. The 3D view (core/app.ts's ViewerApp, src/scene.ts's chunk) loads
// after the page is up and attaches itself here (`view3d`); the UI reads the stores, window.__page exposes this for tests.
import { HIDDEN_GRACE_MS, setHiddenGraceMs, VideoSources } from "./video.ts"
import type { Drive } from "./drive.ts"
import type { JoyPublisher } from "./joy.ts"
import type { Connection } from "./transport.ts"
import type { ArmControl } from "./arm.ts"
import type { RunWatch } from "./runs.ts"
import type { TfIssue } from "./tfCheck.ts"
import type { RobotProfile, RobotType } from "../profile/types.ts"
import type { ViewerApp } from "./app.ts"
import { DriveCore } from "./driveCore.ts"
import { Manipulation } from "./manipulation.ts"
import { NamedLocations } from "./namedLocations.ts"
import { PageEvents } from "./pageEvents.ts"
import { feedTf, TfReceiver } from "./tfFeed.ts"
import { Store } from "./store.ts"

export class PageApp {
    readonly core: DriveCore
    readonly connection: Connection
    readonly settings: DriveCore["settings"]
    /** the robot type in use, whether it was picked or auto, and why */
    readonly robot: Store<{ type: RobotType; auto: boolean; reason: string }>
    readonly drive: Drive
    /** the raw input as Joy on /joystick (core/joy.ts) */
    readonly joy: JoyPublisher
    /** the arm panel's commands (used when the robot type is arm; core/arm.ts) */
    readonly arm: ArmControl
    /** what's running (Desktop's /gateways/dimos/active, live on its zenoh events): the first-run messages and the drive topic */
    readonly runs: RunWatch
    readonly video: VideoSources
    /** viser's planning workflow in the arm mode (core/manipulation.ts) */
    readonly manipulation = new Manipulation()
    /** dimos's NamedLocations module: its locations (null until it answers), edits and go to (core/namedLocations.ts) */
    readonly namedLocations: NamedLocations
    /** the backend's events (core/pageEvents.ts) */
    readonly events: PageEvents
    /** tf as it arrives, until the 3D view's tree takes it (core/tfFeed.ts) */
    readonly tf = new TfReceiver()
    /** the fixed frame in use and where the robot is (for the UI; the 3D view keeps it) */
    readonly frameInfo = new Store<{ fixedFrame: string; robotFound: boolean; followFound: boolean }>({ fixedFrame: "", robotFound: false, followFound: false })
    /** what's wrong with the TF tree (core/tfCheck.ts; the 3D view checks it) */
    readonly tfIssues = new Store<{ issues: TfIssue[] }>({ issues: [] })
    /** the 3D view, once it's here */
    readonly view3d = new Store<{ app: ViewerApp | null }>({ app: null })

    constructor(core = new DriveCore()) {
        this.core = core
        this.settings = core.settings
        this.robot = core.robot
        this.connection = core.connection
        this.drive = core.drive
        this.joy = core.joy
        this.arm = core.arm
        this.runs = core.runs
        this.video = new VideoSources(this.connection)
        const applyGrace = () => setHiddenGraceMs((this.settings.get().cameraHiddenGraceS ?? HIDDEN_GRACE_MS / 1000) * 1000)
        applyGrace()
        this.settings.subscribe(applyGrace)
        this.manipulation.watch()
        this.namedLocations = new NamedLocations(this.connection)
        this.events = new PageEvents(this)
        feedTf(this.connection, this.tf)
    }

    /** Reconnect (core/driveCore.ts) */
    reconnect() {
        return this.core.reconnect()
    }

    /** the robot profile in use (it changes with Settings → Robot, or when auto changes its mind) */
    get profile(): RobotProfile {
        return this.core.profile
    }
}
