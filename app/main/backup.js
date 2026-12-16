'use strict';
// Backup and restore of everything the app keeps besides saved posts: settings, follows,
// saved searches, history, Reader progress, the removed list and (if chosen) viewed posts.
//
// A backup is JSON: { app, format: 1, version, createdAt, settings, follows, presets,
// history, readerProgress, viewed?, record: { removed } }. The API key is left out unless
// the user ticks "Include API key". Restoring never takes the file as it is: every part goes
// through the same cleaning as the app's own files, and unknown keys are ignored.
//
// Before a restore the current state is backed up to userData/backups (before-restore-*),
// which "Undo last restore" puts back. Optional weekly backups go there too (auto-*), the
// newest 5 of each kind kept, never with the key.

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { app } = require('electron');
const settings = require('./settings');
const record = require('./record');
const viewed = require('./viewed');
const follows = require('./follows');
const { writeJsonAtomic, isLocalPath } = require('./util');

/** Never in a backup and never restored: programs the app runs, and the PIN lock. */
const MACHINE_KEYS = ['sevenZipPath', 'jxlDir', ...settings.LOCK_KEYS];

const APP_NAME = 'F-e6-tch';
const FORMAT = 1;
const MAX_BYTES = 50 * 1024 * 1024;
const KEEP = 5;
const WEEK_MS = 7 * 24 * 3600e3;

const folder = () => path.join(app.getPath('userData'), 'backups');

/**
 * The backup of what's here now.
 * @param {{ includeKey?: boolean, includeViewed?: boolean }} opts
 */
function build({ includeKey = false, includeViewed = false } = {}) {
  const s = settings.get();
  /** @type {Record<string, unknown>} */
  const st = { ...s };
  for (const k of ['follows', 'readerProgress', 'presets', 'searchHistory', 'firstRun', 'keyReentry', 'apiKey', ...MACHINE_KEYS]) delete st[k];
  if (includeKey && s.apiKey) st.apiKey = s.apiKey;
  return {
    app: APP_NAME,
    format: FORMAT,
    version: app.getVersion(),
    createdAt: new Date().toISOString(),
    includesKey: !!st.apiKey,
    settings: st,
    follows: s.follows,
    presets: s.presets,
    history: s.searchHistory,
    readerProgress: s.readerProgress,
    ...(includeViewed ? { viewed: viewed.exportAll() } : {}),
    record: { removed: record.removedRaw() },
  };
}

/** @param {string} kind e.g. auto, before-restore */
function stamp(kind) { return `${kind}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`; }

/** Keeps the newest KEEP backups of a kind. @param {string} kind */
async function trim(kind) {
  const names = (await fsp.readdir(folder()).catch(() => /** @type {string[]} */ ([]))).filter((n) => n.startsWith(`${kind}-`) && n.endsWith('.json')).sort();
  for (const n of names.slice(0, Math.max(0, names.length - KEEP))) await fsp.rm(path.join(folder(), n), { force: true }).catch(() => { /* next time */ });
}

/** Writes a backup into userData/backups. @param {string} kind @param {{ includeViewed?: boolean }} opts */
async function writeInternal(kind, opts) {
  await fsp.mkdir(folder(), { recursive: true });
  const f = path.join(folder(), stamp(kind));
  await writeJsonAtomic(f, build({ includeKey: false, ...opts }), false);
  await trim(kind);
  return f;
}

/** Saves a backup where the user chose. @param {string} file @param {{ includeKey?: boolean, includeViewed?: boolean }} opts */
async function saveTo(file, opts) {
  // With the key: owner-only from the first byte (Linux and macOS; Windows ignores the mode).
  await writeJsonAtomic(file, build(opts), true, opts.includeKey ? 0o600 : undefined);
  return file;
}

// ---------- reading a backup ----------

/** Backups read and waiting for the user's choice: token -> plan. @type {Map<string, { plan: Plan, at: number }>} */
const pending = new Map();

/**
 * @typedef {object} Plan
 * @property {SettingsPatch} settings  without the save folders, which go through the folder step
 * @property {Record<string, string>} folders  the backup's save folders
 * @property {Follow[]} follows
 * @property {SearchPreset[]} presets
 * @property {SearchHistoryEntry[]} history
 * @property {ReaderProgress[]} readerProgress
 * @property {Record<string, number> | null} viewed
 * @property {Record<string, RecordRemoved> | null} removed
 */

/** @param {unknown} v */
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, any>} */ (v) : null);

/**
 * Cleans a backup into what a restore may apply.
 * @param {unknown} raw
 * @returns {Plan}
 */
function toPlan(raw) {
  const b = obj(raw);
  if (!b || b.app !== APP_NAME) throw new Error('That file isn\'t a backup from this app.');
  if (b.format !== FORMAT) throw new Error(`That backup is in a format this version doesn't know (${String(b.format)}). Update the app and try again.`);
  const st = { ...(obj(b.settings) || {}) };
  for (const k of MACHINE_KEYS) delete st[k];
  // The username and key go together: a backup without the key keeps yours.
  if (typeof st.apiKey !== 'string' || !st.apiKey) { delete st.apiKey; delete st.username; }
  /** @type {SettingsPatch} */
  let patch;
  // clean() refuses a bad username or key outright: then the rest is used without them.
  try { patch = settings.clean(st); } catch { delete st.apiKey; delete st.username; patch = settings.clean(st); }
  delete patch.presets; delete patch.searchHistory;
  const folders = /** @type {Record<string, string>} */ ({ ...(patch.saveRoots || {}) });
  delete patch.saveRoots;
  const removedRaw = obj(b.record)?.removed;
  return {
    settings: patch,
    folders,
    follows: settings.normalizeFollows(b.follows),
    presets: settings.normalizePresets(b.presets),
    history: settings.normalizeHistory(b.history),
    readerProgress: settings.normalizeReaderProgress(b.readerProgress),
    viewed: obj(b.viewed) ? Object.fromEntries(viewed.normalize(b.viewed)) : null,
    removed: obj(removedRaw) ? record.normalizeRemoved(removedRaw) : null,
  };
}

/**
 * Reads a backup file, and says what's in it.
 * @param {string} file
 */
async function open(file) {
  const st = await fsp.stat(file);
  if (st.size > MAX_BYTES) throw new Error('That file is over 50 MB, too big to be a backup from this app.');
  /** @type {any} */
  let raw;
  try {
    let text = await fsp.readFile(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    raw = JSON.parse(text);
  } catch { throw new Error('That file isn\'t valid JSON, so it isn\'t a backup from this app.'); }
  const plan = toPlan(raw);
  for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60e3) pending.delete(k);
  const token = crypto.randomBytes(12).toString('hex');
  pending.set(token, { plan, at: Date.now() });
  // The backup's save folders that differ from these. Network and device paths are never
  // looked at (Windows would send the user's sign-in to that server).
  /** @type {BackupSummary['folders']} */
  const folders = [];
  const here = settings.get().saveRoots;
  for (const [category, p] of Object.entries(plan.folders)) {
    const current = here[category] || '';
    if (p === current) continue;
    const state = !isLocalPath(p) ? 'network' : (await fsp.stat(p).then((x) => x.isDirectory(), () => false)) ? 'ok' : 'missing';
    folders.push({ category, path: p, current, state });
  }
  const s = obj(raw) || {};
  const cur = settings.get();
  return {
    token,
    file: path.basename(file),
    createdAt: typeof s.createdAt === 'string' ? s.createdAt.slice(0, 40) : '',
    version: typeof s.version === 'string' ? s.version.slice(0, 20) : '',
    includesKey: typeof plan.settings.apiKey === 'string' && !!plan.settings.apiKey,
    account: typeof plan.settings.apiKey === 'string' && plan.settings.apiKey ? plan.settings.username || '' : '',
    /** The account the backup's key is for, when it isn't the one signed in now. */
    otherAccount: typeof plan.settings.apiKey === 'string' && plan.settings.apiKey && (plan.settings.username || '') !== cur.username ? { from: cur.username, to: plan.settings.username || '' } : null,
    autoSaveFollows: plan.follows.filter((f) => f.autoSave).length,
    counts: {
      settings: Object.keys(plan.settings).length,
      follows: plan.follows.length,
      presets: plan.presets.length,
      history: plan.history.length,
      readerProgress: plan.readerProgress.length,
      viewed: plan.viewed ? Object.keys(plan.viewed).length : null,
      removed: plan.removed ? Object.keys(plan.removed).length : null,
    },
    folders,
  };
}

// ---------- restoring ----------

/** For Undo: the backup made just before, and the sign-in it replaced (this session only). */
/** @type {{ file: string, username: string, apiKey: string, keyChanged: boolean } | null} */
let lastRestore = null;

/** @param {unknown} a @param {unknown} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merge keeps your own settings: the backup's value is used only where yours is still the
 * default (each part of a grouped setting on its own). The sign-in comes from a backup with a key.
 * @param {SettingsPatch} patch @param {Settings} prev
 * @returns {SettingsPatch}
 */
function mergeSettings(patch, prev) {
  /** @type {Record<string, any>} */
  const def = settings.defaults();
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'username' || k === 'apiKey') { out[k] = v; continue; }
    const mine = /** @type {Record<string, any>} */ (prev)[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && mine && typeof mine === 'object') {
      /** @type {Record<string, unknown>} */
      const sub = {};
      for (const [k2, v2] of Object.entries(v)) if (same(mine[k2], def[k]?.[k2])) sub[k2] = v2;
      if (Object.keys(sub).length) out[k] = sub;
    } else if (same(mine, def[k])) out[k] = v;
  }
  return out;
}

/**
 * Applies a plan. Merge: the backup's settings fill in only what you haven't changed;
 * follows, saved searches, Reader progress, viewed and removed posts are added to yours.
 * Replace: everything is set to the backup's (your username and key stay unless the backup
 * has them). Save folders come from the folder step.
 * @param {Plan} plan
 * @param {boolean} replace
 * @param {Record<string, string>} roots  save folders to set
 */
function apply(plan, replace, roots) {
  const prev = settings.get();
  const patch = { ...(replace ? plan.settings : mergeSettings(plan.settings, prev)), saveRoots: roots };
  /** @type {Follow[]} */
  let fl = plan.follows;
  /** @type {ReaderProgress[]} */
  let rp = plan.readerProgress;
  let presets = plan.presets;
  let history = plan.history;
  if (!replace) {
    const ids = new Set(prev.follows.map((f) => f.id));
    fl = settings.normalizeFollows([...prev.follows, ...plan.follows.filter((f) => !ids.has(f.id))]);
    rp = settings.normalizeReaderProgress([...prev.readerProgress, ...plan.readerProgress]);
    const names = new Set(prev.presets.map((p) => p.name.toLowerCase()));
    presets = settings.normalizePresets([...prev.presets, ...plan.presets.filter((p) => !names.has(p.name.toLowerCase()))]);
    history = settings.normalizeHistory([...prev.searchHistory, ...plan.history].sort((a, b) => b.at - a.at));
  }
  settings.restore({ ...patch, presets, searchHistory: history }, { replace, follows: fl, readerProgress: rp });
  if (plan.viewed) viewed.importAll(plan.viewed, replace);
  if (plan.removed) record.importRemoved(plan.removed, replace);
  follows.restored();
}

/**
 * @param {string} token
 * @param {{ mode?: unknown, folders?: unknown, keepAccount?: unknown }} opts
 *   folders: category -> 'backup' (use the backup's folder, if it's on this computer) or a
 *   folder the user chose here; any other category keeps this computer's folder.
 *   keepAccount: stay signed in as now even though the backup has a key.
 */
async function restore(token, opts) {
  const p = pending.get(String(token));
  if (!p) throw new Error('That backup was read too long ago. Choose it again.');
  const replace = opts?.mode === 'replace';
  const plan = { ...p.plan, settings: { ...p.plan.settings } };
  if (opts?.keepAccount === true) { delete plan.settings.username; delete plan.settings.apiKey; }
  const prev = settings.get();
  /** @type {Record<string, string>} */
  const roots = { ...prev.saveRoots };
  for (const [c, v] of Object.entries(obj(opts?.folders) || {})) {
    if (!settings.CATEGORIES.includes(c) || typeof v !== 'string') continue;
    const want = v === 'backup' ? p.plan.folders[c] : v;
    // Only folders on this computer; never a network path from a backup.
    if (want && isLocalPath(want)) roots[c] = want;
  }
  const before = await writeInternal('before-restore', { includeViewed: true });
  apply(plan, replace, roots);
  pending.delete(String(token));
  const now = settings.get();
  lastRestore = { file: before, username: prev.username, apiKey: prev.apiKey, keyChanged: now.apiKey !== prev.apiKey || now.username !== prev.username };
  return { undo: path.basename(before) };
}

/** Puts back what was here before the last restore. */
async function undo() {
  if (!lastRestore) throw new Error('There\'s no restore to undo in this session. Earlier states are in the backups folder.');
  const { file, username, apiKey, keyChanged } = lastRestore;
  /** @type {unknown} */
  const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
  const plan = toPlan(raw);
  if (keyChanged) { plan.settings.username = username; plan.settings.apiKey = apiKey; }
  apply(plan, true, plan.folders);
  lastRestore = null;
}

/** For Settings. */
async function status() {
  const names = await fsp.readdir(folder()).catch(() => /** @type {string[]} */ ([]));
  const auto = names.filter((n) => /^auto-.*\.json$/.test(n)).sort();
  return { canUndo: !!lastRestore, folder: folder(), lastAuto: auto.length ? auto[auto.length - 1] : '' };
}

// ---------- weekly ----------

/** @type {ReturnType<typeof setInterval> | null} */
let weeklyTimer = null;

/** Writes the weekly backup if it's on and the last one is a week old. */
async function weekly() {
  const s = settings.get();
  if (!s.autoBackup) return null;
  const names = (await fsp.readdir(folder()).catch(() => /** @type {string[]} */ ([]))).filter((n) => /^auto-.*\.json$/.test(n)).sort();
  if (names.length) {
    const st = await fsp.stat(path.join(folder(), names[names.length - 1])).catch(() => null);
    if (st && Date.now() - st.mtimeMs < WEEK_MS) return null;
  }
  return writeInternal('auto', { includeViewed: s.backupViewed });
}

function startWeekly() {
  setTimeout(() => weekly().catch(() => { /* tried again later */ }), 60e3);
  if (!weeklyTimer) weeklyTimer = setInterval(() => weekly().catch(() => { /* tried again later */ }), 6 * 3600e3);
}

module.exports = { build, saveTo, open, restore, undo, status, weekly, startWeekly, toPlan };
