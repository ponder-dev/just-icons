'use strict';

/* The command line as a person or a script drives it.  node test/cli.test.cjs */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const png = require('../src/png.cjs');
const plan = require('../src/plan.js');
const { SVG, tmp, discPng, listing } = require('./helpers.cjs');

const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');

const dir = tmp('justicons-cli');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

function run(args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir, timeout: 60000, ...opts, env });
  const lines = args.includes('--json') ? (r.stdout || '').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { ...r, lines };
}

fs.writeFileSync(path.join(dir, 'logo.png'), discPng(600));
fs.writeFileSync(path.join(dir, 'logo.svg'), SVG);

test('a bare PNG makes a folder beside it, named after it, and prints the path', () => {
  const r = run(['logo.png', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(dir, 'logo (icons)'));
  assert.ok(fs.existsSync(path.join(dir, 'logo (icons)', 'favicon.ico')));
  assert.equal(r.stderr, '');
});

test('a second run counts up, never over the first', () => {
  const r = run(['logo.png', '--quiet']);
  assert.equal(r.stdout.trim(), path.join(dir, 'logo (icons) 2'));
  assert.equal(run(['logo.png', '--quiet']).stdout.trim(), path.join(dir, 'logo (icons) 3'));
});

test('a person reads what was made on stderr, with sizes, and the folder alone on stdout', () => {
  const r = run(['logo.png', '-o', 'people']);
  assert.equal(r.stdout.trim(), path.join(dir, 'people'));
  assert.match(r.stderr, /icon-192\.png {2}192 px/);
  assert.match(r.stderr, /12? files?|\d+ files/);
});

test('-o into a folder that exists is fine if nothing in it clashes, and a clash says what and how', () => {
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), 'site');
  assert.equal(run(['logo.png', '-o', 'public', '--quiet']).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'public', 'index.html'), 'utf8'), 'site');
  const again = run(['logo.png', '-o', 'public']);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already there/);
  assert.match(again.stderr, /--replace/);
  assert.equal(run(['logo.png', '-o', 'public', '--replace', '--quiet']).status, 0);
});

test('--only, --background and --sheet', () => {
  const r = run(['logo.png', '-o', 'few', '--only', 'icon-32,apple', '--background', '#102030', '--sheet', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(listing(path.join(dir, 'few')), ['apple-touch-icon.png', 'head.html', 'icon-32.png', 'preview.html']);
  const d = png.decode(fs.readFileSync(path.join(dir, 'few', 'apple-touch-icon.png')));
  assert.deepEqual([...d.rgba.subarray(0, 4)], [0x10, 0x20, 0x30, 255]);
  const sub = run(['logo.png', '-o', 'few3', '--only', 'icon-192', '--background', '#102030', '--json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'few3', 'site.webmanifest'), 'utf8')).background_color, '#102030', 'the splash colour follows --background');
  assert.equal(sub.status, 0);
  const bad = run(['logo.png', '-o', 'few2', '--only', 'nope', '--json']);
  assert.equal(bad.status, 2);
  assert.match(bad.lines[0].message, /nope/);
  assert.equal(fs.existsSync(path.join(dir, 'few2')), false);
});

test('--dry-run lists and writes nothing', () => {
  const r = run(['logo.png', '-o', 'dry', '--dry-run', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.lines[0].dryRun, true);
  assert.equal(r.lines[0].bytes, null);
  assert.ok(r.lines[0].outputs.some((o) => o.file === 'icon-512.png' && o.bytes === undefined || o.bytes === null));
  assert.equal(fs.existsSync(path.join(dir, 'dry')), false);
});

test('--list-targets prints a table, and JSON with every default filled', () => {
  const t = run(['--list-targets']);
  assert.equal(t.status, 0);
  assert.match(t.stdout, /on {3}favicon +web +favicon\.ico +16\+32\+48px/);
  assert.match(t.stdout, /off {2}app-icon-1024/);
  const j = run(['--list-targets', '--json']);
  assert.equal(j.lines[0].action, 'list-targets');
  assert.equal(j.lines[0].targets.length, plan.builtinPreset().targets.length);
  assert.ok(j.lines[0].targets.every((x) => 'shape' in x && 'padding' in x && 'enabled' in x));
});

test('--write-preset writes the built-in preset, loads back identically, and never over a file', () => {
  const r = run(['--write-preset', 'mine.json', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'mine.json'), 'utf8'));
  assert.deepEqual(saved, plan.validatePreset(plan.builtinPreset()).preset);
  const again = run(['--write-preset', 'mine.json', '--json']);
  assert.equal(again.status, 2);
  assert.equal(again.lines[0].code, 'exists');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'mine.json'), 'utf8')), saved);
});

test('--preset: edited, switched off, and added targets are honoured; a bad one exits 1 naming the field', () => {
  const preset = JSON.parse(fs.readFileSync(path.join(dir, 'mine.json'), 'utf8'));
  preset.targets.find((t) => t.id === 'icon-512').enabled = false;
  preset.targets.push({ id: 'round', group: 'custom', file: 'round-100.png', format: 'png', size: 100, shape: 'circle', background: '#ff00ff' });
  preset.site.name = 'My Shop';
  fs.writeFileSync(path.join(dir, 'edited.json'), JSON.stringify(preset));
  const r = run(['logo.png', '-o', 'edited-out', '--preset', 'edited.json', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const files = listing(path.join(dir, 'edited-out'));
  assert.ok(files.includes('round-100.png'));
  assert.ok(!files.includes('icon-512.png'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'edited-out', 'site.webmanifest'), 'utf8')).name, 'My Shop');
  preset.targets[0].size = 1;
  preset.targets[0].file = '../x.ico';
  fs.writeFileSync(path.join(dir, 'broken.json'), JSON.stringify(preset));
  const bad = run(['logo.png', '-o', 'broken-out', '--preset', 'broken.json', '--json']);
  assert.equal(bad.status, 1);
  assert.equal(bad.lines[0].code, 'bad-preset');
  assert.ok(bad.lines[0].problems.length >= 1);
  assert.equal(fs.existsSync(path.join(dir, 'broken-out')), false);
  assert.equal(run(['logo.png', '--preset', 'nope.json', '--json']).status, 2);
});

test('things that are not logos exit 1 with their own word', () => {
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello');
  fs.writeFileSync(path.join(dir, 'evil.svg'), '<svg viewBox="0 0 1 1"><script>1</script></svg>');
  const t = run(['notes.txt', '--json']);
  assert.equal(t.status, 1);
  assert.equal(t.lines[0].code, 'not-a-logo');
  const e = run(['evil.svg', '--json']);
  assert.equal(e.status, 1);
  assert.equal(e.lines[0].code, 'svg-unsafe');
  assert.equal(run(['missing.png', '--json']).status, 2);
  // A folder is a folder of logos now: one with several is a usage error (see the folder tests below).
  assert.equal(run(['.', '--json']).lines[0].code, 'usage');
});

test('an SVG logo through the command line', () => {
  const r = run(['logo.svg', '-o', 'svg-out', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const result = r.lines[0];
  assert.ok(result.outputs.some((o) => o.file === 'favicon.svg'));
  assert.equal(png.readHeader(fs.readFileSync(path.join(dir, 'svg-out', 'icon-16.png'))).width, 16);
});

test('an SVG the drawer cannot read fails the logo with one plain sentence, writes nothing, exits 1', () => {
  // Plain shapes as far as the safety check goes, but not well formed, so resvg refuses it.
  fs.writeFileSync(path.join(dir, 'torn.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"></svg>');
  const r = run(['torn.svg', '-o', 'half', '--json']);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.lines.some((l) => l.type === 'result'), false, 'never a result with targets missing');
  const errors = r.lines.filter((l) => l.type === 'error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'failed');
  assert.ok(!errors[0].message.includes('\n') && /could not be drawn/.test(errors[0].message), errors[0].message);
  assert.doesNotMatch(errors[0].message, /Electron/);
  assert.equal(r.lines.at(-1).exit, 1);
  assert.equal(fs.existsSync(path.join(dir, 'half')), false, 'nothing written');
  const none = run(['torn.svg', '-o', 'none', '--only', 'icon-32', '--json']);
  assert.equal(none.status, 1);
  assert.equal(fs.existsSync(path.join(dir, 'none')), false, 'nothing usable, nothing written');
});

test('--help and --describe no longer mention Electron or its variable', () => {
  const help = run(['--help']).stdout + run(['--describe']).stdout;
  assert.doesNotMatch(help, /Electron|JUSTICONS_ELECTRON|no-renderer/);
});

test('a name that starts with a dash is reached after --', () => {
  fs.writeFileSync(path.join(dir, '-odd.png'), discPng(600));
  const r = run(['--only', 'icon-32', '-o', 'odd-out', '--quiet', '--', '-odd.png']);
  assert.equal(r.status, 0, r.stderr);
});

test('a Windows device name is refused for -o', () => {
  const r = run(['logo.png', '-o', 'NUL', '--json']);
  assert.equal(r.status, 2);
  assert.match(r.lines[0].message, /device/);
});

test('--json shares its top keys with the other site tools: tool, version, input, fetched, outputs, warnings as {code, message}, ok', () => {
  const r = run(['logo.png', '--json', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  const res = r.lines.find((l) => l.type === 'result');
  assert.equal(res.tool, 'justicons');
  assert.equal(res.version, require('../package.json').version);
  assert.equal(res.ok, true);
  assert.equal(path.basename(res.input), 'logo.png');
  assert.deepEqual(res.fetched, []);
  assert.ok(Array.isArray(res.outputs) && res.outputs.every((o) => o.path && o.kind));
  assert.ok(Array.isArray(res.warnings) && res.warnings.every((w) => typeof w.code === 'string' && typeof w.message === 'string'));
});

/* --- --padding, --name, --theme-color, and the Mac icon ------------------- */

test('--padding takes 0 to 0.3 and nothing else', () => {
  for (const bad of ['0.5', '-0.1', 'big', '30%', '1e-1']) {
    const r = run(['logo.png', '-o', 'pad-bad', '--padding', bad === '-0.1' ? '=-0.1' : bad, '--dry-run']);
    assert.equal(r.status, 2, `${bad}: ${r.stderr}`);
  }
  const r = run(['logo.png', '-o', 'pad-bad', '--padding=0.5', '--dry-run']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--padding 0\.5: give a number from 0 to 0\.3/);
  assert.equal(run(['logo.png', '-o', 'pad-ok', '--padding', '0', '--dry-run']).status, 0);
  assert.equal(run(['logo.png', '-o', 'pad-ok', '--padding', '0.3', '--dry-run']).status, 0);
});

test('--padding 0 makes an app icon that is the logo, edge to edge, and --only app writes the .icns too', () => {
  const r = run(['logo.png', '-o', 'finished', '--only', 'app', '--padding', '0', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(listing(path.join(dir, 'finished')), ['app-icon-1024.png', 'app-icon-128.png', 'app-icon-256.png', 'app-icon-512.png', 'app.icns', 'app.ico']);
  const d = png.decode(fs.readFileSync(path.join(dir, 'finished', 'app-icon-512.png')));
  const logo = png.decode(fs.readFileSync(path.join(dir, 'logo.png')));
  assert.equal(d.rgba[3], 0, 'no rounded tile and no background');
  assert.equal(d.rgba[(256 * 512 + 256) * 4 + 3], 255);
  assert.equal(logo.width, 600);
  const ico = png.readIco(fs.readFileSync(path.join(dir, 'finished', 'app.ico')));
  assert.deepEqual(ico.map((p) => p.width), [16, 20, 24, 32, 40, 48, 64, 128, 256]);
});

test('--name and --theme-color reach the manifest, the head lines and the short name', () => {
  const r = run(['logo.png', '-o', 'named', '--only', 'icon-192', '--name', 'Acme Rocket Company', '--theme-color', '#23405E', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'named', 'site.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Acme Rocket Company');
  assert.equal(manifest.short_name, 'Acme Rocket');
  assert.equal(manifest.theme_color, '#23405e');
  assert.match(fs.readFileSync(path.join(dir, 'named', 'head.html'), 'utf8'), /<meta name="theme-color" content="#23405e">/);
  const bad = run(['logo.png', '-o', 'named-bad', '--theme-color', 'blue', '--dry-run']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--theme-color blue: give a colour like #23405e/);
});

test('--list-targets and --describe know the Mac icon and the new options', () => {
  const t = run(['--list-targets']);
  assert.match(t.stdout, /off\s+app-icns\s+app\s+app\.icns\s+16 to 1024px/);
  assert.match(t.stdout, /app-ico.*16\+20\+24\+32\+40\+48\+64\+128\+256px/);
  const d = JSON.parse(run(['--describe']).stdout);
  const names = d.options.map((o) => o.flags[0]);
  for (const flag of ['--padding', '--name', '--theme-color']) assert.ok(names.includes(flag), flag);
  assert.ok(d.emits.extensions.includes('.icns'));
  assert.ok(d.emits.mediaTypes.includes('image/icns'));
});

/* --- the red-team round: option values, and options that did nothing ---------------------- */

test('--padding -0.1 and --padding=-0.1 get the range message, not "needs a value"', () => {
  for (const args of [['--padding', '-0.1'], ['--padding=-0.1']]) {
    const r = run(['logo.png', ...args, '--dry-run']);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /give a number from 0 to /);
    assert.doesNotMatch(r.stderr, /needs a value/);
  }
});

test('--name=-x is taken as given, and a blank or missing --name is the logo\'s file name', () => {
  const made = (out, args, logo = 'logo.png') => {
    const r = run([logo, '-o', out, '--only', 'icon-192', '--quiet', ...args]);
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(fs.readFileSync(path.join(dir, out, 'site.webmanifest'), 'utf8'));
    return [got.name, got.short_name];
  };
  assert.deepEqual(made('dashname', ['--name=-x']), ['-x', '-x']);
  fs.copyFileSync(path.join(dir, 'logo.png'), path.join(dir, 'logo-acme.v2 big one.png'));
  [[], ['--name='], ['--name', ''], ['--name', '   ']].forEach((args, i) => {
    assert.deepEqual(made(`blankname${i}`, args, 'logo-acme.v2 big one.png'), ['logo-acme.v2 big one', 'logo-acme.v2'], args.join('|'));
  });
});

test('--name and --theme-color that no written file holds are said not to have been used', () => {
  const r = run(['logo.png', '-o', 'unused', '--only', 'app', '--name', 'Acme', '--theme-color', '#23405e', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const result = r.lines.find((l) => l.type === 'result');
  const codes = result.warnings.filter((w) => w.code === 'option-unused').map((w) => w.message);
  assert.equal(codes.length, 2);
  assert.match(codes[0], /--name was not used/);
  assert.match(codes[1], /--theme-color was not used/);
  const used = run(['logo.png', '-o', 'used', '--only', 'icon-192', '--name', 'Acme', '--theme-color', '#23405e', '--json']);
  assert.equal(used.lines.find((l) => l.type === 'result').warnings.filter((w) => w.code === 'option-unused').length, 0);
});

/* --- a folder of logos ------------------------------------------------------ */

const UNSAFE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><script>alert(1)</script></svg>';
function logos(name, files) {
  const d = path.join(dir, name);
  fs.mkdirSync(d, { recursive: true });
  for (const [f, data] of Object.entries(files)) fs.writeFileSync(path.join(d, f), data);
  return name;
}
const kids = (name) => fs.readdirSync(path.join(dir, name)).sort();

test('a folder with one usable logo uses it, the others in it being no logos', () => {
  logos('one', { 'brand.png': discPng(300), 'notes.txt': 'x', 'bad.svg': UNSAFE });
  const r = run(['one', '--only', 'icon-32', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(dir, 'one', 'brand (icons)'));
  assert.deepEqual(kids('one'), ['bad.svg', 'brand (icons)', 'brand.png', 'notes.txt']);
});

test('a folder with several logos and no --pick is a usage error that lists them and says to use --pick', () => {
  logos('several', { 'a.png': discPng(300), 'b.png': discPng(300), 'c.png': discPng(300), 'bad.svg': UNSAFE });
  const r = run(['several', '--json']);
  assert.equal(r.status, 2);
  const err = r.lines.find((l) => l.type === 'error');
  assert.equal(err.code, 'usage');
  for (const n of ['a.png', 'b.png', 'c.png']) assert.match(err.message, new RegExp(n.replace('.', '\\.')));
  assert.match(err.message, /--pick/);
  assert.match(err.message, /bad\.svg/, 'the one that cannot be used is said too');
  assert.deepEqual(kids('several'), ['a.png', 'b.png', 'bad.svg', 'c.png'], 'nothing was written');
  assert.match(run(['several']).stderr, /--pick all/);
});

test('--pick all makes every usable logo its own folder, and --json has a result for each', () => {
  logos('all', { 'a.png': discPng(300), 'b.png': discPng(400), 'bad.svg': UNSAFE });
  const r = run(['all', '--pick', 'all', '--only', 'icon-32,icon-192', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const results = r.lines.filter((l) => l.type === 'result');
  assert.equal(results.length, 2);
  assert.deepEqual(results.map((x) => x.logo), ['a.png', 'b.png']);
  assert.deepEqual(results.map((x) => path.basename(x.folder)), ['a (icons)', 'b (icons)']);
  for (const x of results) {
    assert.equal(x.action, 'generate');
    assert.deepEqual(x.outputs.filter((o) => o.kind === 'image').map((o) => o.file).sort(), ['icon-192.png', 'icon-32.png']);
    assert.ok(fs.existsSync(path.join(x.folder, 'icon-32.png')));
  }
  assert.equal(r.lines[r.lines.length - 1].type, 'done');
  assert.equal(r.lines[r.lines.length - 1].results, 2);
  assert.ok(results.some((x) => x.warnings.some((w) => w.code === 'logo-left-out' && /bad\.svg/.test(w.message))), 'the unusable one is said to be left out');
});

test('--pick with names makes just those; a name that is not there is a usage error that lists what is', () => {
  logos('names', { 'a.png': discPng(300), 'b.png': discPng(300), 'c.png': discPng(300) });
  const r = run(['names', '--pick', 'c.png,a.png', '--only', 'icon-32', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [path.join(dir, 'names', 'c (icons)'), path.join(dir, 'names', 'a (icons)')]);
  assert.deepEqual(kids('names'), ['a (icons)', 'a.png', 'b.png', 'c (icons)', 'c.png']);
  const miss = run(['names', '--pick', 'a.png,zzz.png', '--json']);
  assert.equal(miss.status, 2);
  const err = miss.lines.find((l) => l.type === 'error');
  assert.match(err.message, /zzz\.png/);
  assert.match(err.message, /b\.png/, 'lists what is in the folder');
  assert.equal(fs.existsSync(path.join(dir, 'names', 'a (icons) 2')), false, 'nothing was started');
  assert.equal(run(['names', '--pick', '../logo.png', '--json']).status, 2);
});

test('--pick naming an unsafe SVG fails with the reason and writes nothing, for any of the logos', () => {
  logos('picky', { 'a.png': discPng(300), 'bad.svg': UNSAFE });
  const r = run(['picky', '--pick', 'a.png,bad.svg', '--json']);
  assert.equal(r.status, 1);
  const err = r.lines.find((l) => l.type === 'error');
  assert.equal(err.code, 'svg-unsafe');
  assert.match(err.message, /bad\.svg/);
  assert.deepEqual(kids('picky'), ['a.png', 'bad.svg']);
});

test('a folder with no logo says so plainly; --pick without a folder is refused', () => {
  logos('empty', { 'notes.txt': 'x', 'bad.svg': UNSAFE });
  const r = run(['empty', '--json']);
  assert.equal(r.status, 2);
  assert.match(r.lines.find((l) => l.type === 'error').message, /no logo/i);
  const file = run(['logo.png', '--pick', 'all', '--json']);
  assert.equal(file.status, 2);
  assert.match(file.lines.find((l) => l.type === 'error').message, /--pick goes with a folder/);
});

test('-o with a folder of logos holds each logo\'s own folder; --dry-run writes nothing', () => {
  logos('into', { 'a.png': discPng(300), 'b.png': discPng(300) });
  const r = run(['into', '--pick', 'all', '--only', 'icon-32', '-o', 'made', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'made')).sort(), ['a (icons)', 'b (icons)']);
  const dry = run(['into', '--pick', 'all', '--dry-run', '--json']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.lines.filter((l) => l.type === 'result').length, 2);
  assert.deepEqual(kids('into'), ['a.png', 'b.png']);
});

test('--help and --describe say how a folder is taken', () => {
  assert.match(run(['--help']).stdout, /--pick/);
  const d = JSON.parse(run(['--describe']).stdout);
  assert.ok(d.options.some((o) => o.flags.includes('--pick')));
  assert.match(JSON.stringify(d.arguments), /folder/);
  assert.match(JSON.stringify(d.result), /logo/);
});

test('a switch written =false is off: --replace=false and --dry-run=false are honoured', () => {
  const d = tmp('justicons-switch');
  fs.writeFileSync(path.join(d, 'a.png'), discPng(64));
  const out = path.join(d, 'out');
  assert.equal(run(['a.png', '-o', 'out', '--only', 'icon-32'], { cwd: d }).status, 0);
  fs.writeFileSync(path.join(out, 'icon-32.png'), 'mine');
  assert.equal(run(['a.png', '-o', 'out', '--only', 'icon-32', '--replace=false'], { cwd: d }).status, 2);
  assert.equal(fs.readFileSync(path.join(out, 'icon-32.png'), 'utf8'), 'mine');
  assert.equal(run(['a.png', '-o', 'made', '--only', 'icon-32', '--dry-run=false', '--json=true', '--help=false'], { cwd: d }).stdout.includes('"type":"done"'), true);
  assert.ok(fs.existsSync(path.join(d, 'made', 'icon-32.png')));
  assert.equal(run(['a.png', '-o', 'other', '--dry-run=maybe'], { cwd: d }).status, 2);
});

test('a folder of logos run again with -o and --replace replaces its own folders', () => {
  const d = tmp('justicons-again');
  fs.mkdirSync(path.join(d, 'logos'));
  for (const name of ['a.png', 'b.png']) fs.writeFileSync(path.join(d, 'logos', name), discPng(64));
  const args = ['logos', '--pick', 'all', '-o', 'out', '--only', 'icon-32'];
  assert.equal(run(args, { cwd: d }).status, 0);
  fs.writeFileSync(path.join(d, 'out', 'a (icons)', 'mine.txt'), 'mine');
  assert.equal(run([...args, '--replace'], { cwd: d }).status, 0);
  assert.deepEqual(listing(path.join(d, 'out')), ['a (icons)', 'b (icons)']);
  assert.ok(listing(path.join(d, 'out', 'a (icons)')).includes('mine.txt'));
  assert.equal(run(args, { cwd: d }).status, 0);
  assert.deepEqual(listing(path.join(d, 'out')), ['a (icons)', 'a (icons) 2', 'b (icons)', 'b (icons) 2']);
});

test('--replace keeps the manifest\'s own theme colour and name until the command line gives them', () => {
  const d = tmp('justicons-given');
  fs.writeFileSync(path.join(d, 'a.png'), discPng(64));
  fs.mkdirSync(path.join(d, 'site'));
  const file = path.join(d, 'site', 'site.webmanifest');
  fs.writeFileSync(file, JSON.stringify({ name: 'Mine', short_name: 'Me', theme_color: '#111111' }));
  const run1 = (extra) => {
    assert.equal(run(['a.png', '-o', 'site', '--only', 'icon-192', '--replace', ...extra], { cwd: d }).status, 0);
    const got = JSON.parse(fs.readFileSync(file, 'utf8'));
    return [got.name, got.short_name, got.theme_color];
  };
  assert.deepEqual(run1([]), ['Mine', 'Me', '#111111']);
  assert.deepEqual(run1(['--theme-color', '#ffffff', '--name', 'My Site']), ['My Site', 'My Site', '#ffffff']);
});

test('--replace without -o leaves a folder that is there alone, and says how to name it', () => {
  const d = tmp('justicons-replace-new');
  fs.mkdirSync(path.join(d, 'logos'));
  for (const name of ['a.png', 'b.png']) fs.writeFileSync(path.join(d, 'logos', name), discPng(64));
  fs.writeFileSync(path.join(d, 'mark.png'), discPng(64));
  for (const [input, extra, first, how] of [
    ['mark.png', [], 'mark (icons)', /name it with -o\./],
    ['logos', ['--pick', 'all'], path.join('logos', 'a (icons)'), /with -o, name the folder that holds it\./],
  ]) {
    const args = [input, ...extra, '--only', 'icon-32'];
    assert.equal(run(args, { cwd: d }).status, 0);
    fs.writeFileSync(path.join(d, first, 'icon-32.png'), 'mine');
    const got = run([...args, '--replace', '--json'], { cwd: d });
    assert.equal(got.status, 0);
    const said = got.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.type === 'result')[0].warnings.find((w) => w.code === 'replace-new-folder');
    assert.match(said.message, how);
    assert.ok(said.message.includes(`${path.basename(first)} is already there`), said.message);
    assert.equal(fs.readFileSync(path.join(d, first, 'icon-32.png'), 'utf8'), 'mine');
    assert.ok(fs.existsSync(path.join(d, `${first} 2`, 'icon-32.png')));
  }
  // Nothing there yet: nothing to say.
  fs.writeFileSync(path.join(d, 'new.png'), discPng(64));
  assert.doesNotMatch(run(['new.png', '--only', 'icon-32', '--replace'], { cwd: d }).stderr, /already there/);
});

test('a folder with more than 500 logos says how many were not read, as the window does', () => {
  const d = tmp('justicons-many');
  fs.mkdirSync(path.join(d, 'logos'));
  const one = discPng(16);
  for (let i = 1; i <= 501; i++) fs.writeFileSync(path.join(d, 'logos', `l${String(i).padStart(3, '0')}.png`), one);
  const got = run(['logos', '--pick', 'all', '--only', 'icon-32', '--dry-run'], { cwd: d });
  assert.equal(got.status, 0);
  assert.match(got.stderr, /Only the first 500 logos in the folder are read; 1 more was left out\./);
  assert.match(run(['logos', '--only', 'icon-32'], { cwd: d }).stderr, /Only the first 500 logos/);
  const json = run(['logos', '--pick', 'l001.png', '--only', 'icon-32', '--dry-run', '--json'], { cwd: d });
  assert.doesNotMatch(json.stdout, /folder-cut/, 'a logo named by hand was read');
});
