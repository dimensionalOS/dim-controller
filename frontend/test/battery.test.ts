import { assertEquals } from "jsr:@std/assert@1"
import { BATTERY_STALE_MS, BATTERY_SUBSCRIBE, batteryChips, batteryPercent, batteryReading } from "../src/core/batteryFeed.ts"

const chipOf = (reading: ReturnType<typeof batteryReading>, now: number) => batteryChips([reading], now)[0]

Deno.test("batteryPercent reads ROS 0..1, 0..100, and charge/capacity", () => {
    assertEquals(batteryPercent({ percentage: 0.42 }), 42)
    assertEquals(batteryPercent({ percentage: 87 }), 87)
    assertEquals(batteryPercent({ percentage: NaN, charge: 5, capacity: 20 }), 25)
    assertEquals(batteryPercent({ percentage: NaN }), null)
})

Deno.test("a missing pack is a grey dash, never 0 %; the other pack shows beside it", () => {
    const missing = batteryReading("/battery_left", { percentage: 0, voltage: 0 }, 0)
    const chips = batteryChips([missing, batteryReading("/battery_right", { percentage: 0.6 }, 0)], 0)
    assertEquals(chips.map((chip) => [chip.label, chip.text, chip.tone]), [["battery_left", "—", "stale"], ["battery_right", "60%", "ok"]])
    assertEquals(chips[0].detail, "battery_left: missing (reads 0%) · 0.0 V")
})

Deno.test("a Go2's BatteryState reads as the chip shows it: charge, charging, volts, amps, cells", () => {
    const go2 = { percentage: 0.62, voltage: 29.4, current: 1.5, temperature: 31, power_supply_status: 1, cell_voltage: [4.1, 4.12, 4.09] }
    const reading = batteryReading("/battery", go2, 1000)
    assertEquals([reading.percent, reading.estimated, reading.charging, reading.voltage, reading.cells.length], [62, false, true, 29.4, 3])
    const chip = chipOf(reading, 1500)
    assertEquals([chip.text, chip.tone, chip.charging], ["62%", "ok", true])
    assertEquals(chip.detail.includes("29.4 V") && chip.detail.includes("1.50 A") && chip.detail.includes("31 °C"), true)
})

Deno.test("a neutral readout: no colors by charge, grey once stale", () => {
    const tone = (percentage: number, age = 0) => chipOf(batteryReading("/battery", { percentage }, 0), age).tone
    assertEquals([tone(0.8), tone(0.5), tone(0.2), tone(0.01)], ["ok", "ok", "ok", "ok"])
    assertEquals(tone(0.8, BATTERY_STALE_MS + 1), "stale")
    assertEquals(chipOf(batteryReading("/battery", { percentage: 0.1, power_supply_status: 1 }, 0), BATTERY_STALE_MS + 1).charging, false)
})

Deno.test("no percentage: estimated from cell voltages (V or mV), else hidden (volts shown)", () => {
    const fromCells = batteryReading("/battery", { percentage: NaN, cell_voltage: [3.75, 3.75] }, 0)
    assertEquals([Math.round(fromCells.percent!), fromCells.estimated], [50, true])
    assertEquals(Math.round(batteryReading("/battery", { percentage: NaN, cell_voltage: new Float32Array([4200, 4200]) }, 0).percent!), 100)
    const none = batteryReading("/battery", { percentage: NaN, voltage: 25.2 }, 0)
    assertEquals(none.percent, null)
    assertEquals(chipOf(none, 0).text, "25.2 V")
    assertEquals(batteryChips([], 0), [])
})

Deno.test("several batteries: a chip each, by name, the overall battery left out; one battery: itself", () => {
    const chips = batteryChips([
        batteryReading("/battery/right", { percentage: 0.3 }, 0),
        batteryReading("/battery", { percentage: 0.5 }, 0),
        batteryReading("/battery/left", { percentage: 0.9 }, 0),
    ], 0)
    assertEquals(chips.map((chip) => [chip.label, chip.text]), [["battery/left", "90%"], ["battery/right", "30%"]])
    assertEquals(batteryChips([batteryReading("/battery", { percentage: 0.5 }, 0)], 0).map((chip) => chip.label), ["battery"])
})

Deno.test("the battery stream is low priority and latest-only", () => {
    assertEquals(BATTERY_SUBSCRIBE.delivery, "latest")
    assertEquals(BATTERY_SUBSCRIBE.bandwidthPriority < 1, true)
    assertEquals(BATTERY_SUBSCRIBE.priority, 7)
})
