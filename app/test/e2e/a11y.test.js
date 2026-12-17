// Accessibility: axe-core (WCAG 2.2 A and AA rules) on the main screens and dialogs, in the
// dark and light themes. Serious and critical problems fail; the rest are listed. The window's
// CSP blocks injected <script> tags, so axe's source goes in through page.evaluate. Mocked.
// Automated checks catch only part of WCAG: keyboard and screen-reader passes still need a person.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT, ready } = require('./common');
const T = path.join(OUT, 'a11y1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f4b1c90000000049454e44ae426082', 'hex');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const IDS = [8001, 8002, 8003, 8004];

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const roots = Object.fromEntries(['Artist', 'Tag', 'Pool', 'Favorites', 'Set'].map((c) => [c, path.join(T, 'saves', c)]));
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ firstRun: false, saveRoots: roots, requestIntervalMs: 50, downloadDelayMs: 0, whatsNewSeen: '9.9.9' }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ }, { png, ids }) => {
    const bytes = Buffer.from(png, 'hex');
    const md5Of = (id) => String(id).padStart(32, 'a');
    const raw = (id) => ({ id, rating: 's', tags: { artist: ['ann'], general: ['wolf', 'forest'], species: ['wolf'] }, score: { total: 5 }, fav_count: 2,
      file: { md5: md5Of(id), ext: 'png', size: bytes.length, width: 800, height: 1200, url: `https://static1.e621.net/data/aa/bb/${md5Of(id)}.png` },
      preview: { url: `https://static1.e621.net/data/preview/aa/bb/${md5Of(id)}.jpg` }, sample: { url: null }, flags: {}, relationships: {}, pools: [77], description: 'A post.' });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.host === 'static1.e621.net') return new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } });
      if (u.pathname === '/pools.json') return new Response(JSON.stringify([{ id: 77, name: 'Test_pool', post_count: ids.length, post_ids: ids, category: 'series' }]), { status: 200 });
      if (u.pathname === '/posts.json') {
        const m = (u.searchParams.get('tags') || '').match(/id:([\d,]+)/);
        const list = m ? m[1].split(',').map(Number) : (u.searchParams.get('page') || '1') === '1' ? ids : [];
        return new Response(JSON.stringify({ posts: list.map(raw) }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  }, { png: PNG.toString('hex'), ids: IDS });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await ready(win);
  await win.evaluate(() => Dialogs.close());
  await win.evaluate(AXE);
  ok(await win.evaluate(() => typeof (/** @type {any} */ (window)).axe === 'object'), 'axe loaded');

  /** Runs axe on the page as it is and reports what it found. */
  const check = async (screen, theme) => {
    await win.waitForTimeout(300); // let fades and layout finish
    const res = await win.evaluate(async () => {
      const r = await (/** @type {any} */ (window)).axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        resultTypes: ['violations'],
      });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + (v.id === 'color-contrast' ? ` [${(n.any[0]?.message || '').slice(0, 140)}]` : '')), count: v.nodes.length }));
    });
    const bad = res.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    for (const v of res) console.log(`  ${bad.includes(v) ? 'X' : '-'} [${v.impact}] ${v.id} (${v.count}): ${v.help}; ${v.nodes.join(' | ')}`);
    ok(bad.length === 0, `${screen}, ${theme}: no serious or critical problems${bad.length ? ` (${bad.map((v) => v.id).join(', ')})` : ''}`);
  };

  for (const theme of ['dark', 'light']) {
    // The theme as the page shows it (saving it would reload the results).
    await win.evaluate((t) => applyAppearance({ dark: t === 'dark', font: document.documentElement.dataset.font }), theme);
    ok(await win.evaluate(() => document.documentElement.dataset.theme) === theme, `${theme} theme on`);
    await win.waitForFunction(() => visiblePosts().length === 4 && document.querySelectorAll('#grid .cell img').length === 4, null, { timeout: 20000 });
    await check('grid', theme);
    await win.evaluate((id) => openViewer(id), IDS[0]);
    await win.waitForSelector('#viewer:not(.hidden)');
    await check('viewer', theme);
    await win.evaluate(() => closeViewer());
    await win.evaluate(() => Reader.open({ poolId: 77 }));
    await win.waitForSelector('#rPage img.r-img', { timeout: 20000 });
    await check('Reader', theme);
    await win.evaluate(() => Reader.close());
    /** @type {Array<[string, () => unknown, string]>} */
    const dialogs = [
      ['Settings', () => Dialogs.open('settings'), '#dlg legend'],
      ['Library', () => Dialogs.open('library'), '#dlg h2'],
      ['Help', () => Help.open(), '#dlg.help .help-doc h1'],
    ];
    for (const [name, open, sel] of dialogs) {
      await win.evaluate(open);
      await win.waitForSelector(sel, { timeout: 15000 });
      await check(name, theme);
      await win.evaluate(() => Dialogs.close());
    }
  }

  // The lock screen (it follows the theme too): light now, then dark.
  await win.evaluate(() => e6.lock.setPin('', '2468'));
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await win.evaluate(() => e6.lock.unlock('2468'));
      await win.waitForSelector('#lockScreen', { state: 'detached' });
      await win.evaluate(() => applyAppearance({ dark: true, font: document.documentElement.dataset.font }));
    }
    await win.keyboard.press('Control+Shift+L');
    await win.waitForSelector('#lockScreen');
    await check('lock screen', theme);
  }

  await app.close();
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
