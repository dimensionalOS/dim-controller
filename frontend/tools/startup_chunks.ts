// Rollup's manualChunks for a page that starts in steps (src/main.tsx: the boot shell, src/FullPage.tsx: the page, then
// src/scene.ts: the 3D view): every module the boot shell imports, directly or not, goes in one chunk, every one the
// page adds in a second, and so on, so each step is one request rather than dozens of shared pieces (a dozen round trips on a slow link, where
// the browser fetches six at a time). What only later parts (ui/later.tsx) import stays in their own chunks.
import type { Rollup } from "vite"

/** `steps`: chunk name → its root module's path, in load order (a module goes to the first step that reaches it). */
export function startupChunks(steps: Record<string, string>): Rollup.GetManualChunk {
    let reached: [string, Set<string>][] | null = null
    return (id, { getModuleInfo }) => {
        reached ??= Object.entries(steps).map(([name, root]) => {
            const seen = new Set<string>()
            const queue = [root]
            while (queue.length) {
                const next = queue.pop()!
                if (seen.has(next)) {
                    continue
                }
                seen.add(next)
                queue.push(...(getModuleInfo(next)?.importedIds ?? []))
            }
            return [name, seen]
        })
        return reached.find(([, seen]) => seen.has(id))?.[0]
    }
}
