# Just Icons

Turn one logo into every icon a site or app needs. It all happens on your own
machine: nothing is uploaded, and it makes no network connection of any kind.

Mac, Windows and Linux, plus a command line.

## The window

The window has two panes: the input and the choices on the left, the results
beside them, and the main button at the foot of the left column.

1. Drop your logo on the window, or choose it. An SVG, or a PNG of 512 pixels
   or more. Just one. It shows as one row with **Change**.
2. Tick what you want. The built-in targets are the favicon, PNG sizes, the
   Apple touch icon, the Android icon that survives being cropped and the icons
   for an installable web app. The set of app icons for Mac and Windows (off
   until you switch it on: PNGs, a Windows `app.ico` and a Mac `app.icns`) has
   its own tab. The choices sit in tabs (Browser,
   Phone, App icon, Yours, Colours, Site), so none of them is under a scroll.
3. Look at the right pane: your logo in each icon, on a light page or a dark
   one, and the Android icon under the crops a phone may apply. It is a quick
   drawing, and says so; the exact files are made when you save. Hover an icon
   for **Save**, to keep that one on its own.
4. Press **Save the icons**. They go into a new folder beside the logo, named
   for it (`logo (icons)`, then `logo (icons) 2` the next time). The logo is
   never touched and nothing is ever written over. If the folder cannot be written
   (no permission, a full disk, a read only place), the window and the command
   line say so in one sentence naming the folder, never the system's raw error.

Done names the folder (not its whole path) and shows the finished files, on a light page or a dark one, can open a
preview sheet in your browser, and points to Just Peek for checking a page
against the `head.html` it wrote.

### Your own targets, and presets

Every target can be switched off, changed with the pencil, or taken out, and
you can add your own: a file name, a format (PNG, ICO, ICNS or SVG), a size, a shape
(square, rounded with a corner radius, circle), padding and a background.
**Save these targets** writes the whole list as a preset file (JSON) you can
share; **Load a preset** brings one back. The built-in targets are themselves a
preset, so when Apple or Google change a rule you can follow it before this
tool does.

**Colours** has two choices. The Apple touch icon and the Android icon cannot be
clear, so they get a background: by default the colour the logo has at its own
edge when it is a tile (a rounded square with a colour out to its edge and
something on it), so the corners of a rounded tile are never white. A tile with
no single edge colour (a gradient, mixed edges) has its own edge stretched out
to the corners instead. A square or rounded tile also fills the Apple touch icon
edge to edge, only its corners filled from its own edge, so nothing on it is
cut; a phone rounds that icon itself, and the
window shows it rounded, as it will look. Untick
**Use the colour at the logo's own edge when it has one** to use the colour
picked above it instead. **My logo is already a finished icon** puts no space
round the logo and adds no shape and no background on any icon, whatever the
targets say, so each icon is the logo edge to edge (the two icons that must be
solid keep a background, on the logo's own edge colour). It is the same as
`--padding 0` on the command line.

**A folder of logos.** Drop a folder, or press **Choose a folder of logos**. Every
SVG and PNG at the top level of the folder is shown as a tile with its name, kind
and size; choose the ones you want (click, or Space or Enter; **Select all** and
**Clear**) and press **Use these**. Each logo gets its own folder of icons, named
for it, in one run. A folder with one logo in it goes straight on with it, and
**Choose others from the folder** brings the tiles back. An SVG that cannot be
used shows as a tile marked so, with the reason.

A logo with fine detail can be drawn from a simpler SVG or PNG at the smallest sizes:
tick **A simpler mark for the smallest icons** and choose it.

## The command line

    justicons logo.svg                      icons into a new folder, "logo (icons)"
    justicons brand/ --pick all             a folder of logos: each one gets its own "name (icons)"
    justicons brand/ --pick a.svg,b.png     just these two (without --pick a folder of several is exit 2)
    justicons logo.svg -o public --background "#23405e"
    justicons logo.png --only icon-192,icon-512
    justicons logo.svg --only app           the optional app icon group
    justicons logo.svg --only app --padding 0   a logo that is already a finished icon
    justicons logo.svg --name "Acme" --theme-color "#23405e"   the words in the manifest and head
    justicons logo.svg --small-logo simple.svg --sheet
    justicons --list-targets                what the built-in preset makes
    justicons --write-preset mine.json      write it out to edit, then --preset mine.json

An SVG logo is drawn afresh at every size, from the vector, with resvg
(a small SVG drawing library that comes with the app and with the npm install,
and runs in the same process). A PNG logo is scaled in plain JavaScript. What
resvg cannot draw the way a browser does (a font that is not installed, some
newer CSS, a picture format it lacks) is said as a warning, never left out silently.
A folder given with `-o` may already exist; a file in it that would be written
stops the run unless you say `--replace`, and the logo is never written over.

`--padding` (0 to 0.3, a fraction of the size) sets the space round the logo on
every target at once, over what each target says; `0` means the logo is already
a finished icon, so there is no space, no shape and no added background on any
target. `--name` and `--theme-color` fill in `site.webmanifest` and `head.html`
(the short name is the name, cut to 12 characters at a space). The `.icns` is made
with the Mac's own `iconutil` when it is there, and written directly anywhere else;
it carries the ten sizes of a Mac iconset, 16 to 1024.

A target's `padding` and `radius` are fractions of the size (0.1 is ten per
cent), not per cent: `padding: 12` is refused.

`--json` makes stdout JSON lines (a result or an error, then a done line); the
result carries `tool`, `version`, `input`, `fetched` (always empty), `outputs`,
`warnings` (each `{code, message}`) and `ok`, as the other site tools' do;
`--progress` adds progress on stderr; `--dry-run` writes nothing. Exit codes:
0 done, 1 failed, 2 usage or a name clash, 3 some targets could not be drawn,
129, 130 and 143 stopped by a signal (finished logo folders are kept).
`justicons --help` has the rest, `--describe` the whole contract as JSON, and
CONTRACT.md the calls the window makes and every JSON shape.

## Licence

Built with kit 1.9.0, the parts every Just tool shares (the start screen, the
run, the footer), from PonderDev's tools workshop. The app's licences page says
the same.

GPL-3.0-or-later. See `LICENSE`, and `THIRD-PARTY-NOTICES.md` for the one thing
it carries that is not ours.
