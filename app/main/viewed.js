'use strict';
// Posts you've looked at (at least a second in the viewer or the Reader), so the grid can
// dim or hide them. Kept in userData/viewed.json as { "<id>": <epoch seconds> }, newest
// last, at most 100,000; entries older than the "forget after" setting are dropped.
// Written at most every 10 s and on quit, through a temporary file (like record.json).

const path = require('path');
const { app } = require('electron');
const settings = require('./settings');
const { errorMessage, readJsonFile, jsonStore } = require('./util');

const MAX = 100000;
const WRITE_DELAY_MS = 10000;

/** id -> epoch seconds, oldest first. @type {Map<number, number>} */
let seen = new Map();
/** Set while loading, so the first list waits for the file. @type {Promise<void> | null} */
let loading = null;
/** When the last full pass ran (a full pass also catches entries out of order after a clock change). */
let lastFull = 0;
const store = jsonStore(() => Object.fromEntries(seen), WRITE_DELAY_MS);

const isId = (/** @type {unknown} */ n) => Number.isSafeInteger(n) && Number(n) > 0;
const now = () => Math.floor(Date.now() / 1000);
/** Settings: keep a viewed list at all. */
const keeping = () => settings.get().viewedKeep !== false;

/** @param {unknown} raw @returns {Map<number, number>} */
function normalize(raw) {
  /** @type {Array<[number, number]>} */
  const list = [];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const id = Number(k), at = Number(v);
      if (/^[1-9]\d{0,11}$/.test(k) && isId(id) && Number.isFinite(at) && at > 0) list.push([id, Math.floor(at)]);
    }
  }
  list.sort((a, b) => a[1] - b[1]);
  return new Map(list.slice(-MAX));
}

/**
 * Drops entries past the "forget after" setting and over the cap. The cheap trim stops at
 * the first entry new enough (they're oldest first); a full pass also catches entries out of
 * order, which only happens if the clock moved, so it runs on load and when the clock seems
 * to have gone back.
 * @param {boolean} [full] @returns {boolean} changed
 */
function prune(full = false) {
  const days = settings.get().viewedForgetDays;
  const t = now();
  if (t < lastFull) full = true; // the clock went back
  let changed = false;
  if (days > 0) {
    const cut = t - days * 86400;
    for (const [id, at] of seen) { if (at >= cut) break; seen.delete(id); changed = true; }
    if (full) for (const [id, at] of seen) if (at < cut) { seen.delete(id); changed = true; }
  }
  if (full) lastFull = t;
  while (seen.size > MAX) { seen.delete(/** @type {number} */ (seen.keys().next().value)); changed = true; }
  return changed;
}

/**
 * Reads viewed.json. Not JSON: kept as viewed.json.bad-<time>, start empty. Any other
 * problem (busy, no permission): this session's views are kept in memory and the file is
 * left alone, so a passing lock can't wipe it.
 */
function load() {
  const file = path.join(app.getPath('userData'), 'viewed.json');
  loading = (async () => {
    const r = await readJsonFile(file);
    const folder = path.dirname(file);
    // Told to the window once, like the removed list (record.json).
    if (r.status === 'corrupt') problem = { message: `Your list of viewed posts couldn't be read, so it starts empty: posts you've seen aren't faded any more. The old file was kept as ${path.basename(r.bad || '')}; Restore in Settings can bring the list back from a backup.`, folder };
    else if (r.status === 'stuck') problem = { message: 'Your list of viewed posts couldn\'t be read, and the file couldn\'t be moved aside, so it\'s left as it is: posts you view this session are forgotten when you quit.', folder };
    else if (r.status === 'error') problem = { message: `Your list of viewed posts couldn't be opened (${errorMessage(r.error)}). It's left as it is: posts you view this session are forgotten when you quit. Restart the app to try again.`, folder };
    const early = seen; // marked while loading
    seen = normalize(r.raw ?? {});
    for (const [id, at] of early) { seen.delete(id); seen.set(id, at); }
    store.open(file, r.status === 'stuck' || r.status === 'error');
    if (prune(true) || early.size) store.schedule();
  })();
  return loading;
}

const ready = () => loading || Promise.resolve();

/** @type {{ message: string, folder: string } | null} */
let problem = null;
/** The problem reading the file at start, once (after it has been read). @returns {Promise<{ message: string, folder: string } | null>} */
async function takeProblem() { await ready(); const p = problem; problem = null; return p; }

/** @param {unknown} ids @returns {number} how many were new */
function mark(ids) {
  if (!keeping()) return 0;
  const at = now();
  let n = 0;
  for (const x of Array.isArray(ids) ? ids.slice(0, 1000) : []) {
    const id = Number(x);
    if (!isId(id)) continue;
    if (!seen.has(id)) n++;
    seen.delete(id); seen.set(id, at); // newest last
  }
  prune();
  store.schedule();
  return n;
}

/** Every viewed id, once the file has been read. @returns {Promise<number[]>} */
async function list() {
  await ready();
  if (prune(settings.get().viewedForgetDays !== lastDays)) store.schedule();
  lastDays = settings.get().viewedForgetDays;
  return [...seen.keys()];
}
let lastDays = -1;

/** What the last clear() took, for Undo (this session only). @type {Map<number, number> | null} */
let cleared = null;

/** Forgets everything. @returns {number} how many */
function clear() {
  const n = seen.size;
  if (n) cleared = seen;
  seen = new Map();
  store.schedule();
  return n;
}

/** Undo for clear(): puts them back, with anything viewed since. @returns {number} how many there are now */
function undoClear() {
  if (!cleared) return seen.size;
  const back = cleared;
  cleared = null;
  for (const [id, at] of seen) { back.delete(id); back.set(id, at); }
  seen = back;
  prune(true);
  store.schedule();
  return seen.size;
}

/**
 * Restores viewed posts from a backup: added (the later time wins), or in place of these.
 * @param {unknown} raw @param {boolean} replace @returns {number} how many there are now
 */
function importAll(raw, replace) {
  const got = normalize(raw);
  if (!replace) for (const [id, at] of seen) if (!got.has(id) || /** @type {number} */ (got.get(id)) < at) got.set(id, at);
  seen = normalize(Object.fromEntries(got)); // back in time order
  prune(true);
  store.schedule();
  return seen.size;
}

/** For backups. @returns {Record<string, number>} */
const exportAll = () => Object.fromEntries(seen);

const flush = () => store.flush();
const flushSync = () => store.flushSync();

module.exports = { importAll, load, ready, takeProblem, mark, list, clear, undoClear, flush, flushSync, exportAll, normalize, MAX };
