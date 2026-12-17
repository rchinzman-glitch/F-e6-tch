// Follow and catch up: end-to-end with e621 mocked in the main process.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'ft1');
const PHASE = process.argv[2] || 'A';

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; };

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const MD5 = crypto.createHash('md5').update(PNG).digest('hex');

function seed(n, extra = {}) {
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
  const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
  const follows = [];
  for (let i = 0; i < n; i++) follows.push({ kind: 'artist', query: `art${i}`, label: `art${i}`, lastSeenId: 100, autoSave: i === 0, lastChecked: 0 });
  fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ saveRoots: roots, blacklist: 'bad_tag', requestIntervalMs: 1000, defaultRatings: { s: true, q: true, e: false }, follows, ...extra }));
}

/** Installs the fake e621 in the main process. */
async function mock(app, mode) {
  await app.evaluate(({ }, { mode, png, md5 }) => {
    const bytes = Buffer.from(png, 'hex');
    globalThis.__log = [];
    globalThis.__n = 0;
    const post = (id, tags) => ({ id, rating: 's', tags: { artist: [tags[0]], general: tags.slice(1) }, score: { total: 1 }, fav_count: 0,
      file: { md5, ext: 'png', size: bytes.length, width: 1, height: 1, url: `https://static1.e621.net/data/aa/bb/${id}.png` },
      preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      globalThis.__log.push({ t: Date.now(), host: u.host, path: u.pathname, tags: u.searchParams.get('tags') || '', page: u.searchParams.get('page') || '' });
      if (u.host === 'static1.e621.net') return new Response(bytes, { status: 200 });
      if (u.pathname === '/tags.json') {
        const names = (u.searchParams.get('search[name]') || '').split(',');
        return json(names.map((n, i) => ({ id: i + 1, name: n, category: 1, post_count: 1, related_tags: '' })));
      }
      if (u.pathname !== '/posts.json') return json([]);
      const tags = u.searchParams.get('tags') || '';
      const m = tags.match(/art(\d+)/);
      const i = m ? Number(m[1]) : -1;
      const page = u.searchParams.get('page') || '';
      const after = page.startsWith('a') ? Number(page.slice(1)) : 0;
      if (mode === 'B' && page.startsWith('a')) {
        globalThis.__n++;
        if (globalThis.__n === 3) return json({ success: false, message: 'bad search' }, 422);
        if (globalThis.__n === 6) return json({ success: false, message: 'slow down' }, 429);
      }
      if (mode === 'B' && i === 3) return json({ nonsense: true });
      if (i < 0 || i % 2) return json({ posts: [] });
      let list = [post(1000 * i + 105, [`art${i}`, 'foo'])];
      if (i === 0) { list.push(post(106, ['art0', 'bad_tag'])); const e = post(107, ['art0', 'foo']); e.rating = 'e'; list.push(e); }
      if (i === 58) { list = []; for (let k = 1; k <= 200; k++) list.push(post(900000 + k, ['art58'])); }
      list = list.filter((p) => p.id > after).sort((a, b) => a.id - b.id).slice(0, 75);
      return json({ posts: list });
    };
  }, { mode, png: PNG.toString('hex'), md5: MD5 });
}

const log = (app) => app.evaluate(() => globalThis.__log);

(async () => {
  seed(PHASE === 'A' ? 60 : 10);
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await mock(app, PHASE);
  const t0 = Date.now();
  const win = await app.firstWindow();
  await win.waitForSelector('#followBtn');
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  if (await win.locator('#dlg h2').count()) await win.click('text=Skip for now').catch(() => {});

  if (PHASE === 'A') {
    // ---- the start round ----
    await win.waitForFunction(() => document.querySelector('#stFollow').textContent.startsWith('Checking'), null, { timeout: 45000 });
    const startedAt = (Date.now() - t0) / 1000;
    ok(startedAt > 25 && startedAt < 40, `start round begins about 30 s after launch (${startedAt.toFixed(1)} s)`);
    await win.waitForFunction(() => /new in Following|Saved/.test(document.querySelector('#stFollow').textContent), null, { timeout: 120000 });
    // The auto-save runs after the checks: wait for its file (up to 20 s).
    for (let i = 0; i < 80 && !fs.existsSync(path.join(T, 'saves', 'Artist', 'art0', '105.png')); i++) await win.waitForTimeout(250);
    await win.waitForTimeout(500);
    const L = await log(app);
    const checks = L.filter((x) => x.path === '/posts.json' && x.page.startsWith('a'));
    const per = {}; for (const c of checks) per[c.tags] = (per[c.tags] || 0) + 1;
    ok(checks.length === 62 && Object.keys(per).length === 60, `60 follows: ${checks.length} requests (one each, three for the one with 200 new)`);
    ok(per.art58 === 3 && Object.entries(per).every(([k, v]) => k === 'art58' || v === 1), `burst of 200 paged forward 75 at a time (${per.art58} requests)`);
    ok(checks.filter((c) => c.tags === 'art58').map((c) => c.page).join() === 'a100,a900075,a900150', `pages: ${checks.filter((c) => c.tags === 'art58').map((c) => c.page).join()}`);
    const gaps = checks.slice(1).map((c, i) => c.t - checks[i].t);
    ok(Math.min(...gaps) >= 990, `never faster than the queue spacing (smallest gap ${Math.min(...gaps)} ms)`);
    const span = (checks[59].t - checks[0].t) / 1000;
    ok(span < 75, `checked in about a minute (${span.toFixed(1)} s)`);
    ok(checks[0].tags === 'art0' && checks[0].page === 'a100', `search is the follow's tags, paged after lastSeenId ("${checks[0].tags}" page ${checks[0].page})`);
    const files = L.filter((x) => x.host === 'static1.e621.net');
    ok(files.length === 1 && files[0].path.endsWith('/105.png'), `only the auto-save follow downloads, minus blacklisted (${files.map((f) => f.path).join(' ')})`);
    ok(fs.existsSync(path.join(T, 'saves', 'Artist', 'art0', '105.png')), 'auto-save went into Artist/art0');
    ok(!fs.existsSync(path.join(T, 'saves', 'Artist', 'art0', '106.png')), 'blacklisted post not saved');
    ok(!fs.existsSync(path.join(T, 'saves', 'Artist', 'art0', '107.png')), 'post in an unticked default rating not saved');
    const f58 = (await win.evaluate(() => e6.follows.list())).find((f) => f.id === 'artist:art58');
    ok(f58.newCount === 200 && f58.lastSeenId === 900200, `burst: all 200 marked new, lastSeenId ${f58.lastSeenId}`);
    const st = await win.evaluate(() => e6.follows.status());
    ok(st.newTotal === 231, `new total ${st.newTotal} (expected 231)`);
    ok(await win.locator('#followBadge').textContent() === '231', 'panel badge shows 231');
    ok(JSON.parse(fs.readFileSync(path.join(T, 'profile', 'settings.json'), 'utf8')).follows.find((f) => f.query === 'art58').newIds.length === 200, 'round written to the settings file');
    console.log('status bar:', await win.locator('#stFollow').textContent());

    // ---- Check now right after: everything was checked under 10 minutes ago ----
    const before = (await log(app)).length;
    const r = await win.evaluate(() => e6.follows.checkNow());
    ok(r.checked === 0 && r.skipped === 60 && !r.stopped, `Check now skips recent ones (${JSON.stringify(r)})`);
    ok((await log(app)).length === before, 'and sends nothing');

    // ---- the panel, and opening a follow ----
    await win.click('#followingBtn');
    await win.waitForSelector('.follow-list .it');
    ok(await win.locator('.follow-list .it').count() === 60, 'panel lists 60 follows');
    const firstRow = await win.locator('.follow-list .it').first().textContent();
    ok(/new/.test(firstRow), `follows with new posts come first ("${firstRow.slice(0, 60)}")`);
    await win.screenshot({ path: path.join(OUT, 'follow-panel.png') });
    await win.locator('.follow-list .it').filter({ has: win.locator('.label', { hasText: /^art2$/ }) }).click();
    await win.waitForSelector('.cell .b.new', { timeout: 15000 });
    ok(await win.locator('.cell[data-id="2105"] .b.new').count() === 1, 'opened follow marks its new post "new"');
    ok((await win.locator('#sourceLabel').textContent()).includes('art2'), 'opened art2\'s posts');
    await win.waitForTimeout(800);
    let f2 = (await win.evaluate(() => e6.follows.list())).find((f) => f.id === 'artist:art2');
    ok(f2.newCount === 1, `still new while its view is open (newCount ${f2.newCount})`);
    await win.click('#brand'); await win.waitForTimeout(800);
    f2 = (await win.evaluate(() => e6.follows.list())).find((f) => f.id === 'artist:art2');
    ok(f2.newCount === 0 && f2.lastSeenId === 2105, `leaving the view marks them seen (newCount ${f2.newCount}, lastSeenId ${f2.lastSeenId})`);
    ok(await win.locator('#followBadge').textContent() === '230', 'badge drops to 230');
    await win.click('#followingBtn'); await win.waitForSelector('.follow-list .it');
    await win.locator('.follow-list .it').filter({ has: win.locator('.label', { hasText: /^art2$/ }) }).click(); await win.waitForTimeout(800);
    await win.waitForTimeout(1500);

    ok((await win.locator('#followBtn').textContent()).includes('Following'), `star shows it is followed ("${await win.locator('#followBtn').textContent()}")`);
    await win.screenshot({ path: path.join(OUT, 'follow-grid.png') });

    // ---- the star: unfollow and follow again ----
    await win.click('#followBtn'); await win.waitForTimeout(1200);
    const afterIds = (await win.evaluate(() => e6.follows.list())).map((f) => f.id);
    ok((await win.locator('#followBtn').textContent()).includes('☆') && !afterIds.includes('artist:art2'), `star unfollows (${await win.locator('#followBtn').textContent()}, ${afterIds.filter((x) => x.includes('art2'))}, toasts: ${await win.locator('.toast').allTextContents()})`);
    await win.click('.toast .toast-btn'); await win.waitForTimeout(600);
    const back = (await win.evaluate(() => e6.follows.list())).find((f) => f.id === 'artist:art2');
    ok(back && back.kind === 'artist' && back.lastSeenId === 2105, `Undo follows it again (${JSON.stringify(back && { kind: back.kind, lastSeenId: back.lastSeenId })})`);
    ok((await win.locator('#followBtn').textContent()).includes('Following'), 'star shows it again');
    // order: is dropped from a followed search
    const ord = await win.evaluate(() => e6.follows.add({ kind: 'tag', query: 'otter order:score', label: 'x' }));
    ok(ord.query === 'otter' && ord.id === 'tag:otter', `order: dropped (${ord.id})`);
    await win.evaluate(() => e6.follows.remove('tag:otter'));

    // ---- the window can't set follows through settings, and bad follows are refused ----
    await win.evaluate(() => e6.settings.set({ follows: { a: 1 }, blacklist: 'bad_tag' }).catch(() => null));
    ok((await win.evaluate(() => e6.follows.list())).length === 60, 'settings.set can\'t touch follows');
    const bad = await win.evaluate(() => e6.follows.add({ kind: 'evil', query: 'x', label: 'x' }).then(() => 'added', (e) => e.message));
    ok(bad !== 'added', `unknown kind refused (${bad})`);
    const bad2 = await win.evaluate(() => e6.follows.add({ kind: 'pool', query: 'abc', label: 'x' }).then(() => 'added', (e) => e.message));
    ok(bad2 !== 'added', 'pool follow with a non-number refused');
    // cap
    const capMsg = await win.evaluate(async () => {
      for (let i = 0; i < 141; i++) { try { await e6.follows.add({ kind: 'tag', query: `cap_${i} rating:s`, label: 'c' }); } catch (e) { return `${i}: ${e.message}`; } }
      return 'no cap';
    });
    ok(capMsg.startsWith('140:'), `capped at 200 (${capMsg})`);
    await win.waitForTimeout(3500); // follow changes are written a moment later
    const saved = JSON.parse(fs.readFileSync(path.join(T, 'profile', 'settings.json'), 'utf8'));
    ok(saved.follows.length === 200 && saved.follows.every((f) => !('newCount' in f) || typeof f.newCount === 'number'), `settings file holds ${saved.follows.length} follows`);
    ok(!JSON.stringify(await win.evaluate(() => e6.settings.get())).includes('"follows"'), 'follows are not in the window\'s settings copy');
  } else {
    // ---- B: a bad search is noted and skipped; a 429 stops the round ----
    await win.waitForFunction(() => document.querySelector('#stFollow').textContent !== '' && !document.querySelector('#stFollow').textContent.startsWith('Checking'), null, { timeout: 60000 }).catch(() => {});
    await win.waitForTimeout(2000);
    let L = (await log(app)).filter((x) => x.page.startsWith('a'));
    ok(L.length === 6, `round stopped at the 429 (${L.length} requests)`);
    const list = await win.evaluate(() => e6.follows.list());
    const failed = list.filter((f) => f.lastError);
    console.log('errors:', failed.map((f) => f.query + ': ' + f.lastError).join(' | '));
    ok(failed.some((f) => f.query === 'art2' && /bad search/.test(f.lastError)), 'the bad search is marked failed');
    ok(failed.some((f) => f.query === 'art3' && /post list/.test(f.lastError)), 'a nonsense answer is that follow\'s failure, not the end of the round');
    ok(failed.some((f) => f.query === 'art5' && /slow down/.test(f.lastError)), 'the 429\'d follow is marked and waits its turn');
    ok(list.filter((f) => f.lastChecked === 0).length === 4, `the 4 after it wait for the next round (${list.filter((f) => f.lastChecked === 0).map((f) => f.query)})`);
    const r = await win.evaluate(() => e6.follows.checkNow());
    ok(r.checked === 0 && /try again in 5 min/.test(r.stopped || ''), `Check now waits after a stopped round (${r.stopped})`);
    ok((await log(app)).filter((x) => x.page.startsWith('a')).length === 6, 'and sends nothing');
    // art0 auto-saves its new posts: wait for at least one download, then check none came from another follow.
    for (let i = 0; i < 100 && !(await log(app)).some((x) => x.host === 'static1.e621.net'); i++) await new Promise((r) => setTimeout(r, 100));
    L = (await log(app)).filter((x) => x.host === 'static1.e621.net');
    ok(L.length >= 1 && L.every((x) => /\/(105|106)\.png$/.test(x.path)), `art0 (auto-save) downloads, and only it (${L.length})`);
    console.log('downloads:', L.map((x) => x.path).join(' ') || 'none');
  }
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails && PHASE === 'B') fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
