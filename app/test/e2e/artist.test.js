// Artist info: the panel above an artist search, the viewer's ⓘ, no page, DNP, offline
// in Library. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'ar1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const raw = (id, tags) => ({ id, rating: 's', tags: { artist: tags.artist || [], general: tags.general || ['solo'] }, score: { total: 1 }, fav_count: 0, description: '',
  file: { md5: 'a'.repeat(32), ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
const A = path.join(roots.Artist, 'artx');
fs.mkdirSync(A, { recursive: true });
fs.writeFileSync(path.join(A, '9001.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
fs.writeFileSync(path.join(A, '_posts.json'), JSON.stringify([raw(9001, { artist: ['artx'] })]));
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ firstRun: false, saveRoots: roots, requestIntervalMs: 50 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ shell }) => {
    globalThis.__opened = []; globalThis.__art = []; globalThis.__down = false;
    shell.openExternal = async (u) => { globalThis.__opened.push(u); };
    const J = (v) => new Response(JSON.stringify(v), { status: 200 });
    const post = (id, artist, extra = []) => ({ id, rating: 's', tags: { artist: [artist, ...extra], general: ['solo'] }, score: { total: 1 }, fav_count: 0, description: '',
      file: { md5: 'b'.repeat(32), ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (globalThis.__down) throw new TypeError('fetch failed');
      if (u.pathname === '/artists.json') {
        const n = u.searchParams.get('search[name]');
        globalThis.__art.push(n);
        if (n === 'artx') return J([{ id: 5, name: 'artx', other_names: ['art_x', 'arty_x'], group_name: 'the_crew', is_locked: true, linked_user_id: 77,
          urls: [{ url: 'https://old.example.org/artx', is_active: false }, { url: 'https://www.example.com/artx', is_active: true }, { url: 'javascript:alert(1)', is_active: true }] }]);
        if (n === 'dnpguy') return J([{ id: 6, name: 'dnpguy', other_names: [], urls: [] }]);
        return J([{ id: 9, name: n + '_else', other_names: [], urls: [] }]); // not exact: no page
      }
      if (u.pathname === '/tags.json') return J((u.searchParams.get('search[name]') || '').split(',').map((n) => ({ name: n, category: ['artx', 'nopage', 'dnpguy', 'avoid_posting'].includes(n) ? 1 : 0, post_count: 321, related_tags: '' })));
      if (u.pathname === '/posts.json') {
        const t = u.searchParams.get('tags') || '';
        if ((u.searchParams.get('page') || '1') !== '1') return J({ posts: [] });
        if (/dnpguy/.test(t)) return J({ posts: [post(8002, 'dnpguy', ['avoid_posting'])] });
        return J({ posts: [post(8001, /nopage/.test(t) ? 'nopage' : 'artx')] });
      }
      return J([]);
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });

  const search = (t) => win.evaluate((tag) => { S.tagStates = new Map([[tag, 'on']]); setSource({ type: 'latest' }, { keepTags: true }); }, t);
  // 1. An artist search shows the panel.
  await search('artx');
  await win.waitForSelector('#artistPanel .artist-card :text("Also known as")', { timeout: 15000 });
  const txt = await win.textContent('#artistPanel');
  ok(/art x, arty x/.test(txt) && /Group: the_crew/.test(txt) && /321 posts on e621/.test(txt) && /locked/.test(txt), `names, group, count, locked (${txt})`);
  const links = await win.$$eval('#artistPanel .ac-link', (b) => b.map((x) => [x.textContent, x.classList.contains('gone')]));
  ok(JSON.stringify(links) === JSON.stringify([['example.com', false], ['old.example.org', true]]), `active links first, named by host, inactive greyed, javascript: dropped (${JSON.stringify(links)})`);
  await win.click('#artistPanel .ac-link:text("example.com")');
  await win.click('#artistPanel button:text("Open on e621")');
  await win.click('#artistPanel button:text("Their e621 account")');
  const opened = await app.evaluate(() => globalThis.__opened);
  ok(opened[0] === 'https://www.example.com/artx' && opened[1] === 'https://e621.net/artists/show_or_new?name=artx' && opened[2] === 'https://e621.net/users/77', `links open in the browser (${opened})`);
  ok(!/DNP|Do Not Post/.test(txt), 'no DNP notice without the tag');
  await win.screenshot({ path: path.join(OUT, 'artist-panel.png') });

  // Follow from the panel.
  await win.click('#artistPanel button:text("Follow")');
  await win.waitForSelector('#artistPanel button:text("Following")');
  ok((await win.evaluate(() => e6.follows.list())).some((f) => f.kind === 'artist' && f.query === 'artx'), 'Follow adds the artist');

  // 2. Kept a day: no second request.
  const asked = (await app.evaluate(() => globalThis.__art)).length;
  await search('solo'); await search('artx');
  await win.waitForSelector('#artistPanel .artist-card');
  ok((await app.evaluate(() => globalThis.__art)).length === asked, 'asked once, then kept');

  // 3. No artist page; a not-exact match isn't taken.
  await search('nopage');
  await win.waitForSelector('#artistPanel :text("No artist page on e621")', { timeout: 15000 });
  ok(true, 'no page: says so');

  // 4. DNP.
  await search('dnpguy');
  await win.waitForSelector('#artistPanel .ac-dnp', { timeout: 15000 });
  ok(/Do Not Post/.test(await win.textContent('#artistPanel .ac-dnp')), 'DNP notice from the avoid_posting tag');
  await win.click('#artistPanel .ac-dnp button');
  ok((await app.evaluate(() => globalThis.__opened)).includes('https://e621.net/wiki_pages/avoid_posting'), 'links the Avoid Posting page');

  // 5. Not for other searches; ✕ hides it.
  await search('solo');
  await win.waitForTimeout(500);
  ok(await win.isHidden('#artistPanel'), 'hidden for a non-artist search');
  await search('artx');
  await win.waitForSelector('#artistPanel .artist-card');
  await win.click('#artistPanel .ac-close');
  ok(await win.isVisible('#artistPanel .ac-hidden') && !(await win.$('#artistPanel .artist-card')), '✕ hides it, leaving Show it');

  // 6. Viewer ⓘ.
  await win.evaluate(() => openViewer(S.posts[0].id));
  await win.waitForSelector('#vTags .tag.cat-artist .ai');
  await win.click('#vTags .tag.cat-artist .ai');
  await win.waitForSelector('.artist-pop :text("Also known as")');
  ok(true, 'the viewer ⓘ shows the popover');
  await win.keyboard.press('Escape');
  ok(!(await win.$('.artist-pop')) && await win.isVisible('#viewer'), 'Esc closes the popover only');
  await win.keyboard.press('Escape');

  // 7. Library artist folder, offline: what's kept.
  await app.evaluate(() => { globalThis.__down = true; });
  await win.evaluate(() => e6.library.scan());
  await win.evaluate(() => setSource({ type: 'library', target: { category: 'Artist', name: 'artx' } }));
  // (✕ was pressed for artx this session: a new window session would show it; check the data instead.)
  const off = await win.evaluate(() => e6.artist.info('artx', { offline: true }));
  ok(off.page && off.page.otherNames.length === 2 && off.offline, 'kept for offline use');
  const none = await win.evaluate(() => e6.artist.info('neverseen', { offline: true }));
  ok(!none.page && !none.known, 'nothing kept: says so');

  await app.close();
  ok(JSON.parse(fs.readFileSync(path.join(T, 'profile', 'artists.json'), 'utf8')).artx, 'written to artists.json on quit');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
