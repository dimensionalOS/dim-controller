// Crippled, not crashed: a view that can't run (no WebGL, or it threw while rendering) says so in place, and the rest of
// the page keeps working.
import { Component, type ReactNode } from "react"
import { Card } from "dimos-react"
import { Icon } from "./icons.tsx"

/** A short notice centered over the view that can't run. */
export function Unavailable({ what, reason }: { what: string; reason: string }) {
    return (
        <Card padded={false} className="view-unavailable" role="status">
            <Icon name="warn" size={15} />
            <span>{what} unavailable: {reason}</span>
        </Card>
    )
}

/** Catches a render-time throw in one view so it can't take the whole page down with it. */
export class ContainCrash extends Component<{ what: string; children: ReactNode }, { error: string | null }> {
    override state = { error: null as string | null }

    static getDerivedStateFromError(error: unknown) {
        return { error: error instanceof Error ? error.message : String(error) }
    }

    override componentDidCatch(error: unknown) {
        console.error(`${this.props.what} crashed`, error)
    }

    override render() {
        return this.state.error ? <Unavailable what={this.props.what} reason={this.state.error} /> : this.props.children
    }
}

/** Catches a throw that would take the whole page down (a blank screen): says what broke and offers a reload instead. */
export class PageCrash extends Component<{ children: ReactNode }, { error: string | null }> {
    override state = { error: null as string | null }

    static getDerivedStateFromError(error: unknown) {
        return { error: error instanceof Error ? error.message : String(error) }
    }

    override componentDidCatch(error: unknown) {
        console.error("The page crashed", error)
    }

    override render() {
        if (!this.state.error) {
            return this.props.children
        }
        return (
            <div className="page-crash" role="alert">
                <Icon name="warn" size={22} />
                <b>Controller stopped working</b>
                <span className="page-crash-reason">{this.state.error}</span>
                <button type="button" className="page-crash-reload" onClick={() => location.reload()}>Reload</button>
            </div>
        )
    }
}
