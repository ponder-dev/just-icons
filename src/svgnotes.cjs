'use strict';

/*
 * What the SVG drawer cannot draw the way a browser would. The drawer (resvg)
 * is small and exact about what it knows, and it leaves out, without a word,
 * what it does not: a font that is not installed, a style rule it has no
 * meaning for, a picture format it cannot read. A silent difference is the
 * one thing this tool must not have, so this reads the logo's own text before
 * it is drawn and says each difference in a plain sentence.
 *
 * What is refused outright, and why, is said here too (the kit's svg.cjs finds it).
 *
 * Pure reading: no network, nothing written.
 */

const plan = require('./plan.js');
const svg = require('./kit/svg.cjs');

const installed = (family) => svg.installedFamilies().has(String(family).trim().toLowerCase());

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'inherit', 'initial', 'unset']);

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
  const scan = svg.svgAttributes(text);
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
    // An SVG inside the SVG has passed the safety check, and counts when resvg draws it.
    if (type === 'svg+xml' && base64 && resvgReads(`data:image/svg+xml;base64,${data}`)) continue;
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
      if (!named.length || named.some(installed)) continue;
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

/** Whether an SVG is plain shapes, paint and embedded pictures, and when it is not, why, in words. */
function checkSvg(text, words = plan.words()) {
  const problem = svg.problem(text);
  if (!problem) return { ok: true };
  const reasons = {
    'not-svg': words.t('it is not an SVG'),
    script: words.t('it contains a script'),
    embeds: words.t('it embeds something other than shapes'),
    handler: words.t('it has an event handler'),
    entity: words.t('it defines an entity'),
    stylesheet: words.t('it loads a style sheet'),
    malformed: words.t('it is not a well-formed SVG'),
    javascript: words.t('it has a javascript: address'),
    outside: words.t('it points at something outside the file'),
  };
  return { ok: false, reason: reasons[problem] };
}

module.exports = { notes, checkSvg, familyLists, cssThings };
