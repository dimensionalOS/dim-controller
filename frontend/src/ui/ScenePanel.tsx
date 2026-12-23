// The 3D view's panel frame (ui/Panel.tsx) and the element the viewer draws into (`host`), which is never remounted,
// wherever the panel goes. Until three.js and the layers are here (src/scene.ts, loaded after the page is up) it's the
// empty scene's background (styles.css .scene-slot) and nothing else, so the canvas comes in without moving anything;
// then the live view's parts (ui/SceneLive.tsx) fill its header and overlay.
import type { RefObject } from "react"
import type { ViewerApp } from "../core/app.ts"
import type { SceneModule } from "../scene.ts"
import { Panel } from "./Panel.tsx"
import { panelTitle } from "./commands.ts"
import { useWorkspaceApi } from "./Workspace.tsx"
import { Unavailable } from "./Unavailable.tsx"

export function ScenePanel({ host, scene, onTf }: { host: RefObject<HTMLDivElement | null>; scene: { module: SceneModule; app: ViewerApp } | { error: string } | null; onTf: () => void }) {
    const slot = useWorkspaceApi().layout.slots.scene
    const off = !slot || slot.hidden || slot.collapsed
    const live = scene && "module" in scene ? scene.module : null
    const app = scene && "app" in scene ? scene.app : null
    const failed = scene && "error" in scene ? scene.error : null
    return (
        <Panel
            id="scene"
            title={panelTitle("scene")}
            icon="cube"
            className={`scene-slot ${off ? "off" : ""}`}
            testid="scene-panel"
            keepMounted
            settings={live && app ? () => <live.SceneSettingsPopover app={app} /> : undefined}
            info={slot?.collapsed ? "collapsed · nothing subscribed" : live && app ? <live.SceneRate app={app} /> : failed ? undefined : "loading the 3D view"}
            tools={live && app && !off && <live.SceneTools app={app} />}
        >
            <div ref={host} className="scene" />
            {live && app && <live.SceneOverlay app={app} host={host} off={off} onTf={onTf} />}
            {failed && !off && <Unavailable what="3D view" reason={failed} />}
        </Panel>
    )
}
