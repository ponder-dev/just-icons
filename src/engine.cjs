'use strict';

/*
 * Does the work for Just Icons: reads the logo, asks plan.js what to make,
 * draws each size, and writes the files without ever writing over one that was
 * there. Drawing an SVG goes through a rasteriser (rasteriser.cjs, resvg)
 * that is only loaded when an SVG has to be drawn.
 *
 * Order matters for safety: everything is planned, checked against the disk
 * and drawn in memory before the first file is written, so a clash or a failed
 * draw never leaves half an icon set behind.
 */

const fs = require('node:fs');
const path = require('node:path');

const plan = require('./plan.js');
const png = require('./png.cjs');
const icns = require('./icns.cjs');
const raster = require('./raster.cjs');
const sheetModule = require('./sheet.cjs');
const rasteriserModule = require('./rasteriser.cjs');
const svgnotes = require('./svgnotes.cjs');
const svgText = require('./kit/svg.cjs').text;

const maskCrops = sheetModule.CROPS.map(({ id }) => ({ id }));

// What this file says to a person goes through plan's words (plan.useWords):
// English for the command line, the window's language once main hands its
// words over. Other programs' own error lines are passed on as they wrote them.
const say = () => plan.words();

/*
 * What went wrong with a file or folder, in words, without its whole path: a
 * person is told the name of the thing and the reason, and the system's own
 * line (a code, a call and the whole path) is never shown. A code
 * with no words here is shown as "(CODE)" so it can still be looked up.
 */
function whyUnreadable(err) {
  const code = err && err.code;
  if (code === 'EACCES' || code === 'EPERM') return say().t('you do not have permission to read it');
  if (code === 'ENOENT') return say().t('it is not there');
  if (code === 'EBUSY' || code === 'ETXTBSY') return say().t('another program has it open');
  if (code === 'EISDIR') return say().t('it is a folder');
  if (code === 'ENOTDIR') return say().t('something that is not a folder is in the way');
  if (code === 'ENAMETOOLONG') return say().t('the name is too long for this disk');
  if (code === 'EIO') return say().t('the disk could not be read');
  return code ? say().t('it could not be opened ({code})', { code }) : say().t('it could not be opened');
}

function whyUnwritable(err) {
  const code = err && err.code;
  if (code === 'EACCES' || code === 'EPERM') return say().t('you do not have permission to write there');
  if (code === 'ENOSPC' || code === 'EDQUOT') return say().t('the disk is full');
  if (code === 'EROFS') return say().t('that place is read only');
  if (code === 'ENAMETOOLONG') return say().t('the name is too long for this disk');
  if (code === 'EBUSY' || code === 'ETXTBSY') return say().t('another program is using it');
  if (code === 'ENOENT') return say().t('the folder is gone');
  if (code === 'ENOTDIR') return say().t('something that is not a folder is in the way');
  if (code === 'EEXIST') return say().t('something is already there under that name');
  if (code === 'EMFILE' || code === 'ENFILE') return say().t('too many files are open');
  return code ? say().t('it could not be written ({code})', { code }) : say().t('it could not be written');
}

// A raw error from the system's files (EACCES and the like), as against our own coded ones.
const isSystemError = (err) => Boolean(err) && typeof err.code === 'string' && /^E[A-Z0-9]+$/.test(err.code);

const cannotRead = (name, err) => say().t('{name} cannot be read ({reason}).', { name, reason: whyUnreadable(err) });

/** An error from writing `name` (a file, or a folder when `folder`) as a plain one; ours pass through. */
function writeFailure(err, name, { folder = false } = {}) {
  if (!isSystemError(err)) return err;
  return fail('write-failed', folder
    ? say().t('The folder {name} could not be made: {reason}.', { name, reason: whyUnwritable(err) })
    : say().t('{name} could not be saved: {reason}.', { name, reason: whyUnwritable(err) }));
}

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function control() {
  return {
    cancelled: false,
    onCancel: null,
    cancel() { this.cancelled = true; if (this.onCancel) this.onCancel(); },
  };
}

/*
 * Drawing and encoding are CPU work with no waiting in them, so without this a
 * signal (Ctrl-C) would sit unhandled until the whole run had finished. A turn
 * of the event loop between units of work lets it in, and checkCancel then
 * stops the run at the next unit.
 */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

function checkCancel(ctl) {
  if (ctl && ctl.cancelled) throw fail('cancelled', say().t('Stopped.'), { cancelled: true });
}

/* ---------------------------------------------------------------- the logo */

function readLogoFile(file) {
  let stat;
  try { stat = fs.statSync(file); } catch (err) { throw fail('unreadable', cannotRead(path.basename(file), err)); }
  if (stat.isDirectory()) throw fail('not-a-logo', say().t('{name} is a folder. Give the logo file itself.', { name: path.basename(file) }));
  if (stat.size > plan.MAX_LOGO_BYTES) throw fail('too-big', say().t('{name} is {size}; the biggest logo this reads is {biggest}.', { name: path.basename(file), size: plan.humanSize(stat.size), biggest: plan.humanSize(plan.MAX_LOGO_BYTES) }));
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (err) { throw fail('unreadable', cannotRead(path.basename(file), err)); }
  return bytes;
}

function parseLogo(file, bytes) {
  const name = path.basename(file);
  if (png.isPng(bytes)) {
    let header;
    try { header = png.readHeader(bytes); } catch (err) { throw fail('not-a-logo', say().t('{name}: {reason}.', { name, reason: err.message })); }
    if (!header.width || !header.height) throw fail('not-a-logo', say().t('{name} is a PNG with no size.', { name }));
    return { path: file, kind: 'png', width: header.width, height: header.height, hasAlpha: header.hasAlpha, bytes: bytes.length, warnings: [] };
  }
  const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const head = wide ? svgText(bytes).slice(0, 4096) : bytes.subarray(0, 4096).toString('latin1');
  if (/<(?:svg:)?svg[\s>]/i.test(head) || (/^\s*(<\?xml|<!--|<!DOCTYPE|<svg)/i.test(head) && /<(?:svg:)?svg[\s>]/i.test(svgText(bytes)))) {
    const text = svgText(bytes);
    const safe = svgnotes.checkSvg(text, say());
    if (!safe.ok) throw fail('svg-unsafe', say().t('{name} was not read: {reason}. A logo has to be plain shapes and paint.', { name, reason: safe.reason }));
    const shape = plan.svgShape(text);
    if (!shape) throw fail('not-a-logo', say().t('{name} is an SVG with no size. Give its <svg> a viewBox, such as viewBox="0 0 64 64".', { name }));
    return {
      path: file, kind: 'svg', width: Math.round(shape.width), height: Math.round(shape.height), aspectWidth: shape.aspectWidth, aspectHeight: shape.aspectHeight,
      hasAlpha: true, bytes: bytes.length, warnings: svgnotes.notes(text, say()),
    };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) throw fail('not-a-logo', say().t('{name} is a JPEG, which has no transparency. Give an SVG, or a PNG.', { name }));
  throw fail('not-a-logo', say().t('{name} is not an SVG or a PNG, which are the two this reads.', { name }));
}

async function inspectLogo(file) {
  return parseLogo(file, readLogoFile(file));
}

/* ------------------------------------------------------------------ preset */

// One problem of a preset, as a line: where it is, which field, what is wrong.
function problemLine(p) {
  if (p.target && p.field) return say().t('{target}: {field} {message}', { target: p.target, field: p.field, message: p.message });
  if (p.target) return say().t('{target}: {message}', { target: p.target, message: p.message });
  if (p.field) return say().t('{field} {message}', { field: p.field, message: p.message });
  return p.message;
}

async function loadPreset(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { throw fail('bad-preset', cannotRead(path.basename(file), err), { problems: [] }); }
  let data;
  try { data = JSON.parse(text); } catch (err) { throw fail('bad-preset', say().t('{name} is not valid JSON: {reason}.', { name: path.basename(file), reason: err.message }), { problems: [] }); }
  const v = plan.validatePreset(data);
  if (!v.ok) {
    const first = v.problems.slice(0, 5).map(problemLine).join('; ');
    const more = v.problems.length - 5;
    throw fail('bad-preset', more > 0
      ? say().t('{name} is not a usable preset: {first}; and {n} more.', { name: path.basename(file), first, n: more })
      : say().t('{name} is not a usable preset: {first}.', { name: path.basename(file), first }), { problems: v.problems });
  }
  return v.preset;
}

function savePreset(file, preset, { replace = false } = {}) {
  if (fs.existsSync(file) && !replace) throw fail('exists', say().t('{name} is already there. Nothing here writes over a file.', { name: path.basename(file) }), { clashes: [path.basename(file)] });
  const text = `${JSON.stringify(preset, null, 2)}\n`;
  const part = path.join(path.dirname(file), `.${path.basename(file)}.part-${process.pid.toString(36)}`);
  const name = path.basename(file);
  try { fs.writeFileSync(part, text, { flag: 'wx' }); } catch (err) { fs.rmSync(part, { force: true }); throw writeFailure(err, name); }
  try { fs.renameSync(part, file); } catch (err) { fs.rmSync(part, { force: true }); throw writeFailure(err, name); }
  return { path: file, bytes: Buffer.byteLength(text) };
}

/* ------------------------------------------------------------ drawing work */

function svgKey(small, w, h, hint) {
  return `${small ? 's' : 'l'}:${w}x${h}:${hint}`;
}

/*
 * Draws every entry of every image output. `sources` is { logo, small } where
 * each is { kind, text | decoded }. Returns Map file -> { entries: [{size, png, reach}] } or
 * a failure per output.
 */
async function drawAll(outputs, sources, { rasteriser, ctl, onProgress, tile }) {
  const jobs = new Map();
  const wanted = (out, entry) => {
    const src = entry.small && sources.small ? sources.small : sources.logo;
    let lay = plan.layout(entry.size, out.padding, src.aspectW, src.aspectH);
    // A tile filling the icon: drawn bigger than it, with its margin and corners off the edges.
    if (out.fill && src === sources.logo) {
      const width = Math.round(entry.size / out.fill.w);
      const height = Math.round(entry.size / out.fill.h);
      lay = { width, height, x: -Math.round(out.fill.x * width), y: -Math.round(out.fill.y * height) };
    }
    return { src, lay };
  };
  for (const out of outputs) {
    if (out.format === 'svg') continue;
    for (const entry of out.entries) {
      const { src, lay } = wanted(out, entry);
      if (src.kind !== 'svg') continue;
      const key = svgKey(src === sources.small, lay.width, lay.height, out.hint);
      if (!jobs.has(key)) jobs.set(key, { id: key, svg: plan.prepareSvg(src.text, lay.width, lay.height, out.hint), width: lay.width, height: lay.height });
    }
  }
  const drawn = new Map();
  if (jobs.size) {
    const r = rasteriser || rasteriserModule.defaultRasteriser();
    const list = [...jobs.values()];
    let results = null;
    try {
      results = r.batch ? await r.batch(list, { ctl }) : await Promise.all(list.map((j) => r(j)));
    } catch (err) {
      if (err.cancelled || (ctl && ctl.cancelled)) throw err;
      // The drawing failed on the logo: it fails, whole, rather than most of its targets.
      throw fail('failed', say().t('The logo could not be drawn, so no icons were made: {reason}', { reason: err.message || String(err) }));
    }
    checkCancel(ctl);
    if (results) results.forEach((res, i) => drawn.set(list[i].id, res));
  }
  const decodedSizes = new Map();
  const failed = new Map();
  const done = new Map();
  let n = 0;
  for (const out of outputs) {
    await breathe();
    checkCancel(ctl);
    if (out.format === 'svg') { n++; continue; }
    try {
      const entries = [];
      for (const entry of out.entries) {
        const { src, lay } = wanted(out, entry);
        let logo;
        if (src.kind === 'svg') {
          logo = drawn.get(svgKey(src === sources.small, lay.width, lay.height, out.hint));
          if (!logo) throw new Error(say().t('the SVG would not draw'));
        } else {
          const key = `${src === sources.small ? 's' : 'l'}:${lay.width}x${lay.height}`;
          if (!decodedSizes.has(key)) decodedSizes.set(key, raster.resample(src.decoded, lay.width, lay.height));
          logo = decodedSizes.get(key);
        }
        // A simpler mark is not the tile, so its edge is not stretched.
        const under = out.background === 'edge' && src === sources.small ? out.fallback : out.background;
        const rgb = under === 'transparent' ? null : under === 'edge' ? 'edge' : plan.hexToRgb(under);
        const icon = raster.compose({ size: entry.size, logo, x: lay.x, y: lay.y, shape: out.shape, radius: out.radius, background: rgb, tile: src === sources.logo ? tile : null });
        // An ICO entry says 32 bits a pixel, so the picture in it has to be RGBA.
        entries.push({ size: entry.size, png: png.encode(icon.width, icon.height, icon.rgba, { alpha: out.format === 'ico' }), reach: icon.reach, faint: icon.faint, width: icon.width, height: icon.height });
      }
      done.set(out.id, entries);
    } catch (err) {
      failed.set(out.id, err.message || String(err));
    }
    n++;
    if (onProgress) onProgress({ stage: 'render', fraction: 0.1 + 0.6 * (n / outputs.length), id: out.id, done: n, total: outputs.length });
  }
  return { done, failed };
}

/*
 * The colour a logo has at its own edge, for the background of a solid icon, or
 * null when the logo is not a tile (a mark on a clear page has none) or could not
 * be drawn. An SVG is drawn once, small, for this; a PNG is looked at as it is.
 */
async function lookOf(source, { rasteriser, ctl } = {}) {
  try {
    let img = null;
    if (source.kind === 'png') img = source.decoded;
    else {
      const lay = plan.layout(256, 0, source.aspectW, source.aspectH);
      const job = { id: 'edge', svg: plan.prepareSvg(source.text, lay.width, lay.height, 'auto'), width: lay.width, height: lay.height };
      const r = rasteriser || rasteriserModule.defaultRasteriser();
      img = (r.batch ? (await r.batch([job], { ctl }))[0] : await r(job)) || null;
    }
    if (!img) return { edge: null, blank: false, failed: true };
    return { edge: raster.edgeColour(img), tile: raster.tileOf(img), blank: raster.isBlank(img) };
  } catch (err) {
    if (err && (err.cancelled || (ctl && ctl.cancelled))) throw err;
    return { edge: null, blank: false, failed: true };
  }
}
async function edgeOf(source, opts = {}) {
  return (await lookOf(source, opts)).edge;
}

/** The edge colour of a logo file and whether it has no visible pixel at all, for a window's own display. */
async function logoLook(logoFile, opts = {}) {
  const info = parseLogo(logoFile, readLogoFile(logoFile));
  return lookOf(loadSource(readLogoFile(logoFile), info), opts);
}

/** The edge colour of a logo file, for a window's own display; null when it has none. */
async function logoEdge(logoFile, opts = {}) {
  const info = parseLogo(logoFile, readLogoFile(logoFile));
  return edgeOf(loadSource(readLogoFile(logoFile), info), opts);
}

/*
 * Whether two paths are one file, which is not the same as being spelled the
 * same: a link, a different case on a Mac or Windows disk, or a hard link all
 * name one file. Two files that both exist are compared by device and inode
 * (the disk's own answer); where that gives no answer (an inode of 0), by
 * their resolved paths, ignoring case on the systems whose disks usually do.
 * A path that does not exist is not any existing file.
 */
function sameFile(a, b) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  let sa = null;
  let sb = null;
  try { sa = fs.statSync(a, { bigint: true }); sb = fs.statSync(b, { bigint: true }); } catch (e) { sa = null; sb = null; }
  if (sa && sb && sa.ino !== 0n && sb.ino !== 0n) return sa.dev === sb.dev && sa.ino === sb.ino;
  const ra = real(a);
  const rb = real(b);
  if (ra === rb) return true;
  return Boolean(sa && sb) && (process.platform === 'darwin' || process.platform === 'win32') && ra.toLowerCase() === rb.toLowerCase();
}

/*
 * Saving one icon on its own: where the save window starts, and whether the
 * place it ended at is allowed. The inputs (the logo, the simpler mark) are
 * never written over, so the default is a free name when the icon's own name
 * is theirs, and a path that is one of them is refused in words.
 */
function saveOneDefault(logoFile, smallLogo, fileName) {
  const dir = path.dirname(logoFile);
  const taken = (p) => sameFile(p, logoFile) || Boolean(smallLogo && sameFile(p, smallLogo));
  let candidate = path.join(dir, fileName);
  if (!taken(candidate)) return candidate;
  const ext = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  for (let n = 2; ; n++) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
    if (!taken(candidate) && !fs.existsSync(candidate)) return candidate;
  }
}

function checkSaveOnePath(chosen, logoFile, smallLogo) {
  if (sameFile(chosen, logoFile) || (smallLogo && sameFile(chosen, smallLogo))) {
    throw fail('exists', say().t('{file} is the logo or the simpler mark this icon is drawn from, so nothing is saved over it. Choose another name.', { file: path.basename(chosen) }), { clashes: [path.basename(chosen)] });
  }
  return chosen;
}

/*
 * The logo wrapped in the target's shape, background and padding, as an SVG
 * of its own, for an svg target. An unadorned target gives the logo as it is.
 */
function wrapSvg(text, out) {
  const plain = out.shape === 'square' && out.padding === 0 && out.background === 'transparent';
  if (plain) return text;
  const S = out.width;
  const shape = plan.svgShape(text);
  const lay = plan.layout(S, out.padding, shape.aspectWidth, shape.aspectHeight);
  const sized = plan.prepareSvg(text, lay.width, lay.height, 'auto');
  const root = plan.rootTag(sized);
  const inner = `${sized.slice(0, root.index)}${root.tag.replace(/^<(?:svg:)?svg/i, (name) => `${name} x="${lay.x}" y="${lay.y}"`)}${sized.slice(root.index + root.tag.length)}`;
  const r = out.shape === 'circle' ? S / 2 : out.radius * S;
  const clip = `<clipPath id="shape"><rect width="${S}" height="${S}" rx="${r}" ry="${r}"/></clipPath>`;
  const fill = out.background === 'transparent' ? '' : `<rect width="${S}" height="${S}" rx="${r}" ry="${r}" fill="${out.background}"/>`;
  const g = out.shape === 'square' ? inner : `<g clip-path="url(#shape)">${inner}</g>`;
  return `<svg xmlns="${plan.SVG_NS}" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">${out.shape === 'square' ? '' : `<defs>${clip}</defs>`}${fill}${g}</svg>\n`;
}

/* ---------------------------------------------------------------- generate */

function loadSource(bytes, info) {
  if (info.kind === 'svg') return { kind: 'svg', text: svgText(bytes), aspectW: info.aspectWidth, aspectH: info.aspectHeight };
  let decoded;
  try { decoded = png.decode(bytes); } catch (err) { throw fail('not-a-logo', say().t('{name}: {reason}.', { name: path.basename(info.path), reason: err.message })); }
  return { kind: 'png', decoded, aspectW: decoded.width, aspectH: decoded.height };
}

const remove = (p) => { try { fs.rmSync(p, { force: true }); } catch (e) { /* it stays */ } };
// Puts replaced files back over what this run wrote, each on its own: one that cannot go back keeps its copy.
function restore(replaced) {
  for (const r of replaced) { try { fs.renameSync(r.backup, r.path); } catch (e) { /* the copy stays beside it */ } }
}

// The run is safe: the copies of what it replaced go, but not one that is being kept.
function discard(replaced) {
  for (const r of replaced) if (!r.keep) remove(r.backup);
}

function partName(dir, file) {
  return path.join(dir, `.${file}.part-${process.pid.toString(36)}`);
}

async function generate(logoFile, outDir, opts = {}) {
  const { onProgress, ctl } = opts;
  const tell = (e) => { if (onProgress) onProgress(e); };
  const checked = plan.validatePreset(opts.preset || plan.builtinPreset());
  if (!checked.ok) throw fail('bad-preset', say().t('the preset is not usable: {reason}.', { reason: checked.problems[0].message }), { problems: checked.problems });
  // --background is the colour of the brand, so the manifest's splash colour follows it.
  const site = plan.filledSite(checked.preset.site, path.basename(logoFile));
  if (plan.normaliseHex(opts.background)) site.backgroundColor = plan.normaliseHex(opts.background);
  const preset = { ...checked.preset, site };
  tell({ stage: 'read', fraction: 0, id: null, done: 0, total: 0 });
  await breathe();
  checkCancel(ctl);

  const logoBytes = readLogoFile(logoFile);
  const info = parseLogo(logoFile, logoBytes);
  let smallInfo = null;
  let smallBytes = null;
  if (opts.smallLogo) {
    smallBytes = readLogoFile(opts.smallLogo);
    smallInfo = parseLogo(opts.smallLogo, smallBytes);
  }

  if (opts.padding !== undefined && opts.padding !== null && !(typeof opts.padding === 'number' && opts.padding >= 0 && opts.padding <= plan.MAX_ALL_PADDING)) {
    throw fail('usage', say().t('--padding has to be a number from 0 to {max}.', { max: plan.MAX_ALL_PADDING }));
  }
  const planOptions = (edge, tile) => ({
    tile: tile || null,
    only: opts.only, background: opts.background, smallLogo: Boolean(smallInfo), sheet: opts.sheet,
    padding: typeof opts.padding === 'number' ? opts.padding : null, edge: edge || null,
  });
  let planned = plan.planIcons(info, preset, planOptions(null, null));
  if (planned.unknownOnly.length) {
    throw fail('usage', say().t('--only names {names}, which is not a target or a group in this preset. See --list-targets.', { names: planned.unknownOnly.join(', ') }));
  }
  let images = planned.outputs.filter((o) => o.kind === 'image');
  if (!images.length) throw fail('no-targets', say().t('there is nothing to make: every target is switched off or left out by --only.'));

  const folder = path.resolve(outDir);
  const folderExists = fs.existsSync(folder);
  if (folderExists && !fs.statSync(folder).isDirectory()) throw fail('exists', say().t('{name} is a file, not a folder.', { name: path.basename(folder) }), { clashes: [path.basename(folder)] });

  // Everything about the destination is settled before anything is drawn.
  const clashes = [];
  for (const out of planned.outputs) {
    const target = path.join(folder, out.file);
    let there = null;
    try { there = fs.lstatSync(target); } catch (e) { there = null; }
    if (!there) continue;
    // A folder is not a file to replace: said now, before any old file is touched.
    if (opts.replace && there.isDirectory()) throw fail('write-failed', say().t('{name} could not be saved: {reason}.', { name: out.file, reason: say().t('it is a folder') }));
    if (sameFile(target, logoFile)) {
      throw fail('exists', say().t('{file} is the logo itself. Nothing here writes over the logo; give another folder with -o.', { file: out.file }), { clashes: [out.file] });
    }
    if (opts.smallLogo && sameFile(target, opts.smallLogo)) {
      throw fail('exists', say().t('{file} is the simpler mark itself. Nothing here writes over the simpler mark; give another folder with -o.', { file: out.file }), { clashes: [out.file] });
    }
    clashes.push(out.file);
  }
  if (clashes.length && !opts.replace) {
    throw fail('exists', (clashes.length > 5
      ? say().t('{n} files already there: {names}, and more. Nothing here writes over a file that exists; use another folder, or --replace to replace just these.', { n: clashes.length, names: clashes.slice(0, 5).join(', ') })
      : say().tn(clashes.length, '{n} file already there: {names}. Nothing here writes over a file that exists; use another folder, or --replace to replace just that one.', '{n} files already there: {names}. Nothing here writes over a file that exists; use another folder, or --replace to replace just these.', { names: clashes.join(', ') })), { clashes });
  }

  // What the drawer cannot draw the way a browser does, said before anything is drawn.
  const logoNotes = [...info.warnings, ...(smallInfo ? smallInfo.warnings : [])];
  const publicOutputs = (list) => list.map((o) => ({ id: o.id, file: o.file, kind: o.kind, format: o.format, width: o.width || null, height: o.height || null }));
  if (opts.dryRun) {
    return {
      folder, input: path.resolve(logoFile), files: planned.outputs.length, bytes: null, dryRun: true,
      outputs: publicOutputs(planned.outputs).map((o) => ({ ...o, path: path.join(folder, o.file), bytes: null })),
      skipped: planned.skipped, warnings: [...logoNotes, ...planned.warnings], failed: [],
    };
  }

  // Draw.
  await breathe();
  checkCancel(ctl);
  const sources = { logo: loadSource(logoBytes, info), small: smallBytes ? loadSource(smallBytes, smallInfo) : null };
  await breathe();
  checkCancel(ctl);
  // A background of "auto" is the logo's own edge colour, unless a colour was named or the logo has none.
  // The same look says whether the logo draws anything at all: a logo with every pixel clear makes no icons.
  const look = await lookOf(sources.logo, { rasteriser: opts.rasteriser, ctl });
  checkCancel(ctl);
  if (look.blank) throw fail('failed', say().t('The logo draws nothing visible, so no icons were made.'));
  if (sources.small) {
    const smallLook = await lookOf(sources.small, { rasteriser: opts.rasteriser, ctl });
    checkCancel(ctl);
    if (smallLook.blank) throw fail('failed', say().t('The simpler mark draws nothing visible, so no icons were made.'));
    if (smallLook.failed) throw fail('failed', say().t('{file} could not be drawn.', { file: path.basename(opts.smallLogo || '') }));
  }
  if (!plan.normaliseHex(opts.background) && images.some((o) => o.auto)) {
    if (look.edge || look.tile) {
      planned = plan.planIcons(info, preset, planOptions(look.edge, look.tile));
      images = planned.outputs.filter((o) => o.kind === 'image');
    }
  }
  tell({ stage: 'render', fraction: 0.1, id: null, done: 0, total: images.length });
  // A shape cut out of a tile is shown in the site's colour, else white or black.
  const tile = look.edge || look.tile ? [plan.hexToRgb(checked.preset.site.backgroundColor), [255, 255, 255], [0, 0, 0]] : null;
  const drawing = await drawAll(images, sources, { rasteriser: opts.rasteriser, ctl, onProgress, tile });
  checkCancel(ctl);

  const warnings = [...logoNotes, ...planned.warnings];
  const failed = [];
  const buffers = []; // { out, file, data }
  const sheetItems = [];
  const faint = []; // files in which the logo can hardly be seen
  for (const out of images) {
    if (out.format === 'svg') {
      const text = wrapSvg(sources.logo.text, out);
      buffers.push({ out, data: Buffer.from(text, 'utf8') });
      sheetItems.push({ id: out.id, file: out.file, format: 'svg', width: out.width, height: out.height, sizes: out.sizes, purpose: out.purpose, group: out.group, svg: text });
      continue;
    }
    if (drawing.failed.has(out.id)) { failed.push({ id: out.id, detail: drawing.failed.get(out.id) }); continue; }
    const entries = drawing.done.get(out.id);
    let data;
    if (out.format === 'ico') data = png.encodeIco(entries.map((e) => ({ width: e.width, height: e.height, png: e.png })));
    else if (out.format === 'icns') data = icns.encode(new Map(entries.map((e) => [e.size, e.png])));
    else data = entries[0].png;
    buffers.push({ out, data });
    const biggest = entries[entries.length - 1];
    if (biggest.faint) faint.push(out.file);
    sheetItems.push({ id: out.id, file: out.file, format: out.format, width: biggest.width, height: biggest.height, sizes: out.sizes, purpose: out.purpose, group: out.group, png: biggest.png, ios: out.head === 'apple-touch-icon' });
    if (out.purpose === 'maskable' && biggest.reach > 0.4) {
      // reach was measured from the drawn pixels. It grows in step with the logo's size, so
      // the padding that would bring it inside the circle follows from where it is now.
      const atNone = biggest.reach / Math.max(0.05, 1 - 2 * (out.padding || 0));
      const need = Math.min(45, Math.ceil(Math.max(0, (1 - 0.4 / atNone) / 2) * 100));
      if (opts.padding === 0) {
        // A logo given as a finished icon is used as it is, so there is no padding to suggest: just say what may happen.
        warnings.push({ id: out.id, kind: 'safe-zone', detail: say().t('{file}: the logo is used as it is, and part of it reaches {percent}% of the way from the centre, so a phone that crops icons to a circle may cut it.', { file: out.file, percent: Math.round(biggest.reach * 100) }) });
      } else warnings.push({ id: out.id, kind: 'safe-zone', detail: say().t('{file}: part of the logo reaches {percent}% of the way from the centre, outside the 40% safe circle phones keep, so a circular crop may cut it. Padding of {need}% on this target would keep it inside.', { file: out.file, percent: Math.round(biggest.reach * 100), need }) });
    }
  }
  // The SVG icon is the logo as it is, so it is as hard to see as the other clear ones.
  if (images.some((o) => o.background === 'transparent' && faint.includes(o.file))) {
    faint.push(...images.filter((o) => o.format === 'svg' && o.background === 'transparent').map((o) => o.file));
  }
  let unread = null; // an old manifest that cannot be read, so it is kept under another name
  let themeColor = preset.site.themeColor; // the head line says the colour the manifest ends up with
  for (const out of planned.outputs) {
    if (out.kind === 'manifest') {
      let text = plan.toManifest(preset, images.filter((i) => !failed.some((f) => f.id === i.id)));
      if (clashes.includes(out.file)) {
        // What this run was given: the command line's options, and a colour put behind the icons.
        const given = [...(opts.given || []), ...(plan.normaliseHex(opts.background) ? ['background_color'] : [])];
        let merged = null;
        try { merged = plan.mergeManifest(fs.readFileSync(path.join(folder, out.file), 'utf8'), text, given, checked.preset.site.name.trim() ? [] : ['name', 'short_name']); } catch (e) { merged = null; }
        if (merged === null) unread = out.file; else { text = merged; themeColor = JSON.parse(merged).theme_color; }
      }
      buffers.push({ out, data: Buffer.from(text, 'utf8') });
    }
    if (out.kind === 'head') buffers.push({ out, data: Buffer.from(plan.toHead({ ...preset, site: { ...preset.site, themeColor } }, planned.outputs.filter((o) => o.kind !== 'image' || !failed.some((f) => f.id === o.id))), 'utf8') });
    if (out.kind === 'sheet') {
      tell({ stage: 'sheet', fraction: 0.75, id: out.id, done: 0, total: 1 });
      buffers.push({ out, data: Buffer.from(sheetModule.sheet(sheetItems, { title: preset.site.name, site: preset.name }), 'utf8') });
    }
  }
  if (!buffers.some((b) => b.out.kind === 'image')) throw fail('failed', say().t('no icon could be made: {reasons}', { reasons: failed.map((f) => say().t('{id}: {detail}', { id: f.id, detail: f.detail })).join('; ') }));
  checkCancel(ctl);

  // Write: a part name each, renamed into place, undone if stopped.
  const madeFolder = !folderExists;
  if (madeFolder) {
    try { fs.mkdirSync(folder, { recursive: true }); } catch (err) { throw writeFailure(err, path.basename(folder), { folder: true }); }
  }
  const created = [];
  const replaced = []; // { path, backup }: the user's own files this run replaced, kept aside until the run is safe
  const parts = [];
  const results = [];
  let bytes = 0;
  let writing = '';
  let keptOld = null;
  try {
    let n = 0;
    for (const { out, data } of buffers) {
      await breathe();
      checkCancel(ctl);
      writing = out.file;
      const finalPath = path.join(folder, out.file);
      const part = partName(folder, out.file);
      parts.push(part);
      fs.writeFileSync(part, data, { flag: 'wx' });
      const existed = clashes.includes(out.file);
      // Recheck at the last moment: a file that appeared since the check is not ours to replace.
      if (!existed && fs.existsSync(finalPath)) throw fail('exists', say().t('{file} appeared while this ran. Nothing was written over it.', { file: out.file }), { clashes: [out.file] });
      if (existed && fs.existsSync(finalPath)) {
        const keep = out.file === unread;
        const backup = keep ? plan.freeName(`${finalPath}.old`, (p) => fs.existsSync(p)) : path.join(folder, `.${out.file}.was-${process.pid.toString(36)}`);
        fs.renameSync(finalPath, backup);
        replaced.push({ path: finalPath, backup, keep });
        if (keep) keptOld = path.basename(backup);
      }
      fs.renameSync(part, finalPath);
      parts.pop();
      if (!existed) created.push(finalPath);
      bytes += data.length;
      results.push({ id: out.id, file: out.file, path: finalPath, kind: out.kind, format: out.format, width: out.width || null, height: out.height || null, bytes: data.length });
      n++;
      tell({ stage: 'write', fraction: 0.8 + 0.2 * (n / buffers.length), id: out.id, done: n, total: buffers.length });
    }
  } catch (err) {
    for (const p of [...parts, ...created]) remove(p);
    restore(replaced);
    if (madeFolder) { try { fs.rmdirSync(folder); } catch (e) { /* not empty: not ours alone */ } }
    throw writeFailure(err, writing || path.basename(folder));
  }

  // Safe: the replaced files' backups go, unless a batch holds them until all its logos are done.
  if (Array.isArray(opts.keepBackups)) opts.keepBackups.push(...replaced);
  else discard(replaced);
  return {
    folder, input: path.resolve(logoFile), files: results.length, bytes, outputs: results,
    skipped: planned.skipped, warnings, failed, ...(keptOld ? { keptOld } : {}), ...(faint.length ? { faint } : {}),
  };
}

/* ------------------------------------------------------- a folder of logos */

// The most a picker shows. A folder with more says so, and the rest are not read.
const MAX_LISTED = 500;

/**
 * What is in a folder that may be a logo: its SVGs and PNGs (the top level only, in name order),
 * each read the way a run reads it. { logos: [...every one, with ok], usable: [...the ok ones],
 * more: how many were left out past MAX_LISTED }. A logo that cannot be used (an unsafe SVG,
 * something that is not a picture at all) is still listed, with ok false and its reason, so a
 * person sees it and knows why it is not offered.
 */
function listLogos(folder) {
  const dirPath = path.resolve(folder);
  let names;
  try {
    if (!fs.statSync(dirPath).isDirectory()) throw fail('not-a-folder', say().t('{name} is not a folder.', { name: path.basename(dirPath) }));
    names = fs.readdirSync(dirPath);
  } catch (err) {
    if (err.code === 'not-a-folder') throw err;
    throw fail('unreadable', cannotRead(path.basename(dirPath), err));
  }
  const wanted = plan.logoNames(names).filter((n) => { try { return fs.statSync(path.join(dirPath, n)).isFile(); } catch (e) { return false; } });
  const logos = [];
  for (const name of wanted.slice(0, MAX_LISTED)) {
    const file = path.join(dirPath, name);
    try {
      const info = parseLogo(file, readLogoFile(file));
      logos.push({ name, path: file, ok: true, kind: info.kind, width: info.width, height: info.height, bytes: info.bytes });
    } catch (err) {
      logos.push({ name, path: file, ok: false, code: typeof err.code === 'string' ? err.code : 'failed', reason: err.message });
    }
  }
  return { folder: dirPath, logos, usable: logos.filter((l) => l.ok), more: Math.max(0, wanted.length - MAX_LISTED) };
}

/** A name as the folders of any system compare it: composed form, case folded. */
const fold = (name) => name.normalize('NFC').toLowerCase().normalize('NFC');

/** True when something is at `p`, or at a path that differs from it only by letter case. */
function existsAnyCase(p) {
  if (fs.existsSync(p)) return true;
  try {
    const want = fold(path.basename(p));
    return fs.readdirSync(path.dirname(p)).some((n) => fold(n) === want);
  } catch (err) { return false; }
}

/**
 * The folder each logo's icons go into: "<name> (icons)" beside the logo, or in the place
 * `outputFor(name)` gives (a flow's folder), and free: no two logos get the same one, and none
 * is a folder that is already there. In the order the logos are given.
 */
function outFolders(files, { outputFor = null } = {}) {
  // Names are compared without regard to case on every platform: a folder made on Linux stays valid
  // when it is copied to Windows or a Mac, where Mark and mark are the same name.
  const key = (p) => fold(path.resolve(p));
  const taken = new Set();
  const out = [];
  for (const file of files) {
    const stem = path.basename(file, path.extname(file));
    const name = plan.outputFolderName(stem);
    let folder = null;
    if (outputFor) {
      for (let n = 1; n < 1000; n++) {
        const candidate = outputFor(n === 1 ? name : `${name} ${n}`);
        if (candidate && !taken.has(key(candidate))) { folder = path.resolve(candidate); break; }
      }
    }
    if (!folder) folder = path.resolve(plan.freeName(path.join(path.dirname(file), name), (p) => existsAnyCase(p) || taken.has(key(p))));
    taken.add(key(folder));
    out.push(folder);
  }
  return out;
}

/**
 * Several logos in one run: each makes its own set of the same targets in its own folder. One
 * progress across them all (each report also says which logo, index and count), one stop. Every
 * logo is read, and checked as safe, before the first byte is written. A run that is stopped keeps
 * the logos it finished (the error carries them as `made`); one that fails part way takes back the
 * files it made, and a folder only when nothing else is in it. Options are `generate`'s, plus
 * `outputFor(name)` for a flow's folder, or `folders` (one path for each logo) to name them.
 */
async function generateMany(files, opts = {}) {
  const list = (files || []).map((f) => path.resolve(f));
  if (!list.length) throw fail('usage', say().t('There is no logo to make icons from.'));
  const { onProgress, ctl, outputFor, folders: given, ...rest } = opts;
  for (const file of list) parseLogo(file, readLogoFile(file));
  const folders = given ? given.map((f) => path.resolve(f)) : outFolders(list, { outputFor });
  const made = [];
  const backups = []; // files this batch replaced, each with the copy of what was there
  let at = 0;
  try {
    for (let i = 0; i < list.length; i++) {
      at = i;
      checkCancel(ctl);
      const name = path.basename(list[i]);
      const existed = fs.existsSync(folders[i]);
      const result = await generate(list[i], folders[i], {
        ...rest, ctl, keepBackups: backups,
        onProgress: (e) => { if (onProgress) onProgress({ ...e, fraction: (i + Math.min(1, e.fraction || 0)) / list.length, logo: name, index: i, count: list.length }); },
      });
      made.push({ ...result, name, madeFolder: !existed });
    }
  } catch (err) {
    // Say which logo's folder it was, for the caller to name in its message.
    if (err && typeof err === 'object' && err.failedFolder === undefined) err.failedFolder = folders[at];
    if ((ctl && ctl.cancelled) || err.code === 'cancelled') {
      discard(backups);
      throw Object.assign(err, { made });
    }
    const restored = new Set(backups.map((b) => b.path));
    restore(backups);
    for (const m of made.reverse()) {
      if (m.dryRun) continue;
      for (const o of m.outputs) if (!restored.has(o.path)) remove(o.path);
      if (m.madeFolder) { try { fs.rmdirSync(m.folder); } catch (e) { /* something else is in it */ } }
    }
    throw err;
  }
  discard(backups);
  return {
    logos: made.map(({ madeFolder, ...m }) => m),
    files: made.reduce((n, m) => n + m.files, 0),
    bytes: made.every((m) => m.bytes === null) ? null : made.reduce((n, m) => n + (m.bytes || 0), 0),
    failed: made.flatMap((m) => m.failed.map((f) => ({ ...f, logo: m.name }))),
    dryRun: made.some((m) => m.dryRun) || undefined,
  };
}

/** One picture of the logo as an icon, for a window's own display. */
async function preview(logoFile, opts = {}) {
  const info = parseLogo(logoFile, readLogoFile(logoFile));
  const size = opts.size || 128;
  if (!Number.isInteger(size) || size < plan.MIN_SIZE || size > plan.MAX_SIZE) throw fail('usage', say().t('size has to be a whole number from {min} to {max}.', { min: plan.MIN_SIZE, max: plan.MAX_SIZE }));
  const background = opts.background ? plan.normaliseHex(opts.background) || 'transparent' : 'transparent';
  const out = {
    id: 'preview', format: 'png', entries: [{ size, small: false }], sizes: [size], padding: opts.padding || 0,
    shape: opts.shape || 'square', radius: opts.shape === 'rounded' ? (opts.radius === undefined ? plan.DEFAULT_RADIUS : opts.radius) : 0,
    background: background === 'transparent' || !opts.background ? 'transparent' : background, hint: 'auto',
  };
  const sources = { logo: loadSource(readLogoFile(logoFile), info), small: null };
  const drawing = await drawAll([out], sources, { rasteriser: opts.rasteriser });
  if (drawing.failed.size) throw fail('failed', drawing.failed.get('preview'));
  const entry = drawing.done.get('preview')[0];
  return { png: entry.png, width: entry.width, height: entry.height };
}

/** The preview sheet as HTML, for a result `generate` returned with its files read back. */
async function sheet(result, opts = {}) {
  const items = [];
  for (const o of result.outputs) {
    if (o.kind !== 'image') continue;
    const data = fs.readFileSync(o.path);
    if (o.format === 'svg') items.push({ id: o.id, file: o.file, format: 'svg', width: o.width, height: o.height, sizes: [o.width], svg: data.toString('utf8'), group: o.group });
    else if (o.format === 'icns') {
      const pics = icns.read(data).filter((p) => p.png).map((p) => ({ png: p.png, width: png.readHeader(p.png).width }));
      pics.sort((x, y) => x.width - y.width);
      const big = pics[pics.length - 1];
      items.push({ id: o.id, file: o.file, format: 'icns', width: big.width, height: big.width, sizes: [...new Set(pics.map((p) => p.width))], png: big.png, group: o.group });
    } else if (o.format === 'ico') {
      const pics = png.readIco(data);
      const big = pics[pics.length - 1];
      items.push({ id: o.id, file: o.file, format: 'ico', width: big.width, height: big.height, sizes: pics.map((p) => p.width), png: big.png, group: o.group });
    } else items.push({ id: o.id, file: o.file, format: 'png', width: o.width, height: o.height, sizes: [o.width], png: data, group: o.group });
  }
  return sheetModule.sheet(items, { title: opts.title || 'Icons', site: opts.subtitle || null });
}

module.exports = {
  control, sameFile, writeFailure, whyUnwritable, whyUnreadable, isSystemError, saveOneDefault, checkSaveOnePath, inspectLogo, loadPreset, savePreset, generate, generateMany, listLogos, outFolders, existsAnyCase, preview, sheet, maskCrops, problemLine, logoEdge, logoLook, edgeOf,
  defaultRasteriser: rasteriserModule.defaultRasteriser,
};
