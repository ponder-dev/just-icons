'use strict';
process.env.KIT_NO_EXTERNAL = '1';   // never the person's real browser: the kit's guard records every external open instead
const { fitCheck, externalOpened } = require('../scripts/kit/window-test.cjs');   // before main: this is what puts the guard in

/*
 * BRIDGE, below, is the only per-tool part of this file. Everything else is
 * the shared conformance test and stays identical across the family, so a fix
 * found in one tool is a fix in all of them.
 *
 * Boots the real window offscreen and checks it renders.
 *
 *   env -u ELECTRON_RUN_AS_NODE electron test/window.test.cjs [screenshot.png]
 *
 * This layer exists for what nothing else catches, and every check below is
 * here because something got through without it: a policy that blocked its own
 * stylesheet, a preload that died silently because a sandboxed preload cannot
 * require a local file, a footer that quietly lost its credit, a window
 * background that drifted away from --bg and flashed the wrong color. It also
 * exercises the media scheme, because a protocol handler that will stream any
 * absolute path is a file read primitive dressed up as a convenience, and the
 * only proof it is not one is watching it refuse.
 */

const { app, BrowserWindow, dialog: systemDialog, session } = require('electron');

// This Electron never outlives its test, and never puts a box on the screen: whatever
// is thrown, while the file loads or later, is printed and ends it, and so does a run
// that hangs. (A syntax error stops the file before this: npm runs node --check first.)
systemDialog.showErrorBox = (title, content) => console.error(title, content);
const giveUp = (why) => { console.error((why && why.stack) || why); app.exit(2); };
process.on('uncaughtException', giveUp);
process.on('unhandledRejection', giveUp);
setTimeout(() => giveUp('timed out'), 240000);
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

// Its own Electron profile for every run, removed on exit: a test that hangs
// cannot leave its language (localStorage) or anything else set for the next
// tool's test, and two runs at once never share a profile.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), path.basename(path.resolve(__dirname, '..')) + '-window-test-'));
app.setPath('userData', profile);
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* left for the system's temp clean-up */ } });

// The real handlers and the real window options, so this checks the window
// main actually builds rather than one written here to make the test pass.
// Set before main is required, so main registers its handlers but leaves the
// window to this test.
process.env.JUST_TEST_NO_WINDOW = '1';
const main = require('../src/main.cjs');
if (!require('electron').shell.openExternal.kitGuard) throw new Error('shell.openExternal is not guarded, so a click in this test could open the real browser (KIT_NO_EXTERNAL and the kit guard in scripts/kit/window-test.cjs)');
const { dress } = require('../src/kit/window.cjs');
main.registerHandlers();

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
// The screenshot path is the first plain argument after this script. Not
// argv[2]: on a Linux runner a switch such as --no-sandbox goes before the
// script, which would make argv[2] this file and the screenshot land on it.
const self = process.argv.findIndex((a) => a.endsWith('window.test.cjs'));
const shot = process.argv.slice(self + 1).find((a) => !a.startsWith('-'));
const problems = [];
// Where screenshots of the main states go, if asked for (the folder is made).
const SHOTS = process.env.JUSTICONS_SHOTS || '';

/* === THE ONE PER-TOOL PART ===============================================
 * Every key the renderer is allowed to expect, and nothing else is promised.
 * The first five are the standard set and are in every tool. Just Icons's own
 * follow.
 *
 * This is checked in both directions on purpose. A key here and not on the
 * bridge is a renderer calling something that does not exist. A key on the
 * bridge and not here is surface nobody decided to expose.
 * ====================================================================== */
const BRIDGE = [
  'openSite', 'openLicences', 'revealFile', 'admitDropped', 'fileUrl',
  'pickLogo', 'pickSmallLogo', 'lookAt', 'pickFolder', 'listFolder', 'lookAtMany', 'loadPreset', 'savePreset',
  'makeIcons', 'openSheet', 'cancel', 'onProgress',
  'exactPreview', 'saveOne', 'openSibling', 'nextFolder', 'nextFolders',
  // The window's language (the kit's, kit/lang.cjs): main follows it, a wrong translation
  // opens the tool's own issue page, and main reloads the window for a switch.
  'language', 'translationMistake', 'reloadWindow',
  // Your turn in a flow (the kit's, kit/turn.cjs): an object of three functions.
  'turn',
];
// Not functions: the version, for the start screen.
const BRIDGE_VALUES = ['version'];

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

/* --- checks that do not need a window ---------------------------------- */

function checkWindowOptions() {
  const opts = main.WINDOW_OPTIONS;
  const web = opts.webPreferences || {};
  // The page background is #12131a, and a window that does not match it
  // flashes the old color on launch and shows it around the content while
  // the window is being resized.
  if (String(opts.backgroundColor).toLowerCase() !== '#12131a') {
    problems.push(`window backgroundColor is ${opts.backgroundColor}, should be #12131a`);
  }
  if (web.contextIsolation !== true) problems.push('contextIsolation must be on');
  if (web.nodeIntegration) problems.push('nodeIntegration must be off');
  // The reason the media scheme exists at all. Turning this off to let a
  // local page read local files is not a shortcut, it is removing the wall.
  if (web.webSecurity === false) problems.push('webSecurity is disabled, which the media scheme exists to avoid');
  if (!web.preload) problems.push('no preload, so the page would have no bridge at all');
}

// The two halves of the same color, in two files, which is exactly how they
// came apart last time. Compared rather than assumed.
function checkBackgroundMatchesPalette() {
  // The palette is the kit's (kit/kit.css), not the tool's own stylesheet.
  const file = path.join(RENDERER, 'kit', 'kit.css');
  if (!fs.existsSync(file)) return problems.push('src/renderer/kit/kit.css is missing');
  const declared = (/--bg:\s*(#[0-9a-f]{3,8})/i.exec(fs.readFileSync(file, 'utf8')) || [])[1];
  if (!declared) return problems.push('kit.css does not declare --bg, so the house palette is not there');
  if (declared.toLowerCase() !== String(main.WINDOW_OPTIONS.backgroundColor).toLowerCase()) {
    problems.push(`--bg is ${declared} but the window opens ${main.WINDOW_OPTIONS.backgroundColor}, `
      + 'so the wrong color is painted before the page renders');
  }
}

function checkPolicy() {
  const file = path.join(RENDERER, 'index.html');
  if (!fs.existsSync(file)) return problems.push('src/renderer/index.html is missing');
  const html = fs.readFileSync(file, 'utf8');

  const meta = /<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(html);
  if (!meta) return problems.push('index.html has no Content-Security-Policy');
  // Matched on the quote it opened with, because a policy is full of the
  // other kind: "default-src 'none'" would otherwise be read as "default-src".
  const policy = (/content=(["'])([\s\S]*?)\1/i.exec(meta[0]) || [])[2] || '';

  if (/script-src[^;]*unsafe-(inline|eval)/i.test(policy)) {
    problems.push('the policy allows inline or eval scripts, which defeats it');
  }
  // No unsafe-inline for styles either. Every visual state has to be a class
  // or a custom property, which is what keeps style attributes out.
  if (/style-src[^;]*unsafe-inline/i.test(policy)) {
    problems.push("the policy allows unsafe-inline styles, so a style attribute would work and the rule would rot");
  }
  // If the page shows local files through the scheme, the policy has to say
  // so or they silently never load.
  const media = /media-src([^;]*)/i.exec(policy) || /default-src([^;]*)/i.exec(policy);
  if (!media || !media[1].includes(`${main.MEDIA_SCHEME}:`)) {
    problems.push(`the policy does not allow ${main.MEDIA_SCHEME}:, so local files will not play. `
      + `Add "media-src 'self' ${main.MEDIA_SCHEME}:;" to the meta in index.html`);
  }

  if (!fs.existsSync(path.join(RENDERER, 'licenses.html'))) {
    problems.push('licenses.html is missing, so the licences window would open on nothing');
  }
}

/* --- the media scheme --------------------------------------------------- */

async function checkMediaScheme() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-test-'));
  const picked = path.join(dir, 'picked.mp4');
  fs.writeFileSync(picked, Buffer.from('0123456789'));
  const stranger = path.join(dir, 'not-picked.mp4');
  fs.writeFileSync(stranger, Buffer.from('secret'));

  try {
    // Only what was chosen is servable, and this is the one place that grants
    // it. Nothing else in the app may add to that set.
    main.allowMedia([picked]);

    const served = await session.defaultSession.fetch(main.mediaUrl(picked));
    if (served.status !== 200) problems.push(`a picked file was not served, got ${served.status}`);
    else if ((await served.text()) !== '0123456789') problems.push('the picked file came back wrong');

    const ranged = await session.defaultSession.fetch(main.mediaUrl(picked), {
      headers: { Range: 'bytes=2-5' },
    });
    if (ranged.status !== 206) problems.push(`byte ranges are not answered, got ${ranged.status}, so scrubbing would crawl`);
    else if ((await ranged.text()) !== '2345') problems.push('a byte range came back with the wrong bytes');

    // The refusals matter more than the successes. A path that was never
    // chosen, a file outside the working directory entirely, and the same
    // forbidden file reached through a traversal that normalises back to it.
    const forbidden = [
      stranger,
      '/etc/hosts',
      path.join(dir, '..', path.basename(dir), 'not-picked.mp4'),
    ];
    for (const file of forbidden) {
      const refused = await session.defaultSession.fetch(main.mediaUrl(file));
      if (refused.status !== 403 && refused.status !== 404) {
        problems.push(`the media scheme served ${file} with ${refused.status}, which makes it a file read primitive`);
      }
    }
  } catch (err) {
    problems.push('media scheme: ' + err.message);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* --- the interface, driven the way a person drives it ------------------- */

// A square PNG of one colour, written by hand so the test needs no image
// library: signature, header, one deflated scanline set, end.
function solidPng(size, [r, g, b, a]) {
  const zlib = require('node:zlib');
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const row = Buffer.alloc(1 + size * 4); for (let x = 0; x < size; x++) { row[1 + x * 4] = r; row[2 + x * 4] = g; row[3 + x * 4] = b; row[4 + x * 4] = a; }
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#23405e"/><circle cx="256" cy="256" r="150" fill="#f2c14e"/><path d="M180 330 256 170 332 330z" fill="#23405e"/></svg>';

/*
 * What a person does: a window with nothing in it, a logo dropped on it, a
 * few targets switched, one of their own added, the preset saved and loaded
 * back, the icons made and looked at, a stop part way, a file that is not a
 * logo. Drops go through Chromium's own drop path (the same one a drag from
 * Finder or Explorer takes), so the paths come from the bridge as they would
 * for a person. The file dialogs are native and cannot be driven, so they are
 * answered by the test, which is the only thing replaced.
 */
async function checkTheWindow(win) {
  const { dialog } = require('electron');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-window-')));
  const cdp = win.webContents.debugger;
  cdp.attach('1.3');
  const drop = async (paths) => {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: paths, dragOperationsMask: 1 } });
    }
  };
  const js = (code) => runInPage(win, code);
  const until = (test, tries = 300) => js(`(async () => { for (let i = 0; i < ${tries}; i++) { if (${test}) return true; await new Promise((r) => setTimeout(r, 100)); } return false; })()`);
  const seen = `const seen = (n) => !!n && !n.hidden && getComputedStyle(n).display !== 'none' && n.getClientRects().length > 0;`;
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const text = (sel) => js(`(${q(sel)} || {}).textContent`);
  const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => f.split(path.sep).join('/')).sort() : []);
  const rows = () => js(`[...document.querySelectorAll('#choices .t-row')].map((r) => ({ id: r.dataset.id, file: r.querySelector('.t-name').textContent, on: r.querySelector('input').checked }))`);
  const tick = (id) => js(`document.querySelector('#choices .t-row[data-id=${JSON.stringify(id)}] input').click()`);
  const set = (sel, value) => js(`(() => { const n = ${q(sel)}; n.value = ${JSON.stringify(value)}; n.dispatchEvent(new Event('input', { bubbles: true })); n.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  // A screenshot at an exact window size (the window is put back after). 'stack' takes the
  // whole of a narrow page, which scrolls, rather than what is in view.
  const snap = async (name, sizes = [[1280, 800], [1600, 1000]]) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const was = win.getContentSize();
    for (const [w, h] of sizes) {
      win.setContentSize(w, h);
      await new Promise((r) => setTimeout(r, 450));
      fs.writeFileSync(path.join(SHOTS, `${name}-${w}x${h}.png`), (await win.webContents.capturePage()).toPNG());
    }
    win.setContentSize(...was);
    await new Promise((r) => setTimeout(r, 250));
  };
  const snapStacked = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const was = win.getContentSize();
    win.setContentSize(860, 800);
    await new Promise((r) => setTimeout(r, 450));
    const height = await js('Math.min(3200, document.getElementById("app").scrollHeight + 90)');
    win.setContentSize(860, Math.max(800, height));
    await new Promise((r) => setTimeout(r, 450));
    fs.writeFileSync(path.join(SHOTS, `${name}-860-stacked.png`), (await win.webContents.capturePage()).toPNG());
    win.setContentSize(...was);
    await new Promise((r) => setTimeout(r, 250));
  };
  // Every tab, at the opening size and the smallest height: it lies wholly above the main
  // button's foot (a box that is clipped rather than scrolled is as bad), and its picture is saved.
  const tabsFit = async (when) => {
    const { width: ow, height: oh, minHeight: omin } = main.WINDOW_OPTIONS;
    for (const [w, h] of [[ow, oh], [ow, omin]]) {
      win.setContentSize(w, h);
      await new Promise((r) => setTimeout(r, 350));
      // A slow computer takes longer to give the page its new size: nothing is measured before.
      for (let i = 0; i < 100 && await js('innerHeight') !== h; i++) await new Promise((r) => setTimeout(r, 100));
      // The longest the colours tab gets: the simpler mark picked, so its file row shows.
      await js(`document.getElementById('small-row').hidden = false`);
      for (const id of await js(`[...document.querySelectorAll('#side-tabs [role=tab]')].map((b) => b.dataset.value)`)) {
        await js(`document.getElementById('side-tabs-${id}').click()`);
        await new Promise((r) => setTimeout(r, 120));
        const gap = await js(`(() => { const last = [...document.querySelectorAll('#panel-${id} *')].filter((n) => n.getBoundingClientRect().height > 0).reduce((m, n) => Math.max(m, n.getBoundingClientRect().bottom), 0); const top = [...document.querySelectorAll('#foot > *')].filter((n) => n.getBoundingClientRect().height > 0)[0].getBoundingClientRect().top; return Math.round(top - last); })()`);
        if (process.env.JUSTICONS_GAPS) console.log(`gap ${when}${id} ${w}x${h}: ${gap}`);
        // Room to spare on the Mac: a wider, taller font (Linux) needs up to about 50px more than the
        // Mac does, so the Mac keeps that room and Linux and Windows only have to fit.
        const room = process.platform === 'darwin' ? 50 : 0;
        // Without a card the Mac keeps its room. After a save the card is in place (the kit's own check
        // takes it out before measuring, so it cannot see this): every setting still fits whole above the
        // button, and neither the settings column nor the page scrolls to make room for the card.
        if (!when && h === omin && gap < room) problems.push(`${when}the ${id} tab has only ${gap}px to spare at ${w} by ${h}, wants ${room}`);
        if (gap < 0) problems.push(`${when}the ${id} tab runs ${-gap}px under the foot at ${w} by ${h}`);
        if (when) {
          const cardIn = await js(`(() => { const r = document.getElementById('run'); return r.dataset.state !== 'idle' && r.getBoundingClientRect().height > 0; })()`);
          const over = await js(`(() => { const o = (n) => n.scrollHeight - n.clientHeight; return { left: o(document.querySelector('.ws-left')), choices: o(document.querySelector('.ws-choices')), page: o(document.scrollingElement) }; })()`);
          if (process.env.JUSTICONS_GAPS) console.log(`over ${when}${id} ${w}x${h}: ${JSON.stringify(over)}`);
          if (!cardIn) problems.push(`${when}the run card should be in place while its settings are measured at ${w} by ${h}`);
          for (const [box, px] of Object.entries(over)) if (px > 2) problems.push(`${when}the ${id} tab scrolls the ${box} by ${px}px with the run card in place at ${w} by ${h}`);
        }
        if (SHOTS) {
          fs.mkdirSync(SHOTS, { recursive: true });
          fs.writeFileSync(path.join(SHOTS, `${when ? 'done-' : ''}tab-${id}-${w}x${h}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      await js(`document.getElementById('small-row').hidden = !document.getElementById('small-on').checked`);
      // The form for a target of your own is a dialog: all of it is inside the window at the smallest height.
      await js(`document.getElementById('own-open').click(); document.getElementById('t-bg').value = 'colour'; document.getElementById('t-bg').dispatchEvent(new Event('change')); document.querySelector('#t-shape button[data-value="rounded"]').click(); document.getElementById('t-error').textContent = 'x'; document.getElementById('t-error').hidden = false;`);
      await new Promise((r) => setTimeout(r, 120));
      const dlg = await js(`(() => { const r = document.getElementById('own').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, over: document.getElementById('own').scrollHeight - document.getElementById('own').clientHeight }; })()`);
      if (dlg.top < 0 || dlg.bottom > h || dlg.over > 2) problems.push(`${when}the form for a target of your own does not fit at ${w} by ${h}: ${JSON.stringify(dlg)}`);
      await js(`document.getElementById('t-error').hidden = true; document.getElementById('t-bg').value = 'transparent'; document.getElementById('t-bg').dispatchEvent(new Event('change')); document.querySelector('#t-shape button[data-value="square"]').click(); document.getElementById('own').close();`);
      await js(`document.getElementById('side-tabs-browser').click()`);
    }
    win.setContentSize(1280, 800);
    await new Promise((r) => setTimeout(r, 300));
  };
  const fits = (sel) => js(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); const r = n.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight && r.height > 0; })()`);
  const box = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);

  try {
    // Before anything is in: the start screen and nothing else.
    const pkgVersion = require('../package.json').version;
    const versionLabel = /-/.test(pkgVersion) ? `${pkgVersion.split('-')[0]} (pre-release)` : pkgVersion;
    const first = await js(`(() => { ${seen} return {
      name: ${q('#start h1')}.firstChild.textContent,
      version: ${q('#start .k-version')}.textContent,
      say: ${q('#start .k-zone-say')}.textContent,
      choose: ${q('#choose-logo')}.textContent,
      zone: seen(${q('#start .k-zone')}),
      after: seen(${q('#choices')}) || seen(${q('#results')}) || seen(${q('#foot')}),
      run: seen(document.getElementById('run')) && document.getElementById('run').dataset.state !== 'idle',
      row: seen(${q('#start .k-file')}),
    }; })()`);
    if (first.name !== 'Just Icons' || first.version !== versionLabel) problems.push(`the start screen's name and version are wrong: ${first.name} / ${first.version}`);
    if (!first.zone || first.after || first.run || first.row) problems.push('before anything is in, only the start screen should show: ' + JSON.stringify(first));
    if (first.say !== 'Drop your logo, or a folder of logos, here' || first.choose !== 'Choose a logo') problems.push(`the start words are wrong: ${first.say} / ${first.choose}`);
    await snap('1-start', [[1280, 800], [1600, 1000]]);

    // A file held over the window shows the drag veil, and says what it takes.
    await cdp.sendCommand('Input.dispatchDragEvent', { type: 'dragEnter', x: 360, y: 300, data: { items: [], files: [base], dragOperationsMask: 1 } });
    const veil = await js(`(() => { ${seen} return { shown: seen(${q('.k-veil')}), text: (${q('.k-veil')} || {}).textContent }; })()`);
    await cdp.sendCommand('Input.dispatchDragEvent', { type: 'dragCancel', x: 0, y: 0, data: { items: [], files: [base], dragOperationsMask: 1 } });
    if (!veil.shown || veil.text !== 'Drop a logo, an SVG or a PNG, or a folder of logos') problems.push('the drag veil should show, and say what it takes: ' + JSON.stringify(veil));

    // With the start screen not taking a folder (switch 2 off, main's side), a folder is not a logo:
    // the reason goes under the drop zone, nothing comes in.
    const sw2 = require('../src/switches.js');
    sw2.START_TAKES_FOLDER = false;
    try {
      await drop([base]);
      await until(`document.querySelector('#start .k-error').textContent !== ''`);
      const folderSaid = await js(`(() => { ${seen} return { error: ${q('#start .k-error')}.textContent, zone: seen(${q('#start .k-zone')}), after: seen(${q('#choices')}) }; })()`);
      if (!/^That is a folder\./.test(folderSaid.error) || !folderSaid.zone || folderSaid.after) problems.push('a dropped folder should be said under the drop zone: ' + JSON.stringify(folderSaid));
    } finally { sw2.START_TAKES_FOLDER = true; }

    // Something named like a logo that is not one.
    fs.writeFileSync(path.join(base, 'broken.svg'), 'this is not a picture');
    await drop([path.join(base, 'broken.svg')]);
    await until(`/^broken\\.svg cannot be used/.test(document.querySelector('#start .k-error').textContent)`, 50);
    const brokenSaid = await text('#start .k-error');
    if (!/^broken\.svg cannot be used: /.test(brokenSaid)) problems.push('a file that is not a logo should be said under the drop zone: ' + brokenSaid);

    // A real logo, dropped on the window.
    const logo = path.join(base, 'My Logo.svg');
    fs.writeFileSync(logo, LOGO_SVG);
    await drop([logo]);
    await until(`document.getElementById('start').classList.contains('landed')`);
    const landed = await js(`(() => { ${seen} return {
      name: ${q('#start .k-file-name')}.textContent,
      facts: ${q('#start .k-file-facts')}.textContent,
      after: seen(${q('#choices')}) && seen(${q('#results')}) && seen(${q('#foot')}),
      zone: seen(${q('#start .k-zone')}),
      go: seen(document.getElementById('go')) && !document.getElementById('go').disabled,
      goText: document.getElementById('go').textContent,
      note: document.getElementById('note').textContent,
      groups: [...document.querySelectorAll('#choices .t-group')].map((n) => n.textContent),
      appTab: (document.querySelector('#panel-app .t-group') || {}).textContent,
      tabs: [...document.querySelectorAll('#side-tabs [role=tab]')].map((b) => b.textContent).join(),
      settingsScroll: getComputedStyle(document.getElementById('choices')).overflowY,
      groupsOnSheet: document.querySelectorAll('#sheet-view .rs-group').length,
      dimmed: document.getElementById('sheet-view').classList.contains('plan'),
      say: document.getElementById('results-say').textContent,
      title: document.getElementById('results-title').textContent,
      crops: [...document.querySelectorAll('#sheet-view [data-crop]')].map((n) => n.dataset.crop),
    }; })()`);
    if (landed.name !== 'My Logo.svg' || !/^SVG, 512 by 512/.test(landed.facts)) problems.push(`a logo dropped on the window did not come in: ${landed.name} / ${landed.facts}`);
    if (!landed.after || landed.zone || !landed.go) problems.push('with a logo in, the choices, the results and the button should show and the drop zone give way: ' + JSON.stringify(landed));
    if (landed.goText !== 'Save the icons') problems.push('the main button should say Save the icons: ' + landed.goText);
    if (!/ will go into a new folder beside the logo called My Logo \(icons\)\.$/.test(landed.note)) problems.push('the line above the button is wrong: ' + landed.note);
    if (landed.groups.join(',') !== 'In the browser tab,Apple,Installable web app,Android,App icon') problems.push('the target groups are wrong: ' + landed.groups.join(','));
    if (landed.appTab !== 'App icon') problems.push('the app icon group should have its own tab: ' + JSON.stringify(landed.appTab));
    if (landed.tabs !== 'Browser,Phone,App icon,Yours,Colours,Site') problems.push('the settings tabs are wrong: ' + landed.tabs);
    if (/auto|scroll/.test(landed.settingsScroll)) problems.push('the choices must never scroll: ' + landed.settingsScroll);
    if (landed.groupsOnSheet < 4 || !landed.dimmed || landed.title !== 'What will be made') problems.push('before a run the right pane should show the plan of what will be made, dimmed: ' + JSON.stringify(landed));
    if (!/quick drawing/.test(landed.say)) problems.push('the quick drawing should say it is a drawing: ' + landed.say);
    if (landed.crops.join(',') !== 'circle,squircle,rounded') problems.push('the maskable icon should show three crops: ' + landed.crops.join(','));

    // The layout: input and choices on the left (about 420 wide), the results beside them,
    // the main button on the screen without scrolling at 1280 by 800 and at 1600 by 1000.
    for (const [w, h] of [[1280, 800], [1600, 1000]]) {
      win.setContentSize(w, h);
      await new Promise((r) => setTimeout(r, 400));
      const left = await box('.ws-left');
      const right = await box('.ws-right');
      const row = await box('#start .k-file');
      if (Math.abs(left.width - 420) > 20) problems.push(`the left column should be about 420 wide at ${w}: ${left.width}`);
      if (right.left < left.right || right.width < 600) problems.push(`the results should sit beside the choices at ${w}: ${JSON.stringify({ left, right })}`);
      if (row.left < left.left - 1 || row.right > left.right + 1 || row.top > 140) problems.push(`the input row should sit at the top of the left column at ${w}: ${JSON.stringify(row)}`);
      if (!await fits('#go')) problems.push(`the main button should be on screen at ${w} by ${h}`);
      if (!await fits('.ws-right')) problems.push(`the results pane should fit the window at ${w} by ${h}`);
      const page = await js('document.documentElement.scrollHeight - window.innerHeight');
      if (page > 4) problems.push(`the page itself should not scroll at ${w} by ${h}: ${page}px over`);
    }
    win.setContentSize(1280, 800);
    await new Promise((r) => setTimeout(r, 300));
    const all = await rows();
    const appOn = all.filter((r) => /^app-/.test(r.id) && r.on);
    if (appOn.length || all.filter((r) => r.on).length < 8) problems.push('the built-in targets should be on, and the app icons off: ' + JSON.stringify(all.map((r) => [r.id, r.on])));
    // the preview starts on the dark page (nothing is remembered); the light page is one click away
    const startMode = await js(`document.querySelector('#result-mode [aria-pressed="true"]')?.dataset.value || ''`);
    if (startMode !== 'dark') problems.push('the preview should start on the dark page, not ' + startMode);
    await snap('2-logo-dark');
    await js(`document.querySelector('#result-mode button[data-value="light"]').click()`);
    await snap('2-logo-light');
    await snapStacked('2-logo');

    // Settings never scroll out of sight (kit 1.2.0): at the opening size and the smallest
    // height, every tab fits whole, the main button is in view, and the page does not scroll.
    // The tabs say there is more; the made icons on the right are content and may scroll.
    const { width: ow, height: oh, minHeight: omin } = main.WINDOW_OPTIONS;
    problems.push(...await fitCheck(win, [[ow, oh], [ow, omin]]));
    await tabsFit('');
    win.setContentSize(1280, 800);
    await new Promise((r) => setTimeout(r, 300));

    // Switching targets changes the count above the button, and nothing else.
    const countOf = async () => Number(/^(\d+) files? will go/.exec(await text('#note'))?.[1]);
    const n0 = await countOf();
    await tick('icon-512');
    const n1 = await countOf();
    await tick('app-icon-1024');
    const n2 = await countOf();
    if (n1 !== n0 - 1 || n2 !== n0) problems.push(`switching targets should change the count by one each: ${n0}, ${n1}, ${n2}`);
    await tick('icon-512');
    await tick('app-icon-1024');

    // A target of your own: the form refuses a bad name, then adds a good one.
    await js(`document.getElementById('own-open').click()`);
    if (!await js(`document.getElementById('own').open`)) problems.push('Add a target of your own should open its form');
    await set('#t-file', 'sub/dir.png');
    await js(`document.getElementById('t-add').click()`);
    const refused = await js(`(() => { ${seen} return { shown: seen(document.getElementById('t-error')), text: document.getElementById('t-error').textContent }; })()`);
    if (!refused.shown) problems.push('a file name with a folder in it should be refused in the form');
    await set('#t-file', 'badge-96.png');
    await set('#t-size', '96');
    await js(`document.querySelector('#t-shape button[data-value="circle"]').click()`);
    await set('#t-padding', '10');
    await js(`document.getElementById('t-add').click()`);
    const mine = (await rows()).find((r) => r.id === 'badge-96');
    if (!mine || !mine.on) problems.push('the target added in the form is not in the list, ticked: ' + JSON.stringify(mine));
    if (await countOf() !== n0 + 1) problems.push('the added target should be counted above the button');
    const yours = await js(`[...document.querySelectorAll('#choices .t-group')].map((n) => n.textContent).includes('Yours')`);
    if (!yours) problems.push('a target of your own should sit under Yours');

    // Changing a built-in target in place.
    // The form is closed and opened again for an edit before the first close event lands (the event
    // comes a moment after close()): that late event must not undo the edit, or the change below
    // would be added as a new target instead of changing this one.
    await js(`document.getElementById('own-open').click(); document.getElementById('own').close(); document.querySelector('#choices .t-row[data-id="icon-192"] .t-edit').click();`);
    if (!await js(`document.getElementById('own').open`)) problems.push('the form should be open for the edit');
    await new Promise((r) => setTimeout(r, 150));   // the late close event has landed by now
    if (await js(`document.getElementById('t-add').textContent`) !== 'Save the change') problems.push('a late close event ended the edit: the button no longer says Save the change');
    await set('#t-size', '200');
    await js(`document.getElementById('t-add').click()`);
    const changed = await js(`document.querySelector('#choices .t-row[data-id="icon-192"] .t-note').textContent`);
    if ((await rows()).some((r) => /^icon-192-\d+$/.test(r.id))) problems.push('the change was added as a new target instead of changing icon-192');
    if (!/200 by 200/.test(changed)) problems.push('a changed target should show its new size: ' + changed);
    await snap('3-edited');

    // Every group has its tab, nothing is folded away: the groups sit where they belong.
    const homes = await js(`[...document.querySelectorAll('#choices .t-section')].map((n) => n.dataset.group + ':' + n.parentElement.id).join()`);
    if (homes !== 'web:targets-browser,apple:targets-phone,pwa:targets-phone,android:targets-phone,app:targets-app,custom:targets-yours') problems.push('the target groups are in the wrong tabs: ' + homes);

    // The preset: saved to a file, put back to the built-in targets, loaded again.
    const presetFile = path.join(base, 'mine.json');
    const realSave = dialog.showSaveDialog;
    const realOpen = dialog.showOpenDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: presetFile });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [presetFile] });
    try {
      await js(`document.getElementById('preset-save').click()`);
      await until(`/^Saved as /.test(document.getElementById('preset-name').textContent)`, 50);
      if (!fs.existsSync(presetFile) || !/"badge-96"/.test(fs.readFileSync(presetFile, 'utf8'))) problems.push('the preset file was not written with the target of your own in it');
      await js(`document.getElementById('preset-reset').click()`);
      const reset = (await rows()).some((r) => r.id === 'badge-96');
      if (reset) problems.push('Back to the built-in ones should drop the target of your own');
      await js(`document.getElementById('preset-load').click()`);
      await until(`document.querySelector('#choices .t-row[data-id="badge-96"]')`, 50);
      const back = (await rows()).some((r) => r.id === 'badge-96');
      if (!back) problems.push('a loaded preset should bring its targets back');
      // A preset that is not right says so and changes nothing.
      fs.writeFileSync(presetFile, JSON.stringify({ schema: 'ponderdev.justicons-preset/1', targets: [{ id: 'x', file: '../x.png', format: 'png', size: 32 }] }));
      await js(`document.getElementById('preset-load').click()`);
      await until(`!document.getElementById('preset-error').hidden`, 50);
      const bad = await text('#preset-error');
      if (!/^mine\.json is not a usable preset: /.test(bad)) problems.push('a preset that is not right should be said: ' + bad);
      if (!(await rows()).some((r) => r.id === 'badge-96')) problems.push('a preset that is not right should change nothing');
    } finally {
      dialog.showSaveDialog = realSave;
      dialog.showOpenDialog = realOpen;
    }

    // The icons, made: beside the logo, in a new folder, the logo untouched.
    const before = fs.readFileSync(logo, 'utf8');
    await js(`document.getElementById('go').click()`);
    const madeOk = await until(`document.getElementById('run').dataset.state === 'done'`, 600);
    if (!madeOk) problems.push('the icons were not made: ' + await text('#run .k-error'));
    await until(`[...document.querySelectorAll('#sheet-view img')].every((i) => i.complete)`, 50);
    // The line that says where is whole on a tall window; on a short one the card gives it up so the settings fit.
    win.setContentSize(1600, 1000);
    await until(`${q('#run .k-run-done-where')}.textContent !== ''`, 100);   // a slow computer takes longer to give the page its new size
    const madeWhere = await text('#run .k-run-done-where');
    const madeDetail = await text('#run .k-run-done-detail');
    win.setContentSize(1280, 800);
    await new Promise((r) => setTimeout(r, 500));
    const made = await js(`(() => ({
      title: ${q('#run .k-run-done-title')}.textContent,
      where: ${q('#run .k-run-done-where')}.textContent,
      reveal: document.getElementById('reveal').textContent,
      again: document.getElementById('again').textContent,
      tiles: document.querySelectorAll('#sheet-view .pv-tile:not(.crop) img').length,
      loaded: [...document.querySelectorAll('#sheet-view img')].filter((i) => i.complete && i.naturalWidth > 0).length,
      all: document.querySelectorAll('#sheet-view img').length,
      dimmed: document.getElementById('sheet-view').classList.contains('plan'),
      heading: document.getElementById('results-title').textContent,
      sheet: !!document.getElementById('open-sheet') && !document.getElementById('open-sheet').hidden,
      hint: (document.querySelector('#family-hint .k-hint-go') || {}).dataset ? document.querySelector('#family-hint .k-hint-go').dataset.sibling : null,
      hintText: (document.getElementById('family-hint') || {}).textContent,
    }))()`);
    const out = path.join(base, 'My Logo (icons)');
    if (madeWhere !== `In the folder "${path.basename(out)}"`) problems.push(`where the icons went is wrong: ${JSON.stringify(madeWhere)}, page ${await js('innerHeight')} high`);
    if (!/^\d+ files?, /.test(madeDetail)) problems.push('a tall window should keep the card\'s size line: ' + madeDetail);
    if (made.where !== '') problems.push('a window 800 high should leave the where line out of the card: ' + made.where);
    if (!/^Made \d+ icons in My Logo \(icons\)$/.test(made.title) || made.reveal !== 'Show me the folder' || made.again !== 'Start again') problems.push('the done line is wrong: ' + JSON.stringify(made));
    if (made.hint !== 'justpeek' || !/Just Peek/.test(made.hintText)) problems.push('the done line should offer Just Peek as a family hint: ' + JSON.stringify([made.hint, made.hintText]));
    // The Apple touch icon's file is square; the window shows it as a phone will, with rounded corners.
    const rounded = await js(`(() => [...document.querySelectorAll('#sheet-view .pv-item[data-id="apple-touch-icon"] .pv-tile, #sheet-view .pv-item[data-id="icon-512"] .pv-tile')].map((b) => ({ id: b.parentElement.dataset.id, corner: getComputedStyle(b).borderTopLeftRadius })))()`);
    const corner = (id) => (rounded.find((r) => r.id === id) || {}).corner;
    if (corner('apple-touch-icon') !== '22.37%' || corner('icon-512') !== '0px') problems.push('the done screen should round the Apple touch icon and no other: ' + JSON.stringify(rounded));
    // The hint's button opens Just Peek's page (recorded by the kit's guard, never a real browser).
    const had = externalOpened().length;
    await js(`document.querySelector('#family-hint .k-hint-go').click()`);
    await new Promise((r) => setTimeout(r, 300));
    if (externalOpened().slice(had).join() !== 'https://ponderdev.com/justpeek') problems.push('the Just Peek hint should open its page: ' + JSON.stringify(externalOpened().slice(had)));
    if (made.dimmed || made.heading !== 'What was made') problems.push('after a run the pane should show the files that were written, not the plan: ' + JSON.stringify(made));
    // No tab for the run: its card is under the main button, wholly in view (the tool scrolled it there).
    for (const [w, h] of [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]]) {
      win.setContentSize(w, h);
      await new Promise((r) => setTimeout(r, 600));
      await js(`document.getElementById('run').scrollIntoView({ block: 'nearest' })`);
      await new Promise((r) => setTimeout(r, 300));
      const shape = await js(`(() => { const c = document.getElementById('run'); const g = document.getElementById('go').getBoundingClientRect(); const r = c && c.getBoundingClientRect(); return { tab: document.querySelectorAll('[data-value="k-run"], [id$="-k-run"]').length, card: !!r && r.height > 0, under: !!r && r.top >= g.bottom - 1, inView: !!r && r.top >= 0 && r.bottom <= innerHeight - 8 }; })()`);
      if (shape.tab || !shape.card || !shape.under || !shape.inView) problems.push(`after a run at ${w}x${h}, the done card should be under the main button and wholly in view, with no tab of its own: ${JSON.stringify(shape)}`);
    }
    // The done card shares the left column with the settings: after a run they still fit whole.
    problems.push(...await fitCheck(win, [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]]).then((l) => l.map((x) => 'after a run, ' + x)));
    await tabsFit('after a run, ');
    const files = list(out);
    for (const want of ['favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'badge-96.png', 'site.webmanifest', 'head.html', 'preview.html']) {
      if (!files.includes(want)) problems.push(`${want} was not written: ${files.join(', ')}`);
    }
    if (files.includes('icon-maskable-512.png') === false) problems.push('the maskable icon was not written');
    if (fs.readFileSync(logo, 'utf8') !== before) problems.push('the logo itself was changed');
    if (!made.sheet) problems.push('the results should offer the preview sheet');
    if (made.tiles < 8 || made.loaded !== made.all) problems.push(`the finished files should show in the window, all loaded: ${made.loaded} of ${made.all}`);
    const png = fs.existsSync(path.join(out, 'badge-96.png')) ? fs.readFileSync(path.join(out, 'badge-96.png')) : Buffer.alloc(0);
    if (png.length < 24 || png.readUInt32BE(16) !== 96 || png.readUInt32BE(20) !== 96) problems.push('badge-96.png is not 96 by 96');
    await snap('4-done-light');
    await js(`document.querySelector('#result-mode button[data-value="dark"]').click()`);
    await snap('4-done-dark');
    await snapStacked('4-done');
    await js(`document.querySelector('#result-mode button[data-value="light"]').click()`);
    // The foot of the left column still holds the button and the done line on a short window.
    if (!await fits('#foot')) problems.push('the done line should stay on screen at 1280 by 800');

    // One icon saved on its own, from the results: drawn exactly, to the place chosen.
    {
      const one = path.join(base, 'one-192.png');
      const realSave = dialog.showSaveDialog;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: one });
      try {
        await js(`document.querySelector('#sheet-view .pv-item[data-id="icon-192"] .pv-save').click()`);
        await until(`/^Saved /.test(document.getElementById('results-say').textContent)`, 100);
      } finally { dialog.showSaveDialog = realSave; }
      const bytes = fs.existsSync(one) ? fs.readFileSync(one) : Buffer.alloc(0);
      if (bytes.length < 24 || bytes.readUInt32BE(16) !== 200) problems.push('saving one icon on its own should write that icon (icon-192 was changed to 200): ' + bytes.length);
      if (list(base).some((n) => /\.part-/.test(n))) problems.push('a part file was left beside the saved icon');
    }

    // Switch 1: the exact files for the picture before a run, drawn by the engine.
    await js(`window.justiconsSwitches.EXACT_PREVIEW = true`);
    await js(`document.querySelector('#choices .t-row[data-id="icon-512"] input').click()`);
    await js(`document.querySelector('#choices .t-row[data-id="icon-512"] input').click()`);
    const exactOk = await until(`/exact files/.test(document.getElementById('results-say').textContent) && [...document.querySelectorAll('#sheet-view img')].every((i) => i.complete && i.naturalWidth > 0)`, 200);
    if (!exactOk) problems.push('with the exact preview on, the pane should show the engine\'s files: ' + await text('#results-say'));
    else {
      const names = await js(`[...document.querySelectorAll('#sheet-view .pv-tile:not(.crop) img')].map((i) => decodeURIComponent(i.src).split('/').pop().split('.').pop())`);
      if (!names.length || names.some((n) => !/^(png|ico|svg)$/.test(n))) problems.push('the exact preview should be the engine\'s own png, ico and svg files: ' + names.join(','));
      await snap('2b-exact-preview', [[1280, 800]]);
    }
    await js(`window.justiconsSwitches.EXACT_PREVIEW = false`);
    await js(`document.querySelector('#choices .t-row[data-id="icon-512"] input').click()`);
    await js(`document.querySelector('#choices .t-row[data-id="icon-512"] input').click()`);
    if (!await js(`/quick drawing/.test(document.getElementById('results-say').textContent)`)) problems.push('with the exact preview off, the pane should say it is a quick drawing');

    // Start again goes back to the drop zone with nothing else showing.
    await js(`document.getElementById('again').click()`);
    const reset = await js(`(() => { ${seen} return seen(${q('#start .k-zone')}) && !seen(${q('#choices')}) && !seen(${q('#results')}) && document.getElementById('run').dataset.state === 'idle'; })()`);
    if (!reset) problems.push('Start again should go back to the drop zone with nothing else showing');

    // The Mac icon beside the Windows one, the edge colour, and "My logo is already a finished icon".
    {
      const pngCodec = require('../src/png.cjs');
      const icnsCodec = require('../src/icns.cjs');
      await drop([logo]);
      await until(`document.getElementById('start').classList.contains('landed')`);
      const appRows = await js(`[...document.querySelectorAll('#panel-app .t-row')].map((r) => r.dataset.id + ':' + r.querySelector('input').checked).join()`);
      if (appRows !== 'app-icon-1024:false,app-icon-512:false,app-icon-256:false,app-icon-128:false,app-ico:false,app-icns:false') problems.push('the App icon tab should list the Mac icon beside the Windows one, both off: ' + appRows);
      const icnsNote = await js(`document.querySelector('#panel-app .t-row[data-id="app-icns"] .t-note').title`);
      if (!/^ICNS, 16 to 1024/.test(icnsNote)) problems.push('the Mac icon row should say what it holds: ' + icnsNote);
      const icoNote = await js(`document.querySelector('#panel-app .t-row[data-id="app-ico"] .t-note').title`);
      if (!/20, 24, 32, 40, 48/.test(icoNote)) problems.push('the Windows icon row should list 20 and 40: ' + icoNote);
      // The form takes ICNS as a format, with no size to give.
      await js(`document.getElementById('own-open').click()`);
      await js(`document.querySelector('#t-format button[data-value="icns"]').click()`);
      const icnsForm = await js(`({ size: document.getElementById('t-size-box').hidden, sizes: document.getElementById('t-sizes-box').hidden })`);
      if (!icnsForm.size || !icnsForm.sizes) problems.push('an ICNS target has no size to choose: ' + JSON.stringify(icnsForm));
      await js(`document.querySelector('#t-format button[data-value="png"]').click(); document.getElementById('own').close();`);
      // Colours: "Logo's edge" is the choice until a colour is picked, and pressing it brings it back.
      await js(`document.getElementById('side-tabs-look').click()`);
      const edgeState = () => js(`({ edge: document.getElementById('use-edge').getAttribute('aria-pressed'), swatch: document.querySelector('#background .k-swatch[aria-pressed="true"]') ? document.querySelector('#background .k-swatch[aria-pressed="true"]').dataset.value : null })`);
      const e0 = await edgeState();
      if (e0.edge !== 'true' || e0.swatch !== null) problems.push("the logo's edge colour should be the choice to begin with, no swatch pressed: " + JSON.stringify(e0));
      // Mac and Windows icons ticked, and the finished-icon box: the quick drawing leaves the padding and the shape off.
      await tick('app-icns');
      await tick('app-icon-512');
      const padOf = (id) => js(`(() => { const t = document.querySelector('#sheet-view .pv-item[data-id="${id}"] .pv-tile'); return t ? { pad: t.style.getPropertyValue('--pad'), r: t.style.getPropertyValue('--r') } : null; })()`);
      const padded = await padOf('app-icon-512');
      if (!padded || padded.pad === '0px' || padded.r === '0') problems.push('before the finished-icon box, the app icon is drawn padded and rounded: ' + JSON.stringify(padded));
      await js(`document.getElementById('as-is').click()`);
      const flat = await padOf('app-icon-512');
      if (!flat || flat.pad !== '0px' || flat.r !== '0') problems.push('with the finished-icon box ticked, the app icon is drawn with no padding and no shape: ' + JSON.stringify(flat));
      await snap('5-colours-finished', [[1280, 800]]);
      await js(`document.getElementById('go').click()`);
      if (!await until(`document.getElementById('run').dataset.state === 'done'`, 600)) problems.push('the icons with the finished-icon box were not made: ' + await text('#run .k-error'));
      const folder = path.join(base, 'My Logo (icons) 2');
      const written = list(folder);
      if (!written.includes('app.icns') || !written.includes('app-icon-512.png')) problems.push('the Mac icon and the app icon should be written: ' + written.join(', '));
      else {
        const pieces = icnsCodec.read(fs.readFileSync(path.join(folder, 'app.icns'))).filter((x) => x.png);
        if (pieces.length < 8 || !pieces.some((x) => pngCodec.readHeader(x.png).width === 1024)) problems.push('app.icns should hold the Mac iconset pictures, up to 1024: ' + pieces.length);
        const app = pngCodec.decode(fs.readFileSync(path.join(folder, 'app-icon-512.png')));
        if (app.rgba[3] !== 255 || app.rgba[0] !== 0x23) problems.push('with the finished-icon box ticked the app icon is the logo edge to edge, square: ' + [...app.rgba.subarray(0, 4)].join(','));
        const apple = pngCodec.decode(fs.readFileSync(path.join(folder, 'apple-touch-icon.png')));
        if ([...apple.rgba.subarray(0, 3)].join() !== '35,64,94') problems.push("the Apple touch icon's background should be the logo's edge colour: " + [...apple.rgba.subarray(0, 3)].join(','));
      }
      // A colour picked beats the logo's edge, and the button brings the edge back.
      await js(`document.getElementById('again').click()`);
      await drop([logo]);
      await until(`document.getElementById('start').classList.contains('landed')`);
      await js(`document.getElementById('side-tabs-look').click(); document.querySelector('#background .k-swatch[data-value="#e8503a"]').click(); document.getElementById('as-is').click()`);
      const e1 = await edgeState();
      if (e1.edge !== 'false' || e1.swatch !== '#e8503a') problems.push('picking a colour should leave the logo\'s edge: ' + JSON.stringify(e1));
      await js(`document.getElementById('go').click()`);
      if (!await until(`document.getElementById('run').dataset.state === 'done'`, 600)) problems.push('the icons with a colour picked were not made: ' + await text('#run .k-error'));
      // the logo fills the Apple icon, so the colour shows in the corner of the maskable one, which keeps a margin
      const picked = list(path.join(base, 'My Logo (icons) 3')).includes('icon-maskable-512.png')
        ? pngCodec.decode(fs.readFileSync(path.join(base, 'My Logo (icons) 3', 'icon-maskable-512.png'))) : null;
      if (!picked || [...picked.rgba.subarray(0, 3)].join() !== '232,80,58') problems.push('a colour picked should be the maskable icon background: ' + (picked && [...picked.rgba.subarray(0, 3)].join(',')));
      await js(`document.getElementById('use-edge').click()`);
      const e2 = await edgeState();
      if (e2.edge !== 'true' || e2.swatch !== null) problems.push("pressing Logo's edge should bring it back: " + JSON.stringify(e2));
      await js(`document.getElementById('again').click()`);
      // A gradient tile has no one edge colour: the window says its edge is stretched, and shows the
      // exact files before a run, since no drawing can stretch an edge.
      const shaded = path.join(base, 'Shaded.svg');
      fs.writeFileSync(shaded, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#20c0c0"/><stop offset="1" stop-color="#8020a0"/></linearGradient></defs><rect x="8" y="8" width="84" height="84" rx="20" fill="url(#g)"/><circle cx="50" cy="50" r="20" fill="#ffffff"/></svg>');
      await drop([shaded]);
      if (!await until(`document.getElementById('start').classList.contains('landed') && document.getElementById('results-say').dataset.view === 'exact'`, 600)) problems.push('a gradient tile should be shown with the exact files');
      await until(`[...document.querySelectorAll('#sheet-view img')].every((i) => i.complete)`, 50);
      const note = await js(`document.getElementById('edge-note').textContent`);
      if (!/stretched/.test(note)) problems.push('a gradient tile should have its stretched edge said: ' + note);
      await snap('5-gradient-tile', [[1280, 800]]);
      await js(`document.getElementById('go').click()`);
      if (!await until(`document.getElementById('run').dataset.state === 'done'`, 600)) problems.push('the gradient tile was not made: ' + await text('#run .k-error'));
      await until(`[...document.querySelectorAll('#sheet-view img')].every((i) => i.complete)`, 50);
      await snap('5-gradient-done', [[1280, 800]]);
      await js(`document.getElementById('again').click()`);
      fs.rmSync(path.join(base, 'Shaded (icons)'), { recursive: true, force: true });
      fs.rmSync(shaded, { force: true });
      await drop([logo]);
      await until(`document.getElementById('start').classList.contains('landed')`);
      await js(`document.getElementById('again').click()`);
      fs.rmSync(path.join(base, 'My Logo (icons) 2'), { recursive: true, force: true });
      fs.rmSync(path.join(base, 'My Logo (icons) 3'), { recursive: true, force: true });
    }

    // A PNG logo: the same flow, and an SVG target is left out, said before.
    const pngLogo = path.join(base, 'Round.png');
    fs.writeFileSync(pngLogo, solidPng(600, [200, 90, 40, 255]));
    await drop([pngLogo]);
    await until(`document.getElementById('start').classList.contains('landed')`);
    const pngIn = await js(`(() => ({ facts: ${q('#start .k-file-facts')}.textContent, note: document.getElementById('note').textContent }))()`);
    if (!/^PNG, 600 by 600/.test(pngIn.facts)) problems.push('a PNG logo should come in with its size: ' + pngIn.facts);
    if (!/needs? an SVG logo and will be left out/.test(pngIn.note)) problems.push('an SVG target with a PNG logo should be said above the button: ' + pngIn.note);
    await js(`document.getElementById('go').click()`);
    const pngOk = await until(`document.getElementById('run').dataset.state === 'done'`, 600);
    if (!pngOk) problems.push('the icons from a PNG were not made: ' + await text('#run .k-error'));
    if (!list(path.join(base, 'Round (icons)')).includes('favicon.ico')) problems.push('no favicon.ico from the PNG logo: ' + list(path.join(base, 'Round (icons)')).join(', '));
    await js(`document.getElementById('again').click()`);

    // Switch 2 is on: a dropped folder is offered as a picker (checkPicker), and one with a single logo goes straight on.

    // A logo in a folder that cannot be written: the failed card says so in words, with the folder's
    // name and no path and no system line.
    if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
      const locked = path.join(base, 'Locked Brand');
      fs.mkdirSync(locked);
      const lockedLogo = path.join(locked, 'mark.svg');
      fs.writeFileSync(lockedLogo, LOGO_SVG);
      fs.chmodSync(locked, 0o555);
      try {
        await drop([lockedLogo]);
        await until(`document.getElementById('start').classList.contains('landed')`);
        await js(`document.getElementById('go').click()`);
        await until(`document.getElementById('run').dataset.state === 'failed'`, 300);
        const said = await text('#run .k-error');
        if (!/mark \(icons\)/.test(said) || !/permission/.test(said) || /EACCES|mkdir|Locked Brand|\/(tmp|var|Users)/.test(said)) problems.push('a folder that cannot be written should be said in plain words, the folder by name only: ' + said);
        await js(`document.getElementById('again').click()`);
        await until(`document.getElementById('run').dataset.state === 'idle'`, 50);
      } catch (e) { problems.push('the unwritable folder check: ' + e); } finally { fs.chmodSync(locked, 0o755); }
    }

    // A second run with the same logo: a new folder, the first untouched.
    await drop([logo]);
    await until(`document.getElementById('start').classList.contains('landed')`);
    const again2 = await text('#note');
    if (!/called My Logo \(icons\) 2\.$/.test(again2)) problems.push('a second run should name a new folder, not reuse the first: ' + again2);

    // Stop part way: pressed as soon as the run is going. It ends either
    // stopped, with nothing left behind, or already finished; never failed.
    await js(`document.getElementById('go').click()`);
    await until(`document.getElementById('run').dataset.state === 'working' || document.getElementById('run').dataset.state === 'done'`, 100);
    if (await js(`document.getElementById('run').dataset.state`) === 'working') {
      await js(`document.getElementById('cancel').click()`);
      await until(`document.getElementById('run').dataset.state !== 'working'`, 300);
    }
    // Stopped before anything was written: said, as the command line says it.
    await js(`document.getElementById('again').click()`);
    await drop([logo]);
    await until(`document.getElementById('start').classList.contains('landed')`);
    await js(`document.getElementById('go').click(); document.getElementById('cancel').click()`);
    await until(`document.getElementById('run').dataset.state !== 'working'`, 300);
    await until(`document.getElementById('note').textContent === 'Stopped. Nothing was written.'`, 30);
    const nothingSaid = await text('#note');
    if (nothingSaid !== 'Stopped. Nothing was written.') problems.push('a stop before anything was written should say so: ' + nothingSaid);

    const endState = await js(`document.getElementById('run').dataset.state`);
    if (endState !== 'idle' && endState !== 'done') problems.push('after Cancel the window should be back at the settings (or done), it is ' + endState);
    if (endState === 'idle' && list(base).includes('My Logo (icons) 2')) problems.push('a stopped run left a folder behind: ' + list(base).join(', '));
  } catch (err) {
    problems.push('driving the window: ' + (err && err.stack || err));
  } finally {
    try { cdp.detach(); } catch (e) { /* already detached */ }
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/* --- the language, picked through the footer ----------------------------- */

/*
 * Picking a language reloads the window in it. Main refuses every navigation
 * the page starts, so a reload the page asks for itself would be refused too:
 * the kit has main reload the window (the bridge's reloadWindow). What the
 * person was in the middle of must come back. There are no translations yet,
 * so no language is offered and there is no footer button to press; the switch
 * is made through the kit's own call, from a window put in Spanish by the
 * choice the footer would have stored.
 */
async function checkLanguageSwitch(win) {
  const js = (code) => runInPage(win, code);
  const wait = async (test, tries = 150) => {
    for (let i = 0; i < tries; i++) {
      try { if (await js(test)) return true; } catch (e) { /* page between loads */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };
  const reloaded = (lang) => wait(`!window.__beforeSwitch && document.documentElement.lang === ${JSON.stringify(lang)} && !!document.querySelector('footer .k-footer-promise')`);
  const cdp = win.webContents.debugger;
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-lang-')));
  const drop = async (paths) => {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: paths, dragOperationsMask: 1 } });
    }
  };
  // Switch the way the footer's menu does, once the page has a mark to prove it was reloaded.
  const switchTo = async (code) => {
    await js(`window.__beforeSwitch = true; window.Kit.chooseLanguage(${JSON.stringify(code)})`);
    return reloaded(code);
  };
  try {
    cdp.attach('1.3');
    await js(`window.localStorage.clear()`);
    await js(`window.Kit.chooseLanguage; window.localStorage.setItem('kit.settings', JSON.stringify({ language: 'es' }))`);
    // Reload only once the page has finished loading, so two loads never overlap.
    if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-stop-loading', r));
    win.webContents.reload();
    if (!await reloaded('es')) {
      // Say what the page did load, so a failure here explains itself.
      let seen = '';
      try { seen = await js(`JSON.stringify({ ready: document.readyState, lang: document.documentElement.lang, scripts: [...document.scripts].map((s) => s.src.split('/').pop()), plan: typeof window.justiconsPlan, kit: typeof window.Kit, api: typeof window.justicons })`); } catch (e) { seen = 'the page could not be read: ' + e.message; }
      return problems.push('the window did not come up in the language the footer stored: ' + seen);
    }
    // A logo in, a target unticked, a result made: all of it is still there after the switch.
    const logo = path.join(base, 'My Logo.svg');
    fs.writeFileSync(logo, LOGO_SVG);
    await drop([logo]);
    if (!await wait(`document.getElementById('start').classList.contains('landed')`)) return problems.push('the language check could not put a logo in');
    const rows = () => js(`[...document.querySelectorAll('#choices .t-row')].map((r) => r.querySelector('.t-name').textContent + (r.querySelector('input').checked ? '+' : '-'))`);
    await js(`document.querySelector('#choices .t-row input').click()`);
    const before = await rows();
    await js(`document.getElementById('site-name').value = 'Kept name'; document.getElementById('site-name').dispatchEvent(new Event('input', { bubbles: true }))`);
    await js(`document.getElementById('go').click()`);
    if (!await wait(`document.getElementById('run').dataset.state === 'done'`, 300)) return problems.push('the language check could not make icons to switch language on');
    const where = await js(`document.querySelector('#run .k-run-done-where').textContent`);
    if (!await switchTo('en')) return problems.push('picking English did not reload the window');
    await wait(`document.getElementById('run').dataset.state === 'done'`, 50);
    const kept = await js(`(() => ({ landed: document.getElementById('start').classList.contains('landed'), name: (document.querySelector('#start .k-file-name') || {}).textContent, state: document.getElementById('run').dataset.state, where: (document.querySelector('#run .k-run-done-where') || {}).textContent, result: !document.getElementById('results').hidden && document.getElementById('results-title').textContent !== '', site: document.getElementById('site-name').value }))()`);
    const after = await rows();
    if (!kept.landed || kept.name !== 'My Logo.svg') problems.push('switching language dropped the logo: ' + JSON.stringify(kept));
    // The words around the folder are in the new language now; the folder itself must be the same one.
    const folderOf = (text) => String(text || '').slice(String(text || '').indexOf('/'));
    if (kept.state !== 'done' || folderOf(kept.where) !== folderOf(where) || !kept.result) problems.push('switching language dropped the finished result: ' + JSON.stringify(kept) + ' (was ' + where + ')');
    if (kept.site !== 'Kept name') problems.push('switching language dropped the edited site name: ' + kept.site);
    if (before.join() !== after.join()) problems.push('switching language changed the targets: ' + before.join() + ' / ' + after.join());
    const left = await js(`JSON.stringify(JSON.parse(window.localStorage.getItem('justicons.settings') || '{}').carry)`);
    if (left !== '{}') problems.push('what was kept for the switch should be used once and cleared: ' + left);
  } catch (err) {
    problems.push('language switch: ' + (err && err.stack || err));
  } finally {
    try { cdp.detach(); } catch (e) { /* already detached */ }
    try { await js(`window.localStorage.clear()`); } catch (e) { /* nothing to clear */ }
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/*
 * Run code in the page, but never wait for ever: a page that reloaded, navigated or crashed
 * mid-call leaves executeJavaScript unsettled, so after a limit it rejects and says what it was waiting for.
 */
function runInPage(win, code, ms = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the page did not answer in ${ms} ms to: ${String(code).replace(/\s+/g, ' ').slice(0, 160)}`)), ms);
    win.webContents.executeJavaScript(code).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); });
  });
}

/* --- your turn in a flow (CONTRACT.md section 13) ------------------------ */

/*
 * The belt opens the window with --belt-turn <handoff.json>. A handoff that is
 * not understood leaves the start screen alone; a good one loads the logo as
 * if dropped and shows the bar; the icons go into a folder inside the flow's
 * folder with nothing beside the logo; Done writes the done file naming that
 * folder; Skip writes skipped.
 */
async function checkYourTurn(win) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-turn-')));
  const js = (code) => runInPage(win, code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (code, ms = 8000) => { for (let n = 0; n < ms / 100; n++) { if (await js(code).catch(() => false)) return true; await wait(100); } return false; };
  const belt = main.turn();
  const run = path.join(root, 'run');
  const logo = path.join(root, 'in', 'Mark.svg');
  const handoff = (n, extra = {}) => {
    const work = path.join(run, `turn-${n}`);
    fs.mkdirSync(work, { recursive: true });
    const h = { schema: 'ponderdev.turn/1', flow: 'Brand kit', step: n, of: 4, tool: 'justicons', files: [logo], address: null, args: [],
      workDir: work, done: path.join(run, `turn-${n}.done.json`), rest: [{ tool: 'justpeek', mode: 'auto' }], ...extra };
    const file = path.join(run, `turn-${n}.json`);
    fs.writeFileSync(file, JSON.stringify(h));
    return { h, file };
  };
  const bar = () => js(`(() => { const b = document.querySelector('.k-turn'); if (!b || b.hidden) return null;
    return { where: b.querySelector('.k-turn-where').textContent, next: b.querySelector('.k-turn-next').textContent,
      done: b.querySelector('.k-turn-done').disabled, actions: !b.querySelector('.k-turn-actions').hidden,
      high: Math.round(b.getBoundingClientRect().height) }; })()`);
  try {
    fs.mkdirSync(path.dirname(logo), { recursive: true });
    fs.writeFileSync(logo, LOGO_SVG);
    const open = async () => { await win.loadFile(path.join(RENDERER, 'index.html')); await wait(700); };

    // 1. A handoff that is not understood: the app starts as it always did.
    const bad = handoff(1, { schema: 'ponderdev.turn/9' });
    if (belt.take(['app', '--belt-turn', bad.file])) problems.push('turn: a handoff with another schema was taken');
    if (belt.take(['app', '--belt-turn', path.join(run, 'nothing.json')])) problems.push('turn: a handoff that is not there was taken');
    if (belt.take(['app', '--belt-turn'])) problems.push('turn: a flag with no file was taken');
    await open();
    if (await bar()) problems.push('turn: a handoff that was not understood still showed the bar');
    if (!(await js(`!document.getElementById('start').hidden`))) problems.push('turn: a handoff that was not understood did not leave the start screen');
    if (belt.outputFor('x')) problems.push('turn: a handoff that was not understood still offered a folder');

    // 2. A good one: the logo is loaded as if dropped, the bar says where this is.
    const one = handoff(2);
    if (!belt.take(['app', '--belt-turn', one.file])) problems.push('turn: a good handoff was refused');
    await open();
    if (!(await until(`/will go into a new folder/.test(document.getElementById('note').textContent)`))) problems.push('turn: the handed logo did not load: ' + await js(`JSON.stringify([document.getElementById('start').hidden, document.getElementById('go').disabled, document.getElementById('note').textContent, document.body.innerText.slice(0,200)])`));
    if (/beside the logo/.test(await js(`document.getElementById('note').textContent`))) problems.push('turn: the note still says the icons go beside the logo');
    let b = await bar();
    if (!b || b.where !== 'Step 2 of 4 in Brand kit' || b.next !== 'Next: Just Peek') problems.push('turn: the bar says ' + JSON.stringify(b));
    if (b && (!b.done || !b.actions)) problems.push('turn: Done was awake before there was a result: ' + JSON.stringify(b));
    if (b && b.high > 40) problems.push('turn: the bar is ' + b.high + ' pixels tall, it should be one slim strip');
    problems.push(...(await fitCheck(win, [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]])).map((p) => 'fit in a flow: ' + p));
    {
      const least = win.getMinimumSize();
      win.setMinimumSize(320, 320);
      try { problems.push(...(await fitCheck(win, [[least[0], least[1]]])).filter((p) => /flow bar/.test(p)).map((p) => `fit in a flow (smallest): ${p}`)); } finally { win.setMinimumSize(...least); }
    }
    await js(`document.getElementById('go').click()`);
    if (!(await until(`document.getElementById('run').dataset.state === 'done'`, 30000))) problems.push('turn: the icons were not made: ' + await js(`document.getElementById('run').textContent`));
    const made = fs.readdirSync(one.h.workDir);
    if (made.length !== 1 || !fs.statSync(path.join(one.h.workDir, made[0])).isDirectory() || !fs.existsSync(path.join(one.h.workDir, made[0], 'favicon.ico'))) problems.push('turn: the flow\'s folder holds ' + JSON.stringify(made));
    if (fs.readdirSync(path.dirname(logo)).join() !== 'Mark.svg') problems.push('turn: something was written beside the logo: ' + fs.readdirSync(path.dirname(logo)).join());
    b = await bar();
    if (!b || b.done) problems.push('turn: Done did not wake up after the icons: ' + JSON.stringify(b));
    // Not in a flow: one icon on its own would write where a window picks. No button, and main refuses.
    if (await js(`document.querySelectorAll('#sheet-view .pv-save').length`)) problems.push('turn: the per-icon Save is still offered in a flow');
    const refused = await js(`window.justicons.saveOne({ logo: logo.path, preset, id: 'icon-192' }).then(() => 'wrote', (e) => String(e.message))`);
    if (!/In a flow/.test(refused)) problems.push('turn: main did not refuse saving one icon on its own in a flow: ' + refused);
    // The next folder is named from the flow's folder, and the done card says so.
    if (!(await until(`logo.folder === 'Mark (icons) 2'`))) problems.push('turn: the next folder name is not the flow\'s: ' + await js(`logo.folder`));
    win.setContentSize(1600, 1000);
    await wait(500);
    const where = await js(`(document.querySelector('#run .k-run-done-where') || {}).textContent`);
    if (!/flow's folder/.test(String(where))) problems.push('turn: the done card does not say the icons are in the flow\'s folder: ' + where);
    win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height);
    // A remake: Done is off while it runs, then hands back both folders.
    await js(`document.getElementById('go').click()`);
    b = await bar();
    if (!b || !b.done) problems.push('turn: Done stayed awake while a make was running: ' + JSON.stringify(b));
    if (!(await until(`document.getElementById('run').dataset.state === 'done'`, 30000))) problems.push('turn: the remake did not finish');
    b = await bar();
    if (!b || b.done) problems.push('turn: Done did not wake up after the remake: ' + JSON.stringify(b));
    const both = fs.readdirSync(one.h.workDir).sort();
    if (both.join('|') !== ['Mark (icons)', 'Mark (icons) 2'].sort().join('|')) problems.push('turn: the remake made ' + JSON.stringify(both));
    if (fs.existsSync(one.h.done)) problems.push('turn: the done file was written before Done was pressed');
    await js(`document.querySelector('.k-turn-done').click()`);
    if (!(await until(`/carries on/.test(document.querySelector('.k-turn-next').textContent)`))) problems.push('turn: the bar did not say the flow carries on');
    if (!fs.existsSync(one.h.done)) problems.push('turn: Done wrote no done file');
    else {
      const o = JSON.parse(fs.readFileSync(one.h.done, 'utf8'));
      if (o.schema !== 'ponderdev.turn-done/1' || o.status !== 'done' || o.outputs.length !== 2 || !both.every((n) => o.outputs.includes(path.join(one.h.workDir, n)))) problems.push('turn: the done file says ' + JSON.stringify(o));
    }
    if (fs.readdirSync(run).some((f) => f.endsWith('.tmp'))) problems.push('turn: a .tmp file was left by the done file');
    if (belt.active) problems.push('turn: the turn is still open after Done');

    // 3. Skip: no result, nothing carried.
    const two = handoff(3);
    if (!belt.take(['app', '--belt-turn', two.file])) problems.push('turn: the second handoff was refused');
    await open();
    b = await bar();
    if (!b || b.where !== 'Step 3 of 4 in Brand kit') problems.push('turn: the second bar says ' + JSON.stringify(b));
    await js(`document.querySelector('.k-turn-skip').click()`);
    if (!(await until(`/carries on/.test(document.querySelector('.k-turn-next').textContent)`))) problems.push('turn: Skip did not say the flow carries on');
    const sk = fs.existsSync(two.h.done) ? JSON.parse(fs.readFileSync(two.h.done, 'utf8')) : null;
    if (!sk || sk.status !== 'skipped' || sk.outputs.length) problems.push('turn: Skip wrote ' + JSON.stringify(sk));
    if (fs.readdirSync(two.h.workDir).length) problems.push('turn: a skipped step left files in the flow\'s folder');
  } catch (err) {
    problems.push('turn: ' + err.message);
  } finally {
    if (!win.isDestroyed()) { await win.loadFile(path.join(RENDERER, 'index.html')); await wait(500); }
    fs.rmSync(root, { recursive: true, force: true });
  }
}


/* --- a folder of logos: the picker, several logos in one run ------------------ */

const PICKER_SVGS = {
  'leaf.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#1f6f5c"/><path d="M256 96C150 150 120 260 190 360c40 56 120 56 150 0 54-100 24-210-84-264z" fill="#d8f3dc"/><path d="M256 140v240" stroke="#1f6f5c" stroke-width="14" fill="none"/></svg>',
  'wave.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640"><rect width="640" height="640" fill="#0b3954"/><path d="M60 360c60-90 120-90 180 0s120 90 180 0 100-60 140-20v200H60z" fill="#3bb4d8"/><circle cx="470" cy="190" r="64" fill="#ffd166"/></svg>',
  'bolt.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><circle cx="128" cy="128" r="120" fill="#2b2d42"/><path d="M146 28 64 150h56l-12 78 84-124h-58z" fill="#ffb703"/></svg>',
};

async function checkPicker(win) {
  const { dialog } = require('electron');
  const sw = require('../src/switches.js');
  const helpers = require('./helpers.cjs');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-picker-')));
  const shots = process.env.JUSTICONS_PICKER_SHOTS || '';
  const js = (code) => runInPage(win, code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (code, ms = 8000) => { for (let n = 0; n < ms / 100; n++) { if (await js(code).catch(() => false)) return true; await wait(100); } return false; };
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const text = (sel) => js(`(${q(sel)} || {}).textContent`);
  const seen = `const seen = (n) => !!n && !n.hidden && getComputedStyle(n).display !== 'none' && n.getClientRects().length > 0;`;
  const visible = (sel) => js(`(() => { ${seen} return seen(${q(sel)}); })()`);
  const cdp = win.webContents.debugger;
  cdp.attach('1.3');
  const drop = async (paths) => {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: paths, dragOperationsMask: 1 } });
    }
  };
  const tiles = () => js(`[...document.querySelectorAll('#picker-tiles .k-tile')].map((l) => ({ name: l.querySelector('.k-tile-caption').textContent, sub: (l.querySelector('.ic-sub') || {}).textContent, on: l.getAttribute('aria-selected'), off: l.getAttribute('aria-disabled') === 'true', why: (l.querySelector('.ic-why') || {}).textContent || '', shown: !!l.querySelector('img') && l.querySelector('img').complete }))`);
  const click = (name) => js(`[...document.querySelectorAll('#picker-tiles .k-tile')].find((l) => l.dataset.name === ${JSON.stringify(name)}).click()`);
  const key = (name, k) => js(`(() => { const l = [...document.querySelectorAll('#picker-tiles .k-tile')].find((x) => x.dataset.name === ${JSON.stringify(name)}); l.focus(); l.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })); })()`);
  const shot = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    const was = win.getContentSize();
    win.setContentSize(1280, 800);
    await wait(500);
    fs.writeFileSync(path.join(shots, name), (await win.webContents.capturePage()).toPNG());
    win.setContentSize(...was);
    await wait(200);
  };
  const folder = (name, files) => {
    const d = path.join(base, name);
    fs.mkdirSync(d, { recursive: true });
    for (const [f, data] of Object.entries(files)) fs.writeFileSync(path.join(d, f), data);
    return d;
  };
  const sub = (d) => fs.readdirSync(d).sort();
  try {
    sw.START_TAKES_FOLDER = true;
    await win.loadFile(path.join(RENDERER, 'index.html'));
    await wait(700);

    // The start screen takes a folder, says so, and can choose one in the system's window.
    const first = await js(`({ say: ${q('#start .k-zone-say, #start .k-zone p, #start .k-zone')}.textContent, folderButton: !!document.getElementById('choose-folder') })`);
    if (!first.folderButton || !/folder of logos/.test(first.say)) problems.push('picker: the start screen should take a folder and say so: ' + JSON.stringify(first));
    const realOpen = dialog.showOpenDialog;
    const askedFor = [];
    const three0 = folder('three', { 'alpha.svg': PICKER_SVGS['leaf.svg'], 'beta.png': helpers.discPng(600, [0x33, 0x99, 0x66]), 'gamma.svg': PICKER_SVGS['wave.svg'], 'notes.txt': 'not a logo' });
    fs.mkdirSync(path.join(three0, 'inner'));
    fs.writeFileSync(path.join(three0, 'inner', 'deep.png'), helpers.discPng(64));
    dialog.showOpenDialog = async (_w, opts) => { askedFor.push(opts.properties); return { canceled: false, filePaths: [three0] }; };
    try { await js(`document.getElementById('choose-folder').click()`); await until(`!document.getElementById('picker').hidden`); } finally { dialog.showOpenDialog = realOpen; }
    if (askedFor.length !== 1 || askedFor[0].join() !== 'openDirectory') problems.push('picker: "Choose a folder of logos" should ask for a folder: ' + JSON.stringify(askedFor));
    await js(`document.getElementById('picker-back').click()`);
    if (!(await visible('#start .k-zone'))) problems.push('picker: Back from a fresh picker should return to the start screen');

    // Folder names are worked out over the logos that are kept: a picked file that cannot be used does not
    // take a name, so the name shown is the name the make will use.
    try {
      const mixed = folder('kept-names', { 'a.png': 'not really a png', 'a.svg': PICKER_SVGS['leaf.svg'] });
      await drop([mixed]);
      await until(`!document.getElementById('picker').hidden`);
      const many = await js(`window.justicons.lookAtMany(${JSON.stringify([path.join(mixed, 'a.png'), path.join(mixed, 'a.svg')])})`);
      if (!many || many.mode !== 'logos' || many.logos.length !== 1 || many.left.length !== 1 || many.logos[0].folder !== 'a (icons)') problems.push('picker: the folder name shown should be worked out over the kept logos only: ' + JSON.stringify(many && { logos: (many.logos || []).map((l) => l.folder), left: many.left }));
      await js(`document.getElementById('picker-back').click()`);
      await until(`document.getElementById('picker').hidden`);
    } catch (e) { problems.push('picker: the kept-names check: ' + e); }

    // A folder of three logos is dropped: the picker, three tiles with names and sizes, none chosen.
    const three = three0;
    await drop([three]);
    if (!(await until(`!document.getElementById('picker').hidden`))) problems.push('picker: dropping a folder of three logos did not show the picker: ' + await js(`document.body.innerText.slice(0, 200)`));
    if (await visible('#choices') || await visible('#results')) problems.push('picker: the workspace should wait behind the picker');
    await until(`[...document.querySelectorAll('#picker-tiles img')].every((i) => i.complete)`, 50);
    let got = await tiles();
    if (JSON.stringify(got.map((x) => [x.name, x.sub])) !== JSON.stringify([['alpha.svg', 'SVG, 512 by 512'], ['beta.png', 'PNG, 600 by 600'], ['gamma.svg', 'SVG, 640 by 640']])) problems.push('picker: tiles are wrong (names, kinds, sizes; folders inside are not listed): ' + JSON.stringify(got));
    if (got.some((x) => x.on !== 'false' || !x.shown)) problems.push('picker: tiles should show their picture and none start chosen: ' + JSON.stringify(got));
    if (await text('#picker-title') !== 'three') problems.push('picker: the title should be the folder: ' + await text('#picker-title'));
    if (!(await js(`document.getElementById('picker-go').disabled`))) problems.push('picker: nothing chosen, so the button should be off');
    // None, one, several: click, Space and Enter; Select all and Clear.
    await click('alpha.svg');
    got = await tiles();
    if (got.map((x) => x.on).join() !== 'true,false,false' || await text('#picker-count') !== '1 logo chosen') problems.push('picker: a click should choose one: ' + JSON.stringify(got) + await text('#picker-count'));
    await key('beta.png', ' ');
    await key('beta.png', 'Enter');   // Enter toggles too: off again
    await key('gamma.svg', 'Enter');
    got = await tiles();
    if (got.map((x) => x.on).join() !== 'true,false,true') problems.push('picker: Space then Enter on a tile should toggle it, Enter on another choose it: ' + got.map((x) => x.on).join());
    await js(`document.getElementById('picker-all').click()`);
    if ((await tiles()).some((x) => x.on !== 'true') || await text('#picker-go') !== 'Use these 3 logos') problems.push('picker: Select all should choose all three: ' + await text('#picker-go'));
    await js(`document.getElementById('picker-none').click()`);
    if ((await tiles()).some((x) => x.on !== 'false') || !(await js(`document.getElementById('picker-go').disabled`))) problems.push('picker: Clear should choose none and turn the button off');
    await click('alpha.svg');
    await click('gamma.svg');
    await js(`document.getElementById('picker-go').click()`);
    if (!(await until(`document.getElementById('picker').hidden && !document.getElementById('choices').hidden`))) problems.push('picker: Use these did not go on to the workspace');
    const landed = await js(`({ name: ${q('#start .k-file-name')}.textContent, step: document.getElementById('logo-step').hidden ? '' : document.getElementById('step-name').textContent, note: document.getElementById('note').textContent, from: document.getElementById('picked-from').hidden ? '' : document.getElementById('picked-from').textContent, folders: chosen.map((c) => c.folder) })`);
    if (landed.name !== '2 logos chosen') problems.push('picker: the card should count the chosen logos: ' + landed.name);
    if (!/^alpha\.svg \(1 of 2\)$/.test(landed.step)) problems.push('picker: the quick drawing should show the first logo and a way through: ' + landed.step);
    if (!/file for each of 2 logos|files for each of 2 logos/.test(landed.note)) problems.push('picker: the line above the button should say each logo gets its own folder: ' + landed.note);
    if (!/Choose others from the folder/.test(landed.from) || landed.folders.join() !== 'alpha (icons),gamma (icons)') problems.push('picker: the link back to the folder, or the folder names, are wrong: ' + JSON.stringify(landed));
    // Step to the second: the drawing follows it.
    await js(`document.getElementById('step-next').click()`);
    const stepped = await js(`({ name: document.getElementById('step-name').textContent, src: decodeURIComponent(document.querySelector('#sheet-view img').src), prev: document.getElementById('step-prev').disabled, next: document.getElementById('step-next').disabled })`);
    if (!/^gamma\.svg \(2 of 2\)$/.test(stepped.name) || !/gamma\.svg$/.test(stepped.src) || stepped.prev || !stepped.next) problems.push('picker: stepping to the next logo should show it: ' + JSON.stringify(stepped));
    await shot('02-two-chosen.png');

    // "Choose others": the picker again, with these two still chosen; then one more is added.
    await js(`document.getElementById('pick-again').click()`);
    await until(`!document.getElementById('picker').hidden`);
    got = await tiles();
    if (got.map((x) => x.on).join() !== 'true,false,true') problems.push('picker: choosing others should keep what was chosen: ' + got.map((x) => x.on).join());
    await js(`document.getElementById('picker-back').click()`);
    if (await js(`document.getElementById('picker').hidden === false`) || !(await visible('#choices'))) problems.push('picker: Back with logos chosen should return to them');

    // One run, two logos: one progress, two folders, results grouped by logo.
    await js(`document.getElementById('go').click()`);
    const sawProgress = await until(`['working', 'done'].includes(document.getElementById('run').dataset.state)`, 20000);
    if (!sawProgress) problems.push('picker: the run did not start');
    const ok = await until(`document.getElementById('run').dataset.state === 'done'`, 40000);
    if (!ok) problems.push('picker: two logos were not made: ' + await text('#run .k-error'));
    await until(`[...document.querySelectorAll('#sheet-view img')].every((i) => i.complete)`, 50);
    const done = await js(`({
      title: ${q('#run .k-run-done-title')}.textContent,
      detail: ${q('#run .k-run-done-detail')} ? ${q('#run .k-run-done-detail')}.textContent : '',
      reveal: document.getElementById('reveal').textContent,
      groups: [...document.querySelectorAll('#sheet-view .rs-logo')].map((g) => ({ name: g.querySelector('h3').textContent, where: g.querySelector('.rs-logo-head .hint').textContent, tiles: g.querySelectorAll('.pv-tile:not(.crop) img').length, loaded: [...g.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0) })),
      step: document.getElementById('logo-step').hidden,
    })`);
    if (done.title !== 'Made icons from 2 logos' || done.reveal !== 'Show me the folders') problems.push('picker: the done card should count the logos: ' + JSON.stringify(done));
    if (done.groups.length !== 2 || done.groups.map((g) => g.name).join() !== 'alpha.svg,gamma.svg' || done.groups.some((g) => g.tiles < 8 || !g.loaded || !/^(alpha|gamma) \(icons\): \d+ files$/.test(g.where))) problems.push('picker: the done screen should group icons by logo: ' + JSON.stringify(done.groups));
    if (!done.step) problems.push('picker: nothing to step through once the results show every logo');
    if (!sub(three).includes('alpha (icons)') || !sub(three).includes('gamma (icons)') || sub(three).includes('beta (icons)')) problems.push('picker: two folders were expected, one for each chosen logo: ' + sub(three).join(', '));
    if (!sub(path.join(three, 'alpha (icons)')).includes('favicon.ico') || !sub(path.join(three, 'gamma (icons)')).includes('favicon.ico')) problems.push('picker: each folder should hold the icons');
    const note = await text('#done-notes');
    if (/undefined/.test(note || '')) problems.push('picker: a note says undefined: ' + note);
    await shot('03-done.png');
    await js(`document.getElementById('again').click()`);

    // Stopped while the second logo is drawn: what is finished is kept, and the window says how much and where.
    // A white logo is made, and the done notes say where it can hardly be seen.
    const white = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#ffffff"/></svg>';
    const batch = folder('batch', { '1.svg': white, '2.svg': white, '3.svg': white, '4.svg': white });
    await drop([batch]);
    await until(`!document.getElementById('picker').hidden`);
    await js(`document.getElementById('picker-all').click(); document.getElementById('picker-go').click()`);
    await until(`!document.getElementById('choices').hidden`);
    const engine = require('../src/engine.cjs');
    const generateMany = engine.generateMany;
    let pressed = false;
    engine.generateMany = (files, o) => generateMany(files, { ...o, onProgress: (at) => {
      if (at.index === 1 && !pressed) { pressed = true; js(`document.getElementById('cancel').click()`); }
      o.onProgress(at);
    } });
    await js(`document.getElementById('go').click()`);
    await until(`/^Stopped/.test(document.getElementById('note').textContent)`, 40000);
    engine.generateMany = generateMany;
    const kept = sub(path.join(batch, '1 (icons)')).length;
    const stopSaid = await text('#note');
    if (!kept || stopSaid !== `Stopped. ${kept} files were saved in 1 (icons).`) problems.push(`picker: a stop should say what was kept (${kept} files): ${stopSaid}`);
    if (sub(batch).includes('2 (icons)')) problems.push('picker: a stop left the unfinished folder: ' + sub(batch).join(', '));
    await js(`document.getElementById('go').click()`);
    await until(`document.getElementById('run').dataset.state === 'done'`, 60000);
    const pale = await text('#done-notes');
    if (!/A darker logo fixes it, and a dark colour under Colours helps the solid icons\./.test(pale)) problems.push('picker: the pale note should say what to do, as the command line does: ' + pale);
    if (!/1\.svg: The logo is very pale, so it can hardly be seen on a light background in .*icon-192\.png/.test(pale)) problems.push('picker: a white logo should be said to be hard to see: ' + pale);
    await js(`document.getElementById('again').click()`);

    // One usable logo in the folder: straight past, with it chosen, and the way back to the folder is there.
    const solo = folder('solo', { 'only.svg': PICKER_SVGS['bolt.svg'], 'readme.txt': 'x' });
    await drop([solo]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const skip = await js(`({ picker: !document.getElementById('picker').hidden, name: ${q('#start .k-file-name')}.textContent, link: !document.getElementById('picked-from').hidden, workspace: !document.getElementById('choices').hidden, step: !document.getElementById('logo-step').hidden, n: chosen.length })`);
    if (skip.picker || skip.name !== 'only.svg' || !skip.link || !skip.workspace || skip.step || skip.n !== 1) problems.push('picker: a folder with one logo should skip the picker, with the link to bring it back: ' + JSON.stringify(skip));
    await js(`document.getElementById('pick-again').click()`);
    await until(`!document.getElementById('picker').hidden`);
    got = await tiles();
    if (got.length !== 1 || got[0].on !== 'true') problems.push('picker: the folder\'s picker, from the link, should show its one logo chosen: ' + JSON.stringify(got));
    await js(`document.getElementById('picker-back').click()`);
    await js(`document.getElementById('again').click()`);

    // One usable logo beside one that cannot be used: taken as it is, and the other is named, as the command line does.
    const soloBad = folder('solo-bad', { 'only.svg': PICKER_SVGS['bolt.svg'], 'evil.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><script>alert(1)</script></svg>' });
    await drop([soloBad]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const soloSaid = await text('#logo-notes');
    if (!/evil\.svg was left out: /.test(soloSaid)) problems.push('picker: a folder with one usable logo should still name the one left out: ' + soloSaid);
    await js(`document.getElementById('again').click()`);

    // The short name follows the name, as --name makes it, until one is typed.
    const named = folder('named', { 'only.svg': PICKER_SVGS['bolt.svg'] });
    await drop([named]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const type = (id, value) => js(`(() => { const n = document.getElementById('${id}'); n.value = ${JSON.stringify(value)}; n.dispatchEvent(new Event('input', { bubbles: true })); return [document.getElementById('site-short').value, preset.site.shortName]; })()`);
    const followed = await type('site-name', 'Acme Rocket Company');
    if (followed.join('|') !== 'Acme Rocket|Acme Rocket') problems.push('the short name should follow the name: ' + followed.join('|'));
    await type('site-short', 'ARC');
    const stays = await type('site-name', 'Other Name');
    if (stays.join('|') !== 'ARC|ARC') problems.push('a short name typed by hand should stay: ' + stays.join('|'));
    await js(`document.getElementById('preset-reset').click(); document.getElementById('again').click()`);

    // "Logo's edge" pressed again takes the picked colour out of the manifest too: no colour is named, as without --background.
    const edged = folder('edged', { 'only.svg': PICKER_SVGS['bolt.svg'] });
    await drop([edged]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const backed = await js(`(() => { const was = preset.site.backgroundColor; document.querySelector('#background .k-swatch[data-value="#e8503a"]').click(); document.getElementById('use-edge').click(); return [was, preset.site.backgroundColor]; })()`);
    if (backed[0] !== backed[1]) problems.push('pressing Logo\'s edge should put the site background colour back: ' + backed.join(' '));
    await js(`document.getElementById('again').click()`);

    // The name is the logo's file name until one is typed, and again when it is left blank; the short name follows.
    const blank = folder('blank', { 'logo-acme.svg': PICKER_SVGS['bolt.svg'] });
    await drop([blank]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const put = (id, value) => js(`(() => { const n = document.getElementById('${id}'); n.value = ${JSON.stringify(value)}; for (const e of ['input', 'change']) n.dispatchEvent(new Event(e, { bubbles: true })); return ['site-name', 'site-short'].map((k) => document.getElementById(k).value).join('|'); })()`);
    await js(`document.getElementById('preset-reset').click()`);
    const filled = [await js(`['site-name', 'site-short'].map((k) => document.getElementById(k).value).join('|')`), await put('site-name', 'Acme'), await put('site-name', '  '), await put('site-short', '')];
    if (filled.join() !== 'logo-acme|logo-acme,Acme|Acme,logo-acme|logo-acme,logo-acme|logo-acme') problems.push('a blank name should be the logo\'s own: ' + filled.join());
    await js(`document.getElementById('go').click()`);
    await until(`document.getElementById('run').dataset.state === 'done'`, 60000);
    const manifest = path.join(blank, 'logo-acme (icons)', 'site.webmanifest');
    const wrote = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : {};
    if (wrote.name !== 'logo-acme' || wrote.short_name !== 'logo-acme') problems.push('a blank name should be written as the logo\'s own: ' + JSON.stringify([wrote.name, wrote.short_name]));
    await js(`document.getElementById('preset-reset').click(); document.getElementById('again').click()`);

    // A name or colour that no file made here holds is said, as the command line says it.
    const unused = folder('unused', { 'only.svg': PICKER_SVGS['bolt.svg'] });
    await drop([unused]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    await js(`(() => { const n = document.getElementById('site-name'); n.value = 'Acme'; n.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#theme .k-swatch[data-value="#e8503a"]').click(); preset.targets.forEach((x) => { x.enabled = x.id === 'app-ico'; }); renderAll(); const sheet = document.getElementById('sheet'); if (sheet.checked) sheet.click(); document.getElementById('go').click(); })()`);
    await until(`document.getElementById('run').dataset.state === 'done'`, 60000);
    const notUsed = await text('#done-notes');
    if (!/The site name was not used: /.test(notUsed) || !/The theme colour was not used: /.test(notUsed)) problems.push('a name and a colour no file holds should be said: ' + notUsed);
    await js(`document.getElementById('preset-reset').click(); document.getElementById('again').click()`);

    // A preset with two faults has both said, in the sentence the command line says.
    const twice = path.join(folder('twice', { 'only.svg': PICKER_SVGS['bolt.svg'], 'two.json': '{"targets":[{"id":"aa","file":"a.png","format":"png","size":2},{"id":"bb","file":"b.png","format":"png","size":3}]}' }), 'two.json');
    await drop([path.join(path.dirname(twice), 'only.svg')]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const openWas = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [twice] });
    try { await js(`document.getElementById('preset-load').click()`); await until(`!document.getElementById('preset-error').hidden`, 5000); } finally { dialog.showOpenDialog = openWas; }
    const both = await text('#preset-error');
    if (!/^two\.json is not a usable preset: aa: .*; bb: /.test(both)) problems.push('a preset with two faults should have both said: ' + both);
    await js(`document.getElementById('again').click()`);

    // The simpler mark may be a PNG, as --small-logo takes one: drawn in the preview, and the files are the command line's.
    const marked = folder('marked', { 'mark.svg': PICKER_SVGS['bolt.svg'], 'small.png': helpers.discPng(64, [0, 0, 255]), 'photo.png': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]) });
    const cli = (...args) => require('node:child_process').spawnSync(process.execPath, [path.join(ROOT, 'src', 'cli.cjs'), ...args], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    const offered = [];
    const pickMark = async (file) => {
      const openWas = dialog.showOpenDialog;
      dialog.showOpenDialog = async (_w, opts) => { offered.push(opts.filters[0].extensions.join()); return { canceled: false, filePaths: [path.join(marked, file)] }; };
      try { await js(`document.getElementById('${offered.length ? 'small-pick' : 'small-on'}').click()`); await until(`document.getElementById('small-name').textContent === '${file}'`, 5000); } finally { dialog.showOpenDialog = openWas; }
    };
    await drop([path.join(marked, 'mark.svg')]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    await js(`(() => { document.getElementById('preset-reset').click(); const s = document.getElementById('sheet'); if (s.checked) s.click(); })()`);
    await pickMark('small.png');
    if (offered[0] !== 'svg,png') problems.push('the picker of the simpler mark should take a PNG: ' + offered[0]);
    const drawnFrom = await js(`['icon-16', 'icon-512'].map((id) => decodeURIComponent((document.querySelector('#sheet-view .pv-item[data-id="' + id + '"] img') || {}).src || '').split(/[\\\\/]/).pop())`);
    if (drawnFrom.join() !== 'small.png,mark.svg') problems.push('the preview should draw the 16 pixel icon from the simpler mark: ' + drawnFrom.join());
    await js(`document.getElementById('go').click()`);
    await until(`document.getElementById('run').dataset.state === 'done'`, 60000);
    const theirs = path.join(base, 'marked-cli');
    const ran = cli(path.join(marked, 'mark.svg'), '--small-logo', path.join(marked, 'small.png'), '-o', theirs);
    const ours = path.join(marked, 'mark (icons)');
    const differ = ran.status !== 0 || !fs.existsSync(ours) ? ['not made', ran.status, ran.stderr] : [...new Set([...sub(ours), ...sub(theirs)])].filter((f) => !(fs.existsSync(path.join(ours, f)) && fs.existsSync(path.join(theirs, f)) && fs.readFileSync(path.join(ours, f)).equals(fs.readFileSync(path.join(theirs, f)))));
    if (differ.length) problems.push('with a PNG mark the window and the command line should make the same files: ' + differ.join(', '));
    // A mark that cannot be used is refused in the command line's words.
    await pickMark('photo.png');
    await js(`document.getElementById('go').click()`);
    await until(`document.getElementById('run').dataset.state === 'failed'`, 30000);
    const refusal = await text('#run .k-error');
    const theirRefusal = cli(path.join(marked, 'mark.svg'), '--small-logo', path.join(marked, 'photo.png'), '--dry-run').stderr.trim();
    if (!refusal || !theirRefusal.includes(refusal)) problems.push('a mark that cannot be used should be refused as the command line refuses it: ' + JSON.stringify([refusal, theirRefusal]));
    await js(`document.getElementById('again').click()`);

    // The longer lines, at the smallest window: every setting stays whole above the button, and the
    // done card's notes are reached without anything else scrolling.
    const tight = folder('tight', { 'pale.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" fill="#ffffff"/></svg>', 'evil.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><script>alert(1)</script></svg>', 'small.png': helpers.discPng(64, [0, 0, 255]) });
    const faults = path.join(base, 'faults.json');
    fs.writeFileSync(faults, JSON.stringify({ targets: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `t${n}`, file: `t${n}.png`, format: 'png', size: 2 })) }));
    fs.rmSync(path.join(tight, 'small.png'));
    const mark = path.join(base, 'small.png');
    fs.writeFileSync(mark, helpers.discPng(64, [0, 0, 255]));
    await drop([tight]);
    await until(`document.getElementById('start').classList.contains('landed')`, 5000);
    const opened = win.getContentSize();
    const least = [main.WINDOW_OPTIONS.minWidth, main.WINDOW_OPTIONS.minHeight];
    const measure = async (what, tab) => {
      await js(`document.getElementById('side-tabs-${tab}').click()`);
      await wait(250);
      const at = await js(`(() => { const shown = (n) => n.getBoundingClientRect().height > 0; const last = Math.max(0, ...[...document.querySelectorAll('#panel-${tab} *')].filter(shown).map((n) => n.getBoundingClientRect().bottom)); const foot = [...document.querySelectorAll('#foot > *')].filter(shown)[0].getBoundingClientRect().top; const go = document.getElementById('go').getBoundingClientRect(); return { gap: Math.round(foot - last), go: go.top >= 0 && go.bottom <= innerHeight, page: document.scrollingElement.scrollHeight - innerHeight }; })()`);
      if (process.env.JUSTICONS_GAPS) console.log(`${what}: ${JSON.stringify(at)}`);
      if (at.gap < 0 || !at.go || at.page > 2) problems.push(`at the smallest window, ${what} does not fit: ${JSON.stringify(at)}`);
      if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `small-${what.replace(/\W+/g, '-')}.png`), (await win.webContents.capturePage()).toPNG()); }
    };
    const tightOpen = dialog.showOpenDialog;
    try {
      win.setContentSize(...least);
      await wait(400);
      await js(`(() => { document.getElementById('preset-reset').click(); const s = document.getElementById('sheet'); if (s.checked) s.click(); })()`);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [mark] });
      await js(`document.getElementById('side-tabs-look').click(); document.getElementById('small-on').click()`);
      await until(`document.getElementById('small-name').textContent === 'small.png'`, 5000);
      await measure('the simpler mark with a logo left out', 'look');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [faults] });
      await js(`document.getElementById('preset-load').click()`);
      await until(`!document.getElementById('preset-error').hidden`, 5000);
      await measure('a preset with seven faults', 'yours');
      await js(`document.getElementById('preset-reset').click(); document.getElementById('go').click()`);
      await until(`document.getElementById('run').dataset.state === 'done'`, 60000);
      await measure('the done card with the pale note', 'browser');
      // Scrolled into the middle of the window, the note is what is there: not under the card or the footer.
      const note = await js(`(() => { const n = document.querySelector('#done-notes li'); if (!n) return null; n.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = n.getBoundingClientRect(); const at = (y) => { const e = document.elementFromPoint(r.left + r.width / 2, y); return !!e && n.contains(e); }; return { seen: at(r.top + 2) && at(r.bottom - 2), clipped: n.scrollWidth - n.clientWidth, top: Math.round(r.top), bottom: Math.round(r.bottom) }; })()`);
      if (!note || !note.seen || note.clipped > 2) problems.push('at the smallest window, the pale note is not whole in view: ' + JSON.stringify(note));
      await wait(300);
      if (shots) fs.writeFileSync(path.join(shots, 'small-done-note.png'), (await win.webContents.capturePage()).toPNG());
      win.setContentSize(1280, 800);
      await wait(500);
      if (shots) fs.writeFileSync(path.join(shots, 'done-note-1280x800.png'), (await win.webContents.capturePage()).toPNG());
    } finally { dialog.showOpenDialog = tightOpen; win.setContentSize(...opened); }
    await js(`document.getElementById('again').click()`);

    // An unsafe SVG shows as a tile marked not usable, with the reason, and cannot be chosen.
    const mixed = folder('mixed', { 'good.png': helpers.discPng(256), 'also.svg': PICKER_SVGS['bolt.svg'], 'evil.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><script>alert(1)</script><rect width="8" height="8"/></svg>' });
    await drop([mixed]);
    await until(`!document.getElementById('picker').hidden`);
    got = await tiles();
    const evil = got.find((x) => x.name === 'evil.svg') || {};
    if (got.length !== 3 || !evil.off || evil.sub !== 'Cannot be used' || !/was not read/.test(evil.why)) problems.push('picker: an unsafe SVG should show as not usable, with its reason: ' + JSON.stringify(got));
    await click('evil.svg');
    await js(`document.getElementById('picker-all').click()`);
    if ((await tiles()).map((x) => x.on).join() !== 'true,null,true'.replace('null', 'null') && (await tiles()).filter((x) => x.on === 'true').length !== 2) problems.push('picker: Select all should take only the usable ones: ' + JSON.stringify(await tiles()));
    if (await text('#picker-count') !== '2 logos chosen') problems.push('picker: the unusable one should not count: ' + await text('#picker-count'));
    await js(`document.getElementById('picker-back').click()`);

    // A folder with no logo says so plainly, under the drop zone.
    const none = folder('none', { 'notes.txt': 'x', 'photo.jpg': 'x' });
    await drop([none]);
    await until(`document.querySelector('#start .k-error').textContent !== ''`);
    const noneSaid = await text('#start .k-error');
    if (!/^There is no logo in that folder\./.test(noneSaid) || await visible('#picker')) problems.push('picker: a folder with no logo should say so plainly: ' + noneSaid);

    // The picture for the show: five logos, some SVG, some PNG, one chosen.
    if (shots) {
      const five = folder('show', { 'leaf.svg': PICKER_SVGS['leaf.svg'], 'wave.svg': PICKER_SVGS['wave.svg'], 'bolt.svg': PICKER_SVGS['bolt.svg'], 'ring.png': helpers.discPng(1024, [0xe0, 0x5d, 0x3a]), 'tile.png': helpers.tilePng(512, { rgb: [0x6a, 0x4c, 0x93] }) });
      await drop([five]);
      await until(`!document.getElementById('picker').hidden`);
      await until(`[...document.querySelectorAll('#picker-tiles img')].every((i) => i.complete)`, 50);
      await click('leaf.svg');
      await shot('01-picker.png');
    }
  } catch (err) {
    problems.push('picker: ' + (err && err.stack || err));
  } finally {
    sw.START_TAKES_FOLDER = true;
    try { cdp.detach(); } catch (e) { /* already detached */ }
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/* --- what the red-team round found, driven in the window ------------------ */

async function checkRedTeam(win) {
  const { dialog } = require('electron');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justicons-rt-')));
  const js = (code) => runInPage(win, code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (code, ms = 8000) => { for (let n = 0; n < ms / 100; n++) { if (await js(code).catch(() => false)) return true; await wait(100); } return false; };
  const load = async (file) => { main.allowMedia([file]); await js(`lookAt([${JSON.stringify(file)}])`); await until(`logo && logo.path === ${JSON.stringify(file)}`); await wait(200); };
  try {
    await win.loadFile(path.join(RENDERER, 'index.html'));
    await wait(700);

    // A small PNG is warned about before saving; a one-colour square has no edge colour, and the window says which colour is used.
    const small = path.join(base, 'small.png');
    fs.writeFileSync(small, solidPng(300, [35, 64, 94, 255]));
    await load(small);
    const notes = await js(`document.getElementById('logo-notes').textContent`);
    if (!/small for a PNG/.test(notes)) problems.push('red team: a PNG under 512 pixels got no warning before saving: ' + notes);
    const edge = await js(`(() => { const n = document.getElementById('edge-note'); return { shown: !n.hidden, text: n.textContent }; })()`);
    if (!edge.shown || !/No edge colour in this logo, so #[0-9a-f]{6} is used/.test(edge.text)) problems.push('red team: no word that the logo has no edge colour: ' + JSON.stringify(edge));
    await js(`document.querySelector('#background .k-swatch').click()`);
    if (await js(`!document.getElementById('edge-note').hidden`)) problems.push('red team: the edge note stays up once a colour is picked');
    await js(`document.getElementById('use-edge').click()`);   // back to the logo's edge
    if (await js(`document.getElementById('edge-note').hidden`)) problems.push('red team: the edge note did not come back with the logo\'s edge switched on');

    // A logo with nothing in it that can be seen.
    const blank = path.join(base, 'blank.png');
    fs.writeFileSync(blank, solidPng(600, [0, 0, 0, 0]));
    await load(blank);
    if (!/Nothing in this logo can be seen/.test(await js(`document.getElementById('logo-notes').textContent`))) problems.push('red team: a fully clear logo got no warning before saving');

    // A logo with a tile edge: no edge note. The app icon rows say which is Windows and which Mac, and follow "finished icon".
    const logo = path.join(base, 'Tile.svg');
    fs.writeFileSync(logo, LOGO_SVG);
    await load(logo);
    if (await js(`!document.getElementById('edge-note').hidden`)) problems.push('red team: the edge note shows for a logo that has an edge colour');
    const rowText = (id) => js(`(document.querySelector('#choices .t-row[data-id=${JSON.stringify(id)}] .t-note') || {}).textContent`);
    const ico = await rowText('app-ico');
    const icns = await rowText('app-icns');
    if (!/for Windows/.test(ico) || /for Mac/.test(ico)) problems.push('red team: the app.ico row does not say it is for Windows: ' + ico);
    if (!/for Mac/.test(icns) || /for Windows/.test(icns)) problems.push('red team: the app.icns row does not say it is for Mac: ' + icns);
    if (!/rounded/.test(await rowText('icon-maskable-512') + await rowText('app-icon-1024'))) problems.push('red team: no row says rounded before the finished icon box is ticked');
    await js(`document.getElementById('as-is').click()`);
    for (const id of ['app-icon-1024', 'icon-maskable-512', 'apple-touch-icon', 'app-icns']) {
      const row = await rowText(id);
      if (/rounded|circle|% clear/.test(row) || !/square, no margin/.test(row)) problems.push(`red team: with the finished icon box ticked, ${id} says "${row}"`);
    }
    const tip = await js(`document.querySelector('#as-is').closest('label').querySelector('span').title`);
    if (!/Apple touch and maskable icons keep a solid background/.test(tip)) problems.push('red team: the finished icon tooltip does not say the touch and maskable icons stay solid: ' + tip);
    await js(`document.getElementById('as-is').click()`);
    if (/square, no margin/.test(await rowText('app-icon-1024'))) problems.push('red team: the rows stay "square, no margin" after the box is unticked');

    // The own-target dialog with ICNS picked.
    await js(`document.getElementById('own-open').click()`);
    await js(`document.querySelector('#t-format button[data-value="icns"]').click()`);
    const own = await js(`({ note: !document.getElementById('t-icns-note').hidden, text: document.getElementById('t-icns-note').textContent, place: document.getElementById('t-file').placeholder })`);
    if (!own.note || !/every size from 16 to 1024/.test(own.text) || !/\.icns$/.test(own.place)) problems.push('red team: the ICNS form has no note or no .icns placeholder: ' + JSON.stringify(own));
    await js(`document.querySelector('#t-format button[data-value="png"]').click()`);
    if (await js(`!document.getElementById('t-icns-note').hidden`)) problems.push('red team: the ICNS note stays after another format is picked');
    await js(`document.getElementById('own').close()`);

    // Make the app icons: the .icns tile shows a picture, every tile has a fallback, and Save is there at rest.
    for (const id of ['app-ico', 'app-icns']) await js(`document.querySelector('#choices .t-row[data-id=${JSON.stringify(id)}] input').click()`);
    await js(`document.getElementById('go').click()`);
    if (!(await until(`document.getElementById('run').dataset.state === 'done'`, 40000))) problems.push('red team: the icons were not made');
    await until(`[...document.querySelectorAll('#sheet-view img')].every((i) => i.complete)`, 5000);
    const tiles = await js(`(() => { const t = document.querySelector('#sheet-view .pv-item[data-id="app-icns"]'); const img = t && t.querySelector('img'); return { img: !!img, ok: !!img && img.naturalWidth > 0, broken: document.querySelectorAll('#sheet-view .pv-broken').length }; })()`);
    if (!tiles.img || !tiles.ok) problems.push('red team: the app.icns tile is not a picture: ' + JSON.stringify(tiles));
    const save = await js(`(() => { const b = document.querySelector('#sheet-view .pv-item[data-id="app-ico"] .pv-save'); const c = getComputedStyle(b); return { shown: Number(c.opacity) === 1 && b.getClientRects().length > 0, ghost: b.classList.contains('btn-ghost'), pos: c.position }; })()`);
    if (!save.shown || save.ghost) problems.push('red team: the per-icon Save is not plainly there at rest: ' + JSON.stringify(save));
    // A picture that will not draw is a plain tile, not a broken image.
    await js(`(() => { const i = document.querySelector('#sheet-view .pv-item[data-id="app-ico"] img'); i.src = 'justicons-media://file/?p=%2Fnot-a-file'; })()`);
    if (!(await until(`document.querySelectorAll('#sheet-view .pv-broken').length === 1`, 5000))) problems.push('red team: a picture that failed to load was left as a broken image');
    // Saved on its own: the folder is said too.
    const one = path.join(base, 'own-app.ico');
    const realSave = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: one });
    try {
      await js(`document.querySelector('#sheet-view .pv-item[data-id="app-icns"] .pv-save').click()`);
      await until(`/^Saved /.test(document.getElementById('results-say').textContent)`, 8000);
    } finally { dialog.showSaveDialog = realSave; }
    const said = await js(`document.getElementById('results-say').textContent`);
    if (said !== `Saved ${path.basename(one)} in ${path.basename(base)}.`) problems.push('red team: the save line does not name the file and the folder: ' + said);
  } catch (err) {
    problems.push('red team: ' + err.message);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/* --- the window --------------------------------------------------------- */

app.whenReady().then(async () => {
  main.serveMedia();

  checkWindowOptions();
  checkBackgroundMatchesPalette();
  checkPolicy();
  await checkMediaScheme();

  const win = new BrowserWindow({
    ...main.WINDOW_OPTIONS,
    show: false,
    webPreferences: { ...main.WINDOW_OPTIONS.webPreferences, offscreen: true },
  });
  // The kit's frame, as main gives every window (the kit check makes sure it does).
  dress(win);

  if (win.getBackgroundColor().toLowerCase() !== '#12131a') {
    problems.push(`the window came up ${win.getBackgroundColor()}, not #12131a`);
  }

  // Electron 35 moved the details onto the event. Read either shape, so this
  // keeps working across an upgrade rather than silently catching nothing.
  win.webContents.on('console-message', (...received) => {
    const first = received[0];
    const detail = first && typeof first === 'object' && 'level' in first
      ? first
      : { level: received[1], message: received[2] };
    const level = String(detail.level);
    // A blocked resource is reported here and nowhere else, so a policy that
    // refuses its own stylesheet looks like a page that simply came up wrong.
    if (/Content Security Policy/i.test(String(detail.message))) {
      problems.push('the policy blocked something the page needs: ' + detail.message);
    } else if (level === 'error' || level === 'warning' || Number(level) >= 2) {
      problems.push('console: ' + detail.message + (detail.sourceId ? ' (' + String(detail.sourceId).split('/').pop() + ':' + detail.lineNumber + ')' : ''));
    }
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    problems.push(`the page's process went away: ${details && details.reason} (exit ${details && details.exitCode})`);
  });
  win.webContents.on('did-start-navigation', (_e, url, inPlace, isMain) => {
    if (isMain && process.env.WINDOW_TEST_TRACE) console.log('navigation to', url);
  });
  win.webContents.on('preload-error', (_e, file, err) => {
    problems.push(`preload ${file}: ${err.message}`);
  });
  win.webContents.on('did-fail-load', (_e, code, why) => {
    problems.push(`the page did not load: ${why} (${code})`);
  });

  await win.loadFile(path.join(RENDERER, 'index.html'));
  await new Promise((r) => setTimeout(r, 1200));

  const checks = await win.webContents.executeJavaScript(`(() => {
    const bridge = window[${JSON.stringify('justicons')}] || {};
    const site = document.getElementById('site');
    const licences = document.getElementById('licences');
    return {
      bridgeIsThere: typeof window[${JSON.stringify('justicons')}] === 'object' && window[${JSON.stringify('justicons')}] !== null,
      missing: ${JSON.stringify(BRIDGE)}.filter((k) => k !== 'turn' && typeof bridge[k] !== 'function'),
      extra: Object.keys(bridge).filter((k) => !${JSON.stringify(BRIDGE)}.includes(k) && !${JSON.stringify(BRIDGE_VALUES)}.includes(k)),
      turnBridge: bridge.turn && Object.keys(bridge.turn).sort().join(',') + ':' + Object.values(bridge.turn).every((f) => typeof f === 'function'),
      valuesOk: typeof bridge.version === 'string',
      version: bridge.version,
      mediaUrl: typeof bridge.fileUrl === 'function' ? bridge.fileUrl('/tmp/a b.mp4') : null,
      node: typeof window.require + '/' + typeof window.process,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      radius: getComputedStyle(document.documentElement).getPropertyValue('--radius').trim(),
      titlebar: (() => {
        const t = document.querySelector('.titlebar');
        const n = t && t.querySelector('.k-titlebar-name');
        return t ? { h: t.offsetHeight, name: n ? n.textContent : null, title: document.title } : { h: null, name: null, title: document.title };
      })(),
      inlineStyles: document.querySelectorAll('[style]').length,
      hasFooter: !!document.querySelector('footer'),
      siteText: site ? site.innerText.replace(/\\s+/g, ' ').trim() : null,
      licencesText: licences ? licences.innerText.replace(/\\s+/g, ' ').trim() : null,
      licencesFirst: (() => {
        // The licences lead the left place, which the language shares.
        const kids = [...document.querySelectorAll('footer > *')].map((n) => n.id || n.className);
        const left = document.querySelector('footer > .k-footer-start');
        return kids.join(',') === 'k-footer-start,k-footer-promise,site' && !!left && !!left.firstElementChild && left.firstElementChild.id === 'licences';
      })(),
      // The language button is there only when there is a choice to make: with
      // English alone it is absent.
      offered: window.Kit.offered().map(([code]) => code),
      languageButton: !!document.getElementById('language'),
      promise: (document.querySelector('footer .k-footer-promise') || {}).textContent,
      inFooter: !!(site && site.closest('footer')) && !!(licences && licences.closest('footer')),
      title: document.title,
    };
  })()`);

  if (!checks.bridgeIsThere) problems.push('the preload did not expose window.justicons at all');
  if (checks.missing.length) problems.push('the bridge is missing: ' + checks.missing.join(', '));
  if (checks.turnBridge !== 'answer,current,onTurn:true') problems.push('the bridge\'s turn is not answer, current and onTurn: ' + checks.turnBridge);
  if (checks.extra.length) problems.push('the bridge exposes more than it promised: ' + checks.extra.join(', '));
  if (checks.node !== 'undefined/undefined') problems.push('node leaked into the page: ' + checks.node);
  if (!/^justicons-media:\/\//.test(String(checks.mediaUrl))) {
    problems.push('fileUrl does not return a media scheme URL: ' + checks.mediaUrl);
  }
  if (String(checks.mediaUrl).includes(' ')) problems.push('fileUrl left a space unencoded, so paths with spaces will not open');

  // A stylesheet that did not apply is the usual sign of a policy blocking
  // its own assets, so this reads a computed value rather than looking for
  // the tag, which would be there either way.
  if (checks.bodyBackground === 'rgba(0, 0, 0, 0)') {
    problems.push('the stylesheet did not apply, check the Content Security Policy');
  }
  if (!checks.accent) problems.push('--accent is not set, so the house palette is not loaded');
  if (!checks.radius) problems.push('--radius is not set, so the house palette is not loaded');
  // The title strip: under the traffic lights on a Mac; on Windows and Linux
  // the app's own dark title bar, the system buttons' height, with the
  // window's name in it (the kit's frame, decided 2026-11-20).
  if (checks.titlebar.h !== (process.platform === 'darwin' ? 28 : 32)) {
    problems.push(`the title strip on ${process.platform} is ${checks.titlebar.h}px high`);
  }
  if (process.platform === 'darwin' ? checks.titlebar.name !== null : (!checks.titlebar.title || checks.titlebar.name !== checks.titlebar.title)) {
    problems.push(`the title bar's name on ${process.platform}: ${JSON.stringify(checks.titlebar)}`);
  }
  if (checks.inlineStyles) {
    problems.push(`${checks.inlineStyles} style attributes in the page, which the policy blocks. Put them in the stylesheet`);
  }

  if (!checks.hasFooter) problems.push('there is no footer, and the footer is not optional');
  if (!checks.inFooter) problems.push('the two footer controls are not in the footer');
  if (!/^Powered by PonderDev$/.test(String(checks.siteText))) {
    problems.push('the PonderDev credit is wrong or missing: ' + checks.siteText);
  }
  if (!/^Licences and credits$/.test(String(checks.licencesText))) {
    problems.push('the licences control is wrong or missing: ' + checks.licencesText);
  }
  // The kit's footer (decided 2026-11-20): the licences on the left, the
  // promise in the middle and the credit on the right.
  if (!checks.licencesFirst) problems.push('the footer is the licences, then the promise, then the credit: the order is wrong');
  if (checks.promise !== 'Nothing is uploaded, and your originals are never touched.') problems.push('the footer promise is wrong: ' + checks.promise);
  if (!checks.valuesOk) problems.push(`the bridge's version should be a string: ${checks.version}`);
  if (checks.languageButton !== (checks.offered.length > 1)) problems.push(`the language button should show only when more than one language is offered: ${checks.offered.join(', ')} / ${checks.languageButton}`);
  // The main side answers the language it is told (kit/lang.cjs through the bridge).
  const told = await win.webContents.executeJavaScript(`window.justicons.language('en')`);
  if (told !== 'en') problems.push('main did not take the window\'s language: ' + told);

  await checkTheWindow(win);
  await checkRedTeam(win);
  await checkPicker(win);
  await checkYourTurn(win);
  await checkLanguageSwitch(win);


  if (shot) fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());

  console.log(problems.length
    ? 'PROBLEMS:\n  ' + problems.join('\n  ')
    : 'window ok: ' + JSON.stringify(checks));
  app.exit(problems.length ? 1 : 0);
}).catch(giveUp);
