// Slideshow and PIN lock. Mocked e621.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT, ready } = require('./common');
// Electron can keep a window out of screen capture on Windows and macOS only.
const CAPTURE = process.platform !== 'linux';
// isContentProtected() can't be read on Linux, so every platform also records the calls the app makes.
const spyProtection = (app) => app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0];
  const orig = w.setContentProtection.bind(w);
  globalThis.__cp = [];
  w.setContentProtection = (v) => { globalThis.__cp.push(v); return orig(v); };
});
const protectionCalls = (app) => app.evaluate(() => globalThis.__cp);
const T = path.join(OUT, 'lk1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const P = path.join(T, 'profile');
fs.mkdirSync(P, { recursive: true });
fs.writeFileSync(path.join(P, 'settings.json'), JSON.stringify({ firstRun: false, postsPerPage: 20, blacklist: 'gore', slideInterval: 2 }));

async function launch() {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: P } });
  await app.evaluate(() => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const post = (id) => ({ id, rating: 's', tags: { general: id === 4003 ? ['gore'] : ['wolf'] }, score: { total: 1 }, fav_count: 0,
      file: { md5: 'b'.repeat(28) + String(id), ext: id === 4005 ? 'swf' : 'png', size: 10, width: 10, height: 10, url: `https://static1.e621.net/data/bb/bb/${id}.png` },
      preview: { url: `https://static1.e621.net/data/preview/bb/bb/${id}.png` }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.hostname.startsWith('static')) return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
      if (u.pathname === '/posts.json') {
        const page = u.searchParams.get('page');
        if (page && page !== '1') return new Response(JSON.stringify({ posts: [] }), { status: 200 });
        return new Response(JSON.stringify({ posts: [4001, 4002, 4003, 4004, 4005, 4006].map(post) }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  return { app, win };
}
const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

(async () => {
  let { app, win } = await launch();
  await win.waitForSelector('#grid .cell[data-id="4001"]');
  const count = () => win.textContent('#ssCount');

  // ---- slideshow
  await win.keyboard.press('p');
  await win.waitForSelector('#slideshow');
  ok(/^1 of 4 · #4001/.test(await count()), `starts on the grid, skipping blacklisted and Flash posts (${await count()})`);
  ok(await win.locator('#ssStage img').count() === 1, 'shows the picture');
  ok(await until(async () => /^2 of 4/.test(await count()), 4000), 'waited for the page (lock:58)');
  ok(/^2 of 4 · #4002/.test(await count()), 'moves on after the interval (2 s here)');
  await win.keyboard.press('Space');
  ok(/paused/.test(await count()), 'Space pauses');
  await win.waitForTimeout(2600);
  ok(/^2 of 4/.test(await count()), 'stays while paused');
  await win.keyboard.press('ArrowRight');
  ok(/^3 of 4 · #4004/.test(await count()), '→ next');
  await win.keyboard.press('ArrowLeft'); await win.keyboard.press('ArrowLeft'); await win.keyboard.press('ArrowLeft');
  ok(/^4 of 4 · #4006/.test(await count()), '← goes round to the end');
  await win.waitForTimeout(1200);
  ok(await win.evaluate(() => Viewed.has(4006)), 'a post shown for a second counts as viewed');
  await win.keyboard.press('Escape');
  ok(await win.locator('#slideshow').count() === 0, 'Esc closes');
  // one selected: the whole grid, from that post
  await win.evaluate(() => { S.selected = new Set([4004]); });
  await win.click('#ssStart');
  ok(/^3 of 4 · #4004/.test(await count()), `one post selected: the grid, starting there (${await count()})`);
  await win.keyboard.press('Escape');
  // selection; loop off
  await win.evaluate(async () => { S.selected = new Set([4002, 4006]); applySettings(await e6.settings.set({ slideLoop: false })); });
  await win.click('#ssStart');
  ok(/^1 of 2 · #4002/.test(await count()), 'with a selection: only the selected posts');
  ok(await until(async () => /End of the slideshow/.test(await win.textContent('#toasts')), 7000), 'waited for the page (lock:81)');
  ok(/^2 of 2/.test(await count()) && /End of the slideshow/.test(await win.textContent('#toasts')), 'loop off: stops at the end');
  await win.keyboard.press('ArrowRight');
  ok(/^2 of 2/.test(await count()) && /last post/.test(await win.textContent('#toasts')), 'loop off: → stops at the end');
  await win.click('#slideshow button:has-text("✕")');
  // from the viewer
  await win.evaluate(() => { S.selected = new Set(); openViewer(4004); });
  await win.keyboard.press('p');
  ok(/^3 of 4 · #4004/.test(await count()) && await win.locator('#viewer.hidden').count() === 1, 'from the viewer: starts at its post');
  ok(await win.evaluate(() => S.settings.slideInterval) === 2, 'interval kept from settings');
  await win.selectOption('#slideshow select', '10');
  ok(await win.evaluate(async () => (await e6.settings.get()).slideInterval) === 10, 'interval change is saved');
  await win.keyboard.press('Escape');

  // ---- PIN lock
  ok(await win.evaluate(async () => { try { await e6.settings.set({ pinHash: 'a'.repeat(64), pinSalt: 'b'.repeat(32) }); const s = await e6.settings.get(); return !('pinHash' in s) && !('pinSalt' in s); } catch { return false; } }), 'the window can neither set nor see the PIN hash');
  ok(await win.evaluate(async () => { try { await e6.lock.setPin('', '12'); return false; } catch (e) { return /4 to 8 digits/.test(e.message); } }), 'a PIN is 4 to 8 digits');
  await win.evaluate(() => e6.lock.setPin('', '2468'));
  const sj = JSON.parse(fs.readFileSync(path.join(P, 'settings.json'), 'utf8'));
  ok(/^[0-9a-f]{64}$/.test(sj.pinHash) && /^[0-9a-f]{32}$/.test(sj.pinSalt) && !JSON.stringify(sj).includes('2468'), 'stored as a salted hash, never the PIN');
  ok(await win.evaluate(async () => { try { await e6.lock.setPin('', '1357'); return false; } catch (e) { return /current PIN/.test(e.message); } }), 'changing needs the current PIN');
  await win.evaluate(() => e6.lock.setPin('2468', '2468')); // the right one clears the count
  // panic lock, with a dialog open: it stays open
  await win.evaluate(() => { openViewer(4001); Dialogs.open('settings'); });
  await win.waitForSelector('#dlg legend:has-text("PIN lock")');
  await spyProtection(app);
  await win.keyboard.press('Control+Shift+L');
  await win.waitForSelector('#lockScreen');
  ok(await win.locator('#viewer').isHidden() || await win.evaluate(() => getComputedStyle(document.querySelector('#viewer')).visibility === 'hidden'), 'the app is hidden');
  ok(await win.evaluate(() => [...document.querySelectorAll('img[src], video[src]')].filter((e) => !document.querySelector('#lockScreen').contains(e)).length) === 0, 'every picture is unloaded');
  ok(await win.evaluate(async () => { try { await e6.settings.get(); return false; } catch (e) { return e.status === 423; } }), 'calls to the app are refused while locked');
  ok(await win.evaluate(async () => (await fetch('e6media://cdn/data/bb/bb/4001.png').catch(() => ({ status: 'err' }))).status) !== 200, 'media isn\'t served while locked');
  ok(await win.title() === 'F-e6-tch', 'plain title');
  ok(/Locked\. Enter your PIN/.test(await win.textContent('#lockScreen')), 'the lock screen says it\'s locked');
  ok(await win.evaluate(async () => { try { await e6.lock.setPin('2468', '1111'); return false; } catch (e) { return e.status === 423 || /locked/i.test(e.message); } }), 'no PIN change while locked');
  ok(JSON.stringify(await protectionCalls(app)) === '[true]', `locking asks for protection from screen capture (${JSON.stringify(await protectionCalls(app))})`);
  if (CAPTURE) ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isContentProtected()), 'protected from screen capture');
  await win.keyboard.press('p'); await win.keyboard.press('Escape');
  ok(await win.locator('#lockScreen').count() === 1 && await win.locator('#slideshow').count() === 0, 'other keys do nothing while locked');
  // wrong PINs
  const tryPin = async (pin) => { await win.fill('#lockScreen input', pin); await win.press('#lockScreen input', 'Enter'); await win.waitForTimeout(400); return win.textContent('.lock-msg'); };
  ok(/isn't right\. 4 more tries/.test(await tryPin('1111')), 'wrong PIN: says how many tries are left');
  ok(await win.locator('#dlg legend:has-text("PIN lock")').count() === 1, `the open dialog is still there behind the lock (${(await win.textContent('#dlg').catch(() => 'none')).slice(0, 80)})`);
  for (let i = 0; i < 3; i++) await tryPin('1111');
  const m5 = await tryPin('1111');
  ok(/Wait \d s/.test(m5) && await win.locator('#lockScreen input').isDisabled(), `5th wrong PIN: wait 5 s (${m5})`);
  ok((await win.evaluate(() => e6.lock.unlock('2468'))).ok === false, 'even the right PIN waits');
  await win.waitForTimeout(5300);
  const m6 = await tryPin('1111');
  ok(/Wait (29|30) s/.test(m6), `6th: 30 s (${m6})`);
  const saved = JSON.parse(fs.readFileSync(path.join(P, 'settings.json'), 'utf8'));
  ok(saved.pinFails === 6 && saved.pinWaitUntil > Date.now(), 'tries are remembered across restarts');
  await app.close();

  // ---- start locked; the wait carries over
  ({ app, win } = await launch());
  await win.waitForSelector('#lockScreen');
  ok(/Wait/.test(await win.textContent('.lock-msg')), 'starts locked, still waiting');
  ok(await win.locator('#grid .cell').count() === 0, 'nothing loaded behind the lock');
  if (CAPTURE) ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isContentProtected()), 'protected from the start');
  // skip the wait for the test
  await app.close();
  const sj2 = JSON.parse(fs.readFileSync(path.join(P, 'settings.json'), 'utf8'));
  sj2.pinWaitUntil = 0; sj2.pinFails = 0;
  fs.writeFileSync(path.join(P, 'settings.json'), JSON.stringify(sj2));
  ({ app, win } = await launch());
  await win.waitForSelector('#lockScreen');
  const par = await win.evaluate(() => Promise.all(Array.from({ length: 8 }, () => e6.lock.unlock('1111'))));
  ok(par.filter((r) => r.waitMs > 0).length >= 3 && par.every((r) => !r.ok), 'tries sent all at once still count, and wait');
  ok((await win.evaluate(() => e6.lock.unlock('2468'))).ok === false, 'the right PIN waits too');
  await app.close();
  const sj3 = JSON.parse(fs.readFileSync(path.join(P, 'settings.json'), 'utf8'));
  sj3.pinWaitUntil = 0; sj3.pinFails = 0;
  fs.writeFileSync(path.join(P, 'settings.json'), JSON.stringify(sj3));
  ({ app, win } = await launch());
  await win.waitForSelector('#lockScreen');
  await spyProtection(app);
  await win.fill('#lockScreen input', '2468');
  await win.press('#lockScreen input', 'Enter');
  await win.waitForSelector('#grid .cell[data-id="4001"]');
  ok(await win.locator('#lockScreen').count() === 0, 'the right PIN unlocks, and the app loads');
  ok((await protectionCalls(app)).at(-1) === false, 'unlocking lifts the protection');
  if (CAPTURE) ok(!(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isContentProtected())), 'capture allowed again');
  // unlock puts pictures back
  await win.keyboard.press('Control+Shift+L');
  await win.waitForSelector('#lockScreen');
  await win.fill('#lockScreen input', '2468'); await win.press('#lockScreen input', 'Enter');
  await win.waitForTimeout(400);
  ok(await win.locator('#grid .cell[data-id="4001"] img[src]').count() === 1, 'pictures come back after unlocking');
  // idle
  await win.evaluate(async () => applySettings(await e6.settings.set({ lockIdleMin: 5 })));
  await app.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleTime = () => 301; });
  ok(await until(async () => (await win.locator('#lockScreen').count()) === 1, 17000), 'locks after the idle time');
  await app.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleTime = () => 0; });
  await win.fill('#lockScreen input', '2468'); await win.press('#lockScreen input', 'Enter');
  await win.waitForTimeout(400);
  // backups never carry or remove the PIN
  const bk = path.join(T, 'b.json');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, bk);
  await win.evaluate(() => e6.backup.save({}));
  ok(!/pinHash|pinSalt|pinFails/.test(fs.readFileSync(bk, 'utf8')), 'no PIN in a backup');
  const sm = await win.evaluate(() => e6.backup.open());
  await win.evaluate((t) => e6.backup.restore(t, { mode: 'replace' }), sm.token);
  ok((await win.evaluate(() => e6.lock.status())).hasPin, 'Replace restore keeps the PIN');
  await win.evaluate(() => e6.backup.undo());
  ok((await win.evaluate(() => e6.lock.status())).hasPin, 'and so does Undo');
  // change and remove
  let lastErr = '';
  for (let i = 0; i < 5; i++) lastErr = await win.evaluate(async () => { try { await e6.lock.setPin('0000', '1357'); return 'changed'; } catch (e) { return e.message; } });
  ok(/wait/i.test(lastErr), `wrong current PINs count like unlocking (${lastErr})`);
  await win.waitForTimeout(5300);
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("PIN lock")');
  ok(/doesn't encrypt your folders/.test(await win.textContent('#dlg')), 'Settings says the lock doesn\'t encrypt');
  await win.click('#dlg button:has-text("Change or remove PIN")');
  await win.fill('#dlg input >> nth=0', '2468');
  await win.click('#dlg button:has-text("Remove PIN")');
  await win.waitForTimeout(300);
  ok(!(await win.evaluate(() => e6.lock.status())).hasPin, 'PIN removed');
  ok(await win.locator('#dlg legend:has-text("PIN lock")').count() === 1 && /No PIN set/.test(await win.textContent('#dlg')), 'back in Settings, with the new state');
  await win.keyboard.press('Escape');
  // no PIN: Ctrl+Shift+L covers, a click opens
  await win.keyboard.press('Control+Shift+L');
  await win.waitForSelector('#lockScreen');
  await win.screenshot({ path: path.join(OUT, 'lock.png') });
  await win.click('#lockScreen button:has-text("Unlock")');
  await win.waitForTimeout(300);
  ok(await win.locator('#lockScreen').count() === 0, 'without a PIN the cover opens with a click');

  // ---- Forgot PIN: the saved API key removes the PIN only; without it, sign out too
  await app.evaluate(({ app: a }) => { globalThis.__restarts = 0; globalThis.__quit = a.quit; a.relaunch = () => { globalThis.__restarts++; }; a.quit = () => {}; });
  const KEY = 'AbCdEfGhIjKlMnOpQrStUvWx';
  await win.evaluate((k) => e6.settings.set({ username: 'tester', apiKey: k }), KEY);
  await win.evaluate(() => e6.search.setHistory([{ state: { tags: { wolf: 'on' } }, at: Date.now() }]));
  await win.evaluate(() => e6.viewed.mark([4001]));
  await win.evaluate(() => e6.lock.setPin('', '2468'));
  await win.keyboard.press('Control+Shift+L');
  await win.waitForSelector('#lockScreen');
  await win.click('#lockScreen button:has-text("Forgot PIN?")');
  await win.waitForSelector('#lockScreen .lock-key');
  await win.fill('#lockScreen .lock-key', 'wrongwrongwrongwrongwrong');
  await win.press('#lockScreen .lock-key', 'Enter');
  ok(await until(async () => /isn't the saved API key/.test(await win.textContent('#lockScreen')), 5000), 'waited for the page (lock:223)');
  ok(/isn't the saved API key/.test(await win.textContent('#lockScreen')) && (await win.evaluate(() => e6.lock.status())).hasPin, 'a wrong key: the PIN stays');
  await win.fill('#lockScreen .lock-key', KEY);
  await win.press('#lockScreen .lock-key', 'Enter');
  ok(await until(async () => app.evaluate(() => globalThis.__restarts === 1), 3000), 'the right key: the app restarts');
  const afterKey = JSON.parse(fs.readFileSync(path.join(P, 'settings.json'), 'utf8'));
  ok(!afterKey.pinHash && afterKey.username === 'tester' && afterKey.searchHistory.length === 1, 'the key removes the PIN and nothing else');
  // No real restart in the test: start again, with a PIN, and lock.
  await app.evaluate(({ app: a }) => { a.quit = globalThis.__quit; });
  await app.close();
  ({ app, win } = await launch());
  await ready(win);
  await win.evaluate(() => e6.lock.setPin('', '2468'));
  await win.keyboard.press('Control+Shift+L');
  await win.waitForSelector('#lockScreen');
  await app.evaluate(({ app: a }) => { globalThis.__restarts = 0; globalThis.__quit = a.quit; a.relaunch = () => { globalThis.__restarts++; }; a.quit = () => {}; });
  await win.click('#lockScreen button:has-text("Forgot PIN?")');
  await win.click('#lockScreen button:has-text("Sign out and remove the PIN")');
  ok(/saved searches, follows and other settings stay/.test(await win.textContent('#lockScreen')), 'asks first, on the lock screen');
  await win.click('#lockScreen button:has-text("Keep it")');
  ok(await win.locator('#lockScreen .lock-confirm').count() === 0 && (await win.evaluate(() => e6.lock.status())).hasPin, 'Keep it: nothing changes');
  await win.click('#lockScreen button:has-text("Sign out and remove the PIN")');
  await win.click('#lockScreen .lock-confirm button:has-text("Yes, sign out")');
  ok(await until(async () => app.evaluate(() => globalThis.__restarts === 1), 3000), 'Sign out and remove: the app restarts');
  const afterReset = JSON.parse(fs.readFileSync(path.join(P, 'settings.json'), 'utf8'));
  ok(!afterReset.pinHash && !afterReset.username && !afterReset.apiKey && !afterReset.apiKeyEnc && afterReset.searchHistory.length === 0, 'sign-in, PIN and search history gone');
  const vf = fs.readdirSync(P).find((f) => /viewed/i.test(f));
  ok(!vf || !fs.readFileSync(path.join(P, vf), 'utf8').includes('4001'), `viewed list cleared (${vf})`);
  ok(await win.evaluate(async () => { try { await e6.lock.forgotKey('x'); return false; } catch { return true; } }), 'no saved key: the key way is refused');
  await app.evaluate(({ app: a }) => { a.quit = globalThis.__quit; });
  await app.close();
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
