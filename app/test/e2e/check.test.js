// Library → Check and repair. e621 mocked; the trash is a folder.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'ck1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const fileOf = (id) => Buffer.concat([PNG, Buffer.from(String(id))]);
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const raw = (id) => ({ id, rating: 's', tags: { artist: ['a'], general: ['g'] }, score: { total: 1 }, fav_count: 0,
  file: { md5: md5(fileOf(id)), ext: 'png', size: fileOf(id).length, width: 1, height: 1, url: `https://static1.e621.net/data/aa/bb/${md5(fileOf(id))}.png` },
  preview: { url: null }, sample: { url: null }, flags: { deleted: id === 6007 }, relationships: {}, pools: [] });
// An empty zip: just the end-of-central-directory record.
const EMPTY_ZIP = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
const A = path.join(roots.Artist, 'a');
fs.mkdirSync(A, { recursive: true });
fs.writeFileSync(path.join(A, '6001.png'), fileOf(6001));               // fine
fs.writeFileSync(path.join(A, '6002.png'), Buffer.from('cut short'));     // damaged
fs.writeFileSync(path.join(A, '6004.png'), fileOf(6004));               // not in _posts.json
fs.writeFileSync(path.join(A, '6005.png'), fileOf(6099));               // not listed, and not its post's file
fs.writeFileSync(path.join(A, 'archive-007.zip'), EMPTY_ZIP);           // not in _archive.json (K5)
fs.writeFileSync(path.join(A, '_archive.json'), JSON.stringify({ parts: [{ archive: 'archive-001.zip', entries: [{ name: '5999.png', post_id: 5999 }] }] }));
fs.writeFileSync(path.join(A, '_posts.json'), JSON.stringify([raw(6001), raw(6002), raw(6003), raw(6007)])); // 6003, 6007: no file
const TT = path.join(roots.Tag, 't');
fs.mkdirSync(TT, { recursive: true });
fs.writeFileSync(path.join(TT, '6010.png'), fileOf(6010));               // no _posts.json
const TU = path.join(roots.Tag, 'u');
fs.mkdirSync(TU, { recursive: true });
fs.writeFileSync(path.join(TU, '6020.png'), fileOf(6020));
fs.writeFileSync(path.join(TU, '_posts.json'), '[{"id": 6020, ');         // broken
// A pool folder: 6042 isn't listed; adding it must keep pool order (001_6041 before 002_6042).
const PP = path.join(roots.Pool, '5 - P');
fs.mkdirSync(PP, { recursive: true });
fs.writeFileSync(path.join(PP, '001_6041.png'), fileOf(6041));
fs.writeFileSync(path.join(PP, '002_6042.png'), fileOf(6042));
fs.writeFileSync(path.join(PP, '_posts.json'), JSON.stringify([raw(6041)]));
// 6030 is gone from e621: a rebuild keeps its old entry.
const TV = path.join(roots.Tag, 'v');
fs.mkdirSync(TV, { recursive: true });
fs.writeFileSync(path.join(TV, '6030.png'), fileOf(6030));
fs.writeFileSync(path.join(TV, '6031.png'), fileOf(6031));
fs.writeFileSync(path.join(TV, '_posts.json'), JSON.stringify([raw(6030)]));
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ firstRun: false, saveRoots: roots, requestIntervalMs: 50, downloadDelayMs: 0 }));
const TRASH = path.join(T, 'trash');
fs.mkdirSync(TRASH);

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ shell }, { png, trash }) => {
    const fsx = process.mainModule.require('fs'), px = process.mainModule.require('path'), cx = process.mainModule.require('crypto');
    let n = 0;
    shell.trashItem = async (f) => { fsx.renameSync(f, px.join(trash, `${++n}_${px.basename(f)}`)); };
    const b1 = Buffer.from(png, 'hex');
    const fileOf = (id) => Buffer.concat([b1, Buffer.from(String(id))]);
    const md5Of = (id) => cx.createHash('md5').update(fileOf(id)).digest('hex');
    const ids = [6001, 6002, 6003, 6004, 6005, 6007, 6010, 6020, 6031, 6041, 6042, 6099];
    const byMd5 = new Map(ids.map((id) => [md5Of(id), fileOf(id)]));
    const post = (id) => ({ id, rating: 's', tags: { artist: ['a'], general: ['g'] }, score: { total: 1 }, fav_count: 0,
      file: { md5: md5Of(id), ext: 'png', size: fileOf(id).length, width: 1, height: 1, url: id === 6007 ? null : `https://static1.e621.net/data/aa/bb/${md5Of(id)}.png` },
      preview: { url: null }, sample: { url: null }, flags: { deleted: id === 6007 }, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.host === 'static1.e621.net') {
        const m = u.pathname.match(/([0-9a-f]{32})/)[1];
        // __badMd5: e621's server sends the wrong bytes for this file.
        if (globalThis.__badMd5 === m) return new Response(Buffer.from('also wrong'), { status: 200 });
        return new Response(byMd5.get(m) || b1, { status: 200 });
      }
      if (u.pathname === '/posts.json') {
        const tags = u.searchParams.get('tags') || '';
        const m = tags.match(/id:([\d,]+)/);
        const h = tags.match(/md5:([0-9a-f]{32})/);
        const list = m ? m[1].split(',').map(Number) : h ? ids.filter((id) => md5Of(id) === h[1]) : [];
        return new Response(JSON.stringify({ posts: list.filter((id) => ids.includes(id)).map(post) }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex'), trash: TRASH });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });

  const r = await win.evaluate(() => e6.check.run(null, false));
  const kinds = (k) => r.issues.filter((i) => i.kind === k);
  const desc = JSON.stringify(r.issues.map((i) => `${i.kind}:${i.folder}:${i.id || i.archive || ''}`));
  ok(r.folders === 5 && r.files === 10, `checked 5 folders, 10 files (${r.folders}, ${r.files})`);
  ok(kinds('missing').map((i) => i.id).sort().join() === '6003,6007', `missing: listed, no file (${desc})`);
  ok(kinds('corrupt').map((i) => i.id).join() === '6002', 'damaged: MD5 differs');
  ok(kinds('unlisted').map((i) => i.id).sort().join() === '6004,6005,6031,6042', 'unlisted files');
  ok(kinds('archive-missing').length === 1 && kinds('archive-unlisted').map((i) => i.archive).join() === 'archive-007.zip', 'archives: a listed one gone, one not in _archive.json');
  ok(kinds('posts-missing').some((i) => i.folder === 'Tag/t') && kinds('posts-bad').some((i) => i.folder === 'Tag/u'), '_posts.json missing and broken');
  ok(fs.readFileSync(path.join(TU, '_posts.json'), 'utf8') === '[{"id": 6020, ', 'the check changes nothing (broken file left as it is)');
  ok(!r.issues.some((i) => i.id === 6001), 'a good file isn\'t reported');

  // One folder only.
  const r1 = await win.evaluate((f) => e6.check.run(f, true), TT);
  ok(r1.folders === 1 && r1.issues.length === 1 && r1.deep, 'one folder, deep');
  ok(await win.evaluate(async () => { try { await e6.check.run('C:\\\\Windows', false); return false; } catch (e) { return /isn't in the library/.test(e.message); } }), 'a folder outside the library is refused');

  // The panel.
  await win.evaluate(() => Tidy.open('check'));
  await win.click('#dlg .tidy button:has-text("Check")');
  await win.waitForSelector('#dlg .tidy-h:has-text("Missing files (2)")', { timeout: 30000 });
  const txt = await win.textContent('#dlg');
  ok(/Damaged files \(1\)/.test(txt) && /Files with no post details \(4\)/.test(txt) && /Archive problems \(2\)/.test(txt) && /Post list missing or unreadable \(2\)/.test(txt), 'the panel groups them');
  ok(await win.locator('#dlg button:has-text("Download again (2)")').count() === 1 && await win.locator('#dlg button:has-text("Download again (1)")').count() === 1, 'Download again for missing and for damaged');
  await win.screenshot({ path: path.join(OUT, 'check.png') });
  const report = await win.evaluate(() => { let t = ''; navigator.clipboard.writeText = async (s) => { t = s; }; document.querySelector('#dlg button.mini, #dlg button') && [...document.querySelectorAll('#dlg button')].find((b) => b.textContent === 'Copy report').click(); return new Promise((res) => setTimeout(() => res(t), 200)); });
  ok(/F-e6-tch library check/.test(report) && /Damaged files \(1\)/.test(report) && /Artist\/a: 6002\.png is damaged/.test(report), 'text report');
  const rpt = path.join(T, 'report.txt');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, rpt);
  await win.click('#dlg button:has-text("Save report…")');
  await win.waitForTimeout(500);
  ok(fs.existsSync(rpt) && /Missing files \(2\)/.test(fs.readFileSync(rpt, 'utf8')), 'Save report writes the file');
  await win.keyboard.press('Escape');

  // Repairs.
  const items = r.issues.filter((i) => i.kind === 'missing' || i.kind === 'corrupt').map((i) => ({ folder: i.folderPath, id: i.id, ...(i.file ? { file: i.file } : {}) }));
  const rd = await win.evaluate((x) => e6.check.redownload(x), items);
  ok(rd.fixed === 2, `downloaded 6002 and 6003 again (${JSON.stringify(rd)})`);
  ok(md5(fs.readFileSync(path.join(A, '6002.png'))) === md5(fileOf(6002)) && fs.existsSync(path.join(A, '6003.png')), 'the damaged file is replaced under its name; the missing one saved');
  ok(fs.readdirSync(TRASH).some((n) => n.includes('6002.png')), 'the damaged file went to the trash after the new one checked out');
  ok(rd.deleted.includes(6007) && rd.failed.some((f) => f.id === 6007 && /deleted on e621/.test(f.message)), 'a post deleted on e621 is reported');
  // A file next to the folder (a real, absolute path on any system) is refused, and says why.
  const outside = await win.evaluate((x) => e6.check.redownload([{ folder: x.f, id: 6001, file: x.p }]), { f: A, p: path.join(path.dirname(A), '6001.png') });
  ok(outside.fixed === 0 && outside.failed.length === 1 && /isn't in the folder/.test(outside.failed[0].message), `a file outside the folder is refused (${JSON.stringify(outside.failed)})`);

  // T3: the new download fails its MD5 too: the old file stays, nothing goes to the trash.
  const trashBefore = fs.readdirSync(TRASH).length;
  fs.writeFileSync(path.join(A, '6001.png'), Buffer.from('damaged later'));
  await app.evaluate((_e, m) => { globalThis.__badMd5 = m; }, md5(fileOf(6001)));
  const bad = await win.evaluate((x) => e6.check.redownload([{ folder: x.f, id: 6001, file: x.p }]), { f: A, p: path.join(A, '6001.png') });
  ok(bad.fixed === 0 && bad.failed.length === 1 && /didn't match e621's MD5 either; the old file was kept/.test(bad.failed[0].message), `a download that fails its MD5 too is reported (${JSON.stringify(bad)})`);
  ok(fs.readFileSync(path.join(A, '6001.png'), 'utf8') === 'damaged later' && fs.readdirSync(TRASH).length === trashBefore, 'the original stays and nothing goes to the trash');
  ok(!fs.readdirSync(A).some((f) => f.endsWith('.part') || f.endsWith('.damaged')), 'no temp files left');
  // Fixed by something else before the repair swaps it in: left alone, trash untouched.
  await app.evaluate(() => { globalThis.__badMd5 = null; });
  fs.writeFileSync(path.join(A, '6001.png'), fileOf(6001));
  const mt = fs.statSync(path.join(A, '6001.png')).mtimeMs;
  const again = await win.evaluate((x) => e6.check.redownload([{ folder: x.f, id: 6001, file: x.p }]), { f: A, p: path.join(A, '6001.png') });
  ok(again.failed.length === 0 && md5(fs.readFileSync(path.join(A, '6001.png'))) === md5(fileOf(6001)) && fs.statSync(path.join(A, '6001.png')).mtimeMs === mt && fs.readdirSync(TRASH).length === trashBefore, `a file already good again is left alone, nothing trashed (${JSON.stringify(again)})`);

  const un = r.issues.filter((i) => i.kind === 'unlisted' && i.id !== 6031).map((i) => ({ folder: i.folderPath, id: i.id, file: i.file }));
  un.push({ folder: TU, id: 6020, file: path.join(TU, '6020.png') }); // _posts.json there is broken
  const au = await win.evaluate((x) => e6.check.addUnlisted(x), un);
  const listed = JSON.parse(fs.readFileSync(path.join(A, '_posts.json'), 'utf8')).map((p) => p.id);
  ok(au.fixed === 2 && listed.includes(6004) && !listed.includes(6005), `6004 and 6042 added; 6005 left out (${JSON.stringify(au)})`);
  ok(JSON.parse(fs.readFileSync(path.join(PP, '_posts.json'), 'utf8')).map((p) => p.id).join() === '6041,6042', 'added in pool order');
  ok(au.failed.some((f) => f.id === 6020 && /rebuild it first/.test(f.message)), 'a folder whose _posts.json is broken is reported, and the others still done');
  ok(au.failed.some((f) => f.id === 6005 && /post #6099/.test(f.message)), 'the wrong file is named as the post it really is');
  ok(fs.existsSync(path.join(A, '_posts.json.bak')), '_posts.json backed up first');

  const rb = await win.evaluate((f) => e6.check.rebuild(f), TU);
  ok(rb.fixed === 1 && JSON.parse(fs.readFileSync(path.join(TU, '_posts.json'), 'utf8'))[0].id === 6020, 'rebuild _posts.json');
  ok(fs.readFileSync(path.join(TU, '_posts.json.bak'), 'utf8') === '[{"id": 6020, ', 'the broken one is kept as .bak');
  await win.evaluate((f) => e6.check.rebuild(f), TT);
  const rv = await win.evaluate((f) => e6.check.rebuild(f), TV);
  ok(JSON.parse(fs.readFileSync(path.join(TV, '_posts.json'), 'utf8')).map((p) => p.id).sort().join() === '6030,6031' && !rv.failed.length, 'rebuild keeps the old entry of a post e621 no longer has');

  const r2 = await win.evaluate(() => e6.check.run(null, false));
  ok(r2.issues.every((i) => i.kind.startsWith('archive') || i.id === 6007 || i.id === 6005), `checked again: only archives, 6005 and the deleted post are left (${JSON.stringify(r2.issues.map((i) => i.kind + ':' + (i.id || i.archive)))})`);

  await app.close();
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
