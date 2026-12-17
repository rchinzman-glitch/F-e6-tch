// Tidy up, Remove and the record; a compacted pool in the Reader. e621 mocked; the trash
// is replaced by a folder so nothing reaches the real Recycle Bin.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'tt1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (win, fn, arg, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await win.evaluate(fn, arg)) return true; await new Promise((r) => setTimeout(r, 150)); } console.log('timed out: ' + fn); return false; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
// Each post its own file; 5002 is the same file as 5001.
const fileOf = (id) => Buffer.concat([PNG, Buffer.from(String(id === 5002 ? 5001 : id))]);
const md5Of = (id) => md5(fileOf(id));

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
const raw = (id, m = md5Of(id), w = 100, hgt = 100) => ({ id, rating: 's', tags: { artist: ['a'], general: ['g'] }, score: { total: 1 }, fav_count: 0,
  file: { md5: m, ext: 'png', size: PNG.length, width: w, height: hgt, url: `https://static1.e621.net/data/aa/bb/${m}.png` },
  preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
/** @param {string} dir @param {Array<[number, string, Buffer, string?]>} files */
function folder(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, name, bytes] of files) fs.writeFileSync(path.join(dir, name), bytes);
  fs.writeFileSync(path.join(dir, '_posts.json'), JSON.stringify(files.map(([id]) => raw(id))));
}
// Post 1000 in three folders; posts 5001/5002 are the same file.
folder(path.join(roots.Pool, '77 - P'), [[1000, '001_1000.png', fileOf(1000)], [1001, '002_1001.png', fileOf(1001)]]);
folder(path.join(roots.Artist, 'a'), [[1000, '1000.png', fileOf(1000)], [3000, '3000.png', fileOf(3000)]]);
folder(path.join(roots.Tag, 't'), [[1000, '1000.png', fileOf(1000)], [5001, '5001.png', fileOf(5001)], [5002, '5002.png', fileOf(5002)], [3001, '3001.png', fileOf(3001)]]);
// A pool of 20 JPEG pages, to be compacted (7z + JPEG XL).
const J = path.join(__dirname, '..', 'fixtures', 'jpgs');
const jmd5 = JSON.parse(fs.readFileSync(path.join(J, 'md5.json'), 'utf8'));
const cdir = path.join(roots.Pool, '88 - C');
fs.mkdirSync(cdir, { recursive: true });
const cposts = [];
for (let i = 0; i < 20; i++) {
  const id = 8000 + i;
  fs.copyFileSync(path.join(J, `${i}.jpg`), path.join(cdir, `${String(i + 1).padStart(3, '0')}_${id}.jpg`));
  cposts.push({ ...raw(id, jmd5[i], 400, 600), file: { md5: jmd5[i], ext: 'jpg', size: fs.statSync(path.join(J, `${i}.jpg`)).size, width: 400, height: 600 }, pools: [88] });
}
fs.writeFileSync(path.join(cdir, '_posts.json'), JSON.stringify(cposts));
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ saveRoots: roots, requestIntervalMs: 100, downloadDelayMs: 0 }));
const TRASH = path.join(T, 'trash');
fs.mkdirSync(TRASH);

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ shell }, { png, trash }) => {
    const fsx = process.mainModule.require('fs'), px = process.mainModule.require('path'), cx = process.mainModule.require('crypto');
    let n = 0;
    shell.trashItem = async (f) => { fsx.renameSync(f, px.join(trash, `${++n}_${px.basename(f)}`)); };
    const b1 = Buffer.from(png, 'hex');
    const fileOf = (id) => Buffer.concat([b1, Buffer.from(String(id === 5002 ? 5001 : id))]);
    const md5Of = (id) => cx.createHash('md5').update(fileOf(id)).digest('hex');
    const byMd5 = new Map([1000, 1001, 1002, 3000, 3001, 5001, 5002, 9000, 9001].map((id) => [md5Of(id), fileOf(id)]));
    globalThis.__posts = 0;
    const post = (id) => {
      const big = id === 9000 || id === 9001;
      const m = md5Of(id);
      return { id, rating: 's', tags: { artist: ['a'], general: ['g'] }, score: { total: 1 }, fav_count: 0,
        file: { md5: m, ext: 'png', size: fileOf(id).length, width: big ? 300 : 100, height: big ? 300 : 100, url: `https://static1.e621.net/data/aa/bb/${m}.png` },
        preview: { url: null }, sample: { url: null }, flags: { deleted: id === 3001 }, relationships: { parent_id: id === 1000 ? 9000 : id === 1002 ? 9001 : null, children: id === 9000 ? [1000] : id === 9001 ? [1002] : [] }, pools: [] };
    };
    globalThis.__net = 0;
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      globalThis.__net++;
      if (u.host === 'static1.e621.net') return new Response(byMd5.get(u.pathname.match(/([0-9a-f]{32})/)[1]) || b1, { status: 200 });
      if (u.pathname === '/posts.json') {
        globalThis.__posts++;
        const m = (u.searchParams.get('tags') || '').match(/id:([\d,]+)/);
        return new Response(JSON.stringify({ posts: m ? m[1].split(',').map((x) => post(Number(x))) : (u.searchParams.get('page') || '1') === '1' ? [post(5002)] : [] }), { status: 200 });
      }
      if (u.pathname === '/pools.json') return new Response(JSON.stringify([{ id: 77, name: 'P', post_count: 2, post_ids: [1000, 1001] }]), { status: 200 });
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex'), trash: TRASH });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  win.on('dialog', (d) => { console.log('  confirm:', d.message().split('\n')[0]); d.accept(); });
  await win.waitForSelector('#readBtn', { state: 'attached' });
  await win.waitForTimeout(800);
  if (await win.locator('#dlg h2').count()) await win.click('text=Skip for now').catch(() => {});

  // ---------- duplicates ----------
  const rep = await win.evaluate(() => e6.tidy.duplicates());
  const g1000 = rep.groups.find((g) => g.ids.length === 1 && g.ids[0] === 1000);
  ok(g1000 && g1000.copies.length === 3 && g1000.copies[0].category === 'Pool', `post 1000: 3 copies, Pool first (${g1000 && g1000.copies.map((c) => c.category)})`);
  const gm = rep.groups.find((g) => g.ids.includes(5001));
  ok(gm && gm.ids.join() === '5001,5002' || gm && gm.ids.sort().join() === '5001,5002', 'same file under two ids is found by MD5');
  await win.click('[data-open="library"]');
  await win.click('text=Tidy up…');
  await win.waitForSelector('.tidy-group');
  await win.screenshot({ path: path.join(OUT, 'tidy-dups.png') });
  await win.click('.tidy button.accent');  // Keep the first in each
  ok(await until(win, () => !!document.querySelector('.tidy .note') && /No duplicates|0 posts/.test(document.querySelector('.tidy').textContent)), 'waited for the page (tidy:100)');
  const trashed = fs.readdirSync(TRASH);
  ok(trashed.length === 3, `3 extra copies went to the trash (${trashed})`);
  ok(fs.existsSync(path.join(roots.Pool, '77 - P', '001_1000.png')), 'the Pool copy stayed');
  const tPosts = JSON.parse(fs.readFileSync(path.join(roots.Tag, 't', '_posts.json'), 'utf8')).map((p) => p.id);
  ok(!tPosts.includes(1000) && tPosts.includes(3001), `_posts.json lost only the removed posts (${tPosts})`);
  ok(fs.existsSync(path.join(roots.Tag, 't', '_posts.json.bak')), '_posts.json.bak kept');
  const gone5002 = await win.evaluate(() => e6.record.removedOf([5001, 5002]));
  ok(gone5002.length === 1, `the id left with no copy is recorded as removed (${gone5002})`);

  // ---------- better versions ----------
  // Post 1002 in two folders, added now (Keep the first would have removed one); and
  // Settings say skip posts saved elsewhere, which Replace must not obey.
  for (const [dir, name] of [[path.join(roots.Pool, '77 - P'), '003_1002.png'], [path.join(roots.Artist, 'a'), '1002.png']]) {
    fs.writeFileSync(path.join(dir, name), fileOf(1002));
    const pj = path.join(dir, '_posts.json');
    fs.writeFileSync(pj, JSON.stringify([...JSON.parse(fs.readFileSync(pj, 'utf8')), raw(1002)]));
  }
  await win.evaluate(() => e6.settings.set({ savedElsewhere: 'skip' }));
  await win.evaluate(() => e6.library.scan());
  await app.evaluate(() => { globalThis.__posts = 0; });
  await win.click('.tabs button:nth-child(2)');
  await win.click('.tidy button.accent');
  await win.waitForSelector('.tidy-better', { timeout: 30000 });
  const req = await app.evaluate(() => globalThis.__posts);
  const items = await win.locator('.tidy-better .why').allTextContents();
  ok(items.some((t) => t.includes('#1000') && t.includes('more pixels')), `parent with more pixels flagged (${items})`);
  ok(items.some((t) => t.includes('#3001') && t.includes('Deleted')), 'deleted on e621 flagged');
  ok(req <= 3, `${req} requests for the check (one batch plus the related pass)`);
  await win.screenshot({ path: path.join(OUT, 'tidy-better.png') });
  await win.locator('.tidy-better', { hasText: '#1000' }).locator('button', { hasText: 'Replace' }).click();
  ok(await until(win, () => /replaced by #9000/.test(document.querySelector('.tidy').textContent)), 'waited for the page (tidy:131)');
  ok(fs.readdirSync(path.join(roots.Pool, '77 - P')).some((f) => /9000\.png$/.test(f)), 'the better version saved into the old folder');
  ok(!fs.existsSync(path.join(roots.Pool, '77 - P', '001_1000.png')), 'the old file went to the trash');
  ok((await win.evaluate(() => e6.record.list())).items.some((r) => r.id === 1000 && /replaced by #9000/.test(r.reason)), 'recorded: replaced by #9000');
  // T2: one copy of 1002 is replaced; the other stays, and 1002 isn't marked removed.
  const row1002 = win.locator('.tidy-better', { hasText: '#1002' });
  const where1002 = (await row1002.locator('.why').textContent()).match(/in (\S+\/[^:]+):/)[1];
  await row1002.locator('button', { hasText: 'Replace' }).click();
  ok(await until(win, () => /replaced by #9001/.test(document.querySelector('.tidy').textContent)), 'waited for the page (tidy:139)');
  const msg1002 = await win.locator('.tidy-better', { hasText: '#9001' }).textContent();
  const [cat, ...tgt] = where1002.split('/');
  const dir1002 = path.join(roots[cat], tgt.join('/'));
  const other = cat === 'Pool' ? path.join(roots.Artist, 'a') : path.join(roots.Pool, '77 - P');
  ok(fs.readdirSync(dir1002).some((f) => /9001\.png$/.test(f)) && !fs.readdirSync(dir1002).some((f) => /1002\.png$/.test(f)), `9001 saved in ${where1002} despite "skip", 1002 trashed there`);
  ok(fs.readdirSync(other).some((f) => /1002\.png$/.test(f)), 'the other copy of 1002 was kept');
  ok(/Other copies of #1002 were kept/.test(msg1002) && msg1002.includes(where1002), `says where: ${msg1002}`);
  ok(!(await win.evaluate(() => e6.record.removedOf([1002]))).length, '1002 not marked removed (a copy is left)');
  // Results survive switching tabs.
  await win.click('.tabs button:nth-child(3)');
  await win.click('.tabs button:nth-child(2)');
  ok(await win.isVisible('.tidy-better') && /Check again/.test(await win.locator('.tidy button.accent').first().textContent()), 'Better versions keeps its results across tabs');
  await win.click('.tabs button:nth-child(3)');
  ok(await win.isVisible('text=Allow saving again'), 'Removed list says "Allow saving again"');
  await win.click('.dlg .btns button.accent');
  await win.evaluate(() => e6.settings.set({ savedElsewhere: 'copy' }));

  // ---------- Remove, the badge, saving again ----------
  await win.evaluate(() => setSource({ type: 'library', target: { category: 'Artist', name: 'a' } }));
  await win.waitForSelector('#grid .cell');
  await win.click('#grid .cell[data-id="3000"]', { modifiers: ['Control'] });
  ok(await win.isVisible('#removeSel'), 'Remove shows for a selection of saved posts');
  await win.click('#removeSel');
  ok(await until(win, () => !document.querySelector('#grid .cell[data-id="3000"]')), 'waited for the page (tidy:163)');
  ok(!fs.existsSync(path.join(roots.Artist, 'a', '3000.png')), 'Remove moved the file to the trash');
  ok((await win.evaluate(() => e6.record.removedOf([3000]))).length === 1, 'and recorded it');
  const sum = await win.evaluate(() => e6.library.save([3000], { mode: 'folder', category: 'Tag', name: 'again' }));
  ok(sum.skipped === 1 && sum.saved === 0, `a plain save skips it (${JSON.stringify(sum)})`);
  const sum2 = await win.evaluate(() => e6.library.save([3000], { mode: 'folder', category: 'Tag', name: 'again' }, '', { allowRemoved: true }));
  ok(sum2.saved === 1, 'Save anyway saves it');
  await win.evaluate(() => e6.record.unremove([3000]));
  // The online grid shows "removed" for 5002 (or 5001).
  await win.evaluate(() => { S.posts = []; });
  const removedId = gone5002[0];
  await win.evaluate(() => refreshLibraryCount());
  await win.evaluate(() => setSource({ type: 'latest' }));
  await win.waitForSelector(`#grid .cell[data-id="${removedId}"]`);
  ok(await win.isVisible(`#grid .cell[data-id="${removedId}"] .b.removed`), 'the grid marks a removed post');
  await win.keyboard.press('Escape');

  // ---------- a compacted pool in the Reader ----------
  const tools = await win.evaluate(() => e6.compact.tools());
  const packed = !!(tools.sevenZip && tools.jxl);
  if (!packed) console.log('SKIP compacted pool in the Reader: 7-Zip or JPEG XL tools not found');
  // CI installs both tools, so there the skip would hide a real problem.
  if (process.env.CI) ok(packed, `CI has 7-Zip and JPEG XL tools (${JSON.stringify(tools)})`);
  if (packed) {
  const res = await win.evaluate((f) => e6.compact.run([f], { format: '7z', useJxl: true }), cdir);
  ok(res && res[0] && res[0].packed === 20, `pool compacted with JPEG XL (${JSON.stringify(res)})`);
  ok(!fs.readdirSync(cdir).some((f) => f.endsWith('.jpg')), 'no loose pages left');
  await win.evaluate(() => e6.library.scan());
  const mediaDir = path.join(T, 'profile', 'cache', 'media');
  const count = () => { let n = 0; for (const d of fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir) : []) n += fs.readdirSync(path.join(mediaDir, d)).length; return n; };
  const before = count();
  await win.evaluate(() => Reader.open({ target: { category: 'Pool', name: '88 - C' } }));
  ok(await until(win, () => /of 20/.test(document.querySelector('#rCount').textContent)), 'waited for the page (tidy:195)');
  ok(await until(win, () => { const i = document.querySelector('#rPage img.r-img'); return i && i.complete && i.naturalWidth === 400; }), 'page 1 rebuilt from the archive (400 px wide)');
  const net0 = await app.evaluate(() => globalThis.__net);
  for (let i = 0; i < 17; i++) await win.keyboard.press('ArrowRight');
  ok(await until(win, () => document.querySelector('#rCount').textContent === 'page 18 of 20'), 'waited for the page (tidy:200)');
  ok(await until(win, () => { const i = document.querySelector('#rPage img.r-img'); return i && i.complete && i.naturalWidth === 400; }), 'waited for the page (tidy:201)');
  await win.waitForTimeout(1500);
  const unpacked = count() - before;
  // Pages passed quickly are skipped; a slow machine (CI) unpacks more of them on the way.
  ok(unpacked > 0 && unpacked < 17, `holding → past 17 pages unpacked ${unpacked} pages, not every one`);
  ok(await app.evaluate(() => globalThis.__net) === net0, 'flipping through a compacted pool asks e621 for nothing');
  // Byte-identical: page 18 from the media cache equals the original JPEG.
  const page18 = Buffer.from(await win.evaluate(async () => [...new Uint8Array(await (await fetch('e6media://post/8017')).arrayBuffer())]));
  ok(md5(page18) === jmd5[17], `page 18 rebuilt byte for byte (${page18.length} bytes, MD5 ${md5(page18) === jmd5[17] ? 'matches' : 'differs'})`);
  await win.screenshot({ path: path.join(OUT, 'reader-compacted.png') });
  await win.keyboard.press('Escape');
  // T1: the Library grid shows every page of the compacted folder (nothing turned away).
  await win.evaluate(() => setSource({ type: 'library', target: { category: 'Pool', name: '88 - C' } }));
  ok(await until(win, () => document.querySelectorAll('#grid .cell').length === 20), 'waited for the page (tidy:214)');
  const thumbsOk = await until(win, () => [...document.querySelectorAll('#grid .cell img')].every((i) => i.complete && i.naturalWidth > 0), null, 60000);
  ok(thumbsOk, 'all 20 archived thumbnails load in the grid');
  // Archive-only Remove: marked removed, no files moved, the file stays in the archive.
  const ar = await win.evaluate(() => e6.library.remove([8000]));
  ok(ar.removed === 1 && ar.files === 0 && ar.archived === 1, `archive-only post marked removed (${JSON.stringify(ar)})`);
  }
  await win.evaluate(() => e6.tidy.ignore(1, 2));
  await app.close();
  const recFile = JSON.parse(fs.readFileSync(path.join(T, 'profile', 'record.json'), 'utf8'));
  ok(recFile.removed && recFile.removed['1000'] && (!packed || (recFile.removed['8000'] && recFile.saved && recFile.saved['8000'])), 'record.json written on quit: removed and saved halves');
  ok(Array.isArray(recFile.ignored) && recFile.ignored.some(([a, b]) => a === 1 && b === 2), 'ignored kept as pairs, oldest first');
  // T3: an unreadable record.json is kept aside and the window says so.
  fs.writeFileSync(path.join(T, 'profile', 'record.json'), '{"removed": {"1": tru');
  const app2 = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app2.evaluate(() => { globalThis.fetch = async () => new Response('[]', { status: 200 }); });
  const w2 = await app2.firstWindow();
  const toastSeen = await until(w2, () => [...document.querySelectorAll('.toast')].some((t) => /couldn't be read/.test(t.textContent)), null, 20000);
  ok(toastSeen, 'the window says the removed list couldn\'t be read');
  ok(fs.readdirSync(path.join(T, 'profile')).some((f) => f.startsWith('record.json.bad-')), 'the bad file is kept as record.json.bad-…');
  ok(await w2.isVisible('.toast >> text=Open folder'), 'the notice has an Open folder button');
  await app2.close();
  // U1: a record that can't be opened (here: a folder in its place) is left alone.
  const recPath = path.join(T, 'profile', 'record.json');
  if (fs.existsSync(recPath)) fs.renameSync(recPath, recPath + '.moved');
  fs.mkdirSync(recPath, { recursive: true });
  fs.writeFileSync(path.join(recPath, 'keep.txt'), 'x');
  const app3 = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app3.evaluate(() => { globalThis.fetch = async () => new Response('[]', { status: 200 }); });
  const w3 = await app3.firstWindow();
  ok(await until(w3, () => [...document.querySelectorAll('.toast')].some((t) => /couldn't be opened/.test(t.textContent)), null, 20000), 'a record that can\'t be opened is reported');
  await w3.evaluate(() => e6.record.unremove([1]));
  await w3.evaluate(() => e6.library.remove([999999]));
  await app3.close();
  ok(fs.statSync(recPath).isDirectory() && fs.existsSync(path.join(recPath, 'keep.txt')), 'and left alone: nothing written over it');
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
