// Fluffle in Reverse search: off by default, upload shape, merge with IQDB, NSFW filter,
// 5 s gap, retry on 503, no e621 auth sent, unknown platforms, actions. Mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT, ready } = require('./common');
const T = path.join(OUT, 'fl1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40, username: 'tester' }));
const until = async (f, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  // No real requests, ever: a stand-in until the full mock below.
  await app.evaluate(() => { globalThis.fetch = async () => new Response(JSON.stringify({ posts: [] }), { status: 200 }); });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await ready(win);
  await win.waitForFunction(() => typeof S !== 'undefined' && S.settings);
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  // A 600x400 picture with a transparent half
  const b64 = await win.evaluate(() => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 300, 400); return c.toDataURL('image/png').split(',')[1]; });
  const pic = path.join(T, 'lookup-me.png');
  fs.writeFileSync(pic, Buffer.from(b64, 'base64'));

  await app.evaluate(({ dialog, shell }, file) => {
    globalThis.__fl = []; globalThis.__opened = []; globalThis.__thumbs = [];
    globalThis.__flMode = 'ok';
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    shell.openExternal = async (u) => { globalThis.__opened.push(u); };
    const raw = (id) => ({ id, rating: 's', tags: { general: ['x'] }, score: { total: 1 }, fav_count: 0, file: { md5: 'm' + id, ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    const PNG1 = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
    const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(String(url));
      if (u.hostname === 'api.fluffle.xyz') {
        const fd = init.body;
        const file = fd.get('File');
        const buf = Buffer.from(await file.arrayBuffer());
        const h = init.headers || {};
        globalThis.__fl.push({ at: Date.now(), path: u.pathname, ua: h['User-Agent'], auth: h.Authorization || h.authorization || null, limit: fd.get('Limit'), w: buf.readUInt32BE(16), hh: buf.readUInt32BE(20), colorType: buf[25], sig: buf.slice(1, 4).toString(), name: file.name });
        if (globalThis.__flMode === '503always') return new Response('<html>busy</html>', { status: 503 });
        if (globalThis.__flMode === '503once') { globalThis.__flMode = 'ok'; return new Response('<html>busy</html>', { status: 503 }); }
        if (globalThis.__flMode === 'bad') return json({ errors: [{ code: 'corruptFile', message: 'The file is corrupt.' }] }, 422);
        return json({ id: 'q1', results: [
          { id: '1', distance: 0.02, match: 'exact', platform: 'e621', url: 'https://e621.net/posts/7001', isSfw: true, thumbnail: null, authors: [{ id: '1', name: 'artist_a' }] },
          { id: '2', distance: 0.2, match: 'probable', platform: 'e621', url: 'https://e621.net/posts/7002', isSfw: true, thumbnail: null, authors: [] },
          { id: '3', distance: 0.3, match: 'probable', platform: 'Fur Affinity', url: 'https://www.furaffinity.net/view/1/', isSfw: true, thumbnail: { width: 10, height: 10, centerX: 50, centerY: 50, url: 'https://thumbs.fluffle.xyz/a.png' }, authors: [{ id: '9', name: 'Some Artist' }] },
          { id: '4', distance: 0.4, match: 'unlikely', platform: 'Twitter', url: 'https://twitter.com/x/status/1', isSfw: false, thumbnail: { url: 'https://evil.example/t.png' }, authors: [{ id: '8', name: 'tw_user' }] },
          { id: '5', distance: 'x', match: 'weird', platform: 'brand new site', url: 'https://new.example/p/5', isSfw: true, thumbnail: null, authors: null },
          { id: '6', distance: 0.5, match: 'exact', platform: 'e621', url: 'javascript:alert(1)', isSfw: true, thumbnail: null, authors: [] },
          { id: '7', distance: 0.1, match: 'exact', platform: 'Weasyl', url: 'http://plain.example/p/7', isSfw: true, thumbnail: null, authors: [] },
        ] });
      }
      if (u.hostname.endsWith('fluffle.xyz') || u.hostname === 'evil.example') { globalThis.__thumbs.push(u.hostname); return new Response(PNG1, { status: 200, headers: { 'content-type': 'image/png' } }); }
      if (u.pathname === '/iqdb_queries.json') {
        if (globalThis.__iqdbFail) return json({ message: 'IQDB down' }, 500);
        return json([{ post_id: 7001, score: 91.2, post: { posts: raw(7001) } }]);
      }
      if (u.pathname === '/posts.json') {
        const t = u.searchParams.get('tags') || '';
        if (t.startsWith('id:')) return json({ posts: t.slice(3).split(' ')[0].split(',').map(Number).map(raw) });
        return json({ posts: [] });
      }
      return json([]);
    };
  }, pic);
  await win.evaluate(() => e6.cache.clear());
  const fl = () => app.evaluate(() => globalThis.__fl);
  const search = async () => {
    await win.evaluate(() => Dialogs.open('reverse'));
    await win.waitForSelector('#dlg h2:has-text("Reverse search")');
    await win.click('#dlg button:has-text("choose a file")');
  };
  const done = () => until(async () => { const t = await win.textContent('#dlg .note + .drop ~ .note').catch(() => ''); return /possible match|No matches|failed/i.test(t || ''); });

  // 1. off by default
  ok(await win.evaluate(() => S.settings.fluffleEnabled === false && S.settings.fluffleNsfw === true), 'Fluffle off by default, NSFW on');
  await search(); await done();
  ok((await fl()).length === 0, 'nothing sent to Fluffle while it is off');
  ok(/turn it on in Settings/.test(await win.textContent('#dlg')), 'the dialog mentions the setting');
  ok(await win.locator('#dlg .result').count() === 1, 'IQDB result shown');
  await win.keyboard.press('Escape');

  // Settings checkbox turns it on
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("Reverse search")');
  ok(/separate service not run by e621/.test(await win.textContent('#dlg')), 'settings carry a privacy note');
  await win.locator('#dlg label:has-text("Also search Fluffle") input').check();
  await win.click('#dlg button:has-text("Save settings")');
  await win.waitForTimeout(400);
  ok(await win.evaluate(() => S.settings.fluffleEnabled === true), 'turned on from Settings');

  // 2. on: one upload, shaped as Fluffle asks, results merged
  await search(); await done();
  const r = (await fl())[0];
  ok(!!r && r.path === '/exact-search-by-file', 'posts to /exact-search-by-file');
  ok(r && r.sig === 'PNG' && r.w === 384 && r.hh === 256 && r.colorType === 6, `PNG, shortest side 256, alpha kept (${r && `${r.w}x${r.hh} type ${r.colorType}`})`);
  ok(r && r.limit === '16', 'Limit=16');
  ok(r && /^F-e6-tch\/[\d.]+ \(desktop app; https:\/\/github\.com\/rchinzman-glitch\/F-e6-tch\)$/.test(r.ua || ''), `own User-Agent, no user name (${r && r.ua})`);
  ok(r && r.auth === null, 'no e621 Authorization header sent to Fluffle');
  const e621 = await win.locator('#dlg .results').first().locator('.result').allTextContents();
  ok(e621.length === 2 && /7001.*IQDB 91% · Fluffle exact/.test(e621[0]) && /7002.*Fluffle probable/.test(e621[1]), `e621 results merged and labelled (${e621.join(' | ')})`);
  const ext = await win.locator('#dlg .result.ext:visible').allTextContents();
  ok(ext.length === 1 && /Fur Affinity/.test(ext[0]), `other sites: only good matches shown; javascript: and http links dropped (${ext.length})`);
  ok(/Open \(furaffinity\.net\)/.test(ext[0]), 'Open names the site host');
  ok(/Show 2 unlikely matches/.test(await win.textContent('#dlg')), 'unlikely matches behind a toggle');
  await win.click('#dlg button:has-text("Show 2 unlikely")');
  const extAll = await win.locator('#dlg .result.ext:visible').allTextContents();
  ok(extAll.length === 3 && /brand new site/.test(extAll.join()) && /unlikely/.test(extAll[2] || ''), `an unknown platform and match value are shown safely, as unlikely (${extAll.length})`);
  const alt = await win.getAttribute('#dlg .result.ext >> nth=0', 'title');
  ok(/lower is closer/.test(alt || ''), 'distance explained');
  ok(await win.locator('#dlg .result.ext img[src^="data:image/png"]').count() === 1, 'Fluffle thumbnail shown (from Fluffle only)');
  ok(!(await app.evaluate(() => globalThis.__thumbs)).includes('evil.example'), 'thumbnails from other hosts are not fetched');
  ok(/by Some Artist/.test(ext[0]), 'author shown');
  await win.locator('#dlg .result.ext', { hasText: 'Fur Affinity' }).locator('button:has-text("Open")').click();
  await win.waitForTimeout(200);
  ok((await app.evaluate(() => globalThis.__opened))[0] === 'https://www.furaffinity.net/view/1/', 'Open goes to the site in the browser');

  // 3. 5 s gap, NSFW off, 503 retried after 10 s
  await win.evaluate(async () => applySettings(await e6.settings.set({ fluffleNsfw: false })));
  await app.evaluate(() => { globalThis.__flMode = '503once'; });
  await win.keyboard.press('Escape');
  await search(); ok(await until(async () => (await fl()).length >= 3, 40000), 'waited for the page (fluffle:127)'); await done();
  const calls = await fl();
  ok(calls.length === 3 && calls[1].at - calls[0].at >= 4900, `at most one search every 5 s (${calls[1] && calls[1].at - calls[0].at} ms)`);
  ok(calls[2].at - calls[1].at >= 9900, `503 retried after at least 10 s (${calls[2].at - calls[1].at} ms)`);
  const ext2 = await win.locator('#dlg .result.ext').allTextContents();
  ok(ext2.length === 2 && !/Twitter/.test(ext2.join()), `NSFW off hides results not marked safe (${ext2.length})`);
  // A second search while one runs waits its turn instead of failing
  const two = await win.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 300;
    const b = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
    const t0 = Date.now();
    const r = await Promise.allSettled([e6.reverse.fluffle({ bytes: b }), e6.reverse.fluffle({ bytes: b })]);
    return { st: r.map((x) => x.status), ms: Date.now() - t0 };
  });
  ok(two.st.join() === 'fulfilled,fulfilled' && two.ms >= 4900, `two searches at once both run, 5 s apart (${two.st} ${two.ms} ms)`);
  const notPng = await win.evaluate(() => e6.reverse.fluffle({ bytes: new Uint8Array([1, 2, 3, 4]) }).then(() => 'ok', (e) => e.message));
  ok(/must be a PNG/.test(notPng), 'non-PNG refused before decoding');
  const huge = await win.evaluate(() => { const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20]); return e6.reverse.fluffle({ bytes: b }).then(() => 'ok', (e) => e.message); });
  ok(/too large/.test(huge), '20000x20000 PNG header refused before decoding');

  // 4. Fluffle error with IQDB failing too: both reported
  await app.evaluate(() => { globalThis.__flMode = 'bad'; globalThis.__iqdbFail = true; });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(5200);
  await search(); ok(await until(async () => /Fluffle couldn't search/.test(await win.textContent('#dlg')), 60000), 'waited for the page (fluffle:151)');
  const txt = await win.textContent('#dlg');
  ok(/Fluffle couldn't search this picture: The file is corrupt\./.test(txt) && /e621's similar-image search didn't work/.test(txt), 'both failures reported');
  await app.evaluate(() => { globalThis.__flMode = 'ok'; globalThis.__iqdbFail = false; });

  // 4b. Fluffle stays down: two retries, then a plain message (IQDB still answers)
  await app.evaluate(() => { globalThis.__flMode = '503always'; globalThis.__fl = []; });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(5200);
  await search(); ok(await until(async () => /Fluffle is having trouble/.test(await win.textContent('#dlg')), 60000), 'waited for the page (fluffle:160)');
  const down = await fl();
  ok(down.length === 3 && /Fluffle is having trouble \(HTTP 503\)\. Try again later/.test(await win.textContent('#dlg')), `Fluffle down: tried 3 times, then says so (${down.length} calls)`);
  await app.evaluate(() => { globalThis.__flMode = 'ok'; });

  // 5. Search e621 for this artist
  await win.keyboard.press('Escape');
  await win.waitForTimeout(5200);
  await search(); await done();
  await win.click('#dlg button:has-text("unlikely")');
  await win.screenshot({ path: path.join(OUT, 'fluffle.png') });
  await win.locator('#dlg .result.ext', { hasText: 'Fur Affinity' }).locator('button:has-text("Search e621")').click();
  await win.waitForTimeout(300);
  ok(JSON.stringify(await win.evaluate(() => [...S.tagStates])) === '[["some_artist","on"]]', 'author searched as an e621 tag');

  // A hand-edited "false" in settings.json must not turn Fluffle on
  await app.close();
  const sf = path.join(T, 'profile', 'settings.json');
  const js = JSON.parse(fs.readFileSync(sf, 'utf8'));
  js.fluffleEnabled = 'false'; js.fluffleNsfw = 0;
  fs.writeFileSync(sf, JSON.stringify(js));
  const app2 = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app2.evaluate(() => { globalThis.fetch = async () => new Response(JSON.stringify({ posts: [] }), { status: 200 }); });
  const w2 = await app2.firstWindow();
  await ready(w2);
  await w2.waitForFunction(() => typeof S !== 'undefined' && S.settings);
  ok(await w2.evaluate(() => S.settings.fluffleEnabled === false && S.settings.fluffleNsfw === true), 'non-boolean consent values read as off (NSFW back to its default)');
  await app2.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
