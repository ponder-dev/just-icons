'use strict';

/*
 * The only surface the page gets.
 * No node, no filesystem, no network,
 * and no function here takes a URL: openSite goes to one hardcoded address
 * decided in main, and openLicences opens a local window. That is the whole of
 * what this app can reach outside itself.
 *
 * Keep this file free of require() calls for anything but 'electron'. A
 * sandboxed preload cannot require a local file, and when it tries it dies
 * silently: no error in the terminal, no bridge on the page, and a renderer
 * that looks like it simply stopped working. test/window.test.cjs catches it.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Kept in step with MEDIA_SCHEME in main.cjs by hand rather than by import,
// because a preload is sandboxed and can only require Electron's own modules.
// It is one short string, and main refuses anything the person using the app
// did not pick, so a mismatch fails loudly instead of quietly widening.
const MEDIA_SCHEME = 'justicons-media';

// The tool's version, put on argv by main, for the start screen.
const version = (process.argv.find((a) => a.startsWith('--app-version=')) || '').slice('--app-version='.length);

contextBridge.exposeInMainWorld('justicons', {

  version,

  /* --- the standard five, in every tool -------------------------------- */

  openSite: () => ipcRenderer.invoke('open-site'),
  openLicences: () => ipcRenderer.invoke('open-licences'),
  revealFile: (file) => ipcRenderer.invoke('reveal', file),

  /* Dropped files never went through the picker, so main has not been told it
     may read them. Electron 32 removed File.path, so the old trick of reading
     it off the File object returns undefined rather than failing, and the drop
     quietly does nothing. webUtils.getPathForFile is the replacement, and the
     same call registers the path with main, which is why this is one function
     and not two: the page can only ever hand over a File it was actually
     given, never a path it made up. */
  admitDropped: async (files) => {
    const paths = [];
    for (const f of files || []) {
      try {
        const p = webUtils.getPathForFile(f);
        if (p) paths.push(p);
      } catch (err) {
        // Not a real dropped file. Nothing to admit, nothing to say.
      }
    }
    if (!paths.length) return [];
    return ipcRenderer.invoke('admit-dropped', paths);
  },

  // A URL for the page to put in a <video>, an <audio> or an <img>.
  // Synchronous because it is only string building: main decides whether it
  // will actually serve the file, and refuses anything that was not chosen.
  fileUrl: (file) => `${MEDIA_SCHEME}://file/?p=${encodeURIComponent(file)}`,

  /* --- Just Icons's own ------------------------------------------------

     Not one of these takes a URL, a command, or anything the operating system
     will interpret. They take paths, and main checks every one against the set
     that was actually picked or dropped before it will read a byte. Where the
     icons go is never asked for: main names a new folder beside the logo. */

  pickLogo: () => ipcRenderer.invoke('pick-logo'),
  pickSmallLogo: () => ipcRenderer.invoke('pick-small-logo'),

  // What was chosen: the logo's facts and the built-in targets.
  lookAt: (paths) => ipcRenderer.invoke('look-at', paths),
  // A folder of logos: choose one in the system's window, list it again for the picker, and look at the logos picked in it.
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  listFolder: (folder) => ipcRenderer.invoke('list-folder', folder),
  lookAtMany: (paths) => ipcRenderer.invoke('look-at-many', paths),

  loadPreset: () => ipcRenderer.invoke('load-preset'),
  savePreset: (preset) => ipcRenderer.invoke('save-preset', preset),

  nextFolder: (logo) => ipcRenderer.invoke('next-folder', logo),
  nextFolders: (logos) => ipcRenderer.invoke('next-folders', logos),
  makeIcons: (request) => ipcRenderer.invoke('make-icons', request),
  // The exact pictures of the ticked targets (switch 1), and one icon saved on its own.
  exactPreview: (request) => ipcRenderer.invoke('exact-preview', request),
  saveOne: (request) => ipcRenderer.invoke('save-one', request),
  // A family hint's button: a sibling by id; main opens that tool's page and nothing else.
  openSibling: (id) => ipcRenderer.invoke('kit:open-sibling', id),
  openSheet: (index) => ipcRenderer.invoke('open-sheet', index),
  cancel: () => ipcRenderer.invoke('cancel'),

  // Returns its own unsubscribe, so a view that is built twice does not end up
  // with two listeners quietly doubling every update.
  onProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('progress', handler);
    return () => ipcRenderer.removeListener('progress', handler);
  },

  // Your turn in a flow (the kit's, kit/turn.cjs): the flow this window was opened for, and the answer.
  turn: {
    current: () => ipcRenderer.invoke('kit:turn-current'),
    answer: (a) => ipcRenderer.invoke('kit:turn-answer', a),
    onTurn: (cb) => {
      const handler = (_e, info) => cb(info);
      ipcRenderer.on('kit:turn', handler);
      return () => ipcRenderer.removeListener('kit:turn', handler);
    },
  },

  /* The window's language (the kit's, kit/lang.cjs): telling main which one
     the page is in, so its pickers and messages follow, and opening the
     tool's own issue page for a wrong translation. Neither takes a URL: main
     builds the one address it opens. Picking a language reloads the window,
     which a page cannot do for itself where every navigation is refused, so
     main reloads the window that asked. */
  language: (code) => ipcRenderer.invoke('kit:language', code),
  translationMistake: (code) => ipcRenderer.invoke('kit:translation-mistake', code),
  reloadWindow: () => ipcRenderer.invoke('kit:reload'),

});
