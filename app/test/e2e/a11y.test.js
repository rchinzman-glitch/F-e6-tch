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
    await win.waitForTimeout(600); // let fades and layout finish
    const res = await win.evaluate(async () => {
      const r = await (/** @type {any} */ (window)).axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        resultTypes: ['violations'],
      });
      // target-size: axe counts a target partly scrolled under the edge of its box (a dialog's
      // own footer, say) as small. Only targets that show whole are judged here.
      const whole = (/** @type {any} */ n) => {
        const el = document.querySelector(n.target[0]);
        if (!el) return true;
        const b = el.getBoundingClientRect();
        return [[b.left + 2, b.top + 2], [b.right - 2, b.bottom - 2]].every(([x, y]) => { const at = document.elementFromPoint(x, y); return !!at && (at === el || el.contains(at)); });
      };
      for (const v of r.violations) if (v.id === 'target-size') v.nodes = v.nodes.filter(whole);
      r.violations = r.violations.filter((/** @type {any} */ v) => v.nodes.length);
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + (v.id === 'color-contrast' ? ` [${(n.any[0]?.message || '').slice(0, 140)}]` : ` ${n.html.slice(0, 90)}`)), count: v.nodes.length }));
    });
    const bad = res.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    for (const v of res) console.log(`  ${bad.includes(v) ? 'X' : '-'} [${v.impact}] ${v.id} (${v.count}): ${v.help}; ${v.nodes.join(' | ')}`);
    ok(bad.length === 0, `${screen}, ${theme}: no serious or critical problems${bad.length ? ` (${bad.map((v) => v.id).join(', ')})` : ''}`);
    // Every button that shows is at least 24 x 24 px (WCAG 2.5.8).
    const small = await win.evaluate(() => [...document.querySelectorAll('button, [role="button"]')]
      .filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden')
      .map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && (r.width < 23.5 || r.height < 23.5))
      .map(({ b, r }) => `${(b.textContent || b.getAttribute('aria-label') || b.id || '?').trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`));
    ok(small.length === 0, `${screen}, ${theme}: buttons are 24 px or more${small.length ? ` (${small.slice(0, 8).join('; ')})` : ''}`);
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

  // Keyboard and screen-reader behaviour axe can't see.
  await win.focus('#jobsBtn');
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend');
  ok(await win.evaluate(() => { const d = document.querySelector('#dlg'); return d.getAttribute('role') === 'dialog' && d.getAttribute('aria-modal') === 'true' && document.getElementById(d.getAttribute('aria-labelledby')).textContent === 'Settings'; }), 'a dialog is a labelled modal dialog');
  ok(await win.waitForFunction(() => document.querySelector('#dlg').contains(document.activeElement), null, { timeout: 3000 }).then(() => true, () => false), 'the focus goes into the dialog');
  let escaped = 0;
  for (let i = 0; i < 80; i++) { await win.keyboard.press(i % 2 ? 'Shift+Tab' : 'Tab'); if (i % 7 === 0) await win.keyboard.press('Tab'); if (!await win.evaluate(() => document.querySelector('#dlg').contains(document.activeElement))) escaped++; }
  for (let i = 0; i < 60; i++) { await win.keyboard.press('Tab'); if (!await win.evaluate(() => document.querySelector('#dlg').contains(document.activeElement))) escaped++; }
  ok(escaped === 0, `Tab and Shift+Tab stay inside the dialog (${escaped} escapes)`);
  await win.keyboard.press('Escape');
  ok(await win.waitForFunction(() => document.activeElement && document.activeElement.id === 'jobsBtn', null, { timeout: 3000 }).then(() => true, () => false), 'closing gives the focus back to what had it');
  ok(await win.evaluate(() => document.querySelectorAll('#grid .cell[tabindex="0"]').length) === 1, 'one post in the grid is in the Tab order');
  await win.evaluate(() => { document.activeElement.blur(); S.focusId = null; });
  await win.keyboard.press('ArrowRight');
  const cell = await win.evaluate(() => { const a = document.activeElement; return a && a.classList.contains('cell') ? [a.getAttribute('role'), a.getAttribute('aria-checked'), a.getAttribute('aria-label')] : null; });
  ok(!!cell && cell[0] === 'checkbox' && cell[1] === 'false' && /^Post #800\d, by ann, safe$/.test(cell[2]), `an arrow key moves the real focus to a post, named for screen readers (${cell})`);
  await win.keyboard.press('Space');
  ok(await win.evaluate(() => document.activeElement.getAttribute('aria-checked')) === 'true', 'Space selects it, and that shows as checked');
  await win.keyboard.press('Space');
  ok(await win.evaluate(() => document.querySelector('#toasts').getAttribute('aria-live')) === 'polite', 'notes are announced');
  await win.evaluate(() => toast('Couldn\'t do it: test', 'err'));
  ok(await win.waitForFunction(() => document.querySelector('#alerts').textContent === 'Couldn\'t do it: test', null, { timeout: 3000 }).then(() => true, () => false), 'errors are read out at once, from their own region');
  await win.evaluate(() => toast(h('span', {}, 'Moved. ', h('button', { class: 'toast-btn' }, 'Undo'))));
  await win.waitForTimeout(5500);
  ok(await win.locator('#toasts .toast.stays').count() === 1, 'a note with a button stays past the usual time');
  await win.click('#toasts .toast.stays .toast-x');
  ok(await win.locator('#toasts .toast.stays').count() === 0, 'and closes with its × button');

  // Text at 150%: nothing serious, and screenshots to look at.
  // Electron's own capture: Playwright's crops a zoomed window.
  const shot = async (/** @type {string} */ name) => fs.writeFileSync(path.join(OUT, name), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')), 'base64'));
  // Through Settings, as a person would: the app keeps at least 900 px of room, so it may zoom less.
  await win.evaluate(async () => applySettings(await e6.settings.set({ textScale: 150 })));
  await win.waitForFunction(() => visiblePosts().length === 4, null, { timeout: 20000 });
  ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()) > 1.2, 'the window zooms for 150% text');
  await check('grid at 150%', 'light');
  await shot('a11y-150-grid.png');
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend');
  // From the top, as it opens: axe misjudges buttons scrolled out of view above the box.
  await win.evaluate(() => { for (const el of document.querySelectorAll('#dlg, #dlg *')) if (el.scrollTop) el.scrollTop = 0; });
  await check('Settings at 150%', 'light');
  await shot('a11y-150-settings.png');
  await win.evaluate(() => Dialogs.close());
  await win.evaluate(async () => applySettings(await e6.settings.set({ textScale: 100 })));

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
