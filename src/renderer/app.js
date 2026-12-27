'use strict';

/*
 * The interface, and nothing that decides anything.
 *
 * What a target is, what a run would write and whether a preset is valid are
 * all answered by src/plan.js, loaded here as a plain script as well as being
 * required by the engine and the command line. The line above the main button
 * and the drawing of the quick preview come from the same planning the run
 * uses, so they cannot disagree with what is written.
 *
 * The start screen, the drag veil, the run part and the footer come from the
 * kit (kit/kit.js). This file fills them with Just Icons's words and adds the
 * list of targets, the form for a target of your own, the quick preview and
 * the picture of what was made.
 *
 * The bridge is window.justicons, exposed by src/preload.cjs. There is no node
 * here, no require, no fetch.
 */

const api = window.justicons;
const plan = window.justiconsPlan;
const switches = window.justiconsSwitches;

// Every word this window says goes through the kit's language (Kit.t and
// Kit.tn); plan and the engine's sentences come through the same words, and
// counts are said through tn, which picks the language's own plural form.
plan.useWords(Kit);
const { t, tn } = Kit;

const el = (id) => document.getElementById(id);

/* --- state -------------------------------------------------------------- */

let logo = null;        // what main said about the logo shown now (one of the chosen)
let chosen = [];        // every logo chosen, in order: one, or several from a folder (logo is chosen[shown])
let shown = 0;          // which of the chosen the quick drawing shows
let source = null;      // { folder, name } when the logos came out of a folder, for choosing others again
let listing = null;     // the folder the picker shows
let picks = new Set();  // the paths ticked in the picker
let pickerFrom = 'start';
let preset = null;      // the targets as they stand now: a copy, edited here
let builtin = null;     // the built-in targets, for putting things back
let presetName = '';    // the file the targets were loaded from, if any
let small = null;       // { path, name } of the simpler mark, if chosen
let editing = null;     // id of the target the form is changing, or null
let finished = null;    // what main said about what it just wrote
let busy = false;
let stopped = false;
let exact = null;       // the exact pictures of the ticked targets, when switch 1 asks for them
let exactTimer = null;
let showFinished = false; // the pane shows the written files until the targets change
let exactTurn = 0;      // which request the window is waiting on, so a late answer is dropped

// openGroups: "Show every group open" (switch 3 as a setting). sheet: write the preview sheet too.
const settings = Kit.store('justicons', { sheet: true, carry: {} });   // carry: across a language switch, once

// The language first, before anything shows a word: main is told it (so its
// pickers follow), a wrong translation opens this tool's issue page, and
// picking another language reloads the window through main. keep is told
// just before, so what is on screen (the logo, the targets, a finished
// result) is put back in the new language.
Kit.languages({ tell: api.language, mistake: api.translationMistake, busy: () => busy, reload: api.reloadWindow, keep: () => keepForSwitch() });

const LIGHT = '#ffffff';
const DARK = '#0c0d12';
const clone = (x) => JSON.parse(JSON.stringify(x));

/* --- the parts ---------------------------------------------------------- */

const start = Kit.start(el('start'), {
  name: 'Just Icons',
  version: api.version,
  line: t('Turn one logo into every icon a site or app needs.'),
  icon: 'photo',
  // The drop line always says a folder can be dropped (the kit's folders check reads it as written); the line
  // under it, the veil and the folder button follow START_TAKES_FOLDER.
  say: t('Drop your logo, or a folder of logos, here'),
  choose: t('Choose a logo'),
  takes: switches.START_TAKES_FOLDER
    ? t('An SVG, or a PNG of 512 pixels or more, or a folder of them. Each logo gets its own icons, made beside it.')
    : t('An SVG, or a PNG of 512 pixels or more. One logo; the icons are made beside it.'),
  onChoose: async () => { if (!busy) lookAt(await api.pickLogo()); },
});
start.buttons.choose.id = 'choose-logo';
if (switches.START_TAKES_FOLDER) {
  // A folder of logos is chosen here as well as dropped.
  const folderButton = document.createElement('button');
  folderButton.type = 'button';
  folderButton.className = 'btn btn-ghost';
  folderButton.id = 'choose-folder';
  folderButton.textContent = t('Choose a folder of logos');
  folderButton.addEventListener('click', async () => { if (!busy) lookAt(await api.pickFolder()); });
  start.buttons.choose.after(folderButton);
}
// Opened by a flow for one step: the logo handed in takes the dropped-file path, a bar says where
// this is, and Done and Skip answer (the kit's turn part). Outside a flow it does nothing.
let madeAny = false;     // something was made in this flow turn, so Done may be pressed (when no make is running)
const belt = Kit.turn({ bridge: api.turn, onFiles: (paths) => { madeAny = false; lookAt(paths); } });
start.buttons.change.id = 'change';

// The Icons -> Peek hint. Kit.FAMILY lists the released tools; Just Peek is added here
// until the kit's list carries it (the kit's own opener does not yet know its page either).
if (!Kit.FAMILY.justpeek) Kit.FAMILY.justpeek = 'Just Peek';
const familyHint = Kit.hint(el('family-hint'), { open: (id) => api.openSibling(id) });

const run = Kit.run(el('run'), {
  onCancel: () => cancel(),
  onReveal: () => { if (finished) api.revealFile(finished.folder); },
  onAgain: () => again(),
  onRetry: () => make(),
  onState: () => notes(),
});
run.buttons.cancel.id = 'cancel';
run.buttons.reveal.id = 'reveal';
run.buttons.again.id = 'again';
run.buttons.retry.id = 'retry';

const veilSay = () => (switches.START_TAKES_FOLDER ? t('Drop a logo, an SVG or a PNG, or a folder of logos') : t('Drop a logo, an SVG or a PNG'));
const veil = Kit.veil({
  say: veilSay(),
  icon: 'photo',
  when: () => !busy,
  onDrop: async (files) => {
    try {
      await lookAt(await api.admitDropped([...files]));
    } catch (err) {
      start.error(plainError(err) || t('Something went wrong.'));
    }
  },
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

Kit.footer(document.querySelector('footer'), {
  onSite: () => api.openSite(),
  onLicences: () => api.openLicences(),
});

Kit.icons();

function plainError(err) {
  const text = String((err && err.message) || err || '');
  return text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
}

function inView(node = el('run')) {
  node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

const runState = () => el('run').dataset.state;

/* --- choosing the logo -------------------------------------------------- */

async function lookAt(paths) {
  if (busy || !paths || !paths.length) return;
  try {
    const seen = await api.lookAt(paths);
    takeLook(seen);
  } catch (err) {
    again();
    start.error(plainError(err) || t('Something went wrong.'));
  }
}

// What main said about what was chosen: one logo, a folder to pick from, the logos that were picked, or why not.
function takeLook(seen) {
  if (seen.mode === 'logo') { source = null; showChosen([seen], seen); }
  else if (seen.mode === 'logos') {
    source = seen.source ? { folder: seen.source, name: seen.sourceName } : source;
    showChosen(seen.logos, seen);
  } else if (seen.mode === 'folder') showPicker(seen);
  else if (seen.mode === 'broken') { if (!el('picker').hidden) pickerError(seen.message); else { again(); start.error(seen.message); } }
}

function showLogo(seen) { showChosen([seen], seen); }

/** One logo, or several, taken: the workspace shows the first, and the targets are the same for all. */
function showChosen(list, seen) {
  const sameLogo = logo && logo.path === list[0].path;
  chosen = list;
  shown = 0;
  logo = chosen[0];
  finished = null;
  run.reset();
  start.error('');
  familyHint.clear();
  exact = null;
  el('done-notes').replaceChildren();

  // A new logo keeps the targets and the colours already set up, so a
  // preset loaded or edited for this session carries on to the next logo.
  if (!preset) {
    builtin = clone(seen.preset);
    preset = clone(seen.preset);
    fillSite();
  }
  showNames();
  if (!sameLogo) { small = null; syncSmall(); }

  landed();
  const lines = logoLines();
  if (seen.extra > 0) lines.push(tn(seen.extra, '{n} other file dropped with it and ignored. Just Icons takes one logo at a time.', '{n} other files dropped with it and ignored. Just Icons takes one logo at a time.'));
  for (const left of seen.left || []) lines.push(t('{name} was left out: {reason}', { name: left.name, reason: left.message }));
  fillNotes(el('logo-notes'), lines, 'info');
  stepper();
  workspace(true);
  renderAll();
  renderEdgeNote();
  el('go').disabled = false;
}

// The card on the start screen: the one logo, or how many from the folder.
function landed() {
  if (chosen.length === 1) {
    start.landed({
      name: logo.name,
      icon: 'photo',
      facts: logo.kind === 'png'
        ? t('{kind}, {width} by {height}', { kind: logo.kind.toUpperCase(), width: logo.width, height: logo.height })
        : t('{kind}, {width} by {height} (drawn at any size)', { kind: logo.kind.toUpperCase(), width: logo.width, height: logo.height }),
    });
  } else {
    start.landed({
      name: tn(chosen.length, '{n} logo chosen', '{n} logos chosen'),
      icon: 'photo',
      facts: chosen.map((c) => c.name).join(', '),
    });
  }
  const from = el('picked-from');
  from.hidden = !source;
  el('picked-from-say').textContent = source ? t('From the folder {name}.', { name: source.name }) : '';
}

// The warnings of the logo shown, as the lines under the targets.
function logoLines() {
  return logo.warnings.map((w) => { const d = String(w.detail || w); return d.charAt(0).toUpperCase() + d.slice(1); });
}

/* --- several logos: stepping through them ------------------------------------ */

function stepper() {
  // While a finished result is on screen it shows every logo, so there is nothing to step through.
  const on = chosen.length > 1 && !showFinished;
  el('logo-step').hidden = !on;
  if (!on) return;
  el('step-name').textContent = t('{name} ({n} of {total})', { name: logo.name, n: shown + 1, total: chosen.length });
  el('step-prev').disabled = shown === 0;
  el('step-next').disabled = shown === chosen.length - 1;
}
function stepTo(i) {
  if (busy || i < 0 || i >= chosen.length || i === shown) return;
  shown = i;
  logo = chosen[i];
  showNames();
  exact = null;
  fillNotes(el('logo-notes'), logoLines(), 'info');
  stepper();
  renderAll();
  renderEdgeNote();
}
{ // the kit has a right chevron only: mirror its drawing for the previous logo
  const back = Kit.icon('chevron-right');
  for (const part of back.children) part.setAttribute('transform', 'matrix(-1 0 0 1 24 0)');
  el('step-prev').append(back);
}
el('step-next').append(Kit.icon('chevron-right'));
el('step-prev').addEventListener('click', () => stepTo(shown - 1));
el('step-next').addEventListener('click', () => stepTo(shown + 1));

/* --- the picker: a folder of logos -------------------------------------------- */

function setStage(stage) {
  const studio = el('studio');
  studio.classList.toggle('picking', stage === 'picking');
  el('picker').hidden = stage !== 'picking';
}

const usableOf = () => listing.logos.filter((l) => l.ok);

function showPicker(found, { keep = [] } = {}) {
  pickerFrom = chosen.length ? 'work' : 'start';
  listing = found;
  picks = new Set(keep.filter((p) => found.logos.some((l) => l.ok && l.path === p)));
  start.error('');
  el('picker-error').hidden = true;
  el('picker-title').textContent = found.name;
  const usable = usableOf().length;
  let say = !usable
    ? t('None of the logos in this folder can be used.')
    : tn(usable, '{n} logo in this folder. Choose the ones to make icons from.', '{n} logos in this folder. Choose the ones to make icons from.');
  if (found.more) say += ' ' + t('Only the first {n} are shown.', { n: found.logos.length });
  el('picker-say').textContent = say;
  buildTiles();
  syncPicker();
  setStage('picking');
  const first = el('picker-tiles').querySelector('.k-tile[tabindex="0"]');
  if (first) first.focus({ preventScroll: true });
}

function pickerError(message) {
  el('picker-error').textContent = message;
  el('picker-error').hidden = false;
}

function buildTiles() {
  const list = el('picker-tiles');
  list.replaceChildren();
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-multiselectable', 'true');
  list.setAttribute('aria-label', t('Logos in this folder'));
  let stopSet = false;
  for (const l of listing.logos) {
    const li = document.createElement('li');
    li.className = 'k-tile ic-tile' + (l.ok ? '' : ' unusable');
    li.setAttribute('role', 'option');
    li.dataset.path = l.path;
    li.dataset.name = l.name;
    li.title = l.ok ? l.name : l.name + ': ' + l.reason;
    const pic = document.createElement('div');
    pic.className = 'k-tile-pic';
    const img = document.createElement('img');
    img.alt = '';
    img.className = 'ic-logo';
    img.draggable = false;
    img.src = api.fileUrl(l.path);
    img.addEventListener('error', () => { img.replaceWith(Kit.icon('photo')); });
    pic.append(img);
    if (l.ok) {
      const badge = document.createElement('span');
      badge.className = 'k-tile-badge';
      badge.textContent = l.kind.toUpperCase();
      pic.append(badge);
      const mark = document.createElement('span');
      mark.className = 'ic-pick';
      mark.append(Kit.icon('check'));
      pic.append(mark);
    }
    const name = document.createElement('p');
    name.className = 'k-tile-caption';
    name.textContent = l.name;
    li.append(pic, name);
    if (l.ok) {
      const sub = document.createElement('p');
      sub.className = 'k-tile-note ic-sub';
      sub.textContent = t('{kind}, {width} by {height}', { kind: l.kind.toUpperCase(), width: l.width, height: l.height });
      li.append(sub);
      li.setAttribute('aria-selected', 'false');
      li.tabIndex = stopSet ? -1 : 0;
      stopSet = true;
    } else {
      const sub = document.createElement('p');
      sub.className = 'k-tile-note ic-sub';
      sub.textContent = t('Cannot be used');
      const why = document.createElement('p');
      why.className = 'k-tile-note ic-why';
      why.textContent = l.reason;
      li.setAttribute('aria-disabled', 'true');
      li.append(sub, why);
    }
    list.append(li);
  }
}

function syncPicker() {
  const tiles = [...el('picker-tiles').querySelectorAll('.k-tile:not(.unusable)')];
  for (const li of tiles) li.setAttribute('aria-selected', String(picks.has(li.dataset.path)));
  const n = picks.size;
  el('picker-count').textContent = n ? tn(n, '{n} logo chosen', '{n} logos chosen') : t('None chosen yet');
  const go = el('picker-go');
  go.disabled = !n;
  go.textContent = n ? tn(n, 'Use this logo', 'Use these {n} logos') : t('Use these');
  el('picker-all').disabled = !tiles.length || picks.size === tiles.length;
  el('picker-none').disabled = !n;
}

function togglePick(li, on) {
  if (!li || li.classList.contains('unusable')) return;
  const path = li.dataset.path;
  const want = on === undefined ? !picks.has(path) : on;
  if (want) picks.add(path); else picks.delete(path);
  syncPicker();
}

el('picker-tiles').addEventListener('click', (e) => {
  const li = e.target.closest('.k-tile');
  if (!li || !el('picker-tiles').contains(li)) return;
  togglePick(li);
  if (!li.classList.contains('unusable')) li.focus({ preventScroll: true });
});
el('picker-tiles').addEventListener('keydown', (e) => {
  const li = e.target.closest('.k-tile');
  if (!li || e.target !== li) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); togglePick(li); return; }
  const all = [...el('picker-tiles').querySelectorAll('.k-tile:not(.unusable)')];
  const at = all.indexOf(li);
  if (at < 0) return;
  const cols = Math.max(1, getComputedStyle(el('picker-tiles')).gridTemplateColumns.split(' ').filter(Boolean).length);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + cols, ArrowUp: at - cols, Home: 0, End: all.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  const next = all[Math.min(all.length - 1, Math.max(0, to))];
  if (!next) return;
  for (const x of all) x.tabIndex = x === next ? 0 : -1;
  next.focus();
});
el('picker-all').addEventListener('click', () => { for (const l of usableOf()) picks.add(l.path); syncPicker(); });
el('picker-none').addEventListener('click', () => { picks.clear(); syncPicker(); });
el('picker-back').addEventListener('click', () => {
  if (pickerFrom === 'work' && chosen.length) { setStage('work'); return; }
  again();
});
el('picker-go').addEventListener('click', async () => {
  if (!picks.size || busy) return;
  // In the order the folder lists them, however they were ticked.
  const paths = listing.logos.filter((l) => l.ok && picks.has(l.path)).map((l) => l.path);
  el('picker-error').hidden = true;
  try {
    const seen = await api.lookAtMany(paths);
    if (seen.mode === 'logos') {
      source = { folder: listing.folder, name: listing.name };
      setStage('work');
      showChosen(seen.logos, seen);
    } else pickerError(seen.message);
  } catch (err) {
    pickerError(plainError(err) || t('Something went wrong.'));
  }
});
// "Choose others from the folder": the list again, with what is chosen now ticked.
el('pick-again').addEventListener('click', async () => {
  if (busy || !source) return;
  try {
    const seen = await api.listFolder(source.folder);
    if (seen.mode === 'folder') showPicker(seen, { keep: chosen.map((c) => c.path) });
  } catch (err) {
    fillNotes(el('logo-notes'), [plainError(err) || t('Something went wrong.')], 'info');
  }
});

/** The start screen alone, or the workspace beside it. */
function workspace(on) {
  setStage('work');
  el('studio').classList.toggle('fresh', !on);
  for (const id of ['choices', 'foot', 'results']) el(id).hidden = !on;
}

/** A list of short lines with an icon, built rather than concatenated. */
function fillNotes(list, lines, icon = 'info') {
  list.replaceChildren();
  for (const line of lines) {
    const item = document.createElement('li');
    item.append(Kit.icon(icon), line);
    list.append(item);
  }
  return lines.length;
}

function again() {
  if (busy) return;
  logo = null;
  chosen = [];
  source = null;
  listing = null;
  picks.clear();
  shown = 0;
  setStage('work');
  el('picked-from').hidden = true;
  el('logo-step').hidden = true;
  finished = null;
  stopped = false;
  start.error('');
  run.reset();
  start.reset();
  familyHint.clear();
  exact = null;
  workspace(false);
}

/* --- the colours -------------------------------------------------------- */

const SWATCHES = ['#ffffff', '#000000', '#23405e', '#e8503a', '#2f9e6e'];
let backgroundPicker = null;
let useEdge = true;    // the Apple and Android icons' background is the logo's own edge colour, until a colour is picked
let themePicker = null;
let ownBackground = null;   // the targets' own site background, for when a picked colour is dropped
let shortTyped = false;
let nameTyped = false;
let themePicked = false;

// "Logo's edge" is on and the logo has no edge colour: say which colour the icons that need one get instead.
function renderEdgeNote() {
  const note = el('edge-note');
  const none = useEdge && logo && preset && !logo.edge;
  note.hidden = !none;
  note.textContent = !none ? '' : logo.tile
    ? t('This logo\'s edge has more than one colour, so the edge itself is stretched to fill the icons that need a background.')
    : t('No edge colour in this logo, so {colour} is used; pick a colour.', { colour: preset.site.backgroundColor });
}

// The boxes hold what goes into the files: a blank name shows the logo's own, the one the engine fills in.
function showNames() {
  if (!preset || !logo) return;
  const site = plan.filledSite(preset.site, logo.name);
  el('site-name').value = site.name;
  el('site-short').value = site.shortName;
}

function fillSite() {
  ownBackground = preset.site.backgroundColor;
  backgroundPicker = Kit.swatches(el('background'), SWATCHES, {
    value: preset.site.backgroundColor, custom: true,
    onChange: (v) => { preset.site.backgroundColor = v; setEdge(false); renderAll(); },
  });
  setEdge(useEdge);
  themePicker = Kit.swatches(el('theme'), SWATCHES, {
    value: preset.site.themeColor, custom: true,
    onChange: (v) => { preset.site.themeColor = v; themePicked = true; },
  });
  showNames();
  shortTyped = nameTyped = themePicked = false;
  el('preset-name').textContent = presetName ? t('Loaded from {name}.', { name: presetName }) : t('The built-in targets.');
  renderEdgeNote();
}
// "Logo's edge" and the swatches are one choice: the edge colour, or a colour picked.
function setEdge(on) {
  useEdge = on;
  el('use-edge').setAttribute('aria-pressed', String(on));
  if (backgroundPicker) backgroundPicker.set(on ? null : preset.site.backgroundColor);
  renderEdgeNote();
}
el('use-edge').addEventListener('click', () => { if (useEdge) return; if (preset) preset.site.backgroundColor = ownBackground; setEdge(true); if (preset && logo) renderAll(); });
// The short name is made from the name, as --name does it, until one is typed. A box left blank fills itself
// again when the person moves on, not under their typing.
el('site-name').addEventListener('input', () => {
  if (!preset) return;
  preset.site.name = el('site-name').value;
  nameTyped = !!preset.site.name.trim();
  if (!shortTyped) {
    preset.site.shortName = nameTyped ? plan.shortNameFor(preset.site.name) : '';
    el('site-short').value = plan.filledSite(preset.site, logo ? logo.name : '').shortName;
  }
});
el('site-short').addEventListener('input', () => { shortTyped = !!el('site-short').value.trim(); if (preset) preset.site.shortName = el('site-short').value; });
for (const id of ['site-name', 'site-short']) el(id).addEventListener('change', showNames);

/* --- the simpler mark --------------------------------------------------- */

function syncSmall() {
  el('small-on').checked = !!small;
  el('small-row').hidden = !el('small-on').checked && !small;
  el('small-name').textContent = small ? small.name : '';
}
el('small-on').addEventListener('change', async () => {
  if (el('small-on').checked) {
    el('small-row').hidden = false;
    if (!small) await pickSmall();
    if (!small) el('small-on').checked = false;
  } else {
    small = null;
  }
  syncSmall();
  renderAll();
});
el('small-pick').addEventListener('click', async () => { await pickSmall(); syncSmall(); renderAll(); });
async function pickSmall() {
  const chosen = await api.pickSmallLogo();
  if (chosen) small = chosen;
}

/* --- the choices, in tabs ------------------------------------------------- */

/*
 * Settings never scroll out of sight (kit 1.2.0): a panel that scrolls hides whatever is
 * under the fold, and a tab at least shows there is more. One panel shows at a time; the
 * main button stays under them whichever is open.
 */
const SIDE_TABS = [
  ['browser', t('Browser')], ['phone', t('Phone')], ['app', t('App icon')],
  ['yours', t('Yours')], ['look', t('Colours')], ['site', t('Site')],
];
let sideTab = 'browser';
const sideTabs = Kit.tabs(el('side-tabs'), SIDE_TABS, {
  value: sideTab,
  onChange: (v) => { sideTab = v; },
  panels: Object.fromEntries(SIDE_TABS.map(([v]) => [v, el('panel-' + v)])),
});
function showTab(name) {
  sideTab = SIDE_TABS.some(([v]) => v === name) ? name : 'browser';
  sideTabs.set(sideTab);
}

/* --- the targets -------------------------------------------------------- */

const groupName = (group) => ({
  web: () => t('In the browser tab'),
  apple: () => t('Apple'),
  android: () => t('Android'),
  pwa: () => t('Installable web app'),
  app: () => t('App icon'),
  custom: () => t('Yours'),
}[group] || (() => group))();

function describeTarget(target) {
  // What will really be made: the plan's own reading of the target, with "already a finished icon" applied.
  const look = plan.looks(target, { padding: paddingForAll() });
  const sizes = (target.sizes || [target.size]);
  const what = target.format === 'ico'
    ? t('ICO, {sizes}', { sizes: sizes.join(', ') })
    : target.format === 'icns'
      ? t('ICNS, {first} to {last}', { first: sizes[0], last: sizes[sizes.length - 1] })
      : t('{format}, {width} by {height}', { format: target.format.toUpperCase(), width: target.size, height: target.size });
  const bits = [what];
  // The app icons are two files for two systems: say which is which.
  if (target.group === 'app' && target.format === 'ico') bits.push(t('for Windows'));
  if (target.group === 'app' && target.format === 'icns') bits.push(t('for Mac'));
  if (look.finished) bits.push(t('square, no margin'));
  else {
    if (look.shape === 'circle') bits.push(t('circle'));
    if (look.shape === 'rounded') bits.push(t('rounded'));
    if (look.padding) bits.push(t('{percent}% clear', { percent: Math.round(look.padding * 100) }));
  }
  if (target.purpose === 'maskable') bits.push(t('maskable'));
  if (target.solid) bits.push(t('solid'));
  return bits.join(' · ');
}

/*
 * The targets sit in tabs by where they go, so none of them is under a scroll or a
 * fold: the browser tab's, then the phone's (Apple, the installable web app, Android),
 * then the app icons, then yours (a target of your own, or any group a loaded preset
 * brings that is not one of these).
 */
const TARGET_TABS = { web: 'browser', apple: 'phone', pwa: 'phone', android: 'phone', app: 'app' };
const TARGET_PANELS = ['browser', 'phone', 'app', 'yours'];

function renderTargets() {
  const boxes = Object.fromEntries(TARGET_PANELS.map((name) => [name, el('targets-' + name)]));
  for (const box of Object.values(boxes)) box.replaceChildren();
  const order = [];
  for (const target of preset.targets) if (!order.includes(target.group || 'custom')) order.push(target.group || 'custom');
  for (const group of order) {
    const targets = preset.targets.filter((x) => (x.group || 'custom') === group);
    const section = document.createElement('div');
    section.className = 't-section';
    section.dataset.group = group;
    const h = document.createElement('h4');
    h.className = 't-group';
    h.textContent = groupName(group);
    const list = document.createElement('ul');
    list.className = 't-list';
    for (const target of targets) list.append(targetRow(target));
    section.append(h, list);
    boxes[TARGET_TABS[group] || 'yours'].append(section);
  }
  for (const box of Object.values(boxes)) {
    if (box.querySelector('.t-section')) continue;
    const none = document.createElement('p');
    none.className = 'hint';
    none.textContent = t('No targets here.');
    box.append(none);
  }
}

function targetRow(target) {
  const li = document.createElement('li');
  li.className = 't-row' + (target.enabled === false ? ' off' : '');
  li.dataset.id = target.id;

  const check = document.createElement('label');
  check.className = 'k-check t-pick';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = target.enabled !== false;
  input.setAttribute('aria-label', target.file);
  input.addEventListener('change', () => { showFinished = false; target.enabled = input.checked; li.classList.toggle('off', !input.checked); renderPreview(); renderNote(); wantExact(); });
  const text = document.createElement('span');
  text.className = 't-text';
  const name = document.createElement('span');
  name.className = 't-name';
  name.textContent = target.file;
  const note = document.createElement('span');
  note.className = 't-note';
  note.textContent = describeTarget(target);
  note.title = describeTarget(target);
  text.append(name, note);
  check.append(input, text);

  const actions = document.createElement('span');
  actions.className = 't-actions';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'btn btn-ghost t-edit';
  edit.title = t('Change this target');
  edit.setAttribute('aria-label', t('Change {file}', { file: target.file }));
  edit.append(Kit.icon('pen'));
  edit.addEventListener('click', () => beginEdit(target.id));
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'btn btn-ghost t-remove';
  del.title = t('Take this target out of the list');
  del.setAttribute('aria-label', t('Take {file} off the list', { file: target.file }));
  del.append(Kit.icon('trash'));
  del.addEventListener('click', () => {
    preset.targets = preset.targets.filter((x) => x.id !== target.id);
    if (editing === target.id) endEdit();
    renderAll();
  });
  actions.append(edit, del);
  li.append(check, actions);
  return li;
}

/* --- a target of your own ----------------------------------------------- */

const formatPicker = Kit.segmented(el('t-format'), [['png', 'PNG'], ['ico', 'ICO'], ['icns', 'ICNS'], ['svg', 'SVG']], { value: 'png', onChange: () => syncForm() });
const shapePicker = Kit.segmented(el('t-shape'), [['square', t('Square')], ['rounded', t('Rounded')], ['circle', t('Circle')]], { value: 'square', onChange: () => syncForm() });

function syncForm() {
  const format = formatPicker.get();
  el('t-size-box').hidden = format === 'ico' || format === 'icns';
  el('t-sizes-box').hidden = format !== 'ico';
  el('t-radius-box').hidden = shapePicker.get() !== 'rounded';
  el('t-colour').hidden = el('t-bg').value !== 'colour';
  el('t-icns-note').hidden = format !== 'icns';
  el('t-file').placeholder = { png: 'icon-96.png', ico: 'icon.ico', icns: 'app.icns', svg: 'icon.svg' }[format] || 'icon-96.png';
}
el('t-bg').addEventListener('change', syncForm);

// Changing the format changes the file name's ending as well, so the two never disagree.
el('t-format').addEventListener('click', () => {
  const input = el('t-file');
  if (!input.value) return;
  input.value = input.value.replace(/\.(png|ico|icns|svg)$/i, '') + '.' + formatPicker.get();
});

function slug(text) {
  return String(text).toLowerCase().replace(/\.[a-z]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'icon';
}

function beginEdit(id) {
  const target = preset.targets.find((x) => x.id === id);
  if (!target) return;
  editing = id;
  el('own-title').textContent = t('Changing {file}', { file: target.file });
  el('t-file').value = target.file;
  formatPicker.set(target.format);
  shapePicker.set(target.shape || 'square');
  el('t-size').value = target.size || 96;
  el('t-sizes').value = (target.format === 'ico' && target.sizes ? target.sizes : [16, 32, 48]).join(', ');
  el('t-padding').value = Math.round((target.padding || 0) * 100);
  el('t-radius').value = Math.round((target.radius || plan.DEFAULT_RADIUS) * 100);
  const bg = target.background || 'transparent';
  el('t-bg').value = bg === 'transparent' || bg === 'auto' ? bg : 'colour';
  el('t-colour').value = bg.startsWith('#') ? bg : '#ffffff';
  el('t-add').textContent = t('Save the change');
  el('t-error').hidden = true;
  syncForm();
  openOwn();
}

function endEdit() {
  editing = null;
  el('own-title').textContent = t('Add a target of your own');
  el('t-add').textContent = t('Add this target');
  el('t-error').hidden = true;
}
/** The form is a dialog: its tab (Yours) does not have to hold it, and it fits the smallest window. */
function openOwn() { if (!el('own').open) el('own').showModal(); }
el('own-open').addEventListener('click', () => { endEdit(); openOwn(); });
// Closing it any way (Never mind, Escape) drops a change that was half made.
// The close event comes a moment after close(): if the form was opened again by then (a quick
// second edit), that late event must not undo the new one.
el('own').addEventListener('close', () => { if (el('own').open) return; if (editing) endEdit(); el('t-error').hidden = true; });
el('t-cancel').addEventListener('click', () => el('own').close());

function readForm() {
  const format = formatPicker.get();
  const shape = shapePicker.get();
  const bgChoice = el('t-bg').value;
  const target = {
    file: el('t-file').value.trim(),
    format,
    shape,
    padding: Math.min(45, Math.max(0, Number(el('t-padding').value) || 0)) / 100,
    background: bgChoice === 'colour' ? (plan.normaliseHex(el('t-colour').value) || el('t-colour').value.trim()) : bgChoice,
  };
  if (shape === 'rounded') target.radius = Math.min(50, Math.max(0, Number(el('t-radius').value) || 0)) / 100;
  if (format === 'icns') {
    // always the ten sizes of the Mac iconset: nothing to choose
  } else if (format === 'ico') {
    target.sizes = el('t-sizes').value.split(/[\s,]+/).filter(Boolean).map(Number);
  } else {
    target.size = Number(el('t-size').value);
  }
  return target;
}

el('t-add').addEventListener('click', () => {
  const fields = readForm();
  const before = editing ? preset.targets.find((x) => x.id === editing) : null;
  const next = before
    ? { ...before, ...fields }
    : { id: slug(fields.file), group: 'custom', enabled: true, manifest: false, head: 'none', solid: false, purpose: 'any', ...fields };
  // Switching a built-in target off an old size or shape must not leave the
  // other kind of size behind: an ICO has sizes, the others have a size.
  if (next.format === 'ico') delete next.size; else if (next.format === 'icns') { delete next.size; delete next.sizes; } else delete next.sizes;
  if (next.shape !== 'rounded') next.radius = 0;
  if (!before) {
    let id = next.id;
    for (let n = 2; preset.targets.some((x) => x.id === id); n++) id = `${next.id}-${n}`;
    next.id = id;
  }

  const candidate = clone(preset);
  if (before) candidate.targets = candidate.targets.map((x) => (x.id === before.id ? next : x));
  else candidate.targets.push(next);
  const checked = plan.validatePreset(candidate);
  if (!checked.ok) {
    const p = checked.problems[0];
    el('t-error').textContent = (p.field ? t('The {field} {message}.', { field: p.field, message: p.message }) : t('This target {message}.', { message: p.message })).replace(/\.\.$/, '.');
    el('t-error').hidden = false;
    return;
  }
  preset = clone(candidate);
  el('t-error').hidden = true;
  const wasEditing = !!editing;
  endEdit();
  if (!wasEditing) el('t-file').value = '';
  el('own').close();
  renderAll();
});

/* --- presets ------------------------------------------------------------ */

el('preset-load').addEventListener('click', async () => {
  const got = await api.loadPreset();
  if (!got) return;
  const bad = el('preset-error');
  if (!got.ok) {
    bad.textContent = got.message;   // the engine's own sentence, every fault in it
    bad.hidden = false;
    return;
  }
  bad.hidden = true;
  preset = clone(got.preset);
  presetName = got.name;
  endEdit();
  fillSite();
  renderAll();
});

el('preset-save').addEventListener('click', async () => {
  const got = await api.savePreset(clone(preset));
  if (!got) return;
  const bad = el('preset-error');
  if (!got.ok) { bad.textContent = t('These targets cannot be saved yet: one of them is not right.'); bad.hidden = false; return; }
  bad.hidden = true;
  presetName = got.name;
  el('preset-name').textContent = t('Saved as {name}.', { name: got.name });
});

el('preset-reset').addEventListener('click', () => {
  if (!builtin) return;
  preset = clone(builtin);
  presetName = '';
  endEdit();
  fillSite();
  renderAll();
});

/* --- the sheet: a quick drawing, then the exact files ------------------- */

/*
 * Before a run the right pane draws the logo shaped, padded and filled the way
 * each ticked target says, with CSS, dimmed, and says under it that it is a
 * drawing (switch 1, default). With switches.EXACT_PREVIEW the pictures are the
 * engine's own files instead, asked for after each change. After a run it shows
 * the files that were written. Light or dark page is the toggle on the pane.
 */
// The colour picked in Colours, but only when the logo's own edge colour is switched off; else none is named.
function backgroundNamed() { return preset && !useEdge ? preset.site.backgroundColor : null; }
// A finished icon is no padding on every target; otherwise each target keeps its own.
function paddingForAll() { return el('as-is').checked ? 0 : null; }
// What the main side is told besides the logo and the targets.
function lookOf() { return { padding: paddingForAll(), background: backgroundNamed() }; }

function plannedNow() {
  if (!logo || !preset) return null;
  const checked = plan.validatePreset(preset);
  if (!checked.ok) return { problems: checked.problems };
  const planned = plan.planIcons(logo, checked.preset, { background: backgroundNamed(), edge: logo.edge || null, tile: logo.tile || null, padding: paddingForAll(), smallLogo: !!small, sheet: el('sheet').checked });
  return { planned, preset: checked.preset };
}

const CROPS = [['circle', t('Circle'), '50%'], ['squircle', t('Squircle'), '30%'], ['rounded', t('Rounded square'), '14%']];

function radiusFor(o) {
  if (o.shape === 'circle') return '50%';
  if (o.shape === 'rounded') return `${Math.round(o.radius * 100)}%`;
  return '0';
}

// The part of the logo a filling tile shows, scaled up to the whole box (the logo is drawn
// whole and centred in it first, so a picture that is not square has bars to allow for).
function fillWith(img, crop) {
  const aspect = logo.width / logo.height;
  const w = Math.min(1, aspect);
  const h = Math.min(1, 1 / aspect);
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.transform = `scale(${1 / (crop.w * w)}) translate(${(0.5 - crop.x - crop.w / 2) * w * 100}%, ${(0.5 - crop.y - crop.h / 2) * h * 100}%)`;
}

// One tile: a box, filled and rounded as the target says, the logo inside it
// (or, once the exact files are there, the file itself, with its Save).
function tile(o, { bare = false, file = null } = {}) {
  const item = document.createElement('div');
  item.className = 'pv-item';
  item.dataset.id = o.id || '';
  const box = document.createElement('div');
  box.className = 'pv-tile' + (bare ? ' crop' : '');
  const shown = Math.max(32, Math.min(96, o.width));
  box.style.setProperty('--box', `${shown}px`);
  const drawn = !!file;
  // The Apple touch icon's file is square and solid; a phone rounds it, so it is shown rounded.
  const onIphone = o.head === 'apple-touch-icon';
  box.style.setProperty('--r', onIphone ? `${plan.DEFAULT_RADIUS * 100}%` : drawn ? '0' : radiusFor(o));
  box.style.setProperty('--pad', drawn ? '0' : `${Math.round(o.padding * shown)}px`);
  box.style.setProperty('--fill', drawn || o.background === 'transparent' ? 'transparent' : o.background === 'edge' ? logo.edge || 'transparent' : o.background);
  const img = document.createElement('img');
  img.alt = o.file || '';
  // The sizes drawn from the simpler mark show it, as they will be made.
  const fromSmall = !drawn && small && o.entries && o.entries.every((e) => e.small);
  if (fromSmall && o.background === 'edge') box.style.setProperty('--fill', o.fallback);
  img.src = api.fileUrl(file || (fromSmall ? small.path : logo.path));
  // A picture that will not draw is never left as a broken image: a plain tile with its kind says what it is.
  img.addEventListener('error', () => {
    const plain = document.createElement('span');
    plain.className = 'pv-broken';
    plain.append(Kit.icon('photo'), (String(o.file || '').split('.').pop() || '').toUpperCase());
    img.replaceWith(plain);
  });
  box.append(img);
  if (!drawn && !fromSmall && o.fill) fillWith(img, o.fill);
  if (bare) { item.append(box); return item; }
  const name = document.createElement('span');
  name.className = 'pv-name';
  name.textContent = o.file;
  name.title = o.file;
  item.append(box, name);
  // Not in a flow: there everything goes into the flow's folder, and nothing is saved anywhere else.
  if (o.id && !belt.active) {
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn-tight pv-save';
    save.textContent = t('Save');
    save.title = t('Save {file} on its own', { file: o.file });
    save.setAttribute('aria-label', t('Save {file} on its own', { file: o.file }));
    save.addEventListener('click', () => saveOne(o.id, save));
    item.append(save);
  }
  return item;
}

function cropsFor(mask, file) {
  const crops = document.createElement('div');
  crops.className = 'rs-crops';
  const say = document.createElement('p');
  say.className = 'pv-crops-say';
  say.textContent = t('The Android icon as a phone may crop it');
  crops.append(say);
  const row = document.createElement('div');
  row.className = 'pv-tiles';
  for (const [id, label, radius] of CROPS) {
    const item = document.createElement('div');
    item.className = 'pv-item';
    item.dataset.crop = id;
    const bare = tile({ ...mask, shape: 'square', radius: 0 }, { bare: true, file });
    bare.firstChild.style.setProperty('--r', radius);
    const name = document.createElement('span');
    name.className = 'pv-name';
    name.textContent = label;
    item.append(bare.firstChild, name);
    row.append(item);
  }
  crops.append(row);
  return crops;
}

// The pane, cleared and set for a light or a dark page; what goes in it is added after.
function startSheet({ plan: dimmed = false } = {}) {
  const view = el('sheet-view');
  const dark = resultMode && resultMode.get() === 'dark';
  view.style.setProperty('--pane', dark ? DARK : LIGHT);
  view.style.setProperty('--pane-text', dark ? '#eceef5' : '#1b1d27');
  view.classList.toggle('plan', dimmed);
  view.replaceChildren();
  return view;
}

function paintSheet(images, { files = null, extra = [] } = {}) {
  const view = startSheet({ plan: !files });
  if (!images.length) {
    const none = document.createElement('p');
    none.className = 'pv-empty';
    none.textContent = t('Nothing is ticked.');
    view.append(none);
    return;
  }
  fillSheet(view, images, { files, extra });
}

// The groups of icons, and the crops of the maskable one, added into `view`.
function fillSheet(view, images, { files = null, extra = [] } = {}) {
  const order = [];
  for (const o of images) if (!order.includes(o.group || 'custom')) order.push(o.group || 'custom');
  for (const group of order) {
    const box = document.createElement('div');
    box.className = 'rs-group';
    box.dataset.group = group;
    const h = document.createElement('h4');
    h.className = 't-group';
    h.textContent = groupName(group);
    const tiles = document.createElement('div');
    tiles.className = 'pv-tiles';
    for (const o of images.filter((x) => (x.group || 'custom') === group)) tiles.append(tile(o, { file: files ? files.get(o.id) : null }));
    box.append(h, tiles);
    view.append(box);
  }
  const mask = images.find((o) => o.purpose === 'maskable');
  if (mask) view.append(cropsFor(mask, files ? files.get(mask.id) : null));
  if (extra.length) {
    const more = document.createElement('p');
    more.className = 'rs-files';
    more.textContent = t('Also written: {files}', { files: extra.join(', ') });
    view.append(more);
  }
}

// The group an output belongs to is in the plan; the finished list from main carries ids only.
function groupOf(id) {
  const target = preset && preset.targets.find((x) => x.id === id);
  return target ? target.group || 'custom' : 'custom';
}

function renderPreview() {
  if (!logo || !preset) return;
  const title = el('results-title');
  const say = el('results-say');
  if (showFinished && finished && !finished.cancelled && runState() === 'done') return paintFinished();
  el('open-sheet').hidden = true;
  title.textContent = t('What will be made');
  const now = plannedNow();
  if (!now || !now.planned) { el('sheet-view').replaceChildren(); say.textContent = ''; return; }
  const images = now.planned.outputs.filter((o) => o.kind === 'image');
  if (exactWanted() && exact && exact.ids.join() === images.map((o) => o.id).join()) {
    const files = new Map(exact.outputs.map((o) => [o.id, o.path]));
    paintSheet(images.filter((o) => files.has(o.id)), { files });
    say.textContent = t('These are the exact files, drawn as they will be saved.');
    say.dataset.view = 'exact';   // what the sheet shows, for anything checking it in any language
    return;
  }
  paintSheet(images);
  say.textContent = images.length ? t('A quick drawing of each icon. The exact files are made when you save.') : '';
  say.dataset.view = images.length ? 'quick' : '';
}

// A stretched edge cannot be drawn with CSS, so a logo that needs one gets the exact files.
function exactWanted() {
  return switches.EXACT_PREVIEW || !!(logo && logo.tile && !logo.edge && useEdge);
}

// Switch 1 on, or a stretched edge: ask for the exact files, a moment after the
// last change, and only the newest answer is used.
function wantExact() {
  if (!exactWanted() || !logo || !preset || busy) return;
  clearTimeout(exactTimer);
  exactTimer = setTimeout(async () => {
    const now = plannedNow();
    if (!now || !now.planned) return;
    const images = now.planned.outputs.filter((o) => o.kind === 'image');
    if (!images.length) return;
    const turn = ++exactTurn;
    try {
      const got = await api.exactPreview({ logo: logo.path, preset: clone(preset), smallLogo: small ? small.path : null, ...lookOf() });
      if (turn !== exactTurn || busy || !logo) return;
      exact = { ids: images.map((o) => o.id), outputs: got.outputs, ms: got.ms };
      renderPreview();
    } catch (err) { /* the quick drawing stays; a real problem shows when saving */ }
  }, 250);
}

/* --- the line above the button ------------------------------------------ */

function renderNote() {
  const now = plannedNow();
  const note = el('note');
  if (!now) { note.textContent = ''; return; }
  if (!now.planned) {
    note.textContent = t('One of the targets is not right yet, so nothing can be made.');
    el('go').disabled = true;
    return;
  }
  const images = now.planned.outputs.filter((o) => o.kind === 'image');
  if (!images.length) {
    note.textContent = t('Nothing is ticked, so there is nothing to make.');
    el('go').disabled = true;
    return;
  }
  el('go').disabled = busy;
  const extras = now.planned.outputs.filter((o) => o.kind !== 'image').length;
  const skippedSvg = now.planned.skipped.filter((s) => s.reason === 'needs-svg').length;
  // In a flow the folder goes into the flow's own folder, not beside the logo, and the note says so.
  const per = images.length + extras;
  note.textContent = (chosen.length > 1
    ? (belt.active
      ? tn(per, '{n} file for each of {logos} logos, each in its own new folder in the flow\'s folder.', '{n} files for each of {logos} logos, each in its own new folder in the flow\'s folder.', { logos: chosen.length })
      : tn(per, '{n} file for each of {logos} logos, each in its own new folder beside it.', '{n} files for each of {logos} logos, each in its own new folder beside it.', { logos: chosen.length }))
    : belt.active
      ? tn(per, '{n} file will go into a new folder in the flow\'s folder called {folder}.', '{n} files will go into a new folder in the flow\'s folder called {folder}.', { folder: logo.folder })
      : tn(per, '{n} file will go into a new folder beside the logo called {folder}.', '{n} files will go into a new folder beside the logo called {folder}.', { folder: logo.folder }))
    + (skippedSvg ? ' ' + tn(skippedSvg, '{n} target needs an SVG logo and will be left out.', '{n} targets need an SVG logo and will be left out.') : '');
  if (runState() !== 'idle') note.textContent = '';
}

function notes() {
  if (runState() !== 'done') { el('done-notes').replaceChildren(); familyHint.clear(); }
  if (runState() === 'idle') renderNote();
  else el('note').textContent = '';
}

function renderAll() {
  if (!preset || !logo) return;
  showFinished = false;
  stepper();
  renderTargets();
  renderPreview();
  renderNote();
  wantExact();
}
el('as-is').addEventListener('change', () => { if (preset && logo) renderAll(); });
el('sheet').checked = !!settings.get('sheet');
el('sheet').addEventListener('change', () => { settings.set('sheet', el('sheet').checked); renderNote(); });

// Light or dark page for the sheet (dark to start with, and not remembered between launches): made once, here, so it is there before a logo is.
let resultMode = Kit.segmented(el('result-mode'), [['light', t('On a light page')], ['dark', t('On a dark page')]], { value: 'dark', onChange: () => renderPreview() });

// One icon on its own, to a place the person picks: main draws it exactly and asks
// before replacing anything.
async function saveOne(id, button) {
  if (!logo || busy || belt.active) return;
  button.disabled = true;
  try {
    const got = await api.saveOne({ logo: logo.path, preset: clone(preset), smallLogo: small ? small.path : null, id, ...lookOf() });
    if (got && got.ok) el('results-say').textContent = t('Saved {name} in {folder}.', { name: got.name, folder: got.folder });
  } catch (err) {
    el('results-say').textContent = plainError(err) || t('Something went wrong.');
  } finally {
    button.disabled = false;
  }
}
el('open-sheet').addEventListener('click', () => api.openSheet());

/* --- making ------------------------------------------------------------- */

let stopWatching = null;

// A whole percent, written the way the window's language writes one.
const percent = (fraction) => Kit.num(Math.round(fraction * 100) / 100, { style: 'percent' });

async function make() {
  if (!logo || busy) return;
  const now = plannedNow();
  if (!now || !now.planned) return;
  begin();
  try {
    finished = await api.makeIcons({
      logo: logo.path,
      logos: chosen.map((c) => c.path),
      preset: clone(preset),
      smallLogo: small ? small.path : null,
      sheet: el('sheet').checked,
      ...lookOf(),
    });
    end();
    if (finished.cancelled) return stop();
    showDone();
    refreshFolder();
  } catch (err) {
    end();
    stopped ? stop() : run.failed(plainError(err) || t('Something went wrong.'));
    inView();
  }
}
el('go').addEventListener('click', make);

// The folders the next make would write: the ones just made are taken, and in a flow the names are the flow's.
async function refreshFolder() {
  if (!logo) return;
  const asked = chosen.map((c) => c.path);
  try {
    const names = await api.nextFolders(asked);
    if (chosen.length && chosen.map((c) => c.path).join('\n') === asked.join('\n') && Array.isArray(names)) {
      chosen.forEach((c, i) => { if (typeof names[i] === 'string') c.folder = names[i]; });
      renderNote();
    }
  } catch (err) { /* the names already shown stay */ }
}

function begin() {
  busy = true;
  stopped = false;
  finished = null;
  showFinished = false;
  exactTurn++;
  el('go').disabled = true;
  if (belt.active) belt.buttons.done.disabled = true;   // no handing back while a make is running
  veil.say(t('Wait for this one to finish'));
  run.working({ what: t('Drawing the icons'), count: percent(0), fraction: 0, file: '' });
  inView();
  if (stopWatching) stopWatching();
  stopWatching = api.onProgress((progress) => {
    const fraction = progress.fraction || 0;
    // Several logos are one run and one progress; which logo it is on is said in the line.
    const what = progress.count > 1 ? t('Drawing the icons for {name} ({n} of {total})', { name: progress.logo, n: progress.index + 1, total: progress.count }) : t('Drawing the icons');
    run.working({ what, count: percent(fraction), fraction, file: progress.id || '' });
  });
}

function end() {
  busy = false;
  el('go').disabled = false;
  if (belt.active) belt.buttons.done.disabled = !madeAny;   // a finished make wakes it through belt.made
  veil.say(veilSay());
  if (stopWatching) { stopWatching(); stopWatching = null; }
}

async function cancel() {
  stopped = true;
  await api.cancel();
}

async function stop() {
  stopped = false;
  run.reset();
  if (!finished) return;
  if (!finished.saved) {
    if (runState() === 'idle' && logo) el('note').textContent = t('Stopped. Nothing was written.');
    return;
  }
  // The logos that were finished are kept, so their folders' names are taken now.
  const { saved, name } = finished;
  await refreshFolder();
  if (runState() === 'idle' && logo) el('note').textContent = tn(saved, 'Stopped. {n} file was saved in {name}.', 'Stopped. {n} files were saved in {name}.', { name });
}

/* --- done --------------------------------------------------------------- */

// On a short window the settings must still fit whole above the card, so the card says less: its
// title already names the folder, so the line that says where goes first, then the size line.
const shortWindow = window.matchMedia('(max-height: 800px)');
const tinyWindow = window.matchMedia('(max-height: 700px)');
function compactCard() { return { where: shortWindow.matches, detail: tinyWindow.matches }; }
for (const query of [shortWindow, tinyWindow]) {
  query.addEventListener('change', () => { if (showFinished && finished && !finished.cancelled && runState() === 'done') showDone(); });
}

function showDone() {
  showFinished = true;
  stepper();
  madeAny = true;
  const groups = finished.logos;
  belt.made(groups.map((g) => g.folder));   // in a flow, the icon folders in the flow's folder wake Done up
  const many = groups.length > 1;
  const images = groups.reduce((n, g) => n + g.outputs.filter((o) => o.kind === 'image').length, 0);
  const less = compactCard();
  run.done({
    title: many
      ? tn(groups.length, 'Made icons from {n} logo', 'Made icons from {n} logos')
      : tn(images, 'Made {n} icon in {folder}', 'Made {n} icons in {folder}', { folder: finished.name }),
    detail: less.detail ? '' : tn(finished.files, '{n} file, {size}', '{n} files, {size}', { size: plan.humanSize(finished.bytes) }),
    where: less.where ? '' : (many
      ? (belt.active ? t('In the flow\'s folder, one folder for each logo') : t('Each in its own folder beside its logo'))
      : (belt.active ? t('In the flow\'s folder, in "{folder}"', { folder: finished.name }) : t('In the folder "{folder}"', { folder: finished.name }))),
    reveal: true,
    revealLabel: many ? t('Show me the folders') : t('Show me the folder'),
  });

  // Icons -> Preview: the head lines are in the folder, so say what checks them.
  if (groups.some((g) => g.outputs.some((o) => o.kind === 'head'))) {
    familyHint.show('justpeek', t('head.html holds the lines to paste into your pages. Just Peek checks a page for them.'));
  }

  const lines = [];
  for (const g of groups) {
    const prefix = many ? g.logo + ': ' : '';
    for (const w of g.warnings) lines.push(prefix + w.detail);
    if (g.faint.length) lines.push(prefix + plan.paleSaid(g.faint) + ' ' + t('A darker logo fixes it, and a dark colour under Colours helps the solid icons.'));
    const writes = (kind) => g.outputs.some((o) => o.kind === kind);
    if (nameTyped && !writes('manifest') && !writes('sheet')) lines.push(prefix + t('The site name was not used: no site.webmanifest or preview sheet was written.'));
    if (themePicked && !writes('manifest') && !writes('head')) lines.push(prefix + t('The theme colour was not used: no site.webmanifest or head.html was written.'));
    for (const f of g.failed) lines.push(prefix + t('{id} could not be drawn: {detail}', { id: f.id, detail: f.detail }));
  }
  fillNotes(el('done-notes'), lines, 'info');
  paintFinished();
  inView();
}

function paintFinished() {
  const groups = finished.logos;
  const many = groups.length > 1;
  el('results-title').textContent = t('What was made');
  el('open-sheet').hidden = many || !groups[0].sheet;
  const prepared = groups.map((g) => {
    const files = new Map();
    const images = [];
    const extra = [];
    for (const o of g.outputs) {
      if (o.kind === 'image') {
        files.set(o.id, o.path);
        const made = preset.targets.find((x) => x.id === o.id);
        images.push({ ...o, group: groupOf(o.id), head: made && made.head, padding: 0, background: 'transparent', shape: 'square', radius: 0 });
      } else extra.push(o.file);
    }
    // The maskable target keeps its purpose, so the crops show on the real file.
    for (const o of images) { const target = preset.targets.find((x) => x.id === o.id); if (target) o.purpose = target.purpose; }
    return { g, files, images, extra };
  });
  if (!many) paintSheet(prepared[0].images, { files: prepared[0].files, extra: prepared[0].extra });
  else {
    // One group for each logo: a heading with its name and its folder, then its icons.
    const view = startSheet();
    prepared.forEach(({ g, files, images, extra }, i) => {
      const section = document.createElement('section');
      section.className = 'rs-logo';
      section.dataset.logo = g.logo;
      const head = document.createElement('div');
      head.className = 'rs-logo-head';
      const h = document.createElement('h3');
      h.textContent = g.logo;
      h.title = g.logo;
      const where = document.createElement('span');
      where.className = 'hint';
      where.textContent = t('{folder}: {files}', { folder: g.name, files: tn(g.files, '{n} file', '{n} files') });
      head.append(h, where);
      if (g.sheet) {
        const sheet = document.createElement('button');
        sheet.type = 'button';
        sheet.className = 'btn btn-ghost btn-tight rs-sheet';
        sheet.textContent = t('Open the preview sheet');
        sheet.addEventListener('click', () => api.openSheet(i));
        head.append(sheet);
      }
      section.append(head);
      view.append(section);
      fillSheet(section, images, { files, extra });
    });
  }
  el('results-say').textContent = t('The finished files, as they are on disk.');
}

/* --- across a language switch -------------------------------------------- */

/*
 * Picking another language reloads the window, which would drop what is on
 * screen. Told just before, this keeps the logo, the simpler mark, the
 * targets as edited and a finished result, once, for the page that loads next
 * to put back. The logo comes back through look-at, the way a drop does, so
 * main still checks it is a file that was chosen; nothing here is a path main
 * would trust on its own.
 */
function keepForSwitch() {
  if (!logo) return;
  settings.set('carry', {
    logo: logo.path,
    logos: chosen.map((c) => c.path),
    source,
    small: small ? { path: small.path, name: small.name } : null,
    preset: clone(preset),
    presetName,
    tab: sideTab,
    useEdge,
    asIs: el('as-is').checked,
    finished: finished && !finished.cancelled ? finished : null,
  });
}

async function restore() {
  const carry = settings.get('carry');
  settings.set('carry', {});
  if (!carry || typeof carry.logo !== 'string') return;
  try {
    if (Array.isArray(carry.logos) && carry.logos.length > 1) {
      takeLook(await api.lookAtMany(carry.logos));
      if (carry.source && carry.source.folder && source) source = { folder: String(carry.source.folder), name: String(carry.source.name || '') };
      if (source) landed();
    } else {
      await lookAt([carry.logo]);
    }
    if (!logo || logo.path !== carry.logo || busy) return;
    showTab(carry.tab);
    if (typeof carry.useEdge === 'boolean') setEdge(carry.useEdge);
    if (typeof carry.asIs === 'boolean') el('as-is').checked = carry.asIs;
    if (carry.preset && Array.isArray(carry.preset.targets) && carry.preset.site) {
      preset = carry.preset;
      presetName = typeof carry.presetName === 'string' ? carry.presetName : '';
      fillSite();
    }
    if (carry.small && typeof carry.small.path === 'string') { small = { path: carry.small.path, name: String(carry.small.name || '') }; syncSmall(); }
    renderAll();
    if (carry.finished && Array.isArray(carry.finished.logos)) {
      finished = carry.finished;
      showDone();
    }
  } catch (err) { /* nothing to put back; the start screen is there */ }
}
restore();
