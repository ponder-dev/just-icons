#!/usr/bin/env node
'use strict';

/*
 * Just Icons on the command line.
 *
 * The decisions live in plan.js and the work in engine.cjs, so this is a
 * wrapper, not a second implementation: the window and this make identical
 * files from identical input. The folder path goes to stdout so it pipes;
 * messages and progress go to stderr; with --json stdout carries JSON lines
 * and nothing else (CONTRACT.md section 4).
 */

const fs = require('node:fs');
const path = require('node:path');

const plan = require('./plan.js');
const engine = require('./engine.cjs');
const { switchOn } = require('./kit/options.cjs');

const VERSION = require('../package.json').version;

const OPTIONS = [
  { flags: ['-o', '--output'], name: 'output', metavar: 'folder', type: 'path', default: null, help: 'the folder for the icons. Defaults to a new folder beside the logo, named after it with (icons) on the end ("name (icons)", then "name (icons) 2"). A folder that already exists is fine: any file this would write that is already in it stops the run, unless --replace. With a folder of logos, -o is the folder that holds one "name (icons)" folder for each logo, not the icons folder itself. "-" is refused.' },
  { flags: ['--preset'], name: 'preset', metavar: 'file.json', type: 'path', default: null, help: 'a preset file of targets and site facts, in place of the built-in one. Write the built-in one out to edit with --write-preset.' },
  { flags: ['--only'], name: 'only', metavar: 'a,b', type: 'string', default: null, help: 'make only these targets, by id or by group (web, apple, pwa, android, app). Naming a target that is switched off in the preset makes it anyway: --only app makes the optional app icon group.' },
  { flags: ['--background'], name: 'background', metavar: '#hex', type: 'string', default: null, help: 'the colour behind the icons whose background is "auto" (the Apple touch icon and the maskable icon). Left out, it is the logo\'s own edge colour when the logo is a tile that has one (so a rounded tile gets no white corners), for a tile with no single edge colour (a gradient) its own edge stretched outward, and for a bare mark the preset\'s site background colour. A rounded tile fills the Apple touch icon edge to edge.' },
  { flags: ['--padding'], name: 'padding', metavar: '0-0.3', type: 'number', default: null, help: 'the space round the logo on every icon, as a fraction of its size (0.1 is ten per cent), whatever each target says. 0 means the logo is already a finished icon: no space, no shape cut out of it and no background added, on every target (an icon that has to be solid keeps its background). Left out, each target uses its own.' },
  { flags: ['--name'], name: 'name', metavar: 'text', type: 'string', default: null, help: 'the name of the site or app, for site.webmanifest and the page title of the sheet. Also the short name, cut to 12 characters (whole ones, never half an emoji) at a space when it is longer. Defaults to the preset\'s. Said so when no file written holds it.' },
  { flags: ['--theme-color'], name: 'themeColor', metavar: '#hex', type: 'string', default: null, help: 'the colour of the browser bar, for the theme-color line in head.html and site.webmanifest. Defaults to the preset\'s. Said so when no file written holds it.' },
  { flags: ['--small-logo'], name: 'smallLogo', metavar: 'file.svg', type: 'path', default: null, help: 'a simpler mark for the 16 pixel sizes, for a logo with fine detail. Drawn instead of the logo wherever a target says "small" (16 pixel targets by default).' },
  { flags: ['--pick'], name: 'pick', metavar: 'a.svg,b.png | all', type: 'string', default: null, help: 'with a folder in place of a logo: which of the logos in it to use, by file name, or all for every one that can be used. Each makes its own folder of icons, named after it. Without --pick a folder with exactly one usable logo uses it, and one with several is a usage error that lists them.' },
  { flags: ['--sheet'], name: 'sheet', type: 'boolean', default: false, help: 'also write preview.html: every icon on a light and a dark page, and the maskable icon under three crops.' },
  { flags: ['--replace'], name: 'replace', type: 'boolean', default: false, help: 'replace files of the same name that are already in the folder. Only the files this run writes, and never the logo.' },
  { flags: ['--list-targets'], name: 'listTargets', type: 'boolean', default: false, help: 'print the targets in the preset (the built-in one unless --preset) and stop. Writes nothing.' },
  { flags: ['--write-preset'], name: 'writePreset', metavar: 'file.json', type: 'path', default: null, help: 'write the built-in preset to a new file, to edit and share. Never over a file that exists.' },
  { flags: ['--dry-run'], name: 'dryRun', type: 'boolean', default: false, help: 'say which files would be written and stop. Writes nothing.' },
  { flags: ['--json'], name: 'json', type: 'boolean', default: false, help: 'JSON lines on stdout: a result (or an error), then a done line. Nothing else goes to stdout.' },
  { flags: ['--progress'], name: 'progress', type: 'boolean', default: false, help: 'with --json, progress as JSON lines on stderr.' },
  { flags: ['--quiet'], name: 'quiet', type: 'boolean', default: false, help: 'say nothing but errors.' },
  { flags: ['-h', '--help'], name: 'help', type: 'boolean', default: false, help: 'print this and stop.' },
  { flags: ['-V', '--version'], name: 'version', type: 'boolean', default: false, help: 'print the version and stop.' },
  { flags: ['--describe'], name: 'describe', type: 'boolean', default: false, help: 'print what this tool accepts, makes and promises, as JSON, and stop.' },
];

const EXIT = [
  { code: 0, meaning: 'Done: every target that was asked for was written.' },
  { code: 1, meaning: 'Failed: not a logo this reads, an unsafe SVG, a preset that does not hold up, an SVG that could not be drawn, or no icon could be made. Nothing usable was written.' },
  { code: 2, meaning: 'Usage: a bad option, a missing logo, a file that is already there without --replace, or -o -. Nothing was started.' },
  { code: 3, meaning: 'Partly done: some files were written and some targets could not be drawn. Each one is named.' },
  { code: 129, meaning: 'Stopped by a hang-up. Finished logo folders are kept; the unfinished one\'s files are removed.' },
  { code: 130, meaning: 'Stopped with Ctrl-C. Finished logo folders are kept; the unfinished one\'s files are removed.' },
  { code: 143, meaning: 'Stopped by a terminate signal. Finished logo folders are kept; the unfinished one\'s files are removed.' },
];

class UsageError extends Error {
  constructor(message, extra = {}) { super(message); this.code = 'usage'; Object.assign(this, extra); }
}

function failure(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function parseArgs(argv) {
  const parsed = {
    logo: [], output: null, preset: null, only: null, pick: null, background: null, smallLogo: null, padding: null, name: null, themeColor: null,
    sheet: false, replace: false, listTargets: false, writePreset: null,
    dryRun: false, json: false, progress: false, quiet: false,
  };
  let optionsDone = false;
  for (let i = 0; i < argv.length; i++) {
    let flag = argv[i];
    let inline = null;
    if (optionsDone) { parsed.logo.push(flag); continue; }
    if (flag === '--') { optionsDone = true; continue; }
    if (flag.startsWith('--')) {
      const equals = flag.indexOf('=');
      if (equals > 0) { inline = flag.slice(equals + 1); flag = flag.slice(0, equals); }
    }
    // A value is the next word, or what follows an = (which is taken as given, a leading dash and all).
    // The next word may not look like an option, except a negative number where a number is wanted, so
    // that the range message, and not "needs a value", answers --padding -0.1.
    const value = ({ number = false, blank = false } = {}) => {
      if (inline !== null) {
        if (inline === '' && !blank) throw new UsageError(`${flag} needs a value.`);
        return inline;
      }
      const next = argv[++i];
      if (next === undefined) throw new UsageError(`${flag} needs a value.`);
      if (next === '' && !blank) throw new UsageError(`${flag} needs a value.`);
      if (next.startsWith('-') && next !== '-' && !(number && /^-(\d|\.\d)/.test(next))) throw new UsageError(`${flag} needs a value.`);
      return next;
    };
    switch (flag) {
      case '-o': case '--output': parsed.output = value(); break;
      case '--preset': parsed.preset = value(); break;
      case '--only': parsed.only = value().split(',').map((s) => s.trim()).filter(Boolean); break;
      case '--pick': parsed.pick = value().split(',').map((x) => x.trim()).filter(Boolean); break;
      case '--background': parsed.background = value(); break;
      case '--small-logo': parsed.smallLogo = value(); break;
      case '--padding': parsed.padding = value({ number: true }); break;
      case '--name': parsed.name = value({ blank: true }); break;
      case '--theme-color': parsed.themeColor = value(); break;
      case '--write-preset': parsed.writePreset = value(); break;
      case '--sheet': parsed.sheet = switchOn(flag, inline, UsageError); break;
      case '--replace': parsed.replace = switchOn(flag, inline, UsageError); break;
      case '--list-targets': parsed.listTargets = switchOn(flag, inline, UsageError); break;
      case '--dry-run': parsed.dryRun = switchOn(flag, inline, UsageError); break;
      case '--json': parsed.json = switchOn(flag, inline, UsageError); break;
      case '--progress': parsed.progress = switchOn(flag, inline, UsageError); break;
      case '--quiet': parsed.quiet = switchOn(flag, inline, UsageError); break;
      // Read before this; here only so that =false is taken.
      case '--help': case '--version': case '--describe': switchOn(flag, inline, UsageError); break;
      default:
        if (flag.startsWith('-') && flag !== '-') throw new UsageError(`I do not know the option ${flag}.`);
        parsed.logo.push(flag);
    }
  }
  if (parsed.output === '-') throw new UsageError('The icons are a folder of files, so they cannot go to stdout. Name a folder with -o, or leave -o out.');
  if (parsed.background !== null && !plan.normaliseHex(parsed.background)) throw new UsageError(`--background ${parsed.background}: give a colour like #23405e.`);
  if (parsed.themeColor !== null && !plan.normaliseHex(parsed.themeColor)) throw new UsageError(`--theme-color ${parsed.themeColor}: give a colour like #23405e.`);
  if (parsed.padding !== null) {
    const n = /^[0-9]*\.?[0-9]+$/.test(parsed.padding.trim()) ? Number(parsed.padding) : NaN;
    if (!(n >= 0 && n <= plan.MAX_ALL_PADDING)) throw new UsageError(`--padding ${parsed.padding}: give a number from 0 to ${plan.MAX_ALL_PADDING}, a fraction of the size (0.1 is ten per cent). 0 means the logo is already a finished icon.`);
    parsed.padding = n;
  }
  if (parsed.name !== null && !parsed.name.trim()) parsed.name = ''; // blank: named after the logo
  if (parsed.pick && !parsed.pick.length) throw new UsageError('--pick needs at least one file name in the folder, or all.');
  if (parsed.only && !parsed.only.length) throw new UsageError('--only needs at least one target or group name.');
  return parsed;
}

const report = {
  on: false,
  counts: { results: 0, skipped: 0, failed: 0 },
  line(object) { if (this.on) process.stdout.write(`${JSON.stringify(object)}\n`); },
  result(object) { this.counts.results++; this.line({ type: 'result', ok: !(object.failed && object.failed.length), tool: 'justicons', version: VERSION, ...object }); },
  error(code, message, extra = {}) { this.counts.failed++; this.line({ type: 'error', ok: false, code, message, ...extra }); },
  done(exit) { this.line({ type: 'done', ok: exit === 0, ...this.counts, exit }); },
};

function shown(text) {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => {
    const code = c.charCodeAt(0);
    return code === 10 ? '\\n' : code === 13 ? '\\r' : code === 9 ? '\\t' : `\\x${code.toString(16).padStart(2, '0')}`;
  });
}

function say(parsed, text) {
  if (!parsed.quiet && !parsed.json) process.stderr.write(`${text}\n`);
}

function reporter(parsed) {
  if (parsed.json) {
    if (!parsed.progress) return () => {};
    let last = -1;
    return ({ stage, fraction }) => {
      const percent = Math.round(Math.min(1, fraction || 0) * 100);
      if (percent === last) return;
      last = percent;
      process.stderr.write(`${JSON.stringify({ type: 'progress', stage, percent })}\n`);
    };
  }
  if (parsed.quiet || !process.stderr.isTTY) return () => {};
  let last = 0;
  return ({ fraction, id }) => {
    const now = Date.now();
    if (now - last < 80 && fraction < 1) return;
    last = now;
    const width = 28;
    const filled = Math.round(Math.min(1, fraction || 0) * width);
    process.stderr.write(`\r  [${'#'.repeat(filled)}${'.'.repeat(width - filled)}] ${String(Math.round((fraction || 0) * 100)).padStart(3)}%  ${shown(id || '')}\u001b[K`);
  };
}

function clearProgress(parsed) {
  if (parsed && !parsed.quiet && !parsed.json && process.stderr.isTTY) process.stderr.write('\r\u001b[K');
}

const running = { ctl: null, signal: null };

function startControl() {
  running.ctl = engine.control();
  if (running.signal) running.ctl.cancel();
  return running.ctl;
}

async function presetFor(parsed) {
  if (parsed.preset) {
    if (!fs.existsSync(parsed.preset)) throw new UsageError(`there is no preset called ${path.basename(parsed.preset)}.`);
    return engine.loadPreset(parsed.preset);
  }
  return plan.validatePreset(plan.builtinPreset()).preset;
}

async function listTargets(parsed) {
  const preset = await presetFor(parsed);
  if (parsed.json) {
    report.result({ action: 'list-targets', input: parsed.preset ? path.resolve(parsed.preset) : null, output: null, preset: preset.name, site: preset.site, targets: preset.targets });
    return 0;
  }
  const rows = preset.targets.map((t) => {
    const sizes = t.format === 'ico' ? t.sizes.join('+') : t.format === 'icns' ? `${t.sizes[0]} to ${t.sizes[t.sizes.length - 1]}` : String(t.size);
    const look = [t.shape === 'square' ? null : t.shape, t.padding ? `padding ${Math.round(t.padding * 100)}%` : null, t.background === 'transparent' ? null : `background ${t.background}`].filter(Boolean).join(', ');
    return [t.enabled ? 'on ' : 'off', t.id, t.group, t.file, `${sizes}px`, look];
  });
  const widths = [0, 1, 2, 3, 4].map((c) => rows.reduce((n, r) => Math.max(n, r[c].length), 0));
  for (const r of rows) process.stdout.write(`${[0, 1, 2, 3, 4].map((c) => r[c].padEnd(widths[c])).join('  ')}  ${r[5]}`.trimEnd() + '\n');
  say(parsed, `\n${preset.name}: ${preset.targets.filter((t) => t.enabled).length} of ${plan.many(preset.targets.length, 'target')} on.`);
  return 0;
}

async function writePreset(parsed) {
  if (parsed.logo.length) throw new UsageError('--write-preset takes no logo.');
  const file = path.resolve(parsed.writePreset);
  if (plan.isDeviceName(file)) throw new UsageError(`${path.basename(file)} is a name Windows keeps for a device. Choose another name.`);
  if (fs.existsSync(file)) throw new UsageError(`${path.basename(file)} is already there. Nothing here writes over a file, so give it another name.`, { code: 'exists', clashes: [path.basename(file)] });
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) throw new UsageError(`there is no folder called ${path.basename(dir)}.`);
  const written = engine.savePreset(file, plan.validatePreset(plan.builtinPreset()).preset);
  report.result({ action: 'write-preset', input: null, output: file, bytes: written.bytes });
  say(parsed, `Wrote ${path.basename(file)}: edit it, then use it with --preset.`);
  if (!parsed.json) process.stdout.write(`${file}\n`);
  return 0;
}

function reportNotes(parsed, result) {
  for (const w of result.warnings.slice(0, 8)) say(parsed, `  ${shown(w.detail)}`);
  if (result.warnings.length > 8) say(parsed, `  and ${result.warnings.length - 8} more like that`);
  const left = result.skipped.filter((s) => s.reason === 'needs-svg');
  for (const s of left) say(parsed, `  ${s.id}: ${shown(s.detail)}`);
}

/**
 * Which logos a command line means. A file is one logo. A folder: --pick names them (or says
 * all); without it, exactly one usable logo is used and anything else is a usage error that
 * says what is there and how to choose. Nothing here writes.
 */
function chooseLogos(parsed, input) {
  if (!fs.statSync(input).isDirectory()) {
    if (parsed.pick) throw new UsageError('--pick goes with a folder of logos; this is one logo, so leave --pick out.');
    return { files: [input], folderMode: false, leftOut: [] };
  }
  const found = engine.listLogos(input);
  const cut = found.more ? `Only the first ${found.logos.length} logos in the folder are read; ${found.more} more ${found.more === 1 ? 'was' : 'were'} left out.` : '';
  const usable = found.usable;
  const unusable = found.logos.filter((l) => !l.ok);
  const nameList = (list) => list.map((l) => l.name).join(', ');
  const cantUse = unusable.length ? ` Not usable: ${unusable.map((l) => `${l.name} (${shown(l.reason)})`).join('; ')}` : '';
  if (!found.logos.length) throw new UsageError(`There is no logo in ${path.basename(input)}: it holds no SVG or PNG.`);
  if (!usable.length && !parsed.pick) throw new UsageError(`There is no logo in ${path.basename(input)} that can be used.${cantUse}`);
  if (!parsed.pick) {
    if (usable.length > 1) throw new UsageError(`${path.basename(input)} holds ${usable.length} logos: ${nameList(usable)}. Say which with --pick a.svg,b.png, or --pick all for every one.${cantUse}${cut ? ` ${cut}` : ''}`);
    return { files: [usable[0].path], folderMode: true, leftOut: unusable, cut };
  }
  if (parsed.pick.length === 1 && parsed.pick[0] === 'all') {
    if (!usable.length) throw new UsageError(`There is no logo in ${path.basename(input)} that can be used.${cantUse}`);
    return { files: usable.map((l) => l.path), folderMode: true, leftOut: unusable, cut };
  }
  const files = [];
  const missing = [];
  for (const name of parsed.pick) {
    const hit = found.logos.find((l) => l.name === name);
    if (!hit) { missing.push(name); continue; }
    if (!files.includes(hit.path)) files.push(hit.path);
  }
  if (missing.length) throw new UsageError(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in ${path.basename(input)}. It holds: ${nameList(found.logos) || 'no SVG or PNG'}.`);
  // A logo named on purpose that cannot be used says why, and nothing starts (the engine refuses it in words).
  return { files, folderMode: true, leftOut: [] };
}

async function generate(parsed) {
  if (parsed.logo.length !== 1) throw new UsageError(parsed.logo.length ? 'Just Icons takes one logo, or one folder of logos.' : 'Give the logo: an SVG, or a PNG, or a folder of them.');
  const input = path.resolve(parsed.logo[0]);
  if (!fs.existsSync(input)) throw new UsageError(`there is nothing called ${path.basename(input)}.`);
  if (parsed.smallLogo && !fs.existsSync(parsed.smallLogo)) throw new UsageError(`there is nothing called ${path.basename(parsed.smallLogo)}.`);
  if (parsed.output && plan.isDeviceName(parsed.output)) throw new UsageError(`${path.basename(parsed.output)} is a name Windows keeps for a device. Choose another name with -o.`);

  const chosen = chooseLogos(parsed, input);
  const preset = await presetFor(parsed);
  if (parsed.name !== null) {
    preset.site.name = parsed.name;
    preset.site.shortName = plan.shortNameFor(parsed.name);
  }
  if (parsed.themeColor !== null) preset.site.themeColor = plan.normaliseHex(parsed.themeColor);

  // Manifest values given here are written even over ones already there.
  const given = [...(parsed.name ? ['name', 'short_name'] : []), ...(parsed.themeColor !== null ? ['theme_color'] : [])];

  // One logo given as a file: -o is its folder. A folder of logos: -o is the folder that holds each logo's own.
  let folders;
  if (!chosen.folderMode) {
    folders = [path.resolve(parsed.output || plan.freeName(path.join(path.dirname(input), plan.outputFolderName(path.basename(input, path.extname(input)))), (p) => engine.existsAnyCase(p)))];
  } else {
    const parent = parsed.output ? path.resolve(parsed.output) : null;
    // With --replace, the folder an earlier run made under -o is this run's too.
    folders = engine.outFolders(chosen.files, parent ? { outputFor: (name) => { const p = path.join(parent, name); return !parsed.replace && engine.existsAnyCase(p) ? null : p; } } : {});
  }
  // --replace without -o: nothing tells a folder this tool made from one a person made, so one that
  // is already there is not written into, and the run says so.
  const leftAlone = new Map();
  if (parsed.replace && !parsed.output) {
    chosen.files.forEach((file, i) => {
      const first = plan.outputFolderName(path.basename(file, path.extname(file)));
      if (engine.existsAnyCase(path.join(path.dirname(file), first)) && path.basename(folders[i]) !== first) leftAlone.set(file, first);
    });
  }
  const names = chosen.files.map((f) => path.basename(f));
  if (chosen.files.length === 1) say(parsed, `${parsed.dryRun ? 'Would make' : 'Making'} icons from ${names[0]} in ${path.basename(folders[0])}.`);
  else say(parsed, `${parsed.dryRun ? 'Would make' : 'Making'} icons from ${plan.many(names.length, 'logo')}: ${names.join(', ')}.`);
  for (const l of chosen.leftOut) say(parsed, `  ${shown(l.name)} is left out: ${shown(l.reason)}`);

  if (chosen.cut) say(parsed, `  ${chosen.cut}`);

  startControl();
  let made;
  let stopped = null;
  try {
    made = await engine.generateMany(chosen.files, {
      folders, preset, given, only: parsed.only, background: parsed.background, padding: parsed.padding, smallLogo: parsed.smallLogo ? path.resolve(parsed.smallLogo) : null,
      sheet: parsed.sheet, replace: parsed.replace, dryRun: parsed.dryRun, ctl: running.ctl, onProgress: reporter(parsed),
    });
  } catch (err) {
    if (!running.signal) throw err;
    // Stopped: the logos that are finished are reported like any others, then the stop.
    stopped = err;
    const logos = parsed.dryRun ? [] : err.made || [];
    made = { logos, failed: [], files: logos.reduce((n, m) => n + m.files, 0) };
  } finally {
    running.ctl = null;
    clearProgress(parsed);
  }

  for (const result of made.logos) {
    if (made.logos.length > 1) say(parsed, `\n${result.name}`);
    // A name or a colour that no file written here holds has done nothing: say so.
    const writes = (kind) => result.outputs.some((o) => o.kind === kind);
    const unused = [];
    if (parsed.name !== null && !writes('manifest') && !writes('sheet')) unused.push(['--name', 'no site.webmanifest or preview sheet is written']);
    if (parsed.themeColor !== null && !writes('manifest') && !writes('head')) unused.push(['--theme-color', 'no site.webmanifest or head.html is written']);
    const notUsed = unused.map(([flag, why]) => ({ code: 'option-unused', id: null, message: `${flag} was not used: ${why} (it needs a target that goes in the manifest or the head, such as the default web and phone icons).` }));
    if (result.keptOld) notUsed.push({ code: 'manifest-kept', id: 'manifest', message: `The old site.webmanifest could not be read as a manifest, so it was kept as ${result.keptOld} and a new one was written.` });
    if (result.faint) notUsed.push({ code: 'pale-logo', id: null, message: `${plan.paleSaid(result.faint)} A darker logo fixes it; --background with a dark colour helps the solid icons.` });
    const first = leftAlone.get(result.input);
    if (first) {
      const how = chosen.folderMode ? 'with -o, name the folder that holds it' : 'name it with -o';
      notUsed.push({ code: 'replace-new-folder', id: null, message: `${first} is already there and Just Icons cannot tell whether it made it, so nothing in it ${result.dryRun ? 'would be' : 'was'} replaced: the icons ${result.dryRun ? 'would go' : 'are'} in ${path.basename(result.folder)}. To replace files in it, ${how}.` });
    }
    for (const w of notUsed) say(parsed, `  ${w.message}`);

    for (const o of result.outputs) say(parsed, `  ${o.file}${o.width ? `  ${o.width} px` : ''}${o.bytes ? `  ${plan.humanSize(o.bytes)}` : ''}`);
    reportNotes(parsed, result);
    say(parsed, result.dryRun ? `${plan.many(result.files, 'file')} would be written.` : `${plan.many(result.files, 'file')}, ${plan.humanSize(result.bytes)}.`);

    // The keys every site tool's --json result shares (tool, version, input, fetched, outputs,
    // warnings as {code, message}, ok), then this tool's own. Nothing is fetched: icons are made offline.
    // `logo` is the logo's file name: a folder of logos gives one result for each.
    const fields = {
      action: 'generate', logo: result.name, input: result.input, fetched: [],
      output: result.folder, folder: result.folder,
      files: result.files, bytes: result.bytes, outputs: result.outputs, skipped: result.skipped,
      warnings: [
        ...result.warnings.map((w) => ({ code: w.kind, message: w.detail, id: w.id })), ...notUsed,
        ...chosen.leftOut.map((l) => ({ code: 'logo-left-out', message: `${l.name} is left out: ${l.reason}`, id: null })),
        ...(chosen.cut ? [{ code: 'folder-cut', message: chosen.cut, id: null }] : []),
      ],
    };
    if (result.dryRun) fields.dryRun = true;
    report.result(fields);
    for (const f of result.failed) {
      report.error('render-failed', `${f.id}: ${f.detail}`, { id: f.id, input: result.input, logo: result.name });
      if (report.on) process.stderr.write(`${shown(f.id)}: ${shown(f.detail)}\n`);
      else say(parsed, `  ${shown(f.id)} could not be made: ${shown(f.detail)}`);
    }
    if (!parsed.json) process.stdout.write(`${result.folder}\n`);
  }
  if (stopped) {
    const where = made.logos.length ? path.basename(made.logos.length === 1 ? made.logos[0].folder : path.dirname(made.logos[0].folder)) : '';
    throw Object.assign(stopped, { code: 'cancelled', message: made.logos.length ? `Stopped. ${plan.many(made.files, 'file')} ${made.files === 1 ? 'was' : 'were'} saved in ${where}.` : 'Stopped. Nothing was written.' });
  }
  if (made.logos.length > 1) say(parsed, `\n${plan.many(made.logos.length, 'logo')}, ${plan.many(made.files, 'file')} in all.`);
  return made.failed.length ? 3 : 0;
}

/* --- help and describe -------------------------------------------------- */

function optionLines() {
  return OPTIONS.map((o) => {
    const left = `  ${o.flags.join(', ')}${o.metavar ? ` <${o.metavar}>` : ''}`;
    const words = o.help.split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      if (line && (line.length + word.length + 1) > 52) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    const pad = ' '.repeat(30);
    const head = left.length > 28 ? `${left}\n${pad}` : `${left.padEnd(30)}`;
    return lines.map((l, i) => (i === 0 ? `${head}${l}` : `${pad}${l}`)).join('\n');
  }).join('\n');
}

function usage() {
  return `Just Icons ${VERSION}
One logo in; every icon a site or app needs out.

  justicons <logo> [options]
  justicons <folder> [--pick a.svg,b.png | --pick all] [options]
  justicons --list-targets [--preset file.json]
  justicons --write-preset file.json

The logo is an SVG, or a PNG (1024 pixels or more is best). It is only read.

A folder works too, for a folder of logos: the SVGs and PNGs in it (not in folders
inside it) are the choices. A folder with exactly one usable logo uses it. With
several, name the ones you want with --pick, or take every one with --pick all;
without --pick it stops (exit 2) and lists them. Each logo makes its own set of the
same targets in its own folder, "name (icons)" beside it. An SVG with a script in
it cannot be used: --pick all leaves it out and says so, and naming it is an error.

What you get, by default, in one flat folder: favicon.ico (16, 32 and 48 inside),
favicon.svg, icon-16, 32 and 48 PNGs, the Apple touch icon (180, solid
background), icon-192 and icon-512, the Android maskable icon (512, logo kept
inside the safe zone), site.webmanifest and head.html with the lines to paste
in. An SVG logo is drawn afresh at every size, not shrunk from one big picture.
An optional app icon group (1024 and the desktop sizes, a Windows .ico and a Mac
.icns) is off until you ask: --only app. A logo that is already a finished icon,
with its own tile and margin, wants --padding 0.

Every target can be switched off, edited or added in a preset file: a size, a
shape (square, rounded, circle), padding, a background colour, a file name and a
format. The built-in targets are themselves a preset, so when Apple or Google
change a rule you can follow it before this tool does.

Options
${optionLines()}

Exit status: 0 done, 1 failed, 2 usage (including a file already there), 3 partly
done (some targets could not be drawn, each one named). With --json every
outcome, a bad option included, is JSON lines on stdout ending in a "done" line,
and the reason also goes to stderr. Put -- before a name that starts with a dash.

Your logo is only ever read. Nothing is written over a file that exists unless
you say --replace, nothing is written outside the folder you named, and nothing
is uploaded: this makes no network connection of any kind.`;
}

function describe() {
  const pkg = require('../package.json');
  return {
    schema: 'ponderdev.cli-describe/1',
    name: 'justicons',
    product: 'Just Icons',
    version: VERSION,
    licence: pkg.license,
    kit: require('./kit/scan.cjs').VERSION,
    command: 'justicons',
    job: 'Turn one logo (SVG or PNG), or each of several logos in a folder, into favicon, PNG, Apple touch, maskable, PWA and app icons, with a manifest and the HTML head lines, from a preset you can edit.',
    network: false,
    accepts: { mediaTypes: ['image/svg+xml', 'image/png'], extensions: ['.svg', '.png'] },
    emits: { mediaTypes: ['image/png', 'image/x-icon', 'image/icns', 'image/svg+xml', 'application/manifest+json', 'text/html'], extensions: ['.png', '.ico', '.icns', '.svg', '.webmanifest', '.html'] },
    arguments: [
      { name: 'logo', type: 'path', required: true, repeatable: false, help: 'an SVG, or a PNG, or a folder of them (see --pick). Not needed with --list-targets or --write-preset.' },
    ],
    options: OPTIONS,
    output: {
      default: 'a new folder beside the logo, "name (icons)", then "name (icons) 2", never over an existing one; one for each logo when a folder of logos is given',
      given: 'a folder with -o (with a folder of logos: the folder that holds each logo\'s own folder); it may exist, and then a file already in it that would be written stops the run unless --replace',
      files: 'flat: images, site.webmanifest, head.html, and preview.html with --sheet',
    },
    result: {
      fields: { action: 'string', input: 'path or null', output: 'path or null', bytes: 'integer or null' },
      byAction: {
        generate: { tool: 'justicons', version: 'string', logo: 'the logo\'s file name; a folder of logos gives one result for each',  fetched: 'array, always empty: nothing is fetched', folder: 'path', files: 'integer', outputs: 'array of {id, file, path, kind, format, width, height, bytes}', skipped: 'array of {id, reason, detail}', warnings: 'array of {code, message, id}', dryRun: 'boolean, only with --dry-run' },
        'list-targets': { preset: 'string', site: 'object', targets: 'array of target objects with every default filled' },
        'write-preset': { output: 'path', bytes: 'integer' },
      },
      errors: {
        usage: 'the command line was wrong, or a folder holds several logos and --pick was not given (the message lists them)',
        exists: 'a file that would be written is already there (exit 2); carries clashes',
        'not-a-logo': 'the input is not an SVG or PNG this reads',
        'svg-unsafe': 'the SVG carries a script or a reference to something outside the file',
        'too-big': 'the logo is over 64 MB',
        unreadable: 'the logo could not be read',
        'write-failed': 'the folder or a file could not be written (permission, disk full, read only, name too long, in use, gone); the message names it, without its path',
        'bad-preset': 'the preset file is not valid; carries problems',
        'no-targets': 'every target is off or left out by --only',
        'render-failed': 'one target could not be drawn (exit 3)',
        cancelled: 'stopped by a signal',
        failed: 'anything else, such as an SVG the drawer could not draw: the logo fails whole and nothing is written for it (exit 1)',
      },
    },
    needs: [],
    io: {
      stdin: 'never read',
      stdout: 'the folder written; --list-targets: the table; with --json, JSON lines and nothing else',
      stderr: 'messages for people; with --json and --progress, progress as JSON lines',
    },
    exitCodes: EXIT,
    guarantees: [
      'never writes over an existing file without --replace, and never over the logo',
      'every file is written to a part name and renamed into place; a stopped run leaves no part file, keeps the logo folders it finished and removes what else it made',
      'file names in a preset are plain names, so a preset cannot write outside the output folder',
      'an SVG with a script or an outside reference is refused before it is drawn',
      'sizes are bounded: 8 to 2048, ICO entries up to 256; an .icns always holds the ten macOS iconset sizes, 16 to 1024',
      'no network connection of any kind',
      'never prompts',
    ],
  };
}

/* --- doing it ----------------------------------------------------------- */

function flagsPart(argv) {
  const end = argv.indexOf('--');
  return end === -1 ? argv : argv.slice(0, end);
}

async function main(argv) {
  const flags = flagsPart(argv);
  // The last spelling of a switch wins, as it does in parseArgs.
  const asked = (...names) => flags.reduce((on, f) => {
    const [name, written] = f.split(/=(.*)/s);
    return names.includes(name) ? written === undefined || /^(true|yes|on|1)$/i.test(written) : on;
  }, false);
  if (asked('-h', '--help')) { process.stdout.write(`${usage()}\n`); return 0; }
  if (asked('-V', '--version')) { process.stdout.write(`${VERSION}\n`); return 0; }
  if (asked('--describe')) { process.stdout.write(`${JSON.stringify(describe(), null, 2)}\n`); return 0; }

  report.on = asked('--json');
  const parsed = parseArgs(argv);
  try {
    if (parsed.listTargets) return await listTargets(parsed);
    if (parsed.writePreset) return await writePreset(parsed);
    if (!parsed.logo.length) {
      if (!parsed.json) process.stderr.write(`${usage()}\n\n`);
      throw new UsageError('Give the logo: an SVG, or a PNG.');
    }
    return await generate(parsed);
  } finally {
    clearProgress(parsed);
  }
}

process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
  process.stderr.write(`${err.message || err}\n`);
  process.exit(1);
});

function drainStdout() {
  return new Promise((resolve) => process.stdout.write('', () => resolve()));
}

function onSignal(code) {
  if (running.signal) return;
  running.signal = code;
  if (running.ctl) running.ctl.cancel();
  // The engine removes its own parts when it sees the stop; this is only for a
  // run that is stuck somewhere it does not look.
  setTimeout(() => { finish(code, failure('cancelled', 'Stopped.')); }, 3000).unref();
}

const USAGE_CLASS = new Set(['usage', 'exists']);
let finished = false;
async function finish(code, err) {
  if (finished) return;
  finished = true;
  if (err) {
    const message = String(err.message || err);
    const word = typeof err.code === 'string' && /^[a-z][a-z-]*$/.test(err.code) ? err.code : 'failed';
    const extra = {};
    if (Array.isArray(err.clashes)) extra.clashes = err.clashes;
    if (Array.isArray(err.problems) && err.problems.length) extra.problems = err.problems;
    report.error(word, message, extra);
    process.stderr.write(word === 'usage' ? `${message}\n\nTry justicons --help\n` : `${shown(message)}\n`);
  }
  report.done(code);
  await drainStdout();
  process.exit(code);
}

module.exports = { parseArgs, usage, describe, main, OPTIONS, EXIT };

if (require.main === module) {
  for (const [sig, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => onSignal(code));
  main(process.argv.slice(2)).then(
    (code) => finish(code),
    (err) => {
      if (running.signal) return finish(running.signal, failure('cancelled', err.code === 'cancelled' ? err.message : 'Stopped.'));
      return finish(USAGE_CLASS.has(err.code) ? 2 : 1, err);
    },
  );
}
