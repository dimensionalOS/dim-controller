// A Vite plugin that writes a brotli (.br) and a gzip (.gz) copy next to each text file of the build, at the best
// compression each has, so the server sends those (server/src/main.rs, ServeDir's precompressed files) instead of
// compressing on every request at a quick, larger setting. A copy that isn't smaller than its file isn't written.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { brotliCompressSync, constants, gzipSync } from "node:zlib"
import type { Plugin, ResolvedConfig } from "vite"

const TEXT = /\.(js|mjs|css|html|svg|json|wasm|txt|xml|map|usda|urdf)$/

function* files(dir: string): Generator<string> {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
            yield* files(path)
        } else if (TEXT.test(entry.name)) {
            yield path
        }
    }
}

export function precompress(): Plugin {
    let config: ResolvedConfig
    return {
        name: "precompress",
        apply: "build",
        configResolved(resolved) {
            config = resolved
        },
        closeBundle() {
            for (const path of files(resolve(config.root, config.build.outDir))) {
                const data = readFileSync(path)
                const brotli = brotliCompressSync(data, {
                    params: {
                        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
                        [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
                    },
                })
                const gzip = gzipSync(data, { level: constants.Z_BEST_COMPRESSION })
                if (brotli.length < data.length) {
                    writeFileSync(`${path}.br`, brotli)
                }
                if (gzip.length < data.length) {
                    writeFileSync(`${path}.gz`, gzip)
                }
            }
        },
    }
}
