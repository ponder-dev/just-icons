'use strict';

/*
 * The wiring, and nothing else.
 *
 * Lifecycle, window options, reveal, open-site, and then Just Icons's own
 * handlers at the bottom. Everything this app
 * decides is in src/plan.js and everything it does is in src/engine.cjs,
 * neither of which knows Electron exists, so src/cli.cjs is a wrapper rather
 * than a second implementation and the two cannot drift apart.
 *
 * Just Icons: turn one logo into every icon a site or app needs. It all
 * happens on your own machine.
 *
 * Two rules hold throughout. The files you pick are only ever read, and the
 * app never touches the network: no updater, no telemetry, no version check.
 * The single thing that can leave this machine is a browser being told to open
 * ponderdev.com, from one hardcoded handler that takes no arguments.
 */

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
// The frame: a dark title bar of the app's own on Windows and Linux, the traffic lights on a Mac.
const { frame, dress, fitToScreen, openLicences } = require('./kit/window.cjs');
// The one scheme the page may read chosen files through, and the wall around it.
const { chosenFiles } = require('./kit/chosen.cjs');
// The window's language on the main side too (kit/lang.cjs): the window tells
// it as it starts, and it reloads the window when a language is picked, since
// a page cannot reload itself where every navigation is refused.
const { language } = require('./kit/lang.cjs');
const { offerMenuEntry } = require('./kit/desktop.cjs');
const words = language({
  ipcMain, shell,
  strings: require('./renderer/strings.js'),
  issues: 'https://github.com/ponder-dev/just-icons/issues',
  tool: 'Just Icons',
});
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const icns = require('./icns.cjs');
const os = require('node:os');

const { plan, engine } = require('./core.cjs');
const switches = require('./switches.js');
const { family } = require('./kit/family.cjs');
// Your turn in a flow (CONTRACT.md section 13): the belt opens this window with a logo handed in.
const { create: createTurn } = require('./kit/turn.cjs');

// plan and the engine say things through the same words, so the problems,
// refusals and errors that reach the window arrive in its language (the
// command line never hands words over, and stays English).
plan.useWords(words);

let win = null;
// The flow the window was opened for, if any (set in registerHandlers, before the first window).
let beltTurn = null;

// The tool's own version, from its package.json, for the start screen. Not
// app.getVersion(): run by a test or a harness, Electron reports its own.
const APP_VERSION = (() => {
  try { return require(path.join(__dirname, '..', 'package.json')).version; } catch (e) { return app.getVersion(); }
})();

// Windows starts an Open window in Downloads, which is usually empty and
// filtered to nothing, so every Open window here starts in the folder of the
// last file chosen (from a dialog or a drop), else Documents.
let lastOpenDir = null;

/*
 * The one long job that can be running, so that cancelling it needs no handle
 * passed back and forth through the bridge. This app does one thing at a time
 * on purpose: two icon sets being drawn at once is not a feature anybody
 * asked for and is four more states to get wrong.
 */
let running = null;

/** Send to the page, if there is still a page. */
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* --- serving the files to the page ------------------------------------- */

/*
 * The page shows the logo, and the icons once they are made, through this
 * scheme. Only files that were picked, dropped or just written by this app are
 * served; the window test watches it refuse everything else.
 */
const MEDIA_SCHEME = 'justicons-media';

/** Chromium cannot draw an .icns, so the page is given its largest picture instead. */
async function largestInIcns(file) {
  if (path.extname(file).toLowerCase() !== '.icns') return null;
  try {
    const pieces = icns.read(await fsp.readFile(file)).filter((p) => p.png);
    const big = pieces.reduce((a, b) => (!a || b.png.length > a.png.length ? b : a), null);
    if (!big) return new Response('No picture inside', { status: 404 });
    return new Response(big.png, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(big.png.length), 'Cache-Control': 'no-store' } });
  } catch (err) {
    return new Response('Not an icns file', { status: 415 });
  }
}

// Made here, as main loads: a scheme can only be registered before the app is ready.
const { allowMedia, admit, requireAllowed, mediaUrl, serveMedia } = chosenFiles({
  scheme: MEDIA_SCHEME,
  types: {
    '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  },
  words,
  answer: largestInIcns,
});

/* --- wiring ------------------------------------------------------------ */

// The window options live out here so the window test can build its window
// from the same object the app does. A test that writes its own options is
// testing its own options.
const WINDOW_OPTIONS = {
  width: 1280,
  height: 800,
  minWidth: 860,
  minHeight: 600,
  // The kit's frame: the title bar, and backgroundColor (the kit's --bg, so
  // nothing flashes while the page loads). The window test compares them.
  ...frame(),
  webPreferences: {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    // The version, for the start screen. A sandboxed preload cannot read
    // package.json, so it arrives on the window's argv and the preload hands
    // it over as bridge.version.
    additionalArguments: ['--app-version=' + APP_VERSION],
  },
};

let lastSheets = [];   // the preview sheet each logo of the last run wrote, or null, in the order the logos were given

/**
 * The folder the icons go into: beside the logo, named for it, and free.
 * `logo (icons)`, then `logo (icons) 2`, and so on, the way the command line does.
 */
function freeFolderFor(logoFile) {
  const dir = path.dirname(logoFile);
  const base = path.basename(logoFile, path.extname(logoFile));
  return plan.freeName(path.join(dir, plan.outputFolderName(base)), (p) => engine.existsAnyCase(p));
}

/**
 * The name the icon folder will have: beside the logo, free there; in a flow, free inside the
 * flow's folder (the name the flow's own door would give), which can differ from the first.
 */
function folderNameFor(logoFile) {
  const inFlow = beltTurn && beltTurn.outputFor(plan.outputFolderName(path.basename(logoFile, path.extname(logoFile))));
  return path.basename(inFlow || freeFolderFor(logoFile));
}

/*
 * Pictures drawn for the window and not kept: the exact preview and the one
 * icon a person saves on its own. They go in a folder of their own in the
 * system's temporary place, cleared before the next one and when the app quits.
 */
let scratch = null;
function clearScratch() {
  if (scratch) { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (err) { /* left for the system's own clean-up */ } }
  scratch = null;
}
function newScratch() {
  clearScratch();
  try {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-'));
  } catch (err) {
    throw engine.writeFailure(err, path.basename(os.tmpdir()), { folder: true });
  }
  return path.join(scratch, 'out');
}
process.on('exit', clearScratch);

/** What the window sends to draw: the logo, the targets, the simpler mark. Checked the same way every time. */
function readRequest(request) {
  const file = String((request && request.logo) || '');
  requireAllowed([file]);
  // Several logos in one run: each one went through the same door as the first.
  const files = Array.isArray(request.logos) && request.logos.length ? [...new Set(request.logos.map(String))] : [file];
  requireAllowed(files);
  const small = request.smallLogo ? String(request.smallLogo) : null;
  if (small) requireAllowed([small]);
  const checked = plan.validatePreset(request.preset);
  if (!checked.ok) throw new Error(words.t('The targets are not right: {reasons}', { reasons: checked.problems.map(engine.problemLine).join('; ') }));
  // Padding for every target (0 is a finished icon) and a colour to put behind the solid ones: both optional, both checked.
  const padding = typeof request.padding === 'number' && request.padding >= 0 && request.padding <= plan.MAX_ALL_PADDING ? request.padding : null;
  const background = plan.normaliseHex(request.background) || null;
  return { file: request.logo ? file : files[0], files, small, preset: checked.preset, padding, background };
}

/*
 * Exported so test/window.test.cjs can register the same handlers against its
 * own window. Without that the test would be checking a renderer that has
 * nothing to talk to, and would miss a handler going missing here.
 */
function registerHandlers({ argv = process.argv } = {}) {
  // Read before the first window is made. The logo handed in goes through the door a dropped
  // file takes, and once the person says Done or Skip the window closes itself (a test keeps it open).
  beltTurn = createTurn({
    app, ipcMain, tool: 'justicons', argv,
    admit,
    getWindow: () => win,
    afterAnswer: () => { if (process.env.JUST_TEST_NO_WINDOW !== '1') setTimeout(() => app.quit(), 1500); },
  });
  // The family hint ("Check a page with Just Peek") asks for a sibling by id; this opens that tool's page and nothing else.
  family({ ipcMain, shell });
  // Nothing in this app navigates and nothing opens a second window of its
  // own, so both are refused rather than filtered. There is no allowlist to
  // get wrong if there is no allowlist.
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (e) => e.preventDefault());
  });

  // Dropping a file is the same act of choosing as picking one, so it grants
  // the same permission. The paths can only have come from webUtils in the
  // preload, and admit drops anything that does not resolve on disk.
  ipcMain.handle('admit-dropped', async (_e, paths) => {
    const admitted = admit(paths);
    if (admitted.length) lastOpenDir = path.dirname(admitted[0]);
    return admitted;
  });

  ipcMain.handle('reveal', (_e, file) => shell.showItemInFolder(path.resolve(String(file))));

  // Takes no argument on purpose. A handler that accepts a URL and passes it
  // to the operating system hands the page whatever the OS will open, which
  // is a great deal more than a web address. There is one destination and it
  // is written here.
  ipcMain.handle('open-site', () => shell.openExternal('https://ponderdev.com'));

  ipcMain.handle('open-licences', () => openLicences(path.join(__dirname, 'renderer', 'licenses.html'), words.t('Licences and credits')));

  /* --- Just Icons's own handlers ---------------------------------------- */

  /*
   * Every channel here takes a path that came from the file dialog or from a
   * drop and nothing else. requireAllowed() is the check. The icons are always
   * written into a new folder that main names, never one the page names, so
   * there is no path coming from the page that could be written to.
   */

  ipcMain.handle('pick-logo', async () => {
    const chosen = await dialog.showOpenDialog(win, {
      title: words.t('Which logo (an SVG, or a big PNG)'),
      buttonLabel: words.t('Use this logo'),
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: ['openFile'],
      filters: [{ name: words.t('Logos'), extensions: ['svg', 'png'] }],
    });
    if (chosen.canceled || !chosen.filePaths.length) return [];
    lastOpenDir = path.dirname(chosen.filePaths[0]);
    return allowMedia(chosen.filePaths);
  });

  // The simpler mark for the smallest sizes. Kept apart from the logo so the
  // two can never be mixed up: it is only ever handed to the engine.
  ipcMain.handle('pick-small-logo', async () => {
    const chosen = await dialog.showOpenDialog(win, {
      title: words.t('A simpler version of the logo, for the smallest icons (an SVG or a PNG)'),
      buttonLabel: words.t('Use this mark'),
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: ['openFile'],
      filters: [{ name: words.t('Logos'), extensions: ['svg', 'png'] }],
    });
    if (chosen.canceled || !chosen.filePaths.length) return null;
    allowMedia(chosen.filePaths);
    return { path: chosen.filePaths[0], name: path.basename(chosen.filePaths[0]) };
  });

  /*
   * What a logo looks like to the window: its facts, the warnings said before saving, the colour it
   * has at its own edge, the targets, and the name of the folder its icons will go into. Throws
   * the engine's own sentence when it cannot be used.
   */
  async function seeLogo(file, folder = null) {
    const logo = await engine.inspectLogo(file);
    // The colour the logo has at its own edge (null when it has none), so the quick drawing can show it.
    const look = await engine.logoLook(file).catch(() => ({ edge: null, blank: false }));
    // Said before saving: a small PNG, and a logo with nothing in it that can be seen.
    const warnings = [...(logo.warnings || [])];
    const built = plan.validatePreset(plan.builtinPreset()).preset;
    for (const w of plan.planIcons(logo, built, {}).warnings) if (!w.id && w.kind === 'small-source') warnings.push(w);
    if (look.blank) warnings.push({ id: null, kind: 'blank', detail: words.t('Nothing in this logo can be seen: every pixel is clear, so the icons would be empty.') });
    return {
      path: file,
      name: path.basename(file),
      kind: logo.kind,
      width: logo.width,
      height: logo.height,
      bytes: logo.bytes,
      hasAlpha: logo.hasAlpha,
      warnings,
      folder: folder || folderNameFor(file),
      edge: look.edge,
      tile: look.tile || null,
    };
  }

  /** What a folder holds, for the picker: every SVG and PNG at its top level, and why one cannot be used. */
  function folderListing(inside) {
    const found = engine.listLogos(inside);
    allowMedia(found.logos.map((l) => l.path));
    return {
      folder: inside,
      name: path.basename(inside),
      more: found.more,
      logos: found.logos.map((l) => ({ name: l.name, path: l.path, ok: l.ok, kind: l.kind || null, width: l.width || 0, height: l.height || 0, reason: l.ok ? '' : l.reason })),
    };
  }

  /*
   * What was chosen. One logo: the first thing that is a file, and a word about the rest. A folder
   * (switch 2): the picker's list, unless exactly one logo in it can be used, which is taken as it
   * is. The reply carries the built-in preset so the window has something to show and edit, and the
   * name of the folder the icons will go into, said before anything is written.
   */
  ipcMain.handle('look-at', async (_e, paths) => {
    const list = (Array.isArray(paths) ? paths : []).map(String);
    requireAllowed(list);
    if (!list.length) return { mode: 'nothing' };

    let files = list.filter((p) => { try { return fs.statSync(p).isFile(); } catch (err) { return false; } });
    if (!files.length && switches.START_TAKES_FOLDER) {
      // Switch 2: a folder may be dropped, and the logos in it are offered.
      const inside = list.find((p) => { try { return fs.statSync(p).isDirectory(); } catch (err) { return false; } });
      if (inside) {
        let listing;
        try { listing = folderListing(inside); } catch (err) { return { mode: 'broken', message: words.t('{name} cannot be used: {reason}', { name: path.basename(inside), reason: err.message }) }; }
        if (!listing.logos.length) return { mode: 'broken', message: words.t('There is no logo in that folder. Drop a folder with SVGs or PNGs in it, or one logo.') };
        const usable = listing.logos.filter((l) => l.ok);
        if (usable.length === 1) {
          const left = listing.logos.filter((l) => !l.ok).map((l) => ({ name: l.name, message: l.reason }));
          try { return { mode: 'logos', source: listing.folder, sourceName: listing.name, logos: [await seeLogo(usable[0].path)], left, preset: plan.builtinPreset() }; } catch (err) { /* shown below as a picker */ }
        }
        return { mode: 'folder', ...listing };
      }
    }
    if (!files.length) {
      return { mode: 'broken', message: words.t('That is a folder. Drop one logo, an SVG or a PNG.') };
    }
    const file = files[0];
    try {
      return { mode: 'logo', ...(await seeLogo(file)), extra: list.length - 1, preset: plan.builtinPreset() };
    } catch (err) {
      return { mode: 'broken', message: words.t('{name} cannot be used: {reason}', { name: path.basename(file), reason: err.message }) };
    }
  });

  // The picker again for a folder already taken (the "choose others" link): always the list, never skipped past.
  ipcMain.handle('list-folder', async (_e, folder) => {
    const inside = String(folder || '');
    requireAllowed([inside]);
    if (!switches.START_TAKES_FOLDER) return { mode: 'broken', message: words.t('That is a folder. Drop one logo, an SVG or a PNG.') };
    try { return { mode: 'folder', ...folderListing(inside) }; } catch (err) { return { mode: 'broken', message: words.t('{name} cannot be used: {reason}', { name: path.basename(inside), reason: err.message }) }; }
  });

  // The logos picked in the picker: each looked at the way one logo is, the first one's targets first.
  ipcMain.handle('look-at-many', async (_e, paths) => {
    const list = [...new Set((Array.isArray(paths) ? paths : []).map(String))];
    requireAllowed(list);
    const files = list.filter((p) => { try { return fs.statSync(p).isFile(); } catch (err) { return false; } });
    if (!files.length) return { mode: 'broken', message: words.t('No logo was chosen.') };
    const logos = [];
    const left = [];
    for (let i = 0; i < files.length; i++) {
      try { logos.push(await seeLogo(files[i], '')); } catch (err) { left.push({ name: path.basename(files[i]), message: err.message }); }
    }
    // The folder names are worked out over the logos that are kept, the same set the make is given, so the
    // name shown is the name used.
    const names = engine.outFolders(logos.map((l) => l.path), { outputFor: beltTurn && beltTurn.active ? (n) => beltTurn.outputFor(n) : null }).map((f) => path.basename(f));
    logos.forEach((l, i) => { l.folder = names[i]; });
    if (!logos.length) return { mode: 'broken', message: left.length ? words.t('{name} cannot be used: {reason}', { name: left[0].name, reason: left[0].message }) : words.t('No logo was chosen.') };
    return { mode: 'logos', logos, left, preset: plan.builtinPreset() };
  });

  // A folder, for the picker, chosen in the system's window.
  ipcMain.handle('pick-folder', async () => {
    const chosen = await dialog.showOpenDialog(win, {
      title: words.t('Which folder of logos'),
      buttonLabel: words.t('Use this folder'),
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: ['openDirectory'],
    });
    if (chosen.canceled || !chosen.filePaths.length) return [];
    lastOpenDir = path.dirname(chosen.filePaths[0]);
    return allowMedia(chosen.filePaths);
  });

  // A preset is a small file people share. Loading checks it before the
  // window ever sees it, and says what is wrong in a sentence.
  ipcMain.handle('load-preset', async () => {
    const chosen = await dialog.showOpenDialog(win, {
      title: words.t('Which preset'),
      buttonLabel: words.t('Load'),
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: ['openFile'],
      filters: [{ name: words.t('Icon presets'), extensions: ['json'] }],
    });
    if (chosen.canceled || !chosen.filePaths.length) return null;
    lastOpenDir = path.dirname(chosen.filePaths[0]);
    try {
      return { ok: true, name: path.basename(chosen.filePaths[0]), preset: await engine.loadPreset(chosen.filePaths[0]) };
    } catch (err) {
      return { ok: false, name: path.basename(chosen.filePaths[0]), message: err.message, problems: err.problems || [] };
    }
  });

  // The save window asks before replacing, so a preset the person points at
  // is theirs to replace. Nothing else in this app overwrites anything.
  ipcMain.handle('save-preset', async (_e, preset) => {
    const checked = plan.validatePreset(preset);
    if (!checked.ok) return { ok: false, problems: checked.problems };
    const chosen = await dialog.showSaveDialog(win, {
      title: words.t('Save these targets as a preset'),
      buttonLabel: words.t('Save'),
      defaultPath: path.join(lastOpenDir || app.getPath('documents'), 'icon-preset.json'),
      filters: [{ name: words.t('Icon presets'), extensions: ['json'] }],
    });
    if (chosen.canceled || !chosen.filePath) return null;
    lastOpenDir = path.dirname(chosen.filePath);
    await engine.savePreset(chosen.filePath, checked.preset, { replace: true });
    return { ok: true, path: chosen.filePath, name: path.basename(chosen.filePath) };
  });

  // The name the next icon folder will have, asked for again after a make, since the one before is taken.
  ipcMain.handle('next-folder', (_e, file) => {
    const logoFile = String(file || '');
    requireAllowed([logoFile]);
    return folderNameFor(logoFile);
  });

  // The same for several logos at once: each one's name, no two the same.
  ipcMain.handle('next-folders', (_e, files) => {
    const list = (Array.isArray(files) ? files : []).map(String);
    requireAllowed(list);
    return engine.outFolders(list, { outputFor: beltTurn && beltTurn.active ? (n) => beltTurn.outputFor(n) : null }).map((f) => path.basename(f));
  });

  ipcMain.handle('make-icons', async (_e, request) => {
    const { files, small, preset, padding, background } = readRequest(request);

    // Each logo's icons go into a new folder of their own beside it, named for it, with a name that is free
    // (and not the same as another chosen logo's). Never a folder the page names, never a save window that
    // offers to replace. In a flow the folders go into the flow's folder, under free names, and nowhere beside the logos.
    const folders = engine.outFolders(files, { outputFor: beltTurn && beltTurn.active ? (n) => beltTurn.outputFor(n) : null });
    running = engine.control();
    try {
      const made = await engine.generateMany(files, {
        folders,
        preset,
        background,
        padding,
        smallLogo: small,
        sheet: !!request.sheet,
        ctl: running,
        onProgress: (progress) => send('progress', progress),
      });
      // The files just written are the app's own, so the window may show them.
      allowMedia(made.logos.flatMap((r) => r.outputs.filter((o) => o.kind === 'image').map((o) => o.path)));
      lastSheets = made.logos.map((r) => (r.outputs.find((o) => o.kind === 'sheet') || {}).path || null);
      const logos = made.logos.map((r, i) => ({
        logo: r.name,
        folder: r.folder,
        name: path.basename(r.folder),
        files: r.files,
        bytes: r.bytes,
        outputs: r.outputs.map((o) => ({
          id: o.id, file: o.file, path: o.path, kind: o.kind, format: o.format,
          width: o.width, height: o.height, bytes: o.bytes,
        })),
        skipped: r.skipped,
        warnings: r.warnings,
        faint: r.faint || [],
        failed: r.failed || [],
        sheet: !!lastSheets[i],
      }));
      return { logos, files: made.files, bytes: made.bytes, folder: logos[0].folder, name: logos[0].name };
    } catch (err) {
      // Stopped by the person: not an error, and the window puts the settings
      // back. The engine keeps finished logo folders and removes the unfinished one.
      if ((running && running.cancelled) || err.code === 'cancelled') {
        const kept = err.made || [];
        const where = kept.length > 1 ? path.dirname(kept[0].folder) : kept.length ? kept[0].folder : '';
        return { cancelled: true, saved: kept.reduce((n, m) => n + m.files, 0), name: path.basename(where) };
      }
      throw engine.writeFailure(err, path.basename(err.failedFolder || folders[0]), { folder: true });
    } finally {
      running = null;
    }
  });

  // The exact pictures of the ticked targets, drawn by the engine into a
  // folder of its own and shown instead of the quick drawing (switch 1). Not
  // kept: the next call, and quitting, clear it.
  ipcMain.handle('exact-preview', async (_e, request) => {
    const { file, small, preset, padding, background } = readRequest(request);
    const out = newScratch();
    const started = Date.now();
    const result = await engine.generate(file, out, { preset, smallLogo: small, sheet: false, padding, background });
    const images = result.outputs.filter((o) => o.kind === 'image');
    allowMedia(images.map((o) => o.path));
    return {
      ms: Date.now() - started,
      outputs: images.map((o) => ({ id: o.id, file: o.file, path: o.path, format: o.format, width: o.width, height: o.height, bytes: o.bytes })),
      failed: result.failed || [],
    };
  });

  // One icon, saved on its own: drawn exactly, then put where the person says.
  // The save window asks before replacing, so only a file they chose to
  // replace is ever replaced. The page names a target, never a path.
  ipcMain.handle('save-one', async (_e, request) => {
    // In a flow nothing is written but into the flow's folder, never beside the originals or where a window picks.
    if (beltTurn && beltTurn.active) throw new Error(words.t('In a flow the icons go into the flow\'s folder, so one icon cannot be saved on its own.'));
    const { file, small, preset, padding, background } = readRequest(request);
    const target = preset.targets.find((t) => t.id === String(request.id));
    if (!target) throw new Error(words.t('That target is not in the list.'));
    const chosen = await dialog.showSaveDialog(win, {
      title: words.t('Save this icon'),
      buttonLabel: words.t('Save'),
      defaultPath: engine.saveOneDefault(file, small, target.file),
      filters: [{ name: target.format.toUpperCase(), extensions: [target.format] }],
    });
    if (chosen.canceled || !chosen.filePath) return null;
    engine.checkSaveOnePath(chosen.filePath, file, small);
    lastOpenDir = path.dirname(chosen.filePath);
    const out = newScratch();
    const result = await engine.generate(file, out, { preset, only: [target.id], smallLogo: small, sheet: false, padding, background });
    const made = result.outputs.find((o) => o.id === target.id);
    if (!made) throw new Error(words.t('{file} could not be drawn.', { file: target.file }));
    // Beside the chosen file under a part name, then renamed; a part left by a failure is removed.
    const part = path.join(path.dirname(chosen.filePath), `.${path.basename(chosen.filePath)}.part-${process.pid.toString(36)}`);
    try {
      fs.copyFileSync(made.path, part, fs.constants.COPYFILE_EXCL);
      fs.renameSync(part, chosen.filePath);
    } catch (err) {
      fs.rmSync(part, { force: true });
      throw engine.writeFailure(err, path.basename(chosen.filePath));
    }
    clearScratch();
    return { ok: true, path: chosen.filePath, name: path.basename(chosen.filePath), folder: path.basename(path.dirname(chosen.filePath)) };
  });

  // Opens a sheet the last run wrote, if it wrote one, and nothing else. The page names
  // which logo's (a position in the run, 0 for the first), never a file.
  ipcMain.handle('open-sheet', (_e, index) => {
    const sheet = lastSheets[Number.isInteger(index) ? index : 0];
    return sheet ? shell.openPath(sheet) : '';
  });

  // Takes no argument. There is one thing running at a time and this stops it,
  // which means there is nothing for the page to name and nothing to get wrong.
  ipcMain.handle('cancel', () => {
    if (running) running.cancel();
    return true;
  });
}

function createWindow() {
  win = new BrowserWindow({
    ...fitToScreen(WINDOW_OPTIONS),
  });
  dress(win);
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // A Linux AppImage asks once to be in the applications menu, after the
  // page has told main its language so the question is in it.
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => { offerMenuEntry({ app, dialog, win, words }).catch(() => {}); }, 1500);
  });
}

// A test sets JUST_TEST_NO_WINDOW so requiring this file registers the
// handlers without also opening a window. require.main is not this file when
// Electron 43 runs from source (npm start), so it cannot be the guard.
if (process.env.JUST_TEST_NO_WINDOW !== '1') {
  registerHandlers();
  app.whenReady().then(() => {
    serveMedia();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

module.exports = {
  registerHandlers, serveMedia, allowMedia, requireAllowed, mediaUrl,
  WINDOW_OPTIONS, MEDIA_SCHEME, freeFolderFor,
  turn: () => beltTurn,
};
