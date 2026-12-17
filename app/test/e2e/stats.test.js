// Library stats: totals, folders, charts, a bar click filters Library. Offline.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'st1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const J = path.join(__dirname, '..', 'fixtures', 'jpgs');
const jpg = (i) => fs.readFileSync(path.join(J, `${i}.jpg`));
const raw = (id, bytes, rating, tags) => ({ id, rating, tags, score: { total: 1 }, fav_count: 0, description: '',
  file: { md5: md5(bytes), ext: 'jpg', size: bytes.length, width: 10, height: 10, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
const A = path.join(roots.Artist, 'artx');
fs.mkdirSync(A, { recursive: true });
const posts = [];
for (let i = 0; i < 4; i++) {
  fs.writeFileSync(path.join(A, `${8000 + i}.jpg`), jpg(i));
  posts.push(raw(8000 + i, jpg(i), i === 3 ? 'e' : 's', { artist: ['artx', 'conditional_dnp'], species: ['fox'], character: i < 2 ? ['chr_a'] : [], copyright: [], general: ['solo', i ? 'smile' : 'gore'] }));
}
fs.writeFileSync(path.join(A, '_posts.json'), JSON.stringify(posts));
const B = path.join(roots.Tag, 'wolves');
fs.mkdirSync(B, { recursive: true });
fs.writeFileSync(path.join(B, '8100.jpg'), jpg(5));
fs.writeFileSync(path.join(B, '8001.jpg'), jpg(1)); // the same post saved twice: counted once
fs.writeFileSync(path.join(B, '_posts.json'), JSON.stringify([raw(8100, jpg(5), 'q', { artist: ['arty'], species: ['wolf'], general: ['solo'] }), posts[1]]));
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ firstRun: false, saveRoots: roots, blacklist: 'gore' }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => { globalThis.fetch = async () => new Response('offline', { status: 503 }); });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.evaluate(() => e6.library.scan());
  await win.waitForTimeout(1500); // the start-up scans are done

  const st = await win.evaluate(() => e6.library.stats());
  ok(st.totals.posts === 5 && st.totals.files === 6 && st.totals.folders === 2, `totals: 5 posts, 6 files, 2 folders (${JSON.stringify(st.totals)})`);
  ok(st.tags.artist.map((t) => t.name).join() === 'artx,arty', `artists, without conditional_dnp (${JSON.stringify(st.tags.artist)})`);
  ok(st.tags.species[0].name === 'fox' && st.tags.species[0].count === 4 && st.tags.general[0].name === 'solo' && st.tags.general[0].count === 5, 'species and general counted per post');
  ok(st.ratings.s === 3 && st.ratings.q === 1 && st.ratings.e === 1, 'rating mix');
  ok(st.blacklisted === 1, 'one blacklisted post counted');
  ok(st.folders[0].name === 'artx' && st.byCategory.Artist.posts === 4 && st.byCategory.Tag.posts === 2, 'folders and categories');
  ok(st.estimate.looseJpeg === st.totals.bytes && st.estimate.saving === Math.round(st.totals.bytes * 0.15), 'savings estimate: 15% of loose JPEGs');
  ok(st.types[0].name === 'jpg' && st.months.length >= 1, 'file types and months');
  const st2 = await win.evaluate(() => e6.library.stats());
  ok(st2.at === st.at, 'kept until the library changes');

  await win.evaluate(() => Dialogs.library('stats'));
  await win.waitForSelector('#dlg .st-card');
  const txt = await win.textContent('#dlg');
  ok(/includes 1 blacklisted post/.test(txt) && /Top artists/.test(txt) && /about .* an estimate|an estimate/.test(txt), 'Stats tab: note, charts, estimate labelled');
  await win.screenshot({ path: path.join(OUT, 'stats.png') });
  await win.click('#dlg .st-card:has(h3:text("Top species")) .st-bar:has(text:text("wolf"))');
  await win.waitForFunction(() => S.source.type === 'library' && S.tagStates.get('wolf') === 'on');
  await win.waitForFunction(() => S.posts.length === 1);
  ok(await win.evaluate(() => S.posts[0].id === 8100), 'a bar click shows those posts in Library');

  // A new save makes the stats stale.
  fs.writeFileSync(path.join(B, '8101.jpg'), jpg(6));
  await win.evaluate(() => e6.library.scan());
  const st3 = await win.evaluate(() => e6.library.stats());
  ok(st3.totals.files === 7 && st3.totals.posts === 5 && st3.at > st.at, `recounted after a scan: one more file, the same posts (it isn't in _posts.json), a new time (${JSON.stringify(st3.totals)})`);

  await app.close();
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
