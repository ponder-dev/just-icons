# How Just Icons works

**What goes in.** One logo: an SVG, or a PNG of 512 pixels or more. In the
window, drop it or choose it; on the command line, `justicons logo.svg`. It is
only ever read.

**A folder of logos.** Drop a folder (or choose one) and a picker lists every
SVG and PNG at its top level (not those in folders inside it) as picture tiles
with name, kind and size; an SVG the engine refuses shows as a tile marked not
usable, with the reason. Choose none, one or several (click, Space or Enter,
Select all, Clear). A folder with exactly one usable logo skips the picker with
it chosen, and a link brings the picker back. Each chosen logo makes its own set
of the targets in its own folder, `name (icons)`, in one run with one progress
and one Stop. On the command line: `justicons folder --pick a.svg,b.png` or
`--pick all`.

**What it does, step by step.**
1. Reads the logo and refuses anything unsafe (an SVG with a script or an
   outside reference is refused before it is drawn).
2. Turns the targets (a preset: the built-in one, or your own file) into a plan:
   which files, at what size, shape, padding and background. The window and the
   command line share this plan, so what the window says it will write is what is written.
3. Draws every size straight from the vector (resvg, in the same process, with the
   system fonts loaded; anything it cannot draw the way a browser does is said as a warning) or scales a PNG. Writes the ICO, the Mac icns and the PNGs itself (the icns through the Mac's `iconutil` when it is there).
4. Checks the work: how far the logo reaches from the centre of the Android
   icon (and what padding would fix it), a soft PNG, a heavy `favicon.svg`.
5. Writes everything into a new folder, each file through a part name and a
   rename. If it is stopped, finished logo folders stay and the unfinished one goes.

**What comes out.** A folder beside the logo called `logo (icons)` (then
`logo (icons) 2`): `favicon.ico` (16, 32, 48), `favicon.svg`, PNG sizes, the
Apple touch icon (solid), the Android maskable icon, the web app icons,
`site.webmanifest`, `head.html` (the lines to paste), and with the preview
sheet on, `preview.html`. The app icon group (1024 and the desktop sizes) is
in its own tab (**App icon**) and off until ticked: PNGs, `app.ico` (16 to 256, with 20 and 40) and `app.icns` (the ten Mac sizes, 16 to 1024).
A background of `auto` is the logo's own edge colour when it is a tile with something on it; for a solid icon of a tile with no single edge colour (a gradient, mixed edges) it is the tile's edge stretched outward; else the site background. A square or rounded tile also fills a solid, unpadded, non-maskable icon (the Apple touch icon) edge to edge: its clear margin goes, each corner is filled from the tile's own edge beside it (a colour you name is used flat), and nothing on it is cut.

**The window.** Input row and choices on the left, the main button at its
foot; the results on the right. Before a run the right pane is a dimmed quick
drawing of each icon, on a light or dark page, with the Android crops. After a
run it is the files that were written. Hover an icon to **Save** it on its own.
On a short window the done card says less (no "where" line at 800 high or less, no size
line at 700 or less, and at the smallest height it stands where the button was), so every
setting stays in view after a save. A failure to read the logo or write the icons is one
sentence naming the folder or file, never the whole path or the system's own error.

**What it fetches.** Nothing. No network of any kind; nothing is uploaded.

**How it fits with the other two.**
- Just Peek -> Just Icons: when a page has no favicon, a broken one, no Apple
  touch icon or no manifest icons, Peek says "Make them with Just Icons".
- Just Icons -> Just Peek: the done line says `head.html` can be checked
  against a page with Just Peek. Hints only point; no app launches another
  or passes it anything.
- Both are about one site: Icons makes the files, Peek reads what a page says.

**The switches.** Four open choices, each with its default and its tests, are
in `SWITCHES.md`.
