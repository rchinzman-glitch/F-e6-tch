// Help: the bundled user guide opens offline from the Help button and F1, its pictures
// load, contents links and Find work, web links open outside, and HTML in the Markdown
// stays text. No network at all.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'help1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40 }));
const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile') } });
  await app.evaluate(({ shell }) => {
    globalThis.__net = []; globalThis.__opened = [];
    // Offline: every request fails, and is counted.
    globalThis.fetch = async (u) => { globalThis.__net.push(String(u)); throw new TypeError('fetch failed'); };
    shell.openExternal = async (u) => { globalThis.__opened.push(u); };
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.waitForFunction(() => typeof S !== 'undefined' && S.settings);
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  await app.evaluate(() => { globalThis.__net = []; });

  await win.click('#helpBtn');
  await win.waitForSelector('#dlg.help h2:has-text("User guide")');
  ok(await win.locator('#dlg .help-doc h1').count() === 1, 'the guide is shown, from its title down');
  const h2s = await win.locator('#dlg .help-doc h2').count();
  ok(h2s > 15, `its sections are there (${h2s})`);
  // Pictures load as they're scrolled to.
  await win.evaluate(() => document.querySelector('#dlg .help-doc img')?.scrollIntoView());
  ok(await until(() => win.evaluate(() => { const i = /** @type {HTMLImageElement | null} */ (document.querySelector('#dlg .help-doc img')); return !!i && i.complete && i.naturalWidth > 100; })), 'its pictures load from the app');
  ok(await win.locator('#dlg .help-doc table').count() > 0, 'tables are drawn as tables');
  ok(await win.locator('#dlg .help-doc kbd').count() > 0, 'keys are shown as keys');
  ok(await win.locator('#dlg .help-toc a').count() > 15, 'a contents list beside it');

  // A contents link in the guide itself goes to its section.
  const before = await win.evaluate(() => document.querySelector('#dlg .help-doc').scrollTop);
  await win.locator('#dlg .help-doc a[data-anchor="reverse-search"]').first().click();
  const after = await win.evaluate(() => document.querySelector('#dlg .help-doc').scrollTop);
  const near = await win.evaluate(() => { const d = document.querySelector('#dlg .help-doc'); const t = document.querySelector('#help-reverse-search'); return Math.abs(t.getBoundingClientRect().top - d.getBoundingClientRect().top); });
  ok(after > before && near < 40, `the guide's own links go to the section (${before} -> ${after}, ${Math.round(near)} px off)`);

  // Find narrows the contents list to sections that mention every word.
  await win.fill('#dlg .help-side input', 'jpeg xl');
  const found = await win.locator('#dlg .help-toc a').allTextContents();
  ok(found.length > 0 && found.length < 10 && found.some((t) => /Compact/.test(t)), `Find narrows the list (${found.join(' | ')})`);
  await win.fill('#dlg .help-side input', 'zzqqxx');
  ok(/Nothing in the guide matches/.test(await win.textContent('#dlg .help-toc')), 'and says when nothing matches');
  await win.fill('#dlg .help-side input', '');

  // Web links open in the browser, not in the app.
  await win.locator('#dlg .help-doc a[data-href^="https://github.com/"]').first().click();
  ok(await until(() => app.evaluate(() => globalThis.__opened.length === 1)), 'web links open outside the app');
  ok(await win.locator('#dlg.help').count() === 1, 'and the guide stays open');

  await win.keyboard.press('Escape');
  ok(await win.locator('#modal.hidden').count() === 1, 'Esc closes it');
  await win.locator('#grid').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await win.keyboard.press('F1');
  ok(await until(() => win.locator('#dlg.help').count().then((n) => n === 1)), 'F1 opens it too');
  await win.keyboard.press('Escape');
  ok(/F1/.test(await win.getAttribute('#helpBtn', 'title') || ''), 'the button\'s tooltip names its key');

  // F1 in Settings: the guide opens at Settings' section, and Settings comes back as it was left.
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg h2:has-text("Settings")');
  const box = win.locator('#dlg input[type=text], #dlg input:not([type])').first();
  await box.fill('typed but not saved');
  await box.focus();
  await win.keyboard.press('F1');
  await win.waitForSelector('#dlg.help');
  // On a busy machine the guide may still be laying out when it scrolls: give it a moment to settle.
  const offset = () => win.evaluate(() => { const d = document.querySelector('#dlg .help-doc'); const t = document.querySelector('#help-settings-and-blacklist'); return Math.abs(t.getBoundingClientRect().top - d.getBoundingClientRect().top); });
  for (let i = 0; i < 20 && await offset() >= 40; i++) await win.waitForTimeout(150);
  const at = await offset();
  ok(at < 40, `F1 in Settings opens the guide at its section (${Math.round(at)} px off)`);
  await win.keyboard.press('F1');
  ok(await win.locator('#dlg.help').count() === 1, 'F1 again leaves the guide open');
  await win.keyboard.press('Escape');
  ok(await win.locator('#dlg h2:has-text("Settings")').count() === 1 && await win.locator('#modal.hidden').count() === 0, 'closing the guide brings Settings back');
  ok(await win.inputValue('#dlg input[type=text], #dlg input:not([type]) >> nth=0') === 'typed but not saved', 'with what was typed in it');
  await win.keyboard.press('Escape');
  ok(await win.locator('#modal.hidden').count() === 1, 'and Esc then closes Settings');

  // A dialog under the guide that closes itself (work finishing) goes; the guide stays.
  await win.evaluate(() => { window.__closed = 0; window.__closeIt = Dialogs.show('Busy work', ['working'], [], { onClose: () => { window.__closed++; } }); });
  await win.keyboard.press('F1');
  await win.waitForSelector('#dlg.help');
  await win.evaluate(() => window.__closeIt());
  ok(await win.locator('#dlg.help').count() === 1 && await win.evaluate(() => window.__closed) === 1, 'a dialog closing itself under the guide leaves the guide open');
  await win.keyboard.press('Escape');
  ok(await win.locator('#modal.hidden').count() === 1, 'and closing the guide then closes everything');

  // The guide opens where it was left.
  await win.click('#helpBtn'); await win.waitForSelector('#dlg.help');
  await win.locator('#dlg .help-toc a', { hasText: 'Compact' }).first().click();
  const left = await win.evaluate(() => document.querySelector('#dlg .help-doc').scrollTop);
  await win.keyboard.press('Escape');
  await win.click('#helpBtn'); await win.waitForSelector('#dlg.help');
  await new Promise((r) => setTimeout(r, 200));
  const back = await win.evaluate(() => document.querySelector('#dlg .help-doc').scrollTop);
  ok(left > 0 && Math.abs(back - left) < 5, `it reopens where it was left (${left} / ${back})`);
  await win.keyboard.press('Escape');

  ok(await app.evaluate(() => globalThis.__net.every((u) => /e621\.net\/posts\.json/.test(u))), 'the guide needed no network (only the grid tried e621)');

  // Markdown with HTML in it: shown as text, nothing runs or loads.
  const r = await win.evaluate(() => Help.render([
    '# T <img src=x onerror="window.__x=1">',
    'Text <script>window.__x=1</script> and <kbd>F1</kbd> and `<b>code</b>`.',
    '![pic](https://evil.example/a.png) ![ok](images/01-main.png)',
    '[bad](javascript:alert(1)) [rel](../README.md) [web](https://example.com/a?b=1&c=2)',
    '| a | b |', '|---|---|', '| <i onclick=1>x</i> | y |',
  ].join('\n')).html);
  ok(!/<img src=x|<script|<i /.test(r) && /&lt;script&gt;/.test(r), 'HTML in the Markdown stays text');
  ok(/<kbd>F1<\/kbd>/.test(r) && /<code>&lt;b&gt;code&lt;\/b&gt;<\/code>/.test(r), '<kbd> is kept, code is shown as written');
  ok(!/evil\.example/.test(r) && /src="e6media:\/\/help\/images\/01-main\.png"/.test(r), 'only the guide\'s own pictures are loaded');
  ok(!/javascript:/.test(r) && /data-href="https:\/\/github\.com\/rchinzman-glitch\/F-e6-tch\/blob\/main\/README\.md"/.test(r) && /data-href="https:\/\/example\.com\/a\?b=1&amp;c=2"/.test(r), 'links: javascript: dropped, relative ones go to the repo');

  // Only the guide and its pictures are served, nothing else on disk.
  const probe = await win.evaluate(async () => Promise.all(['e6media://help/USER_GUIDE.md', 'e6media://help/../README.md', 'e6media://help/images/..%2F..%2FREADME.md', 'e6media://help/images/x.exe',
    'e6media://help/images/..%2F..%2F..%2Fsecret.png', 'e6media://help/images/..%5C..%5Csecret.png', 'e6media://help/%E0%A4%A'].map((u) => fetch(u).then((x) => x.status, () => 0))));
  ok(probe[0] === 200 && probe.slice(1).every((s) => s === 404), `only the guide's files are served (${probe.join(',')})`);

  await app.close();
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
