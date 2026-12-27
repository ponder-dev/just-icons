---
name: justicons
description: Turn one logo into every icon a website or app needs with Just Icons (`justicons`), PonderDev's free command line and app. Use when the user wants a favicon, favicon.ico, an Apple touch icon, PWA or Android maskable icons, site.webmanifest, the HTML head lines for icons, or an app icon set from an SVG or a big PNG: "make a favicon from this logo", "generate all the icon sizes", "I need a maskable icon", "my site has no apple-touch-icon", "make the PWA icons". Draws an SVG afresh at every size so small icons stay sharp, writes the manifest and the lines to paste in, and lets the targets be edited in a preset file. Runs entirely on the user's machine. Covers checking it's installed, the options, reading its JSON result, and reporting back.
---

# Icons with Just Icons

**Just Icons** (`justicons`) takes one logo, an SVG or a PNG, and writes every
icon a site or app needs into one flat folder: `favicon.ico` (16, 32 and 48
inside), `favicon.svg`, PNGs at 16, 32, 48, 192 and 512, the Apple touch icon
(180, solid background), the Android maskable icon (512, logo inside the safe
zone), `site.webmanifest` and `head.html` with the lines to paste into a page.
It is PonderDev's free tool: page https://ponderdev.com/justicons, source
`ponder-dev/just-icons`. Use it instead of ImageMagick or an online generator:
an SVG is drawn from the vector at each size rather than shrunk from one big
picture, the Apple icon is never transparent, and nothing leaves the machine.

## Is it installed?

    command -v justicons && justicons --version

If not, the command line installs with `npm install -g @ponderdev/justicons`
(Node 22 or newer). An SVG logo is drawn with resvg, which the install
brings with it; nothing else is needed. Ask before installing anything.

`justicons --help`, `--describe` and `--list-targets` only print, so they are
safe to run.

## Making the icons

    justicons logo.svg --json
    justicons logo.svg -o public --background "#23405e" --json
    justicons logo.png --only icon-192,icon-512 --json
    justicons logo.svg --only app --json

- The logo is only read. With no `-o`, the icons go in a new folder beside it,
  `logo (icons)` (then `logo (icons) 2`). `-o folder` may be a folder that exists,
  such as `public`: any file the run would write that is already there stops
  the whole run with exit 2, naming them, and nothing is written. Say so to the
  user and ask before adding `--replace`, which replaces only those files.
- A folder of logos instead of a logo: `justicons brand/ --pick all` (or
  `--pick a.svg,b.png`). Each logo makes its own `name (icons)` folder. A folder
  with one usable logo needs no `--pick`; with several, leaving it out is exit 2
  and the message lists them: ask the user which. With `--json` there is one
  `result` line for each logo (its `logo` is the file name).
- `--background "#hex"` is the colour behind the Apple touch icon and the
  maskable icon, which cannot be transparent. Without it the logo's own edge
  colour is used when the logo is a tile (a tile with no single edge colour, such
  as a gradient, has its own edge stretched outward), else the preset's site
  background (white). A rounded tile fills the Apple touch icon edge to edge. Ask the user for their brand colour when it
  matters.
- `--only` takes target ids or group names (`web`, `apple`, `pwa`, `android`,
  `app`). `--only app` makes the optional app icon group (rounded 1024 and the
  desktop sizes, `app.ico` and the Mac `app.icns`), which is otherwise off.
  When the logo is already a finished icon (its own tile and margin), add
  `--padding 0`: no space, shape or background is added on any icon.
- `--name "text"` and `--theme-color "#hex"` fill in `site.webmanifest` and
  `head.html`.
- `--small-logo simple.svg` draws a simpler mark at 16 pixels, for a logo with
  fine detail. `--sheet` also writes `preview.html`, every icon on light and dark
  and the maskable icon under three crops: offer it for the user to look at.
- `--dry-run` says what would be written and writes nothing.
- `--list-targets` shows the targets. `--write-preset file.json` writes the
  built-in preset out; edit it (sizes, shapes, padding, backgrounds, file names,
  formats, on or off, new targets) and use it with `--preset file.json`.

## Read the result

With `--json`, stdout is JSON lines: one `result` line (or an `error` line), then
a `done` line (one `result` line for each logo when given a folder). The result has `folder`, `files`, `bytes`, `outputs` (each with
`file`, `path`, `width`, `bytes`), `skipped` and `warnings`. Warnings worth
repeating to the user: `small-source` (a small PNG will look soft: ask for an
SVG or a 1024 pixel PNG), `not-square` (the logo is centred, not stretched),
`safe-zone` (part of the logo may be cut by a circular crop: raise the
padding).

Exit codes: 0 done; 3 partly done, some targets could not be drawn (each named
in an `error` line); 2 a usage mistake or a file already there, nothing started;
1 failed (not an SVG or PNG, an unsafe SVG, a bad preset, an SVG that could not be drawn);
129, 130 or 143 stopped by a signal, finished logo folders kept. An SVG with a script or
anything that would load from outside itself is refused; say so rather than working around it.

## Report back

Give the folder path in full and the files that matter (`favicon.ico`,
`apple-touch-icon.png`, `site.webmanifest`, `head.html`), and say that
`head.html` has the lines to paste into the page's `<head>`, with the path
prefix adjusted if the icons are not served from the site root. Name any warning
in plain words. Nothing is uploaded by Just Icons; do not send or upload
anything unless the user asks.
