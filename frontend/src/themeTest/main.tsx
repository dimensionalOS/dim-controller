// The theme-test page (theme-test.html): the real Controller on fixed sample data, for screenshots in every skin and
// section (?skin=<id>&section=<name>). env.ts (the frozen clock, no network, the section's saved settings) runs before
// any of the app's modules: they are loaded only after it, so their module-level stores already read its values.
import "./env.ts"

await import("./page.tsx")
