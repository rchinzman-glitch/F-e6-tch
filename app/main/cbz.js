'use strict';
// Export as CBZ: a comic archive any comic reader opens. Pages go in uncompressed (STORE),
// named 0001.<ext>, 0002.<ext>, ... in reading order, with a ComicInfo.xml (the Anansi
// v2.0 schema) describing them.
//
// Sources: a library folder (a saved pool reads in pool order), any folder you pick, a
// selection of posts, or the pool open in the Reader. Saved posts come from disk; posts in
// a compacted folder are unpacked (and rebuilt from JPEG XL) into the temp folder and
// checked against their MD5, so each page is byte for byte the file e621 has. Posts not
// saved are downloaded (MD5-checked). Videos are left out unless asked for; Flash always.
// The file is written as <name>.cbz.part and renamed when complete; Stop removes it.

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const yazl = require('yazl');
const api = require('./api');
const cache = require('./cache');
const library = require('./library');
const compact = require('./compact');
const jxl = require('./jxl');
const settings = require('./settings');
const { md5File, parseMediaName, isVideoExt, errorMessage, isLocalPath } = require('./util');

const MAX_PAGES = 5000;
const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp']);
const AGE = /** @type {Record<string, string>} */ ({ s: 'Everyone', q: 'Mature 17+', e: 'Adults Only 18+' });
const RATING_RANK = /** @type {Record<string, number>} */ ({ s: 0, q: 1, e: 2 });

/**
 * @typedef {object} Page
 * @property {Post | null} post
 * @property {string} ext
 * @property {string} [file]   a file on disk
 * @property {string} [zip]    an archive and its entry
 * @property {string} [entry]
 * @property {string} [url]    to download
 * @property {string | null} [md5]  what the page must hash to
 * @property {number} [size]
 */

/** @param {string} s */
const xml = (s) => String(s)
  .replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  // Characters XML can't hold: controls, U+FFFE/U+FFFF and unpaired surrogates.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ''); // eslint-disable-line no-control-regex

/** A pool description as plain text: DText markup taken out, links kept as their text. @param {string} s */
const plainText = (s) => String(s || '')
  .replace(/"([^"]+)":\[?(https?:\/\/[^\s\]]+)\]?/g, '$1')
  .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
  .replace(/\[\/?(?:b|i|u|s|sup|sub|spoiler|color(?:=[^\]]*)?|quote|code|section(?:,expanded)?(?:=[^\]]*)?|tn|url)\]/gi, '')
  .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a, b) => b || a.replace(/_/g, ' '))
  .replace(/^h[1-6]\.\s*/gm, '')
  .replace(/\r\n/g, '\n').trim();

/** Natural order for file names: 2 before 10. */
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

/**
 * The pages of a source, in reading order.
 * @param {CbzSource} src
 * @returns {Promise<{ name: string, poolId: number | null, pages: Page[] }>}
 */
async function pagesOf(src) {
  if (src.kind === 'folder') {
    const t = (await library.listTargets()).find((x) => x.category === src.category && x.name === src.name);
    if (!t) throw new Error('That folder is no longer in the library');
    const fp = await library.folderPages(t);
    if (fp.recs.length > MAX_PAGES) throw new Error(`Too many pages for one CBZ (${fp.recs.length}; at most ${MAX_PAGES})`);
    return { name: fp.name, poolId: fp.poolId, pages: fp.recs.map((r) => ({ post: r.post || null, ext: String(r.ext || '').toLowerCase(), file: r.file, zip: r.zip, entry: r.entry, md5: r.md5 || null })) };
  }
  if (src.kind === 'dir') {
    if (typeof src.dir !== 'string' || !isLocalPath(src.dir)) throw new Error('Pick a folder on this computer');
    const names = (await fsp.readdir(src.dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    const posts = await readPosts(path.join(src.dir, '_posts.json'));
    /** @type {Page[]} */
    const pages = [];
    for (const n of names.sort(natural)) {
      const ext = path.extname(n).slice(1).toLowerCase();
      if (!IMAGE_EXT.has(ext) && !isVideoExt(ext)) continue;
      const m = parseMediaName(n);
      const post = m ? posts.get(m.id) || null : null;
      pages.push({ post, ext, file: path.join(src.dir, n), md5: post?.md5 || null });
    }
    if (pages.length > MAX_PAGES) throw new Error(`Too many pages for one CBZ (${pages.length}; at most ${MAX_PAGES})`);
    return { name: path.basename(src.dir), poolId: null, pages };
  }
  // Posts: the selection, or a pool from the Reader.
  const ids = (Array.isArray(src.ids) ? src.ids : []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, MAX_PAGES);
  /** @type {Map<number, Post>} */
  const remote = new Map();
  const unsaved = ids.filter((id) => !library.lookupId(id));
  if (unsaved.length) for (const p of await api.getPostsByIds(unsaved, 1)) remote.set(p.id, p);
  /** @type {Page[]} */
  const pages = [];
  for (const id of ids) {
    const rec = library.lookupId(id);
    if (rec) {
      const post = rec.post || (await postOfRec(rec));
      pages.push({ post, ext: String(rec.ext || post?.ext || '').toLowerCase(), file: rec.file, zip: rec.zip, entry: rec.entry, md5: rec.md5 || post?.md5 || null });
      continue;
    }
    const p = remote.get(id);
    if (p && p.fileUrl) pages.push({ post: p, ext: String(p.ext || '').toLowerCase(), url: p.fileUrl, md5: p.md5 || null, size: p.size });
    else pages.push({ post: p || null, ext: '', md5: null }); // reported as not available
  }
  const poolId = Number(src.poolId) || null;
  let name = typeof src.name === 'string' && src.name.trim() ? src.name.trim() : '';
  if (!name && poolId) { try { name = String((await api.findPool(String(poolId)))[0]?.name || '').replace(/_/g, ' '); } catch { /* offline */ } }
  return { name: name || (poolId ? `Pool ${poolId}` : `Posts ${ids[0] || ''}`), poolId, pages };
}

/** @param {string} file @returns {Promise<Map<number, Post>>} */
async function readPosts(file) {
  /** @type {Map<number, Post>} */
  const out = new Map();
  try {
    const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
    for (const r of Array.isArray(raw) ? raw : [raw]) { const n = r && r.id ? api.normalizePost(r, { remember: false }) : null; if (n) out.set(n.id, n); }
  } catch { /* no list: pages without details */ }
  return out;
}

/** The post a library record stands for, from its folder's _posts.json. @param {LibraryRecord} rec */
async function postOfRec(rec) {
  return (await readPosts(path.join(rec.folder, '_posts.json'))).get(rec.id) || null;
}

/**
 * Puts a page on disk and checks it: the file itself, or a copy in tmpDir.
 * @param {Page} pg @param {string} tmpDir @param {number} n
 * @returns {Promise<string>} the file to pack
 */
async function materialize(pg, tmpDir, n) {
  let file;
  if (pg.file) file = pg.file;
  else if (pg.zip && pg.entry) {
    file = path.join(tmpDir, `${n}.${pg.ext || 'bin'}`);
    if (/\.jxl$/i.test(pg.entry)) {
      const j = file + '.jxl';
      try { await compact.extractEntry(pg.zip, pg.entry, j); await jxl.decodeFile(j, file); } finally { await fsp.rm(j, { force: true }); }
    } else await compact.extractEntry(pg.zip, pg.entry, file);
  } else if (pg.url) {
    file = path.join(tmpDir, `${n}.${pg.ext || 'bin'}`);
    const cached = await cache.freshMedia(pg.url);
    if (cached) await fsp.copyFile(cached.file, file);
    else await library.download(pg.url, file, pg.size);
  } else throw new Error('no file (hidden or deleted on e621)');
  if (pg.md5) {
    const got = await md5File(file);
    if (got !== pg.md5.toLowerCase()) throw new Error(`MD5 differs (expected ${pg.md5}, got ${got})`);
  }
  return file;
}

/**
 * The tags of these posts by category: grouped ones as they are, others looked up (from the
 * cache when offline; unknown ones count as general).
 * @param {Post[]} posts
 */
async function categorize(posts) {
  /** @type {Record<string, Set<string>>} */
  const by = {};
  const add = (/** @type {string} */ c, /** @type {string} */ t) => { (by[c] ||= new Set()).add(t); };
  const flat = new Set();
  for (const p of posts) {
    if (p.tagsByCat) for (const [c, ts] of Object.entries(p.tagsByCat)) for (const t of ts) add(c, t);
    else for (const t of p.tags) flat.add(t);
  }
  /** @type {Record<string, TagInfo>} */
  let info = {};
  if (flat.size) { try { info = await api.tagInfo([...flat].slice(0, 2000), 3); } catch { /* offline: general */ } }
  for (const t of flat) add(info[t]?.category || 'general', t);
  /** @param {string} c */
  const list = (c) => [...(by[c] || [])];
  return { list };
}

/**
 * ComicInfo.xml (Anansi v2.0).
 * @param {{ name: string, poolId: number | null, pages: Array<Page & { bytes: number }>, summary: string, rtl?: boolean }} b
 */
async function comicInfo(b) {
  const posts = /** @type {Post[]} */ (b.pages.map((p) => p.post).filter(Boolean));
  const cats = await categorize(posts);
  const artists = cats.list('artist').filter((a) => !['conditional_dnp', 'sound_warning', 'unknown_artist', 'anonymous_artist', 'third-party_edit', 'epilepsy_warning'].includes(a));
  const rating = posts.reduce((r, p) => (RATING_RANK[p.rating] > RATING_RANK[r] ? p.rating : r), 's');
  const web = b.poolId ? `https://e621.net/pools/${b.poolId}` : posts[0] ? `https://e621.net/posts/${posts[0].id}` : '';
  const el = (/** @type {string} */ k, /** @type {string | number} */ v) => (v === '' || v === undefined ? '' : `  <${k}>${xml(String(v))}</${k}>\n`);
  const int = (/** @type {unknown} */ v) => Math.max(0, Math.floor(Number(v) || 0));
  const pages = b.pages.map((p, i) => `    <Page Image="${i}"${i === 0 ? ' Type="FrontCover"' : ''} ImageSize="${int(p.bytes)}"${int(p.post?.width) ? ` ImageWidth="${int(p.post?.width)}" ImageHeight="${int(p.post?.height)}"` : ''} />\n`).join('');
  return '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<ComicInfo xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n' +
    // In the schema's xs:sequence order: strict readers refuse anything else.
    el('Title', b.name) + el('Series', b.name) + el('Number', 1) + el('Summary', plainText(b.summary)) +
    el('Writer', artists.join(', ')) + el('Penciller', artists.join(', ')) +
    el('Tags', [...cats.list('species'), ...cats.list('general')].slice(0, 100).join(', ')) +
    el('Web', web) + el('PageCount', b.pages.length) +
    el('Characters', cats.list('character').join(', ')) +
    el('Manga', b.rtl ? 'YesAndRightToLeft' : '') +
    el('AgeRating', posts.length ? AGE[rating] : '') +
    `  <Pages>\n${pages}  </Pages>\n</ComicInfo>\n`;
}

/**
 * The export, as a job.
 * @param {CbzSource} src
 * @param {string} dest  the .cbz file, chosen in the save dialog
 * @param {{ includeVideos?: boolean }} opts
 * @returns {import('./jobs').JobSpec}
 */
function exportJob(src, dest, opts) {
  return {
    // Folders run in the local lane; their only network use is the pool's description and
    // tag kinds, which are skipped when offline.
    kind: 'cbz', lane: src.kind === 'posts' ? 'net' : 'local', label: `Export ${path.basename(dest)}`,
    run: async (ctx) => {
      const { name, poolId, pages: all } = await pagesOf(src);
      /** @type {CbzResult} */
      const res = { file: dest, pages: 0, skipped: { video: 0, flash: 0, other: 0 }, failed: [], bytes: 0 };
      const pages = all.filter((p) => {
        if (p.ext === 'swf') { res.skipped.flash++; return false; }
        if (isVideoExt(p.ext) && !opts.includeVideos) { res.skipped.video++; return false; }
        if (p.ext && !IMAGE_EXT.has(p.ext) && !isVideoExt(p.ext)) { res.skipped.other++; return false; }
        return true;
      });
      if (!pages.length) throw new Error(all.length ? 'Nothing to export: every page is a video or Flash (tick Include videos for videos)' : 'Nothing to export: no pictures here');
      await roomFor(pages, dest);
      ctx.progress(0, pages.length);
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'f-e6-tch-cbz-'));
      const part = dest + '.part';
      try {
        /** @type {Array<Page & { bytes: number, path: string }>} */
        const ready = [];
        for (const [i, pg] of pages.entries()) {
          if (ctx.cancelled()) { res.stopped = true; return res; }
          try {
            const f = await materialize(pg, tmpDir, i);
            const st = await fsp.stat(f);
            ready.push({ ...pg, bytes: st.size, path: f });
            ctx.addBytes(st.size);
          } catch (e) {
            const id = pg.post?.id ?? null;
            res.failed.push({ id, message: errorMessage(e) });
            ctx.fail(id, errorMessage(e));
          }
          ctx.progress(i + 1, pages.length);
        }
        if (!ready.length) throw new Error('No page could be read');
        let summary = '';
        if (poolId) { try { summary = (await api.findPool(String(poolId)))[0]?.description || ''; } catch { /* offline */ } }
        // Read right to left in the Reader: comic readers are told so.
        const rtl = src.kind === 'posts' && src.rtl !== undefined ? !!src.rtl : !!(poolId && settings.readerProgress(poolId)?.rtl);
        const info = await comicInfo({ name, poolId, pages: ready, summary, rtl });
        const width = Math.max(4, String(ready.length).length);
        const zip = new yazl.ZipFile();
        ready.forEach((p, i) => zip.addFile(p.path, `${String(i + 1).padStart(width, '0')}.${p.ext === 'jpeg' ? 'jpg' : p.ext}`, { compress: false, mtime: new Date() }));
        zip.addBuffer(Buffer.from(info, 'utf8'), 'ComicInfo.xml', { compress: true, mtime: new Date() });
        zip.end();
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(part);
          const stopTimer = setInterval(() => { if (ctx.cancelled()) { out.destroy(new Error('stopped')); } }, 300);
          out.on('error', (e) => { clearInterval(stopTimer); reject(e); });
          out.on('close', () => { clearInterval(stopTimer); resolve(undefined); });
          zip.outputStream.on('error', (e) => out.destroy(e));
          zip.outputStream.pipe(out);
        });
        if (ctx.cancelled()) { res.stopped = true; return res; }
        await fsp.rename(part, dest);
        res.pages = ready.length;
        res.bytes = (await fsp.stat(dest)).size;
        return res;
      } catch (e) {
        if (ctx.cancelled()) { res.stopped = true; return res; }
        throw e;
      } finally {
        await fsp.rm(part, { force: true }).catch(() => { /* already gone */ });
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => { /* temp; the OS cleans it */ });
      }
    },
  };
}

/** About how big a page is, without reading it. @param {Page} p */
async function sizeOf(p) {
  if (p.file) { try { return (await fsp.stat(p.file)).size; } catch { return 0; } }
  return Number(p.size || p.post?.size) || 0;
}

/**
 * Refuses to start without room: pages from archives and downloads go through the temp
 * folder first, and the whole archive is written next to where you're saving it.
 * @param {Page[]} pages @param {string} dest
 */
async function roomFor(pages, dest) {
  let temp = 0, total = 0;
  for (const p of pages) { const n = await sizeOf(p); total += n; if (!p.file) temp += n; }
  const free = async (/** @type {string} */ dir) => { try { const s = await fsp.statfs(dir); return s.bavail * s.bsize; } catch { return Infinity; } };
  const SLACK = 200 * 1024 * 1024;
  const [ft, fd] = await Promise.all([free(os.tmpdir()), free(path.dirname(dest))]);
  const sameDisk = path.parse(path.resolve(os.tmpdir())).root.toLowerCase() === path.parse(path.resolve(dest)).root.toLowerCase();
  const need = (/** @type {number} */ n) => `${(n / 2 ** 30).toFixed(1)} GB`;
  if (sameDisk ? ft < temp + total + SLACK : ft < temp + SLACK) throw new Error(`Not enough free disk space: this export needs about ${need(sameDisk ? temp + total : temp)} (temp files${sameDisk ? ' and the CBZ' : ''})`);
  if (!sameDisk && fd < total + SLACK) throw new Error(`Not enough free space where you're saving it: the CBZ needs about ${need(total)}`);
}

/**
 * What an export will do, for the dialog: pages, how many are saved, how many need
 * downloading (and about how much). Not for "any folder" (picked later).
 * @param {CbzSource} src
 * @returns {Promise<CbzPlan | null>}
 */
async function plan(src) {
  if (src.kind === 'dir') return null;
  const { name, pages } = await pagesOf(src);
  /** @type {CbzPlan} */
  const out = { name, pages: 0, saved: 0, packed: 0, download: 0, downloadBytes: 0, videos: 0, flash: 0, unavailable: 0 };
  for (const p of pages) {
    if (p.ext === 'swf') { out.flash++; continue; }
    if (isVideoExt(p.ext)) out.videos++;
    else if (!IMAGE_EXT.has(p.ext)) { out.unavailable++; continue; }
    out.pages++;
    if (p.file) out.saved++;
    else if (p.zip) { out.saved++; out.packed++; }
    else if (p.url) { out.download++; out.downloadBytes += Number(p.size) || 0; }
  }
  return out;
}

/** Temp folders a crash left behind (older than an hour, so never a running export's). */
async function cleanStale() {
  const tmp = os.tmpdir();
  /** @type {string[]} */
  let names;
  try { names = await fsp.readdir(tmp); } catch { return 0; }
  let n = 0;
  for (const d of names) {
    if (!/^f-e6-tch-cbz-[\w-]+$/.test(d)) continue;
    try {
      const st = await fsp.lstat(path.join(tmp, d));
      if (!st.isDirectory() || Date.now() - st.mtimeMs < 3600e3) continue;
      await fsp.rm(path.join(tmp, d), { recursive: true, force: true });
      n++;
    } catch { /* in use or gone */ }
  }
  return n;
}

/** A default file name: the source's name, made safe. @param {string} name */
const fileNameFor = (name) => `${String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || 'export'}.cbz`; // eslint-disable-line no-control-regex

/** The name to suggest before the job runs (cheap: no files read). @param {CbzSource} src */
function suggestName(src) {
  if (src.kind === 'folder') { const m = String(src.name).match(/^\d+ - (.+)$/); return fileNameFor(m ? m[1] : src.name); }
  if (src.kind === 'dir') return fileNameFor(path.basename(String(src.dir)));
  return fileNameFor(typeof src.name === 'string' && src.name ? src.name : 'posts');
}

module.exports = { exportJob, suggestName, pagesOf, comicInfo, plan, cleanStale };
