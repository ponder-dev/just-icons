'use strict';

/*
 * The default way to draw an SVG: Chromium, through Electron. Why Electron and
 * not a library: it is already what every Just tool is built on, so there is
 * nothing new to ship or to licence; its renderer draws gradients, filters and
 * masks that small SVG libraries leave out; and drawing each size straight from
 * the vector is exact. The cost is that the command line needs the Electron
 * binary next to it (the app has it; an npm install carries it as a
 * dependency). A PNG logo needs none of this.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'render.cjs');

/** The Electron to start, or null. */
function findElectron() {
  if (process.env.JUSTICONS_ELECTRON && fs.existsSync(process.env.JUSTICONS_ELECTRON)) return process.env.JUSTICONS_ELECTRON;
  try {
    const found = require('electron');
    if (typeof found === 'string' && fs.existsSync(found)) return found;
  } catch (e) { /* not installed */ }
  return null;
}

/** True when this process is itself Electron's main process, with windows. */
function inElectron() {
  if (!process.versions.electron) return false;
  try {
    const e = require('electron');
    return Boolean(e && e.app && e.BrowserWindow);
  } catch (err) { return false; }
}

function available() {
  return inElectron() || Boolean(findElectron());
}

/*
 * Returns a rasteriser: async ({ svg, width, height }) for one picture, with
 * .batch(jobs, { ctl }) for many at once, which is how the engine uses it, so
 * Electron starts once per run.
 */
function defaultRasteriser() {
  const batch = async (jobs, { ctl } = {}) => {
    if (!jobs.length) return [];
    if (inElectron()) {
      return require('./render-electron.cjs').renderJobs(require('electron'), jobs, { isCancelled: () => Boolean(ctl && ctl.cancelled) });
    }
    const electron = findElectron();
    if (!electron) throw Object.assign(new Error('drawing an SVG needs Electron, and none was found'), { code: 'no-renderer' });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-render-'));
    try {
      const jobsFile = path.join(dir, 'jobs.json');
      fs.writeFileSync(jobsFile, JSON.stringify(jobs.map(({ id, svg, width, height }) => ({ id, svg, width, height }))));
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const args = [SCRIPT, jobsFile, dir];
      // A sandboxed Linux build (a container, CI) cannot start Chromium's own sandbox.
      if (process.platform === 'linux') args.push('--no-sandbox');
      await new Promise((resolve, reject) => {
        const child = spawn(electron, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d; });
        if (ctl) ctl.onCancel = () => child.kill('SIGTERM');
        child.on('error', (err) => reject(Object.assign(err, { code: 'no-renderer' })));
        child.on('exit', (code) => {
          if (ctl && ctl.cancelled) reject(Object.assign(new Error('cancelled'), { cancelled: true }));
          else if (code === 0) resolve();
          else reject(new Error(stderr.trim().split('\n').filter((l) => !/^\[\d+:/.test(l)).pop() || `the renderer stopped with code ${code}`));
        });
      });
      if (process.env.JI_DEBUG) process.stderr.write(`${fs.readdirSync(dir).join(',')}\n`);
      if (!fs.existsSync(path.join(dir, 'done'))) throw new Error('the renderer stopped before it finished');
      return jobs.map((job, i) => ({
        id: job.id, width: job.width, height: job.height, rgba: fs.readFileSync(path.join(dir, `${i}.rgba`)),
      }));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const one = async (job) => (await batch([{ id: 'one', ...job }]))[0];
  one.batch = batch;
  return one;
}

module.exports = { defaultRasteriser, findElectron, available, inElectron };
