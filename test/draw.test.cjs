'use strict';

/*
 * The drawer (resvg) and what it is not trusted to do the way a browser does:
 *   node test/draw.test.cjs
 *
 * Each case a logo can bring is drawn here, and each difference from a
 * browser is a warning with a code, never a silent change.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../src/engine.cjs');
const png = require('../src/png.cjs');
const svgnotes = require('../src/svgnotes.cjs');
const { tmp, discPng } = require('./helpers.cjs');

const dir = tmp('justicons-draw');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const write = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
const draw = (text, size = 64) => require('../src/rasteriser.cjs').defaultRasteriser()({ svg: text.replace('<svg ', `<svg width="${size}" height="${size}" `), width: size, height: size });
const at = (img, x, y) => [...img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const inked = (img) => { let n = 0; for (let i = 3; i < img.rgba.length; i += 4) if (img.rgba[i] > 0) n++; return n; };
const kinds = async (name, text) => (await engine.inspectLogo(write(name, text))).warnings.map((w) => w.kind);

/* An installed family to test text with, or null where this machine has no fonts at all. */
const family = ['Arial', 'Helvetica', 'Liberation Sans', 'DejaVu Sans', 'Noto Sans', 'FreeSans', 'Segoe UI', 'Verdana'].find((f) => require('../src/kit/svg.cjs').installedFamilies().has(f.toLowerCase())) || null;
const needsFont = { skip: family ? false : 'no fonts installed here' };

test('an SVG is drawn in this process to the exact size, with straight alpha', async () => {
  const r = await draw(`<svg ${NS} viewBox="0 0 8 8"><rect width="4" height="8" fill="#ff0000" fill-opacity="0.5"/></svg>`, 8);
  assert.equal(r.width, 8);
  assert.equal(r.rgba.length, 8 * 8 * 4);
  const [red, g, b, a] = at(r, 1, 4);
  assert.ok(red >= 254 && g === 0 && b === 0 && Math.abs(a - 128) <= 1, `straight, not premultiplied: ${[red, g, b, a]}`);
  assert.deepEqual(at(r, 6, 4), [0, 0, 0, 0]);
});

test('text in a system font is drawn', needsFont, async () => {
  const text = `<svg ${NS} viewBox="0 0 64 64"><text x="32" y="46" font-family="${family}" font-size="44" text-anchor="middle" fill="#fc0">Ab</text></svg>`;
  const img = await draw(text);
  assert.ok(inked(img) > 200, `text has ink: ${inked(img)}`);
  assert.ok(!(await kinds('text.svg', text)).includes('font-missing'), 'an installed font is not warned about');
});

test('text with no font named, or a generic one, is drawn in a real font', async () => {
  if (!require('../src/kit/svg.cjs').installedFamilies().size) return;
  for (const attr of ['', 'font-family="serif"', 'font-family="sans-serif"', 'font-family="monospace"']) {
    const text = `<svg ${NS} viewBox="0 0 64 64"><text x="32" y="46" ${attr} font-size="44" text-anchor="middle" fill="#fc0">Ab</text></svg>`;
    assert.ok(inked(await draw(text)) > 200, attr);
    assert.deepEqual(await kinds('generic.svg', text), [], attr);
  }
});

test('a font that is not installed is a warning naming it, and the text is still drawn', needsFont, async () => {
  const text = `<svg ${NS} viewBox="0 0 64 64"><text x="32" y="46" font-family="Zzyzx Display, serif" font-size="44" text-anchor="middle" fill="#fc0">Ab</text></svg>`;
  const info = await engine.inspectLogo(write('missing.svg', text));
  const w = info.warnings.find((x) => x.kind === 'font-missing');
  assert.ok(w, JSON.stringify(info.warnings));
  assert.match(w.detail, /"Zzyzx Display"/);
  assert.match(w.detail, /isn't installed/);
  assert.ok(inked(await draw(text)) > 200, 'drawn in another font');
  // A list with an installed second name is drawn in that name, as a browser would: no warning.
  const second = text.replace('Zzyzx Display, serif', `Zzyzx Display, ${family}`);
  assert.ok(!(await kinds('second.svg', second)).includes('font-missing'));
  // Named in a style block or a style attribute too, once per name.
  const css = `<svg ${NS} viewBox="0 0 8 8"><style>.t{font-family:'Zzyzx Display'}</style><text class="t">a</text><text style="font-family:Zzyzx Display">b</text></svg>`;
  assert.deepEqual((await kinds('css.svg', css)).filter((k) => k === 'font-missing'), ['font-missing']);
  // No text, no font to miss.
  assert.deepEqual(await kinds('notext.svg', `<svg ${NS} viewBox="0 0 8 8"><style>.t{font-family:Zzyzx}</style><rect width="8" height="8"/></svg>`), []);
});

test('a style block is applied, and plain CSS gives no warning', async () => {
  const text = `<svg ${NS} viewBox="0 0 64 64"><style>.a{fill:#e53}#b{fill:#35e}g circle{opacity:.6}</style><rect class="a" width="64" height="64"/><g><circle id="b" cx="32" cy="32" r="16"/></g></svg>`;
  const img = await draw(text);
  assert.deepEqual(at(img, 2, 2), [0xee, 0x55, 0x33, 255]);
  const [r, g, b, a] = at(img, 32, 32);
  assert.ok(b > 150 && r < 200 && a === 255, `the circle is blue over red: ${[r, g, b, a]}`);
  assert.deepEqual(await kinds('plaincss.svg', text), []);
});

test('CSS a browser does and resvg does not is a warning that names it', async () => {
  const cases = {
    'CSS variables': '<style>:root{--c:#e53}.a{fill:var(--c)}</style>',
    '@media': '<style>@media (min-width:1px){.a{fill:#e53}}</style>',
    'CSS animation': '<style>@keyframes k{from{opacity:0}to{opacity:1}}.a{animation:k 1s}</style>',
    'a font carried inside': '<style>@font-face{font-family:F;src:local(Arial)}</style>',
    'selectors': '<style>.a:not(.x){fill:#e53}</style>',
    'calc': '<rect width="64" height="64" style="stroke-width:calc(1px + 1px)"/>',
    'colour': '<rect width="64" height="64" fill="oklch(60% 0.2 30)"/>',
    'slash colour': '<rect width="64" height="64" fill="rgb(0 255 0 / 50%)"/>',
  };
  for (const [name, body] of Object.entries(cases)) {
    const info = await engine.inspectLogo(write('css.svg', `<svg ${NS} viewBox="0 0 64 64">${body}<rect class="a" width="64" height="64"/></svg>`));
    const w = info.warnings.filter((x) => x.kind === 'css-differs');
    assert.equal(w.length, 1, `${name}: ${JSON.stringify(info.warnings)}`);
    assert.match(w[0].detail, /does not draw the way a browser does/, name);
  }
  const both = await engine.inspectLogo(write('both.svg', `<svg ${NS} viewBox="0 0 64 64"><style>:root{--c:red}@media print{.a{fill:red}}</style><rect class="a" width="64" height="64" fill="var(--c)"/></svg>`));
  assert.match(both.warnings.find((x) => x.kind === 'css-differs').detail, /CSS variables.*@media/);
});

test('an embedded PNG, JPEG or GIF is drawn, with no warning', async () => {
  const b64 = discPng(8, [200, 30, 30]).toString('base64');
  const text = `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64"><image x="0" y="0" width="64" height="64" xlink:href="data:image/png;base64,${b64}"/></svg>`;
  const img = await draw(text);
  assert.deepEqual(at(img, 32, 32).slice(0, 3), [200, 30, 30]);
  assert.deepEqual(await kinds('embedded.svg', text), []);
});

test('an embedded picture resvg cannot read is a warning, not a silent gap', async () => {
  // A WebP (RIFF....WEBP) and bytes that are not a picture at all.
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(24)]).toString('base64');
  for (const [mime, data] of [['webp', webp], ['png', Buffer.from('not a picture at all, sorry').toString('base64')]]) {
    const text = `<svg ${NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="#222"/><image width="64" height="64" href="data:image/${mime};base64,${data}"/></svg>`;
    const info = await engine.inspectLogo(write(`bad-${mime}.svg`, text));
    assert.ok(info.warnings.some((w) => w.kind === 'image-left-out'), mime);
  }
});

test('a picture that points at a file or an address is refused before it is drawn', async () => {
  for (const href of ['pix.png', 'file:///etc/hosts', 'http://example.com/a.png', 'https://example.com/a.png']) {
    const f = write('outside.svg', `<svg ${NS} viewBox="0 0 8 8"><image width="8" height="8" href="${href}"/></svg>`);
    await assert.rejects(engine.generate(f, path.join(dir, 'outside-out')), (e) => e.code === 'svg-unsafe', href);
    assert.equal(fs.existsSync(path.join(dir, 'outside-out')), false);
  }
});

test('a run reports the logo\'s warnings in its result, dry run included', async () => {
  const f = write('run.svg', `<svg ${NS} viewBox="0 0 64 64"><style>.a{fill:var(--c)}</style><rect class="a" width="64" height="64"/></svg>`);
  const dry = await engine.generate(f, path.join(dir, 'run-dry'), { dryRun: true });
  assert.ok(dry.warnings.some((w) => w.kind === 'css-differs'));
  const r = await engine.generate(f, path.join(dir, 'run-out'), { only: ['icon-32'] });
  assert.ok(r.warnings.some((w) => w.kind === 'css-differs'));
  assert.equal(png.readHeader(fs.readFileSync(path.join(dir, 'run-out', 'icon-32.png'))).width, 32);
});

test('the library is pinned exactly, and its licence travels with the app', () => {
  const pkg = require('../package.json');
  assert.equal(pkg.dependencies['@resvg/resvg-js'], '2.6.2');
  assert.ok(!pkg.devDependencies['@resvg/resvg-js']);
  const notices = fs.readFileSync(path.join(__dirname, '..', 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /resvg/i);
  assert.match(notices, /MPL-2\.0/);
  assert.match(notices, /unmodified/);
  assert.match(notices, /https:\/\/github\.com\/(thx|yisibl)\/resvg-js|https:\/\/github\.com\/RazrFalcon\/resvg/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'licenses', 'mpl-2.0.txt')));
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'licenses.html'), 'utf8'), /Mozilla Public License/);
});

test('the contract lists every warning code the drawer can give', () => {
  const contract = fs.readFileSync(path.join(__dirname, '..', 'CONTRACT.md'), 'utf8');
  for (const code of ['font-missing', 'css-differs', 'image-left-out']) assert.ok(contract.includes(`\`${code}\``), code);
});

test('an embedded picture is checked against what it says it is, and a plain (not base64) one only passes when it reads', async () => {
  const p = discPng(8, [200, 30, 30]);
  const b64 = p.toString('base64');
  const pct = [...p].map((b) => `%${b.toString(16).padStart(2, '0')}`).join('');
  const wrap = (href) => `<svg ${NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="#222"/><image width="64" height="64" href="${href}"/></svg>`;
  const left = async (name, href) => (await kinds(name, wrap(href))).includes('image-left-out');
  assert.equal(await left('pic-ok.svg', `data:image/png;base64,${b64}`), false, 'a true PNG');
  assert.equal(await left('pic-param.svg', `data:image/png;charset=utf-8;base64,${b64}`), false, 'a parameter before base64');
  assert.equal(await left('pic-plain.svg', `data:image/png,${pct}`), false, 'a plain PNG that resvg reads');
  assert.equal(await left('pic-as-jpeg.svg', `data:image/jpeg;base64,${b64}`), true, 'a PNG labelled JPEG');
  assert.equal(await left('pic-as-gif.svg', `data:image/gif;base64,${b64}`), true, 'a PNG labelled GIF');
  assert.equal(await left('pic-plain-junk.svg', 'data:image/png,not%20a%20picture'), true, 'a plain one resvg cannot read');
  // And a plain picture is drawn, not blanked.
  assert.deepEqual(at(await draw(wrap(`data:image/png,${pct}`)), 32, 32).slice(0, 3), [200, 30, 30]);
});

test('fonts: the font shorthand is read, and entities in font-family are decoded before matching', async () => {
  const miss = async (name, body) => (await engine.inspectLogo(write(name, `<svg ${NS} viewBox="0 0 8 8">${body}</svg>`))).warnings.filter((w) => w.kind === 'font-missing');
  const a = await miss('f1.svg', '<text style="font: 12px Zzyzx">a</text>');
  assert.equal(a.length, 1, 'font shorthand in a style attribute');
  assert.match(a[0].detail, /"Zzyzx"/);
  const b = await miss('f2.svg', "<style>.t{font: bold 20px 'Zzyzx Display', serif}</style><text class=\"t\">a</text>");
  assert.equal(b.length, 1, 'font shorthand in a style block');
  assert.match(b[0].detail, /"Zzyzx Display"/);
  const c = await miss('f3.svg', '<text font-family="&quot;Zzyzx Display&quot;, serif">a</text>');
  assert.equal(c.length, 1);
  assert.match(c[0].detail, /"Zzyzx Display"/, 'the name is not mangled by the entity');
  assert.ok(!/&quot/.test(c[0].detail));
  // A shorthand that names only a generic family has no missing font.
  assert.deepEqual(await miss('f4.svg', '<text style="font: 12px serif">a</text>'), []);
  assert.deepEqual(await miss('f5.svg', '<text style="font: italic bold 12px/1.5 sans-serif">a</text>'), []);
});

test('the second wall: a href to a local file reads nothing, whatever decoy or encoding surrounds it', async () => {
  const secret = path.join(dir, 'secret.png');
  fs.writeFileSync(secret, discPng(16));
  const url = `file://${secret}`;
  const variants = [
    `<image title='href="#' xlink:href='${secret}' z='"' width="16" height="16"/>`,
    `<image title='href="#' xlink:href='${url}' z='"' width="16" height="16"/>`,
    `<image xlink:href="&#x2f;${secret.slice(1)}" width="16" height="16"/>`,
    `<image href="${secret}" width="16" height="16"/>`,
    `<image q:href="${secret}" width="16" height="16"/>`,
  ];
  for (const body of variants) {
    const img = await draw(`<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:q="http://www.w3.org/1999/xlink" viewBox="0 0 16 16">${body}</svg>`, 16);
    assert.equal(inked(img), 0, body);
  }
  // And the control: a real picture inside the file still draws.
  const data = `data:image/png;base64,${discPng(16).toString('base64')}`;
  const ok = await draw(`<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16"><image xlink:href="${data}" width="16" height="16"/></svg>`, 16);
  assert.ok(inked(ok) > 0);
});

test('CSS that resvg 2.6.2 was seen to draw differently (transform units, transform-origin, transform-box, hue units) is a warning; what it draws like a browser is not', async () => {
  const R = 'x="5" y="15" width="30" height="8" fill="red"';
  const warned = {
    'rotate in deg': `<rect ${R} style="transform:rotate(45deg)"/>`,
    'rotate in turn': `<style>.a{transform:rotate(0.125turn)}</style><rect ${R} class="a"/>`,
    'translate in px': `<rect ${R} style="transform:translate(10px,5px)"/>`,
    'skew in deg': `<rect ${R} style="transform: skewX(20deg)"/>`,
    'translateX': `<rect ${R} style="transform:translateX(5)"/>`,
    'attribute with a unit': `<rect ${R} transform="rotate(45deg)"/>`,
    'transform-origin': `<rect ${R} style="transform:rotate(45);transform-origin:20px 19px"/>`,
    'transform-origin attribute': `<rect ${R} transform="rotate(45)" transform-origin="20 19"/>`,
    'transform-box': `<rect ${R} style="transform-box:fill-box"/>`,
    'hue in deg': '<rect width="64" height="64" fill="hsl(120deg 100% 50%)"/>',
  };
  const quiet = {
    'plain transform': `<rect ${R} style="transform:rotate(45) translate(2,3) scale(1.5)"/>`,
    'attribute transform': `<rect ${R} transform="rotate(45 20 19)"/>`,
    'space separated colours': '<rect width="64" height="64" fill="rgb(0 255 0)"/><rect width="9" height="9" style="fill:hsl(0 100% 50%)"/>',
    'mix-blend-mode': `<rect width="64" height="64" fill="blue"/><rect ${R} style="mix-blend-mode:multiply"/>`,
    'filter functions': `<rect ${R} style="filter:blur(2px) grayscale(1)"/>`,
    'a text that only says so': '<text>transform: rotate(45deg); transform-origin</text>',
  };
  const things = async (body) => (await engine.inspectLogo(write('css2.svg', `<svg ${NS} viewBox="0 0 64 64">${body}</svg>`))).warnings.filter((x) => x.kind === 'css-differs');
  for (const [name, body] of Object.entries(warned)) assert.equal((await things(body)).length, 1, name);
  for (const [name, body] of Object.entries(quiet)) assert.deepEqual(await things(body), [], name);
});
