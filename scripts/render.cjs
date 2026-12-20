'use strict';

/*
 * Started by the command line as `electron scripts/render.cjs jobs.json out/`
 * to draw SVGs. Reads the jobs, writes one raw file per job (out/<n>.rgba,
 * straight RGBA, width and height in the jobs file), then exits. Writes a
 * file `done` last, so a reader can tell a finished run from a stopped one.
 */

const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-gpu');
// Without this the display's colour profile is applied and #ee5533 comes out as something near it.
app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.disableHardwareAcceleration();
if (app.dock) app.dock.hide();
// Closing each window must not quit the app before the next job.
app.on('window-all-closed', () => {});

const { renderJobs } = require('../src/render-electron.cjs');

const [jobsFile, outDir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));

(async () => {
  const jobs = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
  const results = await renderJobs({ app, BrowserWindow, session }, jobs);
  results.forEach((r, i) => fs.writeFileSync(path.join(outDir, `${i}.rgba`), r.rgba));
  fs.writeFileSync(path.join(outDir, 'done'), 'ok');
  app.exit(0);
})().catch((err) => {
  process.stderr.write(`${err && err.message ? err.message : err}\n`);
  app.exit(1);
});
