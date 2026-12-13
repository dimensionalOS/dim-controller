// The action bar (core/actionButtons.ts): this machine's buttons along the bottom of the main view, scrolling sideways;
// a click runs the button's shell command and shows how it went. Edit adds a button (label + command) or removes one
// for good. After them, the running blueprint's zero-argument RPCs (core/rpcButtons.ts), one button each, its border
// its module's color (core/rpcButtons.ts moduleHues); hovering shows the module and the RPC's docstring.
// Folded by default (and with no buttons, or hidden with its ‹): a single › at the edge.
import { useEffect, useState } from "react"
import { Button, Card, TextInput } from "dimos-react"
import { useStore } from "../core/store.ts"
import { actionButtons, addActionButton, removeActionButton, type RunResult, runActionButton } from "../core/actionButtons.ts"
import { callRpc, moduleHues, type RpcButton, rpcButtons, watchRpcButtons } from "../core/rpcButtons.ts"
import type { ViewerApp } from "../core/app.ts"
import { Icon } from "./icons.tsx"
import { rememberRpc } from "./phoneLayout.ts"
import type { WorkspaceApi } from "./Workspace.tsx"

const HIDDEN_KEY = "lv.actionBar.hidden"
/** folded until this viewer opens it (Jeff 10-26: folded by default) */
const readHidden = () => {
    try {
        return localStorage.getItem(HIDDEN_KEY) !== "0"
    } catch {
        return true
    }
}

/** how long a run's result stays beside the bar */
const RESULT_MS = 8000

export function ActionBar({ api, app }: { api: WorkspaceApi; app: ViewerApp }) {
    const { buttons } = useStore(actionButtons)
    const { buttons: rpcs } = useStore(rpcButtons)
    const hues = moduleHues(rpcs)
    useEffect(() => watchRpcButtons(app.runs), [app])
    const [opened, setOpened] = useState(false)
    // hidden by this viewer (the › brings it back), kept across reloads
    const [hidden, setHidden] = useState(() => readHidden())
    const [editing, setEditing] = useState(false)
    const [adding, setAdding] = useState(false)
    const [running, setRunning] = useState<Set<string>>(new Set())
    const [result, setResult] = useState<(RunResult & { label: string; at: number }) | null>(null)
    const [details, setDetails] = useState(false)
    const [confirm, setConfirm] = useState<string | null>(null)
    useEffect(() => {
        if (!result || details) {
            return
        }
        const timer = setTimeout(() => setResult(null), RESULT_MS)
        return () => clearTimeout(timer)
    }, [result, details])
    const stage = api.layout.stage
    if (stage.width < 120) {
        return null
    }
    const hide = (value: boolean) => {
        setHidden(value)
        try {
            localStorage.setItem(HIDDEN_KEY, value ? "1" : "0")
        } catch {
            // no storage: hidden for this page only
        }
    }
    const open = !hidden && (opened || buttons.length > 0 || rpcs.length > 0)
    const place = { left: stage.x + 8, bottom: innerHeight - (stage.y + stage.height) + 8, maxWidth: stage.width - 16 }
    if (!open) {
        return (
            <div className="action-bar collapsed" style={place}>
                <Button className="dr-btn--icon action-bar-toggle" title="Action buttons" aria-label="Action buttons" onClick={() => {
                    hide(false)
                    setOpened(true)
                }} data-testid="action-bar-open">
                    <Icon name="chevron-right" size={16} />
                </Button>
            </div>
        )
    }
    const run = async (id: string, label: string, call: () => Promise<RunResult> = () => runActionButton(id)) => {
        setRunning((now) => new Set(now).add(id))
        const outcome = await call()
        setRunning((now) => {
            const next = new Set(now)
            next.delete(id)
            return next
        })
        setDetails(false)
        setResult({ ...outcome, label, at: Date.now() })
    }
    return (
        <div className="action-bar" style={place} data-testid="action-bar">
            <Button className="dr-btn--icon action-bar-toggle" title="Hide the action buttons" aria-label="Hide the action bar" onClick={() => {
                hide(true)
                setOpened(false)
                setEditing(false)
                setAdding(false)
            }} data-testid="action-bar-hide">
                <Icon name="chevron-left" size={16} />
            </Button>
            <div className="action-bar-scroll">
                {buttons.map((button) => (
                    <span key={button.id} className="action-button-wrap">
                        <Button
                            className={`action-button ${running.has(button.id) ? "running" : ""}`}
                            title={button.command}
                            disabled={editing}
                            onClick={() => run(button.id, button.label)}
                            data-testid="action-button"
                        >
                            {button.label}
                        </Button>
                        {editing && (
                            confirm === button.id
                                ? <Button className="action-button-remove confirm" onClick={() => {
                                    setConfirm(null)
                                    removeActionButton(button.id).catch(() => {})
                                }}>Remove for good</Button>
                                : <Button className="dr-btn--icon action-button-remove" title={`Remove ${button.label}`} aria-label={`Remove ${button.label}`} onClick={() => setConfirm(button.id)}>
                                    <Icon name="close" size={13} />
                                </Button>
                        )}
                    </span>
                ))}
                {rpcs.map((rpc) => (
                    <span key={`rpc:${rpc.module}/${rpc.name}`} className="action-button-wrap">
                        <Button
                            className={`action-button rpc ${running.has(rpcId(rpc)) ? "running" : ""}`}
                            style={{ borderColor: `hsl(${hues.get(rpc.module)} 65% 55%)` }}
                            title={`${rpc.module}${rpc.doc ? `\n\n${rpc.doc}` : ""}`}
                            disabled={editing}
                            onClick={() => {
                                // pressed on this device: a phone lists it between its sticks (ui/RpcShortcuts.tsx)
                                rememberRpc(rpc)
                                run(rpcId(rpc), rpc.label, () => callRpc(rpc))
                            }}
                            data-testid="rpc-button"
                        >
                            {rpc.label}
                        </Button>
                    </span>
                ))}
                {(editing || buttons.length === 0) && (
                    <Button className="action-button add" onClick={() => setAdding(true)} data-testid="action-add">+ Add</Button>
                )}
            </div>
            {buttons.length > 0 && (
                <Button className="dr-btn--icon action-bar-edit" pressed={editing} title={editing ? "Done" : "Edit: add or remove buttons"} aria-label="Edit the action buttons" onClick={() => {
                    setEditing(!editing)
                    setConfirm(null)
                    setAdding(false)
                }} data-testid="action-edit">
                    <Icon name={editing ? "check" : "edit"} size={15} />
                </Button>
            )}
            {adding && <AddForm onClose={() => setAdding(false)} />}
            {result && (
                <button type="button" className={`action-result ${result.ok ? "ok" : "bad"}`} onClick={() => setDetails(!details)} data-testid="action-result">
                    {result.ok ? "✓" : "✕"} {result.label}{result.error ? `: ${result.error}` : result.ok || result.exitCode === null ? "" : ` · exit ${result.exitCode}`}
                </button>
            )}
            {result && details && (
                <Card className="action-output" padded>
                    <div className="action-output-head">
                        <span>{result.label}: {result.exitCode === null ? (result.ok ? "ok" : "failed") : `exit ${result.exitCode}`} · {(result.ms / 1000).toFixed(1)} s</span>
                        <button type="button" className="net-icon-button" aria-label="Close" onClick={() => setResult(null)}>×</button>
                    </div>
                    {result.stdout && <pre>{result.stdout}</pre>}
                    {result.stderr && <pre className="stderr">{result.stderr}</pre>}
                    {!result.stdout && !result.stderr && <p className="dim">no output</p>}
                </Card>
            )}
        </div>
    )
}

const rpcId = (rpc: RpcButton) => `rpc:${rpc.module}/${rpc.name}`

function AddForm({ onClose }: { onClose: () => void }) {
    const [label, setLabel] = useState("")
    const [command, setCommand] = useState("")
    const [error, setError] = useState("")
    const add = async () => {
        try {
            await addActionButton(label, command)
            onClose()
        } catch (failed) {
            setError((failed as Error).message)
        }
    }
    return (
        <Card className="action-add-form" padded data-testid="action-add-form">
            <TextInput value={label} onChange={setLabel} placeholder="Label" aria-label="Label" autoFocus />
            <TextInput value={command} onChange={setCommand} onEnter={add} placeholder="Shell command (runs on this machine)" aria-label="Command" className="mono" />
            {error && <p className="action-add-error">{error}</p>}
            <div className="action-add-actions">
                <Button onClick={onClose}>Cancel</Button>
                <Button variant="primary" disabled={!label.trim() || !command.trim()} onClick={add}>Add</Button>
            </div>
        </Card>
    )
}
