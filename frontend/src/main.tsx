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
import { runningRun, startDomain, startNamespace } from "./core/namespace.ts"
import { pageChunkLoaded, reloadOnceForPageChunk } from "./core/pageChunk.ts"

watchReload()
// first, so a new build an earlier load found is switched to before the page starts driving (core/serviceWorker.ts)
startServiceWorker((apply) =>
    toast({ id: "page-updated", title: "Controller updated", message: "Reload to use the new version.", durationMs: 0, action: { label: "Reload", onClick: apply } })
)

// the 3D view and the panels (three.js, every layer type) are their own chunk, asked for now, alongside the settings: until
// it's here the bar's STOP, the link and the keys already drive (ui/BootShell.tsx), through the same core it then takes over
// a failed chunk (any one of its requests) reloads the page once, then leaves the boot shell with a Reload, never an empty page
const fullPage = import("./FullPage.tsx").then(
    (page) => (pageChunkLoaded(), page),
    (error: unknown) => {
        console.error("the 3D view and panels didn't load", error)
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
                    <span>The 3D view and panels didn't load: {error instanceof Error ? error.message : String(error)}</span>
                    <Button onClick={() => location.reload()}>Reload</Button>
                </div>
            )}
        </>
    )
}

// the settings are the backend's (api/settings): the app starts once they're here. AppProvider: Desktop's skin (live),
// toasts and dialogs; the page's zenoh connection is the app's own (core/transport.ts), so no URL-state bridge
// and the running run (Desktop's /active), so the page connects under the right run domain the first time
Promise.all([loadSettings(), runningRun(new URL("../../gateways/dimos/active", location.href))]).then(([, run]) => {
    startNamespace()
    startDomain(run)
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
})
