// Browse mode: a tag is added every N posts shown, drift picks from the close or the loose end
// of the related tags, and the mix never grows past maxTags. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT, ready } = require('./common');
const T = path.join(OUT, 'br1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ requestIntervalMs: 500 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => {
    // Starter "start": 20 related tags, close01 the most specific ... loose20 the least.
    // Each candidate's own list is empty, so a high drift has nowhere to hop.
    const rel = Array.from({ length: 20 }, (_, i) => `${i < 10 ? 'close' : 'loose'}${String(i + 1).padStart(2, '0')}`);
    globalThis.__tagq = []; globalThis.__postq = [];
    const tag = (name) => {
      if (name === 'start') return { name, category: 0, post_count: 50000, related_tags: rel.map((t, i) => `${t} ${1000 - i * 40}`).join(' ') };
      if (rel.includes(name)) return { name, category: 0, post_count: 1000, related_tags: '' };
      return null;
    };
    let nextId = 900000;
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/tags.json') {
        const names = String(u.searchParams.get('search[name]') || '').split(',');
        globalThis.__tagq.push(names.join(','));
        return new Response(JSON.stringify(names.map(tag).filter(Boolean)), { status: 200 });
      }
      if (u.pathname === '/posts.json') {
        const limit = Number(u.searchParams.get('limit'));
        globalThis.__postq.push({ tags: u.searchParams.get('tags'), limit });
        const posts = Array.from({ length: limit }, () => ({ id: nextId--, rating: 's', tags: { general: ['start'] }, score: { total: 1 }, fav_count: 0,
          file: { md5: 'a'.repeat(32), ext: 'png', size: 1, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] }));
        return new Response(JSON.stringify({ posts }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await ready(win);
  const query = () => win.textContent('#queryText');
  const added = async () => (await query()).split(' ').filter((t) => t.startsWith('~') && t !== '~start').map((t) => t.slice(1));
  const panel = () => win.textContent('#driftPanel');

  // ---------- every: one tag per 5 posts shown ----------
  await app.evaluate(() => { globalThis.__postq = []; });
  await win.evaluate(() => Browse.start(['start'], { every: 5, drift: 0, order: 'random', maxTags: 8 }));
  ok(await until(async () => (await added()).length === 1), 'Browse added its first tag');
  const q1 = (await app.evaluate(() => globalThis.__postq)).filter((q) => /start/.test(q.tags || ''));
  ok(q1[0] && q1[0].limit === 5 && q1[0].tags === 'start order:random', `pages are as big as "every" (${JSON.stringify(q1[0])})`);
  ok((await added()).length === 1 && /every 5/.test(await panel()), `after 5 posts shown, one tag added (${await query()})`);
  await win.evaluate(() => loadMore());
  ok(await until(async () => (await added()).length === 2), 'Browse added its second tag');
  ok((await added()).length === 2, `5 more posts, one more tag (${await query()})`);
  ok(/order:random$/.test(await query()) && (await query()).startsWith('~start ~'), 'the mix is searched as "any of"');

  // ---------- drift 0: the closest related tags ----------
  const close = await added();
  // Each pick lands within 10% of the top of what's left: the 1st to 3rd of 20, then of 19.
  ok(close.every((t) => /^close0[1-4]$/.test(t)), `drift 0 picks from the top of the list (${close})`);

  // ---------- maxTags: the oldest added tag goes, the starter stays (drift under 50) ----------
  await win.evaluate(() => Browse.start(['start'], { every: 500, drift: 0, order: 'random', maxTags: 2 }));
  await win.waitForTimeout(800);
  for (let i = 0; i < 3; i++) {
    const before = await query();
    await win.click('#driftPanel button:has-text("Drift now")');
    ok(await until(async () => (await query()) !== before), 'the close-tag search moved on');
  }
  const capped = (await query()).split(' ').filter((t) => t.startsWith('~'));
  ok(capped.length === 2 && capped[0] === '~start', `never more than 2 tags, and the starter is kept (${capped})`);
  ok(/− close0/.test(await panel()), 'the log says which tag was dropped');

  // ---------- drift 100: the loose end, and the starter can go ----------
  await win.evaluate(() => Browse.start(['start'], { every: 500, drift: 100, order: 'random', maxTags: 2 }));
  await win.waitForTimeout(800);
  for (let i = 0; i < 2; i++) {
    const before = await query();
    await win.click('#driftPanel button:has-text("Drift now")');
    ok(await until(async () => (await query()) !== before), 'the loose-tag search moved on');
  }
  const loose = (await query()).split(' ').filter((t) => t.startsWith('~')).map((t) => t.slice(1));
  // From the bottom of what's left: loose17 to loose20 (the second pick comes from the 19 left after the first).
  ok(loose.length === 2 && loose.every((t) => /^loose(1[7-9]|20)$/.test(t)), `drift 100 picks from the bottom, and at 50% or more the starter can be dropped (${loose})`);

  // ---------- no tag comes back, and a dry list says so ----------
  await win.evaluate(() => Browse.start(['start'], { every: 500, drift: 0, order: 'random', maxTags: 30 }));
  await win.waitForTimeout(800);
  for (let i = 0; i < 25 && !/No further related tags/.test(await panel()); i++) {
    const before = await query();
    await win.click('#driftPanel button:has-text("Drift now")');
    ok(await until(async () => (await query()) !== before || /No further related tags/.test(await panel()), 8000), 'Browse moved on or ran out of tags');
  }
  const all = (await query()).split(' ').filter((t) => t.startsWith('~'));
  ok(all.length === 21 && new Set(all).size === 21, `all 20 related tags added once each (${all.length - 1})`);
  ok(/No further related tags to add/.test(await panel()), 'then it says there are no more');

  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
