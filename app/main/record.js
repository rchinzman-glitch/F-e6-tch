'use strict';
// The saved and removed record (userData/record.json):
//   saved:   id -> { md5, folders[] }   rebuilt from every library scan
//   removed: id -> { md5, at, reason }  posts you removed; never fetched again on their own
//   ignored: [[id, better id], ...]     "Ignore" in Tidy up's Better versions, oldest first
// Get-E6 -RecordPath reads the same file to skip removed posts.

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { app } = require('electron');
const { writeJsonAtomic } = require('./util');

const MAX_REMOVED = 200000;
const MAX_IGNORED = 50000;
const WRITE_DELAY_MS = 2000;

/** @type {{ saved: Record<string, RecordSaved>, removed: Record<string, RecordRemoved>, ignored: Map<number, number> }} */
let rec = { saved: {}, removed: {}, ignored: new Map() };
/** Set once the file has been read: nothing is written before that. */
let file = '';
/** A message for the window when the file couldn't be read. @type {string | null} */
let problem = null;
let savedKey = '';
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

/** @param {unknown} raw */
function normalize(raw) {
  const r = obj(raw);
  /** @type {typeof rec} */
  const out = { saved: {}, removed: {}, ignored: new Map() };
  for (const [k, v] of Object.entries(obj(r.removed))) {
    if (!isId(k)) continue;
    const o = obj(v);
    out.removed[k] = { md5: md5Or(o.md5), at: Number.isFinite(o.at) && o.at > 0 ? Math.round(o.at) : 0, reason: typeof o.reason === 'string' ? o.reason.slice(0, 200) : '' };
  }
  capRemoved(out);
  // Pairs, oldest first (an object from 0.3 betas is read too).
  const pairs = Array.isArray(r.ignored) ? r.ignored : Object.entries(obj(r.ignored));
  for (const pair of pairs.slice(-MAX_IGNORED)) {
    if (!Array.isArray(pair)) continue;
    const id = Number(pair[0]), better = Number(pair[1]);
    if (isId(String(id)) && isId(String(better))) out.ignored.set(id, better);
  }
  for (const [k, v] of Object.entries(obj(r.saved))) {
    if (!isId(k)) continue;
    const o = obj(v);
    out.saved[k] = { md5: md5Or(o.md5), folders: Array.isArray(o.folders) ? o.folders.filter((f) => typeof f === 'string').slice(0, 50) : [] };
  }
  return out;
}

/** Keeps the newest 200k removed entries. @param {typeof rec} r */
function capRemoved(r) {
  const keys = Object.keys(r.removed);
  if (keys.length <= MAX_REMOVED) return;
  keys.sort((a, b) => r.removed[a].at - r.removed[b].at);
  for (const k of keys.slice(0, keys.length - MAX_REMOVED)) delete r.removed[k];
}

/**
 * Reads the file. One that can't be read is kept as record.json.bad (never overwritten
 * by the next scan), and the window is told.
 */
async function load() {
  const f = path.join(app.getPath('userData'), 'record.json');
  /** @type {unknown} */
  let raw = {};
  try {
    let text = await fsp.readFile(f, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    raw = JSON.parse(text);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') {
      const bad = path.join(path.dirname(f), `record.json.bad-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      await fsp.rename(f, bad).catch(() => { /* left in place; still not read */ });
      problem = `Your list of removed posts couldn't be read, so it starts empty. The old file was kept as ${path.basename(bad)} in the app's data folder.`;
    }
  }
  const r = normalize(raw);
  // Anything recorded while the file was being read is kept.
  rec = { saved: Object.keys(rec.saved).length ? rec.saved : r.saved, removed: { ...r.removed, ...rec.removed }, ignored: new Map([...r.ignored, ...rec.ignored]) };
  file = f;
}

/** The problem reading the file at start, once. @returns {string | null} */
function takeProblem() { const p = problem; problem = null; return p; }

function schedule() {
  if (!timer) timer = setTimeout(() => { timer = null; flush(); }, WRITE_DELAY_MS);
}

/** Writes pending changes now. @returns {Promise<void>} */
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!file) return writing;
  const snapshot = serial();
  writing = writing.then(() => writeJsonAtomic(file, snapshot, false)).catch(() => { /* next change writes again */ });
  return writing;
}

const serial = () => JSON.parse(JSON.stringify({ saved: rec.saved, removed: rec.removed, ignored: [...rec.ignored] }));

/** On quit: written before the process ends (temp file, then rename). */
function flushSync() {
  if (!timer || !file) return;
  clearTimeout(timer); timer = null;
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(serial())); fs.renameSync(tmp, file); }
  catch { try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ } }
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
  // Written only when it changed (most scans change nothing).
  const key = JSON.stringify(saved);
  if (key === savedKey) return;
  savedKey = key;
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

const removedCount = () => Object.keys(rec.removed).length;

/** @param {number} id @param {number} better */
function ignore(id, better) {
  if (!isId(String(id)) || !isId(String(better))) return;
  rec.ignored.delete(id); // re-added as the newest
  rec.ignored.set(id, better);
  if (rec.ignored.size > MAX_IGNORED) rec.ignored.delete(/** @type {number} */ (rec.ignored.keys().next().value)); // the oldest
  schedule();
}
/** @param {number} id @param {number} better */
const isIgnored = (id, better) => rec.ignored.get(id) === better;

/** For backups. */
const removedRaw = () => JSON.parse(JSON.stringify(rec.removed));

module.exports = { load, flush, flushSync, takeProblem, setSaved, isRemoved, removedOf, addRemoved, unremove, listRemoved, removedCount, ignore, isIgnored, removedRaw, MAX_REMOVED };
