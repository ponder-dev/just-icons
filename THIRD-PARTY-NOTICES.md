# Third party notices

This file records what Just Icons carries that somebody else wrote, under what
terms, and where to get the original source. The full licence texts are in the
`licenses/` folder and are also readable inside the app under **Licences and
credits** in the footer.

Just Icons itself is GPL-3.0-or-later. See `LICENSE`.

## The short version

**There are two third party components: Electron, which is the application
shell, and resvg, which draws an SVG logo.** The Linux AppImage also carries a
small launcher that electron-builder puts in front of the app, described under
its own heading below.

Just Icons vendors no source from either and has one runtime dependency,
resvg-js, used as published. The PNG reader and writer, the ICO writer, the
resampler and the preview sheet are written in this repo against node's own
`zlib`.

---

## resvg and resvg-js

Draws every SVG logo at every icon size, in the window and on the command line.

- Project: resvg, <https://github.com/RazrFalcon/resvg>, and its Node binding
  resvg-js (`@resvg/resvg-js` 2.6.2), source at
  <https://github.com/yisibl/resvg-js>
- **Licence: MPL-2.0** (Mozilla Public License 2.0). Full text:
  `licenses/mpl-2.0.txt`
- **Used unmodified**: the package is installed from npm as published (the
  version is pinned exactly in `package.json`) and nothing in it is changed,
  patched or recompiled here. The MPL asks that the source of the files it
  covers stay available, and it is, at the addresses above; this program's own
  files are GPL-3.0-or-later and are separate files.
- It ships as a prebuilt native module for each platform, installed beside the
  app.

## Electron, Chromium and Node.js

The application shell. Chromium draws the window, Node handles the files.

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
- The command line is plain node and does not use Electron at all.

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

No fonts are bundled: the interface uses the system UI font, and an SVG's text is drawn in the fonts installed on the machine. No image
libraries other than resvg, no models, no sounds, no analytics, no crash reporter, no update
checker. It makes no network calls.
