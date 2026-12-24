import { createRoot } from "react-dom/client"
import { PageCrash } from "./ui/Unavailable.tsx"
import { lazy, Suspense } from "react"
import { AppProvider, Button, toast } from "dimos-react"
import "./styles.css"
import { loadSettings } from "./core/store.ts"
import { watchReload } from "./core/reloadWatch.ts"
import { startServiceWorker } from "./core/serviceWorker.ts"
import { DriveCore } from "./core/driveCore.ts"
import { BootShell } from "./ui/BootShell.tsx"
import { startDomain, startNamespace } from "./core/namespace.ts"
import { lastKnown } from "./core/earlyFetch.ts"
import type { RunState } from "./core/runs.ts"
import { pageChunkLoaded, reloadOnceForPageChunk } from "./core/pageChunk.ts"

watchReload()
// room for every request the page makes before its streams start (250 by default): Network → Connect reads the gateway's
performance.setResourceTimingBufferSize(2000)
// first, so a new build an earlier load found is switched to before the page starts driving (core/serviceWorker.ts)
startServiceWorker((apply) =>
    toast({ id: "page-updated", title: "Controller updated", message: "Reload to use the new version.", durationMs: 0, action: { label: "Reload", onClick: apply } })
)

// the panels are their own chunk, asked for now: until it's here the bar's STOP, the link and the keys already drive
// (ui/BootShell.tsx), through the same core it then takes over (the 3D view, three.js, comes after it: src/scene.ts)
// a failed chunk (any one of its requests) reloads the page once, then leaves the boot shell with a Reload, never an empty page
const fullPage = import("./FullPage.tsx").then(
    (page) => (pageChunkLoaded(), page),
    (error: unknown) => {
        console.error("the panels didn't load", error)
        const reloading = reloadOnceForPageChunk()
        return { default: ({ core }: { core: DriveCore }) => <PageChunkFailed core={core} reloading={reloading} error={error} /> }
    },
)
const FullPage = lazy(() => fullPage)

function PageChunkFailed({ core, reloading, error }: { core: DriveCore; reloading: boolean; error: unknown }) {
    return (
        <>
            <BootShell core={core} />
            {reloading ? null : (
                <div className="boot-failed" role="alert" data-testid="boot-failed">
                    <span>The panels didn't load: {error instanceof Error ? error.message : String(error)}</span>
                    <Button onClick={() => location.reload()}>Reload</Button>
                </div>
            )}
        </>
    )
}

// nothing waits on the network to render: the page starts from what this browser saw last (the settings, what runs, the
// run domain; core/earlyFetch.ts) and each answer fills in as it arrives. AppProvider: Desktop's skin (live), toasts and
// dialogs; the page's zenoh connection is the app's own (core/transport.ts), so no URL-state bridge
startNamespace()
const lastRun = lastKnown<RunState>("runs")
startDomain(lastRun?.known ? { runId: lastRun.runId, domain: lastRun.domain } : null)
loadSettings()
const core = new DriveCore()
createRoot(document.getElementById("root")!).render(
    <AppProvider url={false}>
        <PageCrash>
            <Suspense fallback={<BootShell core={core} />}>
                <FullPage core={core} />
            </Suspense>
        </PageCrash>
    </AppProvider>,
)
