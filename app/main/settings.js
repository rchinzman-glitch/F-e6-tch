'use strict';
// User settings, kept as JSON in the app's userData folder.
// The API key is encrypted with Electron safeStorage (Windows DPAPI, or the desktop keyring on Linux) when available.

const fs = require('fs');
const { isLocalPath } = require('./util');
const path = require('path');
const { app, safeStorage } = require('electron');
const { SHORTCUTS, COMBO_RE } = require('../renderer/shortcuts.js');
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
    lastVersion: '',           // the version What's new was last shown for (or installed at)
    whatsNewOff: false,        // don't show What's new after updates
    follows: [],               // see normalizeFollow; changed only through main/follows.js
    shortcuts: {},             // action id -> keys, only where the user changed them
    readerProgress: [],        // where each pool was left in the Reader; through setReaderProgress
    presets: [],               // saved searches: { name, state }, in the user's order
    searchHistory: [],         // the last 50 searches: { state, at }, newest first
    followCheckHours: 4,
    savedElsewhere: 'copy',     // a post saved in another folder: 'copy' it here too, or 'skip' it
    keepTypedTags: false,      // true: keep a typed alias (wolfy) instead of switching to its tag (wolf)
    fluffleEnabled: false,     // Reverse search also asks Fluffle (sends the picture to fluffle.xyz)
    fluffleNsfw: true,         // show Fluffle results not marked safe for work
    viewedMode: 'dim',         // posts you've viewed: 'show' as usual, 'dim' them, or 'hide' them
    viewedKeep: true,          // keep a list of posts you've viewed (for Dim and Hide)
    viewedHintShown: false,    // the one-time note about faded thumbnails was shown
    viewedForgetDays: 30,      // forget a viewed post after this many days (0 = never)
    zoomDelay: 400,            // hover zoom on thumbnails after this many ms; 0 = off (0, 400 or 800)
    autoBackup: false,         // a backup in userData/backups once a week (keeps 5; never the API key)
    backupViewed: false,       // backups include the viewed list
    lockIdleMin: 15,           // lock after this many idle minutes when a PIN is set (0 = off, 5, 15, 30, 60)
    pinHash: '',               // the PIN lock: scrypt hash and salt (hex); only main/lock.js sets these
    pinSalt: '',
    pinFails: 0,               // wrong PINs in a row, and when the next try is allowed
    pinWaitUntil: 0,
    slideInterval: 6,          // slideshow: seconds per picture (2 to 60)
    slideShuffle: false,
    slideLoop: true,
    theme: 'dark',             // 'dark', 'light', or 'system' (follow the OS setting)
    font: 'cascadia',          // 'cascadia', 'atkinson' (Atkinson Hyperlegible Mono) or 'dyslexic' (OpenDyslexic)
    textScale: 100,            // the whole window's zoom, in percent (90, 100, 110, 125 or 150)
  };
}

// e621 names are printable ASCII without spaces; ':' would also break Basic auth.
const USERNAME_RE = /^[\x21-\x39\x3b-\x7e]{1,64}$/;
// API keys are printable ASCII without spaces.
const APIKEY_RE = /^[\x21-\x7e]{1,128}$/;
const ORDERS = new Set(['random', 'new', 'score']);
/** @type {readonly string[]} */
const THEMES = ['dark', 'light', 'system'];
/** @type {readonly string[]} */
const FONTS = ['cascadia', 'atkinson', 'dyslexic'];
const TEXT_SCALES = [90, 100, 110, 125, 150];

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
    lastVersion: typeof s.lastVersion === 'string' && /^\d+\.\d+\.\d+$/.test(s.lastVersion) ? s.lastVersion : '',
    whatsNewOff: s.whatsNewOff === true,
    followCheckHours: Math.round(clamp(s.followCheckHours, 1, 168, 4)),
    savedElsewhere: s.savedElsewhere === 'skip' ? 'skip' : 'copy',
    // Consent flags count only when they're really true (a hand-edited "false" mustn't upload).
    keepTypedTags: s.keepTypedTags === true,
    fluffleEnabled: s.fluffleEnabled === true,
    fluffleNsfw: s.fluffleNsfw !== false,
    viewedMode: s.viewedMode === 'show' || s.viewedMode === 'hide' ? s.viewedMode : 'dim',
    viewedKeep: s.viewedKeep !== false,
    viewedHintShown: s.viewedHintShown === true,
    viewedForgetDays: Math.round(clamp(s.viewedForgetDays, 0, 365, 30)),
    autoBackup: s.autoBackup === true,
    backupViewed: s.backupViewed === true,
    sevenZipPath: isLocalPath(s.sevenZipPath) ? s.sevenZipPath : '',
    jxlDir: isLocalPath(s.jxlDir) ? s.jxlDir : '',
    lockIdleMin: [0, 5, 15, 30, 60].includes(Number(s.lockIdleMin)) ? Number(s.lockIdleMin) : 15,
    pinHash: typeof s.pinHash === 'string' && /^[0-9a-f]{64}$/.test(s.pinHash) ? s.pinHash : '',
    pinSalt: typeof s.pinSalt === 'string' && /^[0-9a-f]{32}$/.test(s.pinSalt) ? s.pinSalt : '',
    pinFails: Math.round(clamp(s.pinFails, 0, 1000, 0)),
    pinWaitUntil: Math.round(clamp(s.pinWaitUntil, 0, 8.64e15, 0)),
    slideInterval: Math.round(clamp(s.slideInterval, 2, 60, 6)),
    slideShuffle: s.slideShuffle === true,
    slideLoop: s.slideLoop !== false,
    zoomDelay: [0, 400, 800].includes(Number(s.zoomDelay)) ? Number(s.zoomDelay) : 400,
    theme: THEMES.includes(s.theme) ? s.theme : 'dark',
    font: FONTS.includes(s.font) ? s.font : 'cascadia',
    textScale: TEXT_SCALES.includes(Number(s.textScale)) ? Number(s.textScale) : 100,
    follows: normalizeFollows(s.follows),
    shortcuts: normalizeShortcuts(s.shortcuts),
    readerProgress: normalizeReaderProgress(s.readerProgress),
    presets: normalizePresets(s.presets),
    searchHistory: normalizeHistory(s.searchHistory),
  };
}

// ---------- saved searches and history ----------

const MAX_PRESETS = 200;
const MAX_HISTORY = 50;
const LOOKUP_KINDS = new Set(['pool', 'set', 'fav', 'library', 'post']);
const GROUPS = new Set(['pool', 'artist', 'character', 'copyright', 'species', 'rating']);
// A tag as the app sends it: printable, no spaces, not starting with - or ~ (those are states).
// eslint-disable-next-line no-control-regex -- control characters are exactly what it refuses
const TAG_RE = /^[^\s\x00-\x1f\-~][^\s\x00-\x1f]{0,199}$/;

// eslint-disable-next-line no-control-regex -- control characters are exactly what it removes
const noControl = (/** @type {string} */ s) => s.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, '');

/**
 * A lookup's value, by kind: pool and post ids, a set's short name and a username as
 * Following checks them, a library folder as Category/name (or * for all of it).
 * @param {string} kind @param {string} v
 */
function lookupValueOk(kind, v) {
  if (kind === 'pool' || kind === 'post') return /^[1-9][0-9]{0,9}$/.test(v);
  if (kind === 'set') return FOLLOW_QUERY.set.test(v);
  if (kind === 'fav') return FOLLOW_QUERY.fav.test(v);
  if (v === '*') return true;
  const i = v.indexOf('/');
  if (i < 0 || !CATEGORIES.includes(v.slice(0, i))) return false;
  const name = v.slice(i + 1);
  // A folder name as Library lists it: one level, no control characters or path tricks.
  // eslint-disable-next-line no-control-regex -- see above
  return name.length > 0 && name.length <= 255 && !/[\\/\x00-\x1f]/.test(name) && name !== '.' && name !== '..';
}

/** @param {unknown} v @param {number} max @returns {string[]} */
const tagList = (v, max = 40) => (Array.isArray(v) ? [...new Set(v.filter((t) => typeof t === 'string' && TAG_RE.test(t)).map((t) => t.toLowerCase()))].slice(0, max) : []);

/**
 * @param {unknown} v
 * @returns {SearchState | null}
 */
function normalizeSearchState(v) {
  if (!v || typeof v !== 'object') return null;
  const o = /** @type {Record<string, unknown>} */ (v);
  /** @type {SearchLookup | null} */
  let lookup = null;
  const l = /** @type {Record<string, unknown> | null} */ (o.lookup && typeof o.lookup === 'object' ? o.lookup : null);
  if (l && typeof l.kind === 'string' && LOOKUP_KINDS.has(l.kind) && typeof l.value === 'string' && lookupValueOk(l.kind, l.value)) {
    const name = typeof l.name === 'string' ? noControl(l.name).slice(0, 200) : '';
    lookup = { kind: /** @type {SearchLookup['kind']} */ (l.kind), value: l.value, ...(name ? { name } : {}) };
  }
  else if (o.lookup) return null; // a lookup that doesn't check out: the whole state is dropped
  const ratings = Array.isArray(o.ratings) ? [...new Set(o.ratings.filter((r) => r === 's' || r === 'q' || r === 'e'))] : ['s', 'q', 'e'];
  return {
    lookup,
    on: tagList(o.on), exclude: tagList(o.exclude), any: tagList(o.any),
    ratings: /** @type {Rating[]} */ (ratings.length ? ratings : ['s', 'q', 'e']),
    order: typeof o.order === 'string' && /^order:[a-z_]{1,40}$/.test(o.order) ? o.order : null,
    groupBy: typeof o.groupBy === 'string' && GROUPS.has(o.groupBy) ? o.groupBy : null,
  };
}

/** @param {unknown} v @returns {SearchPreset[]} */
function normalizePresets(v) {
  /** @type {SearchPreset[]} */
  const out = [];
  const names = new Set();
  for (const x of Array.isArray(v) ? v : []) {
    if (out.length >= MAX_PRESETS) break;
    const o = /** @type {Record<string, unknown>} */ (x && typeof x === 'object' ? x : {});
    const name = typeof o.name === 'string' ? noControl(o.name).replace(/\s+/g, ' ').trim() : '';
    const state = normalizeSearchState(o.state);
    if (!name || name.length > 60 || names.has(name.toLowerCase()) || !state) continue;
    names.add(name.toLowerCase());
    out.push({ name, state });
  }
  return out;
}

/** @param {unknown} v @returns {SearchHistoryEntry[]} */
function normalizeHistory(v) {
  /** @type {SearchHistoryEntry[]} */
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(v) ? v : []) {
    if (out.length >= MAX_HISTORY) break;
    const o = /** @type {Record<string, unknown>} */ (x && typeof x === 'object' ? x : {});
    const state = normalizeSearchState(o.state);
    if (!state) continue;
    const key = JSON.stringify(state);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ state, at: Number.isFinite(o.at) && Number(o.at) > 0 ? Math.round(Number(o.at)) : Date.now() });
  }
  return out;
}

// ---------- Reader: where each pool was left ----------

const MAX_READER_PROGRESS = 500;
const FIT_MODES = new Set(['page', 'width', 'scroll']);

/**
 * @param {unknown} v
 * @returns {ReaderProgress | null}
 */
function normalizeProgressEntry(v) {
  if (!v || typeof v !== 'object') return null;
  const o = /** @type {Record<string, unknown>} */ (v);
  const poolId = Number(o.poolId), page = Number(o.page), total = Number(o.total), at = Number(o.updatedAt);
  if (!Number.isSafeInteger(poolId) || poolId <= 0 || !Number.isSafeInteger(total) || total < 1 || total > 100000) return null;
  if (!Number.isSafeInteger(page) || page < 0) return null;
  return {
    poolId, total, page: Math.min(page, total - 1),
    updatedAt: Number.isFinite(at) && at > 0 ? Math.round(at) : Date.now(),
    rtl: o.rtl === true,
    fitMode: typeof o.fitMode === 'string' && FIT_MODES.has(o.fitMode) ? /** @type {ReaderFit} */ (o.fitMode) : 'page',
  };
}

/**
 * Newest first, one per pool, at most 500.
 * @param {unknown} v
 * @returns {ReaderProgress[]}
 */
function normalizeReaderProgress(v) {
  if (!Array.isArray(v)) return [];
  /** @type {Map<number, ReaderProgress>} */
  const by = new Map();
  for (const x of v.slice(0, MAX_READER_PROGRESS * 2)) {
    const e = normalizeProgressEntry(x);
    if (e && (!by.has(e.poolId) || /** @type {ReaderProgress} */ (by.get(e.poolId)).updatedAt < e.updatedAt)) by.set(e.poolId, e);
  }
  return [...by.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_READER_PROGRESS);
}

// ---------- keyboard shortcuts (the user's own keys; defaults live in renderer/shortcuts.js) ----------

const SHORTCUT_IDS = new Set(SHORTCUTS.map((d) => d.id));

/**
 * @param {unknown} v
 * @returns {Record<string, string[]>}
 */
function normalizeShortcuts(v) {
  /** @type {Record<string, string[]>} */
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [id, keys] of Object.entries(v).slice(0, 200)) {
    if (!SHORTCUT_IDS.has(id) || !Array.isArray(keys)) continue;
    const ok = [...new Set(keys.filter((k) => typeof k === 'string' && COMBO_RE.test(k)))].slice(0, 4);
    // [] means "no key"; keys that were all unusable leave the defaults in place.
    if (ok.length || !keys.length) out[id] = ok;
  }
  // A key may do one thing per place: the user's own keys that clash with another action's
  // keys (its own or its default) are dropped, the earlier one winning.
  /** @type {Array<{ contexts: string[], keys: string[] }>} */
  const taken = SHORTCUTS.filter((d) => !Object.hasOwn(out, d.id)).map((d) => ({ contexts: d.contexts, keys: d.keys }));
  const overlaps = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.includes('global') || b.includes('global') || a.some((c) => b.includes(c));
  for (const [id, keys] of Object.entries(out)) {
    const def = /** @type {ShortcutDef} */ (SHORTCUTS.find((d) => d.id === id));
    const kept = keys.filter((k) => !taken.some((t) => t.keys.includes(k) && overlaps(t.contexts, def.contexts)));
    // All of them clashed: back to the action's own keys rather than none.
    if (keys.length && !kept.length) { delete out[id]; taken.push({ contexts: def.contexts, keys: def.keys }); continue; }
    out[id] = kept;
    taken.push({ contexts: def.contexts, keys: kept });
  }
  return out;
}

// ---------- follows ----------

const MAX_FOLLOWS = 200;
const MAX_IDS = 300;
/** @type {Record<FollowKind, RegExp>} what a follow's query may look like, per kind */
const FOLLOW_QUERY = {
  artist: /^[\x21-\x7e\u00a0-\uffff]{1,200}$/,                    // one tag, no spaces
  tag: /^[\x21-\x7e\u00a0-\uffff][\x20-\x7e\u00a0-\uffff]{0,499}$/, // a search
  pool: /^[1-9][0-9]{0,9}$/,
  set: /^[\x21-\x7e]{1,100}$/,
  fav: /^[\x21-\x39\x3b-\x7e]{1,64}$/,
};

/** @param {unknown} v @param {number} max */
// eslint-disable-next-line no-control-regex -- control characters are exactly what it removes
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max) : '');
/** @param {unknown} v */
const postId = (v) => (Number.isSafeInteger(v) && /** @type {number} */ (v) > 0 ? /** @type {number} */ (v) : 0);
/** @param {unknown} v @returns {number[]} */
const idList = (v) => (Array.isArray(v) ? [...new Set(v.map(postId).filter(Boolean))].slice(0, MAX_IDS) : []);

/**
 * A follow from the settings file or the window, cleaned; null when it can't be used.
 * @param {unknown} raw
 * @returns {Follow | null}
 */
function normalizeFollow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const f = /** @type {Record<string, unknown>} */ (raw);
  const kind = /** @type {FollowKind} */ (f.kind);
  if (typeof kind !== 'string' || !Object.hasOwn(FOLLOW_QUERY, kind)) return null;
  const given = text(f.query, 500).replace(/\s+/g, ' ');
  // order: would make "newest first" checks miss posts, so searches are followed without it.
  const query = kind === 'tag' ? stripOrder(given) : given;
  if (!FOLLOW_QUERY[kind].test(query)) return null;
  /** @type {FollowTarget | null} */
  let saveTarget = null;
  const t = f.saveTarget;
  if (t && typeof t === 'object') {
    const tt = /** @type {Record<string, unknown>} */ (t);
    const category = String(tt.category);
    const name = text(tt.name, 200);
    if (CATEGORIES.includes(category) && name) {
      saveTarget = { category, name };
      const pid = postId(tt.poolId);
      if (pid) saveTarget.poolId = pid;
    }
  }
  // A search followed with order: before it was dropped keeps saving where it did.
  if (!saveTarget && query !== given && kind === 'tag') saveTarget = { category: 'Tag', name: given };
  const newIds = idList(f.newIds);
  return {
    id: `${kind}:${query}`,
    kind,
    query,
    label: text(f.label, 200) || query,
    name: text(f.name, 200),
    saveTarget,
    autoSave: f.autoSave === true,
    lastSeenId: postId(f.lastSeenId),
    knownIds: idList(f.knownIds),
    newIds,
    newCount: newIds.length,
    lastChecked: Number.isFinite(f.lastChecked) && /** @type {number} */ (f.lastChecked) > 0 ? /** @type {number} */ (f.lastChecked) : 0,
    lastError: text(f.lastError, 300),
  };
}

/**
 * A search without its order: terms (order:score, order:random...).
 * @param {string} q
 */
function stripOrder(q) { return q.split(' ').filter((t) => !/^-?order:/i.test(t)).join(' '); }

/**
 * @param {unknown} list
 * @returns {Follow[]}
 */
function normalizeFollows(list) {
  if (!Array.isArray(list)) return [];
  /** @type {Map<string, Follow>} */
  const out = new Map();
  for (const raw of list) {
    const f = normalizeFollow(raw);
    if (f && !out.has(f.id)) out.set(f.id, f);
    if (out.size >= MAX_FOLLOWS) break;
  }
  return [...out.values()];
}

/** @type {NodeJS.Timeout | null} */
let pendingSaveTimer = null;

/**
 * Replaces the follows. Only main/follows.js calls this; the window can't set follows
 * through update(). Written a few seconds later, once for a whole round of changes
 * (flush() writes it straight away).
 * @param {Follow[]} list
 * @returns {Follow[]}
 */
function setFollows(list) {
  current = { ...get(), follows: normalizeFollows(list) };
  if (!pendingSaveTimer) pendingSaveTimer = setTimeout(flush, 3000);
  return current.follows;
}

/**
 * Records where a pool was left in the Reader (written a few seconds later, like follows).
 * @param {unknown} entry
 * @returns {ReaderProgress | null}
 */
function setReaderProgress(entry) {
  const e = normalizeProgressEntry(entry);
  if (!e) return null;
  e.updatedAt = Date.now();
  current = { ...get(), readerProgress: normalizeReaderProgress([e, ...get().readerProgress.filter((x) => x.poolId !== e.poolId)]) };
  if (!pendingSaveTimer) pendingSaveTimer = setTimeout(flush, 3000);
  return e;
}

/**
 * History of searches: held back like follows (written within 3 s, or on quit), so a
 * search doesn't rewrite settings.json (and re-encrypt the key) every time.
 * @param {unknown} list
 * @returns {SearchHistoryEntry[]}
 */
function setSearchHistory(list) {
  current = { ...get(), searchHistory: normalizeHistory(list) };
  if (!pendingSaveTimer) pendingSaveTimer = setTimeout(flush, 3000);
  return current.searchHistory;
}

/** @param {unknown} poolId @returns {ReaderProgress | null} */
function readerProgress(poolId) {
  return get().readerProgress.find((x) => x.poolId === Number(poolId)) || null;
}

/** Writes changes setFollows or setReaderProgress are holding back, if any. */
function flush() {
  if (!pendingSaveTimer) return;
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = null;
  save(get());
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
  // The PIN's hash and tries change only through main/lock.js.
  /** @type {Record<string, any>} */
  const base = defaults();
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    // Follows and Reader progress change only through their own calls.
    if (!Object.hasOwn(base, k) || v === undefined || k === 'follows' || k === 'readerProgress' || LOCK_KEYS.has(k)) continue;
    if (k === 'shortcuts') { out.shortcuts = normalizeShortcuts(v); continue; }
    if (k === 'presets') { out.presets = normalizePresets(v); continue; }
    if (k === 'searchHistory') { out.searchHistory = normalizeHistory(v); continue; }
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
    } else if ((k === 'sevenZipPath' || k === 'jxlDir') && typeof v === 'string') {
      // Programs the app runs: only from a folder on this computer (or blank: find them).
      if (!v.trim() || isLocalPath(v.trim())) out[k] = v.trim();
    } else if (typeof v === typeof want) out[k] = typeof v === 'string' && (k === 'username' || k === 'apiKey') ? v.trim() : v;
  }
  if (out.username !== undefined && !validUsername(out.username)) throw new Error('The username can only use letters, numbers and symbols: no spaces, colons or accented letters');
  if (out.apiKey !== undefined && !validApiKey(out.apiKey)) throw new Error('That API key has characters an e621 key never has (spaces or non-ASCII). Copy it again from your e621 account page');
  return out;
}

/**
 * How the window looks: also answered while the app is locked, so the lock screen matches.
 * @param {Settings} [s]
 * @param {boolean} [systemDark] the OS uses a dark theme (for 'system')
 * @returns {Appearance}
 */
function appearance(s = get(), systemDark = true) {
  return { theme: s.theme, systemDark, dark: s.theme === 'dark' || (s.theme === 'system' && systemDark), font: s.font, textScale: s.textScale };
}

/**
 * The settings as the window sees them: the API key never leaves this process.
 * @param {Settings} [s]
 * @returns {UiSettings}
 */
function forUi(s = get()) {
  /** @type {Partial<Settings>} */
  const rest = { ...s };
  delete rest.apiKey;
  delete rest.follows;
  delete rest.readerProgress;
  for (const k of LOCK_KEYS) delete /** @type {Record<string, unknown>} */ (rest)[k];
  return { .../** @type {Omit<Settings, 'apiKey' | 'follows' | 'readerProgress'>} */ (rest), apiKey: '', hasApiKey: !!s.apiKey };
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
  // This write includes any follow changes still waiting.
  if (pendingSaveTimer) { clearTimeout(pendingSaveTimer); pendingSaveTimer = null; }
  save(next);
  return next;
}

/** Settings only main/lock.js may change. */
const LOCK_KEYS = new Set(['pinHash', 'pinSalt', 'pinFails', 'pinWaitUntil']);

/**
 * The PIN lock's own state, written straight away.
 * @param {{ pinHash?: string, pinSalt?: string, pinFails?: number, pinWaitUntil?: number }} patch
 */
function setLockState(patch) {
  const next = normalize({ ...get(), ...patch });
  current = next;
  if (pendingSaveTimer) { clearTimeout(pendingSaveTimer); pendingSaveTimer = null; }
  save(next);
}

/**
 * A backup being restored. patch is already through clean(). Replace starts from the
 * defaults (keeping the username and key unless the backup has them); Merge starts from
 * what's here now. Follows and Reader progress are given whole.
 * @param {SettingsPatch} patch
 * @param {{ replace: boolean, follows: Follow[], readerProgress: ReaderProgress[] }} parts
 * @returns {Settings}
 */
function restore(patch, { replace, follows, readerProgress: progress }) {
  const prev = get();
  // Replace starts from the defaults, but never touches the sign-in (unless the backup has
  // one), the PIN lock or the program locations: none of those come from a backup.
  const base = replace ? {
    ...defaults(), username: prev.username, apiKey: prev.apiKey, keyReentrySkipped: prev.keyReentrySkipped, lastVersion: prev.lastVersion,
    pinHash: prev.pinHash, pinSalt: prev.pinSalt, pinFails: prev.pinFails, pinWaitUntil: prev.pinWaitUntil,
    sevenZipPath: prev.sevenZipPath, jxlDir: prev.jxlDir,
  } : prev;
  if (patch.apiKey !== undefined) unreadableKeyEnc = '';
  const next = normalize({
    ...base,
    ...patch,
    lastVersion: prev.lastVersion, // this install's, never a backup's
    saveRoots: { ...base.saveRoots, ...patch.saveRoots },
    browse: { ...base.browse, ...patch.browse },
    defaultRatings: { ...base.defaultRatings, ...patch.defaultRatings },
    // Merge: the backup's own keys are added to yours (normalize drops any that clash).
    shortcuts: replace ? (patch.shortcuts || {}) : { ...base.shortcuts, ...patch.shortcuts },
    follows,
    readerProgress: progress,
    firstRun: false,
    keyReentry: false,
  });
  current = next;
  if (pendingSaveTimer) { clearTimeout(pendingSaveTimer); pendingSaveTimer = null; }
  save(next);
  return next;
}

module.exports = { appearance, LOCK_KEYS, setLockState, restore, clean, normalizeFollows, normalizeHistory, normalizeReaderProgress, load, get, update, forUi, keyStorage, CATEGORIES, defaults, normalizeFollow, setFollows, flush, stripOrder, MAX_FOLLOWS, setReaderProgress, readerProgress, setSearchHistory, MAX_PRESETS, normalizePresets, normalizeSearchState };
