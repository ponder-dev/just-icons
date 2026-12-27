'use strict';

/* The decisions, with no disk and no Electron:  node test/plan.test.cjs */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const plan = require('../src/plan.js');
const svgnotes = require('../src/svgnotes.cjs');

const preset = () => plan.validatePreset(plan.builtinPreset()).preset;
const svgLogo = { kind: 'svg', width: 64, height: 64 };
const pngLogo = { kind: 'png', width: 1024, height: 1024 };

test('the built-in preset is sound, and every target in it is distinct', () => {
  const v = plan.validatePreset(plan.builtinPreset());
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  const files = v.preset.targets.map((t) => t.file.toLowerCase());
  assert.equal(new Set(files).size, files.length);
  // Validating twice changes nothing.
  assert.deepEqual(plan.validatePreset(v.preset).preset, v.preset);
});

test('the defaults are the ones the brief names', () => {
  const t = Object.fromEntries(preset().targets.map((x) => [x.id, x]));
  assert.deepEqual(t.favicon.sizes, [16, 32, 48]);
  assert.equal(t['apple-touch-icon'].size, 180);
  assert.equal(t['apple-touch-icon'].solid, true);
  assert.equal(t['icon-maskable-512'].purpose, 'maskable');
  assert.equal(t['icon-maskable-512'].padding, 0.1);
  assert.deepEqual(['icon-16', 'icon-32', 'icon-48', 'icon-192', 'icon-512'].map((id) => t[id].size), [16, 32, 48, 192, 512]);
  assert.equal(t['app-icon-1024'].enabled, false, 'the app group is off until asked for');
});

test('validatePreset names every problem, with the target and the field', () => {
  const bad = plan.builtinPreset();
  bad.targets = [
    { id: 'a', file: 'a.png', format: 'png', size: 4 },
    { id: 'a', file: 'b.png', format: 'png', size: 4096 },
    { id: 'c', file: 'c.png', format: 'png', size: 32, shape: 'star', padding: 0.9, background: 'red', radius: 2 },
    { id: 'd', file: 'd.png', format: 'png', size: 32, solid: true, background: 'transparent' },
    { id: 'e', file: 'e.gif', format: 'png', size: 32 },
    { id: 'f', file: 'f.ico', format: 'ico', sizes: [16, 512] },
    { id: 'G', file: 'g.png', format: 'png', size: 32 },
  ];
  const v = plan.validatePreset(bad);
  assert.equal(v.ok, false);
  const has = (target, field) => v.problems.some((p) => p.target === target && p.field === field);
  assert.ok(has('a', 'size'));
  assert.ok(has('a', 'id'));
  assert.ok(has('a', 'size'));
  for (const f of ['shape', 'padding', 'background', 'radius']) assert.ok(has('c', f), `c ${f}`);
  assert.ok(has('d', 'background'));
  assert.ok(has('e', 'file'));
  assert.ok(has('f', 'sizes'));
  assert.ok(has('G', 'id'));
  assert.equal(v.preset, null);
});

test('size bounds: 8 to 2048, ICO up to 256', () => {
  const one = (extra) => plan.validatePreset({ targets: [{ id: 'x', file: extra.format === 'ico' ? 'x.ico' : 'x.png', format: 'png', ...extra }] }).ok;
  assert.equal(one({ size: 7 }), false);
  assert.equal(one({ size: 8 }), true);
  assert.equal(one({ size: 2048 }), true);
  assert.equal(one({ size: 2049 }), false);
  assert.equal(one({ size: 32.5 }), false);
  assert.equal(one({ size: '32' }), false);
  assert.equal(one({ format: 'ico', sizes: [256] }), true);
  assert.equal(one({ format: 'ico', sizes: [257] }), false);
  assert.equal(one({ format: 'ico', sizes: [] }), false);
});

test('file names are plain names and nothing else', () => {
  const ok = ['icon.png', 'favicon.ico', 'a b.png', 'site.webmanifest'];
  const bad = ['../x.png', 'a/b.png', 'a\\b.png', '/etc/x.png', 'C:x.png', 'C:\\x.png', '', '.hidden.png', '..', 'con.png', 'NUL', 'x.png ', 'x.png.', 'a\nb.png', 'a:b.png', 'a*.png', 'x'.repeat(200)];
  for (const n of ok) assert.equal(plan.safeFileName(n).ok, true, n);
  for (const n of bad) assert.equal(plan.safeFileName(n).ok, false, JSON.stringify(n));
  const p = plan.builtinPreset();
  p.targets = [{ id: 'x', file: '../../escape.png', format: 'png', size: 32 }];
  assert.equal(plan.validatePreset(p).ok, false);
});

test('two targets cannot share a file, in any case, or take the manifest name', () => {
  const dup = { targets: [{ id: 'a', file: 'x.png', format: 'png', size: 32 }, { id: 'b', file: 'X.png', format: 'png', size: 64 }] };
  assert.equal(plan.validatePreset(dup).ok, false);
  const clash = { targets: [{ id: 'a', file: 'site.webmanifest', format: 'png', size: 32 }] };
  assert.equal(plan.validatePreset(clash).ok, false);
});

test('an unknown field is kept, a newer schema is refused, a foreign one too', () => {
  const p = plan.builtinPreset();
  p.targets[0].futureThing = 7;
  assert.equal(plan.validatePreset(p).preset.targets[0].futureThing, 7);
  assert.equal(plan.validatePreset({ ...plan.builtinPreset(), schema: 'ponderdev.justicons-preset/2' }).ok, false);
  assert.equal(plan.validatePreset({ ...plan.builtinPreset(), schema: 'something.else/1' }).ok, false);
  assert.equal(plan.validatePreset(null).ok, false);
  assert.equal(plan.validatePreset([]).ok, false);
  assert.equal(plan.validatePreset({}).ok, false);
});

test('checkSvg lets plain shapes through and stops anything that runs or fetches', () => {
  assert.equal(svgnotes.checkSvg('<svg viewBox="0 0 1 1"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/></svg>').ok, true);
  assert.equal(svgnotes.checkSvg('<svg viewBox="0 0 1 1"><image href="data:image/png;base64,AAAA"/></svg>').ok, true);
  assert.equal(svgnotes.checkSvg('<svg viewBox="0 0 1 1"><use href="#a"/></svg>').ok, true);
  const refused = [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="x()"></svg>',
    '<svg><rect onclick = "x()"/></svg>',
    '<svg><foreignObject><div/></foreignObject></svg>',
    '<svg><image href="http://example.com/a.png"/></svg>',
    '<svg><image xlink:href="file:///etc/passwd"/></svg>',
    '<svg><image href="//example.com/a.png"/></svg>',
    '<svg><a href="javascript:alert(1)"><rect/></a></svg>',
    '<svg><rect style="fill:url(http://example.com/x)"/></svg>',
    '<svg><style>@import url(x.css);</style></svg>',
    '<?xml-stylesheet href="x.css"?><svg></svg>',
    '<!DOCTYPE svg [<!ENTITY a SYSTEM "file:///etc/passwd">]><svg>&a;</svg>',
    '<svg><iframe src="x"/></svg>',
    '<svg><image href="data:image/svg+xml;base64,AAAA"/></svg>',
    'not an svg at all',
  ];
  for (const text of refused) assert.equal(svgnotes.checkSvg(text).ok, false, text);
});

test('checkSvg refuses script and foreignObject under any prefix, any on* attribute and a javascript: address, in any case', () => {
  const refused = [
    '<svg xmlns:x="http://www.w3.org/2000/svg"><x:script>alert(1)</x:script></svg>',
    '<svg><x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script></svg>',
    '<svg><svg:SCRIPT xmlns:svg="http://www.w3.org/2000/svg"/></svg>',
    '<svg><SCRIPT>alert(1)</SCRIPT></svg>',
    '<svg><s:foreignObject xmlns:s="http://www.w3.org/2000/svg"><div/></s:foreignObject></svg>',
    '<svg><FOREIGNOBJECT><div/></FOREIGNOBJECT></svg>',
    '<svg><rect x:onclick="x()"/></svg>',
    '<svg><rect ONCLICK="x()"/></svg>',
    '<svg><rect\nonmouseover\n=\n"x()"/></svg>',
    '<svg><a xlink:href="JavaScript:alert(1)"><rect/></a></svg>',
    '<svg><a href=" jAvAsCrIpT:alert(1)"><rect/></a></svg>',
    '<svg><x:iframe xmlns:x="http://www.w3.org/1999/xhtml"/></svg>',
  ];
  for (const text of refused) assert.equal(svgnotes.checkSvg(text).ok, false, text);
  assert.equal(svgnotes.checkSvg('<svg viewBox="0 0 1 1"><rect fill="red"/><text>script and foreignObject are words</text></svg>').ok, true);
});

test('svgShape reads the viewBox, or width and height, and nothing else', () => {
  assert.deepEqual({ w: plan.svgShape('<svg viewBox="0 0 64 32"/>').aspectWidth, h: plan.svgShape('<svg viewBox="0 0 64 32"/>').aspectHeight }, { w: 64, h: 32 });
  assert.equal(plan.svgShape('<svg width="10" height="20"/>').aspectHeight, 20);
  assert.equal(plan.svgShape('<svg width="10in" height="1in"/>').width, 960);
  assert.equal(plan.svgShape('<svg width="100%" height="100%"/>'), null);
  assert.equal(plan.svgShape('<svg/>'), null);
  assert.equal(plan.svgShape('<svg viewBox="0 0 0 5"/>'), null);
});

test('prepareSvg sets the outer size, adds a missing viewBox, and can ask for crisp edges', () => {
  const out = plan.prepareSvg('<?xml version="1.0"?><svg width="64" height="64"><rect/></svg>', 16, 16, 'crisp');
  assert.match(out, /viewBox="0 0 64 64"/);
  assert.match(out, /width="16" height="16"/);
  assert.match(out, /shape-rendering="crispEdges"/);
  assert.doesNotMatch(out, /<\?xml/);
  assert.match(out, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
});

test('layout keeps whole pixels, centres, and keeps the aspect', () => {
  assert.deepEqual(plan.layout(100, 0.1, 1, 1), { size: 100, pad: 10, inner: 80, width: 80, height: 80, x: 10, y: 10 });
  const wide = plan.layout(100, 0, 2, 1);
  assert.deepEqual([wide.width, wide.height, wide.x, wide.y], [100, 50, 0, 25]);
  const tall = plan.layout(33, 0, 1, 3);
  assert.equal(tall.height, 33);
  assert.ok(Number.isInteger(tall.x) && Number.isInteger(tall.width));
  for (const size of [8, 16, 17, 31, 48, 180, 512]) {
    const l = plan.layout(size, 0.1, 1, 1);
    assert.ok(l.x >= 0 && l.x + l.width <= size, `${size} fits`);
  }
});

test('planIcons: the default run, in order, with the manifest and head', () => {
  const r = plan.planIcons(svgLogo, preset(), {});
  assert.deepEqual(r.outputs.filter((o) => o.kind === 'image').map((o) => o.file), [
    'favicon.ico', 'favicon.svg', 'icon-16.png', 'icon-32.png', 'icon-48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
  ]);
  assert.deepEqual(r.outputs.filter((o) => o.kind !== 'image').map((o) => o.file), ['site.webmanifest', 'head.html']);
  assert.equal(r.skipped.length, 6);
  assert.ok(r.skipped.every((s) => s.reason === 'disabled'));
  assert.deepEqual(r.warnings, []);
});

test('planIcons: --only by id or group, and a named group wakes a switched-off one', () => {
  const ids = (r) => r.outputs.filter((o) => o.kind === 'image').map((o) => o.id);
  assert.deepEqual(ids(plan.planIcons(svgLogo, preset(), { only: ['icon-192', 'favicon'] })), ['favicon', 'icon-192']);
  assert.deepEqual(ids(plan.planIcons(svgLogo, preset(), { only: ['pwa'] })), ['icon-192', 'icon-512']);
  assert.deepEqual(ids(plan.planIcons(svgLogo, preset(), { only: ['app'] })).length, 6);
  assert.deepEqual(plan.planIcons(svgLogo, preset(), { only: ['nope', 'pwa'] }).unknownOnly, ['nope']);
  assert.deepEqual(ids(plan.planIcons(svgLogo, preset(), { only: [' ICON-32 '] })), ['icon-32'], 'case and spaces do not matter');
  const quiet = plan.planIcons(svgLogo, preset(), { only: ['icon-32'] });
  assert.ok(!quiet.outputs.some((o) => o.kind === 'head' || o.kind === 'manifest'), 'no head or manifest when nothing in the run asks for one');
  assert.ok(plan.planIcons(svgLogo, preset(), { only: ['icon-192'] }).outputs.some((o) => o.kind === 'head'));
});

test('planIcons: a PNG logo has no SVG icon, and says why', () => {
  const r = plan.planIcons(pngLogo, preset(), {});
  assert.ok(!r.outputs.some((o) => o.file === 'favicon.svg'));
  assert.deepEqual(r.skipped.find((s) => s.id === 'favicon-svg').reason, 'needs-svg');
});

test('planIcons: warnings for a small or a non-square logo', () => {
  const small = plan.planIcons({ kind: 'png', width: 128, height: 128 }, preset(), {});
  assert.ok(small.warnings.some((w) => w.kind === 'small-source'));
  const wide = plan.planIcons({ kind: 'svg', width: 200, height: 100 }, preset(), {});
  assert.ok(wide.warnings.some((w) => w.kind === 'not-square'));
  assert.deepEqual(plan.planIcons(pngLogo, preset(), {}).warnings, []);
});

test('planIcons: "auto" takes --background, else the site colour, and solid is never transparent', () => {
  const apple = (r) => r.outputs.find((o) => o.id === 'apple-touch-icon');
  assert.equal(apple(plan.planIcons(svgLogo, preset(), { background: '#ABC' })).background, '#aabbcc');
  const p = preset();
  p.site.backgroundColor = '#112233';
  assert.equal(apple(plan.planIcons(svgLogo, p, {})).background, '#112233');
  assert.equal(apple(plan.planIcons(svgLogo, preset(), {})).background, '#ffffff');
  const t = plan.planIcons(svgLogo, preset(), {}).outputs.find((o) => o.id === 'icon-192');
  assert.equal(t.background, 'transparent');
});

test('planIcons: the small mark is used at 16 only when one was given', () => {
  const ico = (r) => r.outputs.find((o) => o.id === 'favicon');
  assert.deepEqual(ico(plan.planIcons(svgLogo, preset(), { smallLogo: true })).entries, [
    { size: 16, small: true }, { size: 32, small: false }, { size: 48, small: false },
  ]);
  assert.ok(ico(plan.planIcons(svgLogo, preset(), {})).entries.every((e) => !e.small));
});

test('planIcons: sheet and no-match', () => {
  assert.equal(plan.planIcons(svgLogo, preset(), { sheet: true }).outputs.at(-1).file, 'preview.html');
  assert.ok(!plan.planIcons(svgLogo, preset(), {}).outputs.some((o) => o.file === 'preview.html'));
});

test('switching the manifest and head off in the site block drops those files', () => {
  const p = preset();
  p.site.manifestFile = null;
  p.site.headFile = null;
  const r = plan.planIcons(svgLogo, p, {});
  assert.ok(r.outputs.every((o) => o.kind === 'image'));
});

test('the manifest lists what asks to be listed, with sizes, types and purposes', () => {
  const p = preset();
  p.site.name = 'Mountain Management';
  p.site.shortName = 'Mountain';
  p.site.themeColor = '#23405e';
  const r = plan.planIcons(svgLogo, p, {});
  const m = JSON.parse(plan.toManifest(p, r.outputs));
  assert.equal(m.name, 'Mountain Management');
  assert.equal(m.short_name, 'Mountain');
  assert.equal(m.theme_color, '#23405e');
  assert.deepEqual(m.icons, [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
});

test('the head lines are escaped, honour the path prefix, and put the ICO first', () => {
  const p = preset();
  p.site.pathPrefix = '/static/"x"/';
  const r = plan.planIcons(svgLogo, p, {});
  const head = plan.toHead(p, r.outputs);
  const lines = head.trim().split('\n');
  assert.match(lines[0], /rel="icon" href="\/static\/&quot;x&quot;\/favicon\.ico" sizes="16x16 32x32 48x48"/);
  assert.match(head, /rel="apple-touch-icon"/);
  assert.match(head, /rel="manifest"/);
  assert.match(head, /theme-color/);
  assert.doesNotMatch(head, /"x"/);
});

test('colours and names', () => {
  assert.equal(plan.normaliseHex('#FFF'), '#ffffff');
  assert.equal(plan.normaliseHex('#12345'), null);
  assert.equal(plan.normaliseHex('red'), null);
  assert.deepEqual(plan.hexToRgb('#102030'), [16, 32, 48]);
  assert.equal(plan.freeName('x', (n) => n === 'x' || n === 'x 2'), 'x 3');
  assert.equal(plan.freeName('x', () => false), 'x');
  assert.equal(plan.isDeviceName('C:\\a\\NUL.txt'), true);
  assert.equal(plan.isDeviceName('nullable'), false);
});

test('the default folder is "<name> (icons)", the same words as the other site tools', () => {
  assert.equal(plan.outputFolderName('My Logo'), 'My Logo (icons)');
  const taken = new Set(['a (icons)', 'a (icons) 2']);
  assert.equal(plan.freeName(plan.outputFolderName('a'), (n) => taken.has(n)), 'a (icons) 3');
});

test('the files in a folder that may be logos: SVGs and PNGs, in a person\'s order, no hidden or odd names', () => {
  assert.deepEqual(plan.logoNames(['notes.txt', 'b.svg', 'A.PNG', '.hidden.png', 'x.jpg', 'a10.png', 'a2.png']), ['A.PNG', 'a2.png', 'a10.png', 'b.svg']);
  assert.deepEqual(plan.logoNames(['readme.md']), []);
  assert.deepEqual(plan.logoNames(['sub/a.svg', 'sub\\b.svg', 'ok.svg']), ['ok.svg']);
  assert.deepEqual(plan.logoNames(null), []);
});

test('a heavy SVG logo warns about favicon.svg, a light one does not', () => {
  const heavy = plan.planIcons({ ...svgLogo, bytes: 166 * 1024 }, preset());
  assert.ok(heavy.warnings.some((w) => w.kind === 'heavy-svg' && w.id === 'favicon-svg'), JSON.stringify(heavy.warnings));
  const light = plan.planIcons({ ...svgLogo, bytes: 2000 }, preset());
  assert.ok(!light.warnings.some((w) => w.kind === 'heavy-svg'));
});

/* --- the Mac icon, the Windows sizes, padding for all, the edge colour, names ------------------- */

test('the app group has a Windows .ico with 20 and 40 inside and a Mac .icns beside it', () => {
  const t = Object.fromEntries(preset().targets.map((x) => [x.id, x]));
  assert.deepEqual(t['app-ico'].sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256]);
  assert.equal(t['app-icns'].file, 'app.icns');
  assert.equal(t['app-icns'].format, 'icns');
  assert.equal(t['app-icns'].group, 'app');
  assert.equal(t['app-icns'].enabled, false);
  assert.deepEqual(t['app-icns'].sizes, [16, 32, 64, 128, 256, 512, 1024], 'the seven pictures the ten iconset sizes are made from');
  const order = preset().targets.map((x) => x.id);
  assert.equal(order.indexOf('app-icns'), order.indexOf('app-ico') + 1, 'beside the ico');
  const r = plan.planIcons(svgLogo, preset(), { only: ['app-ico'] });
  assert.deepEqual(r.outputs[0].sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256]);
});

test('an icns target always has the same sizes, whatever a preset says', () => {
  const custom = plan.builtinPreset();
  custom.targets = [{ id: 'mac', file: 'mac.icns', format: 'icns', size: 99, sizes: [16] }];
  const v = plan.validatePreset(custom);
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.deepEqual(v.preset.targets[0].sizes, plan.ICNS_SIZES);
  assert.equal(v.preset.targets[0].size, undefined);
  custom.targets = [{ id: 'mac', file: 'mac.png', format: 'icns' }];
  assert.equal(plan.validatePreset(custom).ok, false, 'the name has to end in .icns');
});

test('padding for every target beats the preset; 0 is a finished icon with no shape and no added background', () => {
  const all = (r) => r.outputs.filter((o) => o.kind === 'image');
  const asIs = all(plan.planIcons(svgLogo, preset(), { only: ['app', 'apple', 'android', 'web'], padding: 0 }));
  for (const o of asIs) {
    assert.equal(o.padding, 0, o.id);
    assert.equal(o.shape, 'square', o.id);
    assert.equal(o.radius, 0, o.id);
    if (!o.solid) assert.equal(o.background, 'transparent', o.id);
  }
  assert.ok(asIs.filter((o) => o.solid).length >= 2, 'the Apple and maskable icons still have to be solid');
  assert.ok(asIs.filter((o) => o.solid).every((o) => /^#[0-9a-f]{6}$/.test(o.background)));
  const some = all(plan.planIcons(svgLogo, preset(), { only: ['app', 'icon-512'], padding: 0.2 }));
  assert.ok(some.every((o) => o.padding === 0.2), 'one number for all of them');
  assert.ok(some.some((o) => o.shape === 'rounded'), 'a number above 0 leaves the shapes alone');
  const own = all(plan.planIcons(svgLogo, preset(), { only: ['app-icon-1024'] }));
  assert.equal(own[0].padding, 0.098, 'left out, the target keeps its own');
  const refused = all(plan.planIcons(svgLogo, preset(), { only: ['app-icon-1024'], padding: 0.9 }));
  assert.equal(refused[0].padding, 0.098, 'a number out of range is not used by the plan (the callers refuse it first)');
});

test('a background of auto is the colour named, else the logo\'s edge colour, else the site\'s', () => {
  const apple = (opts) => plan.planIcons(svgLogo, preset(), { only: ['apple-touch-icon'], ...opts }).outputs[0];
  assert.equal(apple({}).background, '#ffffff');
  assert.equal(apple({ edge: '#336699' }).background, '#336699');
  assert.equal(apple({ edge: '#336699', background: '#102030' }).background, '#102030', 'a colour named wins');
  assert.equal(apple({ edge: null }).background, '#ffffff');
  assert.equal(apple({ edge: '#336699' }).auto, true);
  const finished = apple({ edge: '#336699', padding: 0 });
  assert.deepEqual([finished.background, finished.padding, finished.shape], ['#336699', 0, 'square'], 'a finished tile on its own colour, so no corner shows');
});

test('a short name is the name when it fits, whole words when it does not', () => {
  assert.equal(plan.shortNameFor('Acme'), 'Acme');
  assert.equal(plan.shortNameFor('Acme Rocket Company'), 'Acme Rocket');
  assert.equal(plan.shortNameFor('Extraordinarily long'), 'Extraordinar');
});

test('a short name is cut by whole characters, never through an emoji or an accent', () => {
  const cut = plan.shortNameFor('\u{1F600}'.repeat(14));
  assert.equal(Array.from(cut).length, 12);
  assert.ok(!/[\ud800-\udbff]$/.test(cut) && !/^[\udc00-\udfff]/.test(cut), 'no half of a pair');
  const accents = 'é'.repeat(14);   // e with a combining acute, fourteen times
  const got = plan.shortNameFor(accents);
  assert.equal(got, 'é'.repeat(12), 'the accent stays with its letter');
});

test('looks: a finished icon is square with no margin, and the plan agrees with it', () => {
  const t = preset().targets.find((x) => x.id === 'icon-maskable-512');
  const rounded = { ...t, shape: 'rounded', radius: 0.2 };
  assert.deepEqual(plan.looks(rounded, { padding: 0 }), { finished: true, padding: 0, shape: 'square', radius: 0 });
  assert.deepEqual(plan.looks(rounded, {}), { finished: false, padding: t.padding, shape: 'rounded', radius: 0.2 });
  const o = plan.planIcons(svgLogo, preset(), { only: ['icon-maskable-512'], padding: 0 }).outputs.find((x) => x.id === 'icon-maskable-512');
  assert.equal(o.shape, 'square');
  assert.equal(o.padding, 0);
});

test('a finished icon with background "auto" and solid false gets no background', () => {
  const p = preset();
  p.targets = [{ ...p.targets.find((x) => x.id === 'icon-512'), background: 'auto', solid: false }];
  const o = (opts) => plan.planIcons(svgLogo, p, opts).outputs.find((x) => x.id === 'icon-512');
  assert.equal(o({ edge: '#2f9e6e', padding: 0 }).background, 'transparent');
  assert.equal(o({ edge: '#2f9e6e' }).background, '#2f9e6e', 'not finished: the edge colour is used');
  p.targets[0].solid = true;
  assert.equal(o({ edge: '#2f9e6e', padding: 0 }).background, '#2f9e6e', 'a solid one keeps its background');
});

test('checkSvg reads attributes properly: a quoted decoy in another attribute hides nothing, and an encoded or prefixed href is still an href', () => {
  const refused = [
    `<svg><image title='href="#' xlink:href='file:///etc/hosts' z='"' width="9" height="9"/></svg>`,
    `<svg><image title="href='#'" href="file:///etc/hosts" z="'"/></svg>`,
    '<svg><image href="&#x66;ile:///etc/hosts"/></svg>',
    '<svg><image href="&#102;ile:///etc/hosts"/></svg>',
    '<svg xmlns:q="http://www.w3.org/1999/xlink"><image q:href="/etc/hosts"/></svg>',
    '<svg><image\nhref\n=\n"/etc/hosts"/></svg>',
    '<svg><rect style="fill:url(file:///etc/hosts)"/></svg>',
    '<svg><rect style="fill:url(&#x66;ile:///etc/hosts)"/></svg>',
    '<svg><rect fill="url(file:///etc/hosts)"/></svg>',
    '<svg><rect filter="url( \'file:///etc/hosts\' )"/></svg>',
    '<svg><image href="C:\\Windows\\win.ini"/></svg>',
    '<svg><image href="unterminated/></svg>',
  ];
  for (const text of refused) assert.equal(svgnotes.checkSvg(text).ok, false, text);
  const fine = [
    `<svg viewBox="0 0 1 1"><rect title='href="http://a"' fill="red"/></svg>`,
    '<svg viewBox="0 0 1 1"><!-- <image href="http://a"/> --><rect fill="red"/></svg>',
    '<svg viewBox="0 0 1 1"><use xlink:href="#a"/><rect style="fill:url(#a)"/></svg>',
  ];
  for (const text of fine) assert.equal(svgnotes.checkSvg(text).ok, true, text);
});

test('checkSvg refuses a DOCTYPE with an internal subset, where a quote in a comment could hide a link from the walk', () => {
  const hidden = '<?xml version="1.0"?><!DOCTYPE svg [<!-- \' --> ]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><image href="/etc/hosts" width="8" height="8"/><!-- \' -->]></svg>';
  const r = svgnotes.checkSvg(hidden);
  assert.equal(r.ok, false, 'refused');
  const plain = '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';
  assert.equal(svgnotes.checkSvg(plain).ok, true, 'an ordinary DOCTYPE is still fine');
});

test('a tile fills only a solid, square, unpadded, non-maskable raster icon, and a named colour stops it', () => {
  const logo = { kind: 'png', width: 512, height: 512 };
  const tile = { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } };
  const by = (opts) => Object.fromEntries(plan.planIcons(logo, plan.validatePreset(plan.builtinPreset()).preset, opts).outputs.filter((o) => o.kind === 'image').map((o) => [o.id, o]));
  const made = by({ tile });
  assert.deepEqual(made['apple-touch-icon'].fill, tile.crop);
  assert.equal(made['apple-touch-icon'].background, 'edge');
  assert.equal(made['icon-maskable-512'].fill, null);
  assert.equal(made['icon-maskable-512'].background, 'edge');
  assert.equal(made['icon-512'].fill, null);
  assert.equal(made['icon-512'].background, 'transparent');
  const named = by({ tile, background: '#102030' })['apple-touch-icon'];
  assert.deepEqual([named.fill, named.background], [null, '#102030']);
  assert.equal(by({ tile, padding: 0.1 })['apple-touch-icon'].fill, null);
  // With one edge colour too: the filled corners continue the tile, the margins elsewhere take the colour.
  const flat = by({ tile, edge: '#336699' });
  assert.equal(flat['apple-touch-icon'].background, 'edge');
  assert.equal(flat['icon-maskable-512'].background, '#336699');
});

test('the Done screen\'s Just Peek hint has a page to open', () => {
  assert.equal(require('../src/kit/family.cjs').pageOf('justpeek'), 'https://ponderdev.com/justpeek');
});

test('checkSvg still refuses anything that could load from outside the file, inside a link, a picture or a font too', () => {
  const nested = (inner) => `<svg><image href="data:image/svg+xml;base64,${Buffer.from(inner).toString('base64')}"/></svg>`;
  const refused = [
    '<svg><a href="https://example.com/"><image href="https://example.com/a.png"/></a></svg>',
    '<svg><a href="file:///etc/hosts"><rect/></a></svg>',
    nested('<svg><image href="https://example.com/a.png"/></svg>'),
    nested('<svg><script>alert(1)</script></svg>'),
    nested(nested('<svg><image href="file:///etc/hosts"/></svg>')),
    `<svg><image href="data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}=="/></svg>x<svg><image href="data:image/svg+xml,%3Csvg%2F%3E"/></svg>`,
    '<svg><image href="data:font/woff2;base64,AAAA"/></svg>',
    '<svg><style>@font-face{src:url(https://example.com/f.woff2)}</style></svg>',
    '<svg><style>@font-face{src:url(data:text/html,x)}</style></svg>',
    '<svg><rect style="fill:url(&quot;https://example.com/x#g&quot;)"/></svg>',
    '<svg><style><![CDATA[rect{fill:url(&quot;#g&quot;)}]]></style></svg>',
    '<svg><a href="java&#115;cript:alert(1)"><rect/></a></svg>',
  ];
  for (const text of refused) assert.equal(svgnotes.checkSvg(text).ok, false, text);
});
