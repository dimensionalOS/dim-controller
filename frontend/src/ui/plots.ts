// The plots' list (a backend setting, lv.plots, so the agent can see what's plotted) and their samples, apart from the
// panel (ui/PlotPanel.tsx, its own chunk) so the bar, the palette and the drawer can add and remove plots without it.
import { persistentStore } from "../core/store.ts"
import { DEFAULT_PLOT, nextColor, normalizePlots, type PlotConfig, type PlotSeries, SeriesBuffer } from "../core/plot.ts"
import { isPlot, plotId } from "./workspace.ts"

/** the plots (a backend setting, so the agent can see what's plotted) */
export const plotLayout = persistentStore<{ plots: PlotConfig[] }>("lv.plots", { plots: [] })

export const plotsOf = (layout: { plots?: unknown }) => normalizePlots(layout?.plots)

export function updatePlot(id: number, patch: Partial<PlotConfig>) {
    plotLayout.update({ plots: plotsOf(plotLayout.get()).map((plot) => plot.id === id ? { ...plot, ...patch } : plot) })
}

/** A new plot (optionally already showing `keys`' first numbers); its workspace id. */
/** plots added empty on this page, whose number picker opens once when they first show (not a saved one on every load) */
export const pickOnOpen = new Set<number>()

export function addPlot(series: { key: string; field: string }[] = []): string {
    const plots = plotsOf(plotLayout.get())
    const id = Math.max(0, ...plots.map((plot) => plot.id)) + 1
    const withColors: PlotSeries[] = []
    for (const one of series) {
        withColors.push({ id: crypto.randomUUID().slice(0, 8), key: one.key, field: one.field, color: nextColor(withColors) })
    }
    if (!withColors.length) {
        pickOnOpen.add(id)
    }
    plotLayout.update({ plots: [...plots, { ...DEFAULT_PLOT, id, series: withColors }] })
    return plotId(id)
}

export function removePlot(panelId: string) {
    if (!isPlot(panelId)) {
        return
    }
    const id = Number(panelId.split(":")[1])
    plotLayout.update({ plots: plotsOf(plotLayout.get()).filter((plot) => plot.id !== id) })
    for (const key of [...samples.keys()]) {
        if (key.startsWith(`${id}:`)) {
            samples.delete(key)
        }
    }
}

/** every series' samples, by `<plot id>:<series id>`: kept across re-renders, collapses and moves */
export const samples = new Map<string, SeriesBuffer>()
export const bufferFor = (plot: number, series: string) => {
    const key = `${plot}:${series}`
    let buffer = samples.get(key)
    if (!buffer) {
        buffer = new SeriesBuffer()
        samples.set(key, buffer)
    }
    return buffer
}
