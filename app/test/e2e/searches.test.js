// Saved searches, history, undo/redo, export/import. e621 mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'st1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (win, fn, arg, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await win.evaluate(fn, arg)) return true; await new Promise((r) => setTimeout(r, 150)); } console.log('timed out: ' + fn); return false; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40 }));
const EXPORT = path.join(T, 'out.json');

async function launch() {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ dialog }, out) => {
    globalThis.__q = [];
    const post = (id) => ({ id, rating: 's', tags: { general: ['g', 'wolf', 'fox'], artist: ['a'] }, score: { total: 1 }, fav_count: 0, file: { md5: 'x', ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      // Every tag exists (tag-entry checks have their own test).
      if (u.pathname === '/tags.json' && u.searchParams.get('search[name]')) return new Response(JSON.stringify(u.searchParams.get('search[name]').split(',').map((n) => ({ name: n, category: 0, post_count: 100, related_tags: '' }))), { status: 200 });
      if (u.pathname === '/posts.json') { globalThis.__q.push(u.searchParams.get('tags') || ''); const page = u.searchParams.get('page'); return new Response(JSON.stringify({ posts: page && page !== '1' ? [] : Array.from({ length: 10 }, (_, i) => post(5000 - i)) }), { status: 200 }); }
      return new Response('[]', { status: 200 });
    };
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__openFile || out] });
  }, EXPORT);
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid .cell');
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
  return { app, win };
}
const q = (win) => win.evaluate(() => queryString());

(async () => {
  let { app, win } = await launch();
  // Build a search in the sidebar: wolf on, fox excluded, safe only.
  await win.fill('#tagInput', 'wolf -fox');
  await win.press('#tagInput', 'Enter');
  await win.waitForFunction(() => S.tagStates.size > 0 && !document.querySelector('#tagInput').value);
  await win.waitForTimeout(400);
  await win.click('#ratings input[data-r="e"]');
  await win.click('#ratings input[data-r="q"]');
  await win.click('#groupBtns button[data-g="artist"]');
  await win.waitForTimeout(600);
  const query = await q(win);
  ok(query === 'wolf -fox rating:s', `search built (${query})`);
  await win.evaluate(() => document.activeElement.blur());

  // Undo / redo
  await win.keyboard.press('Control+z');
  ok(await q(win) === 'wolf -fox rating:s' && await win.evaluate(() => S.groupBy) === null, 'Ctrl+Z undoes the last change (the grouping)');
  await win.keyboard.press('Control+z');
  ok(await q(win) === 'wolf -fox -rating:e', `again: the last rating click (${await q(win)})`);
  await win.keyboard.press('Control+y');
  await win.keyboard.press('Control+Shift+z');
  ok(await q(win) === 'wolf -fox rating:s', `Ctrl+Y and Ctrl+Shift+Z redo (${await q(win)})`);
  await win.focus('#tagInput');
  await win.keyboard.press('Control+z');
  ok(await q(win) === 'wolf -fox rating:s', 'Ctrl+Z in a text field is left to the field');
  await win.evaluate(() => document.activeElement.blur());

  // Save it
  await win.click('text=Save search');
  await win.waitForSelector('#dlg input');
  await win.fill('#dlg input', '');
  await win.click('#dlg .btns button.accent');
  ok(await win.isVisible('text=Give it a name.'), 'an empty name is refused');
  await win.fill('#dlg input', 'Wolves safe');
  await win.click('#dlg .btns button.accent');
  await win.waitForSelector('.preset');
  ok((await win.locator('.preset .nm').allTextContents()).join() === 'Wolves safe', 'listed under Saved searches');
  // A second one, from a pool lookup with no tags
  await win.evaluate(() => setSource({ type: 'pool', id: 77, name: 'P' }));
  await win.waitForTimeout(400);
  await win.click('#activeSection >> text=Save search');
  await win.fill('#dlg input', 'wolves SAFE');
  await win.click('#dlg .btns button.accent');
  ok(await win.isVisible('text=already a saved search'), 'names are unique, ignoring case');
  await win.fill('#dlg input', 'Pool 77');
  await win.click('#dlg .btns button.accent');
  await win.waitForTimeout(300);
  ok((await win.locator('.preset .nm').allTextContents()).join() === 'Wolves safe,Pool 77', 'second preset saved');

  // Apply the first
  await win.click('.preset .nm >> text=Wolves safe');
  await win.waitForTimeout(500);
  ok(await q(win) === query && await win.evaluate(() => S.groupBy) === 'artist', `applying restores query and grouping (${await q(win)})`);

  // History
  await win.waitForTimeout(1800);
  await win.click('#historyBtn');
  const hist = await win.locator('.popover .hist').allTextContents();
  ok(hist.length >= 2 && /wolf/.test(hist[0]), `history lists recent searches (${hist.length}: ${hist[0]})`);
  await win.keyboard.press('Escape');
  ok(!(await win.locator('.popover').count()), 'Esc closes the history list');

  // Reorder by drag
  await win.locator('.preset').nth(1).dragTo(win.locator('.preset').nth(0));
  await win.waitForTimeout(300);
  ok((await win.locator('.preset .nm').allTextContents()).join() === 'Pool 77,Wolves safe', 'drag reorders');

  // Export
  const exp = await win.evaluate(() => Searches.exportPresets());
  await win.waitForTimeout(500);
  const out = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
  ok(out.kind === 'searches' && out.presets.length === 2, 'exported to JSON');

  // Main refuses bad presets
  const bad = await win.evaluate(async () => (await e6.settings.set({ presets: [...S.settings.presets, { name: 'bad pool', state: { lookup: { kind: 'pool', value: 'abc' }, on: [], exclude: [], any: [], ratings: ['s'], order: null, groupBy: null } }, { name: 'bad lib', state: { lookup: { kind: 'library', value: 'Pool/../x' }, on: [], exclude: [], any: [], ratings: ['s'], order: null, groupBy: null } }, { name: 'ctl\u0007name', state: { lookup: null, on: ['cat'], exclude: [], any: [], ratings: ['s'], order: null, groupBy: null } }] })).presets.map((p) => p.name));
  ok(bad.join() === 'Pool 77,Wolves safe,ctlname', `bad lookups dropped, control characters stripped (${bad})`);

  // Restart: presets survive with the identical query
  await app.close();
  ({ app, win } = await launch());
  ok((await win.locator('.preset .nm').allTextContents()).join() === 'Pool 77,Wolves safe,ctlname', 'presets survive a restart');
  ok((await win.evaluate(() => S.settings.searchHistory.length)) >= 2, 'history (held back in main) was written on quit');
  // Keyboard reorder
  await win.focus('.preset .nm >> text=Wolves safe');
  await win.keyboard.press('Alt+ArrowUp');
  await win.waitForTimeout(300);
  ok((await win.locator('.preset .nm').allTextContents()).join() === 'Wolves safe,Pool 77,ctlname', 'Alt+Up moves a saved search');
  ok(await win.evaluate(() => document.activeElement.textContent) === 'Wolves safe', 'and keeps the focus on it');
  await win.evaluate(() => e6.cache.clear());
  await win.click('.preset .nm >> text=Wolves safe');
  await win.waitForTimeout(600);
  ok(await q(win) === query, `identical query after restart (${await q(win)})`);
  ok((await app.evaluate(() => globalThis.__q)).some((x) => x.includes('wolf -fox rating:s')), 'and that query went to e621');

  // Import: the same file again; names get a number
  await win.evaluate(() => Searches.importPresets());
  await win.waitForTimeout(600);
  const names = await win.locator('.preset .nm').allTextContents();
  ok(names.includes('Pool 77 (2)') && names.includes('Wolves safe (2)'), `import adds with numbered names (${names})`);
  // Import junk
  const junk = path.join(T, 'junk.json');
  fs.writeFileSync(junk, JSON.stringify({ presets: [{ name: 'x', state: { lookup: { kind: 'fav', value: 'a b' } } }, 5, null] }));
  await app.evaluate((_e, f) => { globalThis.__openFile = f; }, junk);
  await win.evaluate(() => Searches.importPresets());
  await win.waitForTimeout(500);
  ok((await win.locator('.preset .nm').allTextContents()).length === names.length, 'invalid presets in a file are skipped');
  ok(await win.isVisible('text=skipped'), 'and it says so');

  // Rename and delete with undo
  await win.locator('.preset', { hasText: 'ctlname' }).hover();
  await win.locator('.preset', { hasText: 'ctlname' }).locator('button[title="Rename"]').click();
  await win.fill('#dlg input', 'Cats');
  await win.press('#dlg input', 'Enter');
  await win.waitForTimeout(300);
  ok((await win.locator('.preset .nm').allTextContents()).includes('Cats'), 'rename');
  await win.locator('.preset', { hasText: 'Cats' }).hover();
  await win.locator('.preset', { hasText: 'Cats' }).locator('button[title="Delete"]').click();
  await win.waitForTimeout(300);
  ok(!(await win.locator('.preset .nm').allTextContents()).includes('Cats'), 'delete');
  await win.click('.toast >> text=Undo');
  await win.waitForTimeout(400);
  ok((await win.locator('.preset .nm').allTextContents()).includes('Cats'), 'delete can be undone');
  await win.locator('.preset').first().hover();
  await win.click('#historyBtn');
  await win.screenshot({ path: path.join(OUT, 'searches.png') });
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
