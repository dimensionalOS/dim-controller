// The 3D view's chunk: three.js, every layer type (each registers itself on import; a fork adds its own files to
// layers/index.ts), the viewer and its part of the page (core/app.ts) and its parts in the 3D panel's frame
// (ui/SceneLive.tsx). The page asks for it once it's up (App.tsx) and swaps it into the frame (ui/ScenePanel.tsx).
import "./layers/index.ts"

export { ViewerApp } from "./core/app.ts"
export { SceneOverlay, SceneRate, SceneSettingsPopover, SceneTools } from "./ui/SceneLive.tsx"

export type SceneModule = typeof import("./scene.ts")
