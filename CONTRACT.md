# Just Icons: what the window and the command line may rely on

Owned by the engine side. The window side builds against this and may add to
"Open" at the bottom. Everything here is in `src/plan.js` (pure, no Node
modules, no Electron), `src/engine.cjs` (does the work, no Electron imports at
load) and `src/cli.cjs`.

## 1. Words

- **logo**: the one input. An `.svg`, or a `.png` of at least 512 px square-ish.
- **preset**: a JSON file (or the built-in one) that lists the targets and the
  site facts for the manifest. The built-in targets are themselves a preset.
- **target**: one output file: a size, a shape, padding, a background, a file
  name and a format. Targets can be switched off, edited and added.
- **output folder**: where every file goes. Flat, no sub folders.

## 2. The preset file

```json
{
  "schema": "ponderdev.justicons-preset/1",
  "name": "Web and app, 2026",
  "site": { "name": "My Site", "shortName": "Site", "themeColor": "#23405E",
            "backgroundColor": "#23405E", "display": "standalone", "startUrl": "/", "pathPrefix": "/" },
  "targets": [ { "id": "icon-192", "group": "pwa", "file": "icon-192.png", "format": "png", "size": 192,
                 "shape": "square", "radius": 0, "padding": 0, "background": "transparent",
                 "enabled": true, "purpose": "any", "manifest": true } ]
}
```

Target fields (`id`, `file`, `format`, and a size are required; the rest default):

| field | values | default |
| --- | --- | --- |
| `id` | `[a-z0-9-]+`, unique | none |
| `group` | `web`, `apple`, `android`, `pwa`, `app`, or any word | `custom` |
| `file` | a plain file name, no folder, no `..`, extension matches `format` | none |
| `format` | `png`, `ico`, `icns`, `svg` | none |
| `size` | integer 8 to 2048 (png, svg) | none |
| `sizes` | for `ico`: array of integers 8 to 256. For `icns` it is always 16, 32, 64, 128, 256, 512, 1024 (the pictures the ten Mac iconset sizes are made from), whatever is given | none |
| `shape` | `square`, `rounded`, `circle` | `square` |
| `radius` | for `rounded`: fraction of size, 0 to 0.5 | `0.2237` |
| `padding` | fraction of size kept clear on each side, 0 to 0.45 | `0` |
| `background` | `#rgb`, `#rrggbb`, `transparent`, or `auto` (the run's `--background`, else the logo's own edge colour when it is a tile, else the site background) | `transparent` |
| `solid` | true: a transparent background is refused, `auto` falls back to white | `false` |
| `hint` | `auto`, `crisp` (SVG drawn with `shape-rendering="crispEdges"`, for tiny sizes) | `auto` |
| `small` | true: use the simplified mark (`--small-logo`) if one was given | `false` for all but 16 px |
| `purpose` | `any`, `maskable`, `monochrome` (manifest only) | `any` |
| `manifest` | true: listed in `site.webmanifest` | `false` |
| `head` | `icon`, `apple-touch-icon`, `none` | `none` |
| `enabled` | boolean | `true` |

The `site` block: `name`, `shortName`, `themeColor`, `backgroundColor` (colours as hex), `display`, `startUrl`,
`pathPrefix` (put in front of every file name in the manifest and head lines; a trailing `/` is added), and
`manifestFile` and `headFile` (the names of those two files, default `site.webmanifest` and `head.html`; `null` or
`""` switches the file off). The sheet is always `preview.html`.

An unknown field is kept and ignored (a newer preset opens in an older tool).
A wrong type or range is a usage error naming the target and the field.

## 3. Calls into the engine (from `main.cjs`)

All take plain objects and return plain objects. Nothing here touches the
network. A call that can be stopped takes `ctl` (from `engine.control()`) and
`onProgress`.

```js
const plan = require('./plan.js');
const engine = require('./engine.cjs');
```

- `plan.builtinPreset()` returns the built-in preset object (a fresh copy).
- `plan.validatePreset(obj)` returns `{ ok, preset, problems: [{ target, field, message }] }`; `preset` is
  normalised (defaults filled) when `ok`.
- `plan.planIcons(logo, preset, opts)` is pure. `logo` is what `inspectLogo` returned. `opts` is
  `{ only: [ids] | null, background: '#hex' | null, edge: '#hex' | null, padding: 0 to 0.3 | null, smallLogo: bool, sheet: bool }`.
  `padding` is the space on every target, over the preset's own (`null` leaves each one's own); `0` also means no shape
  and no added background (a solid target keeps one). `edge` is the logo's own edge colour, for a background of `auto`. Returns
  `{ outputs, warnings, skipped }`. Each output is
  `{ id, file, kind: 'image' | 'manifest' | 'head' | 'sheet', format, width, height, sizes, shape, radius, padding, background, group }`
  (width and height for images only). `skipped` is `[{ id, reason: 'disabled' | 'not-asked' | 'needs-svg', detail }]` (`needs-svg`: an SVG target with a PNG logo).
  Warnings are `[{ id|null, kind, detail }]`; kinds: `heavy-svg` (a heavy SVG that is copied as a tab icon), `small-source` (a PNG smaller than a target, so it
  would be scaled up), `not-square` (the logo is centred in a square, shape kept), `safe-zone` (engine only: part of a
  maskable icon's logo is outside the 40% circle), `nothing-asked`. `plan.planIcons` also returns `unknownOnly`, the
  `--only` names that matched no target or group.
- `plan.toManifest(preset, outputs)` and `plan.toHead(preset, outputs)` return the text of `site.webmanifest`
  and `head.html`.
- `await engine.inspectLogo(file)` returns
  `{ path, kind: 'svg' | 'png', width, height, hasAlpha, bytes, warnings }` or throws an error with `code`
  `not-a-logo` (not an SVG or PNG we read), `unreadable`, `too-big` (over 64 MB) or `svg-unsafe`
  (an SVG with a script or an external reference; see section 7).
- `await engine.loadPreset(file)` reads and validates a preset file; throws `bad-preset` with the problems.
  `engine.savePreset(file, preset)` writes one (never over a file that exists; `{ replace: true }` allows it).
- `engine.control()` returns `{ cancel(), cancelled }`, as Just Zip's does.
- `await engine.generate(logoFile, outDir, opts)`:
  `opts = { preset, only, background, padding, smallLogo (a file path or null), sheet, replace, dryRun, onProgress, ctl, rasteriser }`.
  Resolves to
  ```
  { folder, input, files: N, bytes, outputs: [{ id, file, path, kind, format, width, height, bytes }],
    skipped: [{ id, reason, detail }], warnings: [{ id, kind, detail }], failed: [{ id, detail }] }
  ```
  It plans, checks every destination (a name that already exists refuses the whole run before anything is written,
  unless `replace`), renders, writes, and returns. `failed` is a target that could not be drawn; the rest are still
  written. `dryRun` resolves to the same shape with `bytes: null` per file and nothing on disk.
  Throws errors with `code`: `exists` (destination clash; the error carries `clashes: [file names]`), `not-a-logo`,
  `unreadable`, `too-big`, `svg-unsafe`, `usage` (an `--only` name that matches nothing), `bad-preset`, `no-targets`,
  `no-renderer`, `write-failed` (the folder or a file could not be written: the message is one plain sentence naming it,
  with the reason in words and no path; anything with no words is shown as `(CODE)`), `failed` (no icon could be made at all), `cancelled`. Calls yield to the event loop between targets, so
  `ctl.cancel()` takes effect within one target; a cancelled run removes the files it made and the folder if it made it
  (a file that `replace` replaced stays, whole, as the new version).
- `await engine.preview(logoFile, opts)`: one small PNG of the logo at a size, for the window's own picture.
  `opts = { size, shape, radius, padding, background, rasteriser }`, returns `{ png: Buffer, width, height }`.
- `engine.maskCrops` (a constant): the three crops the sheet and the window show over the maskable icon:
  `[{ id: 'circle' }, { id: 'squircle' }, { id: 'rounded' }]`.
- `await engine.sheet(result, opts)` returns the preview sheet as a string of self contained HTML (images inlined
  as data URIs, light and dark panels, the three maskable crops). `generate` writes it as `preview.html` when
  `opts.sheet` is set; the window may call it directly.

### The rasteriser

Drawing an SVG at a size needs a browser engine, and the engine takes it as a function so the window and the
command line can each bring the one they have:

```js
rasteriser = async ({ id, svg, width, height }) => ({ id, width, height, rgba: Buffer })  // straight alpha, row by row
rasteriser.batch = async (jobs, { ctl }) => [ ...same shape, same order ]                  // optional; used if present
```

`svg` is already prepared (`plan.prepareSvg`) to be exactly `width` by `height`; the rasteriser only draws it.
The engine sends every size of a run in one `batch` call, so Electron starts once.

If `opts.rasteriser` is absent the engine uses `engine.defaultRasteriser()`. Inside Electron's main process (the
window) that draws in-process with hidden windows of a private session (`partition: 'justicons-render'`, so its
request rule can never touch the window's own). From plain node (the command line) it starts the binary the
`electron` package names, or `$JUSTICONS_ELECTRON`, on `scripts/render.cjs`, once per run. Each picture is drawn to a
canvas and read back, so colours are plain sRGB and the size is exact on any screen. From `main.cjs` pass nothing: the
default is right. A PNG logo needs no
rasteriser: it is read and scaled in plain JavaScript. If an SVG is given and no Electron is found, `generate`
throws `no-renderer` before writing anything.

### Progress events

`onProgress({ stage, fraction, id, done, total })` where `stage` is `read`, `render`, `write` or `sheet`,
`fraction` runs 0 to 1 across the whole run, `id` is the target being worked on, `done` and `total` count
targets. They arrive in order and `fraction` never goes down.

## 4. The command line

```
justicons <logo | folder> [--pick a.svg,b.png | all] [-o folder] [--preset file.json] [--only a,b] [--background #hex]
          [--padding 0-0.3] [--name text] [--theme-color #hex]
          [--small-logo file.svg] [--sheet] [--replace] [--dry-run] [--json] [--progress] [--quiet]
justicons --list-targets [--preset file.json] [--json]
justicons --write-preset file.json          (writes the built-in preset to edit; never over a file)
justicons --describe | --help | --version
```

- `-o` is a folder. Default: a new folder beside the logo named `<logo name> (icons)`, then `<name> (icons) 2`, and so
  on. A folder given with `-o` may already exist (people drop icons into `public/`); then any file the run would
  write that is already there refuses the whole run, exit 2, naming them, unless `--replace`. `--replace` only
  replaces the files this run writes, and never the logo itself. `-o -` is refused.
- A folder in place of a logo: its SVGs and PNGs (top level only) are the choices. `--pick` names them by file name,
  or `all` for every usable one (an unusable one is left out and said so, in the result's `warnings` as
  `logo-left-out`); a name that is not in the folder is exit 2 listing what is. Naming an unsafe SVG fails (exit 1,
  `svg-unsafe`) before anything is written. Without `--pick`, exactly one usable logo is used and several are exit 2
  listing them and saying to use `--pick`; none is exit 2. Each logo makes its own `<name> (icons)` folder beside it
  (free names, never two the same); `-o` is then the folder that holds them. The run is one: a stop or a failure takes
  back the folders already made. `--json` gives one `result` for each logo, with its `logo` (the file name).
- `--only` is a comma list of target ids or group names. `--background` is a hex colour for targets whose
  background is `auto`. `--sheet` also writes `preview.html`.
- `--padding` is a number from 0 to 0.3, a fraction of the size, used by every target in place of its own; `0` means
  the logo is already a finished icon (no space, no shape, no added background). `--name` is the site or app name
  (the short name is the name cut to 12 characters at a space) and `--theme-color` a hex colour; both go into
  `site.webmanifest` and `head.html`.
- Order of the output: the flat folder holds the images, `site.webmanifest` and `head.html` (when at least one
  target asks for them), and `preview.html` with `--sheet`.
- Stdout: the folder path (non JSON). Stderr: messages and progress for people.

### JSON lines (`--json`)

Stdout is JSON lines and nothing else: one `result` (or an `error`), then `done`, always.

generate:
```json
{"type":"result","ok":true,"tool":"justicons","version":"1.0.0","fetched":[],"action":"generate","input":"/abs/logo.svg","output":"/abs/logo (icons)","folder":"/abs/logo (icons)",
 "files":12,"bytes":48211,"outputs":[{"id":"icon-192","file":"icon-192.png","path":"/abs/logo (icons)/icon-192.png","kind":"image","format":"png","width":192,"height":192,"bytes":3120}],
 "skipped":[{"id":"app-1024","reason":"disabled","detail":"switched off in the preset"}],"warnings":[{"code":"not-square","message":"...","id":null}]}
{"type":"done","ok":true,"results":1,"skipped":0,"failed":0,"exit":0}
```
The top keys every site tool's result shares are `tool`, `version`, `input`, `fetched` (an array of `{url, bytes, status}`, always empty here: nothing is fetched), `outputs`, `warnings` (`{code, message}`) and `ok`. `--dry-run` adds `"dryRun":true` and gives each output without `bytes`; `bytes` on the result is null.

list-targets: `{"type":"result","ok":true,"action":"list-targets","input":null,"output":null,"preset":"...","targets":[{...section 2 fields, all defaults filled...}]}`.

write-preset: `{"action":"write-preset","input":null,"output":"/abs/file.json","bytes":N}`.

error: `{"type":"error","ok":false,"code":"...","message":"..."}` with extras: `exists` carries `clashes`;
a failed target is `{"type":"error","code":"render-failed","id":"icon-48","message":"..."}` and makes the run exit 3.

Error codes: `usage`, `not-a-logo`, `svg-unsafe`, `bad-preset`, `exists` (usage class, exit 2), `no-targets`,
`no-renderer` (also what a failed start of Electron is: the logo fails whole, nothing is written for it, exit 1),
`render-failed`, `unreadable`, `too-big`, `write-failed`, `cancelled`, `failed`.

Warning codes (the `code` of an entry in `warnings`): the planner's kinds `small-source`, `not-square`,
`safe-zone`, `nothing-asked`, `heavy-svg` (the logo is a heavy SVG, copied into a tab icon), and the command
line's own `option-unused` (`--name` or `--theme-color` given but no file written holds it) and `logo-left-out`
(a logo in a folder that was left out, with its reason).

### Exit codes

`0` done. `1` failed, nothing usable written (not a logo, no renderer, bad preset file, a folder that cannot be written, every target failed).
`2` usage: a bad option, a missing input, a name clash without `--replace`, `-o -`. Nothing was started.
`3` partly done: some targets written, some failed or could not be read (each named). `129`, `130`, `143` stopped
by a hang-up, Ctrl-C, terminate; part files and files this run created are removed.

## 5. Safety promises (each has a test in `test/safety.test.cjs`)

1. Never writes over a file that exists without `--replace`; the check is made for all targets before the first write.
2. Never writes over or into the logo, even with `--replace`.
3. Every file is written to a part name and renamed into place; a stopped or failed run leaves no part file and
   removes the files it created in an existing folder.
4. Target file names are plain names: a preset cannot write outside the output folder (`..`, a slash, a drive letter,
   an absolute path, a Windows device name are refused).
5. A preset or logo is only read. An SVG carrying a script, an event handler, `foreignObject` or a reference to
   anything outside the file is refused (`svg-unsafe`) before it reaches the renderer; the renderer also runs with
   no network, no preload and no node integration.
6. Sizes are bounded (8 to 2048; ICO entries up to 256; an icns always the same seven pictures), logos over 64 MB are refused, so a hostile preset or
   file cannot ask for a gigabyte canvas.
7. No network connection of any kind. Nothing is prompted. Nothing outside the output folder is touched.

### The window's own calls (added with the two-pane window)

- `exactPreview({ logo, preset, smallLogo })` draws the ticked targets exactly into a scratch folder and returns
  `{ ms, outputs: [{ id, file, path, format, width, height, bytes }], failed }`; used only when
  `EXACT_PREVIEW` is on (SWITCHES.md). The scratch folder is cleared by the next call and on quit.
- `saveOne({ logo, preset, smallLogo, id })` asks where (a save window, which asks before replacing), draws that one
  target exactly and puts it there: `{ ok, path, name, folder }`, or `null` if the person cancelled. In a flow it is
  refused (the window shows no per-icon Save there), since nothing is written but into the flow's folder.
- `nextFolder(logo)` is the name the next icon folder would have: beside the logo outside a flow, inside the flow's
  folder in one. The window asks again after each make, since the folder just made is taken.
- `openSibling(id)` is the kit's family hint: main opens that tool's page and nothing else.

## Your turn in a flow

Opened by the belt with `--belt-turn <handoff.json>` (kit 1.3.0, `kit/turn.cjs`; the tools-wide rule is section 13 of the
family CONTRACT.md). The logo handed in goes through the door a dropped one does (`look-at`), so a flow starts at the
settings screen exactly as a drop would. The icon folder, `name (icons)`, is made inside the flow's folder (`workDir`)
through `beltTurn.outputFor`, under a name free there, and never beside the original; the note above the main button and the
finished card name that folder, and the name is asked for again after each make. One icon saved on its own is not offered in
a flow, and main refuses it, because it would write where the window picks. The window calls `belt.made(folder)` when a make
has finished, never before, and keeps Done off while a make is running. A remake makes another folder (`name (icons) 2`) and
hands that back as well, so Done reports every folder made in the turn. Skip writes `skipped` and nothing else. A handoff that
is not whole is ignored and the window starts as it always does.

## Open

(Both sides add questions here and carry on.)

- (window side) `render-electron.cjs` puts a `webRequest.onBeforeRequest` rule on `win.webContents.session`, which is the app's default session when it runs inside the window. After the first SVG render every other request in the app (the window's own media scheme) is cancelled. main.cjs clears the rule after each run as a workaround. Suggest a private session for the drawing windows (`webPreferences.partition: 'justicons-render'`), then the workaround can go.
  **Engine, done:** the drawing windows now use `partition: 'justicons-render'` (in memory, its own session), so the rule
  never touches the window's default session. The workaround in main.cjs can go.
- (engine side) A screen with a scale factor above 1 no longer matters: SVGs are drawn to a canvas and read back, not
  screenshotted, so sizes and colours are exact in the window as well as from the command line.
- (engine side) The ICO holds PNG pictures (Vista and later, every browser). A classic BMP entry for old Windows is not written.
