// The page: one bar along the bottom (ui/TopBar.tsx: STOP, the link, the chips that matter, Record, Settings) over the
// workspace (a main view between a left and a right rail, panels that can float over it; ui/workspace.ts). Settings
// opens the drawer that adds panels (ui/SettingsDrawer.tsx); held drive keys show over the main view's bottom.
// Every panel has the same frame and the same header actions (ui/Panel.tsx); everything is also in the `/` palette, and `?` lists the keys. On a
// phone one panel shows at a time and driving is two thumb sticks.
import { later, loadTheRest } from "./ui/later.tsx"
import { watchLayoutDrops } from "./core/layoutFiles.ts"
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { ViewerApp } from "./core/app.ts"
import type { DriveCore } from "./core/driveCore.ts"
import { PageApp } from "./core/page.ts"
import { settingsArrived, useStore } from "./core/store.ts"
import type { SceneModule } from "./scene.ts"
import { TopBar } from "./ui/TopBar.tsx"
import { KeyOverlay } from "./ui/KeyOverlay.tsx"
import { openSettingsDrawer } from "./ui/settingsDrawerState.ts"
import { ActionBar } from "./ui/ActionBar.tsx"
import { MiniView } from "./ui/MiniView.tsx"
import { LayoutEditor, PhoneLayoutStyle } from "./ui/LayoutEditor.tsx"
import { PlacedRpcs } from "./ui/RpcShortcuts.tsx"
import { PhoneCorners } from "./ui/PhoneCorners.tsx"
import { CameraPanels, cameraLayout, useCameraActions } from "./ui/CameraPanels.tsx"
import { plotLayout, plotsOf } from "./ui/plots.ts"
import { DriveHud } from "./ui/DriveHud.tsx"
import { useKeyboard } from "./ui/useKeyboard.ts"
import { useArmKeys } from "./ui/useArmKeys.ts"
import { useGamepad } from "./ui/useGamepad.ts"
import { SteamDeckBanner } from "./ui/SteamDeckBanner.tsx"
import { ArmHud } from "./ui/ArmHud.tsx"
import { useLockedViewport, useMobile } from "./ui/useMobile.ts"
import { ScenePanel } from "./ui/ScenePanel.tsx"
import { SnapshotGallery } from "./ui/SnapshotGallery.tsx"
import { InfoPanels } from "./ui/InfoPanels.tsx"
import { StageNotice, useOnboarding } from "./ui/Onboarding.tsx"
import { rectStyle, useWorkspace, type WorkspaceApi, WorkspaceContext, WorkspaceSurface } from "./ui/Workspace.tsx"
import { cameraId, FIXED_PANELS, plotId } from "./ui/workspace.ts"
import { openOverlay } from "./ui/overlay.ts"

// each its own chunk (ui/later.tsx): the bar, the sticks, the cameras and the 3D view come first
const MapPanel = later(() => import("./ui/MapPanel.tsx").then((module) => module.MapPanel))
const SceneMenu = later(() => import("./ui/SceneMenu.tsx").then((module) => module.SceneMenu))
const Overlays = later(() => import("./ui/Overlays.tsx").then((module) => module.Overlays))
const GlassWindow = later(() => import("./ui/GlassToGlass.tsx").then((module) => module.GlassWindow))
const PlotPanels = later(() => import("./ui/PlotPanel.tsx").then((module) => module.PlotPanels))
const SettingsDrawer = later(() => import("./ui/SettingsDrawer.tsx").then((module) => module.SettingsDrawer))
import { ContainCrash } from "./ui/Unavailable.tsx"

declare global {
    interface Window {
        /** the page (core/page.ts), for tests */
        __page?: PageApp
        /** the 3D view (core/app.ts) once it's here, for tests */
        __lv?: ViewerApp
    }
}

export function App({ core }: { core?: DriveCore }) {
    const host = useRef<HTMLDivElement>(null)
    // the page needs nothing from the network or three.js: it's here on the first render
    const page = pageOf(core)
    const [scene, setScene] = useState<{ module: SceneModule; app: ViewerApp } | { error: string } | null>(null)
    const app = scene && "app" in scene ? scene.app : null
    const mobile = useMobile()
    useLockedViewport(mobile)

    // after the first paint: the parts that load later (ui/later.tsx), so they're here before they're opened
    useEffect(loadTheRest, [])

    useLayoutEffect(() => {
        window.__page = page
        // DimThemeProvider applies Desktop's skin and fires `dimos-react-theme` on every change
        const theme = () => {
            document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(document.body).getPropertyValue("--dimos-desktop--primary--bg--page").trim())
            page.view3d.get().app?.viewer.setTheme()
        }
        theme()
        addEventListener("dimos-react-theme", theme)
        const stopDrops = watchLayoutDrops()
        return () => {
            removeEventListener("dimos-react-theme", theme)
            stopDrops()
        }
    }, [])

    // the 3D view (three.js, WebGL, every layer: src/scene.ts) once the page is up and its startup answers are in; it
    // draws into the 3D panel's element and takes the tf that came meanwhile (core/tfFeed.ts)
    useEffect(() => {
        let cancelled = false
        settingsArrived.then(() => import("./scene.ts")).then((module) => {
            if (cancelled) {
                return
            }
            const created = new module.ViewerApp(host.current!, page)
            window.__lv = created
            created.viewer.setTheme()
            page.view3d.set({ app: created })
            setScene({ module, app: created })
        }, (error: unknown) => {
            console.error("the 3D view didn't load", error)
            setScene({ error: error instanceof Error ? error.message : String(error) })
        })
        return () => {
            cancelled = true
        }
    }, [])

    const cameras = useStore(cameraLayout)
    const robot = useStore(page.robot)
    const runs = useStore(page.runs.state)
    const plots = plotsOf(useStore(plotLayout))
    const ids = [...cameras.panels.map((panel) => cameraId(panel.id)), ...FIXED_PANELS, ...plots.map((plot) => plotId(plot.id))]
    const cameraActions = useCameraActions(page)
    const api = useWorkspace(ids, mobile)
    // the profile changes with the robot type: keys follow it
    const profile = robot ? page.profile : null
    useKeyboard(profile?.type === "arm" ? null : page.drive, profile?.type === "arm" ? null : profile, api, page.joy, profile?.joint ? page.arm : null)
    useArmKeys(page.arm, profile?.type === "arm" ? profile : null)
    useGamepad(page)

    return (
        <WorkspaceContext.Provider value={api}>
            <div className={`app ${mobile ? "mobile" : "desktop"} ${!mobile && api.view.hide.length === 2 ? "focused" : ""}`} onPointerDownCapture={takeKeyboard}>
                {mobile && <PhoneCorners app={page} api={api} />}
                {mobile && <MiniView app={page} api={api} />}
                {mobile && <PhoneLayoutStyle />}
                {mobile && <PlacedRpcs />}
                {mobile && <LayoutEditor />}
                <div className="workspace">
                    <ContainCrash what="3D view"><ScenePanel host={host} scene={scene} onTf={() => api.act("tf", "show")} /></ContainCrash>
                    <ContainCrash what="Cameras"><CameraPanels app={page} /></ContainCrash>
                    {app && <ContainCrash what="Map"><MapPanel app={app} /></ContainCrash>}
                    <PlotPanels app={page} />
                    <InfoPanels app={page} />
                    <WorkspaceSurface emptyStage={(noPanels) => <EmptyStage mobile={mobile} noPanels={noPanels} />} />
                </div>
                <Driving app={page} api={api} />
                <ActionBar api={api} app={page} />
                <GlassWindow app={page} />
                <Overlays app={page} api={api} cameras={cameraActions} />
                <SteamDeckBanner />
                {app && <SceneMenu app={app} />}
                <SettingsDrawer app={page} api={api} />
                <SnapshotGallery />
            </div>
        </WorkspaceContext.Provider>
    )
}


let made: PageApp | null = null

/** The page, made once: a render React throws away (one that suspended) must not make a second one, with its own subscriptions and polls. */
function pageOf(core?: DriveCore): PageApp {
    made ??= new PageApp(core)
    return made
}

/** Nothing in the main view: "Add a panel", and, with no panels at all, an arrow down to the Settings button that adds one (a phone: its panel list). */
function EmptyStage({ mobile, noPanels }: { mobile: boolean; noPanels: boolean }) {
    if (mobile) {
        return (
            <div className="ws-empty-note">
                <p>The main view is empty.</p>
                <p className="hint">Open a panel from the panel list, or <button type="button" className="link" onClick={() => openOverlay("palette")}>the palette</button>.</p>
            </div>
        )
    }
    return (
        <div className="ws-empty-add" data-testid="empty-stage">
            <button type="button" className="ws-empty-card" onClick={openSettingsDrawer}>
                <b>Add a panel</b>
                <span>Camera, 3D view, map or plot: they're under Settings.</span>
            </button>
            {noPanels && <svg className="ws-empty-arrow" viewBox="0 0 520 330" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
                <defs><marker id="ws-arrow-head" markerWidth="12" markerHeight="12" refX="7" refY="6" orient="auto"><path d="M0 0L12 6 0 12z" /></marker></defs>
                <path d="M40 10 C 220 30, 420 100, 470 300" markerEnd="url(#ws-arrow-head)" />
            </svg>}
        </div>
    )
}

/** The dock (desktop) or the sticks (phone), and, until there's something to drive, a one-line notice over the main view. */
function Driving({ app, api }: { app: PageApp; api: WorkspaceApi }) {
    const onboarding = useOnboarding(app)
    const isArm = useStore(app.robot).type === "arm"
    return (
        <>
            {api.mobile
                ? !onboarding.blocksDriving && (isArm ? <ArmHud app={app} mobile /> : <DriveHud app={app} mobile />)
                : <><TopBar app={app} api={api} /><KeyOverlay app={app} stage={api.layout.stage} /></>}
            {onboarding.message && (
                <div className="stage-message" style={rectStyle(api.layout.stage)}>
                    <StageNotice {...onboarding.message} />
                </div>
            )}
        </>
    )
}

/** A click or tap on the view (not in a field) gives the Controller the keyboard, so WASD drives right away, even inside
 * Desktop's iframe. */
function takeKeyboard(event: PointerEvent) {
    const target = event.target as HTMLElement
    if (target.closest("input, textarea, select, [contenteditable]")) {
        return
    }
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && active.matches("input, textarea, select, [contenteditable]")) {
        active.blur()
    }
    globalThis.focus()
}
