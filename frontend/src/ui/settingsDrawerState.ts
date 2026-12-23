// The settings drawer's state (open, or a panel kind being placed) and what the open panels show, apart from the drawer
// (ui/SettingsDrawer.tsx, its own chunk) so the bar's Settings button works without it.
import { useMemo } from "react"
import { Store, useStore } from "../core/store.ts"
import type { WorkspaceApi } from "./Workspace.tsx"
import { cameraLayout, cameraPanels } from "./CameraPanels.tsx"
import { plotLayout, plotsOf } from "./plots.ts"
import { kindOf, type PanelKind, type Shown } from "./panelCatalog.ts"

/** the drawer's state: open, or a kind being placed (picked by a click, or dragged with the pointer at `pointer`) */
export const settingsDrawer = new Store<{ open: boolean; placing: PanelKind | null; pointer: { x: number; y: number } | null }>({ open: false, placing: null, pointer: null })

export const openSettingsDrawer = () => settingsDrawer.set({ open: true, placing: null, pointer: null })
export const closeDrawer = () => settingsDrawer.set({ open: false, placing: null, pointer: null })

/** What the open panels show (the thumbnails' and the Settings button's counts). */
export function useShown(api: WorkspaceApi): Shown {
    const cameras = cameraPanels(useStore(cameraLayout))
    const plots = plotsOf(useStore(plotLayout))
    const placed = Object.keys(api.layout.slots)
    const key = placed.join("|")
    return useMemo(() => ({
        open: new Set(placed.map(kindOf).filter((kind): kind is PanelKind => kind !== null)),
        cameraKeys: new Set(cameras.filter((panel) => placed.includes(`camera:${panel.id}`)).map((panel) => panel.key)),
        plottedKeys: new Set(plots.filter((plot) => placed.includes(`plot:${plot.id}`)).flatMap((plot) => plot.series.map((series) => series.key))),
    }), [key, cameras, plots])
}
