'use strict';
// User settings, kept as JSON in the app's userData folder.
// The API key is encrypted with Electron safeStorage (Windows DPAPI, or the desktop keyring on Linux) when available.

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const CATEGORIES = ['Artist', 'Tag', 'Pool', 'Favorites', 'Set'];

function defaultSaveRoot(category) {
  // When the app sits inside an E6_fetch checkout (app\ next to Artist\, Pool\ ...),
  // default to those folders so saves land beside the PowerShell downloader's output.
  const repoRoot = path.resolve(__dirname, '..', '..');
  const beside = path.join(repoRoot, category);
  if (fs.existsSync(beside) && fs.existsSync(path.join(repoRoot, 'E621.psm1'))) return beside;
  return path.join(app.getPath('documents'), 'e6-desktop', category);
}

function defaults() {
  const saveRoots = {};
  for (const c of CATEGORIES) saveRoots[c] = defaultSaveRoot(c);
  return {
    username: process.env.E621_USERNAME || '',
    apiKey: process.env.E621_API_KEY || '',
    saveRoots,
    blacklist: '',             // starts empty: one rule per line, e621 blacklist syntax
    requestIntervalMs: 1000,   // minimum gap between API calls (1 per second)
    downloadDelayMs: 250,      // pause between file downloads when saving
    mediaConcurrency: 3,       // simultaneous thumbnail / image fetches from the CDN
    cacheHours: 24,            // nothing in the cache is kept longer than this
    cacheMaxMB: 2048,
    postsPerPage: 75,
    defaultRatings: { s: true, q: true, e: true },
    autoplayVideo: true,
    muteVideo: true,
    browse: { every: 20, drift: 35, order: 'random', maxTags: 8 },
    sevenZipPath: '',          // blank = find 7z.exe automatically (bundled copy first)
    jxlDir: '',                // blank = find cjxl/djxl automatically (bundled copy first)
  };
}

let file = null;
let current = null;

function load() {
  file = path.join(app.getPath('userData'), 'settings.json');
  const base = defaults();
  let saved = {};
  const firstRun = !fs.existsSync(file);
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  if (saved.apiKeyEnc) {
    try {
      saved.apiKey = safeStorage.decryptString(Buffer.from(saved.apiKeyEnc, 'base64'));
    } catch { saved.apiKey = ''; }
    delete saved.apiKeyEnc;
  }
  current = {
    ...base,
    ...saved,
    saveRoots: { ...base.saveRoots, ...(saved.saveRoots || {}) },
    defaultRatings: { ...base.defaultRatings, ...(saved.defaultRatings || {}) },
    browse: { ...base.browse, ...(saved.browse || {}) },
  };
  // Environment credentials fill in only what the user has not set in the app.
  if (!current.username && process.env.E621_USERNAME) current.username = process.env.E621_USERNAME;
  if (!current.apiKey && process.env.E621_API_KEY) current.apiKey = process.env.E621_API_KEY;
  current.cacheHours = Math.min(24, Math.max(1, Number(current.cacheHours) || 24));
  current.requestIntervalMs = Math.max(500, Number(current.requestIntervalMs) || 1000);

  // Credentials typed into the installer: take them once, store encrypted, delete the file.
  const pending = path.join(path.dirname(file), 'pending-credentials.json');
  let imported = false;
  if (fs.existsSync(pending)) {
    try {
      const c = JSON.parse(fs.readFileSync(pending, 'utf8'));
      if (c.username && c.apiKey) { current.username = String(c.username).trim(); current.apiKey = String(c.apiKey).trim(); imported = true; }
    } catch { }
    try { fs.unlinkSync(pending); } catch { }
  }
  // Pin the first-run defaults (save folders etc.) so later moves of the app don't change them.
  if (firstRun || imported) save();
  current.firstRun = firstRun && !imported;
  return current;
}

function save() {
  const out = { ...current };
  delete out.firstRun;
  if (out.apiKey && safeStorage.isEncryptionAvailable()) {
    out.apiKeyEnc = safeStorage.encryptString(out.apiKey).toString('base64');
    delete out.apiKey;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Owner-only on Linux/macOS: without a desktop keyring the key may be stored unencrypted.
  fs.writeFileSync(file, JSON.stringify(out, null, 2), { mode: 0o600 });
  if (process.platform !== 'win32') { try { fs.chmodSync(file, 0o600); } catch {} }
}

// How the API key is protected on this machine, for the Settings dialog.
function keyStorage() {
  if (process.platform === 'win32') return 'Windows DPAPI';
  if (!safeStorage.isEncryptionAvailable()) return 'none';
  const b = safeStorage.getSelectedStorageBackend ? safeStorage.getSelectedStorageBackend() : 'unknown';
  return b === 'basic_text' ? 'none' : b;
}

function get() { return current || load(); }

function update(patch) {
  const next = { ...get(), ...patch, firstRun: false };
  if (patch.saveRoots) next.saveRoots = { ...current.saveRoots, ...patch.saveRoots };
  if (patch.browse) next.browse = { ...current.browse, ...patch.browse };
  if (patch.defaultRatings) next.defaultRatings = { ...current.defaultRatings, ...patch.defaultRatings };
  next.cacheHours = Math.min(24, Math.max(1, Number(next.cacheHours) || 24));
  next.requestIntervalMs = Math.max(500, Number(next.requestIntervalMs) || 1000);
  current = next;
  save();
  return current;
}

module.exports = { load, get, update, keyStorage, CATEGORIES, defaults };
