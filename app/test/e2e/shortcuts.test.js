// Keyboard: grid navigation, viewer, save, cheat sheet, rebinding. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'kt1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => {
    const post = (id) => ({ id, rating: 's', tags: { general: ['g'] }, score: { total: 1 }, fav_count: 0, file: { md5: 'x', ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/posts.json') { const page = u.searchParams.get('page'); return new Response(JSON.stringify({ posts: page && page !== '1' ? [] : Array.from({ length: 40 }, (_, i) => post(5000 - i)) }), { status: 200 }); }
      return new Response('[]', { status: 200 });
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid .cell');
  if (await win.locator('#dlg h2').count()) { await win.keyboard.press('Escape'); }
  await win.waitForTimeout(300);
  const focus = () => win.evaluate(() => { const c = document.querySelector('#grid .cell.focus'); return c ? Number(c.dataset.id) : null; });
  const cols = await win.evaluate(() => { const cs = [...document.querySelectorAll('#grid .cell')]; const t = cs[0].getBoundingClientRect().top; return cs.filter((c) => Math.abs(c.getBoundingClientRect().top - t) < 2).length; });

  await win.locator('#gridWrap').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await win.keyboard.press('ArrowRight');
  ok(await focus() === 5000, `first arrow puts the ring on the first post (${await focus()})`);
  await win.keyboard.press('ArrowRight');
  ok(await focus() === 4999, 'Right moves one');
  await win.keyboard.press('ArrowDown');
  ok(await focus() === 4999 - cols, `Down moves one row (${cols} columns)`);
  await win.keyboard.press('Home');
  ok(await focus() === 5000, 'Home goes to the first');
  await win.keyboard.press('End');
  ok(await focus() === 4961, 'End goes to the last loaded');
  await win.keyboard.press('Home');
  await win.keyboard.press('Space');
  await win.keyboard.press('Shift+ArrowRight');
  await win.keyboard.press('Shift+ArrowRight');
  ok(JSON.stringify(await win.evaluate(() => [...S.selected].sort())) === '[4998,4999,5000]', `Space and Shift+arrows select (${await win.evaluate(() => [...S.selected])})`);
  await win.keyboard.press('Escape');
  ok(await win.evaluate(() => S.selected.size) === 0, 'Esc clears the selection');
  await win.keyboard.press('/');
  ok(await win.evaluate(() => document.activeElement.id) === 'tagInput', '/ goes to Add a tag');
  await win.keyboard.type('sa');
  ok(await focus() === 4998 && await win.evaluate(() => !document.querySelector('#dlg h2')), 'typing in the box triggers nothing (S stays a letter)');
  await win.keyboard.press('Escape');
  await win.evaluate(() => document.activeElement.blur());

  // grid -> viewer -> save, keyboard only
  await win.keyboard.press('Enter');
  ok(await win.evaluate(() => !document.querySelector('#viewer').classList.contains('hidden')), 'Enter opens the viewer');
  ok(await win.evaluate(() => currentPost().id) === 4998, 'on the post in focus');
  await win.keyboard.press('ArrowRight');
  ok(await win.evaluate(() => currentPost().id) === 4997, '→ next post in the viewer');
  await win.keyboard.press('S');
  ok((await win.locator('#dlg h2').textContent().catch(() => '')).startsWith('Save 1 post'), 'S opens Save for this post');
  await win.keyboard.press('Escape');
  ok(await win.evaluate(() => document.querySelector('#modal').classList.contains('hidden')), 'Esc closes the dialog, not the viewer');
  ok(await win.evaluate(() => !document.querySelector('#viewer').classList.contains('hidden')), 'viewer still open');
  await win.keyboard.press('Escape');
  ok(await win.evaluate(() => document.querySelector('#viewer').classList.contains('hidden')), 'Esc closes the viewer');

  // cheat sheet
  await win.keyboard.press('?');
  ok((await win.locator('#dlg h2').textContent()) === 'Keyboard shortcuts', '? opens the cheat sheet');
  await win.screenshot({ path: path.join(OUT, 'keys-cheatsheet.png') });
  await win.keyboard.press('Escape');

  // Rebind Save to D: clashes with "Next post" first.
  await win.click('[data-open="settings"]');
  await win.waitForSelector('.keys-row');
  const rowOf = (label) => win.locator('.keys-row').filter({ has: win.locator('.keys-label', { hasText: label }) }).first();
  await rowOf('Save (the selection').locator('button', { hasText: 'Change' }).click();
  await win.keyboard.press('D');
  await win.waitForTimeout(300);
  ok((await win.locator('.toast').last().textContent()).includes('already "Next post"'), `clash refused: ${await win.locator('.toast').last().textContent()}`);
  await rowOf('Next post').locator('button', { hasText: 'Change' }).click();
  await win.keyboard.press('L');
  await win.waitForTimeout(300);
  await rowOf('Save (the selection').locator('button', { hasText: 'Change' }).click();
  await win.keyboard.press('D');
  await win.waitForTimeout(300);
  ok(JSON.stringify(await win.evaluate(() => S.settings.shortcuts)) === '{"viewer.next":["L"],"save":["D"]}', `stored overrides only (${JSON.stringify(await win.evaluate(() => S.settings.shortcuts))})`);
  await win.screenshot({ path: path.join(OUT, 'keys-settings.png') });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);
  ok(await win.evaluate(() => document.querySelector('#modal').classList.contains('hidden')), 'Esc closes Settings after recording');
  await win.keyboard.press('Home');
  await win.keyboard.press('S');
  ok(await win.evaluate(() => document.querySelector('#modal').classList.contains('hidden')), 'S no longer saves');
  await win.keyboard.press('D');
  ok((await win.locator('#dlg h2').textContent().catch(() => '')).startsWith('Save 1 post'), 'D saves in the grid');
  await win.keyboard.press('Escape');
  await win.keyboard.press('Enter');
  await win.keyboard.press('D');
  ok((await win.locator('#dlg h2').textContent().catch(() => '')).startsWith('Save 1 post'), 'D saves in the viewer');
  await win.keyboard.press('Escape');
  await win.keyboard.press('L');
  ok(await win.evaluate(() => currentPost().id) === 4999, 'L is now Next post');
  await win.keyboard.press('Escape');
  await win.keyboard.press('?');
  const sheet = await win.locator('#dlg').textContent();
  ok(/DSave/.test(sheet.replace(/\s+/g, '')), 'cheat sheet shows D for Save');
  ok(await win.locator('#dlg tr', { hasText: 'Save (the selection' }).first().locator('kbd').allTextContents().then((t) => t.join() === 'D'), 'Save row shows D');
  await win.keyboard.press('Escape');
  // Bad overrides from the window are cleaned.
  await win.evaluate(() => e6.settings.set({ shortcuts: { 'viewer.next': ['ArrowRight'], save: ['D', 'NotAKey', '<script>'], 'bad id!': ['A'] } }).then(applySettings));
  await win.evaluate(() => e6.settings.set({ shortcuts: { save: ['D', 'NotAKey', '<script>'], 'bad id!': ['A'] } }).then(applySettings));
  ok(JSON.stringify(await win.evaluate(() => S.settings.shortcuts)) === '{}', 'a key another action still uses is dropped (back to the default)');
  await win.evaluate(() => e6.settings.set({ shortcuts: { 'viewer.next': ['ArrowRight'], save: ['D', 'NotAKey', '<script>'], 'bad id!': ['A'] } }).then(applySettings));
  ok(JSON.stringify(await win.evaluate(() => S.settings.shortcuts)) === '{"viewer.next":["ArrowRight"],"save":["D"]}', `invalid keys and ids dropped (${JSON.stringify(await win.evaluate(() => S.settings.shortcuts))})`);
  await win.evaluate(() => e6.settings.set({ shortcuts: { save: ['Ä'], 'grid.findTag': [] } }).then(applySettings));
  ok(JSON.stringify(await win.evaluate(() => S.settings.shortcuts)) === '{"grid.findTag":[]}', `a key that can't be used leaves the defaults; [] unbinds (${JSON.stringify(await win.evaluate(() => S.settings.shortcuts))})`);
  await win.keyboard.press('/');
  ok(await win.evaluate(() => document.activeElement.id) !== 'tagInput', 'an unbound action does nothing');
  ok((await win.getAttribute('#vSave', 'title')) === 'Save this post offline (S)', `tooltips follow the bindings (${await win.getAttribute('#vSave', 'title')})`);
  // Enter on a focused button presses the button, not the grid's "open".
  await win.focus('#selAll');
  await win.keyboard.press('Enter');
  ok(await win.evaluate(() => document.querySelector('#viewer').classList.contains('hidden') && S.selected.size > 0), 'Enter on a focused button presses it and does not open the viewer');
  // Reset all, after a restart
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
