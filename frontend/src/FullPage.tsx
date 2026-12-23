// The page past the drive core: the panels, the drive controls, the cameras and the RPC buttons (App.tsx), loaded as its
// own chunk by main.tsx. It has no three.js: the 3D view is the next chunk (src/scene.ts), asked for once this is up.
import type { DriveCore } from "./core/driveCore.ts"
import { App } from "./App.tsx"

export default function FullPage({ core }: { core: DriveCore }) {
    return <App core={core} />
}
