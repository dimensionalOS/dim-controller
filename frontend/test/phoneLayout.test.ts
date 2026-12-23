// A phone's own layout (ui/phoneLayout.ts): the mini view's box kept on screen, places as fractions, saved state made
// safe, the moves as CSS per orientation, and the pressed-RPC history.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1"
import { addToHistory, boxAround, fromFraction, layoutCss, MINI_HOME, miniHome, normalizeLayout, normalizeMini, RPC_HISTORY_MAX, toFraction } from "../src/ui/phoneLayout.ts"

const screen = { x: 6, y: 40, width: 378, height: 780 }

Deno.test("the mini view's box stays inside the screen", () => {
    assertEquals(boxAround({ x: 380, y: 45 }, { width: 120, height: 90 }, screen), { x: 264, y: 40, width: 120, height: 90 })
    assertEquals(boxAround({ x: 200, y: 400 }, { width: 100, height: 80 }, screen), { x: 150, y: 360, width: 100, height: 80 })
})

Deno.test("a place as a fraction of the screen and back", () => {
    const point = { x: 100, y: 500 }
    const back = fromFraction(toFraction(point, screen), screen)
    assertEquals([Math.round(back.x), Math.round(back.y)], [100, 500])
    assertEquals(fromFraction({ x: 2, y: -1 }, screen), { x: 384, y: 40 })
})

Deno.test("saved mini state and layout are made safe", () => {
    // a bad open falls back to the default: open until the user has closed it with ×
    assertEquals(normalizeMini({ open: "yes", id: 3, at: { portrait: { x: 2, y: 0.5 }, landscape: "no" } }), { open: true, dismissed: false, id: null, at: { portrait: { x: 1, y: 0.5 } } })
    assertEquals(normalizeMini({ dismissed: true }), { open: false, dismissed: true, id: null, at: {} })
    assertEquals(normalizeMini(null).open, true)
    const layout = normalizeLayout({ moved: { portrait: { stop: { x: 0.1, y: -0.2 }, bogus: { x: 1, y: 1 } } }, rpcs: [{ module: "a", name: "b", color: "red" }, { module: "a", name: "b" }] })
    assertEquals(layout.moved, { portrait: { stop: { x: 0.1, y: -0.2 } }, landscape: {} })
    assertEquals(layout.rpcs.map((rpc) => [rpc.label, rpc.color]), [["b", "palette-1"]])
})

Deno.test("moves become CSS for their orientation only", () => {
    const css = layoutCss(normalizeLayout({ moved: { landscape: { stop: { x: 0.1, y: -0.05 } } } }))
    assertStringIncludes(css, "@media (orientation: landscape)")
    assertStringIncludes(css, "translate: calc(0.1000 * 100vw) calc(-0.0500 * 100vh)")
    assertEquals(css.includes("portrait"), false)
    assertEquals(layoutCss(normalizeLayout(null)), "")
})

Deno.test("a pressed RPC goes to the top of the history, once", () => {
    const pressed = (name: string, at: number) => ({ module: "m", name, label: name, doc: "", at })
    let history = [pressed("a", 1), pressed("b", 2)]
    history = addToHistory(history, pressed("b", 3))
    assertEquals(history.map((one) => one.name), ["b", "a"])
    for (let index = 0; index < 30; index++) {
        history = addToHistory(history, pressed(`x${index}`, index))
    }
    assertEquals(history.length, RPC_HISTORY_MAX)
})

Deno.test("a phone lays out the mini view's panel in its box, live, and never the main view's", async () => {
    const { FIXED_PANELS, layoutWorkspace, normalizeArrangement } = await import("../src/ui/workspace.ts")
    const arrangement = { ...normalizeArrangement({}, ["camera:1", ...FIXED_PANELS]), stage: "camera:1" }
    const phone = { width: 390, height: 844, top: 48, bottom: 520, mobile: true }
    const rect = { x: 250, y: 90, width: 130, height: 98 }
    const layout = layoutWorkspace(arrangement, phone, { hide: [] }, { id: "scene", rect })
    assertEquals(layout.slots.scene, { rect, zone: "float", collapsed: false, hidden: false, mini: true })
    assertEquals(layout.slots["camera:1"].zone, "stage")
    assertEquals(layoutWorkspace(arrangement, phone, { hide: [] }, { id: "camera:1", rect }).slots["camera:1"].zone, "stage")
})

Deno.test("mini view home: on its side, just right of the RPC list (the room's margin between), else MINI_HOME", () => {
    const bounds = { x: 6, y: 48, width: 628, height: 300 }
    const size = { width: 136, height: 102 }
    const list = { x: 12, y: 80, width: 140, height: 120 }
    const beside = miniHome("landscape", bounds, size, list)
    assertEquals(beside.x - size.width / 2, list.x + list.width + bounds.x)
    assertEquals(miniHome("landscape", bounds, size, null), fromFraction(MINI_HOME.landscape, bounds))
    assertEquals(miniHome("portrait", bounds, size, list), fromFraction(MINI_HOME.portrait, bounds))
})
