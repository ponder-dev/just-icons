'use strict';

// Shared by the engine side's tests: generated fixtures only, in a temp folder.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const png = require('../src/png.cjs');

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#336699"/><circle cx="32" cy="32" r="20" fill="#ee5533"/></svg>';

function tmp(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`)));
}

/** A square PNG of a coloured disc on transparency, `size` pixels. */
function discPng(size, rgb = [0xee, 0x55, 0x33]) {
  const rgba = Buffer.alloc(size * size * 4);
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x + 0.5 - c, y + 0.5 - c) < size * 0.3) {
        const o = (y * size + x) * 4;
        rgba[o] = rgb[0]; rgba[o + 1] = rgb[1]; rgba[o + 2] = rgb[2]; rgba[o + 3] = 255;
      }
    }
  }
  return png.encode(size, size, rgba);
}

/*
 * A logo that is a finished icon: a rounded tile of one colour with a disc of another inside it, and a
 * clear margin all round, as a drawn app icon has. The tile is `tile` of the size across (0.8 is a tenth
 * of clear space each side) and its corners are cut by `radius` of the tile.
 */
function tilePng(size, { tile = 0.8, radius = 0.22, rgb = [0x33, 0x66, 0x99], ink = [0xff, 0xff, 0xff] } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const side = size * tile;
  const lo = (size - side) / 2;
  const r = side * radius;
  const inside = (x, y) => {
    const px = Math.abs(x + 0.5 - size / 2) - (side / 2 - r);
    const py = Math.abs(y + 0.5 - size / 2) - (side / 2 - r);
    return Math.hypot(Math.max(px, 0), Math.max(py, 0)) <= r && x >= lo && x < lo + side && y >= lo && y < lo + side;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!inside(x, y)) continue;
      const o = (y * size + x) * 4;
      const glyph = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) < size * 0.18;
      const c = glyph ? ink : rgb;
      rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
    }
  }
  return png.encode(size, size, rgba);
}

// Never a real browser from a test: every child inherits this, and the kit's guard
// (shell.openExternal.kitGuard, scripts/kit/window-test.cjs) records instead of opening wherever the
// kit's window part is loaded. The window test itself fails unless the guard is in place.
process.env.KIT_NO_EXTERNAL = '1';

function pixel(file, x, y) {
  const d = png.decode(fs.readFileSync(file));
  const o = (y * d.width + x) * 4;
  return [...d.rgba.subarray(o, o + 4)];
}

function listing(dir) {
  return fs.readdirSync(dir).sort();
}

/* A rounded tile shaded from one colour at the top to another at the bottom, with a clear margin and a white disc. */
function gradientPng(size, { tile = 0.8, radius = 0.22, top = [0x20, 0x40, 0xc0], bottom = [0xc0, 0x40, 0x20] } = {}) {
  const d = png.decode(tilePng(size, { tile, radius }));
  const lo = (size - size * tile) / 2;
  for (let y = 0; y < size; y++) {
    const t = Math.max(0, Math.min(1, (y - lo) / (size * tile - 1)));
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      if (!d.rgba[o + 3] || Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) < size * 0.18) continue;
      for (let c = 0; c < 3; c++) d.rgba[o + c] = Math.round(top[c] * (1 - t) + bottom[c] * t);
    }
  }
  return png.encode(size, size, d.rgba);
}

module.exports = { gradientPng, SVG, tmp, discPng, tilePng, pixel, listing };
