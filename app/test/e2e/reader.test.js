// Reader: online (pool 77, 200 pages, mocked e621) and offline (the same pool saved).
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'rt1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (win, fn, arg, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await win.evaluate(fn, arg)) return true; await new Promise((r) => setTimeout(r, 100)); } console.log('timed out: ' + fn); return false; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const N = 200;
const ORDER = Array.from({ length: N }, (_, i) => 1000 + ((i * 37) % N));
const md5Of = (id) => String(id).padStart(32, 'a');
const raw = (id) => {
  const i = ORDER.indexOf(id);
  const vid = i === 5;
  return { id, rating: 's', tags: { artist: ['a'], general: i === 4 ? ['bl'] : ['g'] }, score: { total: 1 }, fav_count: 0,
    file: { md5: md5Of(id), ext: vid ? 'webm' : 'png', size: PNG.length, width: 800, height: 1200, url: `https://static1.e621.net/data/aa/bb/${md5Of(id)}.${vid ? 'webm' : 'png'}` },
    preview: { url: `https://static1.e621.net/data/preview/aa/bb/${md5Of(id)}.jpg` }, sample: { url: null, has: false }, flags: {}, relationships: {}, pools: [77] };
};

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({
  saveRoots: roots, requestIntervalMs: 200, blacklist: 'bl',
  follows: [{ kind: 'pool', query: '77', label: 'Pool #77', name: 'Test pool', lastSeenId: 1, newIds: [ORDER[9]] }],
}));

async function launch(mock) {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ }, { png, order, mode }) => {
    const bytes = Buffer.from(png, 'hex');
    globalThis.__cdn = []; globalThis.__live = 0; globalThis.__max = 0;
    const md5Of = (id) => String(id).padStart(32, 'a');
    const raw = (id) => { const i = order.indexOf(id); const vid = i === 5; return { id, rating: 's', tags: { artist: ['a'], general: i === 4 ? ['bl'] : ['g'] }, score: { total: 1 }, fav_count: 0,
      file: { md5: md5Of(id), ext: vid ? 'webm' : 'png', size: bytes.length, width: 800, height: 1200, url: `https://static1.e621.net/data/aa/bb/${md5Of(id)}.${vid ? 'webm' : 'png'}` },
      preview: { url: `https://static1.e621.net/data/preview/aa/bb/${md5Of(id)}.jpg` }, sample: { url: null }, flags: {}, relationships: {}, pools: [77] }; };
    globalThis.fetch = async (url) => {
      if (mode === 'offline') throw new TypeError('fetch failed');
      const u = new URL(String(url));
      if (u.host === 'static1.e621.net') {
        if (u.pathname.includes('/preview/')) return new Response(bytes, { status: 200 });
        const m = u.pathname.match(/([0-9a]{32})\./);
        globalThis.__cdn.push(Number(m[1].replace(/^a+/, '')));
        globalThis.__live++; globalThis.__max = Math.max(globalThis.__max, globalThis.__live);
        await new Promise((r) => setTimeout(r, 400));
        globalThis.__live--;
        return new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (u.pathname === '/pools.json') return new Response(JSON.stringify([{ id: 77, name: 'Test_pool', post_count: order.length, post_ids: order, category: 'series' }]), { status: 200 });
      if (u.pathname === '/posts.json') {
        const m = (u.searchParams.get('tags') || '').match(/id:([\d,]+)/);
        return new Response(JSON.stringify({ posts: m ? m[1].split(',').map((x) => raw(Number(x))) : [] }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex'), order: ORDER, mode: mock });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#readBtn', { state: 'attached' });
  await win.waitForTimeout(400);
  if (await win.locator('#dlg h2').count()) await win.click('text=Skip for now').catch(() => {});
  return { app, win };
}
const cur = (win) => win.evaluate(() => document.querySelector('#rCount').textContent);
const shownImg = (win) => win.evaluate(() => { const i = document.querySelector('#rPage img.r-img'); return i ? { src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 } : null; });

(async () => {
  // ---------- online ----------
  let { app, win } = await launch('online');
  await win.evaluate(() => setSource({ type: 'pool', id: 77, name: 'Test pool' }));
  await win.waitForSelector('#readBtn:not(.hidden)');
  await app.evaluate(() => { globalThis.__cdn = []; globalThis.__max = 0; });
  await win.click('#readBtn');
  ok(await until(win, () => /of 200/.test(document.querySelector('#rCount').textContent)), 'waited for the page (reader:76)');
  ok((await cur(win)) === 'page 10 of 200', `opens at the first new page of a followed pool (${await cur(win)})`);
  ok(await until(win, () => { const i = document.querySelector('#rPage img.r-img'); return i && i.complete && i.naturalWidth > 0; }), 'waited for the page (reader:78)');
  await win.waitForTimeout(1500);
  const first = await app.evaluate(() => [...globalThis.__cdn]);
  const near = [ORDER[9], ORDER[10], ORDER[11], ORDER[8]];
  ok(first.length <= 4 && first.every((id) => near.includes(id)), `loads only this page, the next two and the one before (${first.map((id) => ORDER.indexOf(id) + 1)})`);
  ok(first[0] === ORDER[9], 'the current page loads first');
  ok((await app.evaluate(() => globalThis.__max)) <= 3, `never more than 3 page loads at once (${await app.evaluate(() => globalThis.__max)})`);

  await win.keyboard.press('ArrowRight');
  ok((await cur(win)) === 'page 11 of 200', '→ next page');
  await win.keyboard.press('Space');
  ok((await cur(win)) === 'page 12 of 200', 'Space next page (fit page)');
  await win.mouse.click(100, 400);
  ok((await cur(win)) === 'page 11 of 200', 'click on the left half goes back');
  await win.mouse.click(1000, 400);
  ok((await cur(win)) === 'page 12 of 200', 'click on the right half goes on');
  await win.mouse.move(600, 400);
  await win.mouse.wheel(0, 120);
  await win.waitForTimeout(100);
  ok((await cur(win)) === 'page 13 of 200', 'the wheel turns pages in fit page');
  await win.keyboard.press('r');
  await win.keyboard.press('ArrowRight');
  ok((await cur(win)) === 'page 12 of 200', 'right to left: → goes back');
  await win.keyboard.press('r');
  // Flip through 40 pages quickly: still at most 3 at once, and pages skipped past aren't all fetched.
  await app.evaluate(() => { globalThis.__cdn = []; globalThis.__max = 0; });
  for (let i = 0; i < 40; i++) await win.keyboard.press('ArrowRight');
  await win.waitForTimeout(2500);
  const flip = await app.evaluate(() => [...globalThis.__cdn]);
  ok((await app.evaluate(() => globalThis.__max)) <= 3, `flipping 40 pages: at most 3 at once (${await app.evaluate(() => globalThis.__max)}), ${flip.length} fetched`);
  ok(flip.length < 40, `pages flipped past aren't all fetched (${flip.length} of 40)`);
  ok((await cur(win)) === 'page 52 of 200', 'arrived at page 52');

  // Blacklisted page 5, video page 6.
  await win.keyboard.press('Home');
  for (let i = 0; i < 4; i++) await win.keyboard.press('ArrowRight');
  ok(await win.locator('#rPage .r-hidden').count() === 1, 'a blacklisted page shows a blurred placeholder');
  await win.click('#rPage .r-hidden button');
  ok(await until(win, () => { const i = document.querySelector('#rPage img.r-img'); return i && i.complete && i.naturalWidth > 0; }), 'Show anyway shows it');
  await win.keyboard.press('ArrowRight');
  ok(await win.locator('#rPage video').count() === 1, 'a video page plays inline');
  await win.screenshot({ path: path.join(OUT, 'reader-page.png') });

  // Fit modes
  await win.keyboard.press('m');
  ok(await win.evaluate(() => document.querySelector('#rStage').classList.contains('fit-width')), 'M: fit width');
  await win.keyboard.press('m');
  ok(await win.locator('#rStage .r-slot').count() === 200, 'M: scroll mode, 200 slots');
  await win.evaluate(() => { document.querySelector('#rStage').scrollTop += 5000; });
  await win.waitForTimeout(800);
  const scrolled = await cur(win);
  ok(scrolled !== 'page 6 of 200', `scrolling moves the current page (${scrolled})`);
  ok((await app.evaluate(() => globalThis.__max)) <= 3, 'scroll mode: still at most 3 at once');
  await win.keyboard.press('m');
  await win.keyboard.press('Escape');
  ok(await win.evaluate(() => document.querySelector('#reader').classList.contains('hidden')), 'Esc closes the Reader');
  await win.waitForTimeout(500);
  const fol = await win.evaluate(() => e6.follows.list());
  ok(fol[0] && fol[0].newIds.length === 0, 'the new page counts as seen once read');

  // Reopen: continue or start over.
  await win.click('#readBtn');
  await win.waitForSelector('.r-ask');
  const ask = await win.locator('.r-ask').textContent();
  ok(/Continue from page \d+/.test(ask), `asks where to start: ${ask}`);
  await win.click('text=Start over');
  ok((await cur(win)) === 'page 1 of 200', 'Start over goes to page 1');
  await win.waitForTimeout(1300);
  ok(await win.evaluate((id) => Viewed.has(id), ORDER[0]), 'a page shown for a second counts as viewed');
  await win.keyboard.press('Escape');

  // From the viewer: Read pool from here
  await win.evaluate(() => openViewer(visiblePosts()[3].id));
  await win.click('text=Read pool from here');
  ok(await until(win, () => /of 200/.test(document.querySelector('#rCount').textContent)), 'waited for the page (reader:153)');
  ok((await cur(win)) === 'page 4 of 200', `Read pool from here starts at that post (${await cur(win)})`);
  ok(await win.evaluate(() => document.querySelector('#viewer').classList.contains('hidden')), 'the viewer closed');
  await win.keyboard.press('Escape');
  await app.close();
  const saved = JSON.parse(fs.readFileSync(path.join(T, 'profile', 'settings.json'), 'utf8'));
  ok(saved.readerProgress?.[0]?.poolId === 77, `progress written (${JSON.stringify(saved.readerProgress)})`);

  // ---------- offline: the pool saved to disk ----------
  const dir = path.join(roots.Pool, '77 - Test pool');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '_posts.json'), JSON.stringify(ORDER.map(raw)));
  ORDER.forEach((id, i) => fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(3, '0')}_${id}.${i === 5 ? 'webm' : 'png'}`), PNG));
  ({ app, win } = await launch('offline'));
  await win.click('[data-open="library"]');
  await win.waitForSelector('#dlg .it button.mini');
  await win.click('#dlg .it button.mini');
  ok(await until(win, () => !!document.querySelector('.r-ask') || /page 1 of 200/.test(document.querySelector('#rCount').textContent)), 'waited for the page (reader:170)');
  console.log('  debug ask:', await win.locator('.r-ask').count(), await cur(win));
  if (await win.locator('.r-ask').count()) await win.click('text=Start over');
  ok((await cur(win)) === 'page 1 of 200', `a saved pool opens offline, 200 pages (${await cur(win)})`);
  ok(await until(win, () => { const i = document.querySelector('#rPage img.r-img'); return i && i.complete && i.naturalWidth > 0; }), 'waited for the page (reader:174)');
  const im = await shownImg(win);
  ok(im && im.src .startsWith(`e6media://post/${ORDER[0]}?r=`) && im.ok, `page 1 is the first in pool order, from disk (${im && im.src})`);
  await win.keyboard.press('End');
  ok(await until(win, () => { const i = document.querySelector('#rPage img.r-img'); return i && i.complete && i.naturalWidth > 0; }), 'waited for the page (reader:178)');
  ok((await shownImg(win)).src .startsWith(`e6media://post/${ORDER[199]}?r=`), 'the last page too');
  await win.keyboard.press('Escape');
  await win.evaluate(() => e6.cache.clear());
  await win.evaluate(() => Reader.open({ poolId: 77 }));
  ok(await until(win, () => /of 200/.test(document.querySelector('#rCount').textContent) || !!document.querySelector('.r-ask')), 'waited for the page (reader:183)');
  ok(await win.locator('.toast', { hasText: 'saved copy' }).count() > 0, 'online open with e621 down falls back to the saved copy');
  await win.screenshot({ path: path.join(OUT, 'reader-offline.png') });
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
