// What shows while the rest of the page (the 3D view, the panels: App.tsx and three.js, their own chunk) loads: the bar's
// STOP and link, the disengaged banner, and the keys already driving through the drive core (core/driveCore.ts).
import { Button, Kbd } from "dimos-react"
import type { DriveCore } from "../core/driveCore.ts"
import { useStore } from "../core/store.ts"
import { maxLatencyOf } from "../core/linkWatch.ts"
import { disengagedBanner, disengagedText, linkChip } from "./barStatus.ts"
import { useKeyboard } from "./useKeyboard.ts"
import { useMobile } from "./useMobile.ts"

const NO_PANELS = { toggleRail: () => {}, toggleFocus: () => {} }

export function BootShell({ core }: { core: DriveCore }) {
    useKeyboard(core.drive, core.profile, NO_PANELS, core.joy)
    const connection = useStore(core.connection.status)
    const { halt } = useStore(core.drive.state)
    const link = linkChip(connection, core.connection.latencyMs(), null, maxLatencyOf(useStore(core.settings).maxLatencyMs))
    const stop = () => core.drive.stop()
    const mobile = useMobile()
    if (mobile) {
        // a phone: the page's own frame, its pieces where the page puts them (the same classes), so when the page arrives
        // nothing moves: the top bar's buttons as empty slots and the link chip, the stick rings, STOP and FAST
        return (
            <div className="app mobile boot-phone" data-testid="boot-shell">
                <div className="phone-corners">
                    <span className="dr-btn--icon corner-button boot-slot" />
                    <div className="corner-chips">
                        <span className={`bar-chip tone-${link.tone} bar-link`} title={link.detail} data-testid="bar-link">
                            <span className="bar-dot" />
                            <span className="bar-value bar-link-value">{link.numbers ? `${link.numbers.rate} Mbps · ${link.numbers.ms} ms` : link.text}</span>
                        </span>
                    </div>
                    <span className="boot-slot boot-slot-record" />
                    <span className="dr-btn--icon corner-button boot-slot" />
                    <span className="dr-btn--icon corner-button boot-slot" />
                </div>
                <div className="drive-hud mobile">
                    <div className="stick-zone left"><div className="dr-thumbstick-base" /></div>
                    <div className="hud-center">
                        <span className="hud-note boot-placeholder">+0.00 / +0.00 m/s · +0.00 rad/s</span>
                        <Button className="stop-button" data-testid="stop-button" title="Stop now" onPointerDown={stop} onClick={stop}>STOP</Button>
                        <Button className="boost-button" disabled>FAST</Button>
                    </div>
                    <div className="stick-zone right"><div className="dr-thumbstick-base" /></div>
                </div>
            </div>
        )
    }
    return (
        <div className="boot-shell" data-testid="boot-shell">
            <div className="boot-shell-stage">
                <span>Loading the 3D view and panels…</span>
                <span className="boot-shell-hint">W / S drive, A / D turn, Q / E strafe, Space stops</span>
            </div>
            <header className="main-bar" data-testid="main-bar">
                <div className="main-bar-side left">
                    <Button className="top-stop" data-testid="stop-button" title="Stop now (Space, always)" onPointerDown={stop} onClick={stop}>
                        <span>STOP</span>
                        <Kbd className="lv-kbd">Space</Kbd>
                    </Button>
                </div>
                <div className="main-bar-middle">
                    <span className={`bar-chip tone-${link.tone} bar-link`} title={link.detail} data-testid="bar-link">
                        <span className="bar-dot" />
                        <span className="bar-value bar-link-value">{link.numbers ? `${link.numbers.rate} Mbps · ${link.numbers.ms} ms` : link.text}</span>
                    </span>
                </div>
                <div className="main-bar-side right" />
                {halt && (
                    <div className="drive-halt-banner" role="alert" data-testid="drive-halt-banner" title={disengagedText(halt)}>
                        <span>{disengagedBanner(halt)}</span>
                        <Button className="reconnect-button" data-testid="reconnect-button" disabled={halt.reconnecting} onClick={() => core.reconnect()}>
                            {halt.reconnecting ? "Reconnecting…" : "Reconnect"}
                        </Button>
                    </div>
                )}
            </header>
        </div>
    )
}
