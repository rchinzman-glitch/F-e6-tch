// Viewed posts: 1 s dwell, Dim/Hide/Show, keep-until-leave, counts, paging in Hide,
// persistence on quit, forget-after days, Clear. Mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'vw1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 20 }));
const now = Math.floor(Date.now() / 1000);
// One old entry (40 days) and one recent, from an earlier run
fs.writeFileSync(path.join(T, 'profile', 'viewed.json'), JSON.stringify({ 777: now - 40 * 86400, 5003: now - 3600 }));

async function launch() {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => {
    globalThis.__pages = [];
    const post = (id) => ({ id, rating: 's', tags: { general: ['wolf'] }, score: { total: 1 }, fav_count: 0, file: { md5: 'x' + id, ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/posts.json') {
        const page = u.searchParams.get('page') || '1';
        globalThis.__pages.push(page);
        // page 1: 5020..5001; then b<lowest id> pages of 20, three of them
        const m = /^b(\d+)$/.exec(page);
        const top = page === '1' ? 5020 : m ? Number(m[1]) - 1 : 0;
        if (!top || top < 4950) return new Response(JSON.stringify({ posts: [] }), { status: 200 });
        return new Response(JSON.stringify({ posts: Array.from({ length: 20 }, (_, i) => post(top - i)) }), { status: 200 });
      }
      if (u.pathname === '/tags.json') return new Response('[]', { status: 200 });
      return new Response('[]', { status: 200 });
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid');
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  await win.evaluate(() => e6.cache.clear());
  await win.evaluate(() => reload());
  await win.waitForSelector('#grid .cell[data-id="5020"]');
  return { app, win };
}

(async () => {
  let { app, win } = await launch();
  const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

  ok(await win.inputValue('#viewedMode') === 'dim', 'Dim is the default');
  ok(await win.evaluate(() => !Viewed.has(777) && Viewed.has(5003)), 'a 40-day-old entry is forgotten (default 30 days), a recent one kept');
  ok(await win.locator('.cell[data-id="5003"].viewed').count() === 1, 'post viewed in an earlier run is dimmed');
  const op = await win.locator('.cell[data-id="5003"]').evaluate((c) => [getComputedStyle(c.querySelector('img, .empty')).opacity, getComputedStyle(c).opacity, getComputedStyle(c.querySelector('.b')).opacity]);
  ok(Math.abs(Number(op[0]) - 0.45) < 0.01 && op[1] === '1' && op[2] === '1', `the picture dims to .45, the badges don't (${op})`);

  // dwell
  // A second counts. Real timers, so the stay is twice that and the glance under a third.
  await win.evaluate(() => openViewer(5020));
  await win.waitForTimeout(2000);
  await win.evaluate(() => S.view.idx++ && renderViewer());
  await win.waitForTimeout(300);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(1200);
  ok(await win.evaluate(() => Viewed.has(5020) && !Viewed.has(5019)), 'a second in the viewer counts; a moment does not');
  ok(/faded in the grid/.test(await win.textContent('#toasts')) && await win.locator('#toasts button:has-text("Turn off")').count() === 1, 'first dimmed post: a one-time note with Turn off');
  ok(await win.evaluate(async () => (await e6.settings.get()).viewedHintShown === true), 'the note is shown only once');
  ok(await win.locator('.cell[data-id="5020"].viewed').count() === 1, 'its thumbnail dims straight away');

  // Hide: picking it hides everything viewed; posts viewed after that stay until the view changes
  await win.selectOption('#viewedMode', 'hide');
  await win.waitForTimeout(400);
  ok(await win.locator('.cell[data-id="5020"]').count() === 0 && await win.locator('.cell[data-id="5003"]').count() === 0, 'switching to Hide hides viewed posts');
  ok(/2 viewed, hidden/.test(await win.textContent('#stCount')), `status bar counts hidden viewed posts (${await win.textContent('#stCount')})`);
  await win.evaluate(() => openViewer(5018));
  await win.waitForTimeout(2000);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
  await win.evaluate(() => { renderGrid(); updateCounts(); });
  ok(await win.locator('.cell[data-id="5018"].viewed').count() === 1, 'a post viewed in Hide mode stays, dimmed, until you leave the view');
  await win.evaluate(() => reload());
  ok(await until(async () => (await win.locator('#grid .cell').count()) > 0), 'the grid has posts');
  await win.waitForTimeout(500);
  ok(await win.locator('.cell[data-id="5018"]').count() === 0, 'after the view changes, it hides');
  ok(await win.evaluate(() => S.settings.viewedMode) === 'hide', 'mode is saved');

  // Hide and paging: a page that is all viewed still pages on
  await win.evaluate(async () => { await e6.viewed.mark(Array.from({ length: 20 }, (_, i) => 5020 - i)); await Viewed.refresh(); });
  await app.evaluate(() => { globalThis.__pages = []; });
  await win.evaluate(() => { e6.cache.clear(); reload(); });
  ok(await until(async () => (await win.locator('#grid .cell').count()) >= 10, 20000), 'the grid has 10 or more posts');
  const firstShown = await win.evaluate(() => visiblePosts()[0]?.id);
  ok(firstShown === 5000, `an all-viewed page is skipped and paging carries on (first shown #${firstShown})`);
  ok(/20 viewed, hidden/.test(await win.textContent('#stCount')), `counted (${await win.textContent('#stCount')})`);
  const pages = await app.evaluate(() => globalThis.__pages);
  ok(pages.filter((p) => p !== '1').length <= 3, `no extra requests beyond the pages needed (${pages.join(',')})`);
  await win.click('#stCount button:has-text("viewed, hidden")');
  await win.waitForTimeout(300);
  ok(await win.inputValue('#viewedMode') === 'dim' && await win.locator('.cell[data-id="5020"].viewed').count() === 1, 'clicking the hidden count switches to Dim');

  // Hide over a long run of viewed posts: pauses after 3 pages
  await win.selectOption('#viewedMode', 'hide');
  await win.evaluate(async () => { await e6.viewed.mark(Array.from({ length: 60 }, (_, i) => 5020 - i)); await Viewed.refresh(); });
  await app.evaluate(() => { globalThis.__pages = []; });
  await win.evaluate(() => { e6.cache.clear(); reload(); });
  ok(await until(async () => /Load more/.test(await win.textContent('#endNote')), 20000), 'Load more shows');
  await win.waitForTimeout(1500);
  const p2 = await app.evaluate(() => globalThis.__pages);
  ok(p2.length === 3, `paging pauses after 3 pages that are all viewed (${p2.join(',')})`);
  ok(/You've viewed all 60 posts loaded so far/.test(await win.textContent('#grid')), `empty grid says why (${await win.textContent('#grid')})`);
  await win.click('#endNote button:has-text("Load more")');
  ok(await until(async () => (await win.locator('#grid .cell').count()) > 0, 20000), 'the grid has posts again');
  ok(await win.evaluate(() => visiblePosts()[0]?.id) === 4960, 'Load more carries on');

  // Show
  await win.selectOption('#viewedMode', 'show');
  await win.waitForTimeout(400);
  ok(await win.locator('.cell.viewed').count() === 0 && await win.locator('.cell[data-id="5020"]').count() === 1, 'Show: no dimming, nothing hidden');

  // persistence on quit (within the 10 s write delay)
  await win.evaluate(async () => { await e6.viewed.mark([4990]); });
  await app.close();
  const saved = JSON.parse(fs.readFileSync(path.join(T, 'profile', 'viewed.json'), 'utf8'));
  ok(saved['4990'] && saved['5020'] && !saved['777'], 'viewed.json written on quit, old entry dropped');
  ok(!fs.readdirSync(path.join(T, 'profile')).some((f) => f.includes('viewed.json.') && f.endsWith('.tmp')), 'no temporary files left');

  ({ app, win } = await launch());
  ok(await win.evaluate(() => Viewed.has(4990)), 'remembered after a restart');
  // Settings: forget after, Clear
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("Viewed posts")');
  await win.click('#dlg button:has-text("Forget all viewed posts")');
  await win.waitForTimeout(300);
  ok(/0 remembered/.test(await win.textContent('#dlg')) && await win.evaluate(() => !Viewed.has(4990)), 'Forget all clears them');
  await win.click('#toasts button:has-text("Undo")');
  ok(await until(() => win.evaluate(() => Viewed.has(4990))), 'post 4990 counts as viewed');
  ok(await win.evaluate(() => Viewed.has(4990)) && !/ 0 remembered/.test(await win.textContent('#dlg')), 'Undo brings them back');
  // the list off: nothing added, everything shown
  await win.uncheck('#dlg label:has-text("Keep a list") input');
  await win.fill('#dlg input[type=number][max="365"]', '0');
  await win.click('#dlg button:has-text("Save settings")');
  await win.waitForTimeout(400);
  ok(await win.evaluate(() => S.settings.viewedForgetDays) === 0, '0 = never forget is accepted');
  ok(await win.evaluate(() => S.settings.viewedKeep === false && Viewed.mode() === 'show') && await win.locator('#viewedMode').isDisabled(), 'list off: grid shows everything, the menu is off');
  // Every post here was viewed already: start from an empty list so a new mark would show.
  await win.evaluate(async () => { await e6.viewed.clear(); await Viewed.refresh(); });
  const one = await win.evaluate(() => visiblePosts()[0]?.id);
  await win.evaluate((id) => openViewer(id), one);
  await win.waitForTimeout(2000);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
  ok(one && await win.evaluate(async (id) => !Viewed.has(id) && (await e6.viewed.list()).length === 0, one), `list off: a post open in the viewer for 2 s isn't recorded (#${one})`);
  await win.evaluate(() => e6.settings.set({ viewedForgetDays: 999, viewedMode: 'bogus' }));
  ok(await win.evaluate(async () => { const s = await e6.settings.get(); return s.viewedForgetDays === 365 && s.viewedMode === 'dim'; }), 'out-of-range days clamp to 365; an unknown mode falls back to Dim');
  await win.screenshot({ path: path.join(OUT, 'viewed.png') });
  await app.close();
  // A viewed.json that can't be read (here: a folder in its place) is left alone, not wiped.
  const vf = path.join(T, 'profile', 'viewed.json');
  fs.rmSync(vf, { force: true }); fs.mkdirSync(vf);
  ({ app, win } = await launch());
  await win.evaluate(async () => { await e6.settings.set({ viewedKeep: true }); await e6.viewed.mark([4242]); });
  ok(await win.evaluate(async () => (await e6.viewed.list()).includes(4242)), 'unreadable file: views still kept this session');
  ok(await until(async () => /list of viewed posts couldn't be opened/.test(await win.textContent('#toasts')), 5000), 'the unreadable-list toast shows');
  ok(/list of viewed posts couldn't be opened .*forgotten when you quit/.test(await win.textContent('#toasts')), 'unreadable file: the window says so, like the removed list');
  await app.close();
  ok(fs.statSync(vf).isDirectory(), 'unreadable file: left as it was after quitting');
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
