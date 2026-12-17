// viser's manipulation panel for the arm mode: the selected planning groups, the target (joints per group and a TCP
// pose per pose-capable group, as viser's sliders and gizmos; a dragged pose's reach checked by the page's own IK),
// Plan / Preview / Execute / Cancel / Clear, and the planner's live state. The planner's RPCs are the page's own
// (core/planner.ts); the backend keeps the target and the plan, so the agent and other open pages see the same ones
// (the `manipulation` event).
import { enumValue, plannerCall, plannerState, jointStateMsg, poseStampedMsg, trajectoryOf } from "./planner.ts"
import { persistentStore, Store } from "./store.ts"

export type PlanningMode = "joint" | "cartesian"

export interface Pose {
    /** world frame */
    position: [number, number, number]
    orientation: [number, number, number, number]
    frame?: string
}

export interface ManipulationTarget {
    groups: string[]
    /** every selected group's joints (viser's sliders) */
    joints: Record<string, number>
    /** a TCP pose per selected group with a tip (viser's gizmos) */
    poses: Record<string, Pose>
    /** what was edited last: the sliders (joints) or a gizmo (cartesian); the other follows from the check */
    source: "joints" | "cartesian"
    preset?: string
}

export interface ManipulationPlan {
    id: string
    groups: string[]
    mode: PlanningMode
    duration: number
    jointNames: string[]
    times: number[]
    positions: number[][]
    target: ManipulationTarget
}

export interface PlanningGroup {
    id: string
    joint_names: string[]
    base_frame: string
    tip_frame: string | null
    has_gripper: boolean
}

interface EnumValue {
    name: string | null
    value: number
}

export interface PlannerState {
    operation_status: EnumValue
    execution_status: EnumValue
    has_pending_plan: boolean
    error: string | null
    groups: Record<string, {
        joints: { name: string[]; position: number[] } | null
        end_effector_pose: { frame_id: string; position: { x: number; y: number; z: number }; orientation: { x: number; y: number; z: number; w: number } } | null
        gripper_position: number | null
        joint_presets: Record<string, { name: string[]; position: number[] }>
    }>
}

export interface ManipulationOptions {
    mode: PlanningMode
    /** the next plan's speed scale, 0.05-1 */
    speed: number
    display: "visual" | "collision" | "both"
    obstacles: boolean
    grid: boolean
    /** the 3D arm, ghost and gizmo are drawn */
    interact: boolean
    /** the gizmo keeps one size on screen as the view zooms; off: a fixed size in the world, beside the arm */
    gizmoScalesWithView: boolean
    /** group -> the link its gizmo sits on, when not the planner's tip (or, without one, the group's last link) */
    gizmoLinks: Record<string, string>
}

/** a saved target, shown as a button (api/manipulation/poses: poses.yaml per URDF name) */
export interface SavedPose {
    name: string
    color?: string
    target: ManipulationTarget
}

export interface ManipulationState {
    /** whether a ManipulationModule answers (null: not asked yet) */
    available: boolean | null
    error: string | null
    planner: PlannerState | null
    groups: PlanningGroup[]
    /** viser's planning-group toggles */
    selected: string[]
    target: ManipulationTarget | null
    /** bumps on every target edit: a plan made for an older one is stale (viser's sequence ids) */
    targetSequence: number
    plan: ManipulationPlan | null
    /** the target sequence the plan was made for */
    planSequence: number | null
    /** the plan being previewed on the preview ghost: its id and when it started (performance.now) */
    preview: { id: string; startedAt: number } | null
    /** what the last action said: plan / execute / cancel / clear (viser's "Last result") */
    last: { action: string; ok: boolean; message: string } | null
    busy: string | null
    /** the gizmo pose's reach by the page's own IK (no collision check) */
    reach: { reachable: boolean; positionError: number; angleError: number } | null
}

/** a plan as the pages keep it: its trajectory thinned to at most this many points (a plan has a few hundred) */
const PREVIEW_POINTS = 120
const POLL_MS = 700
const WATCH_MS = 5000
export class Manipulation {
    readonly state = new Store<ManipulationState>({
        available: null,
        error: null,
        planner: null,
        groups: [],
        selected: [],
        target: null,
        targetSequence: 0,
        plan: null,
        planSequence: null,
        preview: null,
        last: null,
        busy: null,
        reach: null,
    })
    readonly options = persistentStore<ManipulationOptions>("lv.manip", { mode: "joint", speed: 1, display: "visual", obstacles: true, grid: true, interact: true, gizmoScalesWithView: false, gizmoLinks: {} })
    /** the poses saved for the loaded URDF (`robot`: its name; null until one loads) */
    readonly saved = new Store<{ robot: string | null; poses: SavedPose[]; error: string | null }>({ robot: null, poses: [], error: null })
    /** a gizmo's drag is moving the target and it isn't committed yet: polls keep it */
    readonly gizmo = new Store<{ dragging: boolean }>({ dragging: false })
    #polling: ReturnType<typeof setInterval> | null = null
    #inFlight = false
    #uncommitted = false
    /** bumps whenever this page sets the plan: a poll that started before then carries an older plan, not this one */
    #planEpoch = 0
    /** committed targets before the current one, newest last: undo steps back through them */
    #history: (ManipulationTarget | null)[] = []
    #committedTarget: ManipulationTarget | null = null

    #url(path: string): string {
        return new URL(path, location.href).href
    }

    async #call(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
        const response = await fetch(this.#url(path), {
            method,
            headers: body === undefined ? {} : { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        })
        const answer = await response.json().catch(() => ({ error: `${response.status} ${response.statusText}` }))
        if (!response.ok) {
            throw new Error(String(answer.error ?? response.statusText))
        }
        return answer
    }

    /** Whether a planner answers at all, every few seconds while nothing shows it (the full poll is setActive's). */
    watch() {
        setInterval(() => this.#polling === null && this.refresh(), WATCH_MS)
        this.refresh()
    }

    /** Polls the planner's state while the arm mode shows it. */
    setActive(active: boolean) {
        if (active && !this.#polling) {
            this.refresh()
            this.#polling = setInterval(() => this.refresh(), POLL_MS)
        } else if (!active && this.#polling) {
            clearInterval(this.#polling)
            this.#polling = null
        }
    }

    async refresh() {
        if (this.#inFlight || (typeof document !== "undefined" && document.hidden)) {
            return
        }
        this.#inFlight = true
        const planEpoch = this.#planEpoch
        try {
            // the planner's state and groups (its RPCs), and the target and plan the backend keeps
            const [state, listed, answer] = await Promise.all([plannerCall("get_state"), plannerCall("list_planning_groups"), this.#call("GET", "api/manipulation")])
            const groups = (listed as PlanningGroup[]) ?? []
            const known = new Set(groups.map((group) => group.id))
            const served = (answer.target as ManipulationTarget | null) ?? null
            // a target left from another blueprint's planner (its groups aren't this one's) is no target
            const target = this.#uncommitted ? this.state.get().target : served && served.groups.every((group) => known.has(group)) ? served : null
            this.state.update({
                available: true,
                error: null,
                planner: plannerState(state as Record<string, unknown>) as unknown as PlannerState,
                groups,
                target,
                ...(planEpoch === this.#planEpoch ? { plan: this.#samePlan(wholePlan(answer.plan as ManipulationPlan | null)) } : {}),
                ...(this.state.get().selected.length && this.state.get().selected.every((group) => known.has(group)) ? {} : { selected: defaultSelection(groups) }),
            })
            if (target && target.groups.length && !this.#uncommitted) {
                this.state.update({ selected: target.groups })
            }
        } catch (error) {
            this.state.update({ available: false, error: String(error) })
        } finally {
            this.#inFlight = false
        }
    }

    /** the plan held already when it's the same one (the preview's id and freshness stay put) */
    #samePlan(plan: ManipulationPlan | null): ManipulationPlan | null {
        const held = this.state.get().plan
        return plan && held && plan.id === held.id ? held : plan
    }

    groupById(id: string): PlanningGroup | undefined {
        return this.state.get().groups.find((group) => group.id === id)
    }

    /** The selected groups' measured joints. */
    currentJoints(groups = this.state.get().selected): Record<string, number> {
        const planner = this.state.get().planner
        const joints: Record<string, number> = {}
        for (const id of groups) {
            const measured = planner?.groups[id]?.joints
            measured?.name.forEach((name, index) => (joints[name] = measured.position[index]))
        }
        return joints
    }

    /** viser's group toggle: the target keeps the groups still selected, plus the new group's current joints. */
    toggleGroup(id: string) {
        const { selected, target } = this.state.get()
        const next = selected.includes(id) ? selected.filter((group) => group !== id) : [...selected, id]
        // viser's order: groups with a tip first, then by id
        next.sort((a, b) => Number(!this.groupById(a)?.tip_frame) - Number(!this.groupById(b)?.tip_frame) || a.localeCompare(b))
        this.state.update({ selected: next })
        if (!target) {
            return
        }
        const keep = new Set(next.flatMap((group) => this.groupById(group)?.joint_names ?? []))
        const joints = { ...this.currentJoints(next), ...Object.fromEntries(Object.entries(target.joints).filter(([name]) => keep.has(name))) }
        const poses = Object.fromEntries(Object.entries(target.poses).filter(([group]) => next.includes(group)))
        this.setTarget(next.length ? { ...target, groups: next, joints, poses, source: "joints" } : null)
    }

    /** The ghost follows at once; the backend (and other pages) get it when the drag or slide ends (`commit`). */
    setTarget(target: ManipulationTarget | null, commit = true) {
        this.state.update({ target, preview: null, targetSequence: this.state.get().targetSequence + 1, ...(target?.source === "cartesian" ? {} : { reach: null }) })
        this.#uncommitted = !commit
        if (commit) {
            this.#remember(target)
            this.#commit(target)
        }
    }

    /** The target as it was before the last committed edit (a whole drag is one step). */
    undo() {
        if (!this.#history.length) {
            return
        }
        const previous = this.#history.pop()!
        this.setTarget(previous, false)
        this.#uncommitted = false
        this.#committedTarget = previous
        this.#commit(previous)
    }

    #remember(target: ManipulationTarget | null) {
        if (target !== this.#committedTarget) {
            this.#history = [...this.#history, this.#committedTarget].slice(-50)
            this.#committedTarget = target
        }
    }

    #commit(target: ManipulationTarget | null) {
        const body = target ? { ...target, from: "page" } : { clear: true }
        this.#call("POST", "api/manipulation/target", body).catch((error) => this.state.update({ last: { action: "target", ok: false, message: String(error) } }))
    }

    setReach(reach: ManipulationState["reach"]) {
        this.state.update({ reach })
    }

    /** viser's Preset menu: Current, Init or Home joints for the selected groups, from the planner's state. */
    preset(name: "current" | "init" | "home") {
        const { selected, planner } = this.state.get()
        const joints: Record<string, number> = {}
        for (const group of selected) {
            const source = name === "current" ? planner?.groups[group]?.joints : planner?.groups[group]?.joint_presets[name]
            if (!source) {
                this.state.update({ last: { action: "preset", ok: false, message: `the planner has no ${name} preset for ${group}` } })
                return
            }
            source.name.forEach((joint, index) => (joints[joint] = source.position[index]))
        }
        this.setTarget({ groups: selected, joints, poses: {}, source: "joints", preset: name })
    }

    async #act(action: string, run: () => Promise<Record<string, unknown>>) {
        this.state.update({ busy: action })
        try {
            const answer = await run()
            const ok = answer.ok !== false
            const message = String(answer.message ?? answer.status ?? "")
            this.state.update({ last: { action, ok, message } })
            return answer
        } catch (error) {
            this.state.update({ last: { action, ok: false, message: String(error) } })
            return null
        } finally {
            this.state.update({ busy: null })
            this.refresh()
        }
    }

    /** viser's can_plan: a target, and the planner idle. */
    canPlan(): boolean {
        const { target, busy } = this.state.get()
        return !!target && busy === null && this.#plannerIdle()
    }

    /** viser's plan freshness: made for this exact target, groups and planning mode. */
    planIsFresh(): boolean {
        const { plan, planSequence, targetSequence, selected } = this.state.get()
        return !!plan && planSequence === targetSequence && plan.mode === this.options.get().mode && plan.groups.join() === selected.join()
    }

    canExecute(): boolean {
        return this.planIsFresh() && this.state.get().busy === null && this.#plannerIdle()
    }

    canCancel(): boolean {
        const { busy, planner } = this.state.get()
        // a planner left PLANNING (a planning error it didn't recover from) is cancelled back to idle too
        return busy === "plan" || busy === "execute" || ["EXECUTING", "PLANNING"].includes(planner?.operation_status.name ?? "") || planner?.execution_status.name === "EXECUTING"
    }

    /** the planner takes a plan or an execute: idle, or holding the plan it made (dimos's OperationStatus has no COMPLETED) */
    #plannerIdle(): boolean {
        const status = this.state.get().planner?.operation_status.name
        return status === "IDLE" || status === "HAS_PLAN"
    }

    async plan() {
        const { targetSequence } = this.state.get()
        let target = this.state.get().target
        // a pose on another link than the planner's tip isn't a pose the planner can reach for: cartesian mode leaves it out
        const moved = Object.keys(this.options.get().gizmoLinks ?? {})
        if (target && this.options.get().mode === "cartesian" && moved.some((group) => group in target!.poses)) {
            target = { ...target, poses: Object.fromEntries(Object.entries(target.poses).filter(([group]) => !moved.includes(group))) }
        }
        const answer = await this.#act("plan", () => this.#planTo(target))
        if (answer) {
            this.#planEpoch++
            this.state.update({ plan: wholePlan(answer.plan as ManipulationPlan | null), planSequence: answer.plan ? targetSequence : null, preview: null })
        }
    }

    /** viser's planning: mode joint plans to the selected groups' joints (plan_to_joints; with only poses,
     * plan_to_poses solves them); mode cartesian plans to the poses with plan_to_poses (not a straight TCP path). The plan (or none, when it failed, as the module drops it) goes to the backend for the
     * other pages and Execute. */
    async #planTo(target: ManipulationTarget | null): Promise<Record<string, unknown>> {
        if (!target) {
            throw new Error("no target: set one first")
        }
        const { mode, speed } = this.options.get()
        const speedScale = Math.min(1, Math.max(0.05, speed))
        const poses = Object.keys(target.poses).length ? target.poses : null
        let result: Record<string, unknown>
        if (mode === "joint" && Object.keys(target.joints).length) {
            const goals = Object.fromEntries(target.groups.map((group) => {
                const names = this.groupById(group)?.joint_names ?? []
                const positions = names.map((name) => {
                    if (!(name in target.joints)) {
                        throw new Error(`no target for ${group}'s ${name}`)
                    }
                    return target.joints[name]
                })
                return [group, jointStateMsg(names, positions)]
            }))
            result = await plannerCall("plan_to_joints", [goals], { speed_scale: speedScale }) as Record<string, unknown>
        } else if (poses) {
            result = await plannerCall("plan_to_poses", [Object.fromEntries(Object.entries(poses).map(([group, pose]) => [group, poseStampedMsg(pose)]))], { speed_scale: speedScale }) as Record<string, unknown>
        } else {
            throw new Error(`${mode} mode needs ${mode === "cartesian" ? "a pose (drag the gizmo)" : "joints"}`)
        }
        const status = enumValue("PlanStatus", result.status).name
        const plan = status === "SUCCEEDED" ? summarize(result.plan as Record<string, unknown>, target.groups, mode, target) : null
        await this.#call("POST", "api/manipulation/plan", { plan, target, from: "page" })
        return { ok: !!plan, status, message: result.message, plan }
    }

    /** Plans first when the target has no fresh plan yet: one press, not Plan then Preview. */
    async preview() {
        if (!(await this.#planned())) {
            return
        }
        this.#act("preview", () => this.#call("POST", "api/manipulation/preview"))
        this.startPreview()
    }
    /** Whether a fresh plan for the target exists, planning it now if it doesn't. */
    async #planned(): Promise<boolean> {
        if (!this.planIsFresh()) {
            await this.plan()
        }
        return this.planIsFresh()
    }
    /** Preview or Execute can go: a fresh plan, or a target that can be planned. */
    canRun(): boolean {
        return this.planIsFresh() ? this.canExecute() : this.canPlan()
    }

    startPreview(id?: string) {
        const plan = this.state.get().plan
        if (plan && (!id || id === plan.id)) {
            this.state.update({ preview: { id: plan.id, startedAt: performance.now() } })
        }
    }

    /** Plans first when the target has no fresh plan yet: one press, not Plan then Execute. */
    async execute() {
        if (!(await this.#planned())) {
            return
        }
        this.state.update({ preview: null })
        this.#act("execute", async () => {
            const planId = this.state.get().plan?.id
            if (!planId) {
                throw new Error("no plan to execute: Plan first")
            }
            // by its id, so a plan made elsewhere since isn't run instead
            const result = await plannerCall("execute", { blocking: false, plan_id: planId }) as Record<string, unknown>
            const status = enumValue("ExecutionStatus", result.status).name
            return { ok: ["ACCEPTED", "EXECUTING", "COMPLETED"].includes(status ?? ""), status, message: result.message }
        })
    }

    /** Loads the poses saved for `robot` (the URDF's name), once per name. */
    async loadSavedPoses(robot: string) {
        if (this.saved.get().robot === robot) {
            return
        }
        this.saved.update({ robot, poses: [], error: null })
        try {
            const answer = await this.#call("GET", `api/manipulation/poses?robot=${encodeURIComponent(robot)}`)
            if (this.saved.get().robot === robot) {
                this.saved.update({ poses: (answer.poses as SavedPose[]) ?? [] })
            }
        } catch (error) {
            this.saved.update({ error: String(error) })
        }
    }

    /** Writes the whole list (every open page follows). */
    async #storePoses(poses: SavedPose[]) {
        const robot = this.saved.get().robot
        if (!robot) {
            return
        }
        const before = this.saved.get().poses
        this.saved.update({ poses, error: null })
        try {
            await this.#call("PUT", "api/manipulation/poses", { robot, poses, from: "page" })
        } catch (error) {
            this.saved.update({ poses: before, error: String(error) })
        }
    }

    /** The target as a saved pose (no target: the selected groups' joints as they are now). */
    savePose(name: string, color?: string) {
        const { target, selected } = this.state.get()
        const pose: SavedPose = { name, ...(color ? { color } : {}), target: target ?? { groups: selected, joints: this.currentJoints(), poses: {}, source: "joints" } }
        return this.#storePoses([...this.saved.get().poses, pose])
    }

    editPose(index: number, change: Partial<SavedPose> | null) {
        const poses = [...this.saved.get().poses]
        if (change) {
            poses[index] = { ...poses[index], ...change }
        } else {
            poses.splice(index, 1)
        }
        return this.#storePoses(poses)
    }

    /** A saved pose becomes the target (it moves nothing: Preview / Execute do). */
    applyPose(index: number) {
        const pose = this.saved.get().poses[index]
        if (!pose) {
            return
        }
        if (pose.target.groups.length) {
            this.state.update({ selected: pose.target.groups })
        }
        this.setTarget(structuredClone(pose.target))
    }

    cancel() {
        this.state.update({ preview: null })
        this.#act("cancel", async () => {
            const result = await plannerCall("cancel") as Record<string, unknown>
            return { ok: true, status: enumValue("ExecutionStatus", result.status).name, message: result.message }
        })
    }

    /** The plan, its preview and the target the gizmo moved: the arm's gizmo goes back to its tip (undo brings the target back). */
    clear() {
        this.#planEpoch++
        this.state.update({ plan: null, planSequence: null, preview: null })
        this.#act("clear", async () => {
            await this.#call("POST", "api/manipulation/plan", { plan: null, from: "page" })
            const result = await plannerCall("clear_planned_path") as Record<string, unknown>
            return { ok: enumValue("CommandStatus", result.status).name === "SUCCEEDED", message: result.message }
        })
        if (this.state.get().target) {
            this.setTarget(null)
        }
    }

    /** The backend's `manipulation` event: another page's or the agent's target, plan, preview or execute. */
    applyEvent(event: Record<string, unknown>) {
        // the target a plan was made for comes back with it: this page's own plan (it's planning), or the same target,
        // is no edit (bumping the sequence would make the plan just made stale, and Preview would do nothing)
        const ownPlan = "plan" in event && this.state.get().busy === "plan"
        if ("target" in event && event.from !== "page" && !ownPlan && canonical(event.target) !== canonical(this.state.get().target)) {
            const target = event.target as ManipulationTarget | null
            this.#committedTarget = target
            this.state.update({ target, reach: null, targetSequence: this.state.get().targetSequence + 1, ...(target?.groups.length ? { selected: target.groups } : {}) })
        }
        if ("plan" in event) {
            const plan = wholePlan(event.plan as ManipulationPlan | null)
            // this page's own plan coming back: nothing changes (its preview keeps playing)
            if (!(plan && plan.id === this.state.get().plan?.id)) {
                // a plan made elsewhere for the target just set is fresh for it
                this.#planEpoch++
                this.state.update({ plan, planSequence: plan ? this.state.get().targetSequence : null, preview: null })
            }
        }
        const saved = event.savedPoses as { robot: string; poses: SavedPose[] } | undefined
        if (saved && saved.robot === this.saved.get().robot) {
            this.saved.update({ poses: saved.poses })
        }
        if (typeof event.preview === "string") {
            this.startPreview(event.preview)
        }
        if (event.cancel || event.executed) {
            this.state.update({ preview: null })
        }
    }

    /** The joint positions of the plan's trajectory at `seconds` after it starts (linear between its points). */
    static sample(plan: ManipulationPlan, seconds: number): Record<string, number> {
        const { times, positions, jointNames } = plan
        let index = times.findIndex((time) => time >= seconds)
        if (index < 0) {
            index = times.length - 1
        }
        const after = positions[index]
        const before = positions[Math.max(0, index - 1)]
        const span = times[index] - times[Math.max(0, index - 1)]
        const fraction = index === 0 || span <= 0 ? 1 : Math.min(1, Math.max(0, (seconds - times[index - 1]) / span))
        return Object.fromEntries(jointNames.map((name, joint) => [name, before[joint] + (after[joint] - before[joint]) * fraction]))
    }
}

/** A planner's PlanResult.plan as the pages keep it: id, groups, mode, duration, joint names, the trajectory thinned to
 * PREVIEW_POINTS (its last point kept), and the target it was planned to. */
export function summarize(plan: Record<string, unknown>, groups: string[], mode: PlanningMode, target: ManipulationTarget): ManipulationPlan {
    const trajectory = trajectoryOf(plan.trajectory) ?? { duration: 0, joint_names: [], points: [] }
    const step = Math.max(1, Math.ceil(trajectory.points.length / PREVIEW_POINTS))
    const kept = trajectory.points.filter((_, index) => index % step === 0)
    const last = trajectory.points.at(-1)
    if (last && kept.at(-1) !== last) {
        kept.push(last)
    }
    return {
        id: String(plan.plan_id),
        groups,
        mode,
        duration: trajectory.duration,
        jointNames: trajectory.joint_names,
        times: kept.map((point) => point.time_from_start),
        positions: kept.map((point) => point.positions),
        target,
    }
}

/** JSON with object keys sorted: the same value from the backend (its own key order) compares equal. */
export function canonical(value: unknown): string {
    return JSON.stringify(value, (_key, inner) =>
        inner && typeof inner === "object" && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b))) : inner)
}

/** A plan whose duration reaches its last point: a planner's speed scaling can stretch the points' times past the
 * duration it reports, and a preview stopped at that duration never got to the target. */
export function wholePlan(plan: ManipulationPlan | null | undefined): ManipulationPlan | null {
    if (!plan) {
        return null
    }
    const last = plan.times.at(-1) ?? 0
    return last > plan.duration ? { ...plan, duration: last } : plan
}

/** viser's first selection: the first group with a tip, else the first group. */
export function defaultSelection(groups: PlanningGroup[]): string[] {
    const first = groups.find((group) => group.tip_frame) ?? groups[0]
    return first ? [first.id] : []
}

/** viser's slider for a joint: limited (its limits), circle (-pi..pi, wrapped) or line (unbounded: a number box). */
export function jointControl(limit: [number, number] | undefined, urdfType: string | undefined): { kind: "slider" | "number"; min: number; max: number; wrap: boolean } {
    const kind = urdfType === "continuous" ? "circle" : !limit ? "line" : "limited"
    if (kind === "line") {
        return { kind: "number", min: -Infinity, max: Infinity, wrap: false }
    }
    if (kind === "circle" || !limit) {
        return { kind: "slider", min: -Math.PI, max: Math.PI, wrap: true }
    }
    return { kind: "slider", min: limit[0], max: limit[1], wrap: false }
}

/** An angle wrapped into -pi..pi (viser's angle_diff(value, 0)). */
export function wrapAngle(value: number): number {
    return Math.atan2(Math.sin(value), Math.cos(value))
}
