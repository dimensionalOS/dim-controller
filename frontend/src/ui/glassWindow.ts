import { Store } from "../core/store.ts"

/** the glass-to-glass test's window (ui/GlassToGlass.tsx, its own chunk): open or not (the Network modal opens it) */
export const glassWindow = new Store<{ open: boolean }>({ open: false })
