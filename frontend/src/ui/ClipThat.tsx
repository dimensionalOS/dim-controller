// "Clip that": under FAST on a phone, beside Go to in the desktop bar. One tap publishes true on clip_that (std_msgs.Bool), so whatever records
// the robot can keep the last moments. It never drives anything.
import { useRef, useState } from "react"
import { Button } from "dimos-react"
import type { ViewerApp } from "../core/app.ts"
import { encode } from "../core/lcm/lcm.ts"
import { dimosKey, type Publisher } from "../core/transport.ts"

/** how long the button says it sent (or failed) */
const SHOWN_MS = 1200

export function ClipThatButton({ app }: { app: ViewerApp }) {
    const publisher = useRef<Publisher | null>(null)
    const [outcome, setOutcome] = useState<"sent" | "failed" | null>(null)
    const clip = () => {
        try {
            const client = app.connection.client
            if (!client) {
                throw new Error("not connected")
            }
            publisher.current ??= client.publisher(dimosKey("clip_that", "std_msgs.Bool"), { delivery: "reliable" })
            publisher.current.put(encode("std_msgs.Bool", { data: true }))
            setOutcome("sent")
        } catch {
            setOutcome("failed")
        }
        setTimeout(() => setOutcome(null), SHOWN_MS)
    }
    return (
        <Button className={`clip-that-button ${outcome ?? ""}`} onClick={clip} title="Publish true on clip_that" data-testid="clip-that">
            {outcome === "sent" ? "Clipped ✓" : outcome === "failed" ? "Not sent" : "Clip that"}
        </Button>
    )
}
