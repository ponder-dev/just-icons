'use strict';

/*
 * PNG and ICO, written here rather than fetched: both are small formats and
 * the tool has no dependencies. Decoding reads every PNG a logo is likely to
 * be (all colour types and depths, interlaced or not) into straight 8-bit
 * RGBA. Encoding writes 8-bit RGB when nothing is transparent, RGBA when
 * something is, and picks the filter per row.
 */

const zlib = require('node:zlib');

// What this file says to a person goes through plan's words (plan.useWords):
// English unless the window hands over its own. plan.js is pure and loads anywhere.
const say = () => require('./plan.js').words();

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PIXELS = 16384 * 16384 / 4; // 64 million: a logo bigger than this is refused

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function isPng(buf) {
  return buf.length >= 8 && buf.subarray(0, 8).equals(SIGNATURE);
}

/** Width, height and colour type from the header, without decoding anything. */
function readHeader(buf) {
  if (!isPng(buf)) throw new Error(say().t('this is not a PNG'));
  if (buf.length < 33 || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error(say().t('this PNG is cut short'));
  const colorType = buf[25];
  return {
    width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), depth: buf[24], colorType, interlace: buf[28],
    hasAlpha: colorType === 4 || colorType === 6 || buf.includes(Buffer.from('tRNS')),
  };
}

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function unfilter(data, offset, rows, rowBytes, bpp) {
  const out = Buffer.alloc(rows * rowBytes);
  let pos = offset;
  for (let y = 0; y < rows; y++) {
    const type = data[pos++];
    const row = y * rowBytes;
    const prev = row - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = data[pos++];
      const left = x >= bpp ? out[row + x - bpp] : 0;
      const up = y ? out[prev + x] : 0;
      const upLeft = y && x >= bpp ? out[prev + x - bpp] : 0;
      let v;
      switch (type) {
        case 0: v = raw; break;
        case 1: v = raw + left; break;
        case 2: v = raw + up; break;
        case 3: v = raw + ((left + up) >> 1); break;
        case 4: v = raw + paeth(left, up, upLeft); break;
        default: throw new Error(say().t('this PNG is damaged (an unknown row filter)'));
      }
      out[row + x] = v & 0xff;
    }
  }
  return { out, end: pos };
}

/** { width, height, rgba } straight alpha, or throws a sentence. */
function decode(buf) {
  const head = readHeader(buf);
  const { width, height, depth, colorType, interlace } = head;
  if (!width || !height || width * height > MAX_PIXELS) throw new Error(say().t('this PNG is too big to read'));
  if (!(colorType in CHANNELS) || ![1, 2, 4, 8, 16].includes(depth)) throw new Error(say().t('this PNG uses a colour format that is not valid'));
  let palette = null;
  let trns = null;
  const idat = [];
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (body.length < len) throw new Error(say().t('this PNG is cut short'));
    if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!idat.length) throw new Error(say().t('this PNG has no picture data'));
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch (e) { throw new Error(say().t('this PNG is damaged (its picture data does not unpack)')); }
  if (colorType === 3 && !palette) throw new Error(say().t('this PNG has no palette'));

  const channels = CHANNELS[colorType];
  const bitsPerPixel = channels * depth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const rgba = Buffer.alloc(width * height * 4);

  const maxv = (1 << Math.min(depth, 8)) - 1;
  const sample = (row, x, c) => {
    if (depth === 8) return row.buf[row.at + x * channels + c];
    if (depth === 16) return row.buf[row.at + (x * channels + c) * 2]; // the high byte
    const bit = (x * channels + c) * depth;
    const byte = row.buf[row.at + (bit >> 3)];
    return (byte >> (8 - depth - (bit & 7))) & maxv;
  };
  const sample16 = (row, x, c) => (depth === 16 ? (row.buf[row.at + (x * channels + c) * 2] << 8) | row.buf[row.at + (x * channels + c) * 2 + 1] : sample(row, x, c));
  const scale = (v) => (depth >= 8 ? v : Math.round((v * 255) / maxv));

  function put(dx, dy, row, x) {
    const o = (dy * width + dx) * 4;
    if (colorType === 6) {
      rgba[o] = sample(row, x, 0); rgba[o + 1] = sample(row, x, 1); rgba[o + 2] = sample(row, x, 2); rgba[o + 3] = sample(row, x, 3);
    } else if (colorType === 2) {
      rgba[o] = sample(row, x, 0); rgba[o + 1] = sample(row, x, 1); rgba[o + 2] = sample(row, x, 2); rgba[o + 3] = 255;
      if (trns && trns.length >= 6 && sample16(row, x, 0) === trns.readUInt16BE(0) && sample16(row, x, 1) === trns.readUInt16BE(2) && sample16(row, x, 2) === trns.readUInt16BE(4)) rgba[o + 3] = 0;
    } else if (colorType === 4) {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = sample(row, x, 0); rgba[o + 3] = sample(row, x, 1);
    } else if (colorType === 0) {
      const g = scale(sample(row, x, 0));
      rgba[o] = rgba[o + 1] = rgba[o + 2] = g; rgba[o + 3] = 255;
      if (trns && trns.length >= 2 && sample16(row, x, 0) === trns.readUInt16BE(0)) rgba[o + 3] = 0;
    } else {
      const i = sample(row, x, 0);
      if (i * 3 + 2 >= palette.length) throw new Error(say().t('this PNG points past the end of its palette'));
      rgba[o] = palette[i * 3]; rgba[o + 1] = palette[i * 3 + 1]; rgba[o + 2] = palette[i * 3 + 2];
      rgba[o + 3] = trns && i < trns.length ? trns[i] : 255;
    }
  }

  const rowBytesFor = (w) => Math.ceil((w * bitsPerPixel) / 8);
  if (!interlace) {
    const rowBytes = rowBytesFor(width);
    if (raw.length < (rowBytes + 1) * height) throw new Error(say().t('this PNG is cut short'));
    const { out } = unfilter(raw, 0, height, rowBytes, bpp);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, { buf: out, at: y * rowBytes }, x);
  } else {
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    let at = 0;
    for (const [x0, y0, dx, dy] of passes) {
      const pw = Math.ceil((width - x0) / dx);
      const ph = Math.ceil((height - y0) / dy);
      if (pw <= 0 || ph <= 0) continue;
      const rowBytes = rowBytesFor(pw);
      if (raw.length < at + (rowBytes + 1) * ph) throw new Error(say().t('this PNG is cut short'));
      const { out, end } = unfilter(raw, at, ph, rowBytes, bpp);
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) put(x0 + x * dx, y0 + y * dy, { buf: out, at: y * rowBytes }, x);
      at = end;
    }
  }
  return { width, height, rgba };
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Straight-alpha RGBA in, PNG out. RGB when every pixel is opaque. */
function encode(width, height, rgba) {
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
  const channels = opaque ? 3 : 4;
  const rowBytes = width * channels;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  const candidates = [0, 1, 2, 3, 4].map(() => Buffer.alloc(rowBytes));
  let prev = Buffer.alloc(rowBytes);
  const line = Buffer.alloc(rowBytes);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = x * channels;
      line[d] = rgba[s]; line[d + 1] = rgba[s + 1]; line[d + 2] = rgba[s + 2];
      if (channels === 4) line[d + 3] = rgba[s + 3];
    }
    let best = 0;
    let bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const c = candidates[f];
      let sum = 0;
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= channels ? line[i - channels] : 0;
        const up = prev[i];
        const upLeft = i >= channels ? prev[i - channels] : 0;
        const p = f === 0 ? 0 : f === 1 ? left : f === 2 ? up : f === 3 ? (left + up) >> 1 : paeth(left, up, upLeft);
        const v = (line[i] - p) & 0xff;
        c[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    raw[y * (rowBytes + 1)] = best;
    candidates[best].copy(raw, y * (rowBytes + 1) + 1);
    prev = Buffer.from(line);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/*
 * An ICO is a six byte header, a sixteen byte entry per picture, then the
 * pictures. Each picture here is a whole PNG, which every browser and every
 * Windows since Vista reads. 256 is written as 0, as the format says.
 */
function encodeIco(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((img, i) => {
    const at = 6 + 16 * i;
    head[at] = img.width >= 256 ? 0 : img.width;
    head[at + 1] = img.height >= 256 ? 0 : img.height;
    head.writeUInt16LE(1, at + 4); // planes
    head.writeUInt16LE(32, at + 6); // bits per pixel
    head.writeUInt32LE(img.png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += img.png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

/** The pictures inside an ICO: [{ width, height, png }]. For tests and the sheet. */
function readIco(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error(say().t('this is not an ICO'));
  const count = buf.readUInt16LE(4);
  const images = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + 16 * i;
    const size = buf.readUInt32LE(at + 8);
    const offset = buf.readUInt32LE(at + 12);
    images.push({ width: buf[at] || 256, height: buf[at + 1] || 256, png: buf.subarray(offset, offset + size) });
  }
  return images;
}

module.exports = { isPng, readHeader, decode, encode, encodeIco, readIco, crc32, MAX_PIXELS };
