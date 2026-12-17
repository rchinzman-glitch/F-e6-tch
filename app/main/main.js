'use strict';
const path = require('path');
const fsp = require('fs').promises;
const { fileURLToPath } = require('url');
const { md5File, errorMessage, writeJsonAtomic, NOT_ARTISTS } = require('./util');
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session, nativeTheme } = require('electron');

const settings = require('./settings');
const cache = require('./cache');
const api = require('./api');
const fluffle = require('./fluffle');
const backup = require('./backup');
const lock = require('./lock');
const check = require('./check');
const cbz = require('./cbz');
const stats = require('./stats');
const artists = require('./artists');
const viewed = require('./viewed');
const media = require('./media');
const library = require('./library');
const compact = require('./compact');
const sevenzip = require('./sevenzip');
const profile = require('./profile');
const follows = require('./follows');
const jobs = require('./jobs');
const record = require('./record');
const reverseweb = require('./reverseweb');
/** Files this app wrote this session (exports, saved reports): the only ones Show in folder will point at. @type {Set<string>} */
const exported = new Set();

// A separate profile (settings + cache) can be used for testing: F_E6_TCH_PROFILE=<folder>
// (E6_DESKTOP_PROFILE still works). Otherwise always %APPDATA%\F-e6-tch, so the dev build
// and the installed app share settings (and the installer knows where to leave credentials).
// The folder from before the rename (%APPDATA%\e6-desktop) is moved into place on first start.
app.setPath('userData', process.env.F_E6_TCH_PROFILE || process.env.E6_DESKTOP_PROFILE || profile.userDataDir(app.getPath('appData')));

// One window per profile: starting the app again brings the open one to the front, so two
// copies never write the same settings and library at once.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

media.registerScheme();

/** @type {BrowserWindow | null} */
let win = null;

/** Events held back while locked: channel -> its latest payload. @type {Map<string, unknown>} */
const held = new Map();
/**
 * @param {string} channel
 * @param {unknown} payload
 */
function send(channel, payload) {
  // Locked: the window hears nothing but the lock. The latest of each is kept and sent
  // on unlock, so it catches up.
  if (lock.isLocked() && channel !== 'lock:changed') { held.set(channel, payload); return; }
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Window backgrounds by theme, so no white or black flash shows while the page loads. */
const WINDOW_BG = { dark: '#0e1117', light: '#eef1f6' };

/**
 * Whether the OS uses a dark theme. Read only while themeSource is 'system' (at start, and
 * then from nativeTheme's 'updated' event), since a forced dark or light source hides it.
 */
let osDark = true;

/** Theme, font and text size, with 'system' worked out from the OS. No side effects. */
function currentAppearance() {
  return settings.appearance(settings.get(), osDark);
}

/** The window frame, native dialogs and scrollbars follow the theme; set only when it changes. */
function syncThemeSource() {
  const t = settings.get().theme;
  const want = t === 'system' ? 'system' : t === 'light' ? 'light' : 'dark';
  if (nativeTheme.themeSource !== want) nativeTheme.themeSource = want;
  if (want === 'system') osDark = nativeTheme.shouldUseDarkColors;
}

let lastDark = /** @type {boolean | null} */ (null);
// The OS switched light/dark (or the source changed): matters only with theme 'system'.
function onSystemTheme() {
  if (nativeTheme.themeSource !== 'system') return;
  osDark = nativeTheme.shouldUseDarkColors;
  if (settings.get().theme === 'system' && osDark !== lastDark) applyAppearance();
}

/** Below this many CSS pixels of width the layout gets cramped, so a big text size gives way. */
const MIN_LAYOUT_WIDTH = 900;
/**
 * The window's zoom: the chosen text size, but never so large that the page is narrower than
 * MIN_LAYOUT_WIDTH (150% in a 900 px window would leave 600). Sizes under 100% always apply.
 * @param {number} textScale
 */
function zoomFor(textScale) {
  const want = textScale / 100;
  if (want <= 1 || !win || win.isDestroyed()) return want;
  const [width] = win.getContentSize();
  return Math.max(1, Math.min(want, width / MIN_LAYOUT_WIDTH));
}

/**
 * Theme and text size. The page sets its theme from appearance:get (data-theme on <html>);
 * the text size is the window's zoom, so everything grows together.
 */
function applyAppearance() {
  syncThemeSource();
  const a = currentAppearance();
  lastDark = a.dark;
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(a.dark ? WINDOW_BG.dark : WINDOW_BG.light);
  win.webContents.setZoomFactor(zoomFor(a.textScale));
  // Sent even while locked, so the lock screen matches.
  win.webContents.send('appearance:changed', a);
}

function createWindow() {
  syncThemeSource();
  const look = currentAppearance();
  win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 900, minHeight: 600,
    backgroundColor: look.dark ? WINDOW_BG.dark : WINDOW_BG.light,
    title: 'F-e6-tch',
    // The installed app on Windows takes its icon from the .exe; this covers Linux and npm start.
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (lock.isLocked()) win.setContentProtection(true);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Chromium keeps zoom per page origin; set it again once the page is in.
  win.webContents.on('did-finish-load', applyAppearance);
  // A big text size gives way in a narrow window (see zoomFor).
  win.on('resize', () => {
    if (!win || win.isDestroyed()) return;
    const z = zoomFor(settings.get().textScale);
    if (Math.abs(win.webContents.getZoomFactor() - z) > 0.001) win.webContents.setZoomFactor(z);
  });
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  // The window is a single page: it never navigates. Web links go to the browser.
  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); openExternal(url); });
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  if (!app.isPackaged && process.argv.includes('--devtools')) win.webContents.openDevTools({ mode: 'detach' });
  // Closing with jobs running: ask first. A save stops between files, so nothing is half-written.
  win.on('close', (e) => {
    const n = jobs.active();
    if (!n || !win) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Quit anyway', 'Keep running'], defaultId: 1, cancelId: 1,
      message: `${n} job${n === 1 ? ' is' : 's are'} running. Quit anyway?`,
      detail: 'Files already saved stay saved. Anything not saved yet is left for next time.',
    });
    if (choice !== 0) e.preventDefault();
  });
}

/** @param {unknown} url */
function openExternal(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString());
  } catch { /* not a URL: ignored */ }
}

const PAGE_FILE = path.join(__dirname, '..', 'renderer', 'index.html');
/**
 * The page's URL as a file path, compared the way the OS compares paths (any case on
 * Windows), so unusual characters or drive-letter case in the install folder never matter.
 * @param {string} url
 */
function isPageUrl(url) {
  let file;
  try { file = fileURLToPath(url); } catch { return false; }
  const norm = (/** @type {string} */ p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(file) === norm(PAGE_FILE);
}
/**
 * Only the app's own page, in its main frame, may call into this process.
 * @param {Electron.IpcMainInvokeEvent} e
 */
function trustedSender(e) {
  const f = e.senderFrame;
  return !!win && !win.isDestroyed() && e.sender === win.webContents && !!f && f === win.webContents.mainFrame && isPageUrl(f.url);
}

// Errors cross IPC as plain objects so the UI can show the message.
/**
 * Registers an IPC handler. Arguments come from the window: each handler (or the module it
 * calls) checks them before use.
 * @param {string} channel
 * @param {(...args: any[]) => any} fn
 */
function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    if (!trustedSender(e)) return { ok: false, error: 'Refused: not the app window' };
    // Locked: only the lock's own calls are answered (and how the window looks, for the lock screen).
    if (lock.isLocked() && !channel.startsWith('lock:') && channel !== 'appearance:get') return { ok: false, error: 'The app is locked', status: 423 };
    try { return { ok: true, value: await fn(...args) }; }
    catch (err) { return { ok: false, error: errorMessage(err), status: /** @type {{ status?: number }} */ (err).status }; }
  });
}

// Opens a folder in the file manager. Only existing local folders: never a file (which
// the OS would run or open) and never a network path.
/** @param {unknown} p */
async function openFolder(p) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('No folder given');
  const given = path.resolve(p);
  if (/^[\\/]{2}/.test(given)) throw new Error('Network folders can\'t be opened from here');
  // Resolve links and junctions first: one may point at a network share.
  const full = await fsp.realpath(given).catch(() => null);
  if (!full) throw new Error(`That isn't a folder: ${given}`);
  if (/^[\\/]{2}/.test(full)) throw new Error('Network folders can\'t be opened from here');
  const st = await fsp.stat(full).catch(() => null);
  if (!st || !st.isDirectory()) throw new Error(`That isn't a folder: ${full}`);
  const err = await shell.openPath(full);
  if (err) throw new Error(err);
}

const REVERSE_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|webm|mp4|mov|mkv)$/i;
// A file picked or dropped for reverse search stays in this process; the window gets a
// token and reads the file through e6media://pick/<token>.
/**
 * @param {unknown} file
 * @returns {Promise<PickedFile>}
 */
async function registerPick(file) {
  if (typeof file !== 'string' || !REVERSE_EXT.test(file)) throw new Error('Pick a picture or video file');
  const st = await fsp.stat(file).catch(() => null);
  if (!st || !st.isFile()) throw new Error('That file wasn\'t found');
  return { token: media.registerPick(file), name: path.basename(file), size: st.size };
}

/**
 * A save destination from the window: by artist, or one folder in a known category.
 * @param {unknown} d
 * @returns {d is SaveDest}
 */
function isSaveDest(d) {
  if (!d || typeof d !== 'object') return false;
  const o = /** @type {Record<string, unknown>} */ (d);
  if (o.mode === 'byArtist') return true;
  return o.mode === 'folder' && typeof o.category === 'string' && settings.CATEGORIES.includes(o.category) &&
    typeof o.name === 'string' && o.name.trim() !== '' && (o.poolId === undefined || (Number.isSafeInteger(o.poolId) && Number(o.poolId) > 0));
}

function registerIpc() {
  handle('settings:get', () => settings.forUi());
  handle('settings:set', async (patch) => {
    const before = JSON.stringify(settings.get().saveRoots);
    // A blank key from the window means "keep the saved one"; removing it is explicit.
    const p = { ...(patch || {}) };
    if (p.apiKey === '' || p.apiKey === undefined) delete p.apiKey;
    if (p.removeApiKey === true) p.apiKey = '';
    const s = settings.update(p);
    if (JSON.stringify(s.saveRoots) !== before) await library.scan();
    applyAppearance();
    return settings.forUi(s);
  });
  handle('settings:defaults', () => settings.forUi(settings.defaults()));
  handle('appearance:get', () => currentAppearance());

  // Queue priorities from the window: 0 (first) to 3; anything else (NaN...) would break the sort.
  /** @param {unknown} v @param {number} d */
  const prio = (v, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(3, Math.max(0, n)) : d; };
  // Only what a search needs: the cache bypass and retry count are for follow checks.
  handle('posts:search', (opts) => api.searchPosts({ tags: String(opts?.tags ?? ''), page: opts?.page, limit: opts?.limit, ttlMs: opts?.ttlMs, prio: prio(opts?.prio, 0) }));
  handle('posts:get', (id) => api.getPost(id));
  handle('posts:byIds', (ids) => api.getPostsByIds(ids, 0));
  handle('tags:info', (names, p) => api.tagInfo(Array.isArray(names) ? names.map(String) : [], prio(p, 2)));
  handle('tags:autocomplete', (q) => api.autocomplete(q));
  handle('tags:aliases', (names) => api.aliases(Array.isArray(names) ? names.slice(0, 400).map(String) : [], 0)); // someone is waiting on it
  handle('tags:suggest', (name) => api.suggestTags(String(name)));
  handle('pools:info', (ids) => api.pools(ids));
  handle('pool:find', (text) => api.findPool(text));
  handle('pool:posts', (id) => api.poolPosts(id));
  handle('set:find', (text) => api.findSet(text));

  handle('library:scan', () => library.scan());
  handle('library:saved', (ids) => library.savedIds(ids));
  handle('library:posts', (filter) => library.libraryPosts(filter));
  handle('library:targets', () => library.listTargets());
  handle('library:stats', () => stats.get());
  handle('notes:get', (ids) => api.notesFor((Array.isArray(ids) ? ids : []).map(Number), 4));
  handle('artist:info', (name, opts) => artists.get(String(name || ''), { offline: !!opts?.offline }));
  handle('media:readerWanted', (ids, gen) => { media.setReaderWanted(Array.isArray(ids) ? ids.slice(0, 20) : null, Number(gen)); });
  handle('library:folderPool', (t) => library.folderPool(t));
  handle('reader:progress', (poolId) => settings.readerProgress(poolId));
  handle('reader:setProgress', (entry) => settings.setReaderProgress(entry));
  handle('search:setHistory', (list) => settings.setSearchHistory(list));
  ipcMain.on('reader:setProgressSync', (e, entry) => {
    e.returnValue = null;
    if (!trustedSender(e)) return;
    if (lock.isLocked()) return;
    try { settings.setReaderProgress(entry); settings.flush(); } catch { /* best effort on quit */ }
  });
  // A save from the window runs as a job; its progress events carry the window's ref so
  // the save dialog can follow just its own save.
  handle('save:run', (ids, dest, ref, opts) => {
    const list = Array.isArray(ids) ? ids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
    if (!isSaveDest(dest)) throw new Error('Unknown save destination');
    const tag = typeof ref === 'string' ? ref.slice(0, 40) : '';
    const allowRemoved = !!(opts && typeof opts === 'object' && /** @type {{ allowRemoved?: unknown }} */ (opts).allowRemoved === true);
    return jobs.submit(library.saveJob(list, dest, { allowRemoved, onEvent: (evt) => send('save:progress', { ...evt, ref: tag }) })).promise;
  });
  // Removing posts and Tidy up. Each change rescans and tells the window.
  /** @template T @param {Promise<T>} p @returns {Promise<T>} */
  // These rescan as they finish, so the window gets the count without another scan.
  const thenChanged = (p) => p.then((v) => { send('library:changed', library.count()); return v; });
  handle('library:copiesOf', (ids) => library.copiesOf(ids));
  handle('library:remove', (ids) => thenChanged(library.removePosts(ids)));
  handle('record:removedOf', (ids) => record.removedOf(ids));
  handle('record:list', () => ({ items: record.listRemoved(1000), total: record.removedCount() }));
  handle('record:problem', () => record.takeProblem());
  handle('record:unremove', (ids) => record.unremove(ids));
  handle('tidy:duplicates', () => library.duplicates());
  // A JSON file the user picks: written (export) or read (import, at most 50 MB).
  handle('file:saveJson', async (defaultName, data) => {
    // The app window (handle() only answers it), not whichever window has focus.
    const name = typeof defaultName === 'string' ? defaultName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) : 'export.json';
    const opts = { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'JSON', extensions: ['json'] }] };
    const r = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    await writeJsonAtomic(r.filePath, data);
    return r.filePath;
  });
  handle('file:openJson', async () => {
    /** @type {Electron.OpenDialogOptions} */
    const opts = { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] };
    const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    const st = await fsp.stat(r.filePaths[0]);
    if (st.size > 50 * 1024 * 1024) throw new Error('That file is over 50 MB, too big to be an export from this app');
    try { return JSON.parse(await fsp.readFile(r.filePaths[0], 'utf8')); }
    catch { throw new Error('That file isn\'t valid JSON'); }
  });
  // The PIN lock.
  handle('lock:status', () => lock.status());
  handle('lock:lock', () => lock.lock());
  handle('lock:unlock', (pin) => lock.unlock(pin));
  handle('lock:setPin', (current, next) => lock.setPin(current, next));
  const restart = () => setTimeout(() => { app.relaunch(); app.quit(); }, 300);
  // Forgot PIN is for the lock screen only.
  const lockedOnly = () => { if (!lock.isLocked()) throw new Error('Forgot PIN is only for the lock screen. Use Settings → PIN lock to change or remove the PIN'); };
  handle('lock:forgotKey', async (key) => {
    lockedOnly();
    const r = await lock.forgotWithKey(key);
    if (r.ok) restart();
    return r;
  });
  handle('lock:forgotReset', async () => {
    lockedOnly();
    if (!lock.hasPin()) return true;
    // Private data first, the PIN last (see lock.forgotReset).
    viewed.clear();
    if (!viewed.flushSync()) { viewed.undoClear(); throw new Error('Couldn\'t clear the list of viewed posts (its file can\'t be written), so the PIN is still set.'); }
    await cache.clear();
    lock.forgotReset();
    settings.flush();
    restart();
    return true;
  });
  // Backup and restore.
  handle('backup:save', async (opts) => {
    const o = /** @type {Record<string, unknown>} */ (opts && typeof opts === 'object' ? opts : {});
    const day = new Date().toISOString().slice(0, 10);
    const dlg = { defaultPath: path.join(app.getPath('documents'), `F-e6-tch-backup-${day}.json`), filters: [{ name: 'JSON', extensions: ['json'] }] };
    const r = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, dlg) : await dialog.showSaveDialog(dlg);
    if (r.canceled || !r.filePath) return null;
    return backup.saveTo(r.filePath, { includeKey: o.includeKey === true, includeViewed: o.includeViewed === true });
  });
  handle('backup:open', async () => {
    /** @type {Electron.OpenDialogOptions} */
    const dlg = { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }], defaultPath: app.getPath('documents') };
    const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, dlg) : await dialog.showOpenDialog(dlg);
    if (r.canceled || !r.filePaths[0]) return null;
    return backup.open(r.filePaths[0]);
  });
  handle('backup:restore', async (token, opts) => {
    const r = await backup.restore(String(token), opts && typeof opts === 'object' ? /** @type {Record<string, unknown>} */ (opts) : {});
    applyAppearance(); // a restored theme or text size shows straight away
    return r;
  });
  handle('backup:undo', async () => { const r = await backup.undo(); applyAppearance(); return r; });
  handle('backup:status', () => backup.status());
  handle('backup:openFolder', async () => { const s = await backup.status(); await fsp.mkdir(s.folder, { recursive: true }); return openFolder(s.folder); });
  handle('tidy:removeCopies', (files) => thenChanged(library.removeCopies(files)));
  handle('tidy:better', () => jobs.submit(library.betterJob()).promise);
  handle('tidy:replace', (oldId, newId, file) => thenChanged(library.replace(oldId, newId, file)));
  handle('check:run', (folder, deep) => jobs.submit(check.checkJob(typeof folder === 'string' ? folder : null, !!deep)).promise);
  handle('check:redownload', (items) => thenChanged(jobs.submit(check.redownloadJob(items)).promise));
  handle('check:addUnlisted', (items) => thenChanged(jobs.submit(check.addUnlistedJob(items)).promise));
  handle('check:rebuild', (folder) => thenChanged(jobs.submit(check.rebuildJob(folder)).promise));
  // Export as CBZ: asks where (and, for "any folder", which folder), then runs as a job.
  handle('cbz:plan', (src) => {
    if (!src || typeof src !== 'object' || !['folder', 'dir', 'posts'].includes(src.kind)) throw new Error('Nothing to export');
    return cbz.plan(src);
  });
  handle('cbz:export', async (src, opts) => {
    if (!src || typeof src !== 'object' || !['folder', 'dir', 'posts'].includes(src.kind)) throw new Error('Nothing to export');
    /** @type {CbzSource} */
    let source = src;
    const parent = win && !win.isDestroyed() ? win : null;
    if (src.kind === 'dir') {
      const o = { properties: /** @type {Array<'openDirectory'>} */ (['openDirectory']), title: 'Folder to export as CBZ' };
      const r = parent ? await dialog.showOpenDialog(parent, o) : await dialog.showOpenDialog(o);
      if (r.canceled || !r.filePaths[0]) return null;
      source = { kind: 'dir', dir: r.filePaths[0] };
    }
    const so = { defaultPath: path.join(app.getPath('documents'), cbz.suggestName(source)), filters: [{ name: 'Comic book archive', extensions: ['cbz'] }] };
    const r = parent ? await dialog.showSaveDialog(parent, so) : await dialog.showSaveDialog(so);
    if (r.canceled || !r.filePath) return null;
    const res = await jobs.submit(cbz.exportJob(source, r.filePath, { includeVideos: !!opts?.includeVideos })).promise;
    if (res && !res.stopped) exported.add(res.file);
    return res;
  });
  // Show in folder: only for files this app wrote (exports, saved reports).
  handle('cbz:show', (file) => { if (exported.has(file)) shell.showItemInFolder(file); });
  handle('check:saveReport', async (text) => {
    const opts = { defaultPath: path.join(app.getPath('documents'), `F-e6-tch check ${new Date().toISOString().slice(0, 10)}.txt`), filters: [{ name: 'Text', extensions: ['txt'] }] };
    const r = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    await fsp.writeFile(r.filePath, String(text).slice(0, 50 * 1024 * 1024), 'utf8');
    exported.add(r.filePath);
    return r.filePath;
  });
  handle('tidy:ignore', (id, better) => record.ignore(Number(id), Number(better)));

  handle('compact:plan', () => compact.plan());
  handle('compact:run', (folders, opts) => {
    const n = Array.isArray(folders) ? folders.length : 0;
    return jobs.submit({
      kind: 'compact', lane: 'local', label: `Compact ${n} folder${n === 1 ? '' : 's'}`, total: n,
      run: (ctx) => compact.compact(folders, opts || {}, (evt) => {
        send('compact:progress', evt);
        if (evt.stage === 'error') ctx.fail(null, `${evt.folder}: ${evt.message}`);
      }, { cancelled: ctx.cancelled, done: (i, total) => ctx.progress(i, total) }),
    }).promise;
  });

  handle('jobs:list', () => jobs.list());
  handle('jobs:cancel', (id) => jobs.cancel(id));
  handle('jobs:moveUp', (id) => jobs.moveUp(id));
  handle('jobs:retry', (id) => jobs.retryFailed(id));
  handle('jobs:clear', () => jobs.clearFinished());
  handle('compact:tools', () => compact.tools());

  handle('reverse:pick', async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: 'Pick a picture or video to look up',
      properties: ['openFile'],
      filters: [{ name: 'Media', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'webm', 'mp4', 'mov', 'mkv'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return registerPick(r.filePaths[0]);
  });
  handle('reverse:register', (file) => registerPick(file));
  // A picture dragged in from a browser arrives as bytes, not as a file on disk.
  handle('reverse:bytes', async (bytes, name, type) => registerPick(await reverseweb.saveBytes(bytes, String(name || ''), String(type || ''))));
  // A pasted or dropped link: e621's own links by post number or MD5 (no download), and
  // anything else fetched and then searched like a picked file.
  handle('reverse:url', async (raw) => {
    const url = String(raw || '').trim();
    let u;
    try { u = new URL(url); } catch { throw new Error('That isn\'t a web link'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web links (http or https) can be looked up');
    const e = reverseweb.parseE621(url);
    if (e && 'postId' in e) {
      const post = await api.getPost(e.postId);
      if (post) return { post, local: !!library.lookupId(post.id), pick: null };
      throw new Error(`Post #${e.postId} wasn't found on e621`);
    }
    if (e && 'md5' in e) {
      const post = await api.md5Lookup(e.md5);
      if (post) return { post, local: !!library.lookupMd5(e.md5), pick: null };
    }
    return { post: null, local: false, pick: await registerPick(await reverseweb.download(url)) };
  });
  handle('reverse:md5', async (token) => {
    const file = media.pickedFile(token);
    if (!file) throw new Error('That file is no longer available; pick it again');
    const md5 = await md5File(file); // streamed, so large videos don't sit in memory
    const local = library.lookupMd5(md5);
    const post = await api.md5Lookup(md5);
    return { md5, post, local: !!local };
  });
  handle('reverse:iqdb', (args) => {
    const bytes = args?.bytes;
    if (!bytes || bytes.byteLength > 8 * 1024 * 1024) throw new Error('The image for IQDB must be under 8 MB');
    return api.iqdb({ buffer: Buffer.from(bytes), filename: 'lookup.jpg', mime: 'image/jpeg' });
  });

  handle('reverse:fluffle', (args) => {
    const bytes = args?.bytes;
    if (!bytes || !bytes.byteLength || bytes.byteLength > 4 * 1024 * 1024) throw new Error('The picture for Fluffle must be under 4 MB');
    return fluffle.search(Buffer.from(bytes));
  });

  handle('posts:favorite', (id, on) => api.setFavorite(Number(id), on === true));
  handle('posts:vote', (id, score) => {
    if (score !== 1 && score !== -1) throw new Error('A vote is up (1) or down (-1)');
    return api.vote(Number(id), score);
  });
  handle('viewed:list', () => viewed.list());
  handle('viewed:mark', (ids) => viewed.mark(ids));
  handle('viewed:clear', () => viewed.clear());
  handle('viewed:undoClear', () => viewed.undoClear());
  handle('viewed:problem', () => viewed.takeProblem());

  handle('follows:list', () => follows.list());
  handle('follows:status', () => follows.status());
  handle('follows:add', (f) => follows.add(f));
  handle('follows:remove', (id) => follows.remove(id));
  handle('follows:restore', (id) => follows.restore(id));
  handle('follows:autoSave', (id, on) => follows.setAutoSave(id, on));
  handle('follows:seen', (id, ids) => follows.markSeen(id, ids));
  handle('follows:checkNow', () => follows.checkNow());

  handle('cache:stats', () => cache.stats());
  handle('cache:clear', () => cache.clear());
  handle('shell:open', (url) => openExternal(url));
  handle('shell:openPath', (p) => openFolder(p));
  handle('dialog:folder', async (start) => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { defaultPath: typeof start === 'string' ? start : undefined, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('app:info', () => ({ userAgent: api.userAgent(), version: app.getVersion(), userData: app.getPath('userData'), keyStorage: settings.keyStorage(), platform: process.platform, maxPresets: settings.MAX_PRESETS, notArtists: [...NOT_ARTISTS],
    // Tests run from source can keep What's new from popping up over what they check.
    noWhatsNew: !app.isPackaged && process.env.F_E6_TCH_NO_WHATS_NEW === '1' }));

  api.onStatus((s) => send('api:status', s));
  jobs.setListener((list) => send('jobs:changed', list));
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  // The app needs no browser permissions (camera, notifications, ...): refuse them all.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  settings.load();
  lock.start((locked) => {
    if (win && !win.isDestroyed()) {
      // Not in screenshots or screen shares while locked; the title says nothing.
      win.setContentProtection(locked);
      win.setTitle('F-e6-tch');
    }
    send('lock:changed', lock.status());
    if (!locked) {
      const missed = [...held]; held.clear();
      for (const [ch, p] of missed) send(ch, p);
      send('library:changed', library.count()); send('jobs:changed', jobs.list()); send('follows:changed', null);
    }
  });
  cache.init();
  media.install();
  registerIpc();
  createWindow();
  nativeTheme.on('updated', onSystemTheme);
  // Leftovers of a save or Compact cut short by quitting go first, then the scan.
  viewed.load().catch(() => { /* starts empty */ });
  record.load().catch(() => { /* starts empty */ }).then(() => library.cleanLeftovers()).catch(() => 0).then(() => cbz.cleanStale()).catch(() => 0).then(() => library.scan()).then((r) => send('library:changed', r)).catch(() => { /* the window scans again on demand */ });
  cache.purge().catch(() => { /* housekeeping only; tried again later */ });
  backup.startWeekly();
  follows.start({ status: (s) => send('follows:status', s), changed: () => send('follows:changed', null) });
  setInterval(() => cache.purge().catch(() => { /* tried again next time */ }), 30 * 60e3);
});

app.on('window-all-closed', () => app.quit());
// Don't leave 7-Zip running (and holding archives open) after the app is gone.
app.on('will-quit', () => { follows.stop(); record.flushSync(); viewed.flushSync(); artists.flushSync(); sevenzip.killAll(); reverseweb.cleanupSync(); });
