# Third party notices

This file records what Just Icons carries that somebody else wrote, under what
terms, and where to get the original source. The full licence texts are in the
`licenses/` folder and are also readable inside the app under **Licences and
credits** in the footer.

Just Icons itself is GPL-3.0-or-later. See `LICENSE`.

## The short version

**There is one third party component, and the command line carries it only to
draw an SVG.** The Linux AppImage also carries a small launcher that
electron-builder puts in front of the app, described under its own heading
below.

Just Icons vendors no binaries and has no runtime dependencies. Nothing under
`node_modules` ships. The PNG reader and writer, the ICO writer, the resampler
and the preview sheet are written in this repo against node's own `zlib`.
Drawing an SVG at an exact size needs a browser engine, and the one it uses is
the Chromium inside Electron, which the desktop app already is.

---

## Electron, Chromium and Node.js

The application shell, and the only bundled third party component. Chromium
draws the window and draws the SVG at each icon size, Node handles the files.

- Project: <https://www.electronjs.org>, source at
  <https://github.com/electron/electron>
- **Licence: MIT.** Full text: `licenses/electron-mit.txt`
- Electron is a devDependency here, because no source file in this repo needs
  it at runtime, but electron-builder packs the Electron runtime into the
  desktop app, so it is genuinely bundled and belongs in this list.
- Electron carries Chromium and Node.js, which are themselves hundreds of
  components under their own terms. Their combined licence text ships inside
  the packaged app as `LICENSES.chromium.html`, put there by Electron rather
  than by us, and it is far too large to reproduce here.
- The command line starts an Electron to draw an SVG logo and needs none for a
  PNG logo. It finds the one the `electron` package names, or the one in
  `$JUSTICONS_ELECTRON`.

## The AppImage runtime (Linux AppImage only)

The Linux AppImage is the app and its files in a read-only image, with a small
launcher program in front of it that mounts the image and starts the app.
electron-builder packs that launcher in; it is not written here and is not
changed here. It does not appear in the tar.gz, the Windows or the Mac builds.

- Project: the AppImage type 2 runtime, <https://github.com/AppImage/type2-runtime>
- **Licence: MIT**, for the runtime itself. It is built with a squashfs reader
  and a FUSE library linked in, which have their own open source terms,
  recorded in that project; the source for all of it is there.
- The `.AppImage` file is the only place it ships.

## The formats, which are specifications rather than code

- **PNG** follows the W3C PNG specification, read and written here.
- **ICO** follows the Windows icon file layout, with PNG entries.
- **Web app manifest** follows the W3C Web Application Manifest specification.

A specification is not copyrightable subject matter and no code from any of
them is present.

## What is not here

No fonts are bundled: the interface uses the system UI font. No image
libraries, no models, no sounds, no analytics, no crash reporter, no update
checker. It makes no network calls.
