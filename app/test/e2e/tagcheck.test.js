// Smarter tag entry: aliases, unknown/invalid tags, suggestions, hover, metatags, save/follow warnings. Mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'tc1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => {
    globalThis.__req = [];
    const TAGS = { wolf: [5, 1000], fox: [5, 800], canine: [5, 5000], badtag: [6, 3], wolfs: [0, 2], wolfram: [0, 20], wolf_pack: [0, 50], zero_tag: [0, 0] };
    const ALIASES = { wolfy: 'wolf', vulpine: 'fox' };
    const post = (id) => ({ id, rating: 's', tags: { general: ['wolf', 'canine'] }, score: { total: 1 }, fav_count: 0, file: { md5: 'x', ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    const json = (v) => new Response(JSON.stringify(v), { status: 200 });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      globalThis.__req.push(u.pathname + '?' + u.searchParams.toString());
      if (u.pathname === '/posts.json') return json({ posts: u.searchParams.get('page') && u.searchParams.get('page') !== '1' ? [] : [post(10), post(11)] });
      if (u.pathname === '/tag_aliases.json') {
        const names = (u.searchParams.get('search[antecedent_name]') || '').split(',');
        return json(names.filter((n) => ALIASES[n]).map((n) => ({ antecedent_name: n, consequent_name: ALIASES[n], status: 'active' })));
      }
      if (u.pathname === '/tags.json') {
        const nm = u.searchParams.get('search[name]');
        if (nm) return json(nm.split(',').filter((n) => TAGS[n] && TAGS[n][1] > 0).map((n) => ({ name: n, category: TAGS[n][0], post_count: TAGS[n][1], related_tags: '' })));
        const m = u.searchParams.get('search[name_matches]') || '';
        const pre = m.replace('*', '');
        return json(Object.entries(TAGS).filter(([n, v]) => n.startsWith(pre) && v[1] > 0).map(([n, v]) => ({ name: n, category: v[0], post_count: v[1] })));
      }
      if (u.pathname === '/tags/autocomplete.json') return json([]);
      return json([]);
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid .cell');
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  await win.evaluate(() => e6.cache.clear());
  const req = () => app.evaluate(() => globalThis.__req);
  const states = () => win.evaluate(() => [...S.tagStates]);
  const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
  const type = async (t) => { const b = JSON.stringify(await states()); await win.fill('#tagInput', t); await win.press('#tagInput', 'Enter'); await until(async () => JSON.stringify(await states()) !== b); await win.waitForTimeout(300); };

  // 1. alias switches to its tag, with a 5 s note
  await type('wolfy');
  ok(JSON.stringify(await states()) === '[["wolf","on"]]', `alias wolfy became wolf (${JSON.stringify(await states())})`);
  ok(await win.isVisible('.toast >> text=Alias: Wolfy → Wolf'), 'toast says wolfy → wolf');
  const ar = (await req()).filter((r) => r.startsWith('/tag_aliases.json'));
  ok(ar.length === 1 && /search%5Bstatus%5D=active/.test(ar[0]) && /antecedent_name%5D=wolfy/.test(ar[0]), 'alias lookup asks for active aliases of wolfy');
  // hover
  ok(await until(async () => /posts on e621/.test(await win.getAttribute('#activeSection .tag:has-text("wolf")', 'title') || '')), 'waited for the page (tagcheck:57)');
  const tip = await win.getAttribute('#activeSection .tag:has-text("wolf")', 'title');
  ok(/(1,000|1.0k) posts on e621 · species/.test(tip || ''), `hover shows count and type (${(tip || '').split('\n')[1]})`);

  // 2. several at once: one alias lookup, one info lookup (batched)
  const n0 = (await req()).length;
  await type('-vulpine ~wolff ~badtag order:score wol*');
  ok(await until(async () => (await win.locator('.tag-hint button').count()) > 0), 'waited for the page (tagcheck:64)');
  const st2 = await states();
  ok(JSON.stringify(st2) === '[["wolf","on"],["fox","ex"],["wolff","any"],["badtag","any"],["order:score","on"],["wol*","on"]]', `typed batch keeps states, -vulpine → -fox (${JSON.stringify(st2)})`);
  const new2 = (await req()).slice(n0);
  ok(new2.filter((r) => r.startsWith('/tag_aliases.json')).length === 1, 'one alias request for all typed tags');
  const info2 = new2.filter((r) => r.startsWith('/tags.json?') && r.includes('search%5Bname%5D='));
  ok(info2.length === 1, `one batched tag info request (${info2.length})`);
  ok(!new2.some((r) => /order%3Ascore|wol%2A/.test(r) && (r.startsWith('/tags.json') || r.startsWith('/tag_aliases'))), 'metatag and wildcard not looked up');

  // 3. unknown: red, hint, suggestions ranked
  ok(await win.locator('#activeSection .tag.unknown').count() === 1, 'wolff is marked as having no posts');
  const hint = await win.textContent('.tag-hint');
  ok(/No posts with this tag\. Did you mean: Wolf, Wolfs/i.test(hint || ''), `suggestions ranked by distance then count (${hint})`);
  ok((await win.locator('.tag-hint button').count()) <= 5, 'at most 5 suggestions');
  ok(await win.locator('#activeSection .tag.invalid').count() === 1, 'badtag (category invalid) gets the orange mark');
  ok(await win.locator('#activeSection .tag.unknown, #activeSection .tag.invalid').filter({ hasText: /order|wol\*/i }).count() === 0, 'metatag and wildcard unmarked');
  const mt = await win.getAttribute('#activeSection .tag:has-text("order:score")', 'title');
  ok(/metatag/.test(mt || ''), 'metatag hover says so');

  // 4. save with a red tag asks; Cancel keeps nothing, OK saves
  await win.click('#activeSection button:has-text("Save search")');
  await win.waitForSelector('#dlg h2:has-text("no posts")');
  ok(/Wolff has no posts on e621.*Save anyway\?/i.test(await win.textContent('#dlg')), 'save asks "Save anyway?"');
  await win.click('#dlg button:has-text("Cancel")');
  await win.waitForTimeout(300);
  ok(!(await win.isVisible('#dlg h2')) || !(await win.textContent('#dlg h2')).includes('Save search'), 'Cancel stops the save');
  await win.click('#activeSection button:has-text("Save search")');
  await win.click('#dlg button:has-text("Save anyway")');
  await win.waitForSelector('#dlg h2:has-text("Save search")');
  await win.fill('#dlg input', 'Typo search');
  await win.click('#dlg button.accent');
  await win.waitForTimeout(400);
  ok(await win.locator('.preset .nm', { hasText: 'Typo search' }).count() === 1, 'Save anyway saves it');

  // 5. a suggestion swaps the tag in place
  await win.locator('.tag-hint button', { hasText: /^wolf$/i }).click();
  await win.waitForTimeout(500);
  ok(JSON.stringify(await states()) === '[["wolf","on"],["fox","ex"],["badtag","any"],["order:score","on"],["wol*","on"]]', `suggestion for a tag already there drops the misspelt one (${JSON.stringify(await states())})`);

  // 6. follow with a red tag asks
  await win.evaluate(() => { S.tagStates = new Map([['canine', 'on'], ['zero_tag', 'on']]); setSource({ type: 'latest' }, { keepTags: true }); });
  await win.waitForTimeout(900);
  await win.click('#followBtn');
  await win.waitForSelector('#dlg h2:has-text("no posts")');
  ok(/Follow anyway/.test(await win.textContent('#dlg')), 'follow asks "Follow anyway?"');
  await win.click('#dlg button:has-text("Cancel")');
  await win.waitForTimeout(300);
  ok((await win.evaluate(() => e6.follows.list())).length === 0, 'Cancel adds no follow');

  // 7. setting keeps the typed alias; Tags dialog also resolves
  await win.evaluate(async () => applySettings(await e6.settings.set({ keepTypedTags: true })));
  await win.evaluate(() => { S.tagStates = new Map(); });
  await type('wolfy');
  ok(JSON.stringify(await states()) === '[["wolfy","on"]]', 'with the setting, wolfy stays');
  await win.evaluate(async () => applySettings(await e6.settings.set({ keepTypedTags: false })));
  await win.click('[data-open="tag"]');
  await win.fill('#dlg textarea', 'vulpine -wolfy');
  await win.click('#dlg .btns button.accent');
  await win.waitForTimeout(700);
  ok(JSON.stringify(await states()) === '[["fox","on"],["wolf","ex"]]', `Tags lookup resolves aliases (${JSON.stringify(await states())})`);
  // cached: no second alias request for wolfy/vulpine
  const before = (await req()).filter((r) => r.startsWith('/tag_aliases')).length;
  await win.evaluate(() => { S.tagStates = new Map(); });
  await type('wolfy');
  ok((await req()).filter((r) => r.startsWith('/tag_aliases')).length === before, 'alias answers are cached');

  // 8. offline: typing still works
  await app.evaluate(() => { const f = globalThis.fetch; globalThis.fetch = async (u) => { if (String(u).includes('tag_aliases')) throw new Error('offline'); return f(u); }; });
  await win.evaluate(() => { S.tagStates = new Map(); });
  await type('brand_new_tag');
  ok(JSON.stringify(await states()) === '[["brand_new_tag","on"]]', 'alias lookup failing still adds the typed tag');

  await type('-zero_tag');
  await win.waitForTimeout(600);
  await win.screenshot({ path: path.join(OUT, 'tagcheck.png') });
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
