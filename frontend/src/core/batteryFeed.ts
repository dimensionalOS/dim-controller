// Every sensor_msgs.BatteryState topic on the bridge: a battery chip per stream, by its name (ui/BarChips.tsx, styled
// after the Go2 app's: an outline filled to the charge, a bolt while charging, greyed when stale). A neutral readout:
// low battery (its color and its notification) is Desktop's own, ui.battery_low_percent.
// A reading of exactly 0 % is a missing pack (an M20 with one of its two packs out), not an empty one: a grey dash.
// Streamed at low priority, latest-only: a battery reading is never worth bandwidth the drive or the views need.
import { decode, type LcmValue } from "./lcm/lcm.ts"
import { type Connection, Priority } from "./transport.ts"
import { PRIORITY_TIERS } from "./bandwidth.ts"
import { Store } from "./store.ts"

/** A BatteryState's charge in percent (ROS says 0..1; some publishers send 0..100), or null when it has none. */
export function batteryPercent(state: LcmValue): number | null {
    const raw = Number(state?.percentage)
    if (Number.isFinite(raw) && raw >= 0) {
        return raw <= 1 ? raw * 100 : Math.min(raw, 100)
    }
    const charge = Number(state?.charge)
    const capacity = Number(state?.capacity)
    if (Number.isFinite(charge) && Number.isFinite(capacity) && capacity > 0) {
        return Math.max(0, Math.min(100, (charge / capacity) * 100))
    }
    return null
}

/** exactly 0 % is a pack that isn't there (its BMS reports nothing), not an empty one */
export const isMissingPack = (percent: number | null) => percent === 0

/** a reading older than this is stale: the chip greys out */
export const BATTERY_STALE_MS = 5000
/** a Li-ion cell's voltage at empty and full, for a charge from cell voltages when the publisher sends no percentage */
const CELL_EMPTY_V = 3.3
const CELL_FULL_V = 4.2
/** sensor_msgs/BatteryState POWER_SUPPLY_STATUS_* */
const STATUS_CHARGING = 1
const STATUS_FULL = 4
/** the BatteryState subscription's options: low priority, latest-only (a dropped reading is replaced a second later) */
export const BATTERY_SUBSCRIBE = { maxHz: 1, delivery: "latest", priority: Priority.BACKGROUND, bandwidthPriority: PRIORITY_TIERS.background } as const

export interface BatteryReading {
    topic: string
    /** 0..100, or null when the message has no charge and no cell voltages to tell it from */
    percent: number | null
    /** whether the percent came from cell voltages (an estimate) */
    estimated: boolean
    voltage: number | null
    /** amps, positive while charging (ROS) */
    current: number | null
    temperature: number | null
    charging: boolean
    full: boolean
    cells: number[]
    receivedAt: number
}

const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)

/** A decoded BatteryState as the chip shows it; with no charge in it, an estimate from its cells' mean voltage (V or mV). */
export function batteryReading(topic: string, state: LcmValue, receivedAt: number): BatteryReading {
    const cells = (Array.isArray(state?.cell_voltage) || ArrayBuffer.isView(state?.cell_voltage) ? Array.from(state.cell_voltage as ArrayLike<number>) : [])
        .filter((volts) => Number.isFinite(volts) && volts > 0)
        .map((volts) => (volts > 100 ? volts / 1000 : volts))
    let percent = batteryPercent(state)
    let estimated = false
    if (percent === null && cells.length) {
        const mean = cells.reduce((sum, volts) => sum + volts, 0) / cells.length
        percent = Math.max(0, Math.min(100, ((mean - CELL_EMPTY_V) / (CELL_FULL_V - CELL_EMPTY_V)) * 100))
        estimated = true
    }
    const status = Number(state?.power_supply_status)
    return {
        topic,
        percent,
        estimated,
        voltage: finite(state?.voltage),
        current: finite(state?.current),
        temperature: finite(state?.temperature),
        charging: status === STATUS_CHARGING,
        full: status === STATUS_FULL,
        cells,
        receivedAt,
    }
}

/** fresh, or greyed: no reading for a while, or a missing pack (no colors by charge: Desktop owns low battery) */
export type BatteryTone = "ok" | "stale"

export type BatteryChipView = { topic: string; label: string; percent: number | null; tone: BatteryTone; text: string; charging: boolean; detail: string }

/** A battery's name as its chip shows it: its topic (its namespace), without the leading slash. */
export const batteryLabel = (topic: string) => topic.replace(/^\//, "")

/** The batteries to show, by name: with several, only the named ones (the overall `battery` is left out), as Desktop's Home does. */
export function shownBatteries(readings: BatteryReading[]): BatteryReading[] {
    const named = readings.filter((reading) => batteryLabel(reading.topic) !== "battery")
    return [...(readings.length > 1 && named.length ? named : readings)].sort((a, b) => batteryLabel(a.topic).localeCompare(batteryLabel(b.topic)))
}

/** One battery's chip: its charge, a grey dash for a missing pack, volts when it sends no charge. */
export function batteryChipOf(reading: BatteryReading, now: number): BatteryChipView {
    const parts = [
        reading.percent === null ? "charge unknown" : isMissingPack(reading.percent) ? "missing (reads 0%)" : `${Math.round(reading.percent)}%${reading.estimated ? " (from cell voltages)" : ""}`,
        reading.charging ? "charging" : reading.full ? "full" : null,
        reading.voltage === null ? null : `${reading.voltage.toFixed(1)} V`,
        reading.current === null ? null : `${reading.current.toFixed(2)} A`,
        reading.temperature === null ? null : `${reading.temperature.toFixed(0)} °C`,
        reading.cells.length ? `${reading.cells.length} cells ${Math.min(...reading.cells).toFixed(2)}–${Math.max(...reading.cells).toFixed(2)} V` : null,
    ].filter(Boolean)
    const stale = now - reading.receivedAt > BATTERY_STALE_MS
    const age = stale ? ` · no reading for ${Math.round((now - reading.receivedAt) / 1000)} s` : ""
    const label = batteryLabel(reading.topic)
    const detail = `${label}: ${parts.join(" · ")}${age}`
    // a missing pack: a grey dash, never 0 %
    if (isMissingPack(reading.percent)) {
        return { topic: reading.topic, label, percent: null, tone: "stale", text: "—", charging: false, detail }
    }
    const percent = reading.percent === null ? null : Math.round(reading.percent)
    return {
        topic: reading.topic,
        label,
        percent,
        tone: stale ? "stale" : "ok",
        text: percent === null ? (reading.voltage === null ? "—" : `${reading.voltage.toFixed(1)} V`) : `${percent}%`,
        charging: reading.charging && !stale,
        detail,
    }
}

/** A chip per battery stream, by name. */
export const batteryChips = (readings: BatteryReading[], now: number): BatteryChipView[] => shownBatteries(readings).map((reading) => batteryChipOf(reading, now))

/** the latest reading of each BatteryState topic (core/batteryFeed.ts feeds it; the bar's chips show it) */
export const batteryReadings = new Store<{ readings: BatteryReading[] }>({ readings: [] })

export function feedBattery(connection: Connection) {
    const subscribed = new Set<string>()
    const sync = () => {
        for (const topic of connection.status.get().topics) {
            if (topic.type !== "sensor_msgs.BatteryState" || subscribed.has(topic.key)) {
                continue
            }
            subscribed.add(topic.key)
            connection.subscribe(topic.key, { ...BATTERY_SUBSCRIBE }, (message) => {
                try {
                    const state = decode("sensor_msgs.BatteryState", message.bytes)
                    const reading = batteryReading(topic.name, state, Date.now())
                    batteryReadings.set({ readings: [...batteryReadings.get().readings.filter((other) => other.topic !== topic.name), reading] })
                } catch {
                    // a malformed message: skip it
                }
            })
        }
    }
    connection.status.subscribe(sync)
    sync()
}
