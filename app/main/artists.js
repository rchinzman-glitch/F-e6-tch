'use strict';
// Artist pages from e621 (/artists.json): other names, group, links. Asked for at the
// lowest priority, kept 24 hours, and remembered in userData/artists.json (at most 2000,
// newest last) so Library's artist folders can show them offline.

const path = require('path');
const { app } = require('electron');
const api = require('./api');
const { readJsonFile, jsonStore } = require('./util');

const MAX = 2000;
const FRESH_MS = 24 * 3600e3;
const PRIO = 6;

/** name -> what e621 said (null: no artist page). @type {Map<string, { at: number, info: ArtistPage | null }>} */
let known = new Map();
/** @type {Promise<void> | null} */
let loading = null;
const store = jsonStore(() => Object.fromEntries(known), 15000);
/** @type {Map<string, Promise<ArtistInfo>>} */
const inflight = new Map();

/** A tag name, as e621 keeps artist names. @param {unknown} s */
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '_').slice(0, 100);

/** Only what the window needs, checked. @param {any} a @returns {ArtistPage} */
function clean(a) {
  const urls = (Array.isArray(a.urls) ? a.urls : [])
    .map((/** @type {any} */ u) => ({ url: String(u?.url || ''), active: u?.is_active !== false }))
    .filter((/** @type {{ url: string, active: boolean }} */ u) => /^https?:\/\//i.test(u.url) && u.url.length < 2000)
    .slice(0, 60);
  return {
    id: Number(a.id) || 0,
    name: String(a.name || ''),
    otherNames: (Array.isArray(a.other_names) ? a.other_names : []).map(String).filter(Boolean).slice(0, 40),
    groupName: String(a.group_name || ''),
    locked: !!a.is_locked,
    linkedUserId: Number(a.linked_user_id) || null,
    urls,
  };
}

/** An entry as artists.json keeps it (the cleaned shape), checked again. @param {any} i @returns {ArtistPage} */
function fromStored(i) {
  return {
    id: Number(i.id) || 0,
    name: String(i.name || ''),
    otherNames: (Array.isArray(i.otherNames) ? i.otherNames : []).map(String).filter(Boolean).slice(0, 40),
    groupName: String(i.groupName || ''),
    locked: !!i.locked,
    linkedUserId: Number(i.linkedUserId) || null,
    urls: (Array.isArray(i.urls) ? i.urls : [])
      .map((/** @type {any} */ u) => ({ url: String(u?.url || ''), active: u?.active !== false }))
      .filter((/** @type {{ url: string }} */ u) => /^https?:\/\//i.test(u.url) && u.url.length < 2000).slice(0, 60),
  };
}

function load() {
  loading ||= (async () => {
    const file = path.join(app.getPath('userData'), 'artists.json');
    const r = await readJsonFile(file);
    const raw = r.raw && typeof r.raw === 'object' && !Array.isArray(r.raw) ? r.raw : {};
    known = new Map();
    // The file may have been edited: an entry that doesn't fit is skipped, never fatal.
    for (const [k, v] of Object.entries(raw)) {
      try {
        if (!v || typeof v !== 'object' || !Number.isFinite(v.at)) continue;
        const i = v.info && typeof v.info === 'object' ? v.info : null;
        known.set(norm(k), { at: v.at, info: i ? fromStored(i) : null });
      } catch { /* skipped */ }
    }
    store.open(file, r.status === 'stuck' || r.status === 'error');
  })();
  loading.catch(() => { loading = null; }); // tried again next time
  return loading;
}

/** @param {string} name @param {ArtistPage | null} info */
function remember(name, info) {
  known.delete(name);
  known.set(name, { at: Date.now(), info });
  while (known.size > MAX) known.delete(/** @type {string} */ (known.keys().next().value));
  store.schedule();
}

/**
 * An artist's page. Asks e621 when what's kept is older than a day (or offline: false),
 * and falls back to what's kept when e621 can't be reached.
 * @param {string} rawName
 * @param {{ offline?: boolean }} [opts]  offline: only what's kept, no network
 * @returns {Promise<ArtistInfo>}
 */
async function get(rawName, opts = {}) {
  await load();
  const name = norm(rawName);
  if (!name) throw new Error('No artist name');
  const kept = known.get(name);
  const count = async () => { try { return (await api.cachedTagInfo([name]))[name]?.count ?? null; } catch { return null; } };
  if (opts.offline || (kept && Date.now() - kept.at < FRESH_MS)) {
    return { name, page: kept ? kept.info : null, known: !!kept, at: kept?.at || 0, count: await count(), offline: !!opts.offline };
  }
  const running = inflight.get(name);
  if (running) return running;
  const p = (async () => {
    try {
      const r = await api.artistSearch(name, PRIO);
      const hit = r.find((a) => norm(a?.name) === name);
      const info = hit ? clean(hit) : null;
      remember(name, info);
      let n = null;
      try { n = (await api.tagInfo([name], PRIO))[name]?.count ?? null; } catch { n = await count(); }
      return { name, page: info, known: true, at: Date.now(), count: n, offline: false };
    } catch (e) {
      if (kept) return { name, page: kept.info, known: true, at: kept.at, count: await count(), offline: true };
      throw e;
    }
  })();
  inflight.set(name, p);
  p.finally(() => inflight.delete(name)).catch(() => { /* the caller gets it */ });
  return p;
}

module.exports = { get, flushSync: () => store.flushSync(), norm };
