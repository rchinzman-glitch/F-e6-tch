// "Any of" tags: states, query, tag limit, Tags dialog round trip, Library filter, Browse. Mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'at1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
// A library folder: posts with wolf, fox, or neither.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const dir = path.join(roots.Tag, 'mix');
fs.mkdirSync(dir, { recursive: true });
const raw = (id, gen) => ({ id, rating: 's', tags: { general: gen }, score: { total: 1 }, fav_count: 0, file: { md5: String(id).padStart(32, '0'), ext: 'png', size: PNG.length, width: 1, height: 1 }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
const lib = [raw(1, ['wolf']), raw(2, ['fox']), raw(3, ['cat']), raw(4, ['wolf', 'fox'])];
for (const p of lib) fs.writeFileSync(path.join(dir, `${p.id}.png`), PNG);
fs.writeFileSync(path.join(dir, '_posts.json'), JSON.stringify(lib));
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40, saveRoots: roots }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => {
    globalThis.__q = [];
    const post = (id) => ({ id, rating: 's', tags: { general: ['wolf', 'fox', 'cat', 'g'] }, score: { total: 1 }, fav_count: 0, file: { md5: 'x', ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      // Every tag exists (tag-entry checks have their own test).
      if (u.pathname === '/tags.json' && u.searchParams.get('search[name]')) return new Response(JSON.stringify(u.searchParams.get('search[name]').split(',').map((n) => ({ name: n, category: 0, post_count: 100, related_tags: '' }))), { status: 200 });
      if (u.pathname === '/posts.json') { globalThis.__q.push(u.searchParams.get('tags') || ''); const page = u.searchParams.get('page'); return new Response(JSON.stringify({ posts: page && page !== '1' ? [] : Array.from({ length: 5 }, (_, i) => post(5000 - i)) }), { status: 200 }); }
      return new Response('[]', { status: 200 });
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid .cell');
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  await win.evaluate(() => e6.cache.clear());
  const q = () => win.evaluate(() => queryString());
  const lastSent = async () => { await win.waitForTimeout(900); const l = await app.evaluate(() => globalThis.__q); return l[l.length - 1]; };

  // Shift+click two sidebar tags
  await win.locator('#tagList .tag', { hasText: 'wolf' }).click({ modifiers: ['Shift'] });
  ok(await q() === 'wolf', `one "any of" tag goes as a plain tag (${await q()})`);
  await win.locator('#tagList .tag', { hasText: 'fox' }).click({ modifiers: ['Shift'] });
  ok(await q() === '~wolf ~fox', `two go as ~ (${await q()})`);
  ok(await lastSent() === '~wolf ~fox', 'and that is what e621 gets');
  ok(await win.isVisible('.any-h') && (await win.locator('#activeSection .tag.any').count()) === 2, 'Active tags groups them under "Any of"');
  // Typing ~ and -
  await win.fill('#tagInput', '~cat -g');
  await win.press('#tagInput', 'Enter');
  await win.waitForFunction(() => S.tagStates.has('cat'));
  await win.waitForTimeout(400);
  ok(await q() === '~wolf ~fox ~cat -g', `typed ~cat and -g (${await q()})`);
  // A plain click on an any tag turns it off
  await win.locator('#activeSection .tag', { hasText: 'cat' }).click();
  ok(!(await q()).includes('cat'), 'click turns an any-of tag off');
  // Viewer ~ button
  await win.waitForSelector('#grid .cell');
  await win.evaluate(() => openViewer(visiblePosts()[0].id));
  await win.locator('#vTags .tag', { hasText: 'cat' }).hover();
  await win.locator('#vTags .tag', { hasText: 'cat' }).locator('button', { hasText: '~' }).click();
  ok(await q() === '~wolf ~fox -g ~cat', `viewer ~ button (${await q()})`);
  await win.keyboard.press('Escape');

  // Tags dialog round trip
  await win.click('[data-open="tag"]');
  const shown = await win.inputValue('#dlg textarea');
  ok(shown === '~wolf ~fox -g ~cat', `Tags dialog shows ~ and - (${shown})`);
  await win.fill('#dlg textarea', '~a ~b -c d');
  await win.click('#dlg .btns button.accent');
  await win.waitForFunction(() => S.tagStates.has('a'));
  ok(JSON.stringify(await win.evaluate(() => [...S.tagStates])) === JSON.stringify([['a', 'any'], ['b', 'any'], ['c', 'ex'], ['d', 'on']]), 'Tags dialog parses ~ back into "any of"');
  ok(await q() === '~a ~b -c d', 'and sends it the same');

  // Saved search keeps any[]
  const st = await win.evaluate(() => Searches.current());
  ok(JSON.stringify(st.any) === '["a","b"]', 'saved-search state has any[]');

  // Tag limit: 40 tags fine (rating:s free), 41 blocked
  await win.evaluate(() => { S.tagStates = new Map(Array.from({ length: 40 }, (_, i) => [`t${i}`, 'on'])); S.ratings = { s: true, q: false, e: false }; reload(); });
  await win.waitForTimeout(900);
  for (let i = 0; i < 40 && !(await app.evaluate(() => globalThis.__q.some((q) => q.split(' ').length === 41))); i++) await win.waitForTimeout(250);
  await win.waitForTimeout(500);
  ok((await lastSent()).split(' ').length === 41, '40 tags plus rating:s are sent (rating:s is free)');
  const before = (await app.evaluate(() => globalThis.__q)).length;
  await win.evaluate(() => { S.tagStates.set('t40', 'on'); reload(); });
  await win.waitForTimeout(900);
  ok((await app.evaluate(() => globalThis.__q)).length === before, 'a 41st tag is not sent');
  ok(/41 tags; e621 takes at most 40/.test(await win.textContent('#endNote')), 'the grid says why');
  ok(/Remove 1 to search/.test(await win.textContent('#activeSection')), 'the sidebar says how many to remove');
  await win.locator('#tagList .tag', { hasText: 'wolf' }).count();
  await win.evaluate(() => { S.tagStates.delete('t40'); S.tagStates.delete('t39'); reload(); });
  await win.waitForTimeout(600);
  await win.evaluate(() => cycleTag('x1')); await win.evaluate(() => cycleTag('x2'));
  ok(await win.evaluate(() => S.tagStates.has('x1') && !S.tagStates.has('x2')), 'clicking a 41st tag is refused with a message');
  await win.evaluate(() => { S.ratings = { s: true, q: true, e: true }; });

  // Library: applied locally
  await win.evaluate(() => { S.tagStates = new Map([['wolf', 'any'], ['fox', 'any']]); setSource({ type: 'library', target: { category: 'Tag', name: 'mix' } }, { keepTags: true }); });
  await win.waitForTimeout(800);
  const ids = await win.evaluate(() => visiblePosts().map((p) => p.id).sort());
  ok(JSON.stringify(ids) === '[1,2,4]', `Library keeps posts with wolf or fox (${ids})`);

  // Follow star on saved searches: sidebar order and a single ~ tag still match
  await win.evaluate(() => { S.tagStates = new Map([['snow', 'any'], ['canine', 'on'], ['cat', 'ex']]); setSource({ type: 'latest' }, { keepTags: true }); });
  await win.waitForTimeout(700);
  ok(await win.evaluate(() => queryString()) === 'snow canine -cat', `single ~ sent plain (${await win.evaluate(() => queryString())})`);
  await win.evaluate(() => Follows.followCurrent());
  await win.waitForTimeout(500);
  const stq = await win.evaluate(() => Searches.queryOf(Searches.current()));
  ok(stq.split(' ').sort().join() === 'snow canine -cat'.split(' ').sort().join(), `queryOf matches what is sent (${stq})`);
  await win.evaluate(async () => { const st = Searches.current(); const l = S.settings.presets || []; await e6.settings.set({ presets: [...l, { name: 'Snowy', state: { ...st, on: ['canine'], any: ['snow'], exclude: ['cat'] } }] }).then(applySettings); Searches.renderPresets(); });
  await win.waitForTimeout(300);
  ok(await win.locator('.preset', { hasText: 'Snowy' }).locator('.fol').count() === 1, 'a followed saved search shows ★ though its tags are stored in another order');
  const nf = (await win.evaluate(() => e6.follows.list())).length;
  await win.evaluate(() => { S.tagStates = new Map([['canine', 'on'], ['cat', 'ex'], ['snow', 'any']]); Follows.refreshStar(); });
  ok(/Following/.test(await win.textContent('#followBtn')), 'the toolbar star agrees with tags in another order');
  // Following again, with the tags in another order, finds the follow that's there.
  await win.evaluate(() => Follows.followCurrent());
  await win.waitForTimeout(400);
  ok((await win.evaluate(() => e6.follows.list())).length === nf, `following again adds no duplicate (${nf})`);
  // Browse sets them aside
  await win.evaluate(() => { S.tagStates = new Map([['wolf', 'any'], ['fox', 'any'], ['cat', 'ex']]); setSource({ type: 'latest' }, { keepTags: true }); });
  await win.waitForTimeout(500);
  await win.evaluate(() => Browse.start(['g'], { every: 20, drift: 35, order: 'random', maxTags: 8 }));
  await win.waitForTimeout(500);
  ok(JSON.stringify(await win.evaluate(() => [...S.tagStates])) === '[["cat","ex"]]', 'Browse keeps only exclusions');
  ok(await win.isVisible('.toast >> text=set your "any of" tags aside'), 'and says so');
  await win.screenshot({ path: path.join(OUT, 'anyof.png') });
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
