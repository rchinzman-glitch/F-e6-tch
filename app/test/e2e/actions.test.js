// Hover zoom, favorite and vote. Mocked e621.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'ac1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 20, firstRun: false, blacklist: 'gore' }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => {
    globalThis.__w = [];
    globalThis.__fail = {};
    globalThis.__hold = null;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const post = (id) => ({ id, rating: 's', tags: { general: id === 3003 ? ['gore'] : ['wolf'] }, score: { total: 5, up: 6, down: -1 }, fav_count: 10, is_favorited: id === 3002,
      file: { md5: 'a'.repeat(31) + (id % 10), ext: id === 3004 ? 'webm' : 'png', size: 10, width: 800, height: 600, url: `https://static1.e621.net/data/aa/bb/${id}.png` },
      preview: { url: `https://static1.e621.net/data/preview/aa/bb/${id}.png` }, sample: { url: `https://static1.e621.net/data/sample/aa/bb/${id}.png`, has: true, width: 800, height: 600 }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(String(url));
      const method = (init.method || 'GET').toUpperCase();
      if (u.hostname.startsWith('static')) return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
      if (method !== 'GET') {
        const body = init.body ? String(init.body) : '';
        globalThis.__w.push(`${method} ${u.pathname} ${body} ${init.headers?.Authorization ? 'auth' : 'noauth'}`);
        if (globalThis.__hold) await globalThis.__hold;
        const f = globalThis.__fail[u.pathname];
        if (f) return new Response(JSON.stringify({ success: false, message: typeof f === 'object' ? f.msg : 'nope' }), { status: typeof f === 'object' ? f.status : f });
        if (u.pathname === '/favorites.json') return new Response(JSON.stringify({ ...post(Number(new URLSearchParams(body).get('post_id'))), fav_count: 11 }), { status: 201 });
        if (/^\/favorites\/\d+\.json$/.test(u.pathname)) return new Response(null, { status: 204 });
        if (/votes\.json$/.test(u.pathname)) { const sc = Number(new URLSearchParams(body).get('score')); return new Response(JSON.stringify({ score: 5 + sc, up: 6 + (sc > 0 ? 1 : 0), down: -1 - (sc < 0 ? 1 : 0), ...(globalThis.__noOur ? {} : { our_score: sc }) }), { status: 200 }); }
      }
      if (u.pathname === '/posts.json') {
        const page = u.searchParams.get('page');
        if (page && page !== '1') return new Response(JSON.stringify({ posts: [] }), { status: 200 });
        return new Response(JSON.stringify({ posts: [3001, 3002, 3003, 3004].map(post) }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid');
  const until = async (f, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  const reload = async () => { await win.evaluate(() => { e6.cache.clear(); reload(); }); await win.waitForSelector('#grid .cell[data-id="3001"]'); };
  await reload();

  // ---- not signed in: no buttons
  ok(await win.locator('.acts-cell').count() === 0, 'not signed in: no ♥ ▲ ▼ on thumbnails');
  await win.evaluate(() => openViewer(3001));
  ok(await win.locator('#vActs').isHidden(), 'not signed in: none in the viewer');
  await win.keyboard.press('f');
  ok(/Sign in first/.test(await win.textContent('#toasts')), 'F says to sign in');
  ok((await app.evaluate(() => globalThis.__w.length)) === 0, 'nothing sent');
  await win.keyboard.press('Escape');

  // ---- hover zoom
  await win.hover('.cell[data-id="3001"] img');
  ok(await win.locator('.zoom-pop').count() === 0, 'no zoom straight away');
  ok(await until(async () => (await win.locator('.zoom-pop img').count()) === 1, 5000), 'zoom after the delay');
  const zsrc = await win.locator('.zoom-pop img').getAttribute('src');
  ok(/sample/.test(zsrc), `zoom shows the sample (${zsrc})`);
  const box = await win.locator('.zoom-pop').boundingBox();
  const vp = await win.evaluate(() => [innerWidth, innerHeight]);
  ok(box.width <= vp[0] * 0.6 + 1 && box.height <= vp[1] * 0.6 + 1 && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp[0] && box.y + box.height <= vp[1], `about 60% of the window, inside it (${Math.round(box.width)}x${Math.round(box.height)})`);
  await win.mouse.move(5, 5);
  ok(await until(async () => (await win.locator('.zoom-pop').count()) === 0, 5000), 'goes on mouse-out');
  await win.hover('.cell[data-id="3004"] img');
  ok(await until(async () => (await win.locator('.zoom-pop .zoom-play').count()) === 1, 5000), 'video: still with ▶');
  await win.keyboard.press('Escape');
  ok(await win.locator('.zoom-pop').count() === 0, 'Esc closes it');
  await win.click('label:has-text("Show blacklisted") input');
  await win.hover('.cell[data-id="3003"]');
  await win.waitForTimeout(550);
  ok(await win.locator('.zoom-pop').count() === 0, 'none for a blacklisted post (shown blurred)');
  await win.mouse.move(5, 5);
  await win.click('label:has-text("Show blacklisted") input');
  // Z on the focused post
  await win.evaluate(() => { S.focusId = 3001; });
  await win.keyboard.press('z');
  ok(await until(async () => (await win.locator('.zoom-pop').count()) === 1, 5000), 'Z zooms the post in focus');
  await win.keyboard.press('z');
  ok(await until(async () => (await win.locator('.zoom-pop').count()) === 0, 5000), 'Z again closes it');
  // off
  await win.evaluate(async () => applySettings(await e6.settings.set({ zoomDelay: 0 })));
  await win.hover('.cell[data-id="3002"] img');
  await win.waitForTimeout(900);
  ok(await win.locator('.zoom-pop').count() === 0, 'zoom off in Settings: none on hover');
  await win.mouse.move(5, 5);
  ok(await win.evaluate(async () => (await e6.settings.set({ zoomDelay: 555 })).zoomDelay) === 400, 'an odd delay falls back to 0.4 s');

  // ---- sign in
  await win.evaluate(async () => applySettings(await e6.settings.set({ username: 'tester', apiKey: 'k'.repeat(24) })));
  await reload();
  ok(await win.locator('.cell[data-id="3001"] .acts-cell').count() === 1, 'signed in: buttons on thumbnails');
  ok(await win.locator('.cell[data-id="3002"] .acts-cell [data-act=fav].on').count() === 1, 'already favorited (from e621) shows filled');

  // favorite from the grid
  await win.hover('.cell[data-id="3001"]');
  await win.click('.cell[data-id="3001"] [data-act=fav]');
  ok(await win.locator('.cell[data-id="3001"] [data-act=fav].on').count() === 1, 'favorite shows at once');
  ok(await until(() => app.evaluate(() => globalThis.__w.length === 1)), 'the favorite request was sent');
  const w1 = await app.evaluate(() => globalThis.__w[0]);
  ok(w1 === 'POST /favorites.json post_id=3001 auth', `POST /favorites.json with post_id, signed (${w1})`);
  ok(await win.evaluate(() => S.view.idx) < 0 && await win.evaluate(() => S.selected.size) === 0, 'the click neither opened nor selected the post');
  await win.waitForTimeout(200);
  ok(await win.evaluate(() => S.posts.find((p) => p.id === 3001).favs) === 11, 'fav count from e621');

  // unfavorite in the viewer with F; failure puts it back
  await win.evaluate(() => openViewer(3002));
  ok(await win.locator('#vActs').isVisible() && /Favorited/.test(await win.textContent('#vFav')), 'viewer: ♥ Favorited');
  await app.evaluate(() => { globalThis.__fail['/favorites/3002.json'] = 403; });
  await win.keyboard.press('f');
  ok(/Favorite$/.test((await win.textContent('#vFav')).trim()), 'F: unfavorited at once');
  ok(await until(async () => /Check your API key/.test(await win.textContent('#toasts'))), 'the API-key toast shows');
  ok(/Check your API key in Settings/.test(await win.textContent('#toasts')), `403: says to check the API key (${await win.textContent('#toasts')})`);
  ok(/Favorited/.test(await win.textContent('#vFav')), 'and puts it back');
  const w2 = await app.evaluate(() => globalThis.__w.filter((x) => x.startsWith('DELETE')));
  ok(w2.length === 1 && w2[0].startsWith('DELETE /favorites/3002.json'), `one DELETE, no retry (${w2.join(' | ')})`);
  await app.evaluate(() => { delete globalThis.__fail['/favorites/3002.json']; });
  await win.keyboard.press('f');
  ok(await until(() => app.evaluate(() => globalThis.__w.filter((x) => x.startsWith('DELETE')).length === 2)), 'both unfavorite requests were sent');
  await win.waitForTimeout(200);
  ok(/Favorite$/.test((await win.textContent('#vFav')).trim()), 'unfavorite works when e621 agrees');

  // votes: + then + again takes it back; - ; one at a time
  await app.evaluate(() => { globalThis.__w = []; });
  await win.keyboard.press('+');
  ok(await win.textContent('#vScore') === '6' && await win.locator('#vUp.on').count() === 1, 'vote up shows at once');
  ok(await until(() => app.evaluate(() => globalThis.__w.length === 1)), 'the vote was sent');
  ok((await app.evaluate(() => globalThis.__w[0])) === 'POST /posts/3002/votes.json score=1&no_unvote=false auth', 'POST votes.json score=1, no_unvote=false');
  await win.waitForTimeout(200);
  ok(await win.textContent('#vScore') === '6', 'score from e621');
  await app.evaluate(() => { let r; globalThis.__hold = new Promise((x) => { r = x; }); globalThis.__release = r; });
  await win.keyboard.press('-');
  ok(await until(() => app.evaluate(() => globalThis.__w.length === 2)), 'the second vote was sent');
  await win.keyboard.press('-');
  await win.waitForTimeout(1500);
  ok((await app.evaluate(() => globalThis.__w.length)) === 2, `a second press while one is on its way sends nothing (${await app.evaluate(() => globalThis.__w.join(' | '))})`);
  await app.evaluate(() => { globalThis.__release(); globalThis.__hold = null; });
  await win.waitForTimeout(300);
  ok(await win.textContent('#vScore') === '4' && await win.locator('#vDown.on').count() === 1, 'vote down: e621 score shown');
  await app.evaluate(() => { globalThis.__fail['/posts/3002/votes.json'] = 422; });
  await win.click('#vUp');
  ok(await until(async () => /Couldn't vote/.test(await win.textContent('#toasts'))), 'the failed-vote toast shows');
  await win.waitForTimeout(200);
  ok(await win.textContent('#vScore') === '4' && await win.locator('#vDown.on').count() === 1, 'a failed vote is put back');
  await win.keyboard.press('Escape');

  // Favorites list cached before a change is fetched again
  await app.evaluate(() => { delete globalThis.__fail['/posts/3002/votes.json']; globalThis.__q = []; const f = globalThis.fetch; globalThis.fetch = async (url, init) => { if (String(url).includes('posts.json')) globalThis.__q.push(new URL(String(url)).searchParams.get('tags')); return f(url, init); }; });
  await win.evaluate(() => e6.posts.search({ tags: 'fav:tester', limit: 5 }));
  await win.hover('.cell[data-id="3001"]');
  await win.click('.cell[data-id="3001"] [data-act=fav]');
  await win.waitForTimeout(1500);
  await win.evaluate(() => e6.posts.search({ tags: 'fav:tester', limit: 5 }));
  ok((await app.evaluate(() => globalThis.__q.filter((t) => t === 'fav:tester').length)) === 2, 'a favorites list cached before the change is fetched again');

  // W1: a 422 that isn't "already favorited" (the favorites limit) is a failure
  await app.evaluate(() => { globalThis.__fail['/favorites.json'] = { status: 422, msg: 'You can only keep up to 80000 favorites.' }; });
  await win.evaluate(() => openViewer(3004));
  await win.keyboard.press('f');
  ok(await until(async () => /80000 favorites/.test(await win.textContent('#toasts'))), 'the favorites-limit toast shows');
  await win.waitForTimeout(200);
  ok(/80000 favorites/.test(await win.textContent('#toasts')) && /Favorite$/.test((await win.textContent('#vFav')).trim()), 'favorites limit (422): put back, e621\'s message shown');
  await app.evaluate(() => { globalThis.__fail['/favorites.json'] = { status: 422, msg: 'You have already favorited this post' }; });
  await win.keyboard.press('f');
  await win.waitForTimeout(1500);
  ok(/Favorited/.test(await win.textContent('#vFav')), '"already favorited" (422) counts as done');
  await app.evaluate(() => { delete globalThis.__fail['/favorites.json']; globalThis.__noOur = true; });
  // W4: no our_score in the answer: no vote shown as ours
  await win.keyboard.press('+');
  await win.waitForTimeout(1500);
  ok(await win.locator('#vUp.on').count() === 0 && await win.textContent('#vScore') === '6', 'no our_score: score shown, no vote marked');
  await win.keyboard.press('Escape');
  // W4: a list fetched before the change shows the new state
  const cached = await win.evaluate(async () => { const r = await e6.posts.search({ tags: '', limit: 4 }); return r.find((p) => p.id === 3004); });
  ok(cached.isFavorited === true && cached.score === 6, `cached list shows your favorite and the new score (${cached.isFavorited}, ${cached.score})`);
  // small thumbnails: only the heart
  await win.evaluate(() => { const t = document.querySelector('#thumbSize'); t.value = '120'; t.dispatchEvent(new Event('input')); });
  await win.hover('.cell[data-id="3001"]');
  ok(await win.locator('.cell[data-id="3001"] [data-act=up]').isHidden() && await win.locator('.cell[data-id="3001"] [data-act=fav]').isVisible(), 'small thumbnails: only ♥');
  await win.evaluate(() => { const t = document.querySelector('#thumbSize'); t.value = '180'; t.dispatchEvent(new Event('input')); });
  // compacted Library posts aren't zoomed
  await win.evaluate(async () => applySettings(await e6.settings.set({ zoomDelay: 400 })));
  // The same post zooms with these settings while it isn't compacted, so the check below means something.
  await win.mouse.move(5, 5);
  await win.hover('.cell[data-id="3002"] img');
  await win.waitForTimeout(600);
  ok(await win.locator('.zoom-pop').count() === 1, 'the post zooms while it is not compacted');
  await win.evaluate(() => { S.posts.find((p) => p.id === 3002).compacted = true; });
  await win.mouse.move(5, 5);
  await win.waitForTimeout(100);
  await win.hover('.cell[data-id="3002"] img');
  await win.waitForTimeout(600);
  ok(await win.locator('.zoom-pop').count() === 0, 'a compacted post is not zoomed');
  await win.mouse.move(5, 5);

  // IPC guards
  ok(await win.evaluate(async () => { try { await e6.posts.vote(3001, 5); return false; } catch { return true; } }), 'a vote other than ±1 is refused');
  ok(await win.evaluate(async () => { try { await e6.posts.favorite(-1, true); return false; } catch { return true; } }), 'a bad post id is refused');

  await win.hover('.cell[data-id="3001"]');
  await win.screenshot({ path: path.join(OUT, 'actions.png') });
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
