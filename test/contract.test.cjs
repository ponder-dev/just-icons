'use strict';

/*
 * The command-line contract every Just tool promises, so a script, an
 * assistant or the tool belt can drive it without guessing.
 *   node test/contract.test.cjs
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const png = require('../src/png.cjs');
const { tmp, discPng, electronPath } = require('./helpers.cjs');

const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const electron = electronPath();

const dir = tmp('justicons-contract');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

function run(args, opts = {}) {
  const env = { ...process.env, ...(electron ? { JUSTICONS_ELECTRON: electron } : {}) };
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir, timeout: 60000, env, ...opts });
  const lines = args.includes('--json') ? (r.stdout || '').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { ...r, lines };
}

fs.writeFileSync(path.join(dir, 'logo.png'), discPng(600));

test('--help, --version and --describe answer first and do no work', () => {
  const placements = [
    (flag) => ['--no-such-option', 'missing.png', flag],
    (flag) => ['logo.png', '--bogus', flag],
    (flag) => [flag, '-o', '-'],
    (flag) => ['--only', flag],
  ];
  for (const flag of ['--help', '-h', '--version', '-V', '--describe']) {
    for (const args of placements.map((p) => p(flag))) {
      const before = fs.readdirSync(dir).sort();
      const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] });
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
      assert.equal(r.stderr, '', `${args.join(' ')} said nothing on stderr`);
      assert.deepEqual(fs.readdirSync(dir).sort(), before, `${args.join(' ')} wrote nothing`);
    }
  }
});

test('--describe is the shared schema and matches --help', () => {
  const d = JSON.parse(run(['--describe']).stdout);
  assert.equal(d.schema, 'ponderdev.cli-describe/1');
  assert.equal(d.name, 'justicons');
  assert.equal(d.command, 'justicons');
  assert.equal(d.product, 'Just Icons');
  assert.equal(d.version, require('../package.json').version);
  assert.equal(d.network, false);
  assert.equal(d.kit, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'kit.lock'), 'utf8')).kit);
  assert.ok(Array.isArray(d.needs) && d.needs.some((n) => n.id === 'electron' && n.optional === true), 'Electron is named, and is optional (a PNG needs none)');
  assert.ok(d.accepts && d.emits && d.result && d.result.fields && d.guarantees.length);
  assert.deepEqual(d.accepts.extensions, ['.svg', '.png']);
  const help = run(['--help']).stdout;
  for (const o of d.options) for (const f of o.flags) assert.ok(help.includes(f), `--help lists ${f}`);
  assert.deepEqual(d.exitCodes.map((e) => e.code), [0, 1, 2, 3, 129, 130, 143]);
  assert.ok(!d.options.some((o) => o.flags.includes('-q')));
  assert.ok(!/(^|\s)-q[,\s]/.test(help));
  for (const code of ['usage', 'exists', 'not-a-logo', 'svg-unsafe', 'bad-preset', 'no-targets', 'no-renderer', 'render-failed', 'cancelled']) {
    assert.ok(code in d.result.errors, `error ${code} is described`);
  }
});

test('usage errors exit 2, as JSON under --json, with a done line', () => {
  const cases = [
    ['--bogus'], [], ['logo.png', 'second.png'], ['logo.png', '-o'], ['logo.png', '-o', ''], ['logo.png', '-o', '-'],
    ['logo.png', '--background', 'red'], ['logo.png', '--background'], ['logo.png', '--only', ','], ['logo.png', '-q'],
    ['missing.png'], ['logo.png', '--preset', 'missing.json'], ['logo.png', '--small-logo', 'missing.svg'], ['--write-preset'],
  ];
  for (const args of cases) {
    const r = run([...args, '--json']);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.equal(r.lines[0].type, 'error', args.join(' '));
    assert.equal(r.lines[0].ok, false);
    assert.equal(r.lines[0].code, 'usage');
    assert.ok(r.stderr.includes(r.lines[0].message.split('\n')[0]), 'the sentence is on stderr too');
    assert.equal(r.lines.at(-1).type, 'done');
    assert.equal(r.lines.at(-1).exit, 2);
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['logo.png'], 'none of them wrote anything');
});

test('-o - is refused before anything is read', () => {
  const r = run(['logo.png', '-o', '-']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /stdout/);
});

test('a result line carries input, output and bytes, and the done line counts', () => {
  const r = run(['logo.png', '-o', 'shape', '--only', 'icon-32', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const [result, done] = r.lines;
  assert.equal(result.type, 'result');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'generate');
  assert.equal(result.input, path.join(dir, 'logo.png'));
  assert.equal(result.output, path.join(dir, 'shape'));
  assert.equal(result.folder, result.output);
  assert.equal(result.bytes, result.outputs.reduce((n, o) => n + o.bytes, 0));
  assert.equal(result.bytes, fs.statSync(path.join(dir, 'shape', 'icon-32.png')).size);
  assert.deepEqual(result.outputs[0], { id: 'icon-32', file: 'icon-32.png', path: path.join(dir, 'shape', 'icon-32.png'), kind: 'image', format: 'png', width: 32, height: 32, bytes: result.bytes });
  assert.deepEqual(done, { type: 'done', ok: true, results: 1, skipped: 0, failed: 0, exit: 0 });
  assert.equal(r.stderr, '');
});

test('--dry-run writes nothing and names the output', () => {
  const before = fs.readdirSync(dir).sort();
  const r = run(['logo.png', '--dry-run', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.lines[0].dryRun, true);
  assert.equal(r.lines[0].output, path.join(dir, 'logo (icons)'));
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
});

test('--progress puts JSON progress lines on stderr and leaves stdout alone', () => {
  const r = run(['logo.png', '-o', 'prog', '--json', '--progress']);
  assert.equal(r.status, 0, r.stderr);
  const progress = r.stderr.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(progress.length > 3);
  let last = -1;
  for (const p of progress) {
    assert.equal(p.type, 'progress');
    assert.ok(['read', 'render', 'write', 'sheet'].includes(p.stage));
    assert.ok(p.percent >= 0 && p.percent <= 100 && p.percent >= last);
    last = p.percent;
  }
  assert.deepEqual(r.lines.map((l) => l.type), ['result', 'done']);
});

test('the same logo makes the same bytes in two runs', () => {
  const hash = (folder) => crypto.createHash('sha256').update(fs.readdirSync(path.join(dir, folder)).sort().map((n) => fs.readFileSync(path.join(dir, folder, n))).reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0))).digest('hex');
  run(['logo.png', '-o', 'same-1', '--quiet']);
  run(['logo.png', '-o', 'same-2', '--quiet']);
  assert.equal(hash('same-1'), hash('same-2'));
});

test('an unreadable logo is exit 1 with its own word', { skip: process.platform === 'win32' || process.getuid() === 0 }, () => {
  const f = path.join(dir, 'locked.png');
  fs.writeFileSync(f, discPng(600));
  fs.chmodSync(f, 0o000);
  let r;
  // Put back whatever happens, so a failed run never leaves a file nothing can read.
  try { r = run(['locked.png', '--json']); } finally { fs.chmodSync(f, 0o644); }
  assert.equal(r.status, 1);
  assert.equal(r.lines[0].code, 'unreadable');
  assert.equal(r.lines.at(-1).exit, 1);
});

/*
 * Stopped halfway, a run removes what it made and exits with the signal's
 * code. A big noisy PNG, so the decode is still going when the signal lands.
 */
function bigPng(file, side) {
  const rowBytes = side * 4;
  const raw = Buffer.alloc((rowBytes + 1) * side);
  for (let y = 0; y < side; y++) crypto.randomFillSync(raw, y * (rowBytes + 1) + 1, rowBytes);
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, 'latin1'); body.copy(out, 8);
    out.writeUInt32BE(png.crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0); ihdr.writeUInt32BE(side, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([png.encode(1, 1, Buffer.alloc(4)).subarray(0, 8), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]));
}

for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
  test(`${signal} stops a run, leaves no folder and no part file, and exits ${code}`, { skip: process.platform === 'win32', timeout: 120000 }, async () => {
    const big = path.join(dir, `big-${code}.png`);
    bigPng(big, 3000);
    const out = path.join(dir, `big-${code}-icons`);
    const child = spawn(process.execPath, [CLI, big, '-o', out, '--json', '--progress'], { cwd: dir });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    await new Promise((resolve) => { child.stderr.on('data', function first() { child.stderr.off('data', first); resolve(); }); });
    child.kill(signal);
    const status = await new Promise((resolve) => child.on('exit', (c) => resolve(c)));
    assert.equal(status, code);
    assert.equal(fs.existsSync(out), false, 'no folder');
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.part-')), [], 'no part file');
    const lines = stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines[0].code, 'cancelled');
    assert.equal(lines.at(-1).exit, code);
    fs.rmSync(big, { force: true });
  });
}

test('a folder that cannot be written is one plain line, its name and the reason, no path and no system error', { skip: process.platform === 'win32' || process.getuid() === 0 }, () => {
  const locked = path.join(dir, 'locked-out');
  fs.mkdirSync(locked);
  fs.chmodSync(locked, 0o555);
  let r;
  try { r = run(['logo.png', '-o', path.join(locked, 'logo (icons)'), '--json']); } finally { fs.chmodSync(locked, 0o755); }
  assert.equal(r.status, 1);
  const err = r.lines.find((l) => l.type === 'error' || l.code);
  assert.equal(err.code, 'write-failed');
  for (const text of [err.message, r.stderr]) {
    assert.match(text, /logo \(icons\)/);
    assert.match(text, /permission/);
    assert.doesNotMatch(text, /EACCES|mkdir|\/(tmp|var|Users)/);
  }
});
