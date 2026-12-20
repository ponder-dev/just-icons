'use strict';

/*
 * Pixels: scaling a picture, cutting an icon's shape out of a square, laying a
 * logo over a background. All plain arrays of straight-alpha RGBA bytes, all
 * done in premultiplied floats so a soft edge never gets a dark fringe. The
 * shape's edge is anti-aliased analytically (distance to the edge), not by
 * sampling, so a 16 pixel circle is as clean as a 512 pixel one.
 */

function weightsFor(srcLen, dstLen) {
  const out = [];
  const scale = srcLen / dstLen;
  for (let i = 0; i < dstLen; i++) {
    if (scale > 1) {
      // Shrinking: every source pixel under this one counts, by how much of it does.
      const a = i * scale;
      const b = (i + 1) * scale;
      const first = Math.floor(a);
      const last = Math.min(srcLen - 1, Math.ceil(b) - 1);
      const idx = [];
      const w = [];
      let total = 0;
      for (let s = first; s <= last; s++) {
        const cover = Math.min(b, s + 1) - Math.max(a, s);
        if (cover > 0) { idx.push(s); w.push(cover); total += cover; }
      }
      out.push({ idx, w: w.map((v) => v / total) });
    } else {
      // Growing: a straight blend of the two source pixels around the centre.
      const c = (i + 0.5) * scale - 0.5;
      const f = Math.floor(c);
      const t = c - f;
      const i0 = Math.max(0, Math.min(srcLen - 1, f));
      const i1 = Math.max(0, Math.min(srcLen - 1, f + 1));
      out.push(i0 === i1 ? { idx: [i0], w: [1] } : { idx: [i0, i1], w: [1 - t, t] });
    }
  }
  return out;
}

/** Scales { width, height, rgba } to w by h. Returns the same shape. */
function resample(src, w, h) {
  if (src.width === w && src.height === h) return { width: w, height: h, rgba: Buffer.from(src.rgba) };
  const pre = new Float32Array(src.width * src.height * 4);
  for (let i = 0; i < src.width * src.height; i++) {
    const a = src.rgba[i * 4 + 3] / 255;
    pre[i * 4] = src.rgba[i * 4] * a; pre[i * 4 + 1] = src.rgba[i * 4 + 1] * a; pre[i * 4 + 2] = src.rgba[i * 4 + 2] * a; pre[i * 4 + 3] = src.rgba[i * 4 + 3];
  }
  const wx = weightsFor(src.width, w);
  const wy = weightsFor(src.height, h);
  const mid = new Float32Array(w * src.height * 4);
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < w; x++) {
      const { idx, w: ws } = wx[x];
      for (let c = 0; c < 4; c++) {
        let v = 0;
        for (let k = 0; k < idx.length; k++) v += pre[(y * src.width + idx[k]) * 4 + c] * ws[k];
        mid[(y * w + x) * 4 + c] = v;
      }
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const { idx, w: ws } = wy[y];
    for (let x = 0; x < w; x++) {
      const v = [0, 0, 0, 0];
      for (let k = 0; k < idx.length; k++) for (let c = 0; c < 4; c++) v[c] += mid[(idx[k] * w + x) * 4 + c] * ws[k];
      const a = v[3] / 255;
      const o = (y * w + x) * 4;
      rgba[o + 3] = Math.round(Math.max(0, Math.min(255, v[3])));
      if (a > 0) for (let c = 0; c < 3; c++) rgba[o + c] = Math.round(Math.max(0, Math.min(255, v[c] / a)));
    }
  }
  return { width: w, height: h, rgba };
}

/** 0 to 1: how much of the pixel at (x, y) is inside the shape of a size by size icon. */
function coverage(shape, radius, size, x, y) {
  if (shape === 'square') return 1;
  const half = size / 2;
  const px = Math.abs(x + 0.5 - half);
  const py = Math.abs(y + 0.5 - half);
  let d;
  if (shape === 'circle') d = Math.hypot(px, py) - half;
  else {
    const r = Math.min(half, radius * size);
    const qx = px - (half - r);
    const qy = py - (half - r);
    d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }
  return Math.max(0, Math.min(1, 0.5 - d));
}

/*
 * One icon. `logo` is { width, height, rgba } already the size it is to be
 * drawn at; it is laid at (x, y). `background` is [r, g, b] or null.
 * Returns { width, height, rgba, reach } where reach is how far from the
 * centre, as a fraction of the size, the logo's visible pixels go (0.5 touches
 * the edge midpoints). It is what the maskable safe zone is checked against.
 */
function compose({ size, logo, x, y, shape, radius, background }) {
  const px = new Float32Array(size * size * 4);
  if (background) {
    for (let i = 0; i < size * size; i++) { px[i * 4] = background[0]; px[i * 4 + 1] = background[1]; px[i * 4 + 2] = background[2]; px[i * 4 + 3] = 255; }
  }
  let reach = 0;
  if (logo) {
    for (let ly = 0; ly < logo.height; ly++) {
      const cy = y + ly;
      if (cy < 0 || cy >= size) continue;
      for (let lx = 0; lx < logo.width; lx++) {
        const cx = x + lx;
        if (cx < 0 || cx >= size) continue;
        const s = (ly * logo.width + lx) * 4;
        const a = logo.rgba[s + 3] / 255;
        if (a === 0) continue;
        if (logo.rgba[s + 3] > 40) reach = Math.max(reach, Math.hypot(cx + 0.5 - size / 2, cy + 0.5 - size / 2) / size);
        const o = (cy * size + cx) * 4;
        const keep = 1 - a;
        px[o] = logo.rgba[s] * a + px[o] * keep;
        px[o + 1] = logo.rgba[s + 1] * a + px[o + 1] * keep;
        px[o + 2] = logo.rgba[s + 2] * a + px[o + 2] * keep;
        px[o + 3] = logo.rgba[s + 3] + px[o + 3] * keep;
      }
    }
  }
  const rgba = Buffer.alloc(size * size * 4);
  for (let cy = 0; cy < size; cy++) {
    for (let cx = 0; cx < size; cx++) {
      const o = (cy * size + cx) * 4;
      const m = coverage(shape, radius, size, cx, cy);
      const alpha = px[o + 3] * m;
      rgba[o + 3] = Math.round(Math.max(0, Math.min(255, alpha)));
      if (px[o + 3] > 0) {
        // px holds premultiplied colour (colour times alpha/255): undo it.
        const k = 255 / px[o + 3];
        for (let c = 0; c < 3; c++) rgba[o + c] = Math.round(Math.max(0, Math.min(255, px[o + c] * k)));
      }
    }
  }
  return { width: size, height: size, rgba, reach };
}

/*
 * The colour a logo has at its own edge, as "#rrggbb", or null when it has none.
 *
 * A logo that is a tile (a rounded square, a square, a circle with a colour
 * right out to the edge of its shape) has an edge colour: that is what should
 * sit behind it when an icon has to be solid, so the corners of a rounded tile
 * do not turn up white. A mark with no tile has none, and the caller falls back
 * to its own colour. The logo may have a clear margin round the tile, so the edge
 * is found from where the picture is solid, not from the edge of the picture:
 * the solid area has to fill most of its own bounding box, and the pixels just
 * inside the middle of each of its four sides have to be solid; the colour is the
 * commonest one among them, and something of another colour has to sit on it.
 */
function edgeColour(img) {
  const { width, height, rgba } = img;
  const solid = (x, y) => rgba[(y * width + x) * 4 + 3] >= 250;
  let minX = width; let minY = height; let maxX = -1; let maxY = -1; let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!solid(x, y)) continue;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  if (w < 8 || h < 8) return null;
  if (count / (w * h) < 0.7) return null;
  const inset = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  const seen = new Map();
  let samples = 0;
  const take = (x, y) => {
    samples++;
    if (!solid(x, y)) return;
    const o = (y * width + x) * 4;
    const key = ((rgba[o] >> 3) << 10) | ((rgba[o + 1] >> 3) << 5) | (rgba[o + 2] >> 3);
    const entry = seen.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    entry.n++; entry.r += rgba[o]; entry.g += rgba[o + 1]; entry.b += rgba[o + 2];
    seen.set(key, entry);
  };
  // The middle fifth of each side of the solid area, two rows deep, a little in from its edge.
  const x0 = minX + Math.floor(w * 0.4);
  const x1 = minX + Math.ceil(w * 0.6);
  const y0 = minY + Math.floor(h * 0.4);
  const y1 = minY + Math.ceil(h * 0.6);
  for (let d = inset; d < inset + 2; d++) {
    for (let x = x0; x <= x1; x++) { take(x, minY + d); take(x, maxY - d); }
    for (let y = y0; y <= y1; y++) { take(minX + d, y); take(maxX - d, y); }
  }
  let best = null;
  for (const e of seen.values()) if (!best || e.n > best.n) best = e;
  // Most of the four middles have to be solid, or this is not a tile.
  if (!best || best.n < samples * 0.5) return null;
  const edge = [best.r, best.g, best.b].map((v) => Math.round(v / best.n));
  // A tile has something on it. A shape of one plain colour is the whole logo, and filling behind it
  // with its own colour would make it vanish into a square, so it has no edge colour to give.
  let other = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!solid(x, y)) continue;
      const o = (y * width + x) * 4;
      if (Math.max(Math.abs(rgba[o] - edge[0]), Math.abs(rgba[o + 1] - edge[1]), Math.abs(rgba[o + 2] - edge[2])) > 24) other++;
    }
  }
  if (other < count * 0.005) return null;
  return `#${edge.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** True when no pixel of the picture can be seen (every pixel is clear, or all but a rounding error of it). */
function isBlank(img) {
  const { rgba } = img;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 8) return false;
  return true;
}

module.exports = { resample, compose, coverage, weightsFor, edgeColour, isBlank };
