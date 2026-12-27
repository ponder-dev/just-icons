'use strict';

/* The work: codecs, pixels, and whole runs.  node test/engine.test.cjs */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const png = require('../src/png.cjs');
const raster = require('../src/raster.cjs');
const engine = require('../src/engine.cjs');
const plan = require('../src/plan.js');
const svgnotes = require('../src/svgnotes.cjs');
const { SVG, tmp, discPng, gradientPng, pixel, listing } = require('./helpers.cjs');


const dir = tmp('justicons-engine');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

/* --- PNG ---------------------------------------------------------------- */

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(png.crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** A PNG with exactly the colour type, depth and rows given (filter 0 on each). */
function rawPng(width, height, depth, colorType, rows, extra = [], interlace = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth; ihdr[9] = colorType; ihdr[12] = interlace;
  const data = Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from([0]), Buffer.from(r)])));
  return Buffer.concat([
    png.encode(1, 1, Buffer.from([0, 0, 0, 255])).subarray(0, 8), chunk('IHDR', ihdr), ...extra,
    chunk('IDAT', zlib.deflateSync(data)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('PNG: write then read gives the same pixels, opaque or not', () => {
  const rgba = Buffer.alloc(7 * 5 * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 53 + 11) % 256;
  const back = png.decode(png.encode(7, 5, rgba));
  assert.deepEqual([...back.rgba], [...rgba]);
  assert.equal(png.readHeader(png.encode(7, 5, rgba)).colorType, 6);
  const solid = Buffer.from(rgba);
  for (let i = 3; i < solid.length; i += 4) solid[i] = 255;
  const encoded = png.encode(7, 5, solid);
  assert.equal(png.readHeader(encoded).colorType, 2, 'RGB when nothing is transparent');
  assert.deepEqual([...png.decode(encoded).rgba], [...solid]);
});

test('PNG: every colour type and depth a logo might come in', () => {
  const gray8 = png.decode(rawPng(2, 1, 8, 0, [[10, 200]]));
  assert.deepEqual([...gray8.rgba], [10, 10, 10, 255, 200, 200, 200, 255]);
  const gray1 = png.decode(rawPng(8, 1, 1, 0, [[0b10100000]]));
  assert.deepEqual([gray1.rgba[0], gray1.rgba[4], gray1.rgba[8]], [255, 0, 255]);
  const gray16 = png.decode(rawPng(1, 1, 16, 0, [[0x80, 0x00]]));
  assert.equal(gray16.rgba[0], 0x80);
  const ga = png.decode(rawPng(1, 1, 8, 4, [[100, 50]]));
  assert.deepEqual([...ga.rgba], [100, 100, 100, 50]);
  const rgb16 = png.decode(rawPng(1, 1, 16, 2, [[0xff, 0, 0x80, 0, 0, 0]]));
  assert.deepEqual([...rgb16.rgba], [255, 128, 0, 255]);
  const pal = png.decode(rawPng(4, 1, 2, 3, [[0b00011011]], [
    chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])), chunk('tRNS', Buffer.from([0, 128])),
  ]));
  assert.deepEqual([...pal.rgba.subarray(0, 8)], [1, 2, 3, 0, 4, 5, 6, 128]);
  assert.equal(pal.rgba[15], 255);
  const rgbKey = png.decode(rawPng(2, 1, 8, 2, [[1, 2, 3, 9, 9, 9]], [chunk('tRNS', Buffer.from([0, 1, 0, 2, 0, 3]))]));
  assert.deepEqual([rgbKey.rgba[3], rgbKey.rgba[7]], [0, 255], 'a colour key is transparent');
});

test('PNG: row filters sub, up, average and paeth read back right', () => {
  // 3x3 RGB gradient, written once with each filter by hand.
  const px = [];
  for (let y = 0; y < 3; y++) { const r = []; for (let x = 0; x < 3; x++) r.push(x * 40 + y * 10, 200 - x * 30, y * 70 + x); px.push(r.flat()); }
  const paeth = (a, b, c) => { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  const rows = [];
  px.forEach((row, y) => {
    const type = [1, 2, 3][y];
    const out = [type];
    row.forEach((v, i) => {
      const left = i >= 3 ? row[i - 3] : 0; const up = y ? px[y - 1][i] : 0; const ul = y && i >= 3 ? px[y - 1][i - 3] : 0;
      const pred = type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, ul);
      out.push((v - pred) & 255);
    });
    rows.push(out);
  });
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(3, 0); ihdr.writeUInt32BE(3, 4); ihdr[8] = 8; ihdr[9] = 2;
  const file = Buffer.concat([png.encode(1, 1, Buffer.from([0, 0, 0, 255])).subarray(0, 8), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from(rows.flat()))), chunk('IEND', Buffer.alloc(0))]);
  const back = png.decode(file);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) assert.deepEqual([...back.rgba.subarray((y * 3 + x) * 4, (y * 3 + x) * 4 + 3)], px[y].slice(x * 3, x * 3 + 3));
  // And the encoder's own choice of filter (a gradient picks non-zero ones) is read back by the decoder.
  const big = Buffer.alloc(64 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const o = (y * 64 + x) * 4; big[o] = x * 4; big[o + 1] = y * 4; big[o + 2] = (x + y) * 2; big[o + 3] = 255; }
  assert.deepEqual([...png.decode(png.encode(64, 64, big)).rgba], [...big]);
});

test('PNG: Adam7 interlacing is read', () => {
  // 3x3 grey image, 7 passes, each pass's rows given with filter 0.
  const g = [[10, 20, 30], [40, 50, 60], [70, 80, 90]];
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  const rows = [];
  for (const [x0, y0, dx, dy] of passes) {
    for (let y = y0; y < 3; y += dy) {
      const row = [0];
      for (let x = x0; x < 3; x += dx) row.push(g[y][x]);
      if (row.length > 1) rows.push(row);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(3, 0); ihdr.writeUInt32BE(3, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[12] = 1;
  const file = Buffer.concat([png.encode(1, 1, Buffer.from([0, 0, 0, 255])).subarray(0, 8), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from(rows.flat()))), chunk('IEND', Buffer.alloc(0))]);
  const back = png.decode(file);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) assert.equal(back.rgba[(y * 3 + x) * 4], g[y][x]);
});

test('PNG: damaged, cut short and foreign files say so instead of crashing', () => {
  const good = png.encode(4, 4, Buffer.alloc(64, 255));
  assert.throws(() => png.decode(good.subarray(0, 30)), /cut short|damaged|no picture/);
  assert.throws(() => png.decode(Buffer.from('GIF89a')), /not a PNG/);
  const broken = Buffer.from(good);
  broken[broken.indexOf(Buffer.from('IDAT')) + 6] ^= 0xff;
  assert.throws(() => png.decode(broken), /damaged/);
  assert.throws(() => png.decode(rawPng(100000, 100000, 8, 0, [[0]])), /too big/);
});

test('ICO: a header, one entry per picture, 256 written as 0, and it reads back', () => {
  const pics = [16, 32, 256].map((s) => ({ width: s, height: s, png: png.encode(s, s, Buffer.alloc(s * s * 4, 200)) }));
  const ico = png.encodeIco(pics);
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3]);
  assert.equal(ico[6 + 32], 0, '256 is 0');
  const back = png.readIco(ico);
  assert.deepEqual(back.map((b) => b.width), [16, 32, 256]);
  assert.ok(back.every((b, i) => b.png.equals(pics[i].png)));
});

/* --- pixels ------------------------------------------------------------- */

test('resample: flat stays flat, a shrink averages, transparency leaves no dark fringe', () => {
  const flat = { width: 8, height: 8, rgba: Buffer.alloc(8 * 8 * 4, 0) };
  for (let i = 0; i < 64; i++) { flat.rgba[i * 4] = 100; flat.rgba[i * 4 + 1] = 150; flat.rgba[i * 4 + 2] = 200; flat.rgba[i * 4 + 3] = 255; }
  for (const [w, h] of [[4, 4], [3, 5], [16, 16], [1, 1]]) {
    const r = raster.resample(flat, w, h);
    for (let i = 0; i < w * h; i++) assert.deepEqual([...r.rgba.subarray(i * 4, i * 4 + 4)], [100, 150, 200, 255], `${w}x${h}`);
  }
  const checker = { width: 2, height: 1, rgba: Buffer.from([0, 0, 0, 255, 255, 255, 255, 255]) };
  assert.equal(raster.resample(checker, 1, 1).rgba[0], 128);
  // Opaque red beside fully transparent black must average to half-transparent RED, not dark red.
  const edge = { width: 2, height: 1, rgba: Buffer.from([255, 0, 0, 255, 0, 0, 0, 0]) };
  assert.deepEqual([...raster.resample(edge, 1, 1).rgba], [255, 0, 0, 128]);
});

test('compose: a circle is clear at the corners, solid in the middle, and symmetric', () => {
  const r = raster.compose({ size: 32, logo: null, x: 0, y: 0, shape: 'circle', radius: 0, background: [10, 20, 30] });
  const at = (x, y) => [...r.rgba.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4)];
  assert.equal(at(0, 0)[3], 0);
  assert.equal(at(31, 31)[3], 0);
  assert.deepEqual(at(16, 16), [10, 20, 30, 255]);
  assert.deepEqual(at(0, 16).slice(3), at(31, 16).slice(3));
  assert.ok(at(16, 0)[3] > 100 && at(16, 0)[3] <= 255, 'the rim is anti-aliased, not cut');
  const rounded = raster.compose({ size: 40, logo: null, x: 0, y: 0, shape: 'rounded', radius: 0.25, background: [0, 0, 0] });
  assert.equal(rounded.rgba[3], 0, 'a rounded corner is cut');
  assert.equal(rounded.rgba[(20 * 40 + 0) * 4 + 3], 255, 'the middle of an edge is not');
  const square = raster.compose({ size: 8, logo: null, x: 0, y: 0, shape: 'square', radius: 0, background: [1, 2, 3] });
  assert.ok([...square.rgba].every((v, i) => (i % 4 === 3 ? v === 255 : true)));
});

test('compose: a logo is laid over the background where it says, and reach is measured', () => {
  const logo = { width: 2, height: 2, rgba: Buffer.from([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]) };
  const r = raster.compose({ size: 6, logo, x: 2, y: 2, shape: 'square', radius: 0, background: [0, 0, 255] });
  const at = (x, y) => [...r.rgba.subarray((y * 6 + x) * 4, (y * 6 + x) * 4 + 4)];
  assert.deepEqual(at(2, 2), [255, 0, 0, 255]);
  assert.deepEqual(at(0, 0), [0, 0, 255, 255]);
  assert.ok(r.reach > 0.1 && r.reach < 0.3);
  const none = raster.compose({ size: 6, logo, x: 2, y: 2, shape: 'square', radius: 0, background: null });
  assert.equal(none.rgba[3], 0, 'transparent where there is nothing');
});

/* --- whole runs: a PNG logo needs no renderer --------------------------- */

test('a PNG logo makes every default icon at the right size, with no renderer', async () => {
  const logo = path.join(dir, 'logo.png');
  fs.writeFileSync(logo, discPng(1024));
  const out = path.join(dir, 'from-png');
  const r = await engine.generate(logo, out, { rasteriser: () => { throw new Error('a PNG must not need a renderer'); } });
  assert.equal(r.failed.length, 0);
  const sizes = { 'icon-16.png': 16, 'icon-32.png': 32, 'icon-48.png': 48, 'icon-192.png': 192, 'icon-512.png': 512, 'apple-touch-icon.png': 180, 'icon-maskable-512.png': 512 };
  for (const [file, size] of Object.entries(sizes)) {
    const h = png.readHeader(fs.readFileSync(path.join(out, file)));
    assert.deepEqual([h.width, h.height], [size, size], file);
  }
  assert.ok(!fs.existsSync(path.join(out, 'favicon.svg')), 'no SVG icon from a PNG');
  assert.deepEqual(png.readIco(fs.readFileSync(path.join(out, 'favicon.ico'))).map((p) => p.width), [16, 32, 48]);
  assert.deepEqual(listing(out), ['apple-touch-icon.png', 'favicon.ico', 'head.html', 'icon-16.png', 'icon-192.png', 'icon-32.png', 'icon-48.png', 'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest']);
});

test('the Apple touch icon is solid, the maskable icon is solid with the logo inset, a plain icon is transparent', async () => {
  const out = path.join(dir, 'from-png');
  const apple = png.readHeader(fs.readFileSync(path.join(out, 'apple-touch-icon.png')));
  assert.equal(apple.colorType, 2, 'no alpha channel at all');
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 90, 90), [0xee, 0x55, 0x33, 255]);
  const mask = path.join(out, 'icon-maskable-512.png');
  assert.equal(png.readHeader(fs.readFileSync(mask)).colorType, 2);
  assert.deepEqual(pixel(mask, 256, 256), [0xee, 0x55, 0x33, 255]);
  assert.deepEqual(pixel(mask, 5, 5), [255, 255, 255, 255]);
  assert.equal(pixel(path.join(out, 'icon-512.png'), 3, 3)[3], 0, 'transparent corners');
  assert.equal(pixel(path.join(out, 'icon-512.png'), 256, 256)[3], 255);
});

test('--background colours the Apple and maskable icons', async () => {
  const logo = path.join(dir, 'logo.png');
  const out = path.join(dir, 'bg');
  await engine.generate(logo, out, { background: '#23405e', only: ['apple', 'android'] });
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 1, 1), [0x23, 0x40, 0x5e, 255]);
  assert.deepEqual(pixel(path.join(out, 'icon-maskable-512.png'), 1, 1), [0x23, 0x40, 0x5e, 255]);
});

test('padding keeps the logo inside the safe zone: a plain disc passes, a full bleed square warns', async () => {
  const square = path.join(dir, 'square.png');
  const rgba = Buffer.alloc(600 * 600 * 4, 255);
  fs.writeFileSync(square, png.encode(600, 600, rgba));
  const r = await engine.generate(square, path.join(dir, 'safe'), { only: ['android'] });
  const zone = r.warnings.find((w) => w.kind === 'safe-zone');
  assert.ok(zone, 'the corners of a full square reach past the 40% circle');
  assert.match(zone.detail, /Padding of \d+% on this target would keep it inside/, 'it says what padding would clear it');
  const ok = await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'safe2'), { only: ['android'] });
  assert.ok(!ok.warnings.some((w) => w.kind === 'safe-zone'));
});

test('a non-square PNG is centred with its shape kept', async () => {
  const wide = path.join(dir, 'wide.png');
  const rgba = Buffer.alloc(800 * 400 * 4);
  for (let i = 0; i < 800 * 400; i++) { rgba[i * 4] = 255; rgba[i * 4 + 3] = 255; }
  fs.writeFileSync(wide, png.encode(800, 400, rgba));
  const r = await engine.generate(wide, path.join(dir, 'wide-out'), { only: ['icon-32'] });
  assert.ok(r.warnings.some((w) => w.kind === 'not-square'));
  const f = path.join(dir, 'wide-out', 'icon-32.png');
  assert.equal(pixel(f, 16, 16)[3], 255);
  assert.equal(pixel(f, 16, 2)[3], 0, 'transparent above');
  assert.equal(pixel(f, 16, 29)[3], 0, 'and below');
});

test('shapes: a circle target is clear at the corners; a rounded one cuts them', async () => {
  const preset = plan.builtinPreset();
  preset.targets = [
    { id: 'circ', file: 'circ.png', format: 'png', size: 64, shape: 'circle', background: '#ff0000' },
    { id: 'rr', file: 'rr.png', format: 'png', size: 64, shape: 'rounded', radius: 0.25, background: '#00ff00' },
    { id: 'sq', file: 'sq.png', format: 'png', size: 64, background: '#0000ff', padding: 0.25 },
  ];
  const out = path.join(dir, 'shapes');
  await engine.generate(path.join(dir, 'logo.png'), out, { preset });
  assert.equal(pixel(path.join(out, 'circ.png'), 0, 0)[3], 0);
  assert.deepEqual(pixel(path.join(out, 'circ.png'), 32, 3), [255, 0, 0, pixel(path.join(out, 'circ.png'), 32, 3)[3]]);
  assert.equal(pixel(path.join(out, 'rr.png'), 0, 0)[3], 0);
  assert.equal(pixel(path.join(out, 'rr.png'), 32, 0)[3], 255);
  assert.deepEqual(pixel(path.join(out, 'sq.png'), 1, 1), [0, 0, 255, 255]);
});

test('a custom preset adds, edits and removes targets, and a rebuilt built-in matches the built-in', async () => {
  const preset = plan.builtinPreset();
  preset.targets = preset.targets.filter((t) => t.id !== 'icon-512');
  preset.targets.push({ id: 'big', file: 'big-logo.png', format: 'png', size: 300, shape: 'circle', background: '#112233' });
  const out = path.join(dir, 'custom');
  const r = await engine.generate(path.join(dir, 'logo.png'), out, { preset });
  assert.ok(!fs.existsSync(path.join(out, 'icon-512.png')));
  assert.equal(png.readHeader(fs.readFileSync(path.join(out, 'big-logo.png'))).width, 300);
  assert.ok(r.files >= 9);
  const a = await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'twin-a'), {});
  const file = path.join(dir, 'p.json');
  engine.savePreset(file, plan.validatePreset(plan.builtinPreset()).preset);
  const b = await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'twin-b'), { preset: await engine.loadPreset(file) });
  for (const o of a.outputs) assert.ok(fs.readFileSync(o.path).equals(fs.readFileSync(path.join(dir, 'twin-b', o.file))), `${o.file} the same from a saved preset`);
  assert.equal(a.files, b.files);
});

test('the same logo makes the same bytes twice', async () => {
  const a = await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'same-a'), {});
  await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'same-b'), {});
  for (const o of a.outputs) assert.ok(fs.readFileSync(o.path).equals(fs.readFileSync(path.join(dir, 'same-b', o.file))), o.file);
});

test('--dry-run names every file and writes nothing', async () => {
  const out = path.join(dir, 'dry');
  const r = await engine.generate(path.join(dir, 'logo.png'), out, { dryRun: true, sheet: true });
  assert.equal(r.dryRun, true);
  assert.ok(r.outputs.some((o) => o.file === 'preview.html'));
  assert.ok(r.outputs.every((o) => o.bytes === null));
  assert.equal(fs.existsSync(out), false);
});

test('progress events arrive in order and never go backwards', async () => {
  const events = [];
  await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'prog'), { onProgress: (e) => events.push(e), sheet: true });
  assert.ok(events.length > 5);
  assert.deepEqual([...new Set(events.map((e) => e.stage))], ['read', 'render', 'sheet', 'write'].filter((s) => events.some((e) => e.stage === s)));
  for (let i = 1; i < events.length; i++) assert.ok(events[i].fraction >= events[i - 1].fraction, `event ${i}`);
  assert.ok(events.at(-1).fraction >= 0.99);
});

test('preview gives one small PNG', async () => {
  const p = await engine.preview(path.join(dir, 'logo.png'), { size: 64, shape: 'circle', background: '#ff0000' });
  assert.deepEqual([p.width, p.height], [64, 64]);
  const d = png.decode(p.png);
  assert.equal(d.rgba[3], 0);
  await assert.rejects(engine.preview(path.join(dir, 'logo.png'), { size: 5 }), (e) => e.code === 'usage');
});

test('the sheet is one HTML file with every picture inside it and no script', async () => {
  const r = await engine.generate(path.join(dir, 'logo.png'), path.join(dir, 'sheeted'), { sheet: true });
  const html = fs.readFileSync(path.join(dir, 'sheeted', 'preview.html'), 'utf8');
  assert.match(html, /^<!DOCTYPE html>/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /(src|href)="(?!data:)/, 'nothing is fetched');
  for (const o of r.outputs.filter((x) => x.kind === 'image')) assert.ok(html.includes(o.file), o.file);
  for (const crop of engine.maskCrops) assert.ok(html.toLowerCase().includes(crop.id.replace('rounded', 'rounded square')) || html.includes('Rounded square'), crop.id);
  const again = await engine.sheet(r, { title: 'T' });
  assert.match(again, /<title>T: preview<\/title>/);
});

/* --- logos -------------------------------------------------------------- */

test('inspectLogo reads an SVG and a PNG, and says why it will not read anything else', async () => {
  const svg = path.join(dir, 'a.svg');
  fs.writeFileSync(svg, SVG);
  assert.deepEqual({ ...(await engine.inspectLogo(svg)), path: null, bytes: null }, { path: null, kind: 'svg', width: 64, height: 64, aspectWidth: 64, aspectHeight: 64, hasAlpha: true, bytes: null, warnings: [] });
  const info = await engine.inspectLogo(path.join(dir, 'logo.png'));
  assert.deepEqual([info.kind, info.width, info.height, info.hasAlpha], ['png', 1024, 1024, true]);
  const cases = [
    ['jpeg.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'not-a-logo', /JPEG/],
    ['text.txt', Buffer.from('hello'), 'not-a-logo', /not an SVG or a PNG/],
    ['nosize.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'), 'not-a-logo', /viewBox/],
    ['evil.svg', Buffer.from('<svg viewBox="0 0 1 1" onload="x()"/>'), 'svg-unsafe', /event handler/],
  ];
  for (const [name, bytes, code, message] of cases) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, bytes);
    await assert.rejects(engine.inspectLogo(f), (e) => e.code === code && message.test(e.message), name);
  }
  await assert.rejects(engine.inspectLogo(dir), (e) => e.code === 'not-a-logo');
  await assert.rejects(engine.inspectLogo(path.join(dir, 'gone.png')), (e) => e.code === 'unreadable');
});

test('a preset file that does not hold up is refused with its problems', async () => {
  const f = path.join(dir, 'bad.json');
  fs.writeFileSync(f, JSON.stringify({ targets: [{ id: 'x', file: 'x.png', format: 'png', size: 1 }] }));
  await assert.rejects(engine.loadPreset(f), (e) => e.code === 'bad-preset' && e.problems.length === 1 && /size/.test(e.message));
  fs.writeFileSync(f, '{nope');
  await assert.rejects(engine.loadPreset(f), (e) => e.code === 'bad-preset' && /JSON/.test(e.message));
  await assert.rejects(engine.loadPreset(path.join(dir, 'missing.json')), (e) => e.code === 'bad-preset');
});

/* --- SVG logos: drawn by resvg -------------------------------------- */

test('an SVG logo is drawn afresh at each size, and the SVG icon is the logo', async () => {
  const svg = path.join(dir, 'logo.svg');
  fs.writeFileSync(svg, SVG);
  const out = path.join(dir, 'from-svg');
  const r = await engine.generate(svg, out, {});
  assert.equal(r.failed.length, 0);
  for (const [file, size] of [['icon-16.png', 16], ['icon-32.png', 32], ['icon-48.png', 48], ['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
    const h = png.readHeader(fs.readFileSync(path.join(out, file)));
    assert.deepEqual([h.width, h.height], [size, size], file);
  }
  assert.deepEqual(pixel(path.join(out, 'icon-512.png'), 256, 256), [0xee, 0x55, 0x33, 255]);
  assert.deepEqual(pixel(path.join(out, 'icon-512.png'), 2, 2), [0x33, 0x66, 0x99, 255]);
  assert.deepEqual(pixel(path.join(out, 'icon-16.png'), 8, 8), [0xee, 0x55, 0x33, 255]);
  assert.equal(fs.readFileSync(path.join(out, 'favicon.svg'), 'utf8'), SVG, 'a plain SVG target is the logo, byte for byte');
  assert.deepEqual(png.readIco(fs.readFileSync(path.join(out, 'favicon.ico'))).map((p) => p.width), [16, 32, 48]);
});

test('the 16 pixel icon is drawn at 16 from the vector, not shrunk from 512', async () => {
  // A one pixel line: at 512 it is a hairline of 8 px, shrunk to 16 it is a faint smear; drawn at 16 with
  // crisp edges it is one solid pixel column.
  const svg = path.join(dir, 'line.svg');
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="7" y="0" width="1" height="16" fill="#000"/></svg>');
  const preset = plan.builtinPreset();
  preset.targets = [{ id: 'tiny', file: 'tiny.png', format: 'png', size: 16, hint: 'crisp' }, { id: 'soft', file: 'soft.png', format: 'png', size: 16 }];
  const out = path.join(dir, 'tiny');
  await engine.generate(svg, out, { preset });
  assert.deepEqual(pixel(path.join(out, 'tiny.png'), 7, 8), [0, 0, 0, 255]);
  assert.equal(pixel(path.join(out, 'tiny.png'), 6, 8)[3], 0);
  assert.deepEqual(pixel(path.join(out, 'soft.png'), 7, 8), [0, 0, 0, 255], 'a grid aligned line is solid either way');
});

test('--small-logo replaces the logo at 16 and only at 16', async () => {
  const big = path.join(dir, 'big.svg');
  const small = path.join(dir, 'small.svg');
  fs.writeFileSync(big, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>');
  fs.writeFileSync(small, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0000ff"/></svg>');
  const out = path.join(dir, 'smallmark');
  await engine.generate(big, out, { smallLogo: small, only: ['favicon', 'icon-16', 'icon-32'] });
  assert.deepEqual(pixel(path.join(out, 'icon-16.png'), 8, 8), [0, 0, 255, 255]);
  assert.deepEqual(pixel(path.join(out, 'icon-32.png'), 16, 16), [255, 0, 0, 255]);
  const entries = png.readIco(fs.readFileSync(path.join(out, 'favicon.ico')));
  assert.deepEqual([...png.decode(entries[0].png).rgba.subarray(0, 3)], [0, 0, 255]);
  assert.deepEqual([...png.decode(entries[1].png).rgba.subarray(0, 3)], [255, 0, 0]);
});

test('an SVG target with a shape and padding wraps the logo in an SVG of its own', async () => {
  const svg = path.join(dir, 'logo.svg');
  const preset = plan.builtinPreset();
  preset.targets = [{ id: 'round', file: 'round.svg', format: 'svg', size: 100, shape: 'circle', background: '#123456', padding: 0.2 }];
  const out = path.join(dir, 'wrapped');
  await engine.generate(svg, out, { preset });
  const text = fs.readFileSync(path.join(out, 'round.svg'), 'utf8');
  assert.match(text, /viewBox="0 0 100 100"/);
  assert.match(text, /fill="#123456"/);
  assert.equal(svgnotes.checkSvg(text).ok, true, 'what it writes is itself safe');
  assert.equal(plan.svgShape(text).aspectWidth, 100);
});

/** A small strict well-formedness check: balanced tags, quoted attributes, no attribute twice on one tag. */
function wellFormed(xml) {
  const stack = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let at = 0;
  let m;
  const body = xml.replace(/<\?xml[^>]*\?>/, '');
  while ((m = re.exec(body))) {
    if (/</.test(body.slice(at, m.index))) return `stray < before ${m.index}`;
    at = re.lastIndex;
    const names = [...m[3].matchAll(/([A-Za-z_][\w:.-]*)\s*=/g)].map((a) => a[1]);
    if (new Set(names).size !== names.length) return `duplicate attribute on <${m[2]}>: ${names.join(' ')}`;
    if (m[1]) { if (stack.pop() !== m[2]) return `unbalanced </${m[2]}>`; } else if (!m[4]) stack.push(m[2]);
  }
  if (/</.test(body.slice(at))) return 'a tag that does not parse';
  return stack.length ? `unclosed <${stack.pop()}>` : null;
}

test('a logo whose root already has x, y, width and height wraps into well-formed XML', async () => {
  const svg = path.join(dir, 'illustrator.svg');
  fs.writeFileSync(svg, '<?xml version="1.0" encoding="utf-8"?>\n<svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" width="64px" height="64px" viewBox="0 0 64 64" xml:space="preserve"><rect width="64" height="64" fill="#336699"/></svg>');
  const preset = plan.builtinPreset();
  preset.targets = [
    { id: 'round', file: 'round.svg', format: 'svg', size: 100, shape: 'circle', background: '#123456', padding: 0.2 },
    { id: 'sq', file: 'sq.svg', format: 'svg', size: 100, shape: 'square', background: '#123456', padding: 0.1 },
  ];
  const out = path.join(dir, 'illustrator-out');
  await engine.generate(svg, out, { preset });
  for (const name of ['round.svg', 'sq.svg']) {
    const text = fs.readFileSync(path.join(out, name), 'utf8');
    assert.equal(wellFormed(text), null, name);
    assert.match(text, /viewBox="0 0 64 64"/, 'the logo keeps its viewBox');
    assert.equal((text.match(/\sx="/g) || []).length, 1, 'one x, the one the wrapper places it with');
  }
  assert.equal(wellFormed('<svg x="1" x="2"></svg>') !== null, true, 'the check itself sees a duplicate');
});

test('the 16 pixel entry inside favicon.ico is drawn from the vector, the same as icon-16.png', async () => {
  const svg = path.join(dir, 'ico-vector.svg');
  fs.writeFileSync(svg, SVG);
  const out = path.join(dir, 'ico-vector-out');
  await engine.generate(svg, out, { only: ['favicon', 'icon-16'] });
  const pics = png.readIco(fs.readFileSync(path.join(out, 'favicon.ico')));
  const sixteen = pics.find((p) => p.width === 16);
  assert.ok(sixteen, 'a 16 pixel entry');
  const a = png.decode(sixteen.png);
  const b = png.decode(fs.readFileSync(path.join(out, 'icon-16.png')));
  assert.equal(a.width, 16);
  assert.ok(Buffer.from(a.rgba).equals(Buffer.from(b.rgba)), 'the ICO entry and icon-16.png are the same drawing');
});

/* --- the Mac icon, padding for all, the edge colour, the Windows sizes ---- */

const icns = require('../src/icns.cjs');
const { tilePng } = require('./helpers.cjs');

const TYPES = { icp4: 16, ic11: 32, icp5: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };

test('icns: written directly, every piece is a picture of its size and the file reads back', () => {
  const bySize = new Map(icns.SIZES.map((s) => [s, png.encode(s, s, Buffer.alloc(s * s * 4, 200))]));
  const file = icns.encode(bySize, { useIconutil: false });
  const pieces = icns.read(file);
  assert.deepEqual(pieces.map((p) => p.type).sort(), Object.keys(TYPES).sort());
  for (const p of pieces) assert.equal(png.readHeader(p.png).width, TYPES[p.type], p.type);
  assert.equal(file.readUInt32BE(4), file.length, 'the header says the true length');
  assert.throws(() => icns.read(file.subarray(0, file.length - 5)), /length|past|cut/);
  assert.throws(() => icns.read(Buffer.from('not an icns file at all')), /not an icns/);
});

test('icns: the system tool\'s file, when there is one, holds the same pictures', { skip: process.platform === 'darwin' && fs.existsSync('/usr/bin/iconutil') ? false : 'iconutil is only on a Mac' }, () => {
  const bySize = new Map(icns.SIZES.map((s) => [s, png.encode(s, s, Buffer.alloc(s * s * 4, 120))]));
  const made = icns.writeWithIconutil(bySize);
  assert.ok(made, 'iconutil gave a file');
  const pieces = icns.read(made).filter((p) => p.png);
  const widths = pieces.map((p) => png.readHeader(p.png).width);
  for (const s of [32, 64, 128, 256, 512, 1024]) assert.ok(widths.includes(s), `a ${s} pixel picture`);
});

test('app.icns from a run: a Mac icon file whose pieces parse, drawn at each size, rounded like the app PNGs', async () => {
  const logo = path.join(dir, 'mac-logo.png');
  fs.writeFileSync(logo, discPng(1024));
  for (const [name, env] of [['direct', '1'], ['system', '0']]) {
    process.env.JUSTICONS_NO_ICONUTIL = env;
    const out = path.join(dir, `icns-${name}`);
    const r = await engine.generate(logo, out, { only: ['app-icns'], rasteriser: () => { throw new Error('no renderer for a PNG'); } });
    assert.equal(r.failed.length, 0);
    assert.deepEqual(listing(out), ['app.icns']);
    const pieces = icns.read(fs.readFileSync(path.join(out, 'app.icns'))).filter((p) => p.png);
    const widths = pieces.map((p) => png.readHeader(p.png).width).sort((a, b) => a - b);
    for (const s of [32, 64, 128, 256, 512, 1024]) assert.ok(widths.includes(s), `${name}: a ${s} pixel picture`);
    const big = pieces.find((p) => png.readHeader(p.png).width === 1024);
    const d = png.decode(big.png);
    assert.equal(d.rgba[3], 0, 'the corner is cut: a rounded app tile');
    assert.equal(d.rgba[(512 * 1024 + 512) * 4 + 3], 255, 'the middle is the logo');
  }
  delete process.env.JUSTICONS_NO_ICONUTIL;
});

test('app.ico carries 20 and 40 as well as the usual sizes', async () => {
  const logo = path.join(dir, 'ico-logo.png');
  fs.writeFileSync(logo, discPng(1024));
  const out = path.join(dir, 'ico-sizes');
  await engine.generate(logo, out, { only: ['app-ico'] });
  assert.deepEqual(png.readIco(fs.readFileSync(path.join(out, 'app.ico'))).map((p) => p.width), [16, 20, 24, 32, 40, 48, 64, 128, 256]);
});

test('edgeColour: a tile with a margin has one, a mark on a clear page has none, a blank has none', () => {
  const tile = png.decode(tilePng(256));
  assert.equal(raster.edgeColour(tile), '#336699');
  const disc = png.decode(discPng(256));
  assert.equal(raster.edgeColour(disc), null, 'a disc of paint on a clear page is a mark, not a tile');
  const blank = { width: 64, height: 64, rgba: Buffer.alloc(64 * 64 * 4) };
  assert.equal(raster.edgeColour(blank), null);
  const full = { width: 64, height: 64, rgba: Buffer.alloc(64 * 64 * 4, 255) };
  assert.equal(raster.edgeColour(full), null, 'one plain colour is the whole logo, not a tile with something on it');
  for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) full.rgba.fill(0x40, (y * 64 + x) * 4, (y * 64 + x) * 4 + 3);
  assert.equal(raster.edgeColour(full), '#ffffff', 'a picture solid to its edge, with something on it, has its own colour at it');
  const circle = png.decode(tilePng(256, { radius: 0.5 }));
  assert.equal(raster.edgeColour(circle), '#336699', 'a round tile too');
});

test('a logo that is a tile: the Apple and maskable backgrounds take its edge colour, not white', async () => {
  const logo = path.join(dir, 'tile.png');
  fs.writeFileSync(logo, tilePng(512));
  const out = path.join(dir, 'tile-out');
  await engine.generate(logo, out, { only: ['apple-touch-icon', 'icon-maskable-512'] });
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 0, 0), [0x33, 0x66, 0x99, 255], 'no white corner');
  assert.deepEqual(pixel(path.join(out, 'icon-maskable-512.png'), 2, 2), [0x33, 0x66, 0x99, 255]);
  const named = path.join(dir, 'tile-named');
  await engine.generate(logo, named, { only: ['apple-touch-icon'], background: '#102030' });
  assert.deepEqual(pixel(path.join(named, 'apple-touch-icon.png'), 0, 0), [0x10, 0x20, 0x30, 255], 'a colour named still wins');
});

const near = (got, want, message) => assert.ok(want.every((v, i) => Math.abs(got[i] - v) <= 12), `${message}: ${got.join(',')} is not near ${want.join(',')}`);

test('a gradient tile has no single edge colour, so its own edge is stretched out: no white corners', async () => {
  const logo = path.join(dir, 'gradient.png');
  fs.writeFileSync(logo, gradientPng(512));
  assert.equal(await engine.logoEdge(logo), null);
  const out = path.join(dir, 'gradient-out');
  await engine.generate(logo, out, { only: ['apple-touch-icon', 'icon-maskable-512'] });
  const top = [0x20, 0x40, 0xc0];
  const bottom = [0xc0, 0x40, 0x20];
  for (const [file, last] of [['apple-touch-icon.png', 179], ['icon-maskable-512.png', 511]]) {
    const at = (x, y) => pixel(path.join(out, file), x, y);
    near(at(0, 0), top, `${file} top left`);
    near(at(last, 0), top, `${file} top right`);
    near(at(0, last), bottom, `${file} bottom left`);
    near(at(last, last), bottom, `${file} bottom right`);
    assert.equal(png.readHeader(fs.readFileSync(path.join(out, file))).colorType, 2, 'solid, no alpha');
  }
  const named = path.join(dir, 'gradient-named');
  await engine.generate(logo, named, { only: ['apple-touch-icon'], background: '#102030' });
  assert.deepEqual(pixel(path.join(named, 'apple-touch-icon.png'), 0, 0), [0x10, 0x20, 0x30, 255], 'a colour named wins');
});

test('a tile with sides of different colours is stretched too, and so is a round gradient tile', async () => {
  const half = png.decode(gradientPng(512));
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const o = (y * 512 + x) * 4;
      if (half.rgba[o + 3] && Math.hypot(x - 256, y - 256) > 100) half.rgba.set(x < 256 ? [0, 160, 0] : [0, 0, 160], o);
    }
  }
  const logo = path.join(dir, 'halves.png');
  fs.writeFileSync(logo, png.encode(512, 512, half.rgba));
  assert.equal(await engine.logoEdge(logo), null);
  const out = path.join(dir, 'halves-out');
  await engine.generate(logo, out, { only: ['icon-maskable-512'] });
  near(pixel(path.join(out, 'icon-maskable-512.png'), 2, 256), [0, 160, 0], 'left');
  near(pixel(path.join(out, 'icon-maskable-512.png'), 509, 256), [0, 0, 160], 'right');

  const round = path.join(dir, 'round.png');
  fs.writeFileSync(round, gradientPng(512, { radius: 0.5 }));
  const ro = path.join(dir, 'round-out');
  await engine.generate(round, ro, { only: ['apple-touch-icon'] });
  assert.notDeepEqual(pixel(path.join(ro, 'apple-touch-icon.png'), 0, 0), [255, 255, 255, 255]);
  assert.notDeepEqual(pixel(path.join(ro, 'apple-touch-icon.png'), 179, 179), [255, 255, 255, 255]);
});

test('a bare mark on a clear page still gets the site background', async () => {
  const logo = path.join(dir, 'mark.png');
  fs.writeFileSync(logo, discPng(512));
  const out = path.join(dir, 'mark-out');
  await engine.generate(logo, out, { only: ['apple-touch-icon', 'icon-maskable-512'] });
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(pixel(path.join(out, 'icon-maskable-512.png'), 2, 2), [255, 255, 255, 255]);
});

test('a rounded tile with a mark reaching 95% of its width keeps every mark pixel in the Apple touch icon', async () => {
  const ink = [255, 255, 0, 255];
  // A rounded tile with a wide bar on it, as a wordmark is, and a clear margin of `tile` around it.
  const barred = (size, tile) => {
    const d = png.decode(tilePng(size, { tile }));
    const half = Math.round(size * tile * 0.475);
    for (let y = Math.round(size * 0.45); y < Math.round(size * 0.55); y++) {
      for (let x = size / 2 - half; x < size / 2 + half; x++) d.rgba.set(ink, (y * size + x) * 4);
    }
    return { bytes: png.encode(size, size, d.rgba), rgba: d.rgba };
  };
  for (const radius of ['full', 'margin']) {
    const tile = radius === 'full' ? 1 : 0.8;
    const source = barred(radius === 'full' ? 180 : 512, tile);
    const logo = path.join(dir, `bar-${radius}.png`);
    fs.writeFileSync(logo, source.bytes);
    const out = path.join(dir, `bar-${radius}-out`);
    await engine.generate(logo, out, { only: ['apple-touch-icon'] });
    const bytes = fs.readFileSync(path.join(out, 'apple-touch-icon.png'));
    assert.equal(png.readHeader(bytes).colorType, 2, 'no transparent pixel');
    const got = png.decode(bytes);
    const isInk = (x, y) => got.rgba[(y * 180 + x) * 4] > 240 && got.rgba[(y * 180 + x) * 4 + 2] < 20;
    if (tile === 1) {
      // At its own size: every pixel of the mark is where it was.
      for (let i = 0; i < 180 * 180; i++) {
        if (source.rgba[i * 4] === 255 && source.rgba[i * 4 + 2] === 0) assert.ok(isInk(i % 180, Math.floor(i / 180)), `mark pixel ${i % 180},${Math.floor(i / 180)} is gone`);
      }
    } else {
      // Its margin gone, the bar still ends 2.5% in from each side, both ends whole.
      assert.ok(isInk(6, 90) && isInk(173, 90), 'the ends of the mark are there');
      assert.ok(!isInk(2, 90) && !isInk(177, 90), 'and stop short of the edge, as on the tile');
    }
    assert.deepEqual([...got.rgba.subarray(0, 3)], [0x33, 0x66, 0x99], 'the corner is filled from the tile');
  }
});

test('the corners of a gently shaded tile continue the tile beside them in the Apple touch icon', async () => {
  const shaded = (stops, margin) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">${stops.map(([at, c]) => `<stop offset="${at}" stop-color="${c}"/>`).join('')}</linearGradient></defs><rect x="${margin}" y="${margin}" width="${100 - 2 * margin}" height="${100 - 2 * margin}" rx="${22 - margin / 5}" fill="url(#g)"/><circle cx="50" cy="50" r="18" fill="#ffffff"/></svg>`;
  const cases = {
    even: [[0, '#5080c0'], [1, '#285898']],
    // Level across the middle and shaded at the two ends: near enough one colour to have an edge
    // colour, which would sit some twenty levels off the tile at the corners.
    ends: [[0, '#5890d0'], [0.3, '#4478b8'], [0.7, '#4478b8'], [1, '#3060a0']],
  };
  for (const [name, stops] of Object.entries(cases)) {
    for (const margin of [0, 10]) {
      const logo = path.join(dir, `gentle-${name}-${margin}.svg`);
      fs.writeFileSync(logo, shaded(stops, margin));
      if (name === 'ends') assert.notEqual(await engine.logoEdge(logo), null, 'counted as one edge colour');
      const out = path.join(dir, `gentle-${name}-${margin}-out`);
      await engine.generate(logo, out, { only: ['apple-touch-icon'] });
      const d = png.decode(fs.readFileSync(path.join(out, 'apple-touch-icon.png')));
      const at = (x, y) => [...d.rgba.subarray((y * 180 + x) * 4, (y * 180 + x) * 4 + 3)];
      // The shading runs top to bottom, so a corner pixel should match the tile in the middle of its row.
      for (let y = 0; y < 14; y++) {
        for (const row of [y, 179 - y]) {
          for (let x = 0; x < 14; x++) {
            for (const col of [x, 179 - x]) {
              const want = at(90, row);
              assert.ok(at(col, row).every((v, i) => Math.abs(v - want[i]) <= 4), `${name}, margin ${margin}: ${col},${row} is ${at(col, row)}, beside ${want}`);
            }
          }
        }
      }
    }
  }
});

test('a rounded tile fills the Apple touch icon edge to edge; the maskable icon keeps its space', async () => {
  const logo = path.join(dir, 'fill.png');
  fs.writeFileSync(logo, tilePng(512));
  const out = path.join(dir, 'fill-out');
  await engine.generate(logo, out, { only: ['apple-touch-icon', 'icon-maskable-512'] });
  // The white disc is 0.18 of the picture from the centre: 32 px of 180 as it was, about 40 once the tile fills the square.
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 90 + 38, 90), [255, 255, 255, 255], 'the tile is drawn bigger');
  assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 90 + 48, 90), [0x33, 0x66, 0x99, 255]);
  // 0.18 of 410 px (the maskable's inner box) is 74.
  assert.deepEqual(pixel(path.join(out, 'icon-maskable-512.png'), 256 + 80, 256), [0x33, 0x66, 0x99, 255], 'the maskable is not scaled up');

  const svg = path.join(dir, 'fill.svg');
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2040c0"/><stop offset="1" stop-color="#c04020"/></linearGradient></defs><rect x="10" y="10" width="80" height="80" rx="18" fill="url(#g)"/><circle cx="50" cy="50" r="18" fill="#ffffff"/></svg>');
  const so = path.join(dir, 'fill-svg-out');
  await engine.generate(svg, so, { only: ['apple-touch-icon'] });
  assert.deepEqual(pixel(path.join(so, 'apple-touch-icon.png'), 90 + 38, 90), [255, 255, 255, 255]);
  near(pixel(path.join(so, 'apple-touch-icon.png'), 0, 0), [0x2c, 0x40, 0xb4], 'the corner is the tile itself');
});

test('padding 0: the logo goes edge to edge, with no shape cut and no background, on every target', async () => {
  const logo = path.join(dir, 'tile-asis.png');
  fs.writeFileSync(logo, tilePng(512, { tile: 0.8 }));
  const out = path.join(dir, 'asis');
  await engine.generate(logo, out, { only: ['icon-512', 'app-icon-512', 'app-icns', 'apple-touch-icon'], padding: 0 });
  const plain = png.decode(fs.readFileSync(path.join(out, 'icon-512.png')));
  const source = png.decode(tilePng(512, { tile: 0.8 }));
  assert.deepEqual([...plain.rgba], [...source.rgba], 'at its own size the icon is the logo, every pixel');
  const app = png.decode(fs.readFileSync(path.join(out, 'app-icon-512.png')));
  assert.deepEqual([...app.rgba], [...source.rgba], 'the app icon too: no rounding, no padding added');
  assert.equal(app.rgba[3], 0, 'the clear margin of the logo stays clear');
  const big = icns.read(fs.readFileSync(path.join(out, 'app.icns'))).filter((p) => p.png).map((p) => png.decode(p.png)).find((d) => d.width === 512);
  assert.equal(big.rgba[(256 * 512 + 256) * 4 + 3], 255);
  assert.equal(big.rgba[3], 0);
  // the logo's tile reaches 0.1 of the way in, in whole pixels, with nothing added round it
  const edgeX = (img) => { for (let x = 0; x < img.width; x++) if (img.rgba[(256 * img.width + x) * 4 + 3] === 255) return x; return -1; };
  assert.equal(edgeX(app), edgeX(source));
  const apple = png.decode(fs.readFileSync(path.join(out, 'apple-touch-icon.png')));
  assert.deepEqual([...apple.rgba.subarray(0, 3)], [0x33, 0x66, 0x99], 'a solid icon on its tile colour');
});

test('padding for every target: a number is used by all, and is checked', async () => {
  const logo = path.join(dir, 'pad-logo.png');
  fs.writeFileSync(logo, tilePng(512, { tile: 1, radius: 0 }));
  const out = path.join(dir, 'pad-out');
  await engine.generate(logo, out, { only: ['icon-512'], padding: 0.25 });
  const d = png.decode(fs.readFileSync(path.join(out, 'icon-512.png')));
  assert.equal(d.rgba[(100 * 512 + 100) * 4 + 3], 0, 'a quarter of space round it');
  assert.equal(d.rgba[(256 * 512 + 256) * 4 + 3], 255);
  await assert.rejects(engine.generate(logo, path.join(dir, 'pad-bad'), { only: ['icon-512'], padding: 0.5 }), /--padding has to be a number from 0 to 0.3/);
  await assert.rejects(engine.generate(logo, path.join(dir, 'pad-bad'), { only: ['icon-512'], padding: -1 }), /--padding/);
});

test('an SVG tile: drawn once for its edge colour, so a rounded tile gets no white corner', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" rx="18" fill="#2f9e6e"/><circle cx="50" cy="50" r="18" fill="#ffffff"/></svg>';
  const logo = path.join(dir, 'tile.svg');
  fs.writeFileSync(logo, svg);
  const out = path.join(dir, 'tile-svg');
  const r = await engine.generate(logo, out, { only: ['apple-touch-icon', 'icon-512'], padding: 0 });
  assert.equal(r.failed.length, 0);
  const [r0, g0, b0] = pixel(path.join(out, 'apple-touch-icon.png'), 0, 0);
  assert.ok(Math.abs(r0 - 0x2f) < 3 && Math.abs(g0 - 0x9e) < 3 && Math.abs(b0 - 0x6e) < 3, 'the corner is the tile colour');
  assert.equal(pixel(path.join(out, 'icon-512.png'), 0, 0)[3], 0, 'the logo\'s own margin stays clear');
  assert.equal(await engine.logoEdge(logo), '#2f9e6e');
});

test('a logo with no visible pixel is found, and one with something in it is not', async () => {
  const blank = path.join(dir, 'blank.png');
  fs.writeFileSync(blank, png.encode(8, 8, Buffer.alloc(8 * 8 * 4)));
  assert.equal((await engine.logoLook(blank)).blank, true);
  const disc = path.join(dir, 'disc-look.png');
  fs.writeFileSync(disc, discPng(600));
  assert.equal((await engine.logoLook(disc)).blank, false);
});

test('a finished icon cropped by a round mask is told as a fact, with no padding to try', async () => {
  const logo = path.join(dir, 'edge-to-edge.png');
  const square = Buffer.alloc(600 * 600 * 4, 255);   // a solid square, corner to corner
  fs.writeFileSync(logo, png.encode(600, 600, square));
  const asIs = await engine.generate(logo, path.join(dir, 'safe-as-is'), { only: ['icon-maskable-512'], padding: 0 });
  const warn = asIs.warnings.find((w) => w.kind === 'safe-zone');
  assert.ok(warn, 'a disc to the edge reaches outside the safe circle');
  assert.doesNotMatch(warn.detail, /Padding of/);
  assert.match(warn.detail, /crops icons to a circle/);
  const padded = await engine.generate(logo, path.join(dir, 'safe-padded'), { only: ['icon-maskable-512'], padding: 0.01 });
  const other = padded.warnings.find((w) => w.kind === 'safe-zone');
  assert.ok(other && /Padding of/.test(other.detail));
});

/* --- a folder of logos, and several logos in one run ---------------------- */

const UNSAFE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><script>alert(1)</script><rect width="8" height="8"/></svg>';

function logoFolder(name, files) {
  const d = path.join(dir, name);
  fs.mkdirSync(d, { recursive: true });
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(d, file), data);
  return d;
}

test('listLogos reads a folder: each SVG and PNG with its kind and size, the unsafe one marked with its reason, nothing below the top level', () => {
  const d = logoFolder('list', { 'b.png': discPng(300), 'a.svg': SVG, 'bad.svg': UNSAFE_SVG, 'notes.txt': 'x', 'fake.png': 'not a png', '.hid.png': discPng(8) });
  fs.mkdirSync(path.join(d, 'sub'));
  fs.writeFileSync(path.join(d, 'sub', 'deep.png'), discPng(64));
  const got = engine.listLogos(d);
  assert.deepEqual(got.logos.map((l) => l.name), ['a.svg', 'b.png', 'bad.svg', 'fake.png']);
  const [a, b, bad, fake] = got.logos;
  assert.deepEqual([a.ok, a.kind, a.width, a.height], [true, 'svg', 64, 64]);
  assert.deepEqual([b.ok, b.kind, b.width, b.height], [true, 'png', 300, 300]);
  assert.equal(a.path, path.join(d, 'a.svg'));
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /bad\.svg was not read/);
  assert.equal(bad.code, 'svg-unsafe');
  assert.equal(fake.ok, false);
  assert.equal(got.usable.length, 2);
  assert.throws(() => engine.listLogos(path.join(d, 'a.svg')), /not a folder|is a file/i);
});

test('outFolders gives each logo its own "<name> (icons)" folder beside it, and never the same one twice', () => {
  const d = logoFolder('names', { 'a.png': discPng(64), 'a.svg': SVG, 'b.png': discPng(64) });
  fs.mkdirSync(path.join(d, 'b (icons)'));
  const got = engine.outFolders([path.join(d, 'a.png'), path.join(d, 'a.svg'), path.join(d, 'b.png')]);
  assert.deepEqual(got.map((p) => path.basename(p)), ['a (icons)', 'a (icons) 2', 'b (icons) 2']);
  assert.ok(got.every((p) => path.dirname(p) === d));
  const into = engine.outFolders([path.join(d, 'a.png'), path.join(d, 'b.png')], { outputFor: (name) => path.join(dir, 'flow', name) });
  assert.deepEqual(into, [path.join(dir, 'flow', 'a (icons)'), path.join(dir, 'flow', 'b (icons)')]);
});

test('several logos make several folders in one run, one progress, grouped results', async () => {
  const d = logoFolder('many', { 'one.png': discPng(200), 'two.png': discPng(300, [0x33, 0x99, 0x66]), 'three.png': discPng(256) });
  const files = ['one.png', 'two.png', 'three.png'].map((n) => path.join(d, n));
  const seen = [];
  const got = await engine.generateMany(files, { only: ['icon-32', 'icon-192'], onProgress: (p) => seen.push(p) });
  assert.equal(got.logos.length, 3);
  assert.deepEqual(got.logos.map((l) => path.basename(l.folder)), ['one (icons)', 'two (icons)', 'three (icons)']);
  for (const l of got.logos) {
    assert.deepEqual(listing(l.folder), ['head.html', 'icon-192.png', 'icon-32.png', 'site.webmanifest']);
    assert.equal(path.dirname(l.folder), d);
  }
  assert.equal(got.files, got.logos.reduce((n, l) => n + l.files, 0));
  assert.equal(got.bytes, got.logos.reduce((n, l) => n + l.bytes, 0));
  assert.deepEqual(got.logos.map((l) => l.name), ['one.png', 'two.png', 'three.png']);
  // One progress across the whole run: it never goes back, and ends at the top; each report says which logo.
  const fractions = seen.map((p) => p.fraction);
  assert.ok(fractions.every((f, i) => i === 0 || f >= fractions[i - 1] - 1e-9), 'progress went backwards: ' + fractions.join(','));
  assert.ok(fractions[fractions.length - 1] > 0.95);
  assert.ok(seen.some((p) => p.logo === 'two.png' && p.index === 1 && p.count === 3));
  // The logo with a different colour really gave a different file.
  assert.notDeepEqual(pixel(path.join(got.logos[0].folder, 'icon-192.png'), 96, 96), pixel(path.join(got.logos[1].folder, 'icon-192.png'), 96, 96));
});

test('several logos with the same name make folders that do not meet, and a flow folder is honoured', async () => {
  const d = logoFolder('same', { 'a.png': discPng(128) });
  fs.copyFileSync(path.join(d, 'a.png'), path.join(d, 'b.png'));
  const flow = path.join(dir, 'flow2');
  const got = await engine.generateMany([path.join(d, 'a.png'), path.join(d, 'b.png')], { only: ['icon-32'], outputFor: (name) => { let n = 1; let p; do { p = path.join(flow, n === 1 ? name : `${name} ${n}`); n++; } while (fs.existsSync(p)); return p; } });
  assert.deepEqual(got.logos.map((l) => path.basename(l.folder)), ['a (icons)', 'b (icons)']);
  assert.ok(got.logos.every((l) => path.dirname(l.folder) === flow));
  assert.deepEqual(fs.readdirSync(d).sort(), ['a.png', 'b.png'], 'nothing beside the logos in a flow');
});

test('an unsafe logo among several refuses the whole run before anything is written', async () => {
  const d = logoFolder('unsafe', { 'good.png': discPng(128), 'bad.svg': UNSAFE_SVG });
  await assert.rejects(engine.generateMany([path.join(d, 'good.png'), path.join(d, 'bad.svg')], {}), (err) => err.code === 'svg-unsafe' && /bad\.svg/.test(err.message));
  assert.deepEqual(fs.readdirSync(d).sort(), ['bad.svg', 'good.png']);
});

test('stopping a run of several keeps the finished folders, and a failure on a later one takes back only what was made', async () => {
  const d = logoFolder('stop', { 'a.png': discPng(128), 'b.png': discPng(128), 'c.png': discPng(128) });
  const files = ['a.png', 'b.png', 'c.png'].map((n) => path.join(d, n));
  const ctl = engine.control();
  const stop = { ctl, onProgress: (p) => { if (p.logo === 'b.png') { fs.writeFileSync(path.join(d, 'a (icons)', 'mine.txt'), 'mine'); ctl.cancel(); } } };
  await assert.rejects(engine.generateMany(files, stop), (err) => err.code === 'cancelled' && err.made.length === 1);
  assert.deepEqual(fs.readdirSync(d).sort(), ['a (icons)', 'a.png', 'b.png', 'c.png']);
  assert.ok(listing(path.join(d, 'a (icons)')).includes('icon-32.png') && listing(path.join(d, 'a (icons)')).includes('mine.txt'));
  fs.rmSync(path.join(d, 'a (icons)'), { recursive: true });
  // A later logo's folder is taken by a file that would be written: the run stops, and the first folder is taken back.
  fs.mkdirSync(path.join(d, 'c (icons)'));
  fs.writeFileSync(path.join(d, 'c (icons)', 'icon-32.png'), 'mine');
  await assert.rejects(engine.generateMany(files, { only: ['icon-32'], outputFor: (name) => path.join(d, name) }), (err) => err.code === 'exists');
  assert.deepEqual(fs.readdirSync(d).sort(), ['a.png', 'b.png', 'c (icons)', 'c.png']);
  assert.equal(fs.readFileSync(path.join(d, 'c (icons)', 'icon-32.png'), 'utf8'), 'mine');
  // A file the person put in a folder this run made is not the run's to remove.
  const add = { only: ['icon-32'], outputFor: (name) => path.join(d, name), onProgress: (p) => { if (p.logo === 'b.png') fs.writeFileSync(path.join(d, 'a (icons)', 'mine.txt'), 'mine'); } };
  await assert.rejects(engine.generateMany(files, add), (err) => err.code === 'exists');
  assert.deepEqual(listing(path.join(d, 'a (icons)')), ['mine.txt']);
});

test('several logos, SVG among them, drawn in one run', async () => {
  const d = logoFolder('mixed', { 'x.svg': SVG, 'y.png': discPng(300) });
  const got = await engine.generateMany([path.join(d, 'x.svg'), path.join(d, 'y.png')], { only: ['icon-32', 'favicon-svg'] });
  assert.deepEqual(listing(got.logos[0].folder), ['favicon.svg', 'head.html', 'icon-32.png']);
  assert.ok(fs.existsSync(path.join(got.logos[1].folder, 'icon-32.png')));
});

test('outFolders compares names without regard to case, so Mark.svg and mark.png never share a folder', () => {
  const d = path.join(dir, 'case-pair');
  fs.mkdirSync(d, { recursive: true });
  const got = engine.outFolders([path.join(d, 'Mark.svg'), path.join(d, 'mark.png')]).map((f) => path.basename(f));
  assert.deepEqual(got, ['Mark (icons)', 'mark (icons) 2']);
  // A folder already there under another case counts as taken too, on every platform.
  fs.mkdirSync(path.join(d, 'Logo (icons)'));
  const next = engine.outFolders([path.join(d, 'logo.png')]).map((f) => path.basename(f));
  assert.deepEqual(next, ['logo (icons) 2']);
  const flow = engine.outFolders([path.join(d, 'Mark.svg'), path.join(d, 'mark.png')], { outputFor: (name) => path.join(d, 'flow', name) }).map((f) => path.basename(f));
  assert.deepEqual(flow, ['Mark (icons)', 'mark (icons) 2']);
});

test('a rasteriser that cannot run fails the logo cleanly and writes nothing', async () => {
  const svg = path.join(dir, 'norun.svg');
  fs.writeFileSync(svg, SVG);
  const out = path.join(dir, 'norun-out');
  const broken = Object.assign(async () => { throw new Error('spawn EACCES'); }, { batch: async () => { throw new Error('spawn EACCES'); } });
  await assert.rejects(engine.generate(svg, out, { rasteriser: broken }), (e) => e.code === 'failed' && !/Electron/.test(e.message) && /could not be drawn/.test(e.message));
  assert.equal(fs.existsSync(out), false);
});

test('a failure part way through several logos says which logo\'s folder failed', async () => {
  const d = logoFolder('failwhich', { 'a.png': discPng(64), 'b.png': discPng(64) });
  const blocker = path.join(d, 'blocker');
  fs.writeFileSync(blocker, 'a file where a folder should go');
  const folders = [path.join(d, 'a (icons)'), path.join(blocker, 'b (icons)')];
  await assert.rejects(
    engine.generateMany([path.join(d, 'a.png'), path.join(d, 'b.png')], { folders, only: ['icon-32'] }),
    (e) => e.failedFolder === folders[1],
  );
  assert.equal(fs.existsSync(folders[0]), false, 'the first logo is taken back');
});

test('a logo that draws nothing visible fails whole: a plain sentence, nothing written', async () => {
  const d = logoFolder('blankdraw', {
    'empty.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>',
    'missing.svg': '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64"><use xlink:href="#nope"/></svg>',
    'clear.png': png.encode(8, 8, Buffer.alloc(8 * 8 * 4)),
  });
  for (const name of ['empty.svg', 'missing.svg', 'clear.png']) {
    const out = path.join(d, `${name} out`);
    await assert.rejects(engine.generate(path.join(d, name), out, { only: ['icon-32'] }), (e) => e.code === 'failed' && e.message === 'The logo draws nothing visible, so no icons were made.', name);
    assert.equal(fs.existsSync(out), false, `${name}: nothing written`);
  }
});

test('a later logo failing in a batch restores what --replace overwrote and removes only what the run made', async () => {
  const d = logoFolder('rollreplace', { 'a.png': discPng(64), 'b.png': discPng(64) });
  const mine = path.join(d, 'a (icons)');
  fs.mkdirSync(mine);
  const theirs = Buffer.from('the user\'s own file');
  fs.writeFileSync(path.join(mine, 'icon-32.png'), theirs);
  fs.writeFileSync(path.join(mine, 'unrelated.txt'), 'keep');
  const blocker = path.join(d, 'blocker');
  fs.writeFileSync(blocker, 'a file where a folder should go');
  const folders = [mine, path.join(blocker, 'b (icons)')];
  await assert.rejects(engine.generateMany([path.join(d, 'a.png'), path.join(d, 'b.png')], { folders, only: ['icon-32', 'icon-48'], replace: true }));
  assert.deepEqual(fs.readFileSync(path.join(mine, 'icon-32.png')), theirs, 'the replaced file is back exactly');
  assert.equal(fs.existsSync(path.join(mine, 'icon-48.png')), false, 'a file the run created is gone');
  assert.equal(fs.readFileSync(path.join(mine, 'unrelated.txt'), 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(mine).sort(), ['icon-32.png', 'unrelated.txt'], 'no backup left behind');
});

test('a batch that succeeds with --replace leaves no backups', async () => {
  const d = logoFolder('rollok', { 'a.png': discPng(64) });
  const mine = path.join(d, 'a (icons)');
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mine, 'icon-32.png'), 'old');
  await engine.generateMany([path.join(d, 'a.png')], { folders: [mine], only: ['icon-32'], replace: true });
  assert.notEqual(fs.readFileSync(path.join(mine, 'icon-32.png'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(mine), ['icon-32.png']);
});

test('output folder names are the same folder whether composed or decomposed, and whatever the case', () => {
  const d = logoFolder('nfc', {});
  const composed = path.join(d, 'caf\u00e9.svg');
  const decomposed = path.join(d, 'cafe\u0301.svg');
  const [a, b] = engine.outFolders([composed, decomposed]);
  assert.notEqual(a.normalize('NFC').toLowerCase(), b.normalize('NFC').toLowerCase(), 'two logos never get one folder');
  const upper = path.join(d, 'CAF\u00c9.svg');
  const [c, e] = engine.outFolders([composed, upper]);
  assert.notEqual(c.normalize('NFC').toLowerCase(), e.normalize('NFC').toLowerCase());
  // A folder already there under the other form of the name is taken.
  fs.mkdirSync(path.join(d, 'cafe\u0301 (icons)'));
  const [f] = engine.outFolders([path.join(d, 'caf\u00e9.svg')]);
  assert.match(path.basename(f).normalize('NFC'), /^caf\u00e9 \(icons\) 2$/);
  assert.equal(engine.existsAnyCase(path.join(d, 'caf\u00e9 (icons)')), true);
});

test('a simpler mark the drawer cannot draw fails whole, naming it, with nothing written', async () => {
  const d = logoFolder('brokensmall', {
    'big.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>',
    'small.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#00ff00"/></svg>',
  });
  const out = path.join(d, 'out');
  const real = require('../src/rasteriser.cjs').defaultRasteriser();
  const rasteriser = async (job) => (job.svg.includes('#00ff00') ? (() => { throw new Error('drawer broke'); })() : real(job));
  await assert.rejects(engine.generate(path.join(d, 'big.svg'), out, { smallLogo: path.join(d, 'small.svg'), only: ['icon-16', 'icon-32'], rasteriser }),
    (e) => e.code === 'failed' && e.message === 'small.svg could not be drawn.');
  assert.equal(fs.existsSync(out), false, 'nothing written');
});

test('a simpler mark that draws nothing visible fails whole, and says it is the simpler mark', async () => {
  const d = logoFolder('blanksmall', {
    'big.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>',
    'empty.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>',
    'clear.png': png.encode(8, 8, Buffer.alloc(8 * 8 * 4)),
  });
  for (const name of ['empty.svg', 'clear.png']) {
    const out = path.join(d, `${name} out`);
    await assert.rejects(engine.generate(path.join(d, 'big.svg'), out, { smallLogo: path.join(d, name), only: ['icon-16', 'icon-32'] }),
      (e) => e.code === 'failed' && e.message === 'The simpler mark draws nothing visible, so no icons were made.', name);
    assert.equal(fs.existsSync(out), false, `${name}: nothing written`);
  }
});

test('a white or very pale logo is found in the icons it can hardly be seen in', async () => {
  const circle = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
  const d = logoFolder('pale', {
    'white.svg': circle('<circle cx="50" cy="50" r="40" fill="#fff"/>'),
    'pale.svg': circle('<circle cx="50" cy="50" r="40" fill="#f4f4f4"/>'),
    'dot.svg': circle('<circle cx="50" cy="50" r="40" fill="#fff"/><circle cx="50" cy="50" r="5" fill="#d00"/>'),
    'edge.svg': circle('<circle cx="50" cy="50" r="40" fill="#fff" stroke="#bbb" stroke-width="1"/>'),
    'mark.svg': SVG,
    'tile.png': tilePng(256),
  });
  const only = ['icon-192', 'apple-touch-icon', 'favicon-svg'];
  const run = (name, out, opts = {}) => engine.generate(path.join(d, name), path.join(d, out), { only, ...opts });
  for (const name of ['white.svg', 'pale.svg', 'dot.svg', 'edge.svg']) {
    assert.deepEqual((await run(name, `${name} out`)).faint, ['apple-touch-icon.png', 'icon-192.png', 'favicon.svg'], name);
  }
  assert.deepEqual((await run('white.svg', 'dark', { background: '#222222' })).faint, ['icon-192.png', 'favicon.svg'], 'solid icons on a dark colour are fine');
  assert.equal((await run('mark.svg', 'mark out')).faint, undefined);
  assert.equal((await run('tile.png', 'tile out', { only: ['icon-192', 'apple-touch-icon'] })).faint, undefined);
});

test('favicon.ico holds pictures of the kind it declares, 32 bits a pixel, for a logo with nothing clear in it', async () => {
  const d = logoFolder('icokind', { 'solid.png': png.encode(64, 64, Buffer.alloc(64 * 64 * 4, Buffer.from([20, 40, 60, 255]))) });
  const got = await engine.generate(path.join(d, 'solid.png'), path.join(d, 'out'), { only: ['favicon'] });
  const ico = fs.readFileSync(got.outputs.find((o) => o.file === 'favicon.ico').path);
  for (const [i, picture] of png.readIco(ico).entries()) {
    assert.equal(ico.readUInt16LE(6 + 16 * i + 6), 32);
    assert.equal(png.readHeader(picture.png).colorType, 6, `entry ${i}`);
  }
});

test('a shape cut out of a coloured tile still shows on the solid icons, and the tile keeps its corners', async () => {
  const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
  const tile = (fill) => `<path fill-rule="evenodd" fill="${fill}" d="M22 0H78A22 22 0 0 1 100 22V78A22 22 0 0 1 78 100H22A22 22 0 0 1 0 78V22A22 22 0 0 1 22 0ZM30 30V42H44V72H56V42H70V30Z"/>`;
  const shaded = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2040c0"/><stop offset="1" stop-color="#c04020"/></linearGradient></defs>${tile('url(#g)')}`;
  const d = logoFolder('cutout', {
    'flat.svg': svg(tile('#1565c0')),
    'dot.svg': svg(`${tile('#1565c0')}<circle cx="80" cy="80" r="6" fill="#ffd000"/>`),
    'shaded.svg': svg(shaded),
    'seam.svg': svg('<rect width="50.3" height="100" fill="#1565c0"/><rect x="50.3" width="49.7" height="100" fill="#1565c0"/><circle cx="20" cy="20" r="8" fill="#fff"/>'),
  });
  const run = async (name, out, opts = {}) => (await engine.generate(path.join(d, name), path.join(d, out), { only: ['apple-touch-icon', 'icon-maskable-512'], ...opts })).folder;
  const white = [255, 255, 255, 255];
  for (const [name, opts] of [['flat.svg', {}], ['dot.svg', {}], ['shaded.svg', {}], ['flat.svg', { background: '#1565c0' }], ['dot.svg', { background: '#1565c0' }]]) {
    const out = await run(name, `${name}-${opts.background || 'auto'}`, opts);
    const what = `${name} ${opts.background || ''}`;
    assert.deepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 90, 108), white, `${what}: the cut-out in the Apple icon`);
    assert.deepEqual(pixel(path.join(out, 'icon-maskable-512.png'), 256, 297), white, `${what}: the cut-out in the maskable icon`);
    assert.notDeepEqual(pixel(path.join(out, 'apple-touch-icon.png'), 0, 0), white, `${what}: no white corner`);
  }
  // Another background colour still shows through the cut-out, and a seam between two shapes is no cut-out.
  const red = await run('flat.svg', 'red', { background: '#cc0000' });
  assert.deepEqual(pixel(path.join(red, 'apple-touch-icon.png'), 90, 108), [204, 0, 0, 255]);
  const seam = await run('seam.svg', 'seam');
  for (let y = 60; y < 120; y++) assert.ok(pixel(path.join(seam, 'apple-touch-icon.png'), 90, y)[0] < 100, `seam at ${y}`);
});

test('good SVGs from design apps are read and drawn', async () => {
  const svg = (body, attrs = 'viewBox="0 0 100 100"') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`;
  const red = '<rect width="100" height="100" fill="#cc0000"/>';
  const d = logoFolder('designapps', {
    'quoted.svg': svg('<defs><linearGradient id="g"><stop stop-color="#cc0000"/></linearGradient></defs><rect width="100" height="100" style="fill:url(&quot;#g&quot;)"/>'),
    'font.svg': svg(`<style>@font-face{font-family:X;src:url(data:font/woff2;base64,d09GMgABAAAAAA==) format("woff2")}</style>${red}`),
    'comment.svg': `<!-- an <svg export -->\n${svg(red, 'data-note="a>b" viewBox="0 0 100 100"')}`,
    'prefix.svg': '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><svg:rect width="100" height="100" fill="#cc0000"/></svg:svg>',
    'utf16.svg': Buffer.from(`\uFEFF<?xml version="1.0" encoding="UTF-16"?>\n${svg(red)}`, 'utf16le'),
    'utf16be.svg': Buffer.from(`\uFEFF${svg(red)}`, 'utf16le').swap16(),
    'title.svg': svg(`<title>Learn JavaScript: the logo</title>${red}`),
    'link.svg': svg(`<a xlink:href="https://example.com/">${red}</a>`),
    'nested.svg': svg(`<image width="100" height="100" href="data:image/svg+xml;base64,${Buffer.from(svg(red)).toString('base64')}"/>`),
  });
  for (const name of fs.readdirSync(d)) {
    const got = await engine.generate(path.join(d, name), path.join(d, `${name} out`), { only: ['icon-32', 'favicon-svg'] });
    assert.deepEqual(pixel(path.join(got.folder, 'icon-32.png'), 16, 16), [204, 0, 0, 255], name);
    if (name === 'nested.svg') assert.deepEqual(got.warnings, [], 'a picture that is drawn is not said to be left out');
  }
  const wrapped = await engine.generate(path.join(d, 'comment.svg'), path.join(d, 'wrapped'), { only: ['favicon-svg'], preset: { ...plan.builtinPreset(), targets: [{ id: 'favicon-svg', group: 'web', file: 'favicon.svg', format: 'svg', size: 64, padding: 0.1 }] } });
  assert.match(fs.readFileSync(path.join(wrapped.folder, 'favicon.svg'), 'utf8'), /<svg x="6" y="6" [^\n]*data-note="a>b"/);
});

test('the safe circle warning measures the mark on a tile, not the tile itself', async () => {
  const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
  const shaded = '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2040c0"/><stop offset="1" stop-color="#c04020"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/>';
  const d = logoFolder('tilereach', {
    'small.svg': svg('<rect width="100" height="100" fill="#223344"/><circle cx="50" cy="50" r="20" fill="#fff"/>'),
    'shaded.svg': svg(`${shaded}<circle cx="50" cy="50" r="20" fill="#fff"/>`),
    'wide.svg': svg('<rect width="100" height="100" fill="#223344"/><rect x="6" y="6" width="14" height="14" fill="#fff"/>'),
  });
  const warned = async (name, out, opts = {}) => (await engine.generate(path.join(d, name), path.join(d, out), { only: ['icon-maskable-512'], ...opts })).warnings.filter((w) => w.kind === 'safe-zone').length;
  assert.equal(await warned('small.svg', 'small out'), 0);
  assert.equal(await warned('shaded.svg', 'shaded out'), 0);
  assert.equal(await warned('wide.svg', 'wide out'), 1, 'a mark that does reach out is still said');
  assert.equal(await warned('small.svg', 'red out', { background: '#cc0000' }), 1, 'on another colour the tile is part of the picture');
});

// A matrix and curve colour profile, as Display P3 is: three colourants and the sRGB curve.
function profile(colourants) {
  const fixed = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(Math.round(v * 65536)); return b; };
  const curve = Buffer.concat([Buffer.from('para\0\0\0\0\0\x03\0\0', 'latin1'), ...[2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045].map(fixed)]);
  const tags = ['r', 'g', 'b'].flatMap((c, i) => [[`${c}XYZ`, Buffer.concat([Buffer.from('XYZ \0\0\0\0', 'latin1'), ...colourants[i].map(fixed)])], [`${c}TRC`, curve]]);
  const head = Buffer.alloc(132 + 12 * tags.length);
  head.write('RGB XYZ ', 16, 'latin1');
  head.writeUInt32BE(tags.length, 128);
  let at = head.length;
  tags.forEach(([name, body], i) => { head.write(name, 132 + 12 * i, 'latin1'); head.writeUInt32BE(at, 136 + 12 * i); head.writeUInt32BE(body.length, 140 + 12 * i); at += body.length; });
  return Buffer.concat([head, ...tags.map((t) => t[1])]);
}
const P3 = [[0.5151, 0.2412, -0.0011], [0.292, 0.6922, 0.0419], [0.1571, 0.0666, 0.7841]];
const SRGB = [[0.4361, 0.2225, 0.0139], [0.3851, 0.7169, 0.0971], [0.1431, 0.0606, 0.7141]];
function tagged(rgb, colourants) {
  const plain = png.encode(64, 64, Buffer.alloc(64 * 64 * 4, Buffer.from([...rgb, 255])));
  const iccp = chunk('iCCP', Buffer.concat([Buffer.from('p\0\0', 'latin1'), zlib.deflateSync(profile(colourants))]));
  return Buffer.concat([plain.subarray(0, 33), iccp, plain.subarray(33)]);
}

test('a wide colour picture is converted to sRGB, alone or inside an SVG, and an sRGB one is left as it is', async () => {
  const near = (got, want, what) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 3, `${what}: ${got} is not ${want}`));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><image width="64" height="64" href="data:image/png;base64,${tagged([234, 51, 35], P3).toString('base64')}"/></svg>`;
  const d = logoFolder('widecolour', { 'p3.png': tagged([234, 51, 35], P3), 'p3in.svg': svg, 'srgb.png': tagged([234, 51, 35], SRGB) });
  const middle = async (name) => pixel(path.join((await engine.generate(path.join(d, name), path.join(d, `${name} out`), { only: ['icon-32'] })).folder, 'icon-32.png'), 16, 16);
  near(await middle('p3.png'), [255, 0, 0, 255], 'p3.png');
  near(await middle('p3in.svg'), [255, 0, 0, 255], 'p3in.svg');
  assert.deepEqual(await middle('srgb.png'), [234, 51, 35, 255]);
});
