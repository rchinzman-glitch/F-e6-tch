'use strict';
// Following: artists, searches, pools, sets and favorites the user follows, checked for
// new posts at start (after a short wait) and then every few hours.
//
// Each check is one low-priority request through api.js's queue, so a round of 60 follows
// takes about a minute at the default spacing and never goes faster than the queue allows.
// A round stops at the first sign e621 is busy or unreachable (429, 5xx, network) and the
// rest are checked next time. Nothing downloads unless a follow has auto-save on.

const settings = require('./settings');
const api = require('./api');
const library = require('./library');
const blacklist = require('./blacklist');
const { HttpError, errorMessage } = require('./util');

const START_DELAY_MS = 30e3;
const TICK_MS = 10 * 60e3;          // how often due follows are looked for
const CHECK_NOW_SKIP_MS = 10 * 60e3; // Check now leaves follows checked this recently
const MAX_IDS = 300;
const PAGE = 75;
const PRIO = 3;                      // after everything the window asks for

/** @type {(s: FollowStatus) => void} */
let onStatus = () => { /* set by start() */ };
/** @type {() => void} */
let onChanged = () => { /* set by start() */ };
/** @type {Promise<FollowRoundResult> | null} */
let running = null;
/** @type {{ done: number, total: number } | null} */
let progress = null;
let saving = '';
let lastRound = 0;
/** @type {NodeJS.Timeout[]} */
const timers = [];

// ---------- the list ----------

/** @param {Follow} f @returns {UiFollow} */
function forUi(f) {
  /** @type {Partial<Follow>} */
  const out = { ...f };
  delete out.knownIds;
  return /** @type {UiFollow} */ (out);
}

/** @returns {UiFollow[]} */
function list() { return settings.get().follows.map(forUi); }

function status() {
  /** @type {FollowStatus} */
  const s = { newTotal: settings.get().follows.reduce((a, f) => a + f.newCount, 0), checking: progress, saving, lastRound };
  return s;
}
function emit() { try { onStatus(status()); } catch { /* the window may be gone */ } }

/**
 * Changes one follow in place and saves. Synchronous, so a check round and the window
 * can't overwrite each other's changes.
 * @param {string} id
 * @param {(f: Follow) => Follow | null} fn  null removes the follow
 * @returns {Follow | null}
 */
function mutate(id, fn) {
  const all = settings.get().follows;
  const i = all.findIndex((f) => f.id === id);
  if (i < 0) return null;
  const next = fn({ ...all[i] });
  const copy = [...all];
  if (next) copy[i] = next; else copy.splice(i, 1);
  settings.setFollows(copy);
  return next;
}

/**
 * Follows something; following it again only updates its label.
 * @param {unknown} raw
 * @returns {UiFollow}
 */
function add(raw) {
  const r = /** @type {Partial<NewFollow>} */ (raw && typeof raw === 'object' ? raw : {});
  const f = settings.normalizeFollow({
    kind: r.kind, query: r.query, label: r.label, name: r.name,
    lastSeenId: r.lastSeenId, knownIds: r.knownIds, lastChecked: Date.now(),
  });
  if (!f) throw new Error('This view can\'t be followed');
  const all = settings.get().follows;
  const old = all.find((x) => x.id === f.id);
  if (old) return forUi(/** @type {Follow} */ (mutate(f.id, (x) => ({ ...x, label: f.label, name: f.name || x.name }))));
  if (all.length >= settings.MAX_FOLLOWS) throw new Error(`You can follow up to ${settings.MAX_FOLLOWS} things. Unfollow something first.`);
  settings.setFollows([...all, f]);
  onChanged(); emit();
  return forUi(f);
}

/** @param {unknown} id */
function remove(id) {
  mutate(String(id), () => null);
  onChanged(); emit();
}

/**
 * @param {unknown} id
 * @param {unknown} on
 */
function setAutoSave(id, on) {
  const f = mutate(String(id), (x) => ({ ...x, autoSave: on === true }));
  onChanged();
  return f ? forUi(f) : null;
}

/**
 * The user opened the follow: its new posts are now seen.
 * @param {unknown} id
 */
function markSeen(id) {
  mutate(String(id), (x) => ({ ...x, lastSeenId: Math.max(x.lastSeenId, ...x.newIds), newIds: [], newCount: 0 }));
  onChanged(); emit();
}

// ---------- checking ----------

/** @param {Follow} f */
function searchFor(f) {
  switch (f.kind) {
    case 'artist': case 'tag': return f.query;
    case 'pool': return `pool:${f.query}`;
    case 'set': return `set:${f.query}`;
    default: return `fav:${f.query}`;
  }
}

/**
 * The folder auto-saves go to: the one the user picked, else the category folder for the
 * follow's kind (pools keep reading-order numbering).
 * @param {Follow} f
 * @returns {SaveDest}
 */
function destFor(f) {
  if (f.saveTarget) return { mode: 'folder', ...f.saveTarget };
  switch (f.kind) {
    case 'artist': return { mode: 'folder', category: 'Artist', name: f.query };
    case 'pool': return { mode: 'folder', category: 'Pool', name: `${f.query} - ${f.name}`.replace(/ - $/, ''), poolId: Number(f.query) };
    case 'set': return { mode: 'folder', category: 'Set', name: f.query };
    case 'fav': return { mode: 'folder', category: 'Favorites', name: f.query };
    default: return { mode: 'folder', category: 'Tag', name: f.query };
  }
}

/**
 * Checks one follow with one request. Throws only when the round should stop.
 * @param {Follow} f
 * @returns {Promise<Post[]>} the new posts, newest first
 */
async function checkOne(f) {
  const byId = f.kind === 'artist' || f.kind === 'tag' || f.kind === 'pool';
  const tags = searchFor(f) + (byId && f.lastSeenId ? ` id:>${f.lastSeenId}` : '');
  const posts = await api.searchPosts({ tags, limit: PAGE, prio: PRIO, fresh: true, maxTries: 1 });
  posts.sort((a, b) => b.id - a.id);
  /** @type {Post[]} */
  let found;
  if (byId) {
    // The first check of a follow made without a starting point only sets one.
    found = f.lastSeenId ? posts : [];
    const top = posts[0]?.id || 0;
    mutate(f.id, (x) => ({ ...x, lastSeenId: Math.max(x.lastSeenId, top), ...withNew(x, found) }));
  } else {
    const known = new Set(f.knownIds);
    // Likewise, a set or favorites list with nothing known yet starts from what's there.
    found = known.size ? posts.filter((p) => !known.has(p.id)) : [];
    const ids = posts.map((p) => p.id);
    mutate(f.id, (x) => ({ ...x, knownIds: [...new Set([...ids, ...x.knownIds])].slice(0, MAX_IDS), ...withNew(x, found) }));
  }
  return found;
}

/**
 * @param {Follow} x
 * @param {Post[]} found
 */
function withNew(x, found) {
  const newIds = [...new Set([...found.map((p) => p.id), ...x.newIds])].sort((a, b) => b - a).slice(0, MAX_IDS);
  return { newIds, newCount: newIds.length, lastChecked: Date.now(), lastError: '' };
}

/** @param {unknown} e */
const stopsRound = (e) => e instanceof HttpError && (e.status === 0 || e.status === 429 || e.status >= 500);

/**
 * Saves a follow's new posts (auto-save), minus blacklisted ones.
 * @param {Follow} f
 * @param {Post[]} posts
 */
async function autoSave(f, posts) {
  const rules = blacklist.parse(settings.get().blacklist);
  const ids = posts.filter((p) => !blacklist.matches(rules, p)).map((p) => p.id);
  if (!ids.length) return;
  const dest = destFor(f);
  saving = `Saving ${ids.length} new from ${f.label}…`; emit();
  try {
    const sum = await library.savePosts(ids, dest, (evt) => {
      if (evt.total) { saving = `Saving new from ${f.label}: ${evt.done}/${evt.total}`; emit(); }
    });
    saving = `Saved ${sum.saved} new from ${f.label}` + (sum.failed ? `, ${sum.failed} failed` : '');
  } catch (e) {
    saving = `Auto-save for ${f.label} failed: ${errorMessage(e)}`;
  }
  emit();
}

/**
 * One round: checks follows not checked within `minAgeMs`, one at a time.
 * @param {number} minAgeMs
 * @returns {Promise<FollowRoundResult>}
 */
async function round(minAgeMs) {
  const now = Date.now();
  const due = settings.get().follows.filter((f) => now - f.lastChecked >= minAgeMs);
  /** @type {FollowRoundResult} */
  const res = { checked: 0, skipped: settings.get().follows.length - due.length, failed: 0, found: 0, stopped: null };
  progress = { done: 0, total: due.length }; emit();
  /** @type {Array<[Follow, Post[]]>} */
  const toSave = [];
  try {
    for (const f0 of due) {
      // It may have been unfollowed while earlier ones were checked.
      const f = settings.get().follows.find((x) => x.id === f0.id);
      if (!f) continue;
      try {
        const found = await checkOne(f);
        res.checked++; res.found += found.length;
        if (found.length) onChanged();
        if (found.length && f.autoSave) toSave.push([f, found]);
      } catch (e) {
        if (stopsRound(e)) {
          res.stopped = /** @type {InstanceType<typeof HttpError>} */ (e).status === 429 ? 'e621 asked the app to slow down' : `e621 is not answering (${errorMessage(e)})`;
          break;
        }
        // A bad search or a deleted pool or set: note it and go on.
        res.failed++;
        mutate(f.id, (x) => ({ ...x, lastChecked: Date.now(), lastError: errorMessage(e) }));
        onChanged();
      }
      progress = { done: res.checked + res.failed, total: due.length }; emit();
    }
  } finally {
    progress = null; lastRound = Date.now(); emit();
  }
  // Saves start after the checks, so downloads never hold the checks up.
  for (const [f, posts] of toSave) await autoSave(f, posts);
  return res;
}

/** @param {number} minAgeMs */
function runRound(minAgeMs) {
  if (!running) running = round(minAgeMs).finally(() => { running = null; });
  return running;
}

/** Check now: everything not checked in the last 10 minutes. */
function checkNow() { return runRound(CHECK_NOW_SKIP_MS); }

/** The timer: follows due under the interval setting. */
function tick() {
  if (!settings.get().follows.length) return;
  const every = settings.get().followCheckHours * 3600e3;
  // A few minutes' slack, so a follow checked just after the last round isn't left a whole cycle.
  runRound(every - TICK_MS).catch(() => { /* tried again next tick */ });
}

/**
 * @param {{ status: (s: FollowStatus) => void, changed: () => void }} hooks
 */
function start(hooks) {
  onStatus = hooks.status;
  onChanged = hooks.changed;
  // At start, everything not checked in the last 10 minutes; after that, what's due.
  timers.push(
    setTimeout(() => { if (settings.get().follows.length) checkNow().catch(() => { /* tried again next tick */ }); }, START_DELAY_MS),
    setInterval(tick, TICK_MS));
}

function stop() { for (const t of timers) clearTimeout(t); timers.length = 0; }

module.exports = { start, stop, list, add, remove, setAutoSave, markSeen, checkNow, status, destFor };
