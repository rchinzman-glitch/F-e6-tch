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
  // E621_USERNAME / E621_API_KEY (in defaults) only fill in values the settings file has
  // never had; a name or key the user cleared in the app stays cleared.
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
  // Written to a temp file and renamed, so a crash mid-write can't truncate settings.
  // Owner-only on Linux/macOS: without a desktop keyring the key may be stored unencrypted.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
  if (process.platform !== 'win32') { try { fs.chmodSync(tmp, 0o600); } catch {} }
  fs.renameSync(tmp, file);
}

// How the API key is protected on this machine, for the Settings dialog.
function keyStorage() {
  if (process.platform === 'win32') return 'Windows DPAPI';
  if (!safeStorage.isEncryptionAvailable()) return 'none';
  const b = safeStorage.getSelectedStorageBackend ? safeStorage.getSelectedStorageBackend() : 'unknown';
  return b === 'basic_text' ? 'none' : b;
}

function get() { return current || load(); }

// Only known settings, each with the type its default has, are accepted from the UI.
function clean(patch) {
  const base = defaults();
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in base) || v === undefined) continue;
    const want = base[k];
    if (typeof want === 'object' && want !== null) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const sub = {};
      for (const [k2, v2] of Object.entries(v)) {
        if (k === 'saveRoots' ? typeof v2 === 'string' && v2.trim() : k2 in want && typeof v2 === typeof want[k2]) sub[k2] = typeof v2 === 'string' ? v2.trim() : v2;
      }
      out[k] = sub;
    } else if (typeof want === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) out[k] = n;
    } else if (typeof v === typeof want) out[k] = v;
  }
  return out;
}

// The settings as the window sees them: the API key never leaves this process.
function forUi(s = get()) {
  const { apiKey, apiKeyEnc, ...rest } = s;
  return { ...rest, apiKey: '', hasApiKey: !!apiKey };
}

function update(patch) {
  patch = clean(patch);
  const next = { ...get(), ...patch, firstRun: false };
  if (patch.saveRoots) next.saveRoots = { ...current.saveRoots, ...patch.saveRoots };
  if (patch.browse) next.browse = { ...current.browse, ...patch.browse };
  if (patch.defaultRatings) next.defaultRatings = { ...current.defaultRatings, ...patch.defaultRatings };
  next.cacheHours = Math.min(24, Math.max(1, Number(next.cacheHours) || 24));
  next.requestIntervalMs = Math.max(500, Number(next.requestIntervalMs) || 1000);
  const clamp = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : d));
  next.downloadDelayMs = clamp(next.downloadDelayMs, 0, 60000, 250);
  next.mediaConcurrency = clamp(next.mediaConcurrency, 1, 6, 3);
  next.cacheMaxMB = clamp(next.cacheMaxMB, 100, 1e6, 2048);
  next.postsPerPage = clamp(next.postsPerPage, 20, 320, 75);
  current = next;
  save();
  return current;
}

module.exports = { load, get, update, forUi, keyStorage, CATEGORIES, defaults };
