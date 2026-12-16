'use strict';
// User settings, kept as JSON in the app's userData folder.
// The API key is encrypted with Electron safeStorage (Windows DPAPI, or the desktop keyring on Linux) when available.

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');
const profile = require('./profile');

const CATEGORIES = ['Artist', 'Tag', 'Pool', 'Favorites', 'Set'];

/** @param {string} category */
function defaultSaveRoot(category) {
  // When the app sits inside an F-e6-tch checkout (app\ next to Artist\, Pool\ ...),
  // default to those folders so saves land beside the PowerShell downloader's output.
  const repoRoot = path.resolve(__dirname, '..', '..');
  const beside = path.join(repoRoot, category);
  if (fs.existsSync(beside) && fs.existsSync(path.join(repoRoot, 'E621.psm1'))) return beside;
  return path.join(profile.documentsDir(app.getPath('documents')), category);
}

/** @returns {Settings} */
function defaults() {
  /** @type {Record<string, string>} */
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
    keyReentrySkipped: false,  // Skip on "Sign in again"
  };
}

// e621 names are printable ASCII without spaces; ':' would also break Basic auth.
const USERNAME_RE = /^[\x21-\x39\x3b-\x7e]{1,64}$/;
// API keys are printable ASCII without spaces.
const APIKEY_RE = /^[\x21-\x7e]{1,128}$/;
const ORDERS = new Set(['random', 'new', 'score']);

/** @param {unknown} v */
const validUsername = (v) => v === '' || (typeof v === 'string' && USERNAME_RE.test(v));
/** @param {unknown} v */
const validApiKey = (v) => v === '' || (typeof v === 'string' && APIKEY_RE.test(v));

/** @type {string} */
let file = '';
/** @type {Settings | null} */
let current = null;
// A saved key that couldn't be decrypted this time. Kept and written back on save, since a
// keyring that's only locked right now must not cost a good key. Dropped once the user
// enters a new key or removes it.
let unreadableKeyEnc = '';

/**
 * Keeps numbers in their allowed ranges.
 * @param {Settings} s
 * @returns {Settings}
 */
function normalize(s) {
  /** @type {(v: unknown, lo: number, hi: number, d: number) => number} */
  const clamp = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : d));
  const base = defaults();
  /** @type {Record<string, string>} */
  const saveRoots = {};
  for (const c of CATEGORIES) {
    const v = s.saveRoots?.[c];
    saveRoots[c] = typeof v === 'string' && path.isAbsolute(v) ? v : base.saveRoots[c];
  }
  const b = s.browse || base.browse;
  return {
    ...s,
    // Values that can't be valid (hand-edited file, old version) fall back to "not set".
    username: validUsername(s.username) ? s.username : '',
    apiKey: validApiKey(s.apiKey) ? s.apiKey : '',
    saveRoots,
    browse: {
      every: Math.round(clamp(b.every, 1, 500, 20)),
      drift: clamp(b.drift, 0, 100, 35),
      order: ORDERS.has(b.order) ? b.order : 'random',
      maxTags: Math.round(clamp(b.maxTags, 1, 30, 8)),
    },
    cacheHours: Math.min(24, Math.max(1, Number(s.cacheHours) || 24)),
    // An upper bound too: setTimeout treats delays past 2^31 ms as 1 ms.
    requestIntervalMs: clamp(s.requestIntervalMs, 500, 60000, 1000),
    downloadDelayMs: clamp(s.downloadDelayMs, 0, 60000, 250),
    mediaConcurrency: clamp(s.mediaConcurrency, 1, 6, 3),
    cacheMaxMB: clamp(s.cacheMaxMB, 100, 1e6, 2048),
    postsPerPage: clamp(s.postsPerPage, 20, 320, 75),
    keyReentrySkipped: s.keyReentrySkipped === true,
  };
}

/** @returns {Settings} */
function load() {
  file = path.join(app.getPath('userData'), 'settings.json');
  const base = defaults();
  /** @type {Partial<Settings> & { apiKeyEnc?: string }} */
  let saved = {};
  const firstRun = !fs.existsSync(file);
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  let keyLost = false;
  if (saved.apiKeyEnc) {
    try {
      saved.apiKey = safeStorage.decryptString(Buffer.from(saved.apiKeyEnc, 'base64'));
    } catch {
      // Can't be read any more (a new keyring entry after the rename on Linux, or a
      // changed Windows account): ask for the key again on start.
      saved.apiKey = '';
      unreadableKeyEnc = saved.apiKeyEnc;
      keyLost = true;
    }
    delete saved.apiKeyEnc;
  }
  // E621_USERNAME / E621_API_KEY (in defaults) only fill in values the settings file has
  // never had; a name or key the user cleared in the app stays cleared.
  const loaded = normalize({
    ...base,
    ...saved,
    saveRoots: { ...base.saveRoots, ...(saved.saveRoots || {}) },
    defaultRatings: { ...base.defaultRatings, ...(saved.defaultRatings || {}) },
    browse: { ...base.browse, ...(saved.browse || {}) },
  });
  current = loaded;

  // Credentials typed into the installer: take them once, store encrypted, delete the file.
  const pending = path.join(path.dirname(file), 'pending-credentials.json');
  let imported = false;
  if (fs.existsSync(pending)) {
    try {
      const c = JSON.parse(fs.readFileSync(pending, 'utf8'));
      const u = String(c.username || '').trim(), k = String(c.apiKey || '').trim();
      if (u && k && validUsername(u) && validApiKey(k)) { loaded.username = u; loaded.apiKey = k; imported = true; }
    } catch { /* unreadable: dropped below */ }
    try { fs.unlinkSync(pending); } catch { /* already gone */ }
  }
  // Pin the first-run defaults (save folders etc.) so later moves of the app don't change them.
  if (firstRun || imported) save(loaded);
  loaded.firstRun = firstRun && !imported;
  if (imported) unreadableKeyEnc = '';
  loaded.keyReentry = keyLost && !imported && !loaded.apiKey && !loaded.keyReentrySkipped;
  return loaded;
}

/** @param {Settings} s */
function save(s) {
  /** @type {Partial<Settings> & { apiKeyEnc?: string }} */
  const out = { ...s };
  delete out.firstRun;
  delete out.keyReentry;
  if (out.apiKey && safeStorage.isEncryptionAvailable()) {
    out.apiKeyEnc = safeStorage.encryptString(out.apiKey).toString('base64');
    delete out.apiKey;
  } else if (!out.apiKey && unreadableKeyEnc) {
    out.apiKeyEnc = unreadableKeyEnc;
    delete out.apiKey;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Written to a temp file and renamed, so a crash mid-write can't truncate settings.
  // Owner-only on Linux/macOS: without a desktop keyring the key may be stored unencrypted.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
  if (process.platform !== 'win32') { try { fs.chmodSync(tmp, 0o600); } catch { /* best effort */ } }
  fs.renameSync(tmp, file);
}

/** How the API key is protected on this machine, for the Settings dialog. */
function keyStorage() {
  if (process.platform === 'win32') return 'Windows DPAPI';
  if (!safeStorage.isEncryptionAvailable()) return 'none';
  const b = safeStorage.getSelectedStorageBackend ? safeStorage.getSelectedStorageBackend() : 'unknown';
  return b === 'basic_text' ? 'none' : b;
}

/** @returns {Settings} */
function get() { return current || load(); }

/**
 * Only known settings, each with the type its default has, are accepted from the UI.
 * @param {unknown} patch
 * @returns {SettingsPatch}
 */
function clean(patch) {
  /** @type {Record<string, any>} */
  const base = defaults();
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!Object.hasOwn(base, k) || v === undefined) continue;
    const want = base[k];
    if (typeof want === 'object' && want !== null) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      /** @type {Record<string, unknown>} */
      const sub = {};
      for (const [k2, v2] of Object.entries(v)) {
        const ok = k === 'saveRoots'
          ? CATEGORIES.includes(k2) && typeof v2 === 'string' && path.isAbsolute(v2.trim())
          : Object.hasOwn(want, k2) && typeof v2 === typeof want[k2];
        if (ok) sub[k2] = typeof v2 === 'string' ? v2.trim() : v2;
      }
      out[k] = sub;
    } else if (typeof want === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) out[k] = n;
    } else if (typeof v === typeof want) out[k] = typeof v === 'string' && (k === 'username' || k === 'apiKey') ? v.trim() : v;
  }
  if (out.username !== undefined && !validUsername(out.username)) throw new Error('The username can only use letters, numbers and symbols: no spaces, colons or accented letters.');
  if (out.apiKey !== undefined && !validApiKey(out.apiKey)) throw new Error('That API key has characters an e621 key never has (spaces or non-ASCII). Copy it again from your e621 account page.');
  return out;
}

/**
 * The settings as the window sees them: the API key never leaves this process.
 * @param {Settings} [s]
 * @returns {UiSettings}
 */
function forUi(s = get()) {
  const { apiKey, ...rest } = s;
  return { ...rest, apiKey: '', hasApiKey: !!apiKey };
}

/**
 * Applies a change from the window and saves it.
 * @param {unknown} rawPatch
 * @returns {Settings}
 */
function update(rawPatch) {
  const patch = clean(rawPatch);
  const prev = get();
  // A new key, or the key removed: the unreadable one is no longer wanted.
  if (patch.apiKey !== undefined) {
    unreadableKeyEnc = '';
    if (patch.apiKey) patch.keyReentrySkipped = false;
  }
  const next = normalize({
    ...prev,
    ...patch,
    saveRoots: { ...prev.saveRoots, ...patch.saveRoots },
    browse: { ...prev.browse, ...patch.browse },
    defaultRatings: { ...prev.defaultRatings, ...patch.defaultRatings },
    firstRun: false,
    keyReentry: false,
  });
  current = next;
  save(next);
  return next;
}

module.exports = { load, get, update, forUi, keyStorage, CATEGORIES, defaults };
