// The panels that are lists and forms: Settings, TF and Logs (joint control is in the 3D view), each in the shared frame (ui/Panel.tsx), its
// body scrolling inside it.
import { later } from "./later.tsx"
import type { PageApp } from "../core/page.ts"
import { useStore } from "../core/store.ts"
import { Panel } from "./Panel.tsx"

const SettingsPanel = later(() => import("./SettingsPanel.tsx").then((module) => module.SettingsPanel))
const TfPanel = later(() => import("./TfPanel.tsx").then((module) => module.TfPanel))
const LogsPanel = later(() => import("./LogsPanel.tsx").then((module) => module.LogsPanel))
import { panelTitle } from "./commands.ts"

export function InfoPanels({ app }: { app: PageApp }) {
    const { issues } = useStore(app.tfIssues)
    const view3d = useStore(app.view3d).app
    return (
        <>
            <Panel id="settings" title={panelTitle("settings")} icon="settings" bodyClassName="panel-body" testid="settings-panel">
                <SettingsPanel app={app} />
            </Panel>
            <Panel id="tf" title={panelTitle("tf")} icon="tree" info={issues.length ? `${issues.length} issue${issues.length === 1 ? "" : "s"}` : undefined} className={issues.length ? "has-issues" : ""} bodyClassName="panel-body">
                {view3d ? <TfPanel app={view3d} /> : <p className="hint">The TF tree shows once the 3D view has loaded.</p>}
            </Panel>
            <Panel id="logs" title={panelTitle("logs")} icon="logs" bodyClassName="logs-body" testid="logs">
                <LogsPanel />
            </Panel>
        </>
    )
}
