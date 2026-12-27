'use strict';

/*
 * Every decision Just Icons makes, and nothing else.
 *
 * What a target is and which ones come built in, whether a preset file is
 * sound, which outputs a run will write for a given logo, where the logo sits
 * inside each icon, whether an SVG is safe to hand to a renderer, and the text
 * of site.webmanifest and the HTML head lines. Pure functions over plain
 * objects: no filesystem, no Buffers, no Electron, no DOM. Loadable as a
 * CommonJS module and as a plain <script> in the window, which is why there
 * are no requires and why the export at the bottom is guarded.
 *
 * The decisions that matter most are two. A target's file name can never leave
 * the output folder (safeFileName), and an SVG that could run or fetch
 * anything is refused before a renderer sees it (engine's checkSvg).
 */

/* ------------------------------------------------------------------ limits */

const MIN_SIZE = 8;
const MAX_SIZE = 2048;
const MAX_ICO_SIZE = 256;
const MAX_LOGO_BYTES = 64 * 1024 * 1024;
const MAX_TARGETS = 200;
const HEAVY_SVG_BYTES = 50 * 1024;   // a favicon.svg heavier than this slows every page
const SCHEMA = 'ponderdev.justicons-preset/1';
const SHAPES = ['square', 'rounded', 'circle'];
const FORMATS = ['png', 'ico', 'icns', 'svg'];
// The ten sizes of the macOS iconset are seven distinct pictures; an icns always carries all of them.
const ICNS_SIZES = [16, 32, 64, 128, 256, 512, 1024];
// The most space a person may ask for round the logo on every target at once (--padding).
const MAX_ALL_PADDING = 0.3;
const PURPOSES = ['any', 'maskable', 'monochrome'];
const HEADS = ['icon', 'apple-touch-icon', 'none'];
const HINTS = ['auto', 'crisp'];
const DEFAULT_RADIUS = 0.2237;
const MANIFEST_FILE = 'site.webmanifest';
const HEAD_FILE = 'head.html';
const SHEET_FILE = 'preview.html';

// The name of the SVG language's namespace. It is a label every SVG carries, not an
// address anything is fetched from, and is written this way so nothing reading the
// source mistakes it for a network address.
const SVG_NS = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');

const WINDOWS_RESERVED = ['con', 'prn', 'aux', 'nul', 'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'];

/* -------------------------------------------------------------------- text */

/*
 * The sentences this file and the engine say to a person go through
 * planWords.t, so the window can have them in its language. Until someone
 * hands over other words they are the English, filled in exactly as a
 * template string would be, which is what the command line prints: it stays
 * English on purpose, so it never calls useWords and its output does not
 * change by a byte. The window (app.js, with Kit) and the main side (with its
 * kit language) each call useWords.
 */
const englishFill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
const english = {
  t: (source, vars) => englishFill(source, vars),   // strings: passes on
  tn: (n, one, other, vars = {}) => englishFill(n === 1 ? one : other, Object.assign({ n: String(n) }, vars)),
};
let planWords = english;

/** Hand over the words to say things in: { t, tn }, as the kit gives them. */
function useWords(w) {
  planWords = w && typeof w.t === 'function' && typeof w.tn === 'function' ? { t: w.t, tn: w.tn } : english;
  return planWords;
}

/** The words in use now, for the engine, which says things through the same hook. */
function words() {
  return planWords;
}

function many(n, one, plural = `${one}s`) {
  return `${n} ${n === 1 ? one : plural}`;
}

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------------------------------------------ colour */

/** "#abc" or "#aabbcc" (any case) to "#aabbcc", or null. */
function normaliseHex(text) {
  if (typeof text !== 'string') return null;
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(text.trim());
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return `#${h}`;
}

function hexToRgb(hex) {
  const h = normaliseHex(hex);
  if (!h) return null;
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

/**
 * The short name for a site name, for under an icon: the name itself when it is
 * 12 characters or fewer, else as many whole words as fit, else the first 12 characters.
 */
function shortNameFor(name) {
  // Cut by whole characters (a grapheme: an emoji or a letter with its accent is one), never through one.
  const chars = (text) => (typeof Intl !== 'undefined' && Intl.Segmenter
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (x) => x.segment)
    : Array.from(text));
  const text = String(name).trim();
  if (chars(text).length <= 12) return text;
  const words = text.split(/\s+/);
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (chars(next).length > 12) break;
    out = next;
  }
  return out || chars(text).slice(0, 12).join('');
}

/* ------------------------------------------------------------- file names */

/*
 * A target's file name is a plain name in the output folder. A preset is a
 * file somebody else may have written, so this is the one gate between it and
 * the disk.
 */
function safeFileName(name) {
  if (typeof name !== 'string' || !name) return { ok: false, reason: planWords.t('is empty') };
  if (name.length > 120) return { ok: false, reason: planWords.t('is too long') };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, reason: planWords.t('has a control character in it') };
  if (/[\\/]/.test(name)) return { ok: false, reason: planWords.t('names a folder; it has to be a plain file name') };
  if (/^[a-zA-Z]:/.test(name)) return { ok: false, reason: planWords.t('starts with a drive letter') };
  if (name === '.' || name === '..' || name.startsWith('.')) return { ok: false, reason: planWords.t('starts with a dot') };
  if (/[<>:"|?*]/.test(name)) return { ok: false, reason: planWords.t('has a character Windows does not allow in a name') };
  if (/[ .]$/.test(name)) return { ok: false, reason: planWords.t('ends in a space or a dot, which Windows drops') };
  const stem = name.split('.')[0].toLowerCase();
  if (WINDOWS_RESERVED.includes(stem)) return { ok: false, reason: planWords.t('is a name Windows keeps for a device') };
  return { ok: true };
}

function extensionFor(format) {
  return `.${format}`;
}

/** First of `name`, `name 2`, `name 3`... that `exists` does not know. */
function freeName(base, exists) {
  if (!exists(base)) return base;
  for (let n = 2; n < 100000; n++) {
    const candidate = `${base} ${n}`;
    if (!exists(candidate)) return candidate;
  }
  return `${base} ${Date.now()}`;
}

/**
 * The folder a run writes into when nobody names one: "<logo name> (icons)",
 * then "<logo name> (icons) 2". The same words in the window and on the command
 * line, and the same shape as the other two site tools' folders.
 */
const FOLDER_WORD = 'icons';
function outputFolderName(stem) {
  return `${stem} (${FOLDER_WORD})`;
}

/**
 * The files in a folder that may be logos, by name: SVGs and PNGs, no hidden
 * files, in name order (capitals and numbers the way a person sorts them).
 * Names are plain file names. Whether each one can really be used is the
 * engine's to say (listLogos); this only reads the names.
 */
function logoNames(names) {
  return (names || []).map(String)
    .filter((n) => /\.(svg|png)$/i.test(n) && !n.startsWith('.') && !/[\\/]/.test(n))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0));
}

function isDeviceName(name) {
  const base = String(name).replace(/\\/g, '/').split('/').pop();
  return WINDOWS_RESERVED.includes(base.split('.')[0].toLowerCase());
}

/* ----------------------------------------------------------------- the SVG */

/*
 * The size an SVG says it has, as far as the shape goes. A viewBox gives the
 * shape; width and height alone give it too. Percentages and em have no size
 * without a page, so they are ignored. Returns null when it has no shape.
 */
function rootTag(text) {
  // A comment may name <svg first, and an attribute may hold a ">".
  const masked = String(text).replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>/g, (s) => ' '.repeat(s.length));
  const m = /<(?:svg:)?svg(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(masked);
  return m && { index: m.index, tag: String(text).slice(m.index, m.index + m[0].length) };
}

function svgShape(text) {
  const root = rootTag(text);
  if (!root) return null;
  const attr = (name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(root.tag);
    return m ? (m[2] !== undefined ? m[2] : m[3]) : null;
  };
  const length = (v) => {
    if (v === null) return null;
    const m = /^\s*([0-9]*\.?[0-9]+(?:e[+-]?\d+)?)\s*(px|pt|mm|cm|in|pc)?\s*$/i.exec(v);
    if (!m) return null;
    const unit = (m[2] || 'px').toLowerCase();
    const k = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }[unit];
    return parseFloat(m[1]) * k;
  };
  const vb = attr('viewBox');
  let box = null;
  if (vb) {
    const n = vb.trim().split(/[\s,]+/).map(Number);
    if (n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0) box = { minX: n[0], minY: n[1], width: n[2], height: n[3] };
  }
  const w = length(attr('width'));
  const h = length(attr('height'));
  if (box) return { width: w && h ? w : box.width, height: w && h ? h : box.height, aspectWidth: box.width, aspectHeight: box.height, viewBox: box };
  if (w && h && w > 0 && h > 0) return { width: w, height: h, aspectWidth: w, aspectHeight: h, viewBox: null };
  return null;
}

/*
 * The SVG with its outer size set to exactly width by height, so a browser
 * draws it to fill that box. Adds a viewBox when there is none, so a logo drawn
 * for 64 by 64 scales instead of being cropped. `hint` crisp turns off
 * anti-aliasing of edges, for the very small sizes where it only blurs.
 */
function prepareSvg(text, width, height, hint) {
  const shape = svgShape(text);
  const clean = text.replace(/^﻿/, '').replace(/<\?xml[^>]*\?>/i, '').replace(/<!DOCTYPE[^>]*>/i, '');
  const root = rootTag(clean);
  if (!root) return clean;
  const sized = root.tag.replace(/^<((?:svg:)?svg)([\s\S]*)>$/i, (all, name, inside) => {
    const closed = inside.endsWith('/');
    const attrs = closed ? inside.slice(0, -1) : inside;
    // The root's own x, y, width and height go too: the caller sets its size, and the wrapper adds x and y of its own.
    let a = attrs.replace(/\s(x|y|width|height)\s*=\s*("[^"]*"|'[^']*')/gi, '');
    if (!/\sviewBox\s*=/i.test(a) && shape) a += ` viewBox="0 0 ${shape.aspectWidth} ${shape.aspectHeight}"`;
    if (!/\sxmlns\s*=/i.test(a)) a += ` xmlns="${SVG_NS}"`;
    if (hint === 'crisp') a = a.replace(/\sshape-rendering\s*=\s*("[^"]*"|'[^']*')/i, '') + ' shape-rendering="crispEdges"';
    return `<${name}${a} width="${width}" height="${height}"${closed ? '/' : ''}>`;
  });
  return clean.slice(0, root.index) + sized + clean.slice(root.index + root.tag.length);
}

/* ------------------------------------------------------------------ preset */

function target(id, group, file, format, size, extra = {}) {
  return {
    id, group, file, format, ...(Array.isArray(size) ? { sizes: size } : { size }),
    shape: 'square', radius: 0, padding: 0, background: 'transparent',
    ...extra,
  };
}

/**
 * The site's names as one logo's files carry them: a blank name is the logo's file name without its
 * ending, and a blank short name is made from the name. The preset keeps the blank, so the next logo fills it anew.
 */
function filledSite(site, logoName) {
  const file = String(logoName || '');
  const name = site.name.trim() ? site.name : file.replace(/(.)\.[^.]*$/, '$1').trim() || file;
  return { ...site, name, shortName: site.shortName.trim() ? site.shortName : shortNameFor(name) };
}

/*
 * The built-in targets. They are a preset like any other: every one can be
 * switched off, edited or replaced, so when Apple or Google change a rule
 * people can follow it before this tool does.
 */
function builtinPreset() {
  return {
    schema: SCHEMA,
    name: 'Web and app icons',
    site: {
      name: '', shortName: '', themeColor: '#ffffff', backgroundColor: '#ffffff',
      display: 'standalone', startUrl: '/', pathPrefix: '/',
      manifestFile: MANIFEST_FILE, headFile: HEAD_FILE,
    },
    targets: [
      target('favicon', 'web', 'favicon.ico', 'ico', [16, 32, 48], { head: 'icon' }),
      target('favicon-svg', 'web', 'favicon.svg', 'svg', 512, { head: 'icon' }),
      target('icon-16', 'web', 'icon-16.png', 'png', 16),
      target('icon-32', 'web', 'icon-32.png', 'png', 32),
      target('icon-48', 'web', 'icon-48.png', 'png', 48),
      target('apple-touch-icon', 'apple', 'apple-touch-icon.png', 'png', 180, { solid: true, background: 'auto', head: 'apple-touch-icon' }),
      target('icon-192', 'pwa', 'icon-192.png', 'png', 192, { manifest: true, head: 'icon' }),
      target('icon-512', 'pwa', 'icon-512.png', 'png', 512, { manifest: true }),
      target('icon-maskable-512', 'android', 'icon-maskable-512.png', 'png', 512,
        { padding: 0.1, solid: true, background: 'auto', purpose: 'maskable', manifest: true }),
      // The optional app icon group: off until asked for, with --only app or in the window.
      target('app-icon-1024', 'app', 'app-icon-1024.png', 'png', 1024,
        { shape: 'rounded', radius: DEFAULT_RADIUS, padding: 0.098, enabled: false }),
      target('app-icon-512', 'app', 'app-icon-512.png', 'png', 512,
        { shape: 'rounded', radius: DEFAULT_RADIUS, padding: 0.098, enabled: false }),
      target('app-icon-256', 'app', 'app-icon-256.png', 'png', 256,
        { shape: 'rounded', radius: DEFAULT_RADIUS, padding: 0.098, enabled: false }),
      target('app-icon-128', 'app', 'app-icon-128.png', 'png', 128,
        { shape: 'rounded', radius: DEFAULT_RADIUS, padding: 0.098, enabled: false }),
      target('app-ico', 'app', 'app.ico', 'ico', [16, 20, 24, 32, 40, 48, 64, 128, 256], { enabled: false }),
      target('app-icns', 'app', 'app.icns', 'icns', ICNS_SIZES,
        { shape: 'rounded', radius: DEFAULT_RADIUS, padding: 0.098, enabled: false }),
    ],
  };
}

/*
 * Fills defaults and checks every field. Returns every problem at once, not
 * the first, so a person editing a preset by hand fixes them in one go. Never
 * throws and never changes its argument.
 */
function validatePreset(input) {
  const problems = [];
  const add = (target, field, message) => problems.push({ target: target || null, field: field || null, message });

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, preset: null, problems: [{ target: null, field: null, message: planWords.t('a preset is a JSON object') }] };
  }
  if (input.schema !== undefined && typeof input.schema === 'string' && !input.schema.startsWith('ponderdev.justicons-preset/')) {
    add(null, 'schema', planWords.t('this is not a Just Icons preset (schema is "{schema}")', { schema: input.schema }));
  } else if (typeof input.schema === 'string' && Number(input.schema.split('/')[1]) > 1) {
    add(null, 'schema', planWords.t('this preset is from a newer Just Icons than this one'));
  }
  const base = builtinPreset().site;
  const siteIn = input.site && typeof input.site === 'object' && !Array.isArray(input.site) ? input.site : {};
  if (input.site !== undefined && siteIn !== input.site) add(null, 'site', planWords.t('site has to be an object'));
  const site = { ...base, ...siteIn };
  for (const key of ['name', 'shortName', 'display', 'startUrl', 'pathPrefix']) {
    if (typeof site[key] !== 'string') { add(null, `site.${key}`, planWords.t('has to be text')); site[key] = base[key]; }
  }
  for (const key of ['themeColor', 'backgroundColor']) {
    const hex = normaliseHex(site[key]);
    if (!hex) { add(null, `site.${key}`, planWords.t('has to be a colour like #23405e')); site[key] = base[key]; } else site[key] = hex;
  }
  for (const key of ['manifestFile', 'headFile']) {
    if (site[key] === null || site[key] === '') { site[key] = null; continue; }
    const name = safeFileName(site[key]);
    if (typeof site[key] !== 'string' || !name.ok) { add(null, `site.${key}`, name.reason || planWords.t('has to be a file name')); site[key] = base[key]; }
  }
  if (!site.pathPrefix.endsWith('/')) site.pathPrefix += '/';

  const list = input.targets;
  if (!Array.isArray(list)) {
    add(null, 'targets', planWords.t('targets has to be a list'));
    return { ok: false, preset: null, problems };
  }
  if (list.length > MAX_TARGETS) add(null, 'targets', planWords.t('at most {max} targets', { max: MAX_TARGETS }));

  const seenIds = new Set();
  const seenFiles = new Set(
    [site.manifestFile, site.headFile, SHEET_FILE].filter(Boolean).map((f) => f.toLowerCase()),
  );
  const targets = [];
  list.slice(0, MAX_TARGETS).forEach((raw, index) => {
    const label = raw && typeof raw.id === 'string' && raw.id ? raw.id : `#${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { add(label, null, planWords.t('a target is an object')); return; }
    const t = { ...raw };
    const bad = (field, message) => add(label, field, message);
    const before = problems.length;

    if (typeof t.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(t.id)) bad('id', planWords.t('has to be lower case letters, digits and dashes'));
    else if (seenIds.has(t.id)) bad('id', planWords.t('is used by another target'));
    else seenIds.add(t.id);

    if (!FORMATS.includes(t.format)) bad('format', planWords.t('has to be one of {list}', { list: FORMATS.join(', ') }));

    if (typeof t.file !== 'string') bad('file', planWords.t('has to be a file name'));
    else {
      const ok = safeFileName(t.file);
      if (!ok.ok) bad('file', ok.reason);
      else if (FORMATS.includes(t.format) && !t.file.toLowerCase().endsWith(extensionFor(t.format))) bad('file', planWords.t('has to end in {ending} for a {format}', { ending: extensionFor(t.format), format: t.format }));
      else if (seenFiles.has(t.file.toLowerCase())) bad('file', planWords.t('is the name of another target or of a file this tool writes'));
      else seenFiles.add(t.file.toLowerCase());
    }

    const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    if (t.format === 'ico') {
      const sizes = t.sizes !== undefined ? t.sizes : (t.size !== undefined ? [t.size] : undefined);
      if (!Array.isArray(sizes) || !sizes.length || sizes.length > 12 || !sizes.every((s) => intIn(s, MIN_SIZE, MAX_ICO_SIZE))) {
        bad('sizes', planWords.t('has to be a list of whole numbers from {min} to {max}', { min: MIN_SIZE, max: MAX_ICO_SIZE }));
      } else t.sizes = [...new Set(sizes)].sort((a, b) => a - b);
      delete t.size;
    } else if (t.format === 'icns') {
      // An icns always holds the same ten pictures, so there is nothing to choose.
      t.sizes = [...ICNS_SIZES];
      delete t.size;
    } else if (FORMATS.includes(t.format)) {
      if (!intIn(t.size, MIN_SIZE, MAX_SIZE)) bad('size', planWords.t('has to be a whole number from {min} to {max}', { min: MIN_SIZE, max: MAX_SIZE }));
      delete t.sizes;
    }

    t.shape = t.shape === undefined ? 'square' : t.shape;
    if (!SHAPES.includes(t.shape)) bad('shape', planWords.t('has to be one of {list}', { list: SHAPES.join(', ') }));
    t.radius = t.radius === undefined ? (t.shape === 'rounded' ? DEFAULT_RADIUS : 0) : t.radius;
    if (typeof t.radius !== 'number' || !(t.radius >= 0 && t.radius <= 0.5)) bad('radius', planWords.t('has to be a number from 0 to 0.5 (a fraction of the size)'));
    t.padding = t.padding === undefined ? 0 : t.padding;
    if (typeof t.padding !== 'number' || !(t.padding >= 0 && t.padding <= 0.45)) bad('padding', planWords.t('has to be a number from 0 to 0.45 (a fraction of the size)'));

    t.background = t.background === undefined ? 'transparent' : t.background;
    if (t.background !== 'transparent' && t.background !== 'auto') {
      const hex = normaliseHex(t.background);
      if (!hex) bad('background', planWords.t('has to be a colour like #23405e, "transparent" or "auto"')); else t.background = hex;
    }
    t.solid = t.solid === undefined ? false : t.solid;
    if (typeof t.solid !== 'boolean') bad('solid', planWords.t('has to be true or false'));
    if (t.solid === true && t.background === 'transparent') bad('background', planWords.t('cannot be transparent when solid is true'));

    t.hint = t.hint === undefined ? 'auto' : t.hint;
    if (!HINTS.includes(t.hint)) bad('hint', planWords.t('has to be one of {list}', { list: HINTS.join(', ') }));
    if (t.small !== undefined && typeof t.small !== 'boolean') bad('small', planWords.t('has to be true or false'));
    t.purpose = t.purpose === undefined ? 'any' : t.purpose;
    if (!PURPOSES.includes(t.purpose)) bad('purpose', planWords.t('has to be one of {list}', { list: PURPOSES.join(', ') }));
    t.manifest = t.manifest === undefined ? false : t.manifest;
    if (typeof t.manifest !== 'boolean') bad('manifest', planWords.t('has to be true or false'));
    t.head = t.head === undefined ? 'none' : t.head;
    if (!HEADS.includes(t.head)) bad('head', planWords.t('has to be one of {list}', { list: HEADS.join(', ') }));
    t.enabled = t.enabled === undefined ? true : t.enabled;
    if (typeof t.enabled !== 'boolean') bad('enabled', planWords.t('has to be true or false'));
    t.group = t.group === undefined ? 'custom' : t.group;
    if (typeof t.group !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(t.group)) bad('group', planWords.t('has to be lower case letters, digits and dashes'));

    if (problems.length === before) targets.push(t);
  });

  if (problems.length) return { ok: false, preset: null, problems };
  const preset = { schema: SCHEMA, name: typeof input.name === 'string' && input.name ? input.name : 'Untitled preset', site, targets };
  return { ok: true, preset, problems: [] };
}

/* -------------------------------------------------------------------- plan */

function isSquareish(w, h) {
  return Math.abs(w - h) / Math.max(w, h) <= 0.01;
}

/*
 * Where the logo goes inside an icon of `size`: the box left after padding on
 * every side, in whole pixels, and the logo's own box fitted inside it with its
 * aspect kept and centred. Whole pixels throughout is what "snap to the pixel
 * grid" means here: an SVG is then drawn straight to those integer bounds
 * rather than scaled from a bigger picture.
 */
function layout(size, padding, aspectW, aspectH) {
  const pad = Math.round(size * padding);
  const inner = Math.max(1, size - 2 * pad);
  let w = inner;
  let h = inner;
  if (aspectW > aspectH) h = Math.max(1, Math.round(inner * aspectH / aspectW));
  else if (aspectH > aspectW) w = Math.max(1, Math.round(inner * aspectW / aspectH));
  return { size, pad, inner, width: w, height: h, x: pad + Math.floor((inner - w) / 2), y: pad + Math.floor((inner - h) / 2) };
}

/*
 * How a target will really look once the window's "already a finished icon" (or --padding) is
 * applied: the padding it gets, its shape and corner radius, and whether it is a finished icon.
 * planIcons uses it, and so does the window's list, so what a row says is what is made.
 */
function looks(t, opts = {}) {
  const everyPadding = typeof opts.padding === 'number' && opts.padding >= 0 && opts.padding <= MAX_ALL_PADDING ? opts.padding : null;
  const finished = everyPadding === 0;
  return {
    finished,
    padding: everyPadding === null ? (t.padding || 0) : everyPadding,
    shape: finished ? 'square' : (t.shape || 'square'),
    radius: !finished && t.shape === 'rounded' ? t.radius : 0,
  };
}

function entriesFor(t, opts) {
  const sizes = t.format === 'ico' || t.format === 'icns' ? t.sizes : [t.size];
  return sizes.map((size) => {
    const wants = t.small !== undefined ? t.small : size <= 16;
    return { size, small: Boolean(opts.smallLogo && wants) };
  });
}

/*
 * Which outputs a run writes. `logo` is what the engine learned about the file:
 * { kind: 'svg' | 'png', width, height }. Nothing here reads a file.
 */
function planIcons(logo, preset, opts = {}) {
  const only = opts.only && opts.only.length ? opts.only.map((s) => String(s).trim().toLowerCase()).filter(Boolean) : null;
  const outputs = [];
  const skipped = [];
  const warnings = [];
  const site = preset.site;

  const known = new Set();
  for (const t of preset.targets) { known.add(t.id); known.add(t.group); }
  const unknownOnly = only ? only.filter((name) => !known.has(name)) : [];

  if (logo.kind === 'png' && Math.min(logo.width, logo.height) < 512) {
    warnings.push({ id: null, kind: 'small-source', detail: planWords.t('the logo is {width} by {height}, small for a PNG; bigger icons will be scaled up and soft. An SVG, or a PNG of 1024 or more, gives sharper icons.', { width: logo.width, height: logo.height }) });
  }
  if (!isSquareish(logo.width, logo.height)) {
    warnings.push({ id: null, kind: 'not-square', detail: planWords.t('the logo is {width} by {height}, not square, so it is centred inside each icon with its shape kept.', { width: logo.width, height: logo.height }) });
  }

  // opts.padding: null leaves each target's own; a number from 0 to MAX_ALL_PADDING is used by every target.
  const heavy = logo.kind === 'svg' && logo.bytes > HEAVY_SVG_BYTES;
  for (const t of preset.targets) {
    const named = only && (only.includes(t.id) || only.includes(t.group));
    if (only && !named) { skipped.push({ id: t.id, reason: 'not-asked', detail: planWords.t('not named in --only') }); continue; }
    if (!t.enabled && !named) { skipped.push({ id: t.id, reason: 'disabled', detail: planWords.t('switched off in the preset') }); continue; }
    if (t.format === 'svg' && logo.kind !== 'svg') {
      skipped.push({ id: t.id, reason: 'needs-svg', detail: planWords.t('an SVG icon needs an SVG logo, and this logo is a PNG') });
      continue;
    }

    // Padding asked for on every target beats the preset's own, and none at all means the logo is a
    // finished icon: no space round it, no shape cut out of it, and no background put behind it
    // (a target that has to be solid still gets one, since a solid icon cannot be clear).
    const { padding, finished, shape, radius } = looks(t, opts);
    let background = t.background;
    let fill = null;
    let fallback = null;
    if (background === 'auto') {
      // The colour the person named, else the logo's own edge colour, else (for a solid icon of a
      // logo that is a tile) the tile's own edge stretched outward, else the site's background.
      const named = normaliseHex(opts.background);
      const tile = !named && t.solid && t.format !== 'svg' ? opts.tile || null : null;
      background = named || normaliseHex(opts.edge) || (tile ? 'edge' : (t.solid ? site.backgroundColor : 'transparent'));
      if (t.solid && background === 'transparent') background = '#ffffff';
      if (background === 'edge') fallback = site.backgroundColor;
      // A square or rounded tile fills a square, solid icon edge to edge, so only its corners are
      // left to colour. Not the maskable one, whose logo has to stay inside the safe circle. Each
      // corner continues the tile beside it, even when the edge is near enough one colour to have
      // one: on a gentle gradient a flat colour would leave a seam.
      if (tile && tile.crop && padding === 0 && shape === 'square' && t.purpose !== 'maskable') {
        fill = tile.crop;
        background = 'edge';
        fallback = normaliseHex(opts.edge) || site.backgroundColor;
      }
    }
    // A finished icon gets no background, whatever the target asked for, unless it has to be solid.
    if (finished && !t.solid) background = 'transparent';
    const entries = entriesFor(t, opts);
    const biggest = Math.max(...entries.map((e) => e.size));
    const out = {
      id: t.id, file: t.file, kind: 'image', format: t.format, group: t.group,
      width: biggest, height: biggest, sizes: entries.map((e) => e.size), entries,
      shape, radius, padding, background, fill, fallback, solid: t.solid,
      auto: t.background === 'auto',
      hint: t.hint, purpose: t.purpose, manifest: t.manifest, head: t.head,
    };
    if (logo.kind === 'png') {
      const inner = Math.max(...entries.map((e) => layout(e.size, padding, logo.width, logo.height).inner));
      if (Math.min(logo.width, logo.height) < inner * 0.9 && t.format !== 'svg' && logo.width >= 512) {
        warnings.push({ id: t.id, kind: 'small-source', detail: planWords.t('{file} is drawn bigger than the logo ({width} by {height}) and will be soft.', { file: t.file, width: logo.width, height: logo.height }) });
      }
    }
    if (heavy && t.format === 'svg') {
      warnings.push({ id: t.id, kind: 'heavy-svg', detail: planWords.t('{file} is a copy of the logo and the logo is {size}, which is slow for a tab icon. A simpler SVG, or switching {file} off, keeps pages quick.', { file: t.file, size: humanSize(logo.bytes) }) });
    }
    outputs.push(out);
  }

  const images = outputs.filter((o) => o.kind === 'image');
  if (site.manifestFile && images.some((o) => o.manifest)) {
    outputs.push({ id: 'manifest', file: site.manifestFile, kind: 'manifest', format: 'json', group: 'site' });
  }
  if (site.headFile && images.some((o) => o.head !== 'none')) {
    outputs.push({ id: 'head', file: site.headFile, kind: 'head', format: 'html', group: 'site' });
  }
  if (opts.sheet) outputs.push({ id: 'preview', file: SHEET_FILE, kind: 'sheet', format: 'html', group: 'site' });

  if (only && !images.length) warnings.push({ id: null, kind: 'nothing-asked', detail: planWords.t('nothing in the preset matched --only') });
  return { outputs, skipped, warnings, unknownOnly };
}

/** A logo too pale to be seen, said the same way by the window and the command line; each adds how to fix it. */
function paleSaid(files) {
  return planWords.t('The logo is very pale, so it can hardly be seen on a light background in {files}.', { files: files.join(', ') });
}

/* ------------------------------------------------------ manifest and head */

function mimeFor(format) {
  return { png: 'image/png', ico: 'image/x-icon', icns: 'image/icns', svg: 'image/svg+xml' }[format];
}

function toManifest(preset, outputs) {
  const site = preset.site;
  const icons = [];
  for (const o of outputs) {
    if (o.kind !== 'image' || !o.manifest) continue;
    const icon = {
      src: `${site.pathPrefix}${o.file}`,
      sizes: o.format === 'svg' ? 'any' : o.sizes.map((s) => `${s}x${s}`).join(' '),
      type: mimeFor(o.format),
    };
    if (o.purpose !== 'any') icon.purpose = o.purpose;
    icons.push(icon);
  }
  return `${JSON.stringify({
    name: site.name, short_name: site.shortName, start_url: site.startUrl, display: site.display,
    background_color: site.backgroundColor, theme_color: site.themeColor, icons,
  }, null, 2)}\n`;
}

/*
 * A manifest being replaced: every key this does not write stays, and a name, colour, start page or
 * display already there is not overwritten by a stand-in, or by a name filled in from the logo's file (`filled`), unless the run
 * gave that one (`given`, its keys). Null when the old one cannot be read as a manifest.
 */
function mergeManifest(old, fresh, given = [], filled = []) {
  let was;
  try { was = JSON.parse(old.replace(/^\uFEFF/, '')); } catch (e) { return null; }
  if (!was || typeof was !== 'object' || Array.isArray(was)) return null;
  const now = JSON.parse(fresh);
  const { site } = builtinPreset();
  const standIns = {
    name: site.name, short_name: site.shortName, start_url: site.startUrl, display: site.display,
    background_color: site.backgroundColor, theme_color: site.themeColor,
  };
  for (const [key, standIn] of Object.entries(standIns)) {
    if (!given.includes(key) && (now[key] === standIn || filled.includes(key)) && was[key]) now[key] = was[key];
  }
  return `${JSON.stringify({ ...was, ...now }, null, 2)}\n`;
}

function toHead(preset, outputs) {
  const site = preset.site;
  const href = (o) => escapeHtml(`${site.pathPrefix}${o.file}`);
  const lines = [];
  // The order browsers like: the ICO first as the fallback, then the specific
  // ones, then the Apple one, then the manifest and the colour.
  const order = { ico: 0, svg: 1, png: 2 };
  const icons = outputs.filter((o) => o.kind === 'image' && o.head === 'icon').sort((a, b) => order[a.format] - order[b.format]);
  for (const o of icons) {
    if (o.format === 'ico') lines.push(`<link rel="icon" href="${href(o)}" sizes="${o.sizes.map((s) => `${s}x${s}`).join(' ')}">`);
    else if (o.format === 'svg') lines.push(`<link rel="icon" href="${href(o)}" type="image/svg+xml" sizes="any">`);
    else lines.push(`<link rel="icon" href="${href(o)}" type="image/png" sizes="${o.sizes[0]}x${o.sizes[0]}">`);
  }
  for (const o of outputs.filter((x) => x.kind === 'image' && x.head === 'apple-touch-icon')) {
    lines.push(`<link rel="apple-touch-icon" href="${href(o)}">`);
  }
  const manifest = outputs.find((o) => o.kind === 'manifest');
  if (manifest) lines.push(`<link rel="manifest" href="${escapeHtml(`${site.pathPrefix}${manifest.file}`)}">`);
  lines.push(`<meta name="theme-color" content="${escapeHtml(site.themeColor)}">`);
  return `${lines.join('\n')}\n`;
}

/* ------------------------------------------------------------------ export */

const justiconsPlan = {
  MIN_SIZE, MAX_SIZE, MAX_ICO_SIZE, ICNS_SIZES, MAX_ALL_PADDING, MAX_LOGO_BYTES, MAX_TARGETS, SCHEMA, SHAPES, FORMATS, PURPOSES, HEADS, HINTS,
  DEFAULT_RADIUS, MANIFEST_FILE, HEAD_FILE, SHEET_FILE, SVG_NS,
  many, humanSize, escapeHtml, useWords, words,
  normaliseHex, hexToRgb, shortNameFor, filledSite,
  safeFileName, freeName, isDeviceName, outputFolderName, logoNames, HEAVY_SVG_BYTES,
  svgShape, rootTag, prepareSvg,
  builtinPreset, validatePreset,
  layout, looks, planIcons, paleSaid, toManifest, mergeManifest, toHead, mimeFor,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = justiconsPlan;
} else if (typeof window !== 'undefined') {
  window.justiconsPlan = justiconsPlan;
}
