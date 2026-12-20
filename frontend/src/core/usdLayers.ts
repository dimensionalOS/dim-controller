// A USD root layer and every sublayer it reaches, gathered by the name the server serves each by, the way USD's
// ArResolver gives each layer a version: the served root carries every file's version (core/usd.ts servedVersions), a
// sublayer is drawn from the cache while its version holds and asked for once it changed (never stale), and one the
// root gives no version is asked for every load. Each sublayer's relative paths are anchored at its own name first, so
// the parser's flat name → text map and the mesh requests see one name per file however deep it is named.
import { cachedFile, matchesHash, meshLog, storeFile } from "./meshCache.ts"
import { anchorLayer, type UsdParser } from "./usd.ts"

export class UsdLayers {
    /** served name → its text, anchored: what parseUsda's `layers` takes */
    readonly layers = new Map<string, string>()
    /** named by a layer had so far, not had yet */
    readonly pending = new Set<string>()
    /** pending names whose cached copy is still being looked up (not asked for meanwhile) */
    readonly #lookingUp = new Set<string>()
    /** served name → when it was last asked for */
    readonly asked = new Map<string, number>()

    constructor(readonly root: string, readonly versions: ReadonlyMap<string, string>, readonly parser: UsdParser) {}

    /** Whether a reply named `name` is one of these layers (had or pending), so it's never taken for a description. */
    isLayer(name: string): boolean {
        return this.pending.has(name) || this.layers.has(name)
    }

    /** Pending layers to ask the server for: not had, and not found in the cache (or still being looked for there). */
    toAsk(): string[] {
        return [...this.pending].filter((name) => !this.#lookingUp.has(name))
    }

    /** The root's sublayers and, at any depth, theirs: each from the cache when it holds this version. */
    gather(): Promise<void> {
        return this.#want(this.root)
    }

    /** Takes a served layer: checked against its version, cached under it, then its own sublayers wanted. False for a reply that isn't one wanted. */
    async accept(name: string, data: Uint8Array): Promise<boolean> {
        if (!this.pending.has(name)) {
            return false
        }
        const version = this.versions.get(name)
        if (version) {
            if (!await matchesHash(version, data)) {
                meshLog(`${name} isn't the version the root names (${version.slice(0, 19)}…): ignored, asked for again`)
                this.asked.delete(name)
                return false
            }
            storeFile(name, version, data.slice())
        }
        if (!this.pending.has(name)) {
            return false
        }
        await this.#have(name, data)
        return true
    }

    async #have(name: string, data: Uint8Array) {
        const text = anchorLayer(new TextDecoder().decode(data), name)
        this.pending.delete(name)
        this.asked.delete(name)
        this.layers.set(name, text)
        await this.#want(text)
    }

    async #want(text: string) {
        const named = this.parser.isUsda(text) ? this.parser.usdaSublayers?.(text) ?? [] : []
        const fresh = named.filter((name) => !this.isLayer(name))
        fresh.forEach((name) => {
            this.pending.add(name)
            this.#lookingUp.add(name)
        })
        await Promise.all(fresh.map(async (name) => {
            const version = this.versions.get(name)
            const cached = version ? await cachedFile(name) : null
            this.#lookingUp.delete(name)
            if (cached && cached.hash === version && this.pending.has(name)) {
                await this.#have(name, cached.data)
            }
        }))
    }

    /** The root with every layer had so far composed under it. */
    compose() {
        return this.parser.parseUsda(this.root, { layers: this.layers })
    }
}
