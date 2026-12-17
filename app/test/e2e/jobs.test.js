// Jobs panel: three saves + a Compact, cancel, retry failed, quit confirm. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'jt1');
let fails = 0;
const until = async (win, fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await win.evaluate(fn)) return true; await new Promise((r) => setTimeout(r, 100)); } throw new Error('timed out: ' + fn); };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const MD5 = crypto.createHash('md5').update(PNG).digest('hex');

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
// A folder for Compact: 3 loose files listed in _posts.json.
const cf = path.join(T, 'saves', 'Tag', 'tocompact');
fs.mkdirSync(cf, { recursive: true });
const cposts = [];
for (const id of [501, 502, 503]) { fs.writeFileSync(path.join(cf, `${id}.png`), PNG); cposts.push({ id, rating: 's', tags: { general: ['x'] }, file: { md5: MD5, ext: 'png', size: PNG.length } }); }
fs.writeFileSync(path.join(cf, '_posts.json'), JSON.stringify(cposts));
fs.writeFileSync(path.join(cf, '999.png.part'), 'half'); fs.writeFileSync(path.join(cf, 'archive-001.7z.list'), 'x'); fs.writeFileSync(path.join(cf, 'archive-001.7z.part'), 'x');
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ saveRoots: roots, requestIntervalMs: 500, downloadDelayMs: 0 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ }, { png, md5 }) => {
    const bytes = Buffer.from(png, 'hex');
    globalThis.__dl = [];
    const post = (id) => ({ id, rating: 's', tags: { artist: ['a'], general: ['g'] }, score: { total: 1 }, fav_count: 0,
      file: { md5, ext: 'png', size: bytes.length, width: 1, height: 1, url: `https://static1.e621.net/data/aa/bb/${id}.png` },
      preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.host === 'static1.e621.net') {
        const id = Number(u.pathname.match(/(\d+)\.png/)[1]);
        globalThis.__dl.push({ id, t: Date.now() });
        await new Promise((r) => setTimeout(r, 300));
        if (id === 3003 || id === 3005) return new Response('nope', { status: 404 });
        return new Response(bytes, { status: 200 });
      }
      if (u.pathname === '/posts.json') {
        const m = (u.searchParams.get('tags') || '').match(/^id:([\d,]+)/);
        return new Response(JSON.stringify({ posts: m ? m[1].split(',').map((x) => post(Number(x))) : [] }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex'), md5: MD5 });
  const win = await app.firstWindow();
  await win.waitForSelector('#jobsBtn');
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  if (await win.locator('#dlg h2').count()) await win.click('text=Skip for now').catch(() => {});
  await win.waitForTimeout(500);

  ok(!fs.readdirSync(cf).some((f) => /\.(part|list)$/.test(f)), 'leftovers from a cut-short save or Compact removed at start');
  // Three saves and a Compact, all at once.
  await win.evaluate(() => {
    const ids = (base) => [1, 2, 3, 4, 5, 6].map((n) => base + n);
    window.__r = {};
    for (const [k, base] of [['one', 1000], ['two', 2000], ['three', 3000]]) {
      window.__r[k] = 'pending';
      e6.library.save(ids(base), { mode: 'folder', category: 'Tag', name: k }, k).then((r) => { window.__r[k] = r; }, (e) => { window.__r[k] = 'error: ' + e.message; });
    }
  });
  await win.waitForTimeout(400);
  const listed = await win.evaluate(() => e6.jobs.list());
  ok(listed.filter((j) => j.kind === 'save').length === 3, `three save jobs queued (${listed.map((j) => j.label + ':' + j.state).join(' | ')})`);
  ok(listed.filter((j) => j.lane === 'net' && j.state === 'running').length === 1, 'only one download job runs at a time');
  ok(await win.locator('#jobsBtn').textContent() !== 'Jobs (0)', `status bar: ${await win.locator('#jobsBtn').textContent()}`);

  // The real Compact: alongside the downloads.
  await win.evaluate(async () => { window.__c = e6.compact.run([await (async () => (await e6.library.targets()).find((t) => t.name === 'tocompact').folder)()], { format: 'zip', useJxl: false }); });
  await win.waitForTimeout(200);
  const both = await win.evaluate(() => e6.jobs.list());
  console.log('lanes now:', both.filter((j) => j.state === 'running').map((j) => `${j.kind}/${j.lane}`).join(', '));

  // Open the drawer; cancel the second save once it is running.
  await win.click('#jobsBtn');
  await win.waitForFunction(() => window.__r.one !== 'pending', null, { timeout: 30000 });
  ok(await until(win, async () => (await e6.jobs.list()).some((j) => j.label.includes('Tag/two') && j.state === 'running' && j.done >= 2)), 'waited for the page (jobs:81)');
  await win.screenshot({ path: path.join(OUT, 'jobs-drawer.png') });
  const two = (await win.evaluate(() => e6.jobs.list())).find((j) => j.label.includes('Tag/two'));
  await win.evaluate((id) => e6.jobs.cancel(id), two.id);
  await win.waitForFunction(() => window.__r.three !== 'pending', null, { timeout: 30000 });
  await win.evaluate(() => window.__c);
  const L = await win.evaluate(() => e6.jobs.list());
  const j1 = L.find((j) => j.label.includes('Tag/one')), j2 = L.find((j) => j.label.includes('Tag/two')), j3 = L.find((j) => j.label.includes('Tag/three'));
  const cj = L.find((j) => j.kind === 'compact' && j.total === 1);
  ok(j1.state === 'done' && j2.state === 'cancelled' && j3.state === 'done', `states: ${j1.state}, ${j2.state}, ${j3.state}`);
  ok(j1.finishedAt <= j2.startedAt && j2.finishedAt <= j3.startedAt, 'saves ran one after another');
  ok(cj && cj.state === 'done' && cj.startedAt < j1.finishedAt, `Compact ran alongside the first save (${cj && cj.state})`);
  // The cancelled folder: _posts.json lists exactly the files on disk.
  const dir2 = path.join(T, 'saves', 'Tag', 'two');
  console.log('job two:', JSON.stringify(j2));
  const files2 = fs.readdirSync(dir2).filter((f) => f.endsWith('.png')).map((f) => Number(f.split('.')[0])).sort();
  const listed2 = JSON.parse(fs.readFileSync(path.join(dir2, '_posts.json'), 'utf8')).map((p) => p.id).sort();
  ok(files2.length >= 2 && files2.length < 6 && JSON.stringify(files2) === JSON.stringify(listed2), `cancelled save stopped after the current file, _posts.json matches (${files2} vs ${listed2})`);
  ok(!fs.readdirSync(dir2).some((f) => f.endsWith('.part')), 'no half-written file');
  // Failures and Retry failed.
  ok(j3.failedCount === 2 && j3.failed.map((f) => f.id).sort().join() === '3003,3005' && j3.canRetry, `third save lists its 2 failures (${j3.failed.map((f) => `${f.id}: ${f.reason}`).join('; ')})`);
  ok(await win.locator('.job details summary', { hasText: '2 failed' }).count() === 1, 'drawer shows "2 failed"');
  const before = (await app.evaluate(() => globalThis.__dl.length));
  await win.locator('.job', { hasText: 'Tag/three' }).locator('button', { hasText: 'Retry failed' }).click();
  ok(await until(win, async () => (await e6.jobs.list()).some((j) => j.label.startsWith('Retry 2 failed') && j.state !== 'queued' && j.state !== 'running')), 'waited for the page (jobs:105)');
  const dl = (await app.evaluate(() => globalThis.__dl)).slice(before).map((d) => d.id).sort();
  console.log('retry job:', JSON.stringify((await win.evaluate(() => e6.jobs.list())).find((j) => j.label.startsWith('Retry'))), 'all dl:', JSON.stringify((await app.evaluate(() => globalThis.__dl)).map((d) => d.id)));
  ok(dl.join() === '3003,3005', `Retry failed downloads only the failures (${dl})`);
  // Cancel a queued job: never starts, its caller gets null.
  const q = await win.evaluate(async () => {
    const a = e6.library.save([4001, 4002, 4003], { mode: 'folder', category: 'Tag', name: 'four' });
    const b = e6.library.save([5001], { mode: 'folder', category: 'Tag', name: 'five' });
    const c = e6.library.save([6001], { mode: 'folder', category: 'Tag', name: 'six' });
    await new Promise((r) => setTimeout(r, 200));
    const order = async () => (await e6.jobs.list()).filter((j) => j.state === 'queued').map((j) => j.label.match(/Tag\/(\w+)/)?.[1]).join(',');
    const before = await order();
    const six = (await e6.jobs.list()).find((j) => j.label.includes('Tag/six'));
    await e6.jobs.moveUp(six.id);
    const after = await order();
    const queued = (await e6.jobs.list()).find((j) => j.label.includes('Tag/five'));
    await e6.jobs.cancel(queued.id);
    await e6.jobs.cancel(six.id);
    await c;
    return { b: await b, a: await a, state: (await e6.jobs.list()).find((j) => j.id === queued.id).state, before, after };
  });
  ok(q.after.indexOf('six') < q.after.indexOf('five') && q.before.indexOf('six') > q.before.indexOf('five'), `Move up puts a queued job ahead of the one before it (${q.before} -> ${q.after})`);
  ok(q.b === null && q.state === 'cancelled' && q.a && q.a.saved === 3, `a queued job cancels without running (${JSON.stringify(q.state)}, its save gave ${JSON.stringify(q.b)})`);
  ok(!fs.existsSync(path.join(T, 'saves', 'Tag', 'five')), 'nothing written for it');
  // Clear finished.
  await win.click('#jobsClear'); await win.waitForTimeout(500);
  ok((await win.evaluate(() => e6.jobs.list())).length === 0 && (await win.locator('#jobsList').textContent()).includes('No jobs'), 'Clear finished empties the list');
  // Quit with a job running: asked first.
  await app.evaluate(({ dialog }) => { globalThis.__asked = 0; dialog.showMessageBoxSync = () => { globalThis.__asked++; return 1; }; });
  await win.evaluate(() => { e6.library.save([6001, 6002, 6003, 6004, 6005, 6006, 6007, 6008], { mode: 'folder', category: 'Tag', name: 'six' }); });
  await win.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await win.waitForTimeout(300);
  ok(await app.evaluate(() => globalThis.__asked) === 1 && await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length) === 1, 'closing with a job running asks, and "Keep running" keeps the window');
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0; });
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
