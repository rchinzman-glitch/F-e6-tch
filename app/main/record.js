'use strict';
// The saved and removed record (userData/record.json):
//   saved:   id -> { md5, folders[] }   rebuilt from every library scan
//   removed: id -> { md5, at, reason }  posts you removed; never fetched again on their own
//   ignored: id -> better id            "Ignore" in Tidy up's Better versions
// Get-E6 -RecordPath reads the same file to skip removed posts.

const path = require('path');
const { app } = require('electron');
const { readJson, writeJsonAtomic } = require('./util');

const MAX_REMOVED = 200000;
const MAX_IGNORED = 50000;
const WRITE_DELAY_MS = 2000;

/** @type {RecordFile} */
let rec = { saved: {}, removed: {}, ignored: {} };
let file = '';
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
/** @type {Promise<void>} */
let writing = Promise.resolve();

/** @param {unknown} v */
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, any>} */ (v) : {});
/** @param {string} k */
const isId = (k) => /^[1-9]\d{0,11}$/.test(k);
/** @param {unknown} v */
const md5Or = (v) => (typeof v === 'string' && /^[0-9a-f]{32}$/i.test(v) ? v.toLowerCase() : null);

/** @param {unknown} raw @returns {RecordFile} */
function normalize(raw) {
  const r = obj(raw);
  /** @type {RecordFile} */
  const out = { saved: {}, removed: {}, ignored: {} };
  for (const [k, v] of Object.entries(obj(r.removed))) {
    if (!isId(k)) continue;
    const o = obj(v);
    out.removed[k] = { md5: md5Or(o.md5), at: Number.isFinite(o.at) && o.at > 0 ? Math.round(o.at) : 0, reason: typeof o.reason === 'string' ? o.reason.slice(0, 200) : '' };
  }
  capRemoved(out);
  for (const [k, v] of Object.entries(obj(r.ignored)).slice(0, MAX_IGNORED)) if (isId(k) && Number.isSafeInteger(v) && Number(v) > 0) out.ignored[k] = Number(v);
  for (const [k, v] of Object.entries(obj(r.saved))) {
    if (!isId(k)) continue;
    const o = obj(v);
    out.saved[k] = { md5: md5Or(o.md5), folders: Array.isArray(o.folders) ? o.folders.filter((f) => typeof f === 'string').slice(0, 50) : [] };
  }
  return out;
}

/** Keeps the newest 200k removed entries. @param {RecordFile} r */
function capRemoved(r) {
  const keys = Object.keys(r.removed);
  if (keys.length <= MAX_REMOVED) return;
  keys.sort((a, b) => r.removed[a].at - r.removed[b].at);
  for (const k of keys.slice(0, keys.length - MAX_REMOVED)) delete r.removed[k];
}

async function load() {
  file = path.join(app.getPath('userData'), 'record.json');
  rec = normalize(await readJson(file, {}));
}

function schedule() {
  if (!timer) timer = setTimeout(() => { timer = null; flush(); }, WRITE_DELAY_MS);
}

/** Writes pending changes now. @returns {Promise<void>} */
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!file) return writing;
  const snapshot = JSON.parse(JSON.stringify(rec));
  writing = writing.then(() => writeJsonAtomic(file, snapshot, false)).catch(() => { /* next change writes again */ });
  return writing;
}

/**
 * Rebuilds the saved half from a full library scan.
 * @param {Iterable<LibraryRecord>} all  every location of every saved post
 */
function setSaved(all) {
  /** @type {Record<string, RecordSaved>} */
  const saved = {};
  for (const r of all) {
    const k = String(r.id);
    const s = saved[k] || (saved[k] = { md5: r.md5 ? r.md5.toLowerCase() : null, folders: [] });
    const f = `${r.category}/${r.target}`;
    if (!s.folders.includes(f)) s.folders.push(f);
  }
  rec.saved = saved;
  schedule();
}

/** @param {unknown} id */
const isRemoved = (id) => Object.hasOwn(rec.removed, String(Number(id)));

/** @param {unknown} ids @returns {number[]} */
function removedOf(ids) { return (Array.isArray(ids) ? ids : []).map(Number).filter((id) => Number.isSafeInteger(id) && isRemoved(id)); }

/**
 * @param {Array<{ id: number, md5?: string | null, reason?: string }>} list
 */
function addRemoved(list) {
  const at = Date.now();
  for (const x of list) if (Number.isSafeInteger(x.id) && x.id > 0) rec.removed[String(x.id)] = { md5: md5Or(x.md5), at, reason: (x.reason || '').slice(0, 200) };
  capRemoved(rec);
  schedule();
}

/** Un-remove: these may be saved again. @param {unknown} ids @returns {number} how many */
function unremove(ids) {
  let n = 0;
  for (const id of Array.isArray(ids) ? ids : []) { const k = String(Number(id)); if (Object.hasOwn(rec.removed, k)) { delete rec.removed[k]; n++; } }
  if (n) schedule();
  return n;
}

/** Newest first. @param {number} [limit] @returns {RemovedEntry[]} */
function listRemoved(limit = 5000) {
  return Object.entries(rec.removed).map(([k, v]) => ({ id: Number(k), ...v }))
    .sort((a, b) => b.at - a.at).slice(0, Math.max(1, Math.min(MAX_REMOVED, Number(limit) || 5000)));
}

/** @param {number} id @param {number} better */
function ignore(id, better) {
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(better)) return;
  rec.ignored[String(id)] = better;
  const keys = Object.keys(rec.ignored);
  if (keys.length > MAX_IGNORED) delete rec.ignored[keys[0]];
  schedule();
}
/** @param {number} id @param {number} better */
const isIgnored = (id, better) => rec.ignored[String(id)] === better;

/** For backups. */
const removedRaw = () => JSON.parse(JSON.stringify(rec.removed));

module.exports = { load, flush, setSaved, isRemoved, removedOf, addRemoved, unremove, listRemoved, ignore, isIgnored, removedRaw, MAX_REMOVED };
