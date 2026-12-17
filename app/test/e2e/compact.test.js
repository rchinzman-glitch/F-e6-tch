// Compact: nothing is removed unless the archive checks out; zip when 7-Zip isn't there; no
// JPEG XL without its tools; the _archive.json sidecar. Tools are swapped out in the main process.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'cp1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const J = path.join(__dirname, '..', 'fixtures', 'jpgs');

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ saveRoots: roots, requestIntervalMs: 500 }));
/** A folder of 3 JPEGs and 2 PNGs; post 5 has no _posts.json entry. */
const folder = (name) => {
  const dir = path.join(roots.Tag, name);
  fs.mkdirSync(dir, { recursive: true });
  const posts = [];
  const sums = {};
  for (let i = 1; i <= 5; i++) {
    const buf = i <= 3 ? fs.readFileSync(path.join(J, `${i}.jpg`)) : Buffer.concat([PNG, Buffer.from(String(i))]);
    const ext = i <= 3 ? 'jpg' : 'png';
    fs.writeFileSync(path.join(dir, `${i}.${ext}`), buf);
    sums[`${i}.${ext}`] = md5(buf);
    if (i < 5) posts.push({ id: i, rating: 's', score: { total: i }, fav_count: 0, tags: { artist: ['ann'], general: ['snow'], species: ['wolf'] }, file: { md5: md5(buf), ext, size: buf.length, width: 4, height: 4 }, pools: [] });
  }
  fs.writeFileSync(path.join(dir, '_posts.json'), JSON.stringify(posts));
  return { dir, sums };
};
const loose = (dir) => fs.readdirSync(dir).filter((f) => /^\d+\.(jpg|png)$/.test(f)).sort();

(async () => {
  const A = folder('failcheck'), B = folder('zipped'), C = folder('nojxl');
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => { globalThis.fetch = async () => new Response('[]', { status: 200 }); });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.evaluate(() => e6.library.scan());
  const run = (dir, opts) => win.evaluate(async (x) => { try { return await e6.compact.run([x.dir], x.opts); } catch (e) { return { thrown: e.message }; } }, { dir, opts });

  // ---------- an archive that doesn't check out: nothing removed ----------
  const M = { sz: path.join(APP, 'main', 'sevenzip.js'), jx: path.join(APP, 'main', 'jxl.js') };
  await app.evaluate((_e, m) => {
    const fsx = process.mainModule.require('fs');
    const sz = process.mainModule.require(m.sz);
    globalThis.__sz = { find: sz.find, create: sz.create, testAndList: sz.testAndList };
    sz.find = () => 'fake-7z';
    sz.create = async (zip) => { fsx.writeFileSync(zip, 'not really an archive'); };
    // 7-Zip "lists" every file with a wrong CRC.
    sz.testAndList = async () => new Map(['1.jpg', '2.jpg', '3.jpg', '4.png', '5.png'].map((n) => [n, { crc: '00000000', size: 1, packed: 1 }]));
  }, M);
  const r1 = await run(A.dir, { format: '7z', useJxl: false });
  ok(Array.isArray(r1) && /didn't check out inside archive-001\.7z; nothing was removed/.test(r1[0].error || ''), `a failed check is reported (${JSON.stringify(r1)})`);
  ok(JSON.stringify(loose(A.dir)) === JSON.stringify(Object.keys(A.sums).sort()), 'every loose file is still there');
  ok(!fs.existsSync(path.join(A.dir, 'archive-001.7z')) && !fs.existsSync(path.join(A.dir, '_archive.json')), 'the bad archive is removed and nothing is recorded');
  ok(Object.entries(A.sums).every(([n, s]) => md5(fs.readFileSync(path.join(A.dir, n))) === s), 'the files are untouched');

  // A JPEG XL conversion that fails its byte-for-byte check stops the folder the same way.
  await app.evaluate((_e, m) => {
    const jx = process.mainModule.require(m.jx);
    globalThis.__jx = { find: jx.find, encodeVerified: jx.encodeVerified };
    jx.find = () => ({ cjxl: 'cjxl', djxl: 'djxl', dir: 'x' });
    jx.encodeVerified = async () => { throw new Error('the rebuilt JPEG differs from the original'); };
  }, M);
  const r1b = await run(A.dir, { format: 'zip', useJxl: true });
  ok(Array.isArray(r1b) && /rebuilt JPEG differs/.test(r1b[0].error || '') && loose(A.dir).length === 5 && !fs.readdirSync(A.dir).some((f) => /^archive-|\.jxl$/.test(f)), `a failed JPEG XL check leaves the folder as it was (${JSON.stringify(r1b)})`);

  // ---------- no 7-Zip, no JPEG XL tools ----------
  await app.evaluate((_e, m) => {
    const sz = process.mainModule.require(m.sz);
    const jx = process.mainModule.require(m.jx);
    sz.find = () => null; jx.find = () => null;
  }, M);
  const tools = await win.evaluate(() => e6.compact.tools());
  ok(tools.sevenZip === null && tools.defaultFormat === 'zip' && tools.jxl === null, `without 7-Zip the default is zip (${JSON.stringify(tools)})`);
  const r2 = await run(B.dir, {});
  ok(Array.isArray(r2) && r2[0].packed === 5 && !r2[0].error, `packed into a zip with no format chosen (${JSON.stringify(r2)})`);
  ok(fs.existsSync(path.join(B.dir, 'archive-001.zip')) && loose(B.dir).length === 0, 'archive-001.zip written, loose files gone');
  ok(fs.existsSync(path.join(B.dir, '_posts.json')), '_posts.json stays');
  const r7 = await run(C.dir, { format: '7z' });
  ok(r7.thrown && /7-Zip/.test(r7.thrown) && loose(C.dir).length === 5, `asking for 7z without 7-Zip is refused (${JSON.stringify(r7)})`);
  const rj = await run(C.dir, { format: 'zip', useJxl: true });
  ok(rj.thrown && /JPEG XL tools \(cjxl\/djxl\) weren't found/.test(rj.thrown) && loose(C.dir).length === 5, 'asking for JPEG XL without its tools is refused, nothing touched');
  const r3 = await run(C.dir, { format: 'zip' });
  const sideC = JSON.parse(fs.readFileSync(path.join(C.dir, '_archive.json'), 'utf8'));
  ok(r3[0].packed === 5 && sideC.parts[0].entries.every((e) => !e.transform && !e.name.endsWith('.jxl')), 'without the tools, JPEGs go in as they are');

  // ---------- the sidecar ----------
  const side = JSON.parse(fs.readFileSync(path.join(B.dir, '_archive.json'), 'utf8'));
  const part = side.parts[0];
  ok(side.format === 'e6-desktop-archive/1' && side.category === 'Tag' && side.target === 'zipped' && side.parts.length === 1 && typeof side.updated === 'string', `sidecar header (${JSON.stringify({ ...side, parts: undefined })})`);
  ok(part.archive === 'archive-001.zip' && part.zip === 'archive-001.zip' && part.format === 'zip' && !Number.isNaN(Date.parse(part.created)) && part.bytes === fs.statSync(path.join(B.dir, 'archive-001.zip')).size && part.original_bytes === Object.keys(B.sums).reduce((a, n) => a + (n.endsWith('.jpg') ? fs.statSync(path.join(J, n)).size : PNG.length + 1), 0), `part: name, format, sizes (${JSON.stringify({ ...part, entries: part.entries.length })})`);
  const e1 = part.entries.find((e) => e.name === '1.jpg');
  ok(e1 && e1.post_id === 1 && e1.md5 === B.sums['1.jpg'] && /^[0-9a-f]{8}$/.test(e1.crc32) && e1.ext === 'jpg' && e1.size === fs.statSync(path.join(J, '1.jpg')).size && typeof e1.compressed === 'number', `entry: id, md5, crc32, sizes (${JSON.stringify(e1 && { ...e1, tags: undefined })})`);
  ok(e1.md5_matches_post === true && e1.url === 'https://e621.net/posts/1' && e1.rating === 's' && e1.score === 1 && JSON.stringify(e1.artists) === '["ann"]' && JSON.stringify(e1.tags) === '{"artist":["ann"],"general":["snow"],"species":["wolf"]}', 'entry: post info and tags by category');
  const e5 = part.entries.find((e) => e.name === '5.png');
  ok(e5 && e5.post_id === 5 && e5.tags === null && /no entry in _posts\.json/.test(e5.note) && e5.md5_matches_post === null, 'a file with no _posts.json entry is still packed, and says so');
  ok(part.entries.length === 5 && new Set(part.entries.map((e) => e.name)).size === 5, 'one entry per file');

  // Compacted posts still open (from the zip).
  await win.evaluate(() => e6.library.scan());
  const served = await win.evaluate(() => fetch('e6media://post/4').then(async (r) => [r.status, (await r.arrayBuffer()).byteLength]));
  ok(served[0] === 200 && served[1] === PNG.length + 1, `a packed post is served from the archive (${served})`);

  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
