'use strict';

/*
 * The Mac icon file, .icns. It is a short header and a list of pieces, each
 * piece a four letter type, its own length and a PNG. The ten sizes of the
 * macOS iconset go in as the type codes Apple gives them:
 *
 *   icp4  16 px            ic11  32 px   (16 at 2x)
 *   icp5  32 px            ic12  64 px   (32 at 2x)
 *   ic07  128 px           ic13  256 px  (128 at 2x)
 *   ic08  256 px           ic14  512 px  (256 at 2x)
 *   ic09  512 px           ic10  1024 px (512 at 2x)
 *
 * On a Mac, `iconutil` is the system's own tool for this and is used when it
 * is there; anywhere else, or when it fails, the pieces are written directly,
 * which gives a file every Mac reads the same way. Nothing here touches the
 * network, and the only program it can start is iconutil, by its fixed name.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** The ten pieces: icns type, pixel size, and the iconset file name it comes from. */
const PIECES = [
  { type: 'icp4', size: 16, name: 'icon_16x16.png' },
  { type: 'ic11', size: 32, name: 'icon_16x16@2x.png' },
  { type: 'icp5', size: 32, name: 'icon_32x32.png' },
  { type: 'ic12', size: 64, name: 'icon_32x32@2x.png' },
  { type: 'ic07', size: 128, name: 'icon_128x128.png' },
  { type: 'ic13', size: 256, name: 'icon_128x128@2x.png' },
  { type: 'ic08', size: 256, name: 'icon_256x256.png' },
  { type: 'ic14', size: 512, name: 'icon_256x256@2x.png' },
  { type: 'ic09', size: 512, name: 'icon_512x512.png' },
  { type: 'ic10', size: 1024, name: 'icon_512x512@2x.png' },
];

/** The distinct pixel sizes the ten pieces are drawn at. */
const SIZES = [...new Set(PIECES.map((p) => p.size))];

/** `bySize` is a Map or object of pixel size to PNG bytes, for every size in SIZES. */
function pngFor(bySize, size) {
  const png = bySize instanceof Map ? bySize.get(size) : bySize[size];
  if (!png) throw new Error(`no ${size} pixel picture was given`);
  return png;
}

/** The file written directly: header, then each piece in the order above. */
function writeDirect(bySize) {
  const parts = PIECES.map((p) => {
    const png = pngFor(bySize, p.size);
    const head = Buffer.alloc(8);
    head.write(p.type, 0, 'latin1');
    head.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1');
  head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

/** The file made by the system's iconutil, or null when it is not there or says no. */
function writeWithIconutil(bySize) {
  if (process.platform !== 'darwin') return null;
  let work = null;
  try {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-icns-'));
    const set = path.join(work, 'icon.iconset');
    fs.mkdirSync(set);
    for (const p of PIECES) fs.writeFileSync(path.join(set, p.name), pngFor(bySize, p.size));
    const out = path.join(work, 'icon.icns');
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', out, set], { stdio: 'ignore', timeout: 30000 });
    const data = fs.readFileSync(out);
    return read(data).length ? data : null;
  } catch (err) {
    return null;
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }
}

/** An .icns for the sizes given. `useIconutil: false` writes it directly. */
function encode(bySize, { useIconutil = process.env.JUSTICONS_NO_ICONUTIL !== '1' } = {}) {
  return (useIconutil && writeWithIconutil(bySize)) || writeDirect(bySize);
}

/**
 * The pieces inside an .icns: [{ type, length, png }], `png` being the picture
 * when the piece holds one and null for the older formats (the ARGB pieces
 * iconutil adds for 16 and 32 pixels, and the file's own info list). Throws when
 * the bytes are not an .icns or a piece runs past the end.
 */
function read(buf) {
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'icns') throw new Error('this is not an icns file');
  const total = buf.readUInt32BE(4);
  if (total !== buf.length) throw new Error('the icns file says it is one length and is another');
  const pieces = [];
  let at = 8;
  while (at < buf.length) {
    if (at + 8 > buf.length) throw new Error('a piece of the icns file is cut off');
    const type = buf.toString('latin1', at, at + 4);
    const length = buf.readUInt32BE(at + 4);
    if (length < 8 || at + length > buf.length) throw new Error('a piece of the icns file runs past its end');
    const body = buf.subarray(at + 8, at + length);
    const isPng = body.length > 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    pieces.push({ type, length, png: isPng ? body : null });
    at += length;
  }
  return pieces;
}

module.exports = { PIECES, SIZES, encode, read, writeDirect, writeWithIconutil };
