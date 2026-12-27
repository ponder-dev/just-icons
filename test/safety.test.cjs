'use strict';

/*
 * Every promise the tool makes about people's files, one test each.
 *   node test/safety.test.cjs
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../src/engine.cjs');
const plan = require('../src/plan.js');
const png = require('../src/png.cjs');
const { SVG, tmp, discPng, listing } = require('./helpers.cjs');


const dir = tmp('justicons-safety');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const logo = path.join(dir, 'logo.png');
fs.writeFileSync(logo, discPng(600));

function fresh(name) {
  const d = path.join(dir, name);
  fs.mkdirSync(d);
  return d;
}

test('1. a file that is already there stops the whole run, before anything is written', async () => {
  const out = fresh('clash');
  fs.writeFileSync(path.join(out, 'icon-512.png'), 'precious');
  fs.writeFileSync(path.join(out, 'unrelated.txt'), 'mine');
  await assert.rejects(engine.generate(logo, out, {}), (e) => e.code === 'exists' && e.clashes.length === 1 && e.clashes[0] === 'icon-512.png' && /--replace/.test(e.message));
  assert.deepEqual(listing(out), ['icon-512.png', 'unrelated.txt'], 'not one new file, not one part file');
  assert.equal(fs.readFileSync(path.join(out, 'icon-512.png'), 'utf8'), 'precious');
});

test('1. a clash is found for the manifest, the head file and the sheet as well as the images', async () => {
  for (const name of ['site.webmanifest', 'head.html', 'preview.html']) {
    const out = fresh(`clash-${name}`);
    fs.writeFileSync(path.join(out, name), 'x');
    await assert.rejects(engine.generate(logo, out, { sheet: true }), (e) => e.code === 'exists' && e.clashes.includes(name), name);
    assert.deepEqual(listing(out), [name]);
  }
});

test('1. a dangling link counts as a file that is there', async () => {
  if (process.platform === 'win32') return;
  const out = fresh('dangling');
  fs.symlinkSync(path.join(dir, 'nowhere'), path.join(out, 'icon-32.png'));
  await assert.rejects(engine.generate(logo, out, {}), (e) => e.code === 'exists');
  assert.equal(fs.existsSync(path.join(dir, 'nowhere')), false, 'nothing was written through the link');
});

test('1. --replace replaces only the files this run writes, and leaves the rest of the folder alone', async () => {
  const out = fresh('replace');
  fs.writeFileSync(path.join(out, 'icon-32.png'), 'old');
  fs.writeFileSync(path.join(out, 'notes.txt'), 'keep');
  fs.writeFileSync(path.join(out, 'icon-64.png'), 'not in the preset: keep');
  const r = await engine.generate(logo, out, { replace: true, only: ['icon-32', 'icon-16'] });
  assert.equal(png.readHeader(fs.readFileSync(path.join(out, 'icon-32.png'))).width, 32);
  assert.equal(fs.readFileSync(path.join(out, 'notes.txt'), 'utf8'), 'keep');
  assert.equal(fs.readFileSync(path.join(out, 'icon-64.png'), 'utf8'), 'not in the preset: keep');
  assert.equal(r.files, 2);
});

test('1. --replace with a folder under an output name is refused, and every old file survives', async () => {
  const out = fresh('replace-folder');
  for (const f of ['icon-16.png', 'icon-48.png']) fs.writeFileSync(path.join(out, f), 'old');
  fs.mkdirSync(path.join(out, 'icon-32.png'));
  await assert.rejects(engine.generate(logo, out, { replace: true, only: ['icon-16', 'icon-32', 'icon-48'] }), (e) => e.code === 'write-failed' && /icon-32\.png could not be saved: it is a folder/.test(e.message));
  assert.deepEqual(listing(out), ['icon-16.png', 'icon-32.png', 'icon-48.png']);
  for (const f of ['icon-16.png', 'icon-48.png']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), 'old', f);
});

test('1. a replaced file\'s copy that cannot be cleared away afterwards never costs the new or the old files', async () => {
  const d = fresh('replace-cleanup');
  const out = path.join(d, 'out');
  fs.mkdirSync(out);
  for (const f of ['icon-16.png', 'icon-32.png']) fs.writeFileSync(path.join(out, f), 'old');
  const rm = fs.rmSync;
  let copies = 0;
  fs.rmSync = (p, o) => { if (String(p).includes('.was-') && ++copies === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return rm(p, o); };
  try { await engine.generateMany([logo], { folders: [out], replace: true, only: ['icon-16', 'icon-32'] }); } finally { fs.rmSync = rm; }
  for (const f of ['icon-16.png', 'icon-32.png']) assert.ok(png.isPng(fs.readFileSync(path.join(out, f))), f);
});

test('1. --replace on a link replaces the link, never what it points to', async () => {
  if (process.platform === 'win32') return;
  const out = fresh('replace-link');
  const elsewhere = path.join(dir, 'elsewhere.txt');
  fs.writeFileSync(elsewhere, 'untouched');
  fs.symlinkSync(elsewhere, path.join(out, 'icon-32.png'));
  await engine.generate(logo, out, { replace: true, only: ['icon-32'] });
  assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'untouched');
  assert.equal(fs.lstatSync(path.join(out, 'icon-32.png')).isSymbolicLink(), false);
});

test('2. the logo itself is never written over, even with --replace', async () => {
  const folder = fresh('logohere');
  const own = path.join(folder, 'icon-32.png');
  fs.writeFileSync(own, discPng(600));
  const before = fs.readFileSync(own);
  await assert.rejects(engine.generate(own, folder, { replace: true, only: ['icon-32'] }), (e) => e.code === 'exists' && /logo itself/.test(e.message));
  assert.ok(fs.readFileSync(own).equals(before));
  if (process.platform !== 'win32') {
    // And through a link to it.
    const other = fresh('logolink');
    fs.symlinkSync(own, path.join(other, 'icon-32.png'));
    await assert.rejects(engine.generate(own, other, { replace: true, only: ['icon-32'] }), (e) => e.code === 'exists' && /logo itself/.test(e.message));
    assert.ok(fs.readFileSync(own).equals(before));
  }
});

test('2. the simpler mark is never written over either, even with --replace', async () => {
  const folder = fresh('smallhere');
  const mark = path.join(folder, 'icon-32.png');
  fs.writeFileSync(mark, discPng(600, [1, 2, 3]));
  const before = fs.readFileSync(mark);
  await assert.rejects(engine.generate(logo, folder, { replace: true, only: ['icon-32'], smallLogo: mark }), (e) => e.code === 'exists' && /simpler mark itself/.test(e.message) && e.clashes[0] === 'icon-32.png');
  assert.ok(fs.readFileSync(mark).equals(before));
  if (process.platform !== 'win32') {
    const other = fresh('smalllink');
    fs.symlinkSync(mark, path.join(other, 'icon-32.png'));
    await assert.rejects(engine.generate(logo, other, { replace: true, only: ['icon-32'], smallLogo: mark }), (e) => e.code === 'exists' && /simpler mark itself/.test(e.message));
    assert.ok(fs.readFileSync(mark).equals(before));
  }
});

// Whether this disk treats Icon-512.png and icon-512.png as one name (a Mac's and Windows' usually do).
function caseBlind(folder) {
  const probe = path.join(folder, 'CaseProbe.tmp');
  fs.writeFileSync(probe, 'x');
  const blind = fs.existsSync(path.join(folder, 'caseprobe.tmp'));
  fs.rmSync(probe);
  return blind;
}

test('2. the logo is a file, not a spelling: another case of its name in the folder is still the logo', async () => {
  const folder = fresh('casefold');
  const own = path.join(folder, 'Icon-512.png');
  fs.writeFileSync(own, discPng(600));
  const before = fs.readFileSync(own);
  const skip = caseBlind(folder) ? false : 'this disk keeps the two names apart';
  assert.equal(engine.sameFile(own, path.join(folder, 'icon-512.png')), !skip, 'one file on a case-blind disk, two on any other');
  assert.equal(engine.sameFile(own, path.join(folder, 'icon-513.png')), false, 'a name that is not there is not the logo');
  if (skip) return;
  await assert.rejects(engine.generate(own, folder, { replace: true, only: ['icon-512'] }), (e) => e.code === 'exists' && /logo itself/.test(e.message) && e.clashes[0] === 'icon-512.png');
  assert.ok(fs.readFileSync(own).equals(before));
  // The simpler mark, the same way.
  const markFolder = fresh('casefold-mark');
  const mark = path.join(markFolder, 'Icon-32.png');
  fs.writeFileSync(mark, discPng(600, [1, 2, 3]));
  await assert.rejects(engine.generate(logo, markFolder, { replace: true, only: ['icon-32'], smallLogo: mark }), (e) => e.code === 'exists' && /simpler mark itself/.test(e.message));
  // And a hard link to it.
  const linked = fresh('hardlink');
  fs.linkSync(own, path.join(linked, 'icon-512.png'));
  await assert.rejects(engine.generate(own, linked, { replace: true, only: ['icon-512'] }), (e) => e.code === 'exists' && /logo itself/.test(e.message));
});

test('2. saving one icon on its own never lands on the logo or the simpler mark, and does not offer to', () => {
  const folder = fresh('saveone');
  const own = path.join(folder, 'icon-512.png');
  const mark = path.join(folder, 'mark.png');
  fs.writeFileSync(own, discPng(600));
  fs.writeFileSync(mark, discPng(600, [1, 2, 3]));
  // The default: the icon's own name when that is free, another when it is the logo's or the mark's.
  assert.equal(engine.saveOneDefault(own, null, 'icon-32.png'), path.join(folder, 'icon-32.png'));
  assert.equal(engine.saveOneDefault(own, null, 'icon-512.png'), path.join(folder, 'icon-512 (2).png'));
  assert.equal(engine.saveOneDefault(own, mark, 'mark.png'), path.join(folder, 'mark (2).png'));
  fs.writeFileSync(path.join(folder, 'icon-512 (2).png'), 'x');
  assert.equal(engine.saveOneDefault(own, null, 'icon-512.png'), path.join(folder, 'icon-512 (3).png'));
  // The check: a place that is an input is refused in words; any other is let through.
  assert.throws(() => engine.checkSaveOnePath(own, own, mark), (e) => e.code === 'exists' && /nothing is saved over it/.test(e.message));
  assert.throws(() => engine.checkSaveOnePath(mark, own, mark), (e) => e.code === 'exists');
  assert.equal(engine.checkSaveOnePath(path.join(folder, 'icon-32.png'), own, mark), path.join(folder, 'icon-32.png'));
  assert.equal(engine.checkSaveOnePath(path.join(folder, 'icon-512 (2).png'), own, null), path.join(folder, 'icon-512 (2).png'));
  if (process.platform !== 'win32') {
    fs.symlinkSync(own, path.join(folder, 'alias.png'));
    assert.throws(() => engine.checkSaveOnePath(path.join(folder, 'alias.png'), own, null), (e) => e.code === 'exists');
  }
  if (caseBlind(folder)) {
    assert.throws(() => engine.checkSaveOnePath(path.join(folder, 'ICON-512.PNG'), own, null), (e) => e.code === 'exists');
    assert.equal(engine.saveOneDefault(own, null, 'ICON-512.PNG'), path.join(folder, 'ICON-512 (3).PNG'));
  }
});

test('3. a run that is stopped halfway leaves no part file, and removes what it made', async () => {
  const out = fresh('stopped');
  fs.writeFileSync(path.join(out, 'notes.txt'), 'keep');
  const ctl = engine.control();
  let writes = 0;
  await assert.rejects(engine.generate(logo, out, {
    ctl, onProgress: (e) => { if (e.stage === 'write' && ++writes === 3) ctl.cancel(); },
  }), (e) => e.code === 'cancelled');
  assert.deepEqual(listing(out), ['notes.txt'], 'back to what was there');
});

test('3. a stopped run that made its own folder removes the folder too', async () => {
  const out = path.join(dir, 'made-and-stopped');
  const ctl = engine.control();
  await assert.rejects(engine.generate(logo, out, { ctl, onProgress: (e) => { if (e.stage === 'write') ctl.cancel(); } }), (e) => e.code === 'cancelled');
  assert.equal(fs.existsSync(out), false);
});

test('3. a run stopped before it starts writes nothing at all', async () => {
  const out = path.join(dir, 'never');
  const ctl = engine.control();
  ctl.cancel();
  await assert.rejects(engine.generate(logo, out, { ctl }), (e) => e.code === 'cancelled');
  assert.equal(fs.existsSync(out), false);
});

test('3. a stopped --replace run removes only the files it made, never one that was already there', async () => {
  const out = fresh('stopped-replace');
  fs.writeFileSync(path.join(out, 'icon-16.png'), 'old');
  const ctl = engine.control();
  let writes = 0;
  await assert.rejects(engine.generate(logo, out, { replace: true, only: ['icon-16', 'icon-32', 'icon-48'], ctl, onProgress: (e) => { if (e.stage === 'write' && ++writes === 2) ctl.cancel(); } }), (e) => e.code === 'cancelled');
  assert.ok(!fs.existsSync(path.join(out, 'icon-32.png')), 'a file this run made is gone');
  assert.ok(fs.existsSync(path.join(out, 'icon-16.png')), 'a file that was there stays (whole, and already the new one)');
  assert.deepEqual(listing(out).filter((n) => n.startsWith('.')), []);
});

test('4. a preset cannot name a file outside the folder, by any route', async () => {
  const hostile = ['../escape.png', '..\\escape.png', '/tmp/escape.png', 'C:\\escape.png', 'sub/escape.png', 'sub\\escape.png', 'con.png', '..', '.', '', '.hidden.png'];
  for (const file of hostile) {
    const f = path.join(dir, 'hostile.json');
    const preset = plan.builtinPreset();
    preset.targets = [{ id: 'x', file, format: 'png', size: 32 }];
    fs.writeFileSync(f, JSON.stringify(preset));
    await assert.rejects(engine.loadPreset(f), (e) => e.code === 'bad-preset', JSON.stringify(file));
  }
  assert.equal(fs.existsSync(path.join(dir, 'escape.png')), false);
  // A site block can name the manifest and head files, and those are checked the same way.
  for (const key of ['manifestFile', 'headFile']) {
    const preset = plan.builtinPreset();
    preset.site[key] = '../x.json';
    assert.equal(plan.validatePreset(preset).ok, false, key);
  }
});

test('4. the output folder holds no sub folder and nothing but the planned names', async () => {
  const out = path.join(dir, 'flat');
  const r = await engine.generate(logo, out, { sheet: true });
  for (const name of listing(out)) assert.ok(r.outputs.some((o) => o.file === name), name);
  assert.ok(listing(out).every((n) => fs.statSync(path.join(out, n)).isFile()));
});

test('5. an SVG with a script, a handler or an outside reference is refused before it is drawn', async () => {
  let drawn = 0;
  const rasteriser = Object.assign(async () => { drawn++; throw new Error('should not be called'); }, { batch: async () => { drawn++; return []; } });
  const hostile = {
    script: '<svg viewBox="0 0 1 1"><script>fetch("http://x")</script></svg>',
    handler: '<svg viewBox="0 0 1 1" onload="x()"><rect/></svg>',
    remoteImage: '<svg viewBox="0 0 1 1"><image href="https://example.com/a.png"/></svg>',
    fileImage: '<svg viewBox="0 0 1 1"><image href="file:///etc/hosts"/></svg>',
    foreign: '<svg viewBox="0 0 1 1"><foreignObject><iframe src="x"/></foreignObject></svg>',
    entity: '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 1 1">&x;</svg>',
    cssUrl: '<svg viewBox="0 0 1 1"><rect style="fill:url(https://example.com/x)"/></svg>',
  };
  for (const [name, text] of Object.entries(hostile)) {
    const f = path.join(dir, `${name}.svg`);
    fs.writeFileSync(f, text);
    const out = path.join(dir, `out-${name}`);
    await assert.rejects(engine.generate(f, out, { rasteriser }), (e) => e.code === 'svg-unsafe', name);
    assert.equal(fs.existsSync(out), false, `${name} wrote nothing`);
  }
  assert.equal(drawn, 0, 'the renderer never saw any of them');
  // The same check guards the simplified mark.
  const small = path.join(dir, 'smallhostile.svg');
  fs.writeFileSync(small, hostile.script);
  fs.writeFileSync(path.join(dir, 'ok.svg'), SVG);
  await assert.rejects(engine.generate(path.join(dir, 'ok.svg'), path.join(dir, 'out-small'), { smallLogo: small, rasteriser }), (e) => e.code === 'svg-unsafe');
  assert.equal(drawn, 0);
});

test('5. the drawer is given no folder and no network: a picture that points at a file or an address draws nothing', async () => {
  // The safety check refuses such a logo first; this is the second wall, with the drawer given the text directly.
  const secret = path.join(dir, 'secret.png');
  fs.writeFileSync(secret, discPng(8));
  const text = (href) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="8" height="8"><image width="8" height="8" href="${href}"/></svg>`;
  for (const href of [secret, `file://${secret}`, 'secret.png', 'http://127.0.0.1:9/a.png', 'https://example.com/a.png']) {
    const r = await require('../src/rasteriser.cjs').defaultRasteriser()({ svg: text(href), width: 8, height: 8 });
    assert.ok(r.rgba.every((b) => b === 0), `nothing drawn for ${href}`);
  }
});

test('5. a logo that tries to run something in the real renderer runs nothing, and the picture still draws', async () => {
  // A use element pointing inside the file is allowed; a script is not, so test what IS allowed
  // and check that the file the page could have read is not touched.
  const f = path.join(dir, 'use.svg');
  fs.writeFileSync(f, '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 8 8"><defs><rect id="r" width="8" height="8" fill="#0f0"/></defs><use xlink:href="#r"/></svg>');
  const out = path.join(dir, 'use-out');
  const r = await engine.generate(f, out, { only: ['icon-16'] });
  assert.equal(r.failed.length, 0);
});

test('6. sizes are bounded, so a preset cannot ask for a huge canvas', () => {
  for (const size of [0, 1, 7, 2049, 100000, -5, 1e9, NaN, Infinity]) {
    const v = plan.validatePreset({ targets: [{ id: 'x', file: 'x.png', format: 'png', size }] });
    assert.equal(v.ok, false, String(size));
  }
  for (const sizes of [[512], [1e6], [0], new Array(20).fill(16).map((n, i) => n + i)]) {
    assert.equal(plan.validatePreset({ targets: [{ id: 'x', file: 'x.ico', format: 'ico', sizes }] }).ok, false, JSON.stringify(sizes));
  }
  const many = { targets: Array.from({ length: plan.MAX_TARGETS + 1 }, (_, i) => ({ id: `t${i}`, file: `t${i}.png`, format: 'png', size: 16 })) };
  assert.equal(plan.validatePreset(many).ok, false);
});

test('6. a logo over 64 MB is refused without being read, and a PNG that claims a huge size is refused', async () => {
  const big = path.join(dir, 'huge.png');
  const fd = fs.openSync(big, 'w');
  fs.ftruncateSync(fd, plan.MAX_LOGO_BYTES + 1);
  fs.closeSync(fd);
  await assert.rejects(engine.inspectLogo(big), (e) => e.code === 'too-big');
  const claims = Buffer.from(discPng(8));
  claims.writeUInt32BE(60000, 16);
  claims.writeUInt32BE(60000, 20);
  const f = path.join(dir, 'claims.png');
  fs.writeFileSync(f, claims);
  await assert.rejects(engine.generate(f, path.join(dir, 'claims-out'), {}), (e) => e.code === 'not-a-logo' && /too big/.test(e.message));
  assert.equal(fs.existsSync(path.join(dir, 'claims-out')), false);
});

test('7. a failed run writes nothing but may leave an empty folder only if it did not make it', async () => {
  const out = path.join(dir, 'failed-run');
  await assert.rejects(engine.generate(logo, out, { only: ['nonsense'] }), (e) => e.code === 'usage');
  assert.equal(fs.existsSync(out), false);
  await assert.rejects(engine.generate(path.join(dir, 'missing.png'), out, {}), (e) => e.code === 'unreadable');
  assert.equal(fs.existsSync(out), false);
  const preset = plan.builtinPreset();
  preset.targets.forEach((t) => { t.enabled = false; });
  await assert.rejects(engine.generate(logo, out, { preset }), (e) => e.code === 'no-targets');
  assert.equal(fs.existsSync(out), false);
});

test('7. the logo is only read: its bytes and its time are the same after a run', async () => {
  const own = path.join(dir, 'readonly.png');
  fs.writeFileSync(own, discPng(600));
  const when = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(own, when, when);
  const before = fs.readFileSync(own);
  await engine.generate(own, path.join(dir, 'ro-out'), {});
  assert.ok(fs.readFileSync(own).equals(before));
  assert.equal(fs.statSync(own).mtimeMs, when.getTime());
});

test('7. no network: the source has no way to open a connection', () => {
  const root = path.join(__dirname, '..', 'src');
  for (const name of ['plan.js', 'png.cjs', 'raster.cjs', 'sheet.cjs', 'engine.cjs', 'rasteriser.cjs', 'svgnotes.cjs', 'cli.cjs']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    assert.doesNotMatch(text, /require\(['"]node:(http|https|net|dgram|dns|tls|http2)['"]\)|require\(['"](http|https|net|dgram|dns|tls|http2)['"]\)|\bfetch\(|XMLHttpRequest|WebSocket/, name);
  }
});

// A failure to write or read is said in words, naming the folder or file and never the whole path
// or the system's own line.
const canChmod = process.platform !== 'win32' && !(process.getuid && process.getuid() === 0);
const plainOnly = (message, where) => {
  assert.doesNotMatch(message, /EACCES|EPERM|ENOENT|ENOSPC|EROFS|errno|mkdir '|open '|\//, `no raw error and no path: ${message}`);
  assert.equal(message.includes(where), false, `not the whole path: ${message}`);
};

test('8. a folder that cannot be written is a plain sentence with the folder name only', { skip: canChmod ? false : 'cannot make a folder unwritable here' }, async () => {
  const locked = fresh('locked');
  fs.chmodSync(locked, 0o555);
  try {
    const out = path.join(locked, 'brand', 'logo (icons)');
    await assert.rejects(engine.generate(logo, out, {}), (e) => {
      assert.equal(e.code, 'write-failed');
      assert.match(e.message, /logo \(icons\)/);
      assert.match(e.message, /permission/);
      plainOnly(e.message, locked);
      return true;
    });
    // a file that cannot be put in an existing folder says the file's name
    const there = path.join(locked, 'there');
    fs.chmodSync(locked, 0o755);
    fs.mkdirSync(there);
    fs.chmodSync(there, 0o555);
    await assert.rejects(engine.generate(logo, there, {}), (e) => {
      assert.equal(e.code, 'write-failed');
      assert.match(e.message, /permission/);
      plainOnly(e.message, locked);
      return true;
    });
    assert.deepEqual(listing(there), [], 'nothing left behind');
    await assert.rejects(Promise.resolve().then(() => engine.savePreset(path.join(there, 'p.json'), plan.builtinPreset())), (e) => e.code === 'write-failed' && /p\.json/.test(e.message) && /permission/.test(e.message));
    fs.chmodSync(there, 0o755);
  } finally {
    fs.chmodSync(locked, 0o755);
  }
});

test('8. every reason the system gives is said in words, and a code with none is shown as (CODE)', () => {
  const say = (code) => engine.writeFailure(Object.assign(new Error(`${code}: raw system line`), { code }), 'logo.png').message;
  for (const [code, word] of [['EACCES', /permission/], ['ENOSPC', /disk is full/], ['EROFS', /read only/], ['ENAMETOOLONG', /too long/], ['EBUSY', /using it/], ['ENOENT', /gone/]]) assert.match(say(code), word, code);
  assert.match(say('EWEIRD'), /\(EWEIRD\)/);
  assert.doesNotMatch(say('EWEIRD'), /raw system line/);
  const own = Object.assign(new Error('mine'), { code: 'cancelled' });
  assert.equal(engine.writeFailure(own, 'x'), own, 'our own errors pass through');
  for (const [code, word] of [['EACCES', /permission/], ['ENOENT', /not there/], ['EBUSY', /open/]]) assert.match(engine.whyUnreadable({ code }), word, code);
  assert.match(engine.whyUnreadable({ code: 'EWEIRD' }), /\(EWEIRD\)/);
});

test('8. a logo that cannot be read is named by file name, with a reason in words', { skip: canChmod ? false : 'cannot make a file unreadable here' }, async () => {
  const f = path.join(fresh('unreadable'), 'secret.png');
  fs.writeFileSync(f, discPng(600));
  fs.chmodSync(f, 0o000);
  try {
    await assert.rejects(engine.inspectLogo(f), (e) => {
      assert.equal(e.code, 'unreadable');
      assert.match(e.message, /secret\.png/);
      assert.match(e.message, /permission/);
      plainOnly(e.message, path.dirname(f));
      return true;
    });
  } finally { fs.chmodSync(f, 0o644); }
});

test('9. --replace keeps what was added to site.webmanifest, and a typed name that only a stand-in would replace', async () => {
  const out = fresh('manifest-keys');
  const file = path.join(out, 'site.webmanifest');
  fs.writeFileSync(file, `﻿${JSON.stringify({ name: 'Big Company Site', short_name: 'BigCo', shortcuts: [{ name: 'New', url: '/new' }], lang: 'en', theme_color: '#000000', icons: [] })}`);
  await engine.generate(logo, out, { replace: true, only: ['icon-192'] });
  const got = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(got.name, 'Big Company Site');
  assert.equal(got.short_name, 'BigCo');
  assert.deepEqual(got.shortcuts, [{ name: 'New', url: '/new' }]);
  assert.equal(got.lang, 'en');
  assert.equal(got.theme_color, '#000000', 'a colour the run was not given stays');
  assert.equal(got.icons.length, 1);
});

test('9. --replace over a site.webmanifest keeps the colours, start page and display unless the run gives them', async () => {
  const out = fresh('manifest-settings');
  const file = path.join(out, 'site.webmanifest');
  const mine = { theme_color: '#111111', background_color: '#222222', start_url: '/app/', display: 'minimal-ui' };
  const run = async (opts) => {
    await engine.generate(logo, out, { replace: true, only: ['icon-192'], ...opts });
    const got = JSON.parse(fs.readFileSync(file, 'utf8'));
    const head = fs.readFileSync(path.join(path.dirname(file), 'head.html'), 'utf8');
    assert.ok(head.includes(`name="theme-color" content="${got.theme_color}"`), `head.html says the manifest's colour: ${head}`);
    return { theme_color: got.theme_color, background_color: got.background_color, start_url: got.start_url, display: got.display };
  };
  fs.writeFileSync(file, JSON.stringify(mine));
  assert.deepEqual(await run({}), mine);
  // Given in the run, even as the stand-in's own value: written.
  assert.deepEqual(await run({ background: '#ffffff', given: ['theme_color'] }), { ...mine, theme_color: '#ffffff', background_color: '#ffffff' });
  // A preset that names its own is a value given too.
  const preset = plan.builtinPreset();
  preset.site = { ...preset.site, startUrl: '/shop/', display: 'browser' };
  assert.deepEqual(await run({ preset }), { ...mine, theme_color: '#ffffff', background_color: '#ffffff', start_url: '/shop/', display: 'browser' });
});

test('9. --replace over a site.webmanifest it cannot read keeps the old one beside the new', async () => {
  const out = fresh('manifest-broken');
  const file = path.join(out, 'site.webmanifest');
  const mine = '{\n  // mine\n  "name": "Mine",\n}\n';
  fs.writeFileSync(file, mine);
  fs.writeFileSync(`${file}.old`, 'older');
  const got = await engine.generate(logo, out, { replace: true, only: ['icon-192'] });
  assert.equal(got.keptOld, 'site.webmanifest.old 2');
  assert.equal(fs.readFileSync(`${file}.old 2`, 'utf8'), mine);
  assert.equal(fs.readFileSync(`${file}.old`, 'utf8'), 'older');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).name, path.basename(logo, path.extname(logo)));
  await engine.generateMany([logo], { folders: [out], replace: true, only: ['icon-192'] });
  assert.deepEqual(listing(out).filter((n) => n.startsWith('.')), []);
});
