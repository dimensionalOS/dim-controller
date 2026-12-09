// This device's location in the recording (Recording options → Advanced → Device GPS, off by default): while it's on
// and a recording runs, each Geolocation fix goes to the backend (POST api/recorder/gps), which records it as a
// sensor_msgs.NavSatFix on /device_gps (and speed/heading as /device_gps_velocity). It's this device's choice (the
// browser's location permission is too), so it's kept in the browser, not in the shared settings.
import { Store } from "./store.ts"
import { readLocal, writeLocal } from "./videoQuality.ts"

const KEY = "controller.record.deviceGps"

export interface DeviceGpsState {
    on: boolean
    /** why it can't run (no permission, no GPS, not HTTPS), else null */
    problem: string | null
    /** fixes sent in this recording */
    fixes: number
}

export const deviceGps = new Store<DeviceGpsState>({ on: readLocal(KEY, false), problem: null, fixes: 0 })

/** The fields the backend reads (server/src/gps.rs `Fix`): a GeolocationPosition's coords and timestamp. */
export function fixBody(position: GeolocationPosition) {
    const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = position.coords
    return { timestamp: position.timestamp, latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }
}

function geolocation(): Geolocation | null {
    return globalThis.navigator?.geolocation ?? null
}

function explain(error: GeolocationPositionError | Error): string {
    if ("code" in error && error.code === 1) {
        return "location permission was denied (allow it in the browser's site settings)"
    }
    if ("code" in error && error.code === 2) {
        return "this device can't find its location"
    }
    if ("code" in error && error.code === 3) {
        return "the location took too long"
    }
    return error.message
}

/** Turns it on (asking for the location permission now, so a recording doesn't stop to ask) or off. */
export function setDeviceGps(on: boolean): Promise<void> {
    if (!on) {
        writeLocal(KEY, false)
        deviceGps.update({ on: false, problem: null })
        return Promise.resolve()
    }
    const geo = geolocation()
    if (!geo || !globalThis.isSecureContext) {
        deviceGps.update({ on: false, problem: globalThis.isSecureContext === false ? "the browser gives a location only to an https page" : "this browser has no location" })
        return Promise.resolve()
    }
    return new Promise((resolve) => {
        geo.getCurrentPosition(
            () => {
                writeLocal(KEY, true)
                deviceGps.update({ on: true, problem: null })
                resolve()
            },
            (error) => {
                writeLocal(KEY, false)
                deviceGps.update({ on: false, problem: explain(error) })
                resolve()
            },
            { enableHighAccuracy: true, timeout: 30_000 },
        )
    })
}

/** While `recording`, sends each fix to the recorder (when it's on); returns the stop. */
export function followDeviceGps(recording: boolean, send: (body: ReturnType<typeof fixBody>) => Promise<unknown>): () => void {
    const geo = geolocation()
    if (!recording || !deviceGps.get().on || !geo) {
        return () => {}
    }
    deviceGps.update({ fixes: 0 })
    const watch = geo.watchPosition(
        (position) => {
            send(fixBody(position))
                .then(() => deviceGps.update({ fixes: deviceGps.get().fixes + 1, problem: null }))
                .catch((error) => deviceGps.update({ problem: `not recorded: ${error.message ?? error}` }))
        },
        (error) => deviceGps.update({ problem: explain(error) }),
        { enableHighAccuracy: true, maximumAge: 0 },
    )
    return () => geo.clearWatch(watch)
}
