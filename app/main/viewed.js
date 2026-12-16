'use strict';
// Posts you've looked at (at least a second in the viewer or the Reader), so the grid can
// dim or hide them. Kept in userData/viewed.json as { "<id>": <epoch seconds> }, newest
// last, at most 100,000; entries older than the "forget after" setting are dropped.
// Written at most every 10 s and on quit, through a temporary file (like record.json).

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { app } = require('electron');
const settings = require('./settings');

const MAX = 100000;
const WRITE_DELAY_MS = 10000;

/** id -> epoch seconds, oldest first. @type {Map<number, number>} */
let seen = new Map();
let file = '';
let loaded = false;
let version = 0;
let written = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
/** @type {Promise<void>} */
let writing = Promise.resolve();

const isId = (/** @type {unknown} */ n) => Number.isSafeInteger(n) && Number(n) > 0;
const now = () => Math.floor(Date.now() / 1000);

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

/** Drops entries past the "forget after" setting and over the cap. @returns {boolean} changed */
function prune() {
  const days = settings.get().viewedForgetDays;
  let changed = false;
  if (days > 0) {
    const cut = now() - days * 86400;
    for (const [id, at] of seen) { if (at >= cut) break; seen.delete(id); changed = true; } // oldest first
    // Not quite sorted if the clock moved: a full pass catches the rest.
    for (const [id, at] of seen) if (at < cut) { seen.delete(id); changed = true; }
  }
  while (seen.size > MAX) { seen.delete(/** @type {number} */ (seen.keys().next().value)); changed = true; }
  return changed;
}

async function load() {
  file = path.join(app.getPath('userData'), 'viewed.json');
  /** @type {unknown} */
  let raw = {};
  try {
    let text = await fsp.readFile(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    raw = JSON.parse(text);
  } catch { /* none yet, or unreadable: start empty (this list is only a convenience) */ }
  const early = seen; // marked while loading
  seen = normalize(raw);
  for (const [id, at] of early) { seen.delete(id); seen.set(id, at); }
  loaded = true;
  if (prune() || early.size) schedule();
}

function schedule() {
  version++;
  if (!timer) timer = setTimeout(() => { timer = null; flush(); }, WRITE_DELAY_MS);
}

const serial = () => JSON.stringify(Object.fromEntries(seen));

/** @returns {Promise<void>} */
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!loaded || version === written) return writing;
  const v = version;
  const text = serial();
  writing = writing.then(async () => {
    if (v <= written) return;
    const tmp = `${file}.${process.pid}.${v}.tmp`;
    try {
      await fsp.writeFile(tmp, text);
      if (v > written) { fs.renameSync(tmp, file); written = v; } else await fsp.rm(tmp, { force: true });
    } catch { await fsp.rm(tmp, { force: true }).catch(() => { /* nothing to clean */ }); }
  });
  return writing;
}

/** On quit. */
function flushSync() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!loaded || version <= written) return;
  const tmp = `${file}.${process.pid}.sync.tmp`;
  try { fs.writeFileSync(tmp, serial()); fs.renameSync(tmp, file); written = version; }
  catch { try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ } }
}

/** @param {unknown} ids @returns {number} how many were new */
function mark(ids) {
  const at = now();
  let n = 0;
  for (const x of Array.isArray(ids) ? ids.slice(0, 1000) : []) {
    const id = Number(x);
    if (!isId(id)) continue;
    if (!seen.has(id)) n++;
    seen.delete(id); seen.set(id, at); // newest last
  }
  prune();
  schedule();
  return n;
}

/** Every viewed id. @returns {number[]} */
const list = () => { if (prune()) schedule(); return [...seen.keys()]; };

/** Forgets everything. @returns {number} how many */
function clear() {
  const n = seen.size;
  seen = new Map();
  schedule();
  return n;
}

/** For backups. @returns {Record<string, number>} */
const exportAll = () => Object.fromEntries(seen);

module.exports = { load, mark, list, clear, flush, flushSync, exportAll, normalize, MAX };
