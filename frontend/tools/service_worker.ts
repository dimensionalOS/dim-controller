// A Vite plugin that writes the page's service worker (tools/sw.js) into the build as sw.js, with BUILD (a hash of
// every file the build wrote, so any change to any of them is a new sw.js and so a new worker) and PRECACHE (index.html,
// what it loads (its scripts, stylesheets and module preloads), what those import, and the chunks they ask for as they
// start (src/main.tsx's page, and its 3D view: tools/startup_chunks.ts's steps): the files every load fetches, which a
// first load has just put in the HTTP cache).
// Chunks only a later step asks for (a panel, Spark) are cached as they're first fetched. theme-test.html is left out.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Plugin, ResolvedConfig } from "vite"

export function serviceWorker(): Plugin {
    let config: ResolvedConfig
    return {
        name: "service-worker",
        apply: "build",
        configResolved(resolved) {
            config = resolved
        },
        writeBundle(_options, bundle) {
            const dir = config.build.outDir
            const hash = createHash("sha256")
            for (const name of Object.keys(bundle).sort()) {
                hash.update(name).update("\0").update(readFileSync(join(dir, name))).update("\0")
            }
            const html = readFileSync(join(dir, "index.html"), "utf8")
            const loads = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="\.\/(assets\/[^"]+)"/g)].map((match) => match[1])
            const files = new Set(loads)
            const step = (name: string) => /^assets\/(page|scene)-/.test(name)
            const add = (name: string, withDynamic: boolean) => {
                const chunk = bundle[name]
                if (chunk?.type !== "chunk") {
                    return
                }
                for (const next of [...chunk.imports, ...chunk.dynamicImports.filter((next) => withDynamic || step(next)), ...(chunk.viteMetadata?.importedCss ?? [])]) {
                    if (!files.has(next)) {
                        files.add(next)
                        add(next, false)
                    }
                }
            }
            loads.forEach((name) => add(name, true))
            const precache = ["./", ...files]
            const source = readFileSync(new URL("./sw.js", import.meta.url), "utf8")
            const build = hash.digest("hex").slice(0, 16)
            writeFileSync(join(dir, "sw.js"), `const BUILD = ${JSON.stringify(build)}\nconst PRECACHE = ${JSON.stringify(precache)}\n${source}`)
        },
    }
}
