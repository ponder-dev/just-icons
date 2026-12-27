'use strict';

/*
 * The way an SVG is drawn: resvg, a small SVG drawing library (the
 * @resvg/resvg-js package, used unmodified), in the same process, in the
 * window and on the command line alike. Each size is drawn straight from the
 * vector, so a 16 pixel icon is drawn at 16 pixels rather than shrunk from a
 * bigger picture. A PNG logo needs none of this.
 *
 * resvg has no switch to stop it reading a picture from a file path, so what
 * it is given is sealed first (kit/svg.cjs): every address that is not inside
 * the SVG is blanked, so an <image> that points at a file or an address draws
 * nothing, and nothing is fetched. System fonts are loaded so text in a
 * system font draws. What it cannot draw the way a browser does is said in a
 * plain warning beforehand (src/svgnotes.cjs).
 */

const png = require('./png.cjs');
const svg = require('./kit/svg.cjs');

// resvg takes no notice of an embedded PNG's colour profile, so one that has one is converted first.
function converted(text) {
  return text.replace(/data:image\/png;base64,([A-Za-z0-9+/\s]+={0,2})/gi, (all, data) => {
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.includes('iCCP')) return all;
    try {
      const picture = png.decode(bytes);
      return `data:image/png;base64,${png.encode(picture.width, picture.height, picture.rgba).toString('base64')}`;
    } catch (e) { return all; }
  });
}

/** One picture: { id, svg, width, height } to { id, width, height, rgba }, straight alpha. */
function drawOne(job) {
  // The library's own PNG, read back: its raw pixels are premultiplied, its PNG is not.
  const decoded = png.decode(svg.draw(converted(job.svg), job.width));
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
