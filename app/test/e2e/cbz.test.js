// Export as CBZ: a pool folder (loose and compacted), a selection, any folder, Stop.
// e621 mocked; pages are compared byte for byte with the originals.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const yauzl = require(path.join(APP, 'node_modules', 'yauzl'));
const T = path.join(OUT, 'cb1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const J = path.join(__dirname, '..', 'fixtures', 'jpgs');
const jpg = (i) => fs.readFileSync(path.join(J, `${i}.jpg`));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const CATS = { artx: 1, 'conditional_dnp': 1, chrx: 4, foxy: 5, gen1: 0 };
const raw = (id, bytes, rating = 's', ext = 'jpg', pools = []) => ({ id, rating, tags: { artist: ['artx', 'conditional_dnp'], character: ['chrx'], species: ['foxy'], general: ['gen1'] }, score: { total: 1 }, fav_count: 0, description: '',
  file: { md5: md5(bytes), ext, size: bytes.length, width: 400, height: 600, url: `https://static1.e621.net/data/aa/bb/${md5(bytes)}.${ext}` },
  preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools });

/** Reads a zip: [{ name, data, compressed }]. */
const readZip = (file) => new Promise((resolve, reject) => {
  yauzl.open(file, { lazyEntries: true }, (err, zf) => {
    if (err) return reject(err);
    const out = [];
    zf.on('end', () => resolve(out));
    zf.on('entry', (e) => zf.openReadStream(e, (e2, rs) => {
      if (e2) return reject(e2);
      const bufs = []; rs.on('data', (d) => bufs.push(d));
      rs.on('end', () => { out.push({ name: e.fileName, data: Buffer.concat(bufs), stored: e.compressionMethod === 0 }); zf.readEntry(); });
    }));
    zf.readEntry();
  });
});

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
// Pool 88: three loose pages, one a video, saved out of id order.
const P = path.join(roots.Pool, '88 - Fox Tale');
fs.mkdirSync(P, { recursive: true });
const WEBM = Buffer.from('1a45dfa3 not really a video', 'utf8');
fs.writeFileSync(path.join(P, '001_7003.jpg'), jpg(0));
fs.writeFileSync(path.join(P, '002_7001.jpg'), jpg(1));
fs.writeFileSync(path.join(P, '003_7002.webm'), WEBM);
fs.writeFileSync(path.join(P, '004_7004.jpg'), jpg(2));
fs.writeFileSync(path.join(P, '_posts.json'), JSON.stringify([raw(7003, jpg(0), 's', 'jpg', [88]), raw(7001, jpg(1), 'q', 'jpg', [88]), raw(7002, WEBM, 's', 'webm', [88]), raw(7004, jpg(2), 'e', 'jpg', [88])]));
// Pool 89: to be compacted (7z + JPEG XL) first.
const C = path.join(roots.Pool, '89 - Packed');
fs.mkdirSync(C, { recursive: true });
for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(C, `${String(i + 1).padStart(3, '0')}_${7100 + i}.jpg`), jpg(3 + i));
fs.writeFileSync(path.join(C, '_posts.json'), JSON.stringify([0, 1, 2, 3, 4].map((i) => raw(7100 + i, jpg(3 + i), 's', 'jpg', [89]))));
// Any folder: names that sort wrongly as plain text.
const D = path.join(T, 'loose');
fs.mkdirSync(D, { recursive: true });
fs.writeFileSync(path.join(D, '10.jpg'), jpg(10));
fs.writeFileSync(path.join(D, '2.jpg'), jpg(2));
fs.writeFileSync(path.join(D, '1.jpg'), jpg(1));
fs.writeFileSync(path.join(D, 'notes.txt'), 'not a page');
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ firstRun: false, saveRoots: roots, requestIntervalMs: 50, downloadDelayMs: 0 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ dialog }, { png, cats }) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: globalThis.__save });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__open] });
    const cx = process.mainModule.require('crypto');
    const pngB = Buffer.from(png, 'hex');
    const m = cx.createHash('md5').update(pngB).digest('hex');
    globalThis.__slow = 0;
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.host === 'static1.e621.net') {
        if (globalThis.__slow) await new Promise((r) => setTimeout(r, globalThis.__slow));
        return new Response(pngB, { status: 200 });
      }
      if (u.pathname === '/posts.json') {
        const ids = (((u.searchParams.get('tags') || '').match(/id:([\d,]+)/) || [])[1] || '').split(',').filter(Boolean).map(Number);
        return new Response(JSON.stringify({ posts: ids.filter((id) => id >= 9000).map((id) => ({ id, rating: 'q', tags: { general: ['gen1'] }, score: { total: 1 }, fav_count: 0,
          file: { md5: m, ext: id === 9002 ? 'swf' : 'png', size: pngB.length, width: 1, height: 1, url: `https://static1.e621.net/data/aa/bb/${m}.png` }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] })) }), { status: 200 });
      }
      if (u.pathname === '/tags.json') {
        const names = (u.searchParams.get('search[name]') || u.searchParams.get('search[name_comma]') || '').split(',');
        return new Response(JSON.stringify(names.filter((n) => n in cats).map((n) => ({ name: n, category: cats[n], post_count: 10 }))), { status: 200 });
      }
      if (u.pathname === '/pools.json') return new Response(JSON.stringify([{ id: 88, name: 'Fox_Tale', post_ids: [7003, 7001, 7002, 7004], post_count: 4, description: 'A fox & a tale' }]), { status: 200 });
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex'), cats: CATS });
  const set = (k, v) => app.evaluate((_e, [k2, v2]) => { globalThis[k2] = v2; }, [k, v]);
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.evaluate(() => e6.library.scan());

  // 1. A pool folder from Library, through the dialog.
  const out1 = path.join(T, 'Fox Tale.cbz');
  await set('__save', out1);
  await win.evaluate(() => Dialogs.open('library'));
  await win.click('#dlg .it:has-text("88 - Fox Tale") button:has-text("CBZ")');
  await win.waitForSelector('#dlg h2:has-text("Export as CBZ")');
  await win.waitForSelector('#dlg :text("all saved: no downloads needed")');
  ok(/3 pages, all saved/.test(await win.textContent('#dlg')) && /1 video left out/.test(await win.textContent('#dlg')) && /Saved as: Fox Tale\.cbz/.test(await win.textContent('#dlg')), 'the dialog counts the pages and names the file');
  await win.screenshot({ path: path.join(OUT, 'cbz-dialog.png') });
  await win.click('#dlg button:has-text("Export…")');
  await win.waitForSelector('#toasts :text("Exported 3 pages")', { timeout: 30000 });
  ok(/1 video left out/.test(await win.textContent('#toasts')), 'the toast says the video was left out');
  let z = await readZip(out1);
  ok(z.map((e) => e.name).join() === '0001.jpg,0002.jpg,0003.jpg,ComicInfo.xml', `pages numbered in pool order (${z.map((e) => e.name)})`);
  ok(md5(z[0].data) === md5(jpg(0)) && md5(z[1].data) === md5(jpg(1)) && md5(z[2].data) === md5(jpg(2)), 'pages byte for byte the saved files');
  ok(z.filter((e) => e.name !== 'ComicInfo.xml').every((e) => e.stored), 'pages stored uncompressed');
  const ci = z[3].data.toString('utf8');
  ok(/<Title>Fox Tale<\/Title>/.test(ci) && /<PageCount>3<\/PageCount>/.test(ci) && /<Web>https:\/\/e621\.net\/pools\/88<\/Web>/.test(ci), 'ComicInfo: title, page count, pool link');
  ok(/<Writer>artx<\/Writer>/.test(ci) && /<Penciller>artx<\/Penciller>/.test(ci) && /<Characters>chrx<\/Characters>/.test(ci) && /<Tags>foxy, gen1<\/Tags>/.test(ci), `ComicInfo: artists (no DNP tag), characters, tags (${ci.match(/<Writer>.*|<Tags>.*/g)})`);
  ok(/<AgeRating>Adults Only 18\+<\/AgeRating>/.test(ci), 'ComicInfo: the strictest rating (e: Adults Only 18+)');
  ok(/<Page Image="0" Type="FrontCover"/.test(ci) && (ci.match(/<Page /g) || []).length === 3 && /<Summary>A fox &#38; a tale<\/Summary>/.test(ci), 'ComicInfo: pages with a front cover; summary escaped');

  const order = ['Title', 'Series', 'Number', 'Summary', 'Writer', 'Penciller', 'Tags', 'Web', 'PageCount', 'Characters', 'AgeRating', 'Pages'].map((k) => ci.indexOf(`<${k}>`));
  ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), `ComicInfo elements in schema order (${order})`);
  // 2. Include videos.
  const out2 = path.join(T, 'with-video.cbz');
  await set('__save', out2);
  const r2 = await win.evaluate(() => e6.cbz.export({ kind: 'folder', category: 'Pool', name: '88 - Fox Tale' }, { includeVideos: true }));
  z = await readZip(out2);
  ok(r2.pages === 4 && z[2].name === '0003.webm', 'Include videos: the video goes in its place');

  // 3. A compacted pool: unpacked, JPEG XL rebuilt, checked.
  const tools = await win.evaluate(() => e6.compact.tools());
  if (tools.sevenZip && tools.jxl) {
    const cr = await win.evaluate((f) => e6.compact.run([f], { format: '7z', useJxl: true }), C);
    ok(cr[0] && cr[0].packed === 5 && !fs.readdirSync(C).some((n) => n.endsWith('.jpg')), 'pool 89 compacted');
    const out3 = path.join(T, 'packed.cbz');
    await set('__save', out3);
    const r3 = await win.evaluate(() => e6.cbz.export({ kind: 'folder', category: 'Pool', name: '89 - Packed' }, {}));
    z = await readZip(out3);
    ok(r3.pages === 5 && [0, 1, 2, 3, 4].every((i) => md5(z[i].data) === md5(jpg(3 + i))), `compacted pages come out byte-identical to the original JPEGs (${JSON.stringify(r3.failed)})`);
    ok(!fs.readdirSync(require('os').tmpdir()).some((n) => n.startsWith('f-e6-tch-cbz-')), 'temp files removed');
  } else console.log('SKIP compacted pool: 7-Zip or JPEG XL tools not found');

  // 4. A selection: saved and not saved; Flash left out.
  const p4 = await win.evaluate(() => e6.cbz.plan({ kind: 'posts', ids: [7004, 9001, 9002], name: 'My picks' }));
  ok(p4.pages === 2 && p4.saved === 1 && p4.download === 1 && p4.flash === 1 && p4.downloadBytes > 0, `plan: 1 saved, 1 to download, Flash counted (${JSON.stringify(p4)})`);
  const out4 = path.join(T, 'sel.cbz');
  await set('__save', out4);
  const r4 = await win.evaluate(() => e6.cbz.export({ kind: 'posts', ids: [7004, 9001, 9002], name: 'My picks' }, {}));
  z = await readZip(out4);
  ok(r4.pages === 2 && r4.skipped.flash === 1 && md5(z[0].data) === md5(jpg(2)) && md5(z[1].data) === md5(PNG) && z[1].name === '0002.png', `selection: saved page from disk, unsaved one downloaded, Flash left out (${JSON.stringify(r4)})`);

  // 5. Any folder: natural order, only pictures.
  const out5 = path.join(T, 'loose.cbz');
  await set('__save', out5); await set('__open', D);
  const r5 = await win.evaluate(() => e6.cbz.export({ kind: 'dir' }, {}));
  z = await readZip(out5);
  ok(r5.pages === 3 && md5(z[0].data) === md5(jpg(1)) && md5(z[1].data) === md5(jpg(2)) && md5(z[2].data) === md5(jpg(10)), 'any folder: 1, 2, 10 (natural order), the text file left out');
  ok(await win.evaluate(async () => { try { await e6.cbz.export({ kind: 'folder', category: 'Pool', name: '..\\..' }, {}); return false; } catch (e) { return /no longer in the library/.test(e.message); } }), 'a folder outside the library is refused');

  // 6. Stop removes the unfinished file.
  const out6 = path.join(T, 'stopped.cbz');
  await set('__save', out6); await set('__slow', 1500);
  await win.evaluate(() => { window.__r6 = e6.cbz.export({ kind: 'posts', ids: [9003, 9004, 9005, 9006], name: 'Slow' }, {}); });
  await win.waitForTimeout(1200);
  await win.evaluate(async () => { const j = (await e6.jobs.list()).find((x) => x.kind === 'cbz' && x.state === 'running'); if (j) await e6.jobs.cancel(j.id); });
  const r6 = await win.evaluate(() => window.__r6);
  ok((r6 === null || r6.stopped) && !fs.existsSync(out6) && !fs.existsSync(out6 + '.part'), `Stop: no file left (${JSON.stringify(r6)})`);
  await set('__slow', 0);

  await app.close();
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
