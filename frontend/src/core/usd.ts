// The USD side of the robot description. dimos's UsdManager answers a request for `*.usd` on /render_file_request with
// its stage as a `.usda` layer, and reading one into the same RobotDescription a URDF gives is dimos-react's job
// (src/three/urdf/usda.ts): everything downstream — the robot model layer, the arm view, IK, mesh loading — never
// learns which one the robot sent.
//
// This module is the one place that touches that parser, because a pinned dimos-react older than it has none of its
// exports: then `usdParser()` is null, nothing asks for `*.usd` at all, a USD reply that turns up anyway is ignored
// with one line in the console, and a robot's URDF is used exactly as before. Bumping the pin (frontend/deno.json,
// then `deno task update-hashes` at the repo root) is the whole of turning USD on.
import * as three from "dimos-react/three"
import type { RobotDescription } from "./robotDescription.ts"
import { meshLog } from "./meshCache.ts"

/** What this app needs of dimos-react's USD parser. */
export interface UsdParser {
    /** a layer this parser can read, by its `#usda` header rather than its name */
    isUsda(text: string): boolean
    /** the layer as the same RobotDescription parseUrdf gives, its sublayers (as authored → text) composed under it; throws when the text is not a USD layer */
    parseUsda(text: string, options?: { layers?: ReadonlyMap<string, string> }): RobotDescription
    /** the layers its `subLayers` names, strongest first, as authored (a parser without it composes none) */
    usdaSublayers?(text: string): string[]
    /** every asset path the layer names, as it authored them (the app reads them off the description instead) */
    usdaMeshUris?(text: string): string[]
    /**
     * Each asset path (as authored) to the content hash the layer identifies it by: USD's own
     * `assetInfo = { string version = "sha256:<hex>" }`. A path the layer leaves unhashed is absent.
     *
     * Not in every dimos-react that has the rest: a parser without it means USD meshes aren't cached.
     */
    usdaAssetHashes?(text: string): Map<string, string>
}

/** the names UsdManager answers with a stage, and so the names a reply carrying one has */
export const USD_SUFFIXES = [".usd", ".usda"] as const
/** what a request for the stage names: UsdManager answers any *.usd with it, named as asked */
export const USD_REQUEST = "*.usd"

/** True for a file name that is a USD layer (dimos only ever sends the text form; .usdc is binary and never travels). */
export function isUsdName(name: string): boolean {
    const base = name.split("?")[0].toLowerCase()
    return USD_SUFFIXES.some((suffix) => base.endsWith(suffix))
}

const fromBundle = three as unknown as Partial<UsdParser>
let parser: UsdParser | null = typeof fromBundle.isUsda === "function" && typeof fromBundle.parseUsda === "function" ? fromBundle as UsdParser : null

/** The USD parser this build has, or null when its dimos-react predates it (then nothing asks for USD). */
export function usdParser(): UsdParser | null {
    return parser
}

/** Puts a parser in place of the bundled one (a test, or a build whose dimos-react has none); null takes USD away. */
export function installUsdParser(replacement: UsdParser | null): UsdParser | null {
    const previous = parser
    parser = replacement
    return previous
}

let saidNoHashes = false

/**
 * Each asset path in the layer to its content hash, for keying the file cache.
 *
 * A layer from somewhere other than dimos may name assets with no `assetInfo` hash: that is not a failure, those
 * files are simply fetched every load (said once, not per mesh). dimos refuses to serve a subtree whose assets are
 * unhashed, so its own layers always carry them.
 */
export function usdAssetHashes(text: string, of: UsdParser): Map<string, string> {
    if (!of.usdaAssetHashes) {
        if (!saidNoHashes) {
            saidNoHashes = true
            meshLog("this dimos-react's USD parser can't read assetInfo hashes: USD meshes are fetched every load, uncached")
        }
        return new Map()
    }
    try {
        return of.usdaAssetHashes(text)
    } catch (error) {
        meshLog("the USD layer's asset hashes couldn't be read, so its meshes aren't cached:", error)
        return new Map()
    }
}

/**
 * The served root layer's `customLayerData` key holding each served file's version, as an ArResolver gives one per
 * layer: its name as asked for → "sha256:<hex>" of its bytes. A file is cached by it and refetched once it changes.
 */
export const VERSIONS_KEY = "dimos:fileVersions"

/** Each served name to its version, from the root layer's VERSIONS_KEY dictionary; empty when the server sent none. */
export function servedVersions(text: string): Map<string, string> {
    const versions = new Map<string, string>()
    const start = text.indexOf(`dictionary "${VERSIONS_KEY}"`)
    if (start < 0) {
        return versions
    }
    const entry = /\s*string\s+"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)"/y
    entry.lastIndex = text.indexOf("{", start) + 1
    for (let match = entry.exec(text); match; match = entry.exec(text)) {
        versions.set(unescape(match[1]), unescape(match[2]))
    }
    return versions
}

const unescape = (quoted: string) => quoted.replace(/\\(.)/g, "$1")

/** A path that names a file next to the layer naming it (not absolute, not a URL or a drive). */
const isRelativePath = (path: string) => !!path && !path.startsWith("/") && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)

/** `authored` as named from a layer served as `from`: `files/parts/g.usda` + `../y.usda` is `files/y.usda` (posix normpath). */
export function servedName(from: string, authored: string): string {
    if (!isRelativePath(authored)) {
        return authored
    }
    const parts: string[] = []
    for (const part of [...from.split("/").slice(0, -1), ...authored.split("/")]) {
        if (part === ".." && parts.length && parts[parts.length - 1] !== "..") {
            parts.pop()
        } else if (part && part !== ".") {
            parts.push(part)
        }
    }
    return parts.join("/")
}

/** strings first, so an `@` inside one is left alone; then `@@@path@@@` and `@path@` */
const ASSET_PATHS = /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|@@@([\s\S]*?)@@@|@([^@\n]*)@/g

/**
 * A layer served as `name` with every relative asset path it authors (sublayers, references, payloads, textures)
 * rewritten as the name the server serves it by, so its sublayers and assets are asked for, cached and composed by one
 * name whichever layer names them.
 */
export function anchorLayer(text: string, name: string): string {
    return text.replace(ASSET_PATHS, (whole, triple?: string, single?: string) => {
        const path = triple ?? single
        if (path === undefined || !isRelativePath(path)) {
            return whole
        }
        return triple !== undefined ? `@@@${servedName(name, path)}@@@` : `@${servedName(name, path)}@`
    })
}
