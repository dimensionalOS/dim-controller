# Theme inventory (before the theme migration)

Every place the controller's frontend uses a visual value, recorded before DimOS Desktop changes its theme system.
Scope: `frontend/src` (not `src/vendor/`), `frontend/index.html`, `frontend/public/icon.svg`, the repo-root `icon.svg`.
Desktop's tokens are the `--x` names in its `/theme.css` (taken from `localhost:5555/theme.css`, the same file as the
saved baseline: the `:root` block (Portal) plus per-skin blocks `html[data-skin="green" | "hackerman" | "research" |
"retro" | "solarpunk" | "vibeslop-light" | "vibeslop"]`, and a `[data-block]` block that remaps tokens on blocks).

**Classes**

- **a**: already reads a Desktop theme var (the token column names it; a var that only this app defines is followed
  by `→` and the Desktop token it resolves to).
- **b**: hardcoded (or reads a var nothing defines) but should come from the theme: the token column proposes an existing
  token, or says "new token needed".
- **c**: legitimately fixed: data colors (hash hues, colormaps), message- or image-supplied colors, user-chosen
  colors, brand art, QR codes, deliberate shapes (a circle, a square), and the type scale (font sizes and weights:
  Desktop has no size or weight tokens beyond `--title-size`, `--status-size`, `--title-weight`, `--heading-weight`).

The styles.css tables come from a script over every declaration (identical values in one section share a row).
They skip keyword-only values (`none`, `transparent`, `inherit`, `0`, `currentColor`), layout vars, and the
`opacity` property (element dimming, not a color: 30 declarations, all class c).
`letter-spacing` and `text-transform` are not listed either, though Desktop has `--track-label`, `--label-case` etc.
for them; styles.css reads `--track-label` and `--label-case` in a few places (shown as class a).

## First paint and the browser chrome

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| frontend/index.html:10 | `background: var(--bg, #05070d)` | first-paint page color (dim-app first-paint block, kept current by dim-app vendor.js); `#05070d` is Portal's `--bg` for when /theme.css is absent | a | --bg (fallback #05070d) |
| frontend/index.html:11 | `color-scheme: dark` | first-paint scheme (light skins switch it once /theme.css loads) | a | Desktop's `color-scheme` per skin |
| frontend/index.html:24 | `<link rel="stylesheet" href="/theme.css">` (only under `/apps/`), `data-skin` from `localStorage["portal.theme"]`, `data-corners` from `portal.corners` | loads Desktop's tokens before the app's CSS | a | all |
| frontend/index.html:31 | `<meta name="theme-color" content="#06090f">` | phone browser chrome color before JS runs; App.tsx:60 then rewrites it to `--bg` on every theme change (note: `#06090f` is not Portal's `--bg` `#05070d`) | b | --bg |
| frontend/index.html:30 | `<meta name="color-scheme" content="light dark">` | allows both schemes | c | |
| frontend/index.html:34 | `<body class="science">` | legacy body class (no rules in styles.css read it) | c | |

## Brand icons

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| frontend/public/icon.svg:4-17; icon.svg:4-17 (identical files) | tile `#08223a → #07070f`, sheen/rim `#fff` at 0.13/0.45/0.1/0.06, glyph gradient `#a6fbff → #3d7bff`, mask `#fff`/`#000`, scanline greys `#e2e2e2 #c2c2c2`, core flood `#fffaf0` 0.24, horizon lines `#8b5cff` 0.45, bloom 0.6 | the app icon (dimOS app icon set v6) | c | brand |
| frontend/public/robots/*.svg (drawn inline by ui/RobotIcon.tsx) | one `<type>.svg`: per-type accent, line gradient, glow opacities, each `var(--dimos-desktop--robot--icon-…, today's colors mixed by --dimos-desktop--mode--dark)` | robot-type icons | a | --dimos-desktop--mode--dark (Portal's glow when 1, Research's ink when 0) |

## The app's own CSS custom properties

Defined in styles.css (or set inline from TS) and what they resolve from.

| var | defined at | resolves from | notes |
|---|---|---|---|
| `--lv-stop` | styles.css:7 | `var(--close-red, var(--danger))` | STOP, recording, held drive: red in every skin (Portal's `--danger` is not red) |
| `--lv-stop-hover` | styles.css:8 | `var(--close-red-hover, var(--lv-stop))` | |
| `--lv-over-video` | styles.css:10 | `color-mix(in srgb, var(--fg) 55%, transparent)` | lines/glows over video; no plain fallback |
| `--lv-bar` | styles.css:14 | `color-mix(in srgb, var(--card) 92%, transparent)` | frosted bars; no plain fallback |
| `--lv-bar-h` | styles.css:12, 233, 954, 955, 1158 | 64px / 96px / 52px / 80px / 44px | layout |
| `--lv-panel-gap` | styles.css:1159 | 0px | layout, read by ui/Workspace.tsx:271 |
| `--side-left`, `--side-right` | styles.css:46 | `max(env(safe-area-inset-*), var(--dim-inset-*))` | layout; `--dim-inset-*` come from Desktop's dim-app runtime |
| `--battery` | styles.css:64-67, 1060 | `--ok` / `--warn` / `--lv-stop` / `--muted-fg` by charge state | battery chip fill |
| `--record` | styles.css:81 | `var(--close-red, #ef5350)` | Record outline and pulse |
| `--stick`, `--hud-center`, `--phone-hud-h`, `--phone-center`, `--action-bar-h` | styles.css:586-656, 1066 | sizes | layout |
| `--stick-white` | styles.css:588 | `color-mix(in srgb, var(--fg) 40%, transparent)` | thumb-stick ring; no plain fallback |
| `--net-1` .. `--net-7` | styles.css:717 (light), 718 (`:root[data-dr-dark]`) | hardcoded hex palettes | should become `--cat-1..--cat-7` (Desktop has a categorical palette) |
| `--net-other` | styles.css:717 | `color-mix(in srgb, var(--muted-fg) 45%, transparent)` | |
| `--net-heat-cool`, `--net-heat-hot` | styles.css:797 | `color-mix(--net-1 45%)`, `#e0402a` | heat bar ends |
| `--kind-hue` | ui/LayersPanel.tsx:45 (inline) | `hashHue(message type)` | data hue |
| `--label-color` | set per label by dimos-react `LabelPool.place()` (three/labels.ts:37) | the caller's color (labels.ts, agent.ts, tfFrames.tsx, marker.tsx, entities.tsx, detection3d.tsx) | CSS falls back to `--primary` / `--warn` |
| `--logs-logger-width` | ui/LogsPanel.tsx:228 (inline) | longest logger label, in `ch` | layout |
| `--text`, `--text-dim`, `--popover` | read at styles.css:1369, 440; **defined nowhere** (neither here, Desktop, nor dimos-react) | dead: `--text-dim, var(--text)` resolves to nothing (inherits), `--popover` falls back to `--card` | class b: use `--muted-fg` / `--card` |

Desktop tokens styles.css reads: `--accent --accent-alt --backdrop --bg --blur --border --border-strong --card
--close-red --close-red-hover --cyan --danger --display --fg --glow-accent --hair --hover --hud --info --input-bg
--label-case --line --mono --muted-fg --ok --ok-line --primary --primary-fg --radius --radius-lg --radius-pill
--radius-round --radius-sm --raised --sans --scene-bg --sel --shadow --shadow-lg --shadow-md --shadow-sm --surface
--track-label --violet --warn --warn-line` (`--cyan` and `--line` are Desktop's legacy aliases of `--info` and
`--border`). TS reads (getPropertyValue / `var()` strings / a probe element): `--bg --scene-bg --fg --muted-fg
--primary --warn --border --card --mono --scrim --radius --display`.

Light/dark switching inside styles.css keys off dimos-react's `:root[data-dr-dark]` (net palette, sliders, the 3D
view's vignette, toggles) and square corners off `html[data-dr-square]` (styles.css:28-30 force `border-radius: 0`
everywhere except the thumb sticks and Record's dot).

## color-mix() without a plain fallback

docs/changing_the_ui.md:88-89 says old phone browsers (Chrome 108) have no `color-mix()`, so a plain colour must come
before any `color-mix` line. styles.css has **84** `color-mix()` declarations; only **5** have a plain declaration of
the same property just before them (styles.css:427, 606, 611 (x2), 1398). The other **79** have none:
styles.css:10, 14, 19, 22, 53, 61, 93, 98, 103, 152, 159, 177, 208, 209, 211, 212, 213, 253, 255, 277, 297, 298, 303,
330, 379, 382, 392, 428, 452, 490, 492, 538, 540, 555, 571, 580, 588, 596, 608, 625, 627, 717, 787, 797, 869, 903,
910, 1003, 1008, 1020, 1025, 1057, 1077, 1084, 1127, 1162, 1176, 1184, 1187, 1188, 1191, 1200, 1216, 1224, 1225, 1258,
1311, 1313, 1329, 1337, 1358, 1359, 1360, 1389. The `:root` vars built with it (`--lv-over-video`, `--lv-bar`,
`--stick-white`, `--net-other`, `--net-heat-cool`) are invalid on such a browser, so every reader of them is too.
In TS: ui/NetworkPanel.tsx:174 (`color-mix(in oklab, ...)` inline, no fallback). Desktop's own theme.css also builds
`--card`, `--sel`, `--glass`, `--ring-soft`, `--*-line` and others with `color-mix()`, so on Chrome 108 those tokens
are invalid at the source.

## dimos-react 3D Viewer: what setTheme() reads

The controller calls `viewer.setTheme()` (App.tsx:61) on every `dimos-react-theme` event. In dimos-react
58abe9a5 (`src/three/viewer.ts:569-583`, `#makeGrid` at 307-323, `themeColors()` in `src/theme/theme.ts:183-216`):

- Ground grid major lines: `--scene-grid-major`, else `--border`; minor lines: `--scene-grid`, else `--surface`
  (fallback `gray`). Grid opacity 0.18 dark / 0.14 light, from the root's computed `color-scheme`.
- Background: not drawn by three (renderer clear is `0x000000` alpha 0, viewer.ts:240); the CSS behind the canvas
  shows (styles.css:329-330 paint it from `--card` and `--scene-bg`). `--scene-bg` (else `--bg`) feeds the light-mode
  fog (`THREE.Fog(bg, 40, 110)`, none in dark) and the splat background.
- Axes: setTheme does not read them. dimos-react's own FrameHighlight, pose layer and tf_frames read `--axis-x/y/z`,
  but the controller draws its own (poseGizmo.ts, frameHighlight.ts, tfFrames.tsx, odometry.tsx AxesHelper) with
  hardcoded colors (class b below).
- Fixed in the viewer: lights `HemisphereLight(0xdde8ff, 0x202830)`, sun `0xfff4e6`, fill `0xdfe8ff` (viewer.ts:280-288).
- Other dimos-react pieces the controller uses: `ViewCube` (faces from `--raised`/`--surface`, `--border`, `--fg`,
  `--primary`, `--sans`), `LabelPool` (sets `--label-color`, styled by dimos-react's scene CSS), and its form
  controls (Button, Slider, Toggle, Select, ColorSwatch, ...), which theme themselves.

## styles.css, by section

### styles.css 1–: Page base: app vars, scrollbars, square skin, body (styles.css (no component))

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:7 | `var(--close-red, var(--danger))` | `:root` --lv-stop | a | --close-red, --danger |
| styles.css:8 | `var(--close-red-hover, var(--lv-stop))` | `:root` --lv-stop-hover | a | --close-red-hover, --lv-stop → --close-red (else --danger) |
| styles.css:10 | `color-mix(in srgb, var(--fg) 55%, transparent)` (color-mix, NO plain fallback) | `:root` --lv-over-video | a | --fg |
| styles.css:14 | `color-mix(in srgb, var(--card) 92%, transparent)` (color-mix, NO plain fallback) | `:root` --lv-bar | a | --card |
| styles.css:19 | `color-mix(in srgb, var(--fg) 30%, transparent) transparent` (color-mix, NO plain fallback) | `*:hover` scrollbar-color | a | --fg |
| styles.css:21 | `4px` | `::-webkit-scrollbar-thumb` border-radius | b | --radius-sm |
| styles.css:22 | `color-mix(in srgb, var(--fg) 30%, transparent)` (color-mix, NO plain fallback) | `*:hover::-webkit-scrollbar-thumb` background | a | --fg |
| styles.css:26 | `var(--mono)` | `code` font-family | a | --mono |
| styles.css:26 | `12.5px` | `code` font-size | c | type scale |
| styles.css:26 | `var(--cyan)` | `code` color | a | --cyan (legacy alias of --info) |
| styles.css:28 | `0 !important` | `html[data-dr-square] body *, html[data-dr-square] body *::before, html` border-radius | c | deliberately square |
| styles.css:30 | `50% !important` | `html[data-dr-square] .dr-thumbstick-base, html[data-dr-square] .dr-thu` border-radius | c | a circle (dot / stick) |
| styles.css:31 | `var(--bg)` | `body, body.dr-body` background | a | --bg |
| styles.css:31 | `var(--hud, var(--sans))` | `body, body.dr-body` font-family | a | --hud, --sans |
| styles.css:31 | `"cv11", "ss01"` | `body, body.dr-body` font-feature-settings | b | --font-features |
| styles.css:31 | `13px` | `body, body.dr-body` font-size | c | type scale |
| styles.css:33,39,40 | `12px` | `.dr-input, .dr-select; .empty, .hint; .problem` font-size | c | type scale |
| styles.css:39,41 | `var(--muted-fg)` | `.empty, .hint; .dim` color | a | --muted-fg |
| styles.css:40 | `var(--danger)` | `.problem` color | a | --danger |

### styles.css 51–: Bar chips and battery (ui/BarChips.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:52 | `500 12px var(--sans)` | `.bar-chip` font | a | --sans |
| styles.css:53 | `var(--fg)` | `.bar-chip` color | a | --fg |
| styles.css:53 | `1px solid var(--border)` | `.bar-chip` border | a | --border |
| styles.css:53 | `var(--radius-pill)` | `.bar-chip` border-radius | a | --radius-pill |
| styles.css:53 | `color-mix(in srgb, var(--surface) 70%, transparent)` (color-mix, NO plain fallback) | `.bar-chip` background | a | --surface |
| styles.css:54 | `500 12px var(--mono)` | `.bar-value` font | a | --mono |
| styles.css:55 | `50%` | `.bar-dot` border-radius | c | a circle (dot / stick) |
| styles.css:55 | `var(--muted-fg)` | `.bar-dot` background | a | --muted-fg |
| styles.css:56 | `var(--ok)` | `.bar-chip.tone-ok .bar-dot` background | a | --ok |
| styles.css:56 | `0 0 6px var(--ok-line)` | `.bar-chip.tone-ok .bar-dot` box-shadow | a | --ok-line |
| styles.css:57 | `var(--ok)` | `.bar-chip.tone-ok svg` color | a | --ok |
| styles.css:58,65 | `var(--warn-line)` | `.bar-chip.tone-warn; .bar-battery.battery-warn` border-color | a | --warn-line |
| styles.css:59 | `var(--warn)` | `.bar-chip.tone-warn .bar-dot` background | a | --warn |
| styles.css:60 | `var(--warn)` | `.bar-chip.tone-warn svg` color | a | --warn |
| styles.css:61,66 | `var(--lv-stop)` | `.bar-chip.tone-bad; .bar-battery.battery-bad` border-color | a | --lv-stop → --close-red (else --danger) |
| styles.css:61,66 | `var(--lv-stop)` | `.bar-chip.tone-bad; .bar-battery.battery-bad` color | a | --lv-stop → --close-red (else --danger) |
| styles.css:61 | `color-mix(in srgb, var(--lv-stop) 14%, var(--card))` (color-mix, NO plain fallback) | `.bar-chip.tone-bad` background | a | --lv-stop → --close-red (else --danger), --card |
| styles.css:62 | `var(--lv-stop)` | `.bar-chip.tone-bad .bar-dot` background | a | --lv-stop → --close-red (else --danger) |
| styles.css:64 | `var(--ok)` | `.bar-battery` --battery | a | --ok |
| styles.css:65 | `var(--warn)` | `.bar-battery.battery-warn` --battery | a | --warn |
| styles.css:66 | `var(--lv-stop)` | `.bar-battery.battery-bad` --battery | a | --lv-stop → --close-red (else --danger) |
| styles.css:67 | `var(--muted-fg)` | `.bar-battery.battery-stale` --battery | a | --muted-fg |
| styles.css:67 | `var(--muted-fg)` | `.bar-battery.battery-stale` color | a | --muted-fg |
| styles.css:68 | `var(--battery)` | `.bar-battery .battery-icon` color | a | --battery → --ok / --warn / --muted-fg by state |
| styles.css:69 | `var(--battery)` | `.bar-battery .battery-fill` fill | a | --battery → --ok / --warn / --muted-fg by state |
| styles.css:70 | `var(--fg)` | `.bar-battery .battery-bolt` fill | a | --fg |
| styles.css:70 | `var(--card)` | `.bar-battery .battery-bolt` stroke | a | --card |
| styles.css:73 | `var(--hover)` | `.bar-button:hover` background | a | --hover |
| styles.css:75 | `10.5px var(--mono)` | `.lv-kbd` font | a | --mono |

### styles.css 78–: Record control (ui/RecordControl.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:81 | `var(--close-red, #ef5350)` | `.main-bar .record-control, .phone-corners .record-control` --record | a | --close-red; fallback #ef5350 |
| styles.css:83 | `50%` | `.record-dot` border-radius | c | a circle (dot / stick) |
| styles.css:84 | `var(--record)` | `.record-toggle.recording .record-dot` background | a | --record → --close-red |
| styles.css:84 | `2px` | `.record-toggle.recording .record-dot` border-radius | b | --radius-sm |
| styles.css:86,108 | `11.5px` | `.record-clock, .record-extra; .record-folder .dr-input` font-size | c | type scale |
| styles.css:89 | `1px solid var(--record)` | `.record-split` border | a | --record → --close-red |
| styles.css:89,102,121 | `var(--radius)` | `.record-split; .record-now; .record-topics` border-radius | a | --radius |
| styles.css:90 | `0` | `.record-control .record-split > .dr-btn` border-radius | c | deliberately square |
| styles.css:91,92 | `var(--record)` | `.record-control .record-split > .record-toggle; .record-control .record-split > .record-more` color | a | --record → --close-red |
| styles.css:91 | `600` | `.record-control .record-split > .record-toggle` font-weight | c | type scale |
| styles.css:92 | `1px solid var(--record)` | `.record-control .record-split > .record-more` border-left | a | --record → --close-red |
| styles.css:93 | `color-mix(in srgb, var(--record) 14%, transparent)` (color-mix, NO plain fallback) | `.record-control .record-split > .dr-btn:hover:not(:disabled), .record-` background | a | --record → --close-red |
| styles.css:94 | `inset 0 0 0 2px var(--record)` | `.record-control .record-split > .dr-btn:focus-visible` box-shadow | a | --record → --close-red |
| styles.css:98 | `0 0 0 3px color-mix(in srgb, var(--record) 22%, transparent)` (color-mix, NO plain fallback) | `@keyframes record-pulse 50%` box-shadow | a | --record → --close-red |
| styles.css:102 | `1px solid var(--danger)` | `.record-now` border | a | --danger |
| styles.css:103 | `color-mix(in srgb, var(--danger) 10%, transparent)` (color-mix, NO plain fallback) | `.record-now` background | a | --danger |
| styles.css:103 | `12px` | `.record-now` font-size | c | type scale |
| styles.css:106 | `10.5px var(--mono)` | `.record-path` font | a | --mono |
| styles.css:109 | `var(--warn)` | `.warn-text` color | a | --warn |
| styles.css:113,126 | `11px` | `.stream-rate; .record-topic .max-rate` font-size | c | type scale |
| styles.css:113,115,123,124,125 | `var(--muted-fg)` | `.stream-rate; .advanced-toggle; .record-topic.legend; +2 more` color | a | --muted-fg |
| styles.css:115 | `600 12px var(--sans)` | `.advanced-toggle` font | a | --sans |
| styles.css:118 | `var(--fg)` | `.advanced-toggle:hover` color | a | --fg |
| styles.css:119 | `1px solid var(--border)` | `.record-advanced` border-top | a | --border |
| styles.css:121 | `1px solid var(--border)` | `.record-topics` border | a | --border |
| styles.css:123 | `10px` | `.record-topic.legend` font-size | c | type scale |
| styles.css:123 | `1px solid var(--border)` | `.record-topic.legend` border-bottom | a | --border |
| styles.css:125 | `10px var(--sans)` | `.record-topic .topic-type` font | a | --sans |
| styles.css:129 | `var(--shadow-lg)` | `.record-options` box-shadow | a | --shadow-lg |

### styles.css 136–: Workspace and panel chrome (headers, rails, floating panels) (ui/Workspace.tsx, ui/Panel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:139,163,173,212 | `var(--fg)` | `.lv-panel; .panel-title; .panel-action.dr-btn--icon.icon-button:hover:not(:disabled), .panel-co; +1 more` color | a | --fg |
| styles.css:140 | `var(--card)` | `.lv-panel` background | a | --card |
| styles.css:140 | `0 solid var(--border)` | `.lv-panel` border | a | --border |
| styles.css:140 | `0` | `.lv-panel` border-radius | c | deliberately square |
| styles.css:141 | `var(--scene-bg, var(--bg))` | `.lv-panel.zone-stage` background | a | --scene-bg, --bg |
| styles.css:145 | `var(--border-strong)` | `.lv-panel.zone-float` border-color | a | --border-strong |
| styles.css:145,207,211 | `var(--radius-lg)` | `.lv-panel.zone-float; .ws-drop-preview; .ws-stage-target` border-radius | a | --radius-lg |
| styles.css:145,148 | `var(--shadow-lg)` | `.lv-panel.zone-float; .lv-panel.dragging` box-shadow | a | --shadow-lg |
| styles.css:148 | `var(--primary)` | `.lv-panel.dragging` border-color | a | --primary |
| styles.css:152 | `linear-gradient(color-mix(in srgb, var(--fg) 13%, transparent), color-mix(in srgb, var(--fg) 13%, transpare...` (color-mix, NO plain fallback) | `.panel-head` background | a | --fg, --backdrop, --card |
| styles.css:153 | `1px solid var(--border-strong)` | `.panel-head` border-bottom | a | --border-strong |
| styles.css:156 | `inset -1px 0 0 var(--border-strong)` | `.panel-head` box-shadow | a | --border-strong |
| styles.css:159 | `color-mix(in srgb, var(--primary) 70%, transparent)` (color-mix, NO plain fallback) | `.panel-head::before` background | a | --primary |
| styles.css:159 | `0 min(var(--radius-lg, 0px), 2px) min(var(--radius-lg, 0px), 2px) 0` | `.panel-head::before` border-radius | a | --radius-lg |
| styles.css:161 | `inset -1px 0 0 var(--border-strong), inset 0 1px 0 var(--border-strong)` | `.lv-panel.zone-left > .panel-head, .lv-panel.zone-right > .panel-head` box-shadow | a | --border-strong |
| styles.css:163 | `600 12px var(--sans)` | `.panel-title` font | b | --title-font / --title-size / --title-weight; panel title: family is --sans, size/weight fixed |
| styles.css:164,166,172,211,216 | `var(--muted-fg)` | `.panel-title svg; .panel-info; .panel-action.dr-btn--icon.icon-button, .panel-cog.dr-btn--icon.icon-b; +2 more` color | a | --muted-fg |
| styles.css:165 | `var(--primary)` | `.zone-stage > .panel-head .panel-title svg` color | a | --primary |
| styles.css:166 | `10.5px var(--mono)` | `.panel-info` font | a | --mono |
| styles.css:173 | `var(--hover)` | `.panel-action.dr-btn--icon.icon-button:hover:not(:disabled), .panel-co` background | a | --hover |
| styles.css:173 | `var(--border)` | `.panel-action.dr-btn--icon.icon-button:hover:not(:disabled), .panel-co` border-color | a | --border |
| styles.css:174 | `var(--warn)` | `.has-issues > .panel-head .panel-info` color | a | --warn |
| styles.css:177 | `color-mix(in srgb, var(--card) 80%, transparent)` (color-mix, NO plain fallback) | `.panel-tools` background | a | --card |
| styles.css:177 | `1px solid var(--hair)` | `.panel-tools` border-bottom | a | --hair |
| styles.css:179 | `11px` | `.panel-tools .dr-select` font-size | c | type scale |
| styles.css:194 | `2px solid var(--lv-over-video)` | `.panel-resize.se::before, .panel-resize.sw::before` border-bottom | a | --lv-over-video → --fg (55% mix) |
| styles.css:195 | `2px solid var(--lv-over-video)` | `.panel-resize.se::before` border-right | a | --lv-over-video → --fg (55% mix) |
| styles.css:196 | `2px solid var(--lv-over-video)` | `.panel-resize.sw::before` border-left | a | --lv-over-video → --fg (55% mix) |
| styles.css:197 | `var(--fg)` | `.panel-resize:hover::before` border-color | a | --fg |
| styles.css:202,214 | `var(--primary)` | `.ws-splitter::after, .ws-rail-edge::after; .ws-edge-hint.on` background | a | --primary |
| styles.css:207,212 | `2px solid var(--primary)` | `.ws-drop-preview; .ws-stage-target.on` border | a | --primary |
| styles.css:208 | `color-mix(in srgb, var(--primary) 12%, transparent)` (color-mix, NO plain fallback) | `.ws-drop-preview` background | a | --primary |
| styles.css:209 | `color-mix(in srgb, var(--primary) 6%, transparent)` (color-mix, NO plain fallback) | `.ws-drop-preview.zone-float` background | a | --primary |
| styles.css:210 | `1px dashed var(--border-strong)` | `.ws-stage-target` border | a | --border-strong |
| styles.css:211 | `color-mix(in srgb, var(--bg) 40%, transparent)` (color-mix, NO plain fallback) | `.ws-stage-target` background | a | --bg |
| styles.css:211 | `600 12px var(--sans)` | `.ws-stage-target` font | a | --sans |
| styles.css:212 | `color-mix(in srgb, var(--primary) 18%, transparent)` (color-mix, NO plain fallback) | `.ws-stage-target.on` background | a | --primary |
| styles.css:213 | `color-mix(in srgb, var(--primary) 25%, transparent)` (color-mix, NO plain fallback) | `.ws-edge-hint` background | a | --primary |
| styles.css:215 | `1px dashed var(--border)` | `.ws-empty-stage` border | a | --border |

### styles.css 226–: Action dock, drive keys, joint HUD (ui/ActionDock.tsx, ui/ArmHud.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:228 | `var(--lv-bar)` | `.action-dock` background | a | --lv-bar → --card (92% mix) |
| styles.css:228 | `var(--blur)` | `.action-dock` backdrop-filter | a | --blur |
| styles.css:228,270,294 | `1px solid var(--border)` | `.action-dock; .drive-topic-custom; .joint-section` border-top | a | --border |
| styles.css:236 | `var(--shadow-md)` | `.dock-more-menu` box-shadow | a | --shadow-md |
| styles.css:242,288 | `var(--radius)` | `.dock-drive; .dock-joint` border-radius | a | --radius |
| styles.css:243,250,262,289 | `var(--primary)` | `.dock-drive.moving; .dock-action[aria-pressed="true"]; .key.down; +1 more` border-color | a | --primary |
| styles.css:243,289 | `var(--glow-accent)` | `.dock-drive.moving; .dock-joint.moving` box-shadow | a | --glow-accent |
| styles.css:244,273 | `var(--lv-stop)` | `.dock-drive.halted; .drive-halt .reconnect-button` border-color | a | --lv-stop → --close-red (else --danger) |
| styles.css:250 | `var(--primary)` | `.dock-action[aria-pressed="true"]` color | a | --primary |
| styles.css:252 | `800 16px var(--sans)` | `.app .action-dock .dr-btn.dock-stop` font | a | --sans |
| styles.css:253,255,262,277,299 | `var(--primary-fg)` | `.app .action-dock .dr-btn.dock-stop; .dock-stop .lv-kbd; .key.down; +2 more` color | a | --primary-fg |
| styles.css:253,273,277 | `var(--lv-stop)` | `.app .action-dock .dr-btn.dock-stop; .drive-halt .reconnect-button; .drive-halt-pill` background | a | --lv-stop → --close-red (else --danger) |
| styles.css:253,276 | `1px solid var(--lv-stop)` | `.app .action-dock .dr-btn.dock-stop; .drive-halt-pill` border | a | --lv-stop → --close-red (else --danger) |
| styles.css:253 | `0 0 12px color-mix(in srgb, var(--lv-stop) 40%, transparent)` (color-mix, NO plain fallback) | `.app .action-dock .dr-btn.dock-stop` box-shadow | a | --lv-stop → --close-red (else --danger) |
| styles.css:254 | `var(--lv-stop-hover)` | `.app .action-dock .dr-btn.dock-stop:hover` background | a | --lv-stop-hover → --close-red-hover |
| styles.css:255 | `color-mix(in srgb, var(--bg) 25%, transparent)` (color-mix, NO plain fallback) | `.dock-stop .lv-kbd` background | a | --bg |
| styles.css:255 | `color-mix(in srgb, var(--primary-fg) 40%, transparent)` (color-mix, NO plain fallback) | `.dock-stop .lv-kbd` border-color | a | --primary-fg |
| styles.css:259 | `0` | `.key` border-radius | c | deliberately square |
| styles.css:259 | `700 11px var(--mono)` | `.key` font | a | --mono |
| styles.css:260,283 | `1px solid var(--border)` | `.key; .joint-chip` border | a | --border |
| styles.css:260,283 | `var(--card)` | `.key; .joint-chip` background | a | --card |
| styles.css:260,266,285 | `var(--muted-fg)` | `.key; .drive-topic-chip; .joint-chip.empty` color | a | --muted-fg |
| styles.css:262,299 | `var(--primary)` | `.key.down; .joint-hud .joint-jog-button[aria-pressed="true"]` background | a | --primary |
| styles.css:264,283 | `11px var(--mono)` | `.hud-readout; .joint-chip` font | a | --mono |
| styles.css:268,273,283 | `var(--fg)` | `.drive-topic-chip:hover, .drive-topic-chip:focus-visible, .drive-topic; .drive-halt .reconnect-button; .joint-chip` color | a | --fg |
| styles.css:268,284 | `var(--border-strong)` | `.drive-topic-chip:hover, .drive-topic-chip:focus-visible, .drive-topic; .joint-chip:focus-within, .joint-chip:hover` border-color | a | --border-strong |
| styles.css:268,284 | `var(--accent)` | `.drive-topic-chip:hover, .drive-topic-chip:focus-visible, .drive-topic; .joint-chip:focus-within, .joint-chip:hover` background | a | --accent |
| styles.css:269 | `var(--mono)` | `.drive-topic-menu .quality-name` font-family | a | --mono |
| styles.css:271 | `12px var(--mono)` | `.drive-topic-custom .dr-input` font | a | --mono |
| styles.css:272 | `600 11px var(--sans)` | `.drive-halt` font | a | --sans |
| styles.css:272 | `var(--lv-stop)` | `.drive-halt` color | a | --lv-stop → --close-red (else --danger) |
| styles.css:273 | `700` | `.drive-halt .reconnect-button` font-weight | c | type scale |
| styles.css:276 | `999px` | `.drive-halt-pill` border-radius | b | --radius-pill |
| styles.css:277 | `700 12px var(--sans)` | `.drive-halt-pill` font | a | --sans |
| styles.css:277 | `0 0 12px color-mix(in srgb, var(--lv-stop) 45%, transparent)` (color-mix, NO plain fallback) | `.drive-halt-pill` box-shadow | a | --lv-stop → --close-red (else --danger) |
| styles.css:294 | `1px solid var(--border)` | `.joint-section` border-bottom | a | --border |
| styles.css:297,298 | `color-mix(in srgb, var(--card) 80%, transparent)` (color-mix, NO plain fallback) | `.joint-hud .joint-chip; .app .joint-hud .joint-jog-button` background | a | --card |
| styles.css:298 | `18px` | `.app .joint-hud .joint-jog-button` font-size | c | type scale |
| styles.css:299 | `var(--fg)` | `.joint-hud .joint-jog-button[aria-pressed="true"]` border-color | a | --fg |
| styles.css:299 | `0 0 10px var(--lv-over-video)` | `.joint-hud .joint-jog-button[aria-pressed="true"]` box-shadow | a | --lv-over-video → --fg (55% mix) |

### styles.css 301–: Overlays: command palette and shortcut list (ui/Overlays.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:303 | `color-mix(in srgb, var(--bg) 45%, transparent)` (color-mix, NO plain fallback) | `.lv-overlay` background | a | --bg |
| styles.css:305 | `var(--shadow-lg)` | `.palette, .shortcut-help` box-shadow | a | --shadow-lg |
| styles.css:305 | `var(--border-strong)` | `.palette, .shortcut-help` border-color | a | --border-strong |
| styles.css:306,319 | `1px solid var(--border)` | `.palette-search; .help-head` border-bottom | a | --border |
| styles.css:306,309,314,316,317 | `var(--muted-fg)` | `.palette-search; .palette-empty; .palette-group; +2 more` color | a | --muted-fg |
| styles.css:307,310 | `var(--fg)` | `.palette-input; .palette-item` color | a | --fg |
| styles.css:307 | `15px var(--sans)` | `.palette-input` font | a | --sans |
| styles.css:310 | `var(--radius-sm)` | `.palette-item` border-radius | a | --radius-sm |
| styles.css:310 | `13px var(--sans)` | `.palette-item` font | a | --sans |
| styles.css:311 | `var(--sel)` | `.palette-item.on` background | a | --sel |
| styles.css:311 | `inset 2px 0 0 var(--primary)` | `.palette-item.on` box-shadow | a | --primary |
| styles.css:312 | `var(--lv-stop)` | `.palette-item.danger .palette-label` color | a | --lv-stop → --close-red (else --danger) |
| styles.css:312 | `650` | `.palette-item.danger .palette-label` font-weight | c | type scale |
| styles.css:314 | `10px var(--mono)` | `.palette-group` font | a | --mono |
| styles.css:316 | `11px var(--mono)` | `.palette-hint` font | a | --mono |
| styles.css:317 | `1px solid var(--border)` | `.palette-foot` border-top | a | --border |
| styles.css:317 | `11px` | `.palette-foot` font-size | c | type scale |
| styles.css:324 | `1px solid var(--hair)` | `.help-row` border-bottom | a | --hair |
| styles.css:326 | `12px` | `.help-row dd` font-size | c | type scale |

### styles.css 328–: 3D view and scene labels (ui/ScenePanel.tsx, ui/ViewControls.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:329 | `radial-gradient(120% 90% at 50% 0%, var(--card), var(--scene-bg, var(--bg)) 70%)` | `.scene-slot > .panel-content` background | a | --card, --scene-bg, --bg |
| styles.css:330 | `radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--card) 70%, var(--scene-bg, var(--bg))), var(--...` (color-mix, NO plain fallback) | `:root[data-dr-dark] .scene-slot > .panel-content` background | a | --card, --scene-bg, --bg |
| styles.css:337 | `12px var(--sans)` | `.view-unavailable` font | a | --sans |
| styles.css:337,352,357,361,364,371 | `var(--muted-fg)` | `.view-unavailable; .snapshot-caption; .cloud-empty; +3 more` color | a | --muted-fg |
| styles.css:337,356,379 | `var(--shadow-md)` | `.view-unavailable; .cloud-menu; .view-control` box-shadow | a | --shadow-md |
| styles.css:340 | `10.5px var(--mono)` | `.scene-rate` font | a | --mono |
| styles.css:343,361,371 | `10px var(--mono)` | `.scene-count; .cloud-rate; .cloud-size` font | a | --mono |
| styles.css:348,363,370 | `1px solid var(--border)` | `.snapshot-thumb; .cloud-presets; .cloud-solid` border | a | --border |
| styles.css:348,381 | `var(--radius-sm)` | `.snapshot-thumb; .tf-footnote` border-radius | a | --radius-sm |
| styles.css:348 | `var(--card)` | `.snapshot-thumb` background | a | --card |
| styles.css:350 | `var(--accent)` | `.snapshot-thumb:hover` border-color | a | --accent |
| styles.css:352,364,368 | `11px` | `.snapshot-caption; .cloud-preset; .cloud-field .dr-select.cloud-color` font-size | c | type scale |
| styles.css:357 | `12px` | `.cloud-empty` font-size | c | type scale |
| styles.css:360 | `600 12px var(--sans)` | `.cloud-name` font | a | --sans |
| styles.css:360,366,367,391 | `var(--fg)` | `.cloud-name; .cloud-preset:hover, .cloud-preset:focus-visible; .cloud-preset.on; +1 more` color | a | --fg |
| styles.css:365 | `1px solid var(--border)` | `.cloud-preset + .cloud-preset` border-left | a | --border |
| styles.css:366,367 | `var(--accent)` | `.cloud-preset:hover, .cloud-preset:focus-visible; .cloud-preset.on` background | a | --accent |
| styles.css:367 | `inset 0 -2px 0 var(--primary)` | `.cloud-preset.on` box-shadow | a | --primary |
| styles.css:379 | `color-mix(in srgb, var(--card) 88%, transparent)` (color-mix, NO plain fallback) | `.view-control` background | a | --card |
| styles.css:381 | `500 11px/1.4 var(--sans)` | `.tf-footnote` font | a | --sans |
| styles.css:381,394 | `var(--warn)` | `.tf-footnote; .dr-scene-label.tf-flagged` color | a | --warn |
| styles.css:382 | `color-mix(in srgb, var(--card) 72%, transparent)` (color-mix, NO plain fallback) | `.tf-footnote` background | a | --card |
| styles.css:389 | `12.5px` | `.scene-label.frame-highlight` font-size | c | type scale |
| styles.css:389,394 | `700` | `.scene-label.frame-highlight; .dr-scene-label.tf-flagged` font-weight | c | type scale |
| styles.css:389 | `var(--primary-fg)` | `.scene-label.frame-highlight` color | a | --primary-fg |
| styles.css:389 | `var(--primary)` | `.scene-label.frame-highlight` background | a | --primary |
| styles.css:389 | `var(--fg)` | `.scene-label.frame-highlight` border-left-color | a | --fg |
| styles.css:391 | `600 11px/1.2 var(--sans)` | `.scene-label` font | a | --sans |
| styles.css:391 | `4px` | `.scene-label` border-radius | b | --radius-sm |
| styles.css:392 | `color-mix(in srgb, var(--card) 80%, transparent)` (color-mix, NO plain fallback) | `.scene-label` background | a | --card |
| styles.css:392 | `3px solid var(--label-color, var(--primary))` | `.scene-label` border-left | a | --label-color → per-label color (LabelPool), else fallback token, --primary |
| styles.css:395 | `500` | `.frame-label` font-weight | c | type scale |
| styles.css:395 | `10px` | `.frame-label` font-size | c | type scale |
| styles.css:395 | `var(--muted-fg)` | `.frame-label` border-left-color | a | --muted-fg |

### styles.css 399–: Fields and lists: settings, layers, TF, drive (ui/LayersPanel.tsx, ui/TfPanel.tsx, ui/DrivePanel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:401,406,441,451,463,464,466,469,482,494 | `var(--muted-fg)` | `.field-label, .dr-field--inline > .dr-field-label; .dr-slider-value; .help-dot; +7 more` color | a | --muted-fg |
| styles.css:401,417,455,456,469 | `11px` | `.field-label, .dr-field--inline > .dr-field-label; .link; .layer-row-controls; +2 more` font-size | c | type scale |
| styles.css:406,470,482 | `11px var(--mono)` | `.dr-slider-value; .other-topic; .twist-readout` font | a | --mono |
| styles.css:409,440 | `12px` | `.dr-toggle .dr-check-label; .help-tip` font-size | c | type scale |
| styles.css:412,489 | `4px` | `.gradient-swatch; .tf-frame` border-radius | b | --radius-sm |
| styles.css:413 | `var(--fg)` | `.gradient-swatch.on` border-color | a | --fg |
| styles.css:417 | `var(--primary)` | `.link` color | a | --primary |
| styles.css:422,427,440,442 | `var(--fg)` | `.layer-group-title:hover; .layer-group-title; .help-tip; +1 more` color | a | --fg |
| styles.css:427 | `5px` | `.layer-group-title` border-radius | b | --radius-sm |
| styles.css:427 | `color-mix(in srgb, var(--fg) 7%, transparent)` (color-mix; plain fallback before it) | `.layer-group-title` background | a | --fg |
| styles.css:428 | `color-mix(in srgb, var(--fg) 11%, transparent)` (color-mix, NO plain fallback) | `.layer-group-title:hover` background | a | --fg |
| styles.css:431 | `var(--radius)` | `.layer-row` border-radius | a | --radius |
| styles.css:433 | `var(--border)` | `.layer-row.open` border-color | a | --border |
| styles.css:433 | `var(--card)` | `.layer-row.open` background | a | --card |
| styles.css:433 | `var(--shadow-sm, none)` | `.layer-row.open` box-shadow | a | --shadow-sm |
| styles.css:434,485 | `1px solid var(--border)` | `.layer-row.open > .layer-line; .settings-section` border-bottom | a | --border |
| styles.css:440,441 | `1px solid var(--border)` | `.help-tip; .help-dot` border | a | --border |
| styles.css:440 | `6px` | `.help-tip` border-radius | b | --radius-sm |
| styles.css:440 | `var(--popover, var(--card))` | `.help-tip` background | b | --popover → dead var: use --card, --card |
| styles.css:440 | `0 6px 20px rgb(0 0 0 / 0.35)` | `.help-tip` box-shadow | b | --shadow-md |
| styles.css:441 | `50%` | `.help-dot` border-radius | c | a circle (dot / stick) |
| styles.css:441,463 | `10px` | `.help-dot; .topic-type` font-size | c | type scale |
| styles.css:442 | `var(--muted-fg)` | `.help-dot:hover, .help-dot[aria-expanded="true"]` border-color | a | --muted-fg |
| styles.css:445 | `hsl(var(--kind-hue) 55% 50% / 0.7)` | `.layer-row.kinded .dr-toggle-track` border-color | c | hashHue of the message type |
| styles.css:447 | `hsl(var(--kind-hue) 60% 45%)` | `.layer-row.kinded .dr-toggle input:checked + .dr-toggle-track, :root[d` background | c | hashHue of the message type |
| styles.css:447 | `hsl(var(--kind-hue) 60% 45%)` | `.layer-row.kinded .dr-toggle input:checked + .dr-toggle-track, :root[d` border-color | c | hashHue of the message type |
| styles.css:448 | `#fff` | `:root[data-dr-dark] .layer-row.kinded .dr-toggle input:checked + .dr-t` background | c | white knob on a hash-hue track |
| styles.css:450 | `1px solid var(--border)` | `.layer-subrows` border-left | a | --border |
| styles.css:451 | `10px var(--mono)` | `.layer-subrows-label` font | a | --mono |
| styles.css:452 | `color-mix(in srgb, var(--accent) 60%, transparent)` (color-mix, NO plain fallback) | `.layer-row:hover` background | a | --accent |
| styles.css:459,462 | `12px var(--mono)` | `.speed-stepper .speed-value; .topic-name` font | a | --mono |
| styles.css:466 | `10.5px var(--mono)` | `.layer-status` font | a | --mono |
| styles.css:467,491,492 | `var(--warn)` | `.layer-status.problem; .tf-frame.stale; .tf-frame.flagged` color | a | --warn |
| styles.css:468 | `2px solid var(--border)` | `.layer-settings` border-left | a | --border |
| styles.css:481 | `var(--mono)` | `.drive-topics-field.editing .drive-topics` font-family | a | --mono |
| styles.css:488 | `11.5px var(--mono)` | `.tf-tree` font | a | --mono |
| styles.css:490 | `color-mix(in srgb, var(--primary) 16%, transparent)` (color-mix, NO plain fallback) | `.tf-frame:hover, .tf-frame.highlighted` background | a | --primary |
| styles.css:492 | `color-mix(in srgb, var(--warn) 12%, transparent)` (color-mix, NO plain fallback) | `.tf-frame.flagged` background | a | --warn |

### styles.css 496–: Cameras (ui/CameraPanels.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:502 | `11px var(--mono)` | `.camera-tab` font | a | --mono |
| styles.css:502,536,542,547 | `var(--muted-fg)` | `.camera-tab; .camera-placeholder; .quality-title; +1 more` color | a | --muted-fg |
| styles.css:504,505,538,546 | `var(--fg)` | `.camera-tab:hover, .camera-tab:focus-visible; .camera-tab.on; .quality-gear.dr-btn--icon; +1 more` color | a | --fg |
| styles.css:504,505,544 | `var(--accent)` | `.camera-tab:hover, .camera-tab:focus-visible; .camera-tab.on; .quality-option:hover, .quality-option:focus-visible` background | a | --accent |
| styles.css:505 | `var(--border)` | `.camera-tab.on` border-color | a | --border |
| styles.css:505 | `inset 0 -2px 0 var(--primary)` | `.camera-tab.on` box-shadow | a | --primary |
| styles.css:511 | `var(--scene-bg, var(--bg))` | `.camera-body` background | a | --scene-bg, --bg |
| styles.css:513 | `8px` | `.camera-takeover` border-radius | b | --radius-lg |
| styles.css:513 | `rgba(0, 0, 0, 0.72)` | `.camera-takeover` background | b | --scrim; over video |
| styles.css:513,514 | `#fff` | `.camera-takeover; .camera-stalled` color | b | --fg (paired with --scrim); over video |
| styles.css:513,514,546 | `600` | `.camera-takeover; .camera-stalled; .quality-name` font-weight | c | type scale |
| styles.css:514 | `6px` | `.camera-stalled` border-radius | b | --radius-sm |
| styles.css:514 | `rgba(0, 0, 0, 0.65)` | `.camera-stalled` background | b | --scrim; over video |
| styles.css:522 | `4px` | `.zoom-debug` border-radius | b | --radius-sm |
| styles.css:523 | `rgba(0, 0, 0, 0.8)` | `.zoom-debug` background | c | debug-only readout |
| styles.css:523 | `#9f9` | `.zoom-debug` color | c | debug-only readout |
| styles.css:523 | `10px/1.3 ui-monospace, Menlo, monospace` | `.zoom-debug` font | c | debug-only readout |
| styles.css:524 | `#ff9` | `.zoom-debug-head` color | c | debug-only readout |
| styles.css:535 | `var(--primary)` | `.camera-fit[aria-pressed="true"]` color | a | --primary |
| styles.css:535,545 | `var(--primary)` | `.camera-fit[aria-pressed="true"]; .quality-option.on` border-color | a | --primary |
| styles.css:536,546 | `12px` | `.camera-placeholder; .quality-name` font-size | c | type scale |
| styles.css:538 | `color-mix(in srgb, var(--bg) 55%, transparent)` (color-mix, NO plain fallback) | `.quality-gear.dr-btn--icon` background | a | --bg |
| styles.css:538,544 | `var(--border-strong)` | `.quality-gear.dr-btn--icon; .quality-option:hover, .quality-option:focus-visible` border-color | a | --border-strong |
| styles.css:540 | `var(--fg)` | `.quality-gear.dr-btn--icon:hover, .camera-quality.open .quality-gear` border-color | a | --fg |
| styles.css:540 | `0 0 8px var(--lv-over-video)` | `.quality-gear.dr-btn--icon:hover, .camera-quality.open .quality-gear` box-shadow | a | --lv-over-video → --fg (55% mix) |
| styles.css:540 | `color-mix(in srgb, var(--bg) 75%, transparent)` (color-mix, NO plain fallback) | `.quality-gear.dr-btn--icon:hover, .camera-quality.open .quality-gear` background | a | --bg |
| styles.css:541 | `var(--shadow-md)` | `.quality-menu` box-shadow | a | --shadow-md |
| styles.css:542 | `10px` | `.quality-title` font-size | c | type scale |
| styles.css:545 | `inset 3px 0 0 var(--primary)` | `.quality-option.on` box-shadow | a | --primary |
| styles.css:547 | `10.5px` | `.quality-about` font-size | c | type scale |
| styles.css:549,550 | `11px` | `.camera-head .depth-range; .panel-tools .depth-range` font-size | c | type scale |

### styles.css 552–: 2D map panel chrome (ui/MapPanel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:555,558 | `var(--shadow-md)` | `.map-control.dr-btn--icon; .map-settings-menu` box-shadow | a | --shadow-md |
| styles.css:555,571 | `color-mix(in srgb, var(--card) 88%, transparent)` (color-mix, NO plain fallback) | `.map-control.dr-btn--icon; .map-recenter.dr-btn` background | a | --card |
| styles.css:556,569 | `var(--primary)` | `.map-settings[aria-pressed="true"]; .map-follow[aria-pressed="true"], .view-follow[aria-pressed="true"]` color | a | --primary |
| styles.css:556,569,571 | `var(--primary)` | `.map-settings[aria-pressed="true"]; .map-follow[aria-pressed="true"], .view-follow[aria-pressed="true"]; .map-recenter.dr-btn` border-color | a | --primary |
| styles.css:558 | `var(--card)` | `.map-settings-menu` background | a | --card |
| styles.css:559,578 | `12px var(--sans)` | `.map-setting; .map-empty` font | a | --sans |
| styles.css:559,562,565,578 | `var(--muted-fg)` | `.map-setting; .map-slice-bound; .map-slice-frame; +1 more` color | a | --muted-fg |
| styles.css:565 | `2px solid var(--primary)` | `.map-slice-frame` border-left | a | --primary |
| styles.css:565 | `11px var(--mono)` | `.map-slice-frame` font | a | --mono |
| styles.css:566 | `10.5px var(--mono)` | `.map-source` font | a | --mono |
| styles.css:566,571 | `var(--fg)` | `.map-source; .map-recenter.dr-btn` color | a | --fg |
| styles.css:568 | `var(--scene-bg, var(--bg))` | `.map-body` background | a | --scene-bg, --bg |
| styles.css:571,579 | `11px var(--sans)` | `.map-recenter.dr-btn; .map-problem` font | a | --sans |
| styles.css:579 | `var(--warn)` | `.map-problem` color | a | --warn |
| styles.css:580 | `color-mix(in srgb, var(--card) 80%, transparent)` (color-mix, NO plain fallback) | `.map-problem` background | a | --card |

### styles.css 582–: Phone drive HUD: thumb sticks, STOP, boost (ui/DriveHud.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:585 | `0` | `.drive-hud.mobile` border-radius | c | deliberately square |
| styles.css:588 | `color-mix(in srgb, var(--fg) 40%, transparent)` (color-mix, NO plain fallback) | `.drive-hud.mobile` --stick-white | a | --fg |
| styles.css:596,627 | `color-mix(in srgb, var(--card) 80%, transparent)` (color-mix, NO plain fallback) | `.drive-hud.mobile > .hud-speed > .speed-stepper; .app .drive-hud.mobile .boost-button` background | a | --card |
| styles.css:596,680 | `var(--radius, 8px)` | `.drive-hud.mobile > .hud-speed > .speed-stepper; .mobile .joint-side.open` border-radius | a | --radius |
| styles.css:602 | `10.5px` | `.drive-hud.mobile > .hud-speed .speed-value` font-size | c | type scale |
| styles.css:604,609 | `50%` | `.dr-thumbstick-base; .dr-thumbstick-knob` border-radius | c | a circle (dot / stick) |
| styles.css:605,680 | `1px solid var(--border-strong)` | `.dr-thumbstick-base; .mobile .joint-side.open` border | a | --border-strong |
| styles.css:605,676 | `var(--card)` | `.dr-thumbstick-base; .mobile .joint-sheet-tab` background | a | --card |
| styles.css:606 | `1px solid var(--stick-white)` | `.dr-thumbstick-base` border | a | --stick-white → --fg (40% mix) |
| styles.css:606 | `radial-gradient(circle, color-mix(in srgb, var(--card) 35%, transparent), color-mix(in srgb, var(--card) 70...` (color-mix; plain fallback before it) | `.dr-thumbstick-base` background | a | --card |
| styles.css:608,612,628 | `var(--fg)` | `.stick-zone.dr-thumbstick--active .dr-thumbstick-base; .stick-zone.dr-thumbstick--active .dr-thumbstick-knob; .drive-hud.mobile .boost-button[aria-pressed="true"]` border-color | a | --fg |
| styles.css:608 | `0 0 14px var(--lv-over-video), inset 0 0 10px color-mix(in srgb, var(--fg) 12%, transparent)` (color-mix, NO plain fallback) | `.stick-zone.dr-thumbstick--active .dr-thumbstick-base` box-shadow | a | --lv-over-video → --fg (55% mix), --fg |
| styles.css:610 | `1.5px solid var(--fg)` | `.dr-thumbstick-knob` border | a | --fg |
| styles.css:610 | `var(--muted-fg)` | `.dr-thumbstick-knob` background | a | --muted-fg |
| styles.css:611 | `1.5px solid color-mix(in srgb, var(--fg) 80%, transparent)` (color-mix; plain fallback before it) | `.dr-thumbstick-knob` border | a | --fg |
| styles.css:611 | `color-mix(in srgb, var(--primary) 55%, transparent)` (color-mix; plain fallback before it) | `.dr-thumbstick-knob` background | a | --primary |
| styles.css:612 | `var(--primary)` | `.stick-zone.dr-thumbstick--active .dr-thumbstick-knob` background | a | --primary |
| styles.css:612 | `0 0 12px var(--lv-over-video)` | `.stick-zone.dr-thumbstick--active .dr-thumbstick-knob` box-shadow | a | --lv-over-video → --fg (55% mix) |
| styles.css:615 | `var(--fg)` | `.dr-thumbstick-guide::before, .dr-thumbstick-guide::after` background | a | --fg |
| styles.css:618 | `600 10px var(--sans)` | `.dr-thumbstick-label` font | a | --sans |
| styles.css:618,643 | `var(--fg)` | `.dr-thumbstick-label; .drive-hud.mobile .hud-note` color | a | --fg |
| styles.css:619,643 | `0 1px 3px var(--bg)` | `.dr-thumbstick-label; .drive-hud.mobile .hud-note` text-shadow | a | --bg |
| styles.css:622 | `10px var(--mono)` | `.hud-note` font | a | --mono |
| styles.css:623,700 | `var(--muted-fg)` | `.drive-hud.mobile .hud-note; .net-render` color | a | --muted-fg |
| styles.css:624 | `800 17px var(--sans)` | `.app .drive-hud.mobile .stop-button` font | a | --sans |
| styles.css:625 | `var(--primary-fg)` | `.app .drive-hud.mobile .stop-button` color | a | --primary-fg |
| styles.css:625 | `var(--lv-stop)` | `.app .drive-hud.mobile .stop-button` background | a | --lv-stop → --close-red (else --danger) |
| styles.css:625 | `2px solid color-mix(in srgb, var(--fg) 85%, transparent)` (color-mix, NO plain fallback) | `.app .drive-hud.mobile .stop-button` border | a | --fg |
| styles.css:625 | `0 0 14px color-mix(in srgb, var(--lv-stop) 55%, transparent)` (color-mix, NO plain fallback) | `.app .drive-hud.mobile .stop-button` box-shadow | a | --lv-stop → --close-red (else --danger) |
| styles.css:626 | `var(--lv-stop-hover)` | `.app .drive-hud.mobile .stop-button:active, .app .drive-hud.mobile .st` background | a | --lv-stop-hover → --close-red-hover |
| styles.css:626 | `0 0 20px var(--lv-over-video)` | `.app .drive-hud.mobile .stop-button:active, .app .drive-hud.mobile .st` box-shadow | a | --lv-over-video → --fg (55% mix) |
| styles.css:627 | `700` | `.app .drive-hud.mobile .boost-button` font-weight | c | type scale |
| styles.css:628 | `0 0 10px var(--lv-over-video)` | `.drive-hud.mobile .boost-button[aria-pressed="true"]` box-shadow | a | --lv-over-video → --fg (55% mix) |
| styles.css:671,700 | `11px` | `.drive-hud.mobile > .drive-halt-pill; .net-render` font-size | c | type scale |
| styles.css:677 | `var(--primary)` | `.mobile .joint-sheet-tab[aria-pressed="true"]` color | a | --primary |
| styles.css:677 | `var(--primary)` | `.mobile .joint-sheet-tab[aria-pressed="true"]` border-color | a | --primary |
| styles.css:697,698 | `16px` | `.mobile .dr-select, .mobile .dr-input; .mobile .panel-tools .dr-select` font-size | c | type scale |

### styles.css 702–: Status panel (ui/InfoPanels.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:704 | `600 13px var(--sans)` | `.status-robot` font | a | --sans |
| styles.css:706 | `10px var(--mono)` | `.status-format-label` font | a | --mono |
| styles.css:706,709 | `var(--muted-fg)` | `.status-format-label; .status-row dt` color | a | --muted-fg |
| styles.css:706 | `400` | `.status-format-label` font-weight | c | type scale |
| styles.css:708 | `1px solid var(--hair, var(--border))` | `.status-row` border-bottom | a | --hair, --border |
| styles.css:709 | `11px` | `.status-row dt` font-size | c | type scale |
| styles.css:710 | `11px var(--mono)` | `.status-row dd` font | a | --mono |
| styles.css:711 | `var(--ok)` | `.status-row dd.tone-ok` color | a | --ok |
| styles.css:712 | `var(--warn)` | `.status-row dd.tone-warn` color | a | --warn |
| styles.css:713 | `var(--lv-stop)` | `.status-row dd.tone-bad` color | a | --lv-stop → --close-red (else --danger) |

### styles.css 715–: Network panel (ui/NetworkPanel.tsx, ui/Spread.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:717 | `#2a78d6` | `:root` --net-1 | b | --cat-1; light/default palette |
| styles.css:717 | `#eb6834` | `:root` --net-2 | b | --cat-2; light/default palette |
| styles.css:717 | `#1baf7a` | `:root` --net-3 | b | --cat-3; light/default palette |
| styles.css:717 | `#eda100` | `:root` --net-4 | b | --cat-4; light/default palette |
| styles.css:717 | `#e87ba4` | `:root` --net-5 | b | --cat-5; light/default palette |
| styles.css:717 | `#008300` | `:root` --net-6 | b | --cat-6; light/default palette |
| styles.css:717 | `#4a3aa7` | `:root` --net-7 | b | --cat-7; light/default palette |
| styles.css:717 | `color-mix(in srgb, var(--muted-fg) 45%, transparent)` (color-mix, NO plain fallback) | `:root` --net-other | a | --muted-fg |
| styles.css:718 | `#3987e5` | `:root[data-dr-dark]` --net-1 | b | --cat-1; dark palette (:root[data-dr-dark]) |
| styles.css:718 | `#d95926` | `:root[data-dr-dark]` --net-2 | b | --cat-2; dark palette (:root[data-dr-dark]) |
| styles.css:718 | `#199e70` | `:root[data-dr-dark]` --net-3 | b | --cat-3; dark palette (:root[data-dr-dark]) |
| styles.css:718 | `#c98500` | `:root[data-dr-dark]` --net-4 | b | --cat-4; dark palette (:root[data-dr-dark]) |
| styles.css:718 | `#d55181` | `:root[data-dr-dark]` --net-5 | b | --cat-5; dark palette (:root[data-dr-dark]) |
| styles.css:718 | `#008300` | `:root[data-dr-dark]` --net-6 | b | --cat-6; dark palette (:root[data-dr-dark]) |
| styles.css:718 | `#9085e9` | `:root[data-dr-dark]` --net-7 | b | --cat-7; dark palette (:root[data-dr-dark]) |
| styles.css:720,727,729,730,749,754,756,765,776,777,781,783,786,788,794,802,837,838,839,843 | `var(--muted-fg)` | `.net-panel .dim; .net-tile-label; .net-tile-unit; +17 more` color | a | --muted-fg |
| styles.css:724 | `var(--border-strong)` | `.wifi-bars i` background | a | --border-strong |
| styles.css:725,732 | `var(--ok)` | `.wifi-bars i.on; .net-dot.tone-ok` background | a | --ok |
| styles.css:726 | `1px solid var(--hair, var(--border))` | `.net-tile` border | a | --hair, --border |
| styles.css:726,830 | `8px` | `.net-tile; .net-settings` border-radius | b | --radius-lg |
| styles.css:726 | `var(--card)` | `.net-tile` background | a | --card |
| styles.css:727,730,748,779,843 | `11px` | `.net-tile-label; .net-tile-detail; .net-readout; +2 more` font-size | c | type scale |
| styles.css:728 | `600 20px/1.25 var(--sans)` | `.net-tile-value` font | a | --sans |
| styles.css:728,803,806 | `var(--fg)` | `.net-tile-value; .net-priority.set .net-priority-value; .net-step, .net-icon-button` color | a | --fg |
| styles.css:729,738,757,759,791,835 | `12px` | `.net-tile-unit; .net-chart figcaption; .net-streams; +3 more` font-size | c | type scale |
| styles.css:729,739,760,765,837 | `400` | `.net-tile-unit; .net-chart figcaption .dim; .net-table h4 .dim; +2 more` font-weight | c | type scale |
| styles.css:731 | `50%` | `.net-dot` border-radius | c | a circle (dot / stick) |
| styles.css:731 | `var(--muted-fg)` | `.net-dot` background | a | --muted-fg |
| styles.css:733 | `var(--warn)` | `.net-dot.tone-warn` background | a | --warn |
| styles.css:734 | `var(--danger)` | `.net-dot.tone-bad` background | a | --danger |
| styles.css:738,752,759,784,832,836 | `600` | `.net-chart figcaption; .net-readout-row.strong; .net-table h4; +3 more` font-weight | c | type scale |
| styles.css:742 | `var(--hair, var(--border))` | `.net-grid line` stroke | a | --hair, --border |
| styles.css:743,765,794,837 | `10px var(--mono)` | `.net-grid text; .net-streams th; .net-stream-tags; +1 more` font | a | --mono |
| styles.css:743 | `var(--muted-fg)` | `.net-grid text` fill | a | --muted-fg |
| styles.css:744,746 | `var(--raised, var(--card))` | `.net-band; .net-latency-end` stroke | a | --raised, --card |
| styles.css:745 | `var(--net-1)` | `.net-latency` stroke | b | --net-1 → --cat-1 |
| styles.css:746 | `var(--net-1)` | `.net-latency-end` fill | b | --net-1 → --cat-1 |
| styles.css:747 | `var(--fg)` | `.net-cursor` stroke | a | --fg |
| styles.css:748,830 | `1px solid var(--border)` | `.net-readout; .net-settings` border | a | --border |
| styles.css:748,806 | `6px` | `.net-readout; .net-step, .net-icon-button` border-radius | b | --radius-sm |
| styles.css:748,765,830 | `var(--raised, var(--card))` | `.net-readout; .net-streams th; .net-settings` background | a | --raised, --card |
| styles.css:748,830 | `var(--shadow-md, 0 2px 8px rgb(0 0 0 / 0.2))` | `.net-readout; .net-settings` box-shadow | a | --shadow-md |
| styles.css:751,753,768,782 | `var(--mono)` | `.net-readout-row > span:last-child; .net-readout-row.strong > span; .net-streams .net-col-rate; +1 more` font-family | a | --mono |
| styles.css:755 | `1px` | `.net-key` border-radius | b | --radius-sm |
| styles.css:756 | `15px` | `.net-readout-close` font-size | c | type scale |
| styles.css:765,831 | `1px solid var(--border)` | `.net-streams th; .net-settings-head` border-bottom | a | --border |
| styles.css:766 | `1px solid var(--hair, var(--border))` | `.net-streams td` border-bottom | a | --hair, --border |
| styles.css:773,783,802 | `11px var(--mono)` | `.net-latency-toggle; .net-streams .net-col-drops; .net-priority-value` font | a | --mono |
| styles.css:773 | `4px` | `.net-latency-toggle` border-radius | b | --radius-sm |
| styles.css:774 | `var(--hair, var(--border))` | `.net-latency-toggle:hover, .net-latency-toggle.open` background | a | --hair, --border |
| styles.css:784 | `var(--warn)` | `.net-streams .net-col-drops.dropping` color | a | --warn |
| styles.css:787 | `color-mix(in srgb, var(--muted-fg) 60%, transparent)` (color-mix, NO plain fallback) | `.net-streams tr.paused .net-stream-name` text-decoration-color | a | --muted-fg |
| styles.css:790,798 | `2px` | `.net-swatch; .net-heat` border-radius | b | --radius-sm |
| styles.css:797 | `color-mix(in srgb, var(--net-1) 45%, transparent)` (color-mix, NO plain fallback) | `:root` --net-heat-cool | b | --net-1 → --cat-1 |
| styles.css:797 | `#e0402a` | `:root` --net-heat-hot | b | --danger |
| styles.css:806 | `16px/1 var(--sans)` | `.net-step, .net-icon-button` font | a | --sans |
| styles.css:807 | `var(--accent)` | `.net-step:hover:not(:disabled), .net-icon-button:hover` background | a | --accent |
| styles.css:807 | `var(--border)` | `.net-step:hover:not(:disabled), .net-icon-button:hover` border-color | a | --border |
| styles.css:809,846 | `var(--primary)` | `.net-icon-button.set; .net-link` color | a | --primary |
| styles.css:813,826,838 | `10px` | `.net-latency-toggle.inline; .net-priority-value; .net-field-ends` font-size | c | type scale |
| styles.css:832 | `13px` | `.net-settings-title` font-size | c | type scale |
| styles.css:839 | `10.5px` | `.net-field-note` font-size | c | type scale |
| styles.css:841 | `1px solid var(--border)` | `.net-settings-foot` border-top | a | --border |

### styles.css 848–: Point-style picker, live/location labels, scene right-click menu (ui/StylePicker.tsx, ui/SceneMenu.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:850 | `var(--card)` | `.style-card` background | a | --card |
| styles.css:850,868 | `var(--fg)` | `.style-card; .scene-menu-item` color | a | --fg |
| styles.css:850 | `1px solid var(--border)` | `.style-card` border | a | --border |
| styles.css:850 | `var(--radius-lg)` | `.style-card` border-radius | a | --radius-lg |
| styles.css:850 | `var(--shadow)` | `.style-card` box-shadow | a | --shadow |
| styles.css:851 | `var(--primary)` | `.style-card.on` border-color | a | --primary |
| styles.css:851 | `inset 3px 0 0 var(--primary)` | `.style-card.on` box-shadow | a | --primary |
| styles.css:852,862,865,868,874,875 | `12px` | `.style-name; .scene-label.annotation-label; .scene-label.location-label; +3 more` font-size | c | type scale |
| styles.css:852 | `650` | `.style-name` font-weight | c | type scale |
| styles.css:853,867 | `10px` | `.style-about; .scene-menu-where` font-size | c | type scale |
| styles.css:853,867,874 | `var(--muted-fg)` | `.style-about; .scene-menu-where; .go-to-named-empty` color | a | --muted-fg |
| styles.css:854,868 | `4px` | `.style-swatch; .scene-menu-item` border-radius | b | --radius-sm |
| styles.css:855 | `linear-gradient(135deg, var(--violet), var(--primary) 40%, var(--info) 70%, var(--ok))` | `.style-swatch` background | a | --violet, --primary, --info, --ok |
| styles.css:856,857 | `50%` | `.swatch-splat; .swatch-disc` border-radius | c | a circle (dot / stick) |
| styles.css:857 | `radial-gradient(circle at 35% 30%, var(--ok), var(--info) 45%, var(--primary) 75%, var(--violet))` | `.swatch-disc` background | a | --ok, --info, --primary, --violet |
| styles.css:858 | `0` | `.swatch-square` border-radius | c | deliberately square |
| styles.css:858 | `var(--info)` | `.swatch-square` background | a | --info |
| styles.css:859 | `1px dashed var(--muted-fg)` | `.swatch-default` border | a | --muted-fg |
| styles.css:862,865 | `var(--label-color, var(--warn))` | `.scene-label.annotation-label; .scene-label.location-label` color | a | --label-color → per-label color (LabelPool), else fallback token, --warn |
| styles.css:866,875 | `var(--shadow-lg)` | `.scene-menu; .scene-note` box-shadow | a | --shadow-lg |
| styles.css:867 | `1px solid var(--border)` | `.scene-menu-where` border-bottom | a | --border |
| styles.css:869 | `color-mix(in srgb, var(--primary) 16%, transparent)` (color-mix, NO plain fallback) | `.scene-menu-item:hover, .scene-menu-item:focus-visible` background | a | --primary |

### styles.css 877–: Robot type (Settings), arm panel (ui/SettingsPanel.tsx, ui/ArmPanel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:884 | `var(--primary)` | `.joint-row.jogging .joint-name` color | a | --primary |
| styles.css:885,892 | `11.5px var(--mono)` | `.joint-name; .ee-name` font | a | --mono |
| styles.css:887,898 | `11px var(--mono)` | `.joint-value; .arm-panel code, .drive-panel code` font | a | --mono |
| styles.css:887,892 | `var(--muted-fg)` | `.joint-value; .ee-name` color | a | --muted-fg |
| styles.css:889 | `600 14px var(--mono)` | `.joint-row .hold-button` font | a | --mono |
| styles.css:893 | `600 11px var(--mono)` | `.ee-axis .hold-button` font | a | --mono |
| styles.css:896 | `var(--ok)` | `.ok-text` color | a | --ok |
| styles.css:897 | `var(--warn)` | `.warn-text` color | a | --warn |
| styles.css:897 | `12px` | `.warn-text` font-size | c | type scale |

### styles.css 900–: Phone layout: corners, chips row, main camera, view switch (ui/PhoneCorners.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:903,910 | `color-mix(in srgb, var(--card) 88%, transparent)` (color-mix, NO plain fallback) | `.corner-button.dr-btn--icon; .corner-chips .bar-chip` background | a | --card |
| styles.css:903 | `var(--shadow-md)` | `.corner-button.dr-btn--icon` box-shadow | a | --shadow-md |
| styles.css:904 | `var(--primary)` | `.corner-button[aria-pressed="true"]` color | a | --primary |
| styles.css:904 | `var(--primary)` | `.corner-button[aria-pressed="true"]` border-color | a | --primary |
| styles.css:926 | `10px` | `.corner-chips .bar-link-value` font-size | c | type scale |
| styles.css:938 | `13px` | `.view-switch-label` font-size | c | type scale |
| styles.css:938 | `600` | `.view-switch-label` font-weight | c | type scale |
| styles.css:939 | `var(--mono)` | `.view-menu .quality-about` font-family | a | --mono |

### styles.css 941–: Steam Deck banner (ui/SteamDeckBanner.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:944 | `12px var(--sans)` | `.steam-banner` font | a | --sans |
| styles.css:944 | `var(--fg)` | `.steam-banner` color | a | --fg |
| styles.css:944 | `var(--shadow-md)` | `.steam-banner` box-shadow | a | --shadow-md |
| styles.css:944 | `var(--warn)` | `.steam-banner` border-color | a | --warn |
| styles.css:945,948 | `var(--warn)` | `.steam-banner > svg; .steam-result.tone-warn` color | a | --warn |
| styles.css:947 | `var(--muted-fg)` | `.steam-result` color | a | --muted-fg |
| styles.css:957 | `10px` | `.app.desktop .action-dock .key` font-size | c | type scale |
| styles.css:958 | `15px` | `.app .action-dock .dr-btn.dock-stop` font-size | c | type scale |

### styles.css 961–: Portal look for dimos-react controls (sliders, number boxes, field labels), manip panel, camera tools (ui/ManipPanel.tsx, ui/CameraPanels.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:963,964 | `var(--line)` | `:root[data-dr-dark] .dr-slider input[type="range"]::-webkit-slider-run; :root[data-dr-dark] .dr-slider input[type="range"]::-moz-range-track` background | a | --line (legacy alias of --border) |
| styles.css:963,964,1006 | `0` | `:root[data-dr-dark] .dr-slider input[type="range"]::-webkit-slider-run; :root[data-dr-dark] .dr-slider input[type="range"]::-moz-range-track; .camera-video > .panel-tools .camera-tab` border-radius | c | deliberately square |
| styles.css:966,967 | `var(--radius-round)` | `:root[data-dr-dark] .dr-slider input[type="range"]::-webkit-slider-thu; :root[data-dr-dark] .dr-slider input[type="range"]::-moz-range-thumb` border-radius | a | --radius-round |
| styles.css:966,967 | `var(--primary)` | `:root[data-dr-dark] .dr-slider input[type="range"]::-webkit-slider-thu; :root[data-dr-dark] .dr-slider input[type="range"]::-moz-range-thumb` background | a | --primary |
| styles.css:966,967 | `0 0 8px var(--primary)` | `:root[data-dr-dark] .dr-slider input[type="range"]::-webkit-slider-thu; :root[data-dr-dark] .dr-slider input[type="range"]::-moz-range-thumb` box-shadow | a | --primary |
| styles.css:978 | `11px` | `:root .dr-field--inline > .dr-field-label, :root[data-dr-dark] .dr-fie` font-size | c | type scale |
| styles.css:980 | `var(--hud, var(--sans))` | `.dr-btn, .dr-select, .dr-input, .dr-check-label` font-family | a | --hud, --sans |
| styles.css:984 | `11px var(--mono)` | `.manip-panel code` font | a | --mono |
| styles.css:990 | `600 10.5px var(--sans)` | `.icon-label` font | a | --sans |
| styles.css:1002,1025 | `1px solid var(--border)` | `.camera-video > .panel-tools .camera-tabs, .camera-video > .panel-tool; .manipulating-note` border | a | --border |
| styles.css:1002,1019,1025 | `var(--radius)` | `.camera-video > .panel-tools .camera-tabs, .camera-video > .panel-tool; .camera-video > .panel-tools > .panel-info; .manipulating-note` border-radius | a | --radius |
| styles.css:1003,1020 | `color-mix(in srgb, var(--card) 72%, transparent)` (color-mix, NO plain fallback) | `.camera-video > .panel-tools .camera-tabs, .camera-video > .panel-tool; .camera-video > .panel-tools > .panel-info` background | a | --card |
| styles.css:1007 | `1px solid var(--border)` | `.camera-video > .panel-tools .camera-tab + .camera-tab` border-left | a | --border |
| styles.css:1008,1019 | `var(--fg)` | `.camera-video > .panel-tools .camera-tab.on; .camera-video > .panel-tools > .panel-info` color | a | --fg |
| styles.css:1008 | `color-mix(in srgb, var(--accent) 70%, transparent)` (color-mix, NO plain fallback) | `.camera-video > .panel-tools .camera-tab.on` background | a | --accent |
| styles.css:1008 | `inset 0 -2px 0 var(--primary)` | `.camera-video > .panel-tools .camera-tab.on` box-shadow | a | --primary |
| styles.css:1025 | `color-mix(in srgb, var(--card) 88%, transparent)` (color-mix, NO plain fallback) | `.manipulating-note` background | a | --card |
| styles.css:1025 | `12px` | `.manipulating-note` font-size | c | type scale |
| styles.css:1025 | `var(--muted-fg)` | `.manipulating-note` color | a | --muted-fg |

### styles.css 1026–: Busy actions, saved poses, glass-to-glass code, quiet chips, phone pages (ui/ManipPanel.tsx, ui/GlassToGlass.tsx, ui/BarChips.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1029 | `600` | `.saved-pose` font-weight | c | type scale |
| styles.css:1029 | `0 1px 1px rgb(0 0 0 / 0.35)` | `.saved-pose` text-shadow | c | on a user-chosen pose color |
| styles.css:1030,1031,1037,1047 | `1px solid var(--border)` | `.pose-editor; .pose-name; .saved-pose-hint; +1 more` border | a | --border |
| styles.css:1030,1031,1037 | `var(--radius)` | `.pose-editor; .pose-name; .saved-pose-hint` border-radius | a | --radius |
| styles.css:1031,1037 | `var(--fg)` | `.pose-name; .saved-pose-hint` color | a | --fg |
| styles.css:1031 | `var(--bg)` | `.pose-name` background | a | --bg |
| styles.css:1033 | `50%` | `.pose-swatch` border-radius | c | a circle (dot / stick) |
| styles.css:1034 | `var(--fg)` | `.pose-swatch.on` border-color | a | --fg |
| styles.css:1037 | `10.5px` | `.saved-pose-hint` font-size | c | type scale |
| styles.css:1037 | `var(--card)` | `.saved-pose-hint` background | a | --card |
| styles.css:1041 | `2px solid var(--fg)` | `.saved-pose.running` outline | a | --fg |
| styles.css:1045 | `14px` | `.view-row .quality-name` font-size | c | type scale |
| styles.css:1049 | `var(--primary)` | `.g2g-intro a` color | a | --primary |
| styles.css:1050 | `#fff` | `.g2g-code` background | c | QR code: must be white |
| styles.css:1051 | `11px` | `.g2g-note` font-size | c | type scale |
| styles.css:1052 | `12px` | `.g2g-table` font-size | c | type scale |
| styles.css:1055,1057 | `var(--muted-fg)` | `.g2g-table th; .bar-chip.quiet, .corner-chips .bar-chip.quiet` color | a | --muted-fg |
| styles.css:1055 | `500` | `.g2g-table th` font-weight | c | type scale |
| styles.css:1057 | `color-mix(in srgb, var(--card) 45%, transparent)` (color-mix, NO plain fallback) | `.bar-chip.quiet, .corner-chips .bar-chip.quiet` background | a | --card |
| styles.css:1058 | `var(--muted-fg)` | `.bar-chip.quiet .bar-dot` background | a | --muted-fg |
| styles.css:1059 | `var(--border-strong)` | `.bar-chip.bar-link.quiet` border-color | a | --border-strong |
| styles.css:1060 | `var(--muted-fg)` | `.bar-battery.quiet` --battery | a | --muted-fg |

### styles.css 1065–: Action bar (RPC/command buttons) and glass-to-glass window (ui/ActionBar.tsx, ui/GlassToGlass.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1077,1084 | `color-mix(in srgb, var(--card) 85%, transparent)` (color-mix, NO plain fallback) | `.action-bar .dr-btn; .action-result` background | a | --card |
| styles.css:1081,1090 | `var(--muted-fg)` | `.action-button.add; .action-output-head` color | a | --muted-fg |
| styles.css:1082,1083,1086,1089,1092 | `var(--danger)` | `.action-button-remove.dr-btn--icon; .action-button-remove.confirm.dr-btn; .action-result.bad; +2 more` color | a | --danger |
| styles.css:1083,1086 | `var(--danger)` | `.action-button-remove.confirm.dr-btn; .action-result.bad` border-color | a | --danger |
| styles.css:1083,1089,1090,1103,1107 | `12px` | `.action-button-remove.confirm.dr-btn; .action-add-error; .action-output-head; +2 more` font-size | c | type scale |
| styles.css:1084 | `var(--radius-pill)` | `.action-result` border-radius | a | --radius-pill |
| styles.css:1084 | `1px solid var(--border)` | `.action-result` border | a | --border |
| styles.css:1084 | `var(--fg)` | `.action-result` color | a | --fg |
| styles.css:1084 | `500 12px var(--sans)` | `.action-result` font | a | --sans |
| styles.css:1085 | `var(--ok)` | `.action-result.ok` border-color | a | --ok |
| styles.css:1087,1102 | `var(--shadow-lg)` | `.action-add-form, .action-output; .g2g-window` box-shadow | a | --shadow-lg |
| styles.css:1091 | `11px/1.4 var(--mono)` | `.action-output pre` font | a | --mono |
| styles.css:1094 | `var(--primary)` | `.action-button.running.dr-btn` border-color | a | --primary |
| styles.css:1094 | `0 0 0 1px var(--primary)` | `.action-button.running.dr-btn` box-shadow | a | --primary |
| styles.css:1100,1107 | `var(--warn)` | `.g2g-unreadable; .g2g-warning` color | a | --warn |
| styles.css:1102 | `var(--card)` | `.g2g-window` background | a | --card |
| styles.css:1102 | `1px solid var(--border-strong)` | `.g2g-window` border | a | --border-strong |
| styles.css:1102 | `var(--radius-lg)` | `.g2g-window` border-radius | a | --radius-lg |
| styles.css:1103 | `600` | `.g2g-window-head` font-weight | c | type scale |
| styles.css:1103 | `1px solid var(--border)` | `.g2g-window-head` border-bottom | a | --border |
| styles.css:1106 | `linear-gradient(135deg, transparent 50%, var(--border-strong) 50%, var(--border-strong) 60%, transparent 60...` | `.g2g-window-resize` background | a | --border-strong |

### styles.css 1109–: Panel close / cog popover (ui/Panel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1110 | `var(--muted-fg)` | `.panel-close.dr-btn--icon.icon-button` color | a | --muted-fg |
| styles.css:1111 | `var(--danger)` | `.panel-close.dr-btn--icon.icon-button:hover:not(:disabled)` color | a | --danger |
| styles.css:1111 | `var(--hover)` | `.panel-close.dr-btn--icon.icon-button:hover:not(:disabled)` background | a | --hover |
| styles.css:1111 | `var(--border)` | `.panel-close.dr-btn--icon.icon-button:hover:not(:disabled)` border-color | a | --border |
| styles.css:1112 | `var(--shadow-lg)` | `.panel-settings-pop` box-shadow | a | --shadow-lg |

### styles.css 1114–: Plot panels (ui/PlotPanel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1118,1127,1152 | `11px var(--sans)` | `.plot-legend-item; .plot-readout; .plot-inline` font | a | --sans |
| styles.css:1118 | `var(--fg)` | `.plot-legend-item` color | a | --fg |
| styles.css:1122,1130 | `600 11px var(--mono)` | `.plot-legend-value; .plot-readout-row b` font | a | --mono |
| styles.css:1123,1128,1140 | `10px var(--mono)` | `.plot-legend-stats; .plot-readout-time; .plot-picker-type` font | a | --mono |
| styles.css:1123,1128,1131,1140,1146,1152 | `var(--muted-fg)` | `.plot-legend-stats; .plot-readout-time; .plot-empty; +3 more` color | a | --muted-fg |
| styles.css:1124 | `2px` | `.plot-swatch` border-radius | b | --radius-sm |
| styles.css:1127 | `1px solid var(--border-strong)` | `.plot-readout` border | a | --border-strong |
| styles.css:1127,1136,1142,1147,1150 | `var(--radius-sm)` | `.plot-readout; .plot-picker-row; .plot-picker-field; +2 more` border-radius | a | --radius-sm |
| styles.css:1127 | `color-mix(in srgb, var(--card) 92%, transparent)` (color-mix, NO plain fallback) | `.plot-readout` background | a | --card |
| styles.css:1127 | `var(--shadow-md)` | `.plot-readout` box-shadow | a | --shadow-md |
| styles.css:1131 | `12px var(--sans)` | `.plot-empty` font | a | --sans |
| styles.css:1132 | `var(--shadow-lg)` | `.plot-picker` box-shadow | a | --shadow-lg |
| styles.css:1133 | `1px solid var(--hair)` | `.plot-picker-search` border-bottom | a | --hair |
| styles.css:1137 | `var(--accent)` | `.plot-picker-row:hover, .plot-picker-field:hover` background | a | --accent |
| styles.css:1138 | `inset 3px 0 0 var(--primary)` | `.plot-picker-row.on, .plot-picker-field.on` box-shadow | a | --primary |
| styles.css:1139 | `12px var(--mono)` | `.plot-picker-name` font | a | --mono |
| styles.css:1142,1147,1150 | `1px solid var(--border)` | `.plot-picker-field; .plot-series-settings; .plot-color` border | a | --border |
| styles.css:1142 | `11px var(--mono)` | `.plot-picker-field` font | a | --mono |
| styles.css:1146 | `600 11px var(--sans)` | `.plot-settings-head` font | a | --sans |

### styles.css 1155–: Bottom bar and disengaged banner (ui/TopBar.tsx, ui/DriveHud.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1161 | `var(--blur, none)` | `.main-bar` backdrop-filter | a | --blur |
| styles.css:1162 | `linear-gradient(color-mix(in srgb, var(--fg) 7%, transparent), color-mix(in srgb, var(--fg) 7%, transparent...` (color-mix, NO plain fallback) | `.main-bar` background | a | --fg, --backdrop, --lv-bar → --card (92% mix) |
| styles.css:1169 | `var(--border-strong)` | `.main-bar .top-settings` border-color | a | --border-strong |
| styles.css:1171 | `var(--hover)` | `.main-bar .dr-btn:not(.top-stop):not(.reconnect-button):hover, .main-b` background | a | --hover |
| styles.css:1173 | `800 14px var(--sans)` | `.app .main-bar .dr-btn.top-stop` font | a | --sans |
| styles.css:1174,1176,1180,1186,1194 | `var(--primary-fg)` | `.app .main-bar .dr-btn.top-stop; .top-stop .lv-kbd; .drive-halt-banner; +2 more` color | a | --primary-fg |
| styles.css:1174,1180 | `var(--lv-stop)` | `.app .main-bar .dr-btn.top-stop; .drive-halt-banner` background | a | --lv-stop → --close-red (else --danger) |
| styles.css:1174 | `var(--lv-stop)` | `.app .main-bar .dr-btn.top-stop` border-color | a | --lv-stop → --close-red (else --danger) |
| styles.css:1175 | `var(--lv-stop-hover)` | `.app .main-bar .dr-btn.top-stop:hover` background | a | --lv-stop-hover → --close-red-hover |
| styles.css:1176 | `color-mix(in srgb, var(--bg) 25%, transparent)` (color-mix, NO plain fallback) | `.top-stop .lv-kbd` background | a | --bg |
| styles.css:1176 | `color-mix(in srgb, var(--primary-fg) 40%, transparent)` (color-mix, NO plain fallback) | `.top-stop .lv-kbd` border-color | a | --primary-fg |
| styles.css:1177 | `12px var(--sans)` | `.main-bar .drive-halt` font | a | --sans |
| styles.css:1177 | `var(--warn)` | `.main-bar .drive-halt` color | a | --warn |
| styles.css:1180,1182,1187 | `999px` | `.drive-halt-banner; .app .main-bar .drive-halt-banner .reconnect-button; .app .main-bar .drive-halt-banner .drive-halt-cog` border-radius | b | --radius-pill |
| styles.css:1180 | `700 14px var(--sans)` | `.drive-halt-banner` font | a | --sans |
| styles.css:1181 | `0 6px 24px rgb(0 0 0 / 0.45)` | `.drive-halt-banner` box-shadow | b | --shadow-md |
| styles.css:1182 | `700 13px var(--sans)` | `.app .main-bar .drive-halt-banner .reconnect-button` font | a | --sans |
| styles.css:1182 | `var(--lv-stop)` | `.app .main-bar .drive-halt-banner .reconnect-button` color | a | --lv-stop → --close-red (else --danger) |
| styles.css:1183 | `var(--primary-fg)` | `.app .main-bar .drive-halt-banner .reconnect-button` background | a | --primary-fg |
| styles.css:1183 | `var(--primary-fg)` | `.app .main-bar .drive-halt-banner .reconnect-button` border-color | a | --primary-fg |
| styles.css:1184 | `color-mix(in srgb, var(--primary-fg) 85%, var(--lv-stop))` (color-mix, NO plain fallback) | `.app .main-bar .drive-halt-banner .reconnect-button:hover` background | a | --primary-fg, --lv-stop → --close-red (else --danger) |
| styles.css:1187 | `color-mix(in srgb, var(--primary-fg) 45%, transparent)` (color-mix, NO plain fallback) | `.app .main-bar .drive-halt-banner .drive-halt-cog` border-color | a | --primary-fg |
| styles.css:1188 | `color-mix(in srgb, var(--primary-fg) 18%, transparent)` (color-mix, NO plain fallback) | `.app .main-bar .drive-halt-banner .drive-halt-cog:hover, .app .main-ba` background | a | --primary-fg |
| styles.css:1189 | `600 12px var(--sans)` | `.drive-halt-threshold` font | a | --sans |
| styles.css:1191 | `0 6px 24px rgb(0 0 0 / 0.45), 0 0 0 5px color-mix(in srgb, var(--lv-stop) 35%, transparent)` (color-mix, NO plain fallback) | `@keyframes reconnect-pulse 50%` box-shadow | b | --shadow-md (+ --close-red via --lv-stop) |
| styles.css:1194 | `var(--primary)` | `.count-badge` background | a | --primary |
| styles.css:1194 | `700 10.5px var(--mono)` | `.count-badge` font | a | --mono |
| styles.css:1194 | `2px solid var(--card)` | `.count-badge` border | a | --card |
| styles.css:1194 | `var(--radius-pill, 9px)` | `.count-badge` border-radius | a | --radius-pill |

### styles.css 1196–: Held-keys overlay (ui/KeyOverlay.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1200 | `12px` | `.drive-key-grid .key` font-size | c | type scale |
| styles.css:1200 | `color-mix(in srgb, var(--bg) 60%, transparent)` (color-mix, NO plain fallback) | `.drive-key-grid .key` background | a | --bg |
| styles.css:1201 | `var(--primary)` | `.drive-key-grid .key.down` background | a | --primary |

### styles.css 1206–: Settings drawer and drop zones (ui/SettingsDrawer.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1207 | `rgba(0, 0, 0, 0.55)` | `.drawer-scrim` background | b | --scrim |
| styles.css:1208,1228,1229 | `var(--card)` | `.settings-drawer; .drop-ghost; .drop-hint` background | a | --card |
| styles.css:1208 | `var(--blur, none)` | `.settings-drawer` backdrop-filter | a | --blur |
| styles.css:1208,1228 | `var(--shadow-lg)` | `.settings-drawer; .drop-ghost` box-shadow | a | --shadow-lg |
| styles.css:1209 | `1px solid var(--border-strong)` | `.settings-drawer.left` border-right | a | --border-strong |
| styles.css:1210 | `1px solid var(--border-strong)` | `.settings-drawer.right` border-left | a | --border-strong |
| styles.css:1211 | `400 10px var(--display, var(--sans))` | `.drawer-head` font | a | --display, --sans |
| styles.css:1211,1218,1227,1230 | `var(--muted-fg)` | `.drawer-head; .panel-thumb-pic; .drop-zone-about; +1 more` color | a | --muted-fg |
| styles.css:1216 | `1px solid var(--border)` | `.panel-thumb` border | a | --border |
| styles.css:1216 | `color-mix(in srgb, var(--fg) 3%, transparent)` (color-mix, NO plain fallback) | `.panel-thumb` background | a | --fg |
| styles.css:1216 | `var(--radius-lg, 8px)` | `.panel-thumb` border-radius | a | --radius-lg |
| styles.css:1217 | `var(--primary)` | `.panel-thumb:hover` border-color | a | --primary |
| styles.css:1217 | `var(--hover)` | `.panel-thumb:hover` background | a | --hover |
| styles.css:1218 | `var(--input-bg, var(--bg))` | `.panel-thumb-pic` background | a | --input-bg, --bg |
| styles.css:1218 | `var(--radius, 4px)` | `.panel-thumb-pic` border-radius | a | --radius |
| styles.css:1219 | `var(--primary)` | `.panel-thumb:hover .panel-thumb-pic` color | a | --primary |
| styles.css:1220 | `600 12.5px var(--sans)` | `.panel-thumb-title` font | a | --sans |
| styles.css:1220,1226 | `var(--fg)` | `.panel-thumb-title; .drop-zone-title` color | a | --fg |
| styles.css:1222 | `rgba(0, 0, 0, 0.35)` | `.drop-zones` background | b | --scrim |
| styles.css:1224 | `2px dashed color-mix(in srgb, var(--primary) 70%, transparent)` (color-mix, NO plain fallback) | `.drop-zone` border | a | --primary |
| styles.css:1224 | `color-mix(in srgb, var(--primary) 7%, transparent)` (color-mix, NO plain fallback) | `.drop-zone` background | a | --primary |
| styles.css:1224 | `var(--radius-lg, 10px)` | `.drop-zone` border-radius | a | --radius-lg |
| styles.css:1225 | `color-mix(in srgb, var(--primary) 22%, transparent)` (color-mix, NO plain fallback) | `.drop-zone.on, .drop-zone:hover` background | a | --primary |
| styles.css:1226 | `600 15px var(--sans)` | `.drop-zone-title` font | a | --sans |
| styles.css:1227 | `11.5px var(--sans)` | `.drop-zone-about` font | a | --sans |
| styles.css:1228 | `1px solid var(--primary)` | `.drop-ghost` border | a | --primary |
| styles.css:1228 | `600 13px var(--sans)` | `.drop-ghost` font | a | --sans |
| styles.css:1229 | `1px solid var(--border-strong)` | `.drop-hint` border | a | --border-strong |
| styles.css:1229 | `12.5px var(--sans)` | `.drop-hint` font | a | --sans |

### styles.css 1232–: Empty main view, gamepad modal, drive hint, joint control (ui/Workspace.tsx, ui/GamepadModal.tsx, ui/KeyOverlay.tsx, ui/JointControl.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1234,1250,1260 | `var(--muted-fg)` | `.ws-empty-card; .drive-hint; .drive-hint .key.shift .dim` color | a | --muted-fg |
| styles.css:1234 | `12.5px var(--sans)` | `.ws-empty-card` font | a | --sans |
| styles.css:1235 | `600 22px var(--sans)` | `.ws-empty-card b` font | a | --sans |
| styles.css:1235,1255 | `var(--fg)` | `.ws-empty-card b; .drive-hint b` color | a | --fg |
| styles.css:1236,1258,1285 | `var(--primary)` | `.ws-empty-card:hover b; .drive-hint .key.arrow; .joint-control-toggle[aria-pressed="true"]` color | a | --primary |
| styles.css:1238 | `var(--primary)` | `.ws-empty-arrow path` stroke | a | --primary |
| styles.css:1239 | `var(--primary)` | `.ws-empty-arrow marker path` fill | a | --primary |
| styles.css:1250 | `12px/1.45 var(--sans)` | `.drive-hint` font | a | --sans |
| styles.css:1251 | `15px` | `.drive-hint .drive-hint-waiting` font-size | c | type scale |
| styles.css:1255 | `600` | `.drive-hint b` font-weight | c | type scale |
| styles.css:1257 | `12px` | `.drive-hint .key` font-size | c | type scale |
| styles.css:1257 | `var(--input-bg, var(--card))` | `.drive-hint .key` background | a | --input-bg, --card |
| styles.css:1258,1285 | `var(--primary)` | `.drive-hint .key.arrow; .joint-control-toggle[aria-pressed="true"]` border-color | a | --primary |
| styles.css:1258 | `inset 0 0 0 1px color-mix(in srgb, var(--primary) 35%, transparent)` (color-mix, NO plain fallback) | `.drive-hint .key.arrow` box-shadow | a | --primary |
| styles.css:1259 | `600 11.5px var(--sans)` | `.drive-hint .key.shift.wide` font | a | --sans |
| styles.css:1260 | `400` | `.drive-hint .key.shift .dim` font-weight | c | type scale |
| styles.css:1266,1268 | `11px` | `.drive-hint .key; .drive-hint` font-size | c | type scale |
| styles.css:1270 | `13px` | `.drive-hint .drive-hint-waiting` font-size | c | type scale |
| styles.css:1286,1288 | `var(--card)` | `.joint-top; .joint-side` background | a | --card |
| styles.css:1286 | `1px solid var(--border-strong)` | `.joint-top` border | a | --border-strong |
| styles.css:1286 | `var(--shadow-md)` | `.joint-top` box-shadow | a | --shadow-md |
| styles.css:1288 | `1px solid var(--border-strong)` | `.joint-side` border-left | a | --border-strong |

### styles.css 1306–: Settings panel groups (ui/SettingsPanel.tsx, ui/SettingsGroup.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1311 | `700 10.5px var(--sans)` | `.set-group-title` font | b | --head-font / --heading-weight; settings section heading |
| styles.css:1311 | `color-mix(in srgb, var(--fg) 88%, transparent)` (color-mix, NO plain fallback) | `.set-group-title` color | a | --fg |
| styles.css:1312 | `1px solid var(--border-strong)` | `.set-advanced-title` border-top | a | --border-strong |
| styles.css:1313,1337 | `1px solid var(--border)` | `.set-card; .drive-topics-auto` border | a | --border |
| styles.css:1313 | `var(--radius-lg, 10px)` | `.set-card` border-radius | a | --radius-lg |
| styles.css:1313 | `color-mix(in srgb, var(--fg) 4%, var(--card))` (color-mix, NO plain fallback) | `.set-card` background | a | --fg, --card |
| styles.css:1314,1326,1330,1331,1337 | `var(--muted-fg)` | `.set-dim; .set-link svg; .set-row-note code; +2 more` color | a | --muted-fg |
| styles.css:1316 | `1px solid var(--border)` | `.app-settings .set-card > * + *` border-top | a | --border |
| styles.css:1317,1335 | `13px` | `.app-settings .set-row.dr-field--inline > .dr-field-label; .set-row-line > .dr-field-label` font-size | c | type scale |
| styles.css:1317,1323,1335 | `var(--fg)` | `.app-settings .set-row.dr-field--inline > .dr-field-label; .set-link; .set-row-line > .dr-field-label` color | a | --fg |
| styles.css:1323 | `13px var(--sans)` | `.set-link` font | a | --sans |
| styles.css:1324 | `var(--hover)` | `.set-link:hover` background | a | --hover |
| styles.css:1325 | `inset 0 0 0 2px var(--primary)` | `.set-link:focus-visible` box-shadow | a | --primary |
| styles.css:1329 | `color-mix(in srgb, var(--muted-fg) 85%, transparent)` (color-mix, NO plain fallback) | `.app-settings .set-row-note, .app-settings .set-row > .dr-field-hint` color | a | --muted-fg |
| styles.css:1329 | `400 11px/1.45 var(--sans)` | `.app-settings .set-row-note, .app-settings .set-row > .dr-field-hint` font | a | --sans |
| styles.css:1330 | `10.5px var(--mono)` | `.set-row-note code` font | a | --mono |
| styles.css:1331 | `18px` | `.set-chevron` font-size | c | type scale |
| styles.css:1336 | `12px/18px var(--mono)` | `.app-settings .drive-topics` font | a | --mono |
| styles.css:1336 | `6px` | `.app-settings .drive-topics` border-radius | b | --radius-sm |
| styles.css:1337 | `color-mix(in srgb, var(--bg) 60%, transparent)` (color-mix, NO plain fallback) | `.drive-topics-auto` background | a | --bg |
| styles.css:1339 | `500 13px var(--sans)` | `.app .app-settings .set-fold > summary.dr-disclosure__summary` font | a | --sans |
| styles.css:1340 | `0` | `.set-fold > .set-card` border-radius | c | deliberately square |

### styles.css 1343–: Desktop panel seams, inset header chips, steppers (ui/Workspace.tsx, ui/Stepper.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1347 | `var(--hover)` | `.panel-tools .dr-btn:not(.dr-btn--primary):hover, .camera-tools .dr-bt` background | a | --hover |
| styles.css:1352 | `1px solid var(--border-strong)` | `.app.desktop .lv-panel > .panel-head, .app.desktop .lv-panel.zone-left` border | a | --border-strong |
| styles.css:1352 | `max(calc(var(--radius-lg, 0px) - 4px), 0px)` | `.app.desktop .lv-panel > .panel-head, .app.desktop .lv-panel.zone-left` border-radius | a | --radius-lg |
| styles.css:1353 | `1px solid var(--border-strong)` | `.app.desktop .lv-panel.collapsed > .panel-head` border-bottom | a | --border-strong |
| styles.css:1358 | `var(--accent-alt, #b89cf0)` | `.speed-stepper > .dr-btn.dr-btn--icon` color | a | --accent-alt |
| styles.css:1358 | `color-mix(in srgb, var(--accent-alt, #b89cf0) 45%, transparent)` (color-mix, NO plain fallback) | `.speed-stepper > .dr-btn.dr-btn--icon` border-color | a | --accent-alt |
| styles.css:1358 | `color-mix(in srgb, var(--accent-alt, #b89cf0) 12%, transparent)` (color-mix, NO plain fallback) | `.speed-stepper > .dr-btn.dr-btn--icon` background | a | --accent-alt |
| styles.css:1358 | `700` | `.speed-stepper > .dr-btn.dr-btn--icon` font-weight | c | type scale |
| styles.css:1359 | `color-mix(in srgb, var(--accent-alt, #b89cf0) 24%, transparent)` (color-mix, NO plain fallback) | `.speed-stepper > .dr-btn.dr-btn--icon:hover:not(:disabled)` background | a | --accent-alt |
| styles.css:1359 | `var(--accent-alt, #b89cf0)` | `.speed-stepper > .dr-btn.dr-btn--icon:hover:not(:disabled)` border-color | a | --accent-alt |
| styles.css:1360 | `color-mix(in srgb, var(--accent-alt, #b89cf0) 34%, transparent)` (color-mix, NO plain fallback) | `.speed-stepper > .dr-btn.dr-btn--icon:active:not(:disabled)` background | a | --accent-alt |
| styles.css:1361 | `var(--muted-fg)` | `.speed-stepper > .dr-btn.dr-btn--icon:disabled` color | a | --muted-fg |
| styles.css:1361 | `var(--border)` | `.speed-stepper > .dr-btn.dr-btn--icon:disabled` border-color | a | --border |
| styles.css:1364,1365,1366 | `var(--border-strong)` | `.app.desktop .lv-panel.zone-left; .app.desktop .lv-panel.zone-right; .app.desktop .lv-panel.zone-left, .app.desktop .lv-panel.zone-right, .` border-color | a | --border-strong |

### styles.css 1367–: Boot shell (ui/BootShell.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1368 | `var(--bg)` | `.boot-shell` background | a | --bg |
| styles.css:1369 | `var(--text-dim, var(--text))` | `.boot-shell-stage` color | b | --text-dim → dead var: use --muted-fg, --text → dead var: use --fg |
| styles.css:1370 | `12px` | `.boot-shell-hint` font-size | c | type scale |
| styles.css:1371 | `1px solid var(--border)` | `.boot-phone .boot-slot` border | a | --border |
| styles.css:1371 | `var(--radius, 8px)` | `.boot-phone .boot-slot` border-radius | a | --radius |
| styles.css:1371 | `var(--card)` | `.boot-phone .boot-slot` background | a | --card |
| styles.css:1372 | `var(--lv-stop, var(--border))` | `.boot-phone .boot-slot-record` border-color | a | --lv-stop → --close-red (else --danger), --border |

### styles.css 1375–: Logs panel (ui/LogsPanel.tsx)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| styles.css:1382,1388,1413 | `11.5px var(--mono)` | `.logs-filter-text; .logs-group-item; .logs-group-chip` font | a | --mono |
| styles.css:1383,1408 | `var(--shadow-lg)` | `.logs-filter-pop; .logs-pop` box-shadow | a | --shadow-lg |
| styles.css:1385,1409 | `var(--bg)` | `.lv-panel .logs-filter-pop; .lv-panel .logs-pop` background | a | --bg |
| styles.css:1386,1391,1399,1404 | `var(--muted-fg)` | `.logs-filter-title; .logs-group-none; .logs-fold; +1 more` color | a | --muted-fg |
| styles.css:1386 | `600 10.5px var(--sans)` | `.logs-filter-title` font | a | --sans |
| styles.css:1387,1413 | `1px solid var(--border)` | `.logs-groups; .logs-group-chip` border | a | --border |
| styles.css:1387 | `var(--radius-sm)` | `.logs-groups` border-radius | a | --radius-sm |
| styles.css:1388 | `var(--fg)` | `.logs-group-item` color | a | --fg |
| styles.css:1389 | `color-mix(in srgb, var(--fg) 8%, transparent)` (color-mix, NO plain fallback) | `.logs-group-item:hover` background | a | --fg |
| styles.css:1390 | `var(--primary)` | `.logs-group-item.selected` color | a | --primary |
| styles.css:1391 | `11px var(--sans)` | `.logs-group-none` font | a | --sans |
| styles.css:1398 | `var(--hover, rgba(127, 127, 127, 0.08))` | `.logs-line:hover` background | a | --hover |
| styles.css:1398 | `color-mix(in srgb, var(--fg) 6%, transparent)` (color-mix; plain fallback before it) | `.logs-line:hover` background | a | --fg |
| styles.css:1404 | `10.5px` | `.logs-more` font-size | c | type scale |
| styles.css:1406 | `3px` | `.logs-lv` border-radius | b | --radius-sm |
| styles.css:1413 | `var(--radius-pill)` | `.logs-group-chip` border-radius | a | --radius-pill |
| styles.css:1414 | `11px` | `.logs-fold-all` font-size | c | type scale |

## TypeScript / TSX, by component

### App.tsx (theme hook)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| App.tsx:60 | `getComputedStyle(document.body).getPropertyValue("--bg")` | rewrites `<meta name="theme-color">` on every `dimos-react-theme` event | a | --bg |
| App.tsx:61 | `created.viewer.setTheme()` | re-reads the 3D grid, fog and splat background (see the dimos-react section) | a | --scene-grid-major, --scene-grid, --scene-bg (fallbacks --border, --surface, --bg) |

### ui/LayersPanel.tsx

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/LayersPanel.tsx:45 | `style={{ "--kind-hue": hashHue(kind) }}` | per-message-type hue for a layer row's switch (styles.css:445-448) | c | hashHue (per type) |

### ui/ActionBar.tsx

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/ActionBar.tsx:124 | `hsl(${hues.get(rpc.module)} 65% 55%)` | border of an RPC button, one hue per module | c | hashHue (per module) |

### ui/ManipPanel.tsx (saved poses)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/ManipPanel.tsx:280 | `#e5484d #f76b15 #ffc53d #30a46c #12a594 #3e63dd #8e4ec6 #d6409f #8b8d98` (POSE_COLORS) | swatches a user picks a saved pose's color from | c | user-chosen |
| ui/ManipPanel.tsx:337 | `background/borderColor: pose.color`, `color: "#fff"` | a saved pose's button in its chosen color, white text | c | user-chosen (text fixed white on it) |
| ui/ManipPanel.tsx:382 | `style={{ background: swatch }}` | pose color swatch | c | user-chosen |
| ui/ManipPanel.tsx:384 | `<input type="color">` default `#8b8d98` | custom pose color picker | c | user-chosen |

### ui/NetworkPanel.tsx

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/NetworkPanel.tsx:48,324,447,490 | `var(--net-${slot + 1})`, `var(--net-other)` | per-stream color: table swatch, legend key, stacked-chart band fill (SVG `fill`) | b | --net-1..7 → --cat-1..--cat-7; --net-other → --muted-fg (a) |
| ui/NetworkPanel.tsx:174,329 | `color-mix(in oklab, var(--net-heat-hot) N%, var(--net-heat-cool))` | consumption heat bar under a number | b | --net-heat-hot → --danger, --net-heat-cool → --cat-1; color-mix with NO plain fallback |

### ui/LogsPanel.tsx

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/LogsPanel.tsx:40 | `getComputedStyle(document.body).backgroundColor` | decides dark vs light (logger color lightness) | a | --bg (via body background) |
| ui/LogsPanel.tsx:52,89,126,207 | `hsl(${hashHue(name)} 60% ${dark ? 66 : 36}%)` | a logger's name color (line, group list, group chip) | c | hashHue (per logger) |

### ui/PlotPanel.tsx and core/plot.ts

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/PlotPanel.tsx:287-288 | `css("--fg", "#ddd")`, `css("--muted-fg", "#999")`, `css("--border", "#444")`, `css("--card", "#111")`, `css("--mono", "monospace")` | plot canvas theme read via getPropertyValue (fallbacks hardcoded) | a | --fg, --muted-fg, --border, --card, --mono |
| ui/PlotPanel.tsx:419 | `` `10px ${theme.font}` `` | canvas tick font | a | --mono (size 10px fixed) |
| ui/PlotPanel.tsx:431,453,465 | `strokeStyle = theme.grid` | grid lines and frame | a | --border |
| ui/PlotPanel.tsx:439,461,468 | `fillStyle = theme.muted` | tick and axis labels | a | --muted-fg |
| ui/PlotPanel.tsx:495,575 | `strokeStyle = theme.fg` | hover cursor line | a | --fg |
| ui/PlotPanel.tsx:512-513,564-566,593 | `series.color` (raw line alpha 0.3) | series lines, dots, area, readout dot | c | user-chosen (per series) |
| ui/PlotPanel.tsx:266,349 | `style={{ background: series.color }}` | series swatch, readout swatch | c | user-chosen |
| ui/PlotPanel.tsx:674 | `<input type="color" value={series.color}>` | series color picker | c | user-chosen |
| core/plot.ts:201,249,298 | `#4e9cff #ff8a3d #3ecf8e #e45ce0 #f2c94c #56d4e8 #ff5c6c #a78bfa` (SERIES_COLORS) | default color of a new series (persisted per series) | c | user-chosen defaults (could seed from --cat-1..7) |

### ui/MapPanel.tsx and core/map2d.ts (2D map canvas)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/MapPanel.tsx:284-298 | `probe.style.color = var(name)` read back off a 1x1 canvas | resolves any token (color-mix included) to RGBA | a | (mechanism) |
| ui/MapPanel.tsx:301 | `token("--scene-bg, var(--bg)", "#05070d")` | map background, robot outline | a | --scene-bg, --bg |
| ui/MapPanel.tsx:302 | `token("--fg", "#e6eaf2")`, `token("--muted-fg", "#848b9b")`, `token("--primary", "#7cc8ec")` | walls (lethal), free floor blend, costs, planned path | a | --fg, --muted-fg, --primary |
| ui/MapPanel.tsx:311 | `token("--warn", "#e8bf6a")` | robot marker fill | a | --warn |
| ui/MapPanel.tsx:313-314 | gridLut/overlayLut blends of bg, fg, primary (alpha 70/190/235) | occupancy and costmap overlay colors | a | --scene-bg, --fg, --primary |
| ui/MapPanel.tsx:876 | `fillStyle = css(palette.background)` | canvas clear | a | --scene-bg |
| ui/MapPanel.tsx:883 | `strokeStyle = css(palette.fg, 0.06)` | 1 m grid | a | --fg |
| ui/MapPanel.tsx:914 | `strokeStyle = css(palette.primary, 0.85)` | path | a | --primary |
| ui/MapPanel.tsx:947-948 | `fillStyle = robot`, `strokeStyle = background` | robot marker | a | --warn, --scene-bg |
| ui/MapPanel.tsx:958,966 | `css(palette.fg, 0.9)` | scale bar and its text | a | --fg |
| ui/MapPanel.tsx:967 | `"10px ui-monospace, monospace"` | scale bar font | b | --mono |
| core/map2d.ts:206 | `HEAT_STOPS` `[60,18,110] [120,28,109] [187,55,84] [237,105,37] [251,180,26] [252,255,164]` | top-down point-cloud heat ramp (inferno) | c | data colormap |
| core/map2d.ts:165-172 | `gridLut(palette)` free/low/high/lethal/unknown | occupancy cell colors (palette passed in from MapPanel) | a | via MapPanel tokens |

### ui/armShading.ts (arm-shading splash)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/armShading.ts:30 | `background:var(--scrim)` | full-screen overlay | a | --scrim |
| ui/armShading.ts:32 | `border-radius:var(--radius, 8px)` | image frame | a | --radius |
| ui/armShading.ts:36 | `font:700 clamp(16px, 3vw, 28px) var(--display, var(--mono, monospace))`, `color:var(--fg)` | "Loading..." label | a | --display, --mono, --fg |

### ui/RobotIcon.tsx, ui/icons.tsx, ui/BarChips.tsx, ui/RecordControl.tsx (SVG)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/RobotIcon.tsx | `./robots/${type}.svg`, inline | robot-type icon (frontend/public/robots/*.svg) | a | the SVG reads the theme's variables |
| ui/icons.tsx:4-35 | path data only, drawn by dimos-react `Icon` with `currentColor` | workspace icons (settings gear, float, dock, fit, fill, ...) | a | inherits CSS `color` (themed in styles.css) |
| ui/BarChips.tsx:41-42 | `fill="none" stroke="currentColor"`, `fill="currentColor"` | battery outline and nub | a | inherits CSS `color` |
| ui/BarChips.tsx:43 | `className="battery-fill"` | battery charge (styles.css:69 `fill: var(--battery)`) | a | --battery → --ok / --warn / --close-red / --muted-fg |
| ui/RecordControl.tsx:106 | `fill="currentColor"` | the "..." dots | a | inherits CSS `color` |

### User-chosen color inputs (ScenePanel, SettingsPanel, PointLookEditor, layer settings)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| ui/ScenePanel.tsx:330; ui/PointLookEditor.tsx:26 | `<input type="color">` / `ColorSwatch value={look.solid}` | a point cloud's solid color | c | user-chosen |
| ui/ScenePanel.tsx:331; ui/PointLookEditor.tsx:51 | opacity 5-100 % | a point cloud's opacity | c | user-chosen |
| ui/PointLookEditor.tsx:33 | `background: gradientCss(name)` | colormap swatch | c | data colormap (dimos-react GRADIENTS) |
| ui/SettingsPanel.tsx:121; core/render/rendering.ts:34 | `ColorSwatch value={render.wireframeColor}`, default `#ffb84d` | wireframe mesh line color (core/render/meshStyle.ts:15) | c | user-chosen (default hardcoded) |
| layers/path.tsx:72,83 | `ColorSwatch`, default `#${colorFor(topic.name + "path")}` | path line color | c | user-chosen, default hash hue |
| layers/poseArray.tsx:79,88 | `ColorSwatch`, default `#${colorFor(topic.name)}` | pose array arrows | c | user-chosen, default hash hue |
| layers/odometry.tsx:141,153 | `ColorSwatch`, default `#7cc8ec` | odometry trail | b | --primary (default is Portal's --primary hardcoded) |
| layers/graph.tsx:137,146 | `ColorSwatch`, default `#ffb84d` | graph edges | c | user-chosen (default hardcoded) |
| layers/pointcloud.tsx:60 | default `solid: "#7fd4ff"`, `gradient: "memworld"` | a new cloud's look | c | user-chosen defaults |
| layers/camera3d.tsx:277,304; layers/robotModel.tsx:224,275; layers/occupancyGrid.tsx:138,147 | opacity sliders, defaults 0.95 / 1 / 0.85 | layer opacity | c | user-chosen |

### core/labels.ts, core/agent.ts (scene annotations)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| core/labels.ts:22,31,85 | `#ffd166` | named-location sphere material and its label color (overrides the CSS fallback `var(--label-color, var(--warn))`) | b | --warn |
| core/agent.ts:46,163-167,206 | `DEFAULT_COLOR = "#ffd166"` (fill opacity 0.14) | agent annotation box edges/fill and label when the agent sends no color | b | --warn |
| core/agent.ts:163,206,380 | `annotation.color` | agent annotation when it sends a color | c | message-supplied |
| core/agent.ts:314-316 | `rgba(255,255,255,0.35)`, `rgba(255,255,255,0.9)`, `10px sans-serif` | pixel grid drawn over a camera frame sent to the agent | c | agent-facing image, not UI |
| core/agent.ts:361 | `themeColors().sceneBg \|\| themeColors().bg \|\| "black"` | background of the 3D snapshot sent to the agent | a | --scene-bg, --bg |
| core/agent.ts:364,378 | `bold 14px sans-serif`, `rgba(0,0,0,0.6)` | annotation labels drawn into that snapshot | c | agent-facing image |
| core/snapshots.ts:82,67 | `getPropertyValue("--scene-bg") \|\| getPropertyValue("--bg")` | backdrop of a saved 3D snapshot PNG | a | --scene-bg, --bg |

### core/poseGizmo.ts, core/render/goalAim.ts, core/render/frameHighlight.ts, layers/tfFrames.tsx, layers/odometry.tsx (axes and gizmos)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| core/poseGizmo.ts:7,75 | `0xe5484d, 0x30a46c, 0x3e63dd` (opacity 0.95) | gizmo x/y/z move arrows and rings | b | --axis-x, --axis-y, --axis-z |
| core/poseGizmo.ts:118 | opacity 0.55 | gizmo plane squares | c | fixed translucency |
| core/poseGizmo.ts:80 | `0xffffff` | hover outline behind a gizmo handle | b | --fg |
| core/render/goalAim.ts:11 | `0x3e63dd` | goal arrow while aiming | b | --primary |
| core/render/frameHighlight.ts:56 | `0xff4d4d, 0x3ddc6a, 0x4d8dff` (halo opacity 0.3) | highlighted TF frame axes | b | --axis-x, --axis-y, --axis-z (dimos-react's own FrameHighlight already reads them) |
| layers/tfFrames.tsx:52 | `0xef4444, 0x22c55e, 0x3b82f6` | TF frame axes | b | --axis-x, --axis-y, --axis-z |
| layers/tfFrames.tsx:31 | `0x9aa5b1` opacity 0.8 | parent-child links | b | --muted-fg |
| layers/tfFrames.tsx:33 | `0xf59e0b` | links flagged by TF checks | b | --warn |
| layers/tfFrames.tsx:73 | `"var(--warn)"` | flagged frame label | a | --warn |
| layers/odometry.tsx:43 | `new THREE.AxesHelper(1)` (three's built-in red/green/blue) | pose axes | b | --axis-x, --axis-y, --axis-z |

### core/app.ts, core/robotDescription.ts, core/armManipView.ts (robot models)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| core/app.ts:352 | `0x8a94a6` opacity 0.7 | stand-in box when there is no URDF | b | --muted-fg (or new token needed: stand-in robot) |
| core/robotDescription.ts:197 | `#ff8a3d` (opacity ≤ 0.45) | collision meshes | c | viser's collision color |
| core/robotDescription.ts:198,210 | URDF `item.color` / USD look color, else `#d9dde3` | visual meshes | c | URDF-supplied (default neutral grey) |
| core/robotDescription.ts:374 | `#9aa0a6` | flat grey when textures are off | c | fixed neutral |
| core/armManipView.ts:20-25 | `#ff7a00` 0.7, `#ff1e1e` 0.75, `#50b4ff` 0.55, `#d228dc` 0.35, `#37bed2` 0.55, `#ff2d19` | IK target feasible / infeasible, preview ghost, collision, obstacle fallback, obstacle proxy | c | viser's manip colors (meaningful states) |
| core/armManipView.ts:26-27 | `THREE.Color(60,220,60)` → `THREE.Color(255,160,60)` | grasp candidates best → worst | c | data ramp |
| core/armManipView.ts:32,433 | `#ffd166` | planned path line | b | --warn (same yellow as labels.ts) |
| core/armManipView.ts:637-639,662 | `obstacle.color` (RGBA from the message) | obstacles | c | message-supplied |

### layers/*.tsx (ROS data layers)

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| core/layers/helpers.ts:65-66 | `std_msgs/ColorRGBA` → THREE.Color (default white) | marker colors | c | message-supplied |
| core/layers/helpers.ts:70-75 | `setHSL(hash % 360, 0.75, 0.6)` (colorFor) | stable per-name color (paths, boxes, classes) | c | hash hue |
| layers/marker.tsx:36,55,120-121,130,153,167,190,205 | marker.color / marker.colors (`0xffffff` multiplier when per-point) | visualization_msgs/Marker meshes, lines, points, text | c | message-supplied |
| layers/detection3d.tsx:65-69 | `colorFor(box.className)` | 3D detection boxes and labels | c | hash hue per class |
| layers/detection2d.ts:14 | `${size}px ui-sans-serif, system-ui` | 2D detection label font on the camera picture | b | --sans |
| layers/detection2d.ts:23-30 | `colorFor(name)` | 2D detection box and label plate | c | hash hue per class |
| layers/detection2d.ts:32 | `#0b0f14` | label text on the colored plate | c | dark text on a bright hash color |
| layers/entities.tsx:10,23 | `person #ff6464, object #64ff64, location #6464ff`, else `#c8c8c8` | entity spheres and labels | c | semantic per-type colors |
| layers/entities.tsx:85 | `colorFor(topic.name)` | clicked-point entity | c | hash hue |
| layers/graph.tsx:58 | `solid: "#f5f7fa"` | graph node discs | b | --fg |
| layers/camera3d.tsx:70 | `0xffd166` | camera frustum lines | b | --warn |
| layers/occupancyGrid.tsx:58-61 | unknown `[110,120,135,40]`, free `[235,240,245,70]`, occupied grey `235 - v*2.2` alpha 230 | 3D occupancy, "map" style | b | derive from --fg / --muted-fg / --scene-bg as MapPanel does (new token needed: scene occupancy) |
| layers/occupancyGrid.tsx:19-21,63-67,101 | `PLAN_FLOOR [21,33,50]`, `PLAN_WALL_BODY [38,78,122]`, `PLAN_WALL_RIM [130,212,255]` | 3D occupancy, "plan" style | b | new tokens needed: --scene-floor, --scene-wall, --scene-wall-rim (dimos-react's occupancy layer already reads these names, same fallbacks) |
| core/render/clearVoxels.ts:7,14,31 | light `#8fa3b5`, dark `#5f7385`, opacity 0.28 | "clear" point style see-through voxels | b | new token needed: voxel grey (map_pages.py's --voxel) |
| core/render/depth.ts:15,135,171 | colormap `turbo` (sampleGradient) | depth image and 3D depth projection | c | data colormap |
| core/simLighting.ts:48 | `DirectionalLight(0xffffff)` | sim sun | c | physical light |
| core/grass.ts:98-106,149-164 | vertex shades `0.58+0.47z`, warm tint; blade HSL jitter around the passed color | grass blades (grassFor has no caller today) | c | derived from the terrain color passed in |
| core/hashHue.ts:2-8 | FNV-1a hash → hue 0..359 | the hue source for loggers, layer types, RPC modules | c | data hue |

### core/glassToGlass.ts

| file:line | value | what it styles | class | token |
|---|---|---|---|---|
| core/glassToGlass.ts:76-78 | `#fff`, `#000` | QR code canvas for the glass-to-glass latency test | c | QR must be black on white |


## Counts

One row per value (a row that groups the same value over several lines counts once).

| source | a (reads a theme var) | b (hardcoded, should be themed) | c (fixed on purpose) | total |
|---|---|---|---|---|
| styles.css | 528 | 51 | 100 | 679 |
| TS / TSX | 29 | 22 | 45 | 96 |
| index.html, icons | 3 | 1 | 4 | 8 |
| **total** | **560** | **74** | **149** | **783** |

## Theme-test sections

`frontend/theme-test.html` (served at `/apps/dim-controller/theme-test.html`) is the real page (`src/App.tsx`, every
layer type) on a stand-in bus with fixed sample data (`src/themeTest/`): no backend, zenoh or network, a frozen clock,
no animations or transitions. `?skin=<id>` picks the skin before the first paint; `?section=<name>` picks one of these
(the default is `main`). Once the samples are drawn (3D included) and the section's drawer, overlay or menu is open,
the page sets `html[data-theme-test-ready="1"]`, which the screenshot tool waits for. Each is one screen at 1440×900
and at 390×844 (a phone shows one panel at a time and has no panel headers, so a cog section shows just that panel
there).

Rebuild: `cd frontend && deno task build` (the page is a second Vite entry, built into `frontend/dist/theme-test.html`).

| section | what it shows |
|---|---|
| main | the 3D view (point cloud map, lidar sweep, robot model, path, markers, detection boxes and labels, frontier poses, TF, view cube) with the 2D map, a camera, a plot and the bottom bar (STOP, link, nav, CPU, logs, record, battery, settings); phone: the 3D view with corner buttons, chips, speed steppers, thumb sticks, STOP, FAST |
| panels | the 2D map (costmap over the lidar map) in the main view, color and depth cameras, TF tree, logs |
| settings | the Settings panel beside the 3D view and the logs |
| settings-open | the Settings panel with every fold open (keyboard, gamepad, joystick topic, robot controls, robot model) |
| cameras | camera panels (color, depth) and the plot |
| depth | the depth camera panel (turbo colormap, range) |
| tf | the TF tree panel and the logs |
| logs | the Logs panel at every level (debug to error, a record's chips) and the plot |
| plot | the plot panel (two series, legend, stats, right axis) |
| drawer | the Settings drawer (panel thumbnails, badges); phone: the panel list |
| view-settings | the 3D view's cog (follow, point style cards, shading, meshes, toggles); phone: the 3D view |
| layers | the 3D view's layers menu (point cloud rows, layer groups, per-type switches), on a phone too |
| map-settings | the 2D map's cog; phone: the map |
| camera-settings | a camera's cog; phone: the camera |
| plot-settings | the plot's cog; phone: the plot |
| palette | the `/` command palette |
| help | the `?` keyboard shortcut list |
| network | the Network modal (tiles, charts, bandwidth consumers, render stats) |
| gamepad | the gamepad remapping modal |
| menu | the 3D view's right-click menu |
| onboarding | the first-run message (no blueprint running) over an empty main view |

Not covered (they need hardware or a state the stand-in bus doesn't make): the arm and manipulation panels (the robot
type is fixed to wheeled), the glass-to-glass window, the Steam Deck banner, the boot shell, the halt banner.
