'use strict';

/*
 * Draws SVGs with Chromium. Run inside Electron, either as the main process of
 * the window (called directly) or as a short lived Electron started by the
 * command line (scripts/render.cjs). Each job is one SVG at one exact size, so
 * a 16 pixel icon is drawn at 16 pixels from the vector rather than shrunk
 * from a bigger picture.
 *
 * The page is a locked box: no network, no script of its own, the logo is an
 * <img> (where an SVG can neither run script nor fetch anything), and the only
 * thing in the page is that one picture.
 */

const png = require('./png.cjs');

function page(svg, width, height) {
  const data = Buffer.from(svg, 'utf8').toString('base64');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}
img{display:block;position:absolute;left:0;top:0;width:${width}px;height:${height}px}</style></head>
<body><img id="logo" width="${width}" height="${height}" src="data:image/svg+xml;base64,${data}"></body></html>`;
}

/**
 * jobs: [{ id, svg, width, height }] with the SVG already prepared to
 * width by height. Returns [{ id, width, height, rgba }] in the same order.
 */
async function renderJobs(electron, jobs, { isCancelled = () => false } = {}) {
  const { app, BrowserWindow } = electron;
  await app.whenReady();
  const results = [];
  for (const job of jobs) {
    if (isCancelled()) throw Object.assign(new Error('cancelled'), { cancelled: true });
    const win = new BrowserWindow({
      width: 256, height: 256, show: false, frame: false, focusable: false, skipTaskbar: true,
      webPreferences: { partition: 'justicons-render', sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, webSecurity: true, offscreen: false },
    });
    try {
      // A private, in-memory session, so the rule below can never touch the
      // window's own requests. Nothing but the data: page itself may be requested.
      win.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^data:/i.test(details.url) }));
      win.webContents.on('will-navigate', (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(job.svg, job.width, job.height))}`);
      // Drawn onto a canvas and read back, not screenshotted: a canvas is plain
      // sRGB at one pixel per pixel, whatever the screen's colour profile or
      // scale factor, so the colours and the size come out exactly.
      const dataUrl = await win.webContents.executeJavaScript(`(async () => {
        try {
        const img = document.getElementById('logo');
        await img.decode();
        const c = document.createElement('canvas');
        c.width = ${job.width}; c.height = ${job.height};
        c.getContext('2d').drawImage(img, 0, 0, ${job.width}, ${job.height});
        return c.toDataURL('image/png');
        } catch (e) { return 'failed'; }
      })()`);
      if (dataUrl === 'failed') throw new Error('the SVG would not draw');
      const decoded = png.decode(Buffer.from(String(dataUrl).split(',')[1], 'base64'));
      if (decoded.width !== job.width || decoded.height !== job.height) throw new Error('the SVG drew at the wrong size');
      const exact = decoded;
      results.push({ id: job.id, width: job.width, height: job.height, rgba: exact.rgba });
    } finally {
      win.destroy();
    }
  }
  return results;
}

module.exports = { renderJobs, page };
