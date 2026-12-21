'use strict';

/*
 * What the SVG drawer cannot draw the way a browser would. The drawer (resvg)
 * is small and exact about what it knows, and it leaves out, without a word,
 * what it does not: a font that is not installed, a style rule it has no
 * meaning for, a picture format it cannot read. A silent difference is the
 * one thing this tool must not have, so this reads the logo's own text before
 * it is drawn and says each difference in a plain sentence.
 *
 * It also knows which fonts the machine has (family names read from the font
 * files themselves), so the drawer can be given real fallbacks for serif,
 * sans-serif and monospace instead of whatever it finds first.
 *
 * Pure reading: no network, nothing written.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const plan = require('./plan.js');

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'inherit', 'initial', 'unset']);

/* ------------------------------------------------------------ installed fonts */

function fontDirs() {
  const home = os.homedir();
  if (process.platform === 'darwin') return ['/System/Library/Fonts', '/Library/Fonts', path.join(home, 'Library', 'Fonts')];
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || 'C:\\Windows';
    return [path.join(root, 'Fonts'), path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'Windows', 'Fonts')];
  }
  return ['/usr/share/fonts', '/usr/local/share/fonts', path.join(home, '.fonts'), path.join(home, '.local', 'share', 'fonts')];
}

function listFonts(dir, depth, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && depth < 5) listFonts(full, depth + 1, out);
    else if (/\.(ttf|otf|ttc|otc)$/i.test(e.name)) out.push(full);
  }
  return out;
}

/** The family names one sfnt font at `offset` in the open file carries (name ids 1 and 16). */
function familiesAt(fd, offset, into) {
  const head = Buffer.alloc(12);
  if (fs.readSync(fd, head, 0, 12, offset) < 12) return;
  const count = head.readUInt16BE(4);
  if (!count || count > 64) return;
  const dir = Buffer.alloc(count * 16);
  if (fs.readSync(fd, dir, 0, dir.length, offset + 12) < dir.length) return;
  for (let i = 0; i < count; i++) {
    if (dir.toString('latin1', i * 16, i * 16 + 4) !== 'name') continue;
    const at = dir.readUInt32BE(i * 16 + 8);
    const len = Math.min(dir.readUInt32BE(i * 16 + 12), 1 << 20);
    const t = Buffer.alloc(len);
    if (fs.readSync(fd, t, 0, len, at) < 6) return;
    const records = t.readUInt16BE(2);
    const strings = t.readUInt16BE(4);
    for (let r = 0; r < records; r++) {
      const o = 6 + r * 12;
      if (o + 12 > len) break;
      const platform = t.readUInt16BE(o);
      const id = t.readUInt16BE(o + 6);
      if (id !== 1 && id !== 16) continue;
      const n = t.readUInt16BE(o + 8);
      const s = strings + t.readUInt16BE(o + 10);
      if (s + n > len) continue;
      let name;
      if (platform === 3 || platform === 0) {
        const raw = Buffer.from(t.subarray(s, s + n));
        name = raw.swap16().toString('utf16le');
      } else if (platform === 1) name = t.toString('latin1', s, s + n);
      if (name) into.add(name.trim().toLowerCase());
    }
    return;
  }
}

let installed = null;
/** The lower case family names of the fonts this machine has. Read once. */
function installedFamilies() {
  if (installed) return installed;
  installed = new Set();
  for (const dir of fontDirs()) {
    for (const file of listFonts(dir, 0, [])) {
      let fd;
      try {
        fd = fs.openSync(file, 'r');
        const magic = Buffer.alloc(16);
        if (fs.readSync(fd, magic, 0, 16, 0) < 16) continue;
        if (magic.toString('latin1', 0, 4) === 'ttcf') {
          const n = Math.min(magic.readUInt32BE(8), 64);
          const offsets = Buffer.alloc(n * 4);
          fs.readSync(fd, offsets, 0, offsets.length, 12);
          for (let i = 0; i < n; i++) familiesAt(fd, offsets.readUInt32BE(i * 4), installed);
        } else familiesAt(fd, 0, installed);
      } catch (e) { /* a font that cannot be read is not counted */ } finally {
        if (fd !== undefined) try { fs.closeSync(fd); } catch (e) { /* closed */ }
      }
    }
  }
  return installed;
}

const has = (family) => installedFamilies().has(String(family).trim().toLowerCase());

const FALLBACKS = {
  serif: ['Times New Roman', 'Times', 'Liberation Serif', 'DejaVu Serif', 'Noto Serif', 'FreeSerif'],
  sans: ['Arial', 'Helvetica', 'Liberation Sans', 'DejaVu Sans', 'Noto Sans', 'FreeSans'],
  mono: ['Courier New', 'Menlo', 'Consolas', 'Liberation Mono', 'DejaVu Sans Mono', 'Noto Sans Mono', 'FreeMono'],
};

/**
 * What the drawer is told about fonts: the machine's own fonts, and for each
 * generic family the first installed font that fills it, so text that names
 * none (or one that is not there) falls to a font of the right kind rather
 * than to an arbitrary one.
 */
function fontOptions() {
  const pick = (list) => list.find(has);
  const serif = pick(FALLBACKS.serif);
  const sans = pick(FALLBACKS.sans);
  const mono = pick(FALLBACKS.mono);
  const options = { loadSystemFonts: true };
  if (serif) { options.defaultFontFamily = serif; options.serifFamily = serif; }
  if (sans) { options.sansSerifFamily = sans; options.cursiveFamily = sans; options.fantasyFamily = sans; }
  if (mono) options.monospaceFamily = mono;
  return options;
}

/* -------------------------------------------------------------------- notes */

function unquote(name) {
  return name.replace(/!important/i, '').trim().replace(/^["'\s]+|["'\s]+$/g, '').trim();
}

/** XML character and entity references, decoded, so a quoted name arrives as it reads. */
function decodeEntities(text) {
  const named = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>' };
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, dec, name) => {
    if (name) return Object.prototype.hasOwnProperty.call(named, name.toLowerCase()) ? named[name.toLowerCase()] : all;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    try { return String.fromCodePoint(code); } catch (e) { return all; }
  });
}

/** Every font-family list the SVG names, as arrays of names. */
function familyLists(text) {
  const lists = [];
  for (const m of text.matchAll(/font-family\s*=\s*"([^"]*)"/gi)) lists.push(m[1]);
  for (const m of text.matchAll(/font-family\s*=\s*'([^']*)'/gi)) lists.push(m[1]);
  const css = [
    ...[...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]),
    ...[...text.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => (m[1] !== undefined ? m[1] : m[2])),
  ];
  const SIZE = /(?:^|\s)(?:\d*\.?\d+(?:px|pt|pc|em|rem|ex|ch|cm|mm|in|vw|vh|%)|xx-small|x-small|small|medium|large|x-large|xx-large|larger|smaller)(?:\/\S+)?\s+([^;}]*)/i;
  for (const block of css) {
    // The `font:` shorthand holds the families after the size; the longhand holds them alone.
    for (const m of block.matchAll(/(?<![\w-])font\s*:\s*([^;}]*)/gi)) {
      const family = SIZE.exec(` ${m[1]}`);
      if (family) lists.push(family[1]);
    }
    for (const m of block.matchAll(/font-family\s*:\s*([^;}]*)/gi)) lists.push(m[1]);
  }
  return lists.map(decodeEntities).map((l) => l.split(',').map(unquote).filter(Boolean)).filter((l) => l.length);
}

/*
 * What resvg 2.6.2 was seen to do with transforms (drawn with and without each
 * and compared with the same shape moved by hand): it reads only the SVG 1
 * functions (matrix, translate, scale, rotate, skewX, skewY) with plain
 * numbers, in a transform attribute or in CSS. A unit (45deg, 10px, 0.1turn), any
 * other function (translateX, rotateZ, translate3d, perspective) or a
 * transform-origin or transform-box leaves the whole transform undone, where a
 * browser applies it. Unit-less numbers, space separated colours (rgb(0 0 0)),
 * mix-blend-mode and the CSS filter functions it draws as a browser does.
 */
function transformDiffers(text, css) {
  const values = [];
  for (const m of css.matchAll(/(?<![\w-])transform\s*:\s*([^;}]*)/gi)) values.push(m[1]);
  if (/(?<![\w-])transform-(origin|box)\s*:/i.test(css)) return true;
  const scan = plan.svgAttributes(text);
  for (const a of scan.attributes || []) {
    if (/^transform-(origin|box)$/i.test(a.name)) return true;
    if (/^transform$/i.test(a.name)) values.push(a.value);
  }
  return values.some((v) => {
    if (/[\d.]\s*(?:deg|rad|grad|turn|px|em|rem|%|pt|pc|cm|mm|in|vw|vh)\b|[\d.]%/i.test(v)) return true;
    return [...v.matchAll(/([a-z][a-z0-9]*)\s*\(/gi)].some((f) => !/^(matrix|translate|scale|rotate|skewx|skewy)$/i.test(f[1]) && !/^(none|inherit|initial|unset)$/i.test(f[1]));
  });
}

/** The things in the logo's CSS and colours the drawer does not do the way a browser does. */
function cssThings(text, words) {
  const found = [];
  const add = (label) => { if (!found.includes(label)) found.push(label); };
  const styles = [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  const attrs = [...text.matchAll(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi)].map((m) => m[1]).join('\n');
  const css = `${styles}\n${attrs}`;
  if (/var\(/i.test(text)) add(words.t('CSS variables'));
  if (/@(media|supports|container|layer)\b/i.test(styles)) add(words.t('conditional style rules (@media and the like)'));
  if (/@keyframes/i.test(styles) || /\banimation(-name)?\s*:/i.test(css)) add(words.t('CSS animation'));
  if (/@font-face/i.test(styles)) add(words.t('a font carried inside the logo'));
  if (/:(not|is|where|has|root|nth-[a-z-]+|last-child|only-child|first-of-type|last-of-type|only-of-type|empty|target|checked|disabled|enabled)\b/i.test(styles.replace(/\{[^}]*\}/g, '{}'))) add(words.t('style selectors this tool does not know'));
  if (/\b(calc|clamp|env)\(/i.test(text)) add(words.t('calculated lengths (calc())'));
  if (/\b(oklch|oklab|lab|lch|hwb|color-mix|light-dark|color)\(/i.test(text.replace(/<!--[\s\S]*?-->/g, '')) || /\b(rgb|rgba|hsl|hsla)\([^)]*\//i.test(text) || /\bhsla?\(\s*[-+]?[\d.]+(deg|rad|grad|turn)/i.test(text)) add(words.t('modern colour notation'));
  if (transformDiffers(text, css)) add(words.t('CSS transforms with units, transform-origin or transform-box'));
  if (/context-(fill|stroke)/i.test(text)) add(words.t('context-fill or context-stroke'));
  return found;
}

const SNIFF = { png: (h) => h.length >= 4 && h[0] === 0x89 && h.toString('latin1', 1, 4) === 'PNG', jpeg: (h) => h.length >= 3 && h[0] === 0xff && h[1] === 0xd8, gif: (h) => h.length >= 3 && h.toString('latin1', 0, 3) === 'GIF' };

/** Whether resvg draws anything from this picture, by drawing it on a small canvas. */
function resvgReads(href) {
  try {
    const { Resvg } = require('@resvg/resvg-js');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><image width="16" height="16" href="${href}"/></svg>`;
    const px = new Resvg(svg, {}).render().pixels;
    for (let i = 3; i < px.length; i += 4) if (px[i]) return true;
    return false;
  } catch (e) { return false; }
}

/** Data pictures inside the logo that the drawer cannot read: a format it lacks, bytes that are not what they say, or a plain (not base64) one it cannot draw. */
function unreadablePictures(text) {
  let n = 0;
  for (const m of text.matchAll(/data:image\/([a-z0-9.+-]+)((?:\s*;\s*[^;,"'\s)]*)*)\s*,([^"')<]*)/gi)) {
    const type = m[1].toLowerCase().replace(/^jpg$/, 'jpeg');
    const base64 = /;\s*base64\s*$/i.test(m[2]) || /;\s*base64\s*;/i.test(m[2]);
    const data = m[3].replace(/\s+/g, '');
    let head;
    try {
      head = base64
        ? Buffer.from(data.slice(0, 24), 'base64')
        : Buffer.from(data.slice(0, 120).replace(/%([0-9a-f]{2})/gi, (all, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    } catch (e) { head = Buffer.alloc(0); }
    if (!SNIFF[type] || !SNIFF[type](head)) { n++; continue; }
    // Not base64: resvg must really draw it, since its reading of the plain form is its own.
    if (!base64 && !resvgReads(`data:image/${type},${data}`)) n++;
  }
  return n;
}

/**
 * The warnings for one SVG's text, as the planner's kind of warning
 * ({ id: null, kind, detail }). `words` is the sentence maker (the engine's `say()`).
 */
function notes(text, words) {
  const out = [];
  const clean = String(text).replace(/<!--[\s\S]*?-->/g, '');
  if (/<(?:[^\s<>/:]+:)?text[\s>]/i.test(clean)) {
    const said = new Set();
    for (const list of familyLists(clean)) {
      const named = list.filter((f) => !GENERIC.has(f.toLowerCase()));
      if (!named.length || named.some(has)) continue;
      const font = named[0];
      if (said.has(font.toLowerCase())) continue;
      said.add(font.toLowerCase());
      out.push({ id: null, kind: 'font-missing', detail: words.t('The logo uses the font "{font}", which isn\'t installed, so its text is drawn in another font.', { font }) });
    }
  }
  const things = cssThings(clean, words);
  if (things.length) out.push({ id: null, kind: 'css-differs', detail: words.t('The logo uses {things}, which this tool does not draw the way a browser does, so the icons may look different from the logo.', { things: things.join(', ') }) });
  const pictures = unreadablePictures(clean);
  if (pictures) out.push({ id: null, kind: 'image-left-out', detail: words.t('The logo has a picture inside it that is not a PNG, JPEG or GIF, or cannot be read, so it is left out of the icons.') });
  return out;
}

module.exports = { notes, fontOptions, installedFamilies, familyLists, cssThings };
