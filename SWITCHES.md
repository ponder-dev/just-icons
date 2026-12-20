# Switches

Every open choice in Just Icons, flippable without new code. Each side has a
test. `src/switches.js` holds the constants; the window loads it as a script and
main requires it, so both sides read one answer.

## 1. The picture before a run: a drawing, or the exact files?

- **A. A quick drawing (default).** The right pane draws the logo shaped,
  padded and filled the way each target says, with CSS, dimmed, and the line
  under it says it is a drawing. Instant, but it cannot show a 16 pixel icon
  snapped to the pixel grid or the simpler mark. The exact files come after the run.
- **B. The exact files.** After each change (a quarter of a second later) the
  window asks the engine to draw the ticked targets, and shows those files.
- **Why A:** it answers while you tick; B costs about 1.7 to 2.7 seconds a
  change on this Mac for the built-in 11 files (3.3 s with the app icons), because each draw starts Chromium.
- **Flip it:** `EXACT_PREVIEW` in `src/switches.js` (`false` / `true`).
- **Tests:** `test/window.test.cjs` runs both: it turns the constant on in the
  page, ticks a target and expects the engine's png, ico and svg files and the words
  "exact files"; then turns it off and expects "quick drawing" (the default is also checked
  on first landing, with the pane dimmed).

## 2. The start screen: "drop your logo", or a folder too?

- **A. One logo.** The line under the drop zone says one logo and where the icons go, the drag veil says "Drop a logo, an SVG or a PNG", and there is no folder button. A dropped folder is refused in words. (The big drop line itself is written once, with "a folder of logos" in it, because the kit's folders check reads it as written; it is not switched.)
- **B. A logo, or a folder of logos (default, on since the owner asked for a picker).** The line says
  so, and "Choose a folder of logos" sits beside "Choose a logo". A dropped or chosen folder
  shows a picker: every SVG and PNG at its top level as a picture tile (name, kind, size), an
  unusable SVG as a tile marked so with its reason; none, one or several are chosen. A folder with
  exactly one usable logo skips the picker with it chosen, and "Choose others from the folder"
  brings it back. A folder with no logo says so plainly. Each chosen logo makes its own set in its
  own folder, in one run.
- **Why B:** a folder of a dozen logos is a real thing to be given, and guessing which one is the
  logo was refusing most of them. The kit check's `folders` rule is met.
- **Flip it:** `START_TAKES_FOLDER` in `src/switches.js`.
- **Tests:** `test/plan.test.cjs` (`logoNames`), `test/engine.test.cjs` (`listLogos`, `outFolders`,
  `generateMany`), `test/cli.test.cjs` (a folder, `--pick`), and the window test: the picker
  (`checkPicker`: three logos, two chosen, one run, two result groups; one logo skips past with the
  link; an unusable tile; no logo), and, with the switch turned off on the main side, a dropped
  folder refused in words.

## 3. Fourteen targets: retired

Was: app icons folded behind "More targets", or every group open (a window setting).
Retired with kit 1.2.0: the choices are in tabs (Browser, Phone, App icon, Yours,
Colours, Site) and nothing is folded, so there is nothing to flip. The window test
checks every group sits in its tab.

## 4. The simpler 16 pixel mark

Decided, no switch: the checkbox stays on the main page (two built-in targets need a
background colour) and the site names have a tab of their own.
