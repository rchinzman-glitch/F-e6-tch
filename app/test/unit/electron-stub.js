'use strict';
// Unit tests run in plain Node. The main-process modules require('electron'), so this puts a
// small stand-in in its place before they load: app paths in a temp folder, a fake keyring.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'f6unit-'));
const dirs = { userData: path.join(ROOT, 'userData'), documents: path.join(ROOT, 'documents'), appData: path.join(ROOT, 'appData'), temp: path.join(ROOT, 'temp'), downloads: path.join(ROOT, 'downloads'), home: path.join(ROOT, 'home') };
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });

const listeners = {};
const electron = {
  app: {
    isPackaged: false,
    getPath: (name) => { if (!dirs[name]) throw new Error(`no path ${name}`); return dirs[name]; },
    setPath: (name, p) => { dirs[name] = p; },
    getVersion: () => require('../../package.json').version,
    getName: () => 'F-e6-tch',
    on: () => {}, once: () => {}, whenReady: () => new Promise(() => {}),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: (s) => Buffer.from('enc:' + s, 'utf8'),
    decryptString: (b) => { const s = Buffer.from(b).toString('utf8'); if (!s.startsWith('enc:')) throw new Error('bad'); return s.slice(4); },
  },
  powerMonitor: { on: (ev, f) => { (listeners[ev] ||= []).push(f); }, getSystemIdleTime: () => 0 },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) }) },
  shell: { openExternal: async () => {}, openPath: async () => '', trashItem: async () => {} },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => {}, on: () => {} },
  protocol: { handle: () => {}, registerSchemesAsPrivileged: () => {} },
  net: { fetch: (url, init) => fetch(url, init) },
};

const id = require.resolve('electron');
const Module = require('module');
const m = new Module(id);
m.filename = id; m.loaded = true; m.exports = electron;
require.cache[id] = m;

module.exports = { ROOT, dirs, electron };
