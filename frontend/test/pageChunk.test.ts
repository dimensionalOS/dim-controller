// A failed page chunk reloads the page once per tab, and a chunk that then loads earns the next failure its reload again.
import { assertEquals } from "jsr:@std/assert@1"
import { pageChunkLoaded, reloadOnceForPageChunk } from "../src/core/pageChunk.ts"

const memory = () => {
    const items = new Map<string, string>()
    return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
}

Deno.test("the first failure reloads, a second one in the same tab doesn't, and a load resets it", () => {
    const storage = memory()
    let reloads = 0
    const reload = () => void reloads++
    assertEquals(reloadOnceForPageChunk(storage, reload), true)
    assertEquals(reloadOnceForPageChunk(storage, reload), false)
    assertEquals(reloads, 1)
    pageChunkLoaded(storage)
    assertEquals(reloadOnceForPageChunk(storage, reload), true)
    assertEquals(reloads, 2)
})

Deno.test("no storage (blocked): no reload, so it can't loop", () => {
    let reloads = 0
    assertEquals(reloadOnceForPageChunk(null, () => void reloads++), false)
    assertEquals(reloads, 0)
})
