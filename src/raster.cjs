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

const far = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/*
 * The clear places shut inside a picture (a shape cut out of a tile): for each, its pixels (`at`),
 * how many of them are mostly clear (`clear`) and the colour round it. A seam between two shapes
 * is never less than half covered, so a place with no such pixel is not one.
 */
function cutOuts({ width, height, rgba }) {
  const seen = new Uint8Array(width * height);
  const spread = (from) => {
    const at = [];
    const sum = [0, 0, 0];
    let clear = 0;
    let rim = 0;
    const visit = (i) => {
      if (rgba[i * 4 + 3] >= 250) { rim++; for (let c = 0; c < 3; c++) sum[c] += rgba[i * 4 + c]; return; }
      if (seen[i]) return;
      seen[i] = 1;
      at.push(i);
      if (rgba[i * 4 + 3] < 128) clear++;
    };
    visit(from);
    for (let n = 0; n < at.length; n++) {
      const x = at[n] % width;
      if (x > 0) visit(at[n] - 1);
      if (x < width - 1) visit(at[n] + 1);
      if (at[n] >= width) visit(at[n] - width);
      if (at[n] < width * (height - 1)) visit(at[n] + width);
    }
    return { at, clear, around: sum.map((v) => v / Math.max(1, rim)) };
  };
  const open = (i) => !seen[i] && rgba[i * 4 + 3] < 250;
  // What can be reached from the edge of the picture is outside, not cut out.
  for (let x = 0; x < width; x++) for (const i of [x, width * (height - 1) + x]) if (open(i)) spread(i);
  for (let y = 0; y < height; y++) for (const i of [y * width, y * width + width - 1]) if (open(i)) spread(i);
  const found = [];
  for (let i = 0; i < width * height; i++) if (open(i)) { const place = spread(i); if (place.clear) found.push(place); }
  return found;
}

const cutSize = (img) => cutOuts(img).reduce((n, place) => n + place.clear, 0);

/*
 * One icon. `logo` is { width, height, rgba } already the size it is to be
 * drawn at; it is laid at (x, y). `background` is [r, g, b], 'edge' (the tile's own
 * edge stretched outward, edgeFill) or null.
 * Returns { width, height, rgba, reach } where reach is how far from the
 * centre, as a fraction of the size, the logo's visible pixels go (0.5 touches
 * the edge midpoints). It is what the maskable safe zone is checked against.
 * `faint` is true when what is behind is pale (or clear, seen on a white page)
 * and under a tenth of the logo stands out from it.
 * `tile` is given when the logo is a tile: the colours, in order, that a shape cut out of it may
 * be shown in when what is behind would be the tile's own colour and the shape would vanish.
 */
function compose({ size, logo, x, y, shape, radius, background, tile }) {
  const stretched = background === 'edge';
  const px = stretched && logo ? edgeFill(size, logo, x, y) : new Float32Array(size * size * 4);
  if (background && !stretched) {
    for (let i = 0; i < size * size; i++) { px[i * 4] = background[0]; px[i * 4 + 1] = background[1]; px[i * 4 + 2] = background[2]; px[i * 4 + 3] = 255; }
  }
  let reach = 0;
  const page = Array.isArray(background) ? background : [255, 255, 255];
  const pale = Math.min(...page) >= 208;
  let inked = 0;
  let standing = 0;
  // On a tile's own background only what stands out from it is measured for reach, not the tile.
  const under = tile && stretched && logo ? edgeFill(size, logo, x, y, true) : null;
  const behind = (o, c) => (under ? under[o + c] : background[c]);
  const seen = (s, o) => !tile || !background || (logo.rgba[s + 3] / 255) * Math.max(...[0, 1, 2].map((c) => Math.abs(logo.rgba[s + c] - behind(o, c)))) > 24;
  if (logo && background && tile) {
    for (const { at, around } of cutOuts(logo)) {
      if (!stretched && far(background, around) > 24) continue;
      const shown = tile.find((colour) => far(colour, around) > 64);
      for (const i of at) {
        const cx = x + (i % logo.width);
        const cy = y + Math.floor(i / logo.width);
        if (cx < 0 || cx >= size || cy < 0 || cy >= size) continue;
        px.set([...shown, 255], (cy * size + cx) * 4);
        reach = Math.max(reach, Math.hypot(cx + 0.5 - size / 2, cy + 0.5 - size / 2) / size);
      }
    }
  }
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
        if (logo.rgba[s + 3] > 40) {
          if (seen(s, (cy * size + cx) * 4)) reach = Math.max(reach, Math.hypot(cx + 0.5 - size / 2, cy + 0.5 - size / 2) / size);
          inked++;
          if (a * Math.max(...page.map((v, c) => Math.abs(logo.rgba[s + c] - v))) > 48) standing++;
        }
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
  return { width: size, height: size, rgba, reach, faint: pale && inked > 0 && standing < inked * 0.1 };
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
  const taken = [];
  let samples = 0;
  const take = (x, y) => {
    samples++;
    if (!solid(x, y)) return;
    taken.push((y * width + x) * 4);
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
  // One colour has to be nearly all of it: a gradient, or sides of different colours, has no
  // single edge colour, and filling with one part of it would show a seam along the rest.
  const near = taken.filter((o) => Math.max(Math.abs(rgba[o] - edge[0]), Math.abs(rgba[o + 1] - edge[1]), Math.abs(rgba[o + 2] - edge[2])) <= 24).length;
  if (near < samples * 0.85) return null;
  // A tile has something on it. A shape of one plain colour is the whole logo, and filling behind it
  // with its own colour would make it vanish into a square, so it has no edge colour to give.
  let other = cutSize(img);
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

/*
 * Whether a logo is itself a tile: a solid shape filling most of its own box, solid along the
 * middle of all four sides, with something on it (a gradient counts; a shape of one plain colour
 * is a bare mark, and filling behind it with itself would make it vanish). Returns null, or
 * { crop }. `crop` is the tile without its clear margin, as fractions of the picture: a square or
 * rounded tile shown through it fills an icon edge to edge, nothing on it cut, and its rounded
 * corners are left for the background to fill. It is null for a shape too round for that (a circle).
 */
function tileOf(img) {
  const { width, height, rgba } = img;
  const solid = (x, y) => rgba[(y * width + x) * 4 + 3] >= 250;
  let minX = width; let minY = height; let maxX = -1; let maxY = -1; let count = 0;
  const seen = new Map();
  const key = (o) => ((rgba[o] >> 3) << 10) | ((rgba[o + 1] >> 3) << 5) | (rgba[o + 2] >> 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!solid(x, y)) continue;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const o = (y * width + x) * 4;
      const e = seen.get(key(o)) || { n: 0, o };
      e.n++;
      seen.set(key(o), e);
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  if (w < 8 || h < 8 || count / (w * h) < 0.7) return null;

  const inset = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  let samples = 0;
  let filled = 0;
  const take = (x, y) => { samples++; if (solid(x, y)) filled++; };
  for (let x = minX + Math.floor(w * 0.4); x <= minX + Math.ceil(w * 0.6); x++) { take(x, minY + inset); take(x, maxY - inset); }
  for (let y = minY + Math.floor(h * 0.4); y <= minY + Math.ceil(h * 0.6); y++) { take(minX + inset, y); take(maxX - inset, y); }
  if (filled < samples * 0.9) return null;

  let main = null;
  for (const e of seen.values()) if (!main || e.n > main.n) main = e;
  let other = cutSize(img);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!solid(x, y)) continue;
      const o = (y * width + x) * 4;
      if (Math.max(Math.abs(rgba[o] - rgba[main.o]), Math.abs(rgba[o + 1] - rgba[main.o + 1]), Math.abs(rgba[o + 2] - rgba[main.o + 2])) > 24) other++;
    }
  }
  if (other < count * 0.005) return null;

  // A square or rounded tile has a solid border a little way in (about a fifteenth of the side
  // for a rounded corner); a circle needs more than a tenth and is left as it is.
  const clear = (d) => {
    for (let x = minX + d; x <= maxX - d; x++) if (!solid(x, minY + d) || !solid(x, maxY - d)) return true;
    for (let y = minY + d; y <= maxY - d; y++) if (!solid(minX + d, y) || !solid(maxX - d, y)) return true;
    return false;
  };
  let square = false;
  const most = Math.floor(Math.min(w, h) * 0.1);
  for (let d = 0; d <= most && !square; d++) square = !clear(d);
  if (!square) return { crop: null };

  // Only the clear margin goes: the part kept holds every pixel that can plainly be seen, so
  // nothing on the tile, or reaching out of it, is ever cut.
  let left = minX; let top = minY; let right = maxX; let bottom = maxY;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] < 128) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  const cw = right - left + 1;
  const ch = bottom - top + 1;
  let crop = { x: left / width, y: top / height, w: cw / width, h: ch / height };
  // Not square any more means something reaches out of the tile; and a tile that is a small part
  // of its picture would have to be drawn many times over.
  if (Math.abs(cw - ch) > Math.max(cw, ch) * 0.02 || crop.w < 0.25 || crop.h < 0.25) crop = null;
  return { crop };
}

/*
 * A size by size background made from a tile's own edge: each pixel outside the tile takes the
 * nearest solid pixel along its row and then its column, so the outermost row or column is
 * stretched to the square's edge. `logo` is laid at (x, y), as compose lays it. With `across`,
 * every pixel is the blend of its row's two ends, which is the tile without what is on it.
 */
function edgeFill(size, logo, x, y, across = false) {
  const { width, height, rgba } = logo;
  const rows = [];
  for (let ly = 0; ly < height; ly++) {
    let a = -1;
    let b = -1;
    for (let lx = 0; lx < width; lx++) if (rgba[(ly * width + lx) * 4 + 3] >= 250) { if (a < 0) a = lx; b = lx; }
    // One pixel in from each end, past the soft edge.
    if (a >= 0) rows[ly] = b - a >= 2 ? [a + 1, b - 1] : [a, b];
  }
  let solidRows = rows.map((r, i) => (r ? i : -1)).filter((i) => i >= 0);
  if (solidRows.length > 2) solidRows = solidRows.slice(1, -1);
  const out = new Float32Array(size * size * 4);
  if (!solidRows.length) return out;
  const at = (ly, lx, c) => rgba[(ly * width + lx) * 4 + c];
  let next = 0;
  for (let cy = 0; cy < size; cy++) {
    const want = cy - y;
    while (next + 1 < solidRows.length && Math.abs(solidRows[next + 1] - want) <= Math.abs(solidRows[next] - want)) next++;
    const ly = solidRows[next];
    const [a, b] = rows[ly];
    for (let cx = 0; cx < size; cx++) {
      const lx = Math.max(a, Math.min(b, cx - x));
      const o = (cy * size + cx) * 4;
      // A clear hole inside the tile: between the colours at the two ends of its row.
      const hole = across || at(ly, lx, 3) < 250;
      const t = hole ? (lx - a) / Math.max(1, b - a) : 0;
      for (let c = 0; c < 3; c++) out[o + c] = hole ? at(ly, a, c) * (1 - t) + at(ly, b, c) * t : at(ly, lx, c);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** True when no pixel of the picture can be seen (every pixel is clear, or all but a rounding error of it). */
function isBlank(img) {
  const { rgba } = img;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 8) return false;
  return true;
}

module.exports = { resample, compose, coverage, weightsFor, edgeColour, tileOf, edgeFill, isBlank };
