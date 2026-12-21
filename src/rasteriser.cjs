'use strict';

/*
 * The way an SVG is drawn: resvg, a small SVG drawing library (the
 * @resvg/resvg-js package, used unmodified), in the same process, in the
 * window and on the command line alike. Each size is drawn straight from the
 * vector, so a 16 pixel icon is drawn at 16 pixels rather than shrunk from a
 * bigger picture. A PNG logo needs none of this.
 *
 * resvg reads nothing outside the SVG it is given: it is not told a folder
 * to find pictures in, so an <image> that points at a file or an address draws
 * nothing, and nothing is fetched. System fonts are loaded so text in a
 * system font draws. What it cannot draw the way a browser does is said in a
 * plain warning beforehand (src/svgnotes.cjs).
 */

const png = require('./png.cjs');
const svgnotes = require('./svgnotes.cjs');

let resvgModule = null;
function resvg() {
  if (!resvgModule) resvgModule = require('@resvg/resvg-js');
  return resvgModule;
}

let fonts = null;

/*
 * resvg reads a picture's file when its address is an absolute path or a
 * file address, which a logo must never make it do. The safety check refuses
 * such a logo long before this; this is the second wall, for any text that
 * reaches the drawer another way: every address that is not inside the file
 * (#id) or an embedded picture is blanked.
 */
function sealed(svg) {
  return svg.replace(/((?:xlink:)?href\s*=\s*)("([^"]*)"|'([^']*)')/gi, (all, head, quoted, a, b) => {
    const value = (a !== undefined ? a : b || '').trim();
    return value.startsWith('#') || /^data:image\/(png|jpe?g|gif)[;,]/i.test(value) ? all : `${head}"#"`;
  });
}

/** One picture: { id, svg, width, height } to { id, width, height, rgba }, straight alpha. */
function drawOne(job) {
  const { Resvg } = resvg();
  // Fonts are only read from the system for a logo that has text: it is the slow part of drawing.
  let font = { loadSystemFonts: false };
  if (/<(?:[^\s<>/:]+:)?text[\s>]/i.test(job.svg)) {
    if (!fonts) fonts = svgnotes.fontOptions();
    font = fonts;
  }
  const picture = new Resvg(sealed(job.svg), { fitTo: { mode: 'width', value: job.width }, font }).render();
  // The library's own PNG, read back: its raw pixels are premultiplied, its PNG is not.
  const decoded = png.decode(picture.asPng());
  if (decoded.width !== job.width || decoded.height !== job.height) throw new Error('the SVG drew at the wrong size');
  return { id: job.id, width: job.width, height: job.height, rgba: decoded.rgba };
}

/*
 * Returns a rasteriser: async ({ svg, width, height }) for one picture, with
 * .batch(jobs, { ctl }) for many at once, which is how the engine uses it.
 */
function defaultRasteriser() {
  const batch = async (jobs, { ctl } = {}) => {
    const results = [];
    for (const job of jobs) {
      if (ctl && ctl.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
      results.push(drawOne(job));
      // Let the window breathe between pictures.
      await new Promise((resolve) => setImmediate(resolve));
    }
    return results;
  };
  const one = async (job) => drawOne({ id: 'one', ...job });
  one.batch = batch;
  return one;
}

module.exports = { defaultRasteriser };
