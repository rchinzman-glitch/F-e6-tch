// Translation notes: viewer boxes and text (safe DText), N, the Reader's prefetch, saved
// with the post and shown offline, copied into _archive.json by Compact. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'nt1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const J = path.join(__dirname, '..', 'fixtures', 'jpgs');

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ firstRun: false, saveRoots: roots, requestIntervalMs: 50, downloadDelayMs: 0 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  const jpgs = [0, 1, 2, 3, 4].map((i) => fs.readFileSync(path.join(J, `${i}.jpg`)).toString('base64'));
  await app.evaluate((_e, jpgs64) => {
    const cx = process.mainModule.require('crypto');
    const bufs = jpgs64.map((b) => Buffer.from(b, 'base64'));
    const md5 = (b) => cx.createHash('md5').update(b).digest('hex');
    globalThis.__notesQ = []; globalThis.__down = false;
    const J = (v, st = 200) => new Response(JSON.stringify(v), { status: st });
    // Posts 7000-7004; 7000, 7002 and 7004 have notes; the fixture JPEGs are 400 wide.
    const post = (id) => { const b = bufs[id - 7000]; return { id, rating: 's', tags: { general: ['comic'] }, score: { total: 1 }, fav_count: 0, description: '', has_notes: id % 2 === 0,
      file: { md5: md5(b), ext: 'jpg', size: b.length, width: 400, height: 600, url: `https://static1.e621.net/data/x/${id}.jpg` }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [77] }; };
    const notes = { 7000: [{ id: 1, post_id: 7000, x: 40, y: 60, width: 200, height: 120, body: '[b]Hello[/b] there\nline two <img src=x onerror=alert(1)>', is_active: true },
      { id: 2, post_id: 7000, x: 0, y: 300, width: 100, height: 100, body: 'Second', is_active: true }],
    7002: [{ id: 3, post_id: 7002, x: 10, y: 10, width: 50, height: 50, body: 'Page three', is_active: true }],
    7004: [{ id: 4, post_id: 7004, x: 10, y: 10, width: 50, height: 50, body: 'Last', is_active: true }] };
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (globalThis.__down) throw new TypeError('fetch failed');
      if (u.host === 'static1.e621.net') return new Response(bufs[Number(u.pathname.match(/(\d+)\.jpg/)[1]) - 7000], { status: 200 });
      if (u.pathname === '/notes.json') {
        const ids = (u.searchParams.get('search[post_id]') || '').split(',').map(Number);
        globalThis.__notesQ.push(ids.join(','));
        if (ids.length > 2) return J({ error: 'too many' }, 422); // batches refused: one at a time
        return J(ids.flatMap((id) => notes[id] || []));
      }
      if (u.pathname === '/posts.json') {
        const t = u.searchParams.get('tags') || '';
        if ((u.searchParams.get('page') || '1') !== '1') return J({ posts: [] });
        const m = t.match(/id:([\d,]+)/);
        return J({ posts: (m ? m[1].split(',').map(Number) : [7004, 7003, 7002, 7001, 7000]).map(post) });
      }
      if (u.pathname === '/pools.json') return J([{ id: 77, name: 'Noted', post_ids: [7000, 7001, 7002, 7003, 7004], post_count: 5, description: '' }]);
      return J([]);
    };
  }, jpgs);
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid .cell');
  ok(!(await win.$('#grid .notes-layer')), 'no notes on thumbnails');

  // 1. Viewer.
  await win.evaluate(() => openViewer(7000));
  await win.waitForSelector('#vStage .note-box');
  ok(await win.locator('#vStage .note-box').count() === 2, 'two boxes');
  ok(/Notes \(2\)/.test(await win.textContent('#vInfo .notes-chip')), 'Notes (2) chip');
  const geo = await win.evaluate(() => { const l = document.querySelector('#vStage .notes-layer').getBoundingClientRect(); const i = document.querySelector('#vStage img').getBoundingClientRect(); const b = document.querySelector('#vStage .note-box').getBoundingClientRect(); return { l, i, b }; });
  ok(Math.abs(geo.l.height - geo.i.height) < 2 && Math.abs(geo.b.left - geo.l.left - geo.l.width * 0.1) < 2 && Math.abs(geo.b.width - geo.l.width * 0.5) < 2, `boxes scaled to the picture (${JSON.stringify(geo.b)})`);
  // Under load the viewer may still be settling: wait for the box, then hover (retried once).
  await win.waitForSelector('#vStage .note-box >> nth=0', { state: 'visible', timeout: 30000 });
  await win.hover('#vStage .note-box >> nth=0', { timeout: 15000 }).catch(() => win.hover('#vStage .note-box >> nth=0', { force: true }));
  const body = await win.innerHTML('#vStage .note-box >> nth=0 >> .note-body');
  ok(/<b>Hello<\/b> there<br>line two /.test(body) && !/<img/.test(body), `DText [b] and line breaks; HTML dropped, never run (${body})`);
  ok(await win.waitForSelector('#vStage .note-box >> nth=0 >> .note-body', { state: 'visible', timeout: 5000 }).then(() => true, () => false), 'text shows on hover');
  await win.screenshot({ path: path.join(OUT, 'notes-viewer.png') });
  await win.keyboard.press('n');
  ok(await win.isHidden('#vStage .notes-layer'), 'N hides them');
  await win.keyboard.press('n');
  ok(await win.isVisible('#vStage .notes-layer'), 'N shows them again');
  await win.evaluate(() => openViewer(7001));
  await win.waitForTimeout(400);
  ok(!(await win.$('#vStage .note-box')) && await win.isHidden('#vInfo .notes-chip'), 'a post without notes: no boxes, no chip, not asked');
  ok(!(await app.evaluate(() => globalThis.__notesQ)).some((q) => q.split(',').includes('7001')), 'posts without has_notes are never asked about');
  await win.keyboard.press('Escape');

  // 2. Reader: prefetches the pages around.
  await app.evaluate(() => { globalThis.__notesQ = []; });
  await win.evaluate(() => Reader.open({ poolId: 77, name: 'Noted' }));
  await win.waitForSelector('#rPage .note-box', { timeout: 15000 });
  await win.waitForTimeout(800);
  const q = await app.evaluate(() => globalThis.__notesQ);
  ok(q.includes('7002') && !q.some((x) => x.includes('7004')), `the page two ahead asked for, not the one past it (${JSON.stringify(q)})`);
  ok(/Notes \(2\)/.test(await win.textContent('#rNotes')), 'the Reader shows the count');
  await win.keyboard.press('Escape');
  await win.evaluate(() => e6.cache.clear());
  await app.evaluate(() => { globalThis.__notesQ = []; });
  const many = await win.evaluate(() => e6.notes.get([7000, 7002, 7004]));
  const q2 = await app.evaluate(() => globalThis.__notesQ);
  ok(q2[0] === '7000,7002,7004' && q2.length === 4 && many[7004].length === 1 && many[7000].length === 2, `a refused batch is asked one at a time (${JSON.stringify(q2)})`);

  // 3. Saved with the post; offline afterwards.
  await win.evaluate(() => e6.library.save([7000, 7001], { mode: 'folder', category: 'Pool', name: '77 - Noted', poolId: 77 }, null, {}));
  const pf = path.join(roots.Pool, '77 - Noted', '_posts.json');
  const saved = JSON.parse(fs.readFileSync(pf, 'utf8'));
  ok(saved.find((p) => p.id === 7000)._notes.length === 2 && !saved.find((p) => p.id === 7001)._notes, 'notes stored in _posts.json');
  await app.evaluate(() => { globalThis.__down = true; });
  await win.evaluate(() => e6.library.scan());
  await win.evaluate(() => setSource({ type: 'library', target: { category: 'Pool', name: '77 - Noted' } }));
  await win.waitForSelector('#grid .cell[data-id="7000"]');
  await win.evaluate(() => openViewer(7000));
  await win.waitForSelector('#vStage .note-box');
  ok(await win.locator('#vStage .note-box').count() === 2, 'offline: notes from the saved copy');
  await win.keyboard.press('Escape');

  // 4. Compact copies them into _archive.json.
  const tools = await win.evaluate(() => e6.compact.tools());
  if (tools.sevenZip) {
    await win.evaluate((f) => e6.compact.run([f], { format: '7z', useJxl: false }), path.join(roots.Pool, '77 - Noted'));
    const arch = JSON.parse(fs.readFileSync(path.join(roots.Pool, '77 - Noted', '_archive.json'), 'utf8'));
    const e = arch.parts[0].entries.find((x) => x.post_id === 7000);
    ok(e && e.notes && e.notes.length === 2 && e.notes[0].body.startsWith('[b]Hello'), 'Compact copies the notes into _archive.json');
  } else console.log('SKIP Compact: 7-Zip not found');

  await app.close();
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
