'use strict';
const path = require('path');
const fsp = require('fs').promises;
const crypto = require('crypto');
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');

const settings = require('./settings');
const cache = require('./cache');
const api = require('./api');
const media = require('./media');
const library = require('./library');
const compact = require('./compact');

// A separate profile (settings + cache) can be used for testing: E6_DESKTOP_PROFILE=<folder>
// Otherwise always %APPDATA%\e6-desktop, whatever the product name, so the dev build and
// the installed app share settings (and the installer knows where to leave credentials).
app.setPath('userData', process.env.E6_DESKTOP_PROFILE || path.join(app.getPath('appData'), 'e6-desktop'));

media.registerScheme();

let win = null;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 900, minHeight: 600,
    backgroundColor: '#14171f',
    title: 'e6 desktop',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); openExternal(url); } });
  if (process.argv.includes('--devtools')) win.webContents.openDevTools({ mode: 'detach' });
}

function openExternal(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString());
  } catch { }
}

// Errors cross IPC as plain objects so the UI can show the message.
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; }
    catch (e) { return { ok: false, error: e.message || String(e), status: e.status }; }
  });
}

function registerIpc() {
  handle('settings:get', () => settings.get());
  handle('settings:set', async (patch) => {
    const before = JSON.stringify(settings.get().saveRoots);
    const s = settings.update(patch);
    if (JSON.stringify(s.saveRoots) !== before) await library.scan();
    return s;
  });
  handle('settings:defaults', () => settings.defaults());

  handle('posts:search', (opts) => api.searchPosts(opts));
  handle('posts:get', (id) => api.getPost(id));
  handle('posts:byIds', (ids) => api.getPostsByIds(ids, 0));
  handle('tags:info', (names, prio) => api.tagInfo(names, prio ?? 2));
  handle('tags:autocomplete', (q) => api.autocomplete(q));
  handle('pools:info', (ids) => api.pools(ids));
  handle('pool:find', (text) => api.findPool(text));
  handle('pool:posts', (id) => api.poolPosts(id));
  handle('set:find', (text) => api.findSet(text));

  handle('library:scan', () => library.scan());
  handle('library:saved', (ids) => library.savedIds(ids));
  handle('library:posts', (filter) => library.libraryPosts(filter));
  handle('library:targets', () => library.listTargets());
  handle('save:run', (ids, dest) => library.savePosts(ids, dest, (evt) => send('save:progress', evt)));

  handle('compact:plan', () => compact.plan());
  handle('compact:run', (folders, format, useJxl) => compact.compact(folders, (evt) => send('compact:progress', evt), format, useJxl));
  handle('compact:tools', () => compact.tools());

  handle('reverse:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Pick a picture or video to look up',
      properties: ['openFile'],
      filters: [{ name: 'Media', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'webm', 'mp4', 'mov', 'mkv'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    const bytes = await fsp.readFile(file);
    return { name: path.basename(file), bytes };
  });
  handle('reverse:md5', async (bytes) => {
    const md5 = crypto.createHash('md5').update(Buffer.from(bytes)).digest('hex');
    const local = library.lookupMd5(md5);
    const post = await api.md5Lookup(md5);
    return { md5, post, local: !!local };
  });
  handle('reverse:iqdb', (args) => api.iqdb(args.url ? { url: args.url } : { buffer: Buffer.from(args.bytes), filename: 'lookup.jpg', mime: 'image/jpeg' }));

  handle('cache:stats', () => cache.stats());
  handle('cache:clear', () => cache.clear());
  handle('shell:open', (url) => openExternal(url));
  handle('shell:openPath', (p) => shell.openPath(p));
  handle('shell:showItem', (p) => shell.showItemInFolder(p));
  handle('dialog:folder', async (start) => {
    const r = await dialog.showOpenDialog(win, { defaultPath: start, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('app:info', () => ({ userAgent: api.userAgent(), version: app.getVersion(), userData: app.getPath('userData'), keyStorage: settings.keyStorage(), platform: process.platform }));

  api.onStatus((s) => send('api:status', s));
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  settings.load();
  cache.init();
  media.install();
  registerIpc();
  createWindow();
  library.scan().then((r) => send('library:changed', r)).catch(() => { });
  cache.purge().catch(() => { });
  setInterval(() => cache.purge().catch(() => { }), 30 * 60e3);
});

app.on('window-all-closed', () => app.quit());
