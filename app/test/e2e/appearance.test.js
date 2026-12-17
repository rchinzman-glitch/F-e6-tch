// Appearance: dark by default, light and font from Settings, text size as the window's
// zoom, bad values fall back, and the lock screen gets the theme too. Mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'look1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ theme: 'purple', font: 'comic', textScale: 333 }));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(() => { globalThis.fetch = async () => new Response(JSON.stringify({ posts: [] }), { status: 200 }); });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  const until = async (f, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  const attr = (n) => win.evaluate((k) => document.documentElement.dataset[k], n);

  ok(await until(async () => await attr('theme') === 'dark'), 'unknown theme falls back to dark');
  ok(await attr('font') === 'cascadia', 'unknown font falls back to Cascadia');
  const s = await win.evaluate(() => e6.settings.get());
  ok(s.theme === 'dark' && s.font === 'cascadia' && s.textScale === 100, `settings normalized (${s.theme}, ${s.font}, ${s.textScale})`);
  const bg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor);
  ok(bg === 'rgb(14, 17, 23)', `dark background (${bg})`);
  const fam = await win.evaluate(() => getComputedStyle(document.body).fontFamily);
  ok(/F6 Cascadia/.test(fam), `Cascadia is the UI font (${fam})`);
  ok(await win.evaluate(async () => { await document.fonts.ready; return document.fonts.check('13px "F6 Cascadia"'); }), 'the bundled font loads');

  // Settings → Appearance
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("Appearance")');
  const sels = win.locator('#dlg fieldset').first().locator('select');
  ok(await sels.count() === 3, 'Appearance has theme, font and size');
  await sels.nth(0).selectOption('light');
  await sels.nth(1).selectOption('dyslexic');
  ok(await attr('theme') === 'light' && await attr('font') === 'dyslexic', 'theme and font preview as they are picked');
  await win.keyboard.press('Escape');
  ok(await until(async () => await attr('theme') === 'dark' && await attr('font') === 'cascadia'), 'closing without saving puts them back');
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("Appearance")');
  await sels.nth(0).selectOption('light');
  await sels.nth(1).selectOption('dyslexic');
  await sels.nth(2).selectOption('125');
  const z0 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  ok(Math.abs(z0 - 1) < 0.001, 'size waits for Save');
  await win.click('#dlg button:has-text("Save settings")');
  ok(await until(async () => await attr('theme') === 'light'), 'Save switches to the light theme');
  ok(await attr('font') === 'dyslexic', 'and to OpenDyslexic');
  const bg2 = await win.evaluate(() => getComputedStyle(document.body).backgroundColor);
  ok(bg2 === 'rgb(238, 241, 246)', `light background (${bg2})`);
  ok(/F6 OpenDyslexic/.test(await win.evaluate(() => getComputedStyle(document.body).fontFamily)), 'OpenDyslexic is the UI font');
  const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  ok(Math.abs(zoom - 1.25) < 0.001, `text size 125% zooms the window (${zoom})`);
  ok(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource) === 'light', 'native parts (frame, dialogs) follow');
  // 150% in a 1000 px window would leave 667 CSS px: it gives way to keep 900
  await win.evaluate(() => e6.settings.set({ textScale: 150 }));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 700));
  await win.waitForTimeout(500);
  const z2 = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return [w.webContents.getZoomFactor(), w.getContentSize()[0]]; });
  ok(Math.abs(z2[0] - z2[1] / 900) < 0.01 && z2[0] < 1.5, `a big text size gives way in a narrow window (${z2[0].toFixed(3)} at ${z2[1]} px)`);
  const th1 = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  await win.evaluate(() => e6.settings.appearance());
  ok(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource) === th1, 'asking for the look changes nothing native');

  // Same as my system: follows nativeTheme
  await win.evaluate(() => e6.settings.set({ theme: 'system' }));
  const sys = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors);
  ok(await until(async () => await attr('theme') === (sys ? 'dark' : 'light')), `system theme follows the OS (${sys ? 'dark' : 'light'})`);

  // The lock screen asks for the look while locked
  await win.evaluate(() => e6.settings.set({ theme: 'light' }));
  await win.evaluate(() => e6.lock.setPin('', '2468'));
  await win.evaluate(() => e6.lock.lock());
  await win.waitForTimeout(300);
  const look = await win.evaluate(() => e6.settings.appearance().then((a) => a.dark, (e) => 'refused: ' + e.message));
  ok(look === false, `appearance is answered while locked (${look})`);
  const blocked = await win.evaluate(() => e6.settings.get().then(() => 'answered', () => 'refused'));
  ok(blocked === 'refused', 'other settings are still refused while locked');

  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
