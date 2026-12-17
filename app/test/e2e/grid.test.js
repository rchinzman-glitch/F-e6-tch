// Tag autocomplete, grouped grid sections, pool file numbering, and what e6media:// will serve. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'gr1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ saveRoots: roots, requestIntervalMs: 500, downloadDelayMs: 0 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ }, { png }) => {
    const bytes = Buffer.from(png, 'hex');
    const cx = process.mainModule.require('crypto');
    globalThis.__ac = []; globalThis.__cdn = [];
    // 7001-7003: pool 55 (in the order 7003, 7001, 7002); 7004: 1000th of a 1200-post pool; 7005: no pool.
    const P = {
      7001: { rating: 's', artist: ['ann'], pools: [55] },
      7002: { rating: 'q', artist: ['ann'], pools: [55] },
      7003: { rating: 's', artist: ['bo'], pools: [55] },
      7004: { rating: 'e', artist: ['conditional_dnp'], pools: [66] },
      7005: { rating: 's', artist: [], pools: [] },
    };
    const post = (id) => {
      const fileOf = Buffer.concat([bytes, Buffer.from(String(id))]);
      const md5 = cx.createHash('md5').update(fileOf).digest('hex');
      return { id, rating: P[id].rating, tags: { artist: P[id].artist, general: ['g'], species: ['wolf'] }, score: { total: 1 }, fav_count: 0,
        file: { md5, ext: 'png', size: fileOf.length, width: 1, height: 1, url: `https://static1.e621.net/data/aa/bb/${md5}.png` },
        preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: P[id].pools };
    };
    const big = Array.from({ length: 1200 }, (_, i) => 90000 + i); big[999] = 7004;
    const pools = { 55: { id: 55, name: 'Short_Story', post_count: 3, post_ids: [7003, 7001, 7002] }, 66: { id: 66, name: 'Long_One', post_count: 1200, post_ids: big } };
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.host === 'static1.e621.net') {
        globalThis.__cdn.push(u.pathname);
        const id = Object.keys(P).map(Number).find((i) => post(i).file.md5 === (u.pathname.match(/([0-9a-f]{32})/) || [])[1]);
        return new Response(id ? Buffer.concat([bytes, Buffer.from(String(id))]) : bytes, { status: 200 });
      }
      if (u.host !== 'e621.net') { globalThis.__cdn.push('OTHER ' + u.host); return new Response('no', { status: 500 }); }
      if (u.pathname === '/posts.json') {
        const m = (u.searchParams.get('tags') || '').match(/id:([\d,]+)/);
        const ids = m ? m[1].split(',').map(Number).filter((i) => P[i]) : (u.searchParams.get('page') || '1') === '1' ? Object.keys(P).map(Number) : [];
        return new Response(JSON.stringify({ posts: ids.map(post) }), { status: 200 });
      }
      if (u.pathname === '/tags/autocomplete.json') {
        globalThis.__ac.push(u.searchParams.get('search[name_matches]'));
        return new Response(JSON.stringify([
          { name: 'wolf', post_count: 500000, category: 5, antecedent_name: null },
          { name: 'wolf_girl', post_count: 1200, category: 0, antecedent_name: 'wolfgirl' },
        ]), { status: 200 });
      }
      if (u.pathname === '/pools.json') {
        const ids = String(u.searchParams.get('search[id]') || '').split(',').map(Number);
        return new Response(JSON.stringify(ids.map((i) => pools[i]).filter(Boolean)), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex') });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid .cell[data-id="7005"]');

  // ---------- autocomplete ----------
  await win.fill('#tagInput', 'wo');
  await win.waitForTimeout(700);
  ok((await app.evaluate(() => globalThis.__ac)).length === 0 && !(await win.locator('#ac.open').count()), 'two letters: no lookup');
  await win.fill('#tagInput', '-wol');
  await win.waitForSelector('#ac.open');
  ok(JSON.stringify(await app.evaluate(() => globalThis.__ac)) === '["wol"]', `three letters: one lookup, without the - (${JSON.stringify(await app.evaluate(() => globalThis.__ac))})`);
  const acText = await win.textContent('#ac');
  ok(/wolf_girl|wolf girl/.test(acText) && /← wolfgirl/.test(acText) && /500(\.0)?k/i.test(acText), `suggestions show the alias and the count (${acText})`);
  await win.keyboard.press('ArrowDown'); await win.keyboard.press('ArrowDown');
  ok(await win.locator('#ac div.hl').count() === 1 && /wolf.girl/.test(await win.textContent('#ac div.hl')), 'arrow keys move the highlight');
  await win.keyboard.press('Enter');
  ok(await until(() => win.evaluate(() => S.tagStates.has('wolf_girl')), 5000), 'the tag list knows wolf_girl');
  ok(await win.evaluate(() => S.tagStates.get('wolf_girl')) === 'ex' && await win.inputValue('#tagInput') === '', 'Enter adds the highlighted tag, kept as an exclusion');
  await win.evaluate(() => { S.tagStates.clear(); renderSidebar(); reload(); });
  await win.waitForSelector('#grid .cell[data-id="7005"]');

  // ---------- grouped sections ----------
  const sections = () => win.evaluate(() => [...document.querySelectorAll('#grid .group-h')].map((g) => `${g.childNodes[0].textContent}=${g.querySelector('.ct').textContent}`));
  await win.click('#groupBtns button[data-g="rating"]');
  ok(await until(async () => (await sections()).length === 3, 5000), 'three rating sections show');
  ok(JSON.stringify(await sections()) === '["Safe=3","Questionable=1","Explicit=1"]', `by rating: biggest first (${await sections()})`);
  await win.click('#groupBtns button[data-g="pool"]');
  ok(await until(async () => (await sections()).some((s) => s.includes('Short Story'))), 'the pool section shows its name');
  const byPool = await sections();
  ok(byPool[0] === 'Pool #55: Short Story=3' && byPool.at(-1) === '(not in a pool)=1' && byPool.length === 3, `by pool: names filled in, posts in no pool last (${byPool})`);
  await win.click('#grid .group-h:has-text("Short Story") button:text-is("Select")');
  ok(JSON.stringify(await win.evaluate(() => [...S.selected].sort())) === '[7001,7002,7003]', 'Select picks that section\'s posts');
  await win.evaluate(() => { S.selected.clear(); repaint(); });
  await win.click('#groupBtns button[data-g="artist"]');
  ok(await until(async () => !(await sections()).some((s) => s.startsWith('(looking up'))), 'every artist section has its name');
  const byArtist = await sections();
  ok(JSON.stringify(byArtist) === '["ann=2","bo=1","(no artist tag)=2"]', `by artist: conditional_dnp isn't an artist (${byArtist})`);
  ok(await win.locator('#grid .cell[data-id="7001"]').count() === 1, 'each post shows once');
  await win.click('#groupBtns button[data-g="artist"]');
  ok(await win.locator('#grid .group-h').count() === 0, 'clicking it again turns grouping off');

  // ---------- pool numbering ----------
  const r1 = await win.evaluate(() => e6.library.save([7001, 7002, 7003], { mode: 'folder', category: 'Pool', name: '55 - Short Story', poolId: 55 }));
  const pdir = path.join(roots.Pool, '55 - Short Story');
  const names = fs.readdirSync(pdir).filter((f) => f.endsWith('.png')).sort();
  ok(r1 && r1.saved === 3 && JSON.stringify(names) === '["001_7003.png","002_7001.png","003_7002.png"]', `pool files numbered in pool order (${names})`);
  await win.evaluate(() => e6.library.save([7004], { mode: 'folder', category: 'Pool', name: '66 - Long One', poolId: 66 }));
  const long = fs.readdirSync(path.join(roots.Pool, '66 - Long One')).filter((f) => f.endsWith('.png'));
  ok(JSON.stringify(long) === '["1000_7004.png"]', `a 1200-post pool uses four digits (${long})`);
  await win.evaluate(() => e6.library.save([7005], { mode: 'folder', category: 'Tag', name: 'loose' }));
  ok(fs.existsSync(path.join(roots.Tag, 'loose', '7005.png')), 'outside a pool: just the id');

  // ---------- e6media:// serves only what it should ----------
  await win.evaluate(() => e6.library.scan());
  const st = await win.evaluate(async () => {
    const get = (u) => fetch(u).then((r) => r.status, () => 0);
    return {
      saved: await get('e6media://post/7003'),
      notSaved: await get('e6media://post/424242'),
      dots: await get('e6media://post/..%2F..%2F..%2Fprofile%2Fsettings.json'),
      dotsId: await get('e6media://post/7003%2F..%2F..%2Fsettings.json'),
      negative: await get('e6media://post/-7003'),
      pickUnknown: await get('e6media://pick/0123456789abcdef01234567'),
      pickDots: await get('e6media://pick/..%2F..%2Fsettings.json'),
      host: await get('e6media://elsewhere/x'),
    };
  });
  ok(st.saved === 200, 'a saved post is served');
  ok(st.notSaved === 404 && st.dots === 404 && st.dotsId === 404 && st.negative === 404, `post/ serves only saved posts by id (${JSON.stringify(st)})`);
  ok(st.pickUnknown === 404 && st.pickDots === 404, 'pick/ serves only files picked this session');
  ok(st.host === 400, 'unknown hosts are refused');
  const before = (await app.evaluate(() => globalThis.__cdn)).length;
  await win.evaluate(() => fetch('e6media://cdn/..%2F..%2Fdata%2Fx%2F..%2Fsample%2Fa.jpg').catch(() => null));
  await win.evaluate(() => fetch('e6media://cdn/data/../../../etc/passwd').catch(() => null));
  const cdn = (await app.evaluate(() => globalThis.__cdn)).slice(before);
  ok(cdn.length >= 1 && cdn.every((p) => p.startsWith('/') && !p.startsWith('OTHER')), `cdn/ only ever asks e621's file server (${JSON.stringify(cdn)})`);

  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
