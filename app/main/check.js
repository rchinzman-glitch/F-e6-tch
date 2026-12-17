'use strict';
// Library → Check and repair. The check is offline: it reads each folder's _posts.json,
// hashes every loose file whose post has an MD5, and looks inside the archives. It finds
//   missing   posts listed in _posts.json with no file and no archive entry
//   corrupt   files whose MD5 isn't their post's
//   unlisted  media files whose post isn't in _posts.json
//   archives  listed archives that are gone or unreadable, entries the archive lacks,
//             archive-NNN files _archive.json doesn't know (a deep check also tests them)
//   _posts.json missing or unreadable
// Repairs use the network, at the lowest priority, and go one folder at a time under the
// folder's lock (so Compact and saves wait). Nothing is deleted: a corrupt file goes to the
// system trash only after its replacement is downloaded and checked; _posts.json is backed
// up (.bak, .bak2, .bak3) before it's rewritten. Archives are only ever reported.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { shell } = require('electron');
const api = require('./api');
const library = require('./library');
const record = require('./record');
const cache = require('./cache');
const compact = require('./compact');
const sevenzip = require('./sevenzip');
const crypto = require('crypto');
const { md5File, writeJsonAtomic, exists, withLock, parseMediaName, folderLockKey, errorMessage } = require('./util');

const PRIO = 6;              // behind everything the user asked for
const TTL = 10 * 60e3;       // fresh answers: a repair acts on them
const ARCHIVE_RE = /^archive-\d{3,}\.(7z|zip)$/i;

/**
 * Reads a JSON file without changing it (readJsonFile would move a broken one aside).
 * @param {string} file
 * @returns {Promise<{ state: 'ok', value: any } | { state: 'missing' } | { state: 'bad' | 'busy', message: string }>}
 */
async function peekJson(file) {
  let txt;
  try { txt = await fsp.readFile(file, 'utf8'); } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT') return { state: 'missing' };
    // Locked or not allowed (another program has it open): not damaged, so nothing to rebuild.
    if (code === 'EBUSY' || code === 'EACCES' || code === 'EPERM') return { state: 'busy', message: errorMessage(e) };
    return { state: 'bad', message: errorMessage(e) };
  }
  try { return { state: 'ok', value: JSON.parse(txt.replace(/^\uFEFF/, '')) }; } catch (e) { return { state: 'bad', message: errorMessage(e) }; }
}

/** @param {LibraryTarget} t */
const labelOf = (t) => `${t.category}/${t.name}`;

/**
 * The folders to check: all, or the one asked for (it must be a library folder).
 * @param {unknown} folder
 */
async function targetsFor(folder) {
  const all = await library.listTargets();
  if (folder === null || folder === undefined || folder === '') return all;
  const t = all.find((x) => x.folder === folder);
  if (!t) throw new Error('That folder isn\'t in the library');
  return [t];
}

/**
 * The check, as a job on the local lane.
 * @param {string | null} folder  one library folder, or null for all
 * @param {boolean} deep  also test every archive (decompresses everything)
 * @returns {import('./jobs').JobSpec}
 */
function checkJob(folder, deep) {
  return {
    kind: 'check', lane: 'local', label: `Check ${folder ? path.basename(folder) : 'library'}${deep ? ' (deep)' : ''}`,
    run: async (ctx) => {
      const targets = await targetsFor(folder);
      /** @type {CheckIssue[]} */
      const issues = [];
      let files = 0, archives = 0, posts = 0, bytes = 0;
      /** @type {string | undefined} */
      let stopped;
      let removedListed = 0;

      // First a cheap pass to count the work: loose files to hash and archives to read.
      /** @type {Array<{ t: LibraryTarget, names: string[] }>} */
      const plan = [];
      let total = 0;
      for (const t of targets) {
        /** @type {string[]} */
        let names = [];
        try { names = await fsp.readdir(t.folder); } catch { /* gone meanwhile */ }
        plan.push({ t, names });
        total += names.filter((n) => parseMediaName(n) || ARCHIVE_RE.test(n)).length;
      }
      let done = 0;
      ctx.progress(0, total);

      for (const { t, names } of plan) {
        if (ctx.cancelled()) { stopped = 'Stopped.'; break; }
        await withLock(folderLockKey(t.folder), async () => {
          const where = labelOf(t);
          const add = (/** @type {Omit<CheckIssue, 'folder' | 'folderPath'>} */ i) => issues.push({ folder: where, folderPath: t.folder, ...i });
          const media = names.map((n) => ({ n, m: parseMediaName(n) })).filter((x) => x.m);

          // _posts.json
          const pj = await peekJson(path.join(t.folder, '_posts.json'));
          /** @type {Map<number, RawPost>} */
          const listed = new Map();
          if (pj.state === 'ok') {
            for (const p of Array.isArray(pj.value) ? pj.value : [pj.value]) if (p && Number.isSafeInteger(p.id) && p.id > 0) listed.set(p.id, p);
          } else if (pj.state === 'bad') add({ kind: 'posts-bad', message: `_posts.json can't be read (${pj.message})` });
          else if (pj.state === 'busy') add({ kind: 'busy', message: `_posts.json can't be opened (${pj.message})` });
          else if (media.length || names.some((n) => ARCHIVE_RE.test(n))) add({ kind: 'posts-missing', message: 'No _posts.json, so the app knows nothing about these posts' });
          posts += listed.size;

          // Archives: what _archive.json lists, and what's on disk.
          /** @type {Set<number>} */
          const inArchive = new Set();
          const sj = await peekJson(path.join(t.folder, '_archive.json'));
          /** @type {Set<string>} */
          const known = new Set();
          if (sj.state === 'bad') add({ kind: 'archive-bad', message: `_archive.json can't be read (${sj.message})` });
          else if (sj.state === 'busy') add({ kind: 'busy', message: `_archive.json can't be opened (${sj.message})` });
          const parts = sj.state === 'ok' && Array.isArray(sj.value?.parts) ? sj.value.parts : [];
          for (const part of parts) {
            const name = part?.archive || part?.zip;
            if (!library.isBareName(name)) continue;
            known.add(name.toLowerCase());
            const entries = (Array.isArray(part.entries) ? part.entries : []).filter((/** @type {any} */ e) => library.isBareName(e?.name));
            for (const e of entries) { const id = Number(e.post_id); if (Number.isSafeInteger(id) && id > 0) inArchive.add(id); }
            const file = path.join(t.folder, name);
            if (!await exists(file)) {
              add({ kind: 'archive-missing', archive: name, message: `${name} is listed but isn't in the folder (${entries.length} posts were in it)` });
              for (const e of entries) inArchive.delete(Number(e.post_id));
              continue;
            }
            if (ctx.cancelled()) return;
            archives++;
            try {
              /** @type {Set<string>} */
              let have;
              if (/\.7z$/i.test(name)) {
                if (!sevenzip.find()) { add({ kind: 'archive-unchecked', archive: name, message: `${name}: 7-Zip isn't installed, so it wasn't opened` }); ctx.progress(++done, total); continue; }
                have = new Set((await sevenzip.list(file)).keys());
                if (deep) await sevenzip.test(file);
              } else if (deep) {
                const sums = await compact.zipEntriesMd5(file);
                have = new Set(sums.keys());
                for (const e of entries) {
                  const z = sums.get(e.name);
                  const want = e.stored_md5 || e.md5;
                  if (z && typeof want === 'string' && z.md5 !== want) add({ kind: 'archive-bad', archive: name, id: Number(e.post_id), message: `${name}: ${e.name} is damaged (MD5 differs)` });
                }
              } else have = await compact.zipNames(file);
              const lacking = entries.filter((/** @type {any} */ e) => !have.has(e.name));
              if (lacking.length) add({ kind: 'archive-bad', archive: name, message: `${name} lacks ${lacking.length} of its ${entries.length} files (${lacking.slice(0, 3).map((/** @type {any} */ e) => e.name).join(', ')}${lacking.length > 3 ? ', …' : ''})` });
            } catch (e) {
              add({ kind: 'archive-bad', archive: name, message: `${name} can't be read: ${errorMessage(e).slice(0, 200)}` });
            }
            ctx.progress(++done, total);
          }
          for (const n of names) {
            if (!ARCHIVE_RE.test(n) || known.has(n.toLowerCase())) continue;
            add({ kind: 'archive-unlisted', archive: n, message: `${n} isn't in _archive.json, so the app doesn't show what's in it` });
            ctx.progress(++done, total);
          }

          // Loose files: listed or not, and their MD5.
          /** @type {Set<number>} */
          const loose = new Set();
          for (const { n, m } of media) {
            if (ctx.cancelled()) return;
            const id = /** @type {{ id: number }} */ (m).id;
            const file = path.join(t.folder, n);
            loose.add(id);
            files++;
            const raw = listed.get(id);
            if (!raw && pj.state === 'ok') add({ kind: 'unlisted', id, file, message: `${n} isn't in _posts.json` });
            const want = raw?.file?.md5;
            if (typeof want === 'string' && /^[0-9a-f]{32}$/i.test(want)) {
              try {
                const got = await md5File(file);
                if (got !== want.toLowerCase()) add({ kind: 'corrupt', id, file, message: `${n} is damaged or a different file (MD5 differs)` });
              } catch (e) { add({ kind: 'corrupt', id, file, message: `${n} can't be read: ${errorMessage(e)}` }); }
              // Counted only when read: "hashed" means what was checked.
              try { const st = await fsp.stat(file); bytes += st.size; ctx.addBytes(st.size); } catch { /* gone */ }
            }
            ctx.progress(++done, total);
          }
          for (const id of listed.keys()) {
            if (loose.has(id) || inArchive.has(id)) continue;
            // Posts you removed are gone on purpose: counted, not a problem.
            if (record.isRemoved(id)) { removedListed++; continue; }
            add({ kind: 'missing', id, message: `#${id} is listed but has no file` });
          }
        });
        if (ctx.cancelled()) { stopped = 'Stopped.'; break; }
      }
      return { issues: issues.slice(0, 20000), more: Math.max(0, issues.length - 20000), folders: targets.length, files, archives, posts, bytes, deep, stopped, removedListed, at: Date.now() };
    },
  };
}

/**
 * Checks what the window sent: the folder is a library folder, the file a media file in
 * it named for that post.
 * @param {unknown} folder
 * @param {unknown} [file]
 * @param {unknown} [id]
 */
async function resolve(folder, file, id) {
  if (!folder) throw new Error('No folder');
  const [t] = await targetsFor(folder);
  if (file === undefined) return { t, file: null };
  if (typeof file !== 'string' || path.dirname(file) !== t.folder) throw new Error('That file isn\'t in the folder');
  const m = parseMediaName(path.basename(file));
  if (!m || m.id !== Number(id)) throw new Error('That file isn\'t named for the post');
  return { t, file };
}

/** @param {LibraryTarget} t @returns {SaveDest} */
function destOf(t) {
  const m = t.category === 'Pool' ? t.name.match(/^(\d+)(?: - |$)/) : null;
  return { mode: 'folder', category: t.category, name: t.name, ...(m ? { poolId: Number(m[1]) } : {}) };
}

/**
 * Downloads missing and damaged files again. A damaged file is replaced under its own
 * name and goes to the trash only once the new one checks out.
 * @param {Array<{ folder: string, id: number, file?: string }>} items
 * @returns {import('./jobs').JobSpec}
 */
function redownloadJob(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, 5000);
  return {
    kind: 'repair', lane: 'net', label: `Download ${list.length} missing or damaged ${list.length === 1 ? 'file' : 'files'} again`, total: list.length,
    run: async (ctx) => {
      await library.scan();
      /** @type {RepairResult} */
      const res = { fixed: 0, failed: [], deleted: [] };
      /** @type {Map<number, Post>} */
      const remote = new Map();
      const ids = [...new Set(list.map((i) => Number(i.id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
      for (let i = 0; i < ids.length && !ctx.cancelled(); i += 100) {
        for (const p of await api.getPostsByIds(ids.slice(i, i + 100), PRIO, TTL)) remote.set(p.id, p);
      }
      let done = 0;
      for (const it of list) {
        if (ctx.cancelled()) { res.stopped = 'Stopped.'; break; }
        const id = Number(it.id);
        const fail = (/** @type {string} */ m) => { res.failed.push({ id, folder: it.folder, message: m }); ctx.fail(id, m); };
        try {
          const { t, file } = await resolve(it.folder, it.file, id);
          const p = remote.get(id);
          if (!p) { fail('not on e621'); continue; }
          if (p.deleted) { res.deleted.push(id); fail('deleted on e621: you may hold the only copy elsewhere'); continue; }
          if (record.isRemoved(id)) { fail('you removed it, so it isn\'t fetched again'); continue; }
          if (!p.fileUrl) { fail('hidden from guests: add your API key in Settings'); continue; }
          if (file) {
            // Downloaded first, outside the folder's lock, so saves into that folder aren't held
            // up by a slow download; the lock is only taken to swap the files.
            const tmp = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.part`;
            try {
              const cached = await cache.freshMedia(/** @type {string} */ (p.fileUrl));
              if (cached) await fsp.copyFile(cached.file, tmp);
              else await library.download(/** @type {string} */ (p.fileUrl), tmp, p.size);
              const want = p.md5 ? p.md5.toLowerCase() : null;
              if (want && await md5File(tmp) !== want) throw new Error('the download didn\'t match e621\'s MD5 either; the old file was kept');
              await withLock(folderLockKey(t.folder), async () => {
                // Checked again now: the file may have been fixed or replaced since the check.
                const now = await md5File(file).catch(() => null);
                if (want && now === want) return;
                if (now === null) { await fsp.rename(tmp, file); return; }
                // Old one aside, new one in, then the old one to the trash: the name is never empty.
                const old = file + '.damaged';
                await fsp.rename(file, old);
                try { await fsp.rename(tmp, file); } catch (e) { await fsp.rename(old, file).catch(() => { /* left as .damaged */ }); throw e; }
                try { await shell.trashItem(old); } catch (e) { res.failed.push({ id, folder: it.folder, message: `fixed, but the damaged copy couldn't go to the trash (${path.basename(old)}): ${errorMessage(e)}` }); }
              });
              res.fixed++;
              ctx.addBytes(p.size || 0);
            } finally { await fsp.rm(tmp, { force: true }).catch(() => { /* gone */ }); }
          } else {
            let state = '', message = '';
            await library.savePosts([id], destOf(t), (e) => { if (e.state) { state = e.state; message = e.message || ''; } }, { copyAnyway: true });
            if (state === 'saved' || state === 'already') res.fixed++;
            else fail(message || state || 'not saved');
          }
        } catch (e) { fail(errorMessage(e)); }
        ctx.progress(++done, list.length);
      }
      await library.scan();
      return res;
    },
  };
}

/**
 * Adds unlisted files' posts to _posts.json. A file whose MD5 isn't its post's is left out
 * and, when e621 knows the file, the post it really is gets named.
 * @param {Array<{ folder: string, id: number, file: string }>} items
 * @returns {import('./jobs').JobSpec}
 */
function addUnlistedJob(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, 5000);
  return {
    kind: 'repair', lane: 'net', label: `Add ${list.length} unlisted ${list.length === 1 ? 'post' : 'posts'} to _posts.json`, total: list.length,
    run: async (ctx) => {
      /** @type {RepairResult} */
      const res = { fixed: 0, failed: [], deleted: [] };
      /** @type {Map<string, { t: LibraryTarget, items: Array<{ id: number, file: string }> }>} */
      const byFolder = new Map();
      for (const it of list) {
        try {
          const { t, file } = await resolve(it.folder, it.file, it.id);
          const g = byFolder.get(t.folder) || { t, items: [] };
          g.items.push({ id: Number(it.id), file: /** @type {string} */ (file) });
          byFolder.set(t.folder, g);
        } catch (e) { res.failed.push({ id: Number(it.id), folder: String(it.folder), message: errorMessage(e) }); }
      }
      let done = 0, lookups = 0;
      for (const { t, items: its } of byFolder.values()) {
        if (ctx.cancelled()) { res.stopped = 'Stopped.'; break; }
        /** @type {Map<number, Post>} */
        const remote = new Map();
        const ids = its.map((i) => i.id);
        for (let i = 0; i < ids.length; i += 100) for (const p of await api.getPostsByIds(ids.slice(i, i + 100), PRIO, TTL)) remote.set(p.id, p);
        /** @type {RawPost[]} */
        const add = [];
        for (const it of its) {
          const fail = (/** @type {string} */ m) => { res.failed.push({ id: it.id, folder: labelOf(t), message: m }); ctx.fail(it.id, m); };
          const p = remote.get(it.id);
          const raw = api.getRawPost(it.id);
          const got = await md5File(it.file).catch(() => '');
          if (!p || !raw) fail('not on e621');
          else if (p.md5 && got && got !== p.md5.toLowerCase()) {
            let real = null;
            if (lookups++ < 20) real = await api.md5Lookup(got).catch(() => null);
            fail(real ? `the file is post #${real.id}, not #${it.id}` : `the file isn't post #${it.id}'s (MD5 differs), and e621 doesn't know it`);
          } else { add.push(raw); if (p.deleted) res.deleted.push(it.id); }
          ctx.progress(++done, list.length);
        }
        if (!add.length) continue;
        try {
          await withLock(folderLockKey(t.folder), async () => {
            const pfile = path.join(t.folder, '_posts.json');
            const cur = await peekJson(pfile);
            if (cur.state === 'bad') throw new Error('_posts.json can\'t be read; rebuild it first');
            if (cur.state === 'busy') throw new Error(`_posts.json can't be opened now (${cur.message}); try again later`);
            const prev = cur.state === 'ok' ? (Array.isArray(cur.value) ? cur.value : [cur.value]) : [];
            if (cur.state === 'ok' && !(await library.backupPosts(pfile))) throw new Error('_posts.json couldn\'t be backed up, so it was left as it is');
            const ids2 = new Set(prev.map((/** @type {any} */ p) => p?.id));
            const merged = [...prev, ...add.filter((r) => !ids2.has(r.id))];
            await writeJsonAtomic(pfile, await inFolderOrder(t, merged));
            res.fixed += add.length;
          });
        } catch (e) {
          for (const r of add) res.failed.push({ id: r.id, folder: labelOf(t), message: errorMessage(e) });
        }
      }
      await library.scan();
      return res;
    },
  };
}

/**
 * Writes a new _posts.json for a folder from its files and archive entries, keeping the old
 * one as _posts.json.bak.
 * @param {string} folder
 * @returns {import('./jobs').JobSpec}
 */
function rebuildJob(folder) {
  return {
    kind: 'repair', lane: 'net', label: `Rebuild _posts.json in ${path.basename(String(folder))}`,
    run: async (ctx) => {
      if (!folder) throw new Error('No folder');
      const [t] = await targetsFor(folder);
      /** @type {RepairResult} */
      const res = { fixed: 0, failed: [], deleted: [] };
      /** @type {LibraryRecord[]} */
      const recs = [];
      await library.scanFolder(t, new Map(), new Map(), false, recs);
      // Pool files are NNN_<id>: keep that order.
      /** @type {Map<number, string>} */
      const order = new Map();
      for (const r of recs) if (!order.has(r.id)) order.set(r.id, path.basename(r.file || r.entry || ''));
      const ids = [...order.keys()];
      ctx.progress(0, ids.length);
      /** @type {RawPost[]} */
      const raws = [];
      for (let i = 0; i < ids.length; i += 100) {
        if (ctx.cancelled()) { res.stopped = 'Stopped; _posts.json wasn\'t changed.'; return res; }
        const chunk = ids.slice(i, i + 100);
        const got = new Set((await api.getPostsByIds(chunk, PRIO, TTL)).map((p) => p.id));
        for (const id of chunk) {
          const raw = got.has(id) ? api.getRawPost(id) : null;
          if (raw) raws.push(raw); else res.failed.push({ id, folder: labelOf(t), message: 'not on e621, so it can\'t be listed' });
        }
        ctx.progress(Math.min(ids.length, i + 100), ids.length);
      }
      let kept = 0;
      await withLock(folderLockKey(t.folder), async () => {
        const pfile = path.join(t.folder, '_posts.json');
        // Posts e621 no longer returns keep their old entry, when there is a readable one.
        const old = await peekJson(pfile);
        if (old.state === 'ok') {
          const have = new Set(raws.map((r) => r.id));
          for (const p of Array.isArray(old.value) ? old.value : [old.value]) {
            if (!p || !order.has(p.id) || have.has(p.id)) continue;
            raws.push(p); have.add(p.id); kept++;
            res.failed = res.failed.filter((f) => f.id !== p.id);
          }
        }
        if (old.state === 'busy') throw new Error(`_posts.json can't be opened now (${old.message}); try again later`);
        if (await exists(pfile) && !(await library.backupPosts(pfile))) throw new Error('_posts.json couldn\'t be backed up, so it was left as it is');
        await writeJsonAtomic(pfile, await inFolderOrder(t, raws));
      });
      res.fixed = raws.length - kept;
      for (const r of raws) if (r.flags?.deleted) res.deleted.push(r.id);
      await library.scan();
      return res;
    },
  };
}

/**
 * A folder's post list in its reading order: files named NNN_<id> (pools) by that number,
 * then newest first, as saving writes them.
 * @param {LibraryTarget} t @param {RawPost[]} list
 */
async function inFolderOrder(t, list) {
  /** @type {Map<number, number>} */
  const rank = new Map();
  let names = /** @type {string[]} */ ([]);
  try { names = await fsp.readdir(t.folder); } catch { /* none */ }
  for (const n of names) { const m = n.match(/^(\d+)_(\d+)\./); if (m) rank.set(Number(m[2]), Number(m[1])); }
  const sj = await peekJson(path.join(t.folder, '_archive.json'));
  if (sj.state === 'ok' && Array.isArray(sj.value?.parts)) {
    for (const part of sj.value.parts) for (const e of Array.isArray(part?.entries) ? part.entries : []) {
      const m = String(e?.original_name || e?.name || '').match(/^(\d+)_(\d+)\./);
      if (m && !rank.has(Number(m[2]))) rank.set(Number(m[2]), Number(m[1]));
    }
  }
  return [...list].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || (b?.id || 0) - (a?.id || 0));
}

module.exports = { checkJob, redownloadJob, addUnlistedJob, rebuildJob };
