import { assertEquals } from "jsr:@std/assert@1"
import { moduleHues, zeroArgRpcs } from "../src/core/rpcButtons.ts"

Deno.test("only RPCs the scan saw take no parameters get a button", () => {
    const buttons = zeroArgRpcs([
        { id: "m20connection", rpcs: [{ name: "standup", doc: "Stand.", params: [] }, { name: "move", params: [{ name: "twist" }] }, { name: "unscanned", params: null }] },
        { id: "planner", rpcs: [{ name: "stop_navigation", params: [] }] },
        { id: "empty" },
    ])
    assertEquals(buttons, [
        { module: "m20connection", name: "standup", label: "Standup", doc: "Stand." },
        { module: "planner", name: "stop_navigation", label: "Stop Navigation", doc: "" },
    ])
})

Deno.test("RPCs returning nothing come first, then a bool, then the rest (unannotated with the rest)", () => {
    const names = zeroArgRpcs([
        { id: "a", rpcs: [{ name: "status", params: [], return_type: "str" }, { name: "standup", params: [], return_type: "bool" }, { name: "odd", params: [], return_type: null }] },
        { id: "b", rpcs: [{ name: "stop", params: [], return_type: "None" }, { name: "ready", params: [], return_type: "bool" }] },
    ]).map((button) => button.name)
    assertEquals(names, ["stop", "standup", "ready", "status", "odd"])
})

Deno.test("each module gets its own hue, far from the others", () => {
    const hues = moduleHues(zeroArgRpcs([{ id: "m20connection", rpcs: [{ name: "a", params: [] }] }, { id: "mlsplannernative", rpcs: [{ name: "b", params: [] }] }]))
    assertEquals(hues.size, 2)
    const apart = Math.abs(hues.get("m20connection")! - hues.get("mlsplannernative")!)
    assertEquals(Math.min(apart, 360 - apart) > 90, true)
})

Deno.test("only RPCs whose labels collide are prefixed, by namespace, else by module id", () => {
    const labels = zeroArgRpcs([
        { id: "front_lidar:airy", namespace: "front_lidar", rpcs: [{ name: "reboot", params: [] }] },
        { id: "rear_lidar:airy", namespace: "rear_lidar", rpcs: [{ name: "reboot", params: [] }] },
        { id: "a", rpcs: [{ name: "stop", params: [] }] },
        { id: "b", rpcs: [{ name: "stop", params: [] }] },
        { id: "planner", rpcs: [{ name: "stop_navigation", params: [] }] },
    ]).map((button) => button.label)
    assertEquals(labels, ["Front Lidar: Reboot", "Rear Lidar: Reboot", "A: Stop", "B: Stop", "Stop Navigation"])
})

Deno.test("modules sharing a namespace fall back to their ids", () => {
    const labels = zeroArgRpcs([
        { id: "ns:x", namespace: "ns", rpcs: [{ name: "reset", params: [] }] },
        { id: "ns:y", namespace: "ns", rpcs: [{ name: "reset", params: [] }] },
    ]).map((button) => button.label)
    assertEquals(labels, ["ns:x: Reset", "ns:y: Reset"])
})
