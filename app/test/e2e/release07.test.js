// 0.7 changes: the welcome note says where the key goes, Settings' section list and plain
// units, file addresses only from e621's file server, the status bar wording, and one
// window per profile (starting the app again leaves the first one in charge).
const { _electron } = require('playwright-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'release07');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

(async () => {
  const env = { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') };
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env });
  await app.evaluate(() => {
    globalThis.__media = [];
    const J = (v) => new Response(JSON.stringify(v), { status: 200 });
    // Post 1 is on e621's file server; post 2's addresses point somewhere else.
    const post = (id, host) => ({ id, rating: 's', tags: { general: ['wolf'] }, score: { total: 1 }, fav_count: 0, description: '', flags: {}, relationships: {}, pools: [],
      file: { md5: 'a'.repeat(31) + id, ext: 'png', size: 10, width: 10, height: 10, url: `https://${host}/data/aa/aa/${'a'.repeat(31) + id}.png` },
      preview: { url: `https://${host}/data/preview/${id}.jpg` }, sample: { url: `https://${host}/data/sample/${id}.jpg` } });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/posts.json') return J({ posts: [post(1, 'static1.e621.net'), post(2, 'evil.example')] });
      if (u.host !== 'e621.net') { globalThis.__media.push(u.host); return new Response('x', { status: 404 }); }
      return J([]);
    };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.waitForFunction(() => typeof S !== 'undefined' && S.settings);

  // A fresh profile gets the welcome dialog; its note matches how the key would be stored.
  await win.waitForSelector('#dlg h2:has-text("Welcome")');
  const storage = await win.evaluate(() => e6.app.info().then((i) => i.keyStorage));
  ok(await until(async () => {
    const t = await win.textContent('#dlg');
    return storage === 'none' ? /No keyring was found/.test(t) : /stored encrypted for your account\./.test(t) && !/only\./.test(t);
  }), `the welcome note says where the key goes (${storage})`);
  await win.click('#dlg button:has-text("Skip for now")');

  // Only e621's file server is used for files.
  await win.waitForFunction(() => S.posts && S.posts.length === 2);
  const urls = await win.evaluate(() => S.posts.map((p) => [p.id, p.fileUrl, p.previewUrl, p.sampleUrl]));
  ok(urls[0][1] && urls[0][1].startsWith('https://static1.e621.net/'), 'a file on e621\'s server keeps its address');
  ok(urls[1][1] === null && urls[1][2] === null && urls[1][3] === null, `addresses elsewhere are dropped (${JSON.stringify(urls[1])})`);
  await new Promise((r) => setTimeout(r, 1500));
  ok(!(await app.evaluate(() => globalThis.__media)).includes('evil.example'), 'and nothing is fetched from there');

  ok(await until(async () => /e621: ready/.test(await win.textContent('#stApi'))), 'the status bar says ready, not idle');

  // Settings: a list of its sections that jumps to each one, and plain units.
  await win.click('[data-open="settings"]');
  await win.waitForSelector('#dlg h2:has-text("Settings")');
  const names = await win.locator('#dlg nav.jump a').allTextContents();
  const sets = await win.locator('#dlg fieldset').count();
  ok(names.length === sets && names.includes('PIN lock') && names.includes('e621 account'), `one link per section (${names.length} of ${sets})`);
  await win.locator('#dlg nav.jump a', { hasText: 'PIN lock' }).click();
  const off = await win.evaluate(() => {
    const leg = [...document.querySelectorAll('#dlg fieldset legend')].find((l) => l.textContent === 'PIN lock');
    return Math.round(leg.closest('fieldset').getBoundingClientRect().top - document.querySelector('#dlg').getBoundingClientRect().top);
  });
  ok(off >= -5 && off < 120, `the link goes to its section (${off} px from the top)`);
  ok(await win.evaluate(() => document.querySelector('#dlg nav.jump').getBoundingClientRect().top >= document.querySelector('#dlg').getBoundingClientRect().top - 1), 'the list stays in view');
  const opts = await win.evaluate(() => [...document.querySelectorAll('#dlg select')].map((s) => s.selectedOptions[0]?.textContent));
  ok(opts.includes('1 s') && opts.includes('24 hours') && opts.includes('2 GB'), `waits, cache time and size in plain units (${opts.filter((o) => /s$|hours?$|B$/.test(o || '')).join(', ')})`);
  // A value from outside the list (an older version, a backup) is kept, not changed.
  await win.evaluate(() => e6.settings.set({ requestIntervalMs: 1500 }).then(applySettings));
  await win.keyboard.press('Escape');
  await win.click('[data-open="settings"]');
  await win.waitForSelector('#dlg nav.jump');
  ok(await win.evaluate(() => [...document.querySelectorAll('#dlg select')].some((s) => s.selectedOptions[0]?.textContent === '1.5 s')), 'an unusual wait is still shown and kept');
  await win.click('#dlg .btns button:has-text("Save")');
  ok(await until(() => win.evaluate(() => S.settings.requestIntervalMs === 1500)), 'and saving leaves it as it was');

  // A second start with the same profile hands over to this window and quits.
  const second = spawn(ELECTRON, [APP, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])], { env, stdio: 'ignore' });
  const code = await new Promise((r) => { const t = setTimeout(() => { second.kill(); r('still running'); }, 20000); second.on('exit', (c) => { clearTimeout(t); r(c); }); });
  ok(code === 0, `a second copy quits straight away (${code})`);
  ok(await win.evaluate(() => !!document.querySelector('#grid')), 'and the first one carries on');

  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
