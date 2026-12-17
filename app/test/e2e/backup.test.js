// Backup and restore: what goes in, the key, Merge, Replace, Undo, missing folders,
// hostile files, the weekly backup. Mocked e621.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
// Paths for this system: a drive or folder that isn't there, a network share, elsewhere.
const WIN = process.platform === 'win32';
const NOWHERE = WIN ? 'Z:\\nowhere\\Pool' : '/nowhere-f-e6-tch/Pool';
const SHARE = WIN ? '\\\\attacker\\share' : '//attacker/share';
const TOOL = WIN ? 'C:\\Tools\\7z.exe' : '/opt/tools/7z';
const ELSEWHERE = WIN ? 'C:\\Elsewhere\\Pool' : '/elsewhere-f-e6-tch/Pool';
const DOWNLOADS = WIN ? 'C:\\Users\\x\\Downloads' : '/home/x/Downloads';
const T = path.join(OUT, 'bk1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const P = path.join(T, 'profile');
fs.mkdirSync(P, { recursive: true });
const ART = path.join(T, 'Artist'); fs.mkdirSync(ART);
const KEY = 'secretkey' + 'x'.repeat(15);
const st = (on) => ({ lookup: null, on, exclude: [], any: [], ratings: ['s', 'q', 'e'], order: null, groupBy: null });
fs.writeFileSync(path.join(P, 'settings.json'), JSON.stringify({
  username: 'tester', apiKey: KEY, firstRun: false, postsPerPage: 40, muteVideo: false, sevenZipPath: TOOL, saveRoots: { Artist: ART },
  presets: [{ name: 'Wolves', state: st(['wolf']) }],
  searchHistory: [{ state: st(['fox']), at: 1000 }],
  follows: [{ kind: 'tag', query: 'wolf', label: 'wolf' }],
  readerProgress: [{ poolId: 77, page: 3, total: 10, updatedAt: 5000 }],
}));
fs.writeFileSync(path.join(P, 'record.json'), JSON.stringify({ saved: {}, removed: { 111: { md5: null, at: 1, reason: 'test' } }, ignored: [] }));
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

(async () => {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: P } });
  await app.evaluate(({ dialog }) => {
    globalThis.fetch = async () => new Response('[]', { status: 200 });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: globalThis.__save });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__open] });
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.waitForTimeout(1500);
  const set = (k, v) => app.evaluate((_e, [k2, v2]) => { globalThis[k2] = v2; }, [k, v]);
  const S0 = () => win.evaluate(() => e6.settings.get());
  await win.evaluate(async () => { await e6.viewed.mark([501, 502]); });

  // ---- save without the key, with viewed
  const B1 = path.join(T, 'b1.json');
  await set('__save', B1);
  await win.evaluate(() => e6.backup.save({ includeViewed: true }));
  const b1 = read(B1);
  ok(b1.app === 'F-e6-tch' && b1.format === 1 && typeof b1.version === 'string' && /^\d{4}-/.test(b1.createdAt), 'header: app, format 1, version, createdAt');
  ok(!JSON.stringify(b1).includes(KEY) && !('apiKey' in b1.settings) && b1.includesKey === false, 'no API key by default');
  ok(b1.settings.postsPerPage === 40 && b1.follows.length === 1 && b1.presets.length === 1 && b1.history.length === 1 && b1.readerProgress.length === 1, 'settings, follows, presets, history, reader progress');
  ok(b1.viewed && b1.viewed['501'] && b1.record.removed['111'], 'viewed (ticked) and removed posts');
  ok(!('follows' in b1.settings) && !('presets' in b1.settings), 'no doubles inside settings');
  const B0 = path.join(T, 'b0.json');
  await set('__save', B0);
  await win.evaluate(() => e6.backup.save({}));
  ok(!('viewed' in read(B0)), 'viewed left out unless ticked');
  const BK = path.join(T, 'bk.json');
  await set('__save', BK);
  await win.evaluate(() => e6.backup.save({ includeKey: true }));
  ok(read(BK).settings.apiKey === KEY && read(BK).includesKey === true, 'with "Include API key": the key is in it');

  // ---- change things
  await win.evaluate(async () => {
    await e6.settings.set({ postsPerPage: 99, muteVideo: true, sevenZipPath: '', presets: [{ name: 'Foxes', state: { lookup: null, on: ['fox'], exclude: [], any: [], ratings: ['s'], order: null, groupBy: null } }] });
    await e6.follows.remove('tag:wolf');
    await e6.follows.add({ kind: 'tag', query: 'cat', label: 'cat' });
    await e6.viewed.mark([503]);
  });

  // ---- open: summary, missing folder
  const b1x = read(B1);
  b1x.settings.saveRoots.Pool = NOWHERE;
  b1x.settings.saveRoots.Set = SHARE + (WIN ? '\\Set' : '/Set');
  b1x.settings.sevenZipPath = SHARE + (WIN ? '\\7z.exe' : '/7z.exe');
  b1x.settings.jxlDir = DOWNLOADS;
  b1x.settings.bogusKey = 'x';
  b1x.settings.__proto__evil = { polluted: true };
  fs.writeFileSync(B1, JSON.stringify(b1x));
  await set('__open', B1);
  const sum = await win.evaluate(() => e6.backup.open());
  ok(sum && sum.counts.follows === 1 && sum.counts.presets === 1 && sum.counts.viewed === 2 && sum.counts.removed === 1 && sum.includesKey === false, `summary counts (${JSON.stringify(sum && sum.counts)})`);
  const fold = Object.fromEntries(sum.folders.map((f) => [f.category, f.state]));
  ok(fold.Pool === 'missing' && fold.Set === 'network' && !('Artist' in fold), `save folders listed: missing, network (not checked), same ones left out (${JSON.stringify(fold)})`);
  ok(!JSON.stringify(b1).includes(JSON.stringify(TOOL).slice(1, -1)), 'program paths are never in a backup');
  const poolBefore = (await S0()).saveRoots.Pool;

  // ---- Merge, keeping my Pool folder
  const setBefore = (await S0()).saveRoots.Set;
  await win.evaluate((t) => e6.backup.restore(t, { mode: 'merge', folders: { Set: 'backup' } }), sum.token);
  let s = await S0();
  ok(s.postsPerPage === 99, 'merge: a setting I changed stays mine');
  ok(s.muteVideo === false, 'merge: a setting still at its default takes the backup\'s');
  ok(s.sevenZipPath === '' && s.jxlDir === '', 'program paths from a backup are never restored');
  ok(s.saveRoots.Set === setBefore, 'a network folder from the backup is refused even when asked for');
  ok(s.presets.map((p) => p.name).sort().join() === 'Foxes,Wolves', `merge: saved searches added (${s.presets.map((p) => p.name)})`);
  const fl = (await win.evaluate(() => e6.follows.list())).map((f) => f.id).sort().join();
  ok(fl === 'tag:cat,tag:wolf', `merge: follows added to mine (${fl})`);
  ok(s.saveRoots.Pool === poolBefore && s.saveRoots.Artist === ART, 'kept my Pool folder; Artist from the backup');
  ok(s.hasApiKey && s.username === 'tester', 'no key in the backup: my sign-in stays');
  ok(!('bogusKey' in s) && !('__proto__evil' in s), 'unknown keys ignored');
  ok((await win.evaluate(() => e6.viewed.list())).sort().join() === '501,502,503', 'merge: viewed added');
  const bks = fs.readdirSync(path.join(P, 'backups'));
  ok(bks.some((n) => n.startsWith('before-restore-')), 'a backup was made before restoring');
  ok(!fs.readFileSync(path.join(P, 'backups', bks.find((n) => n.startsWith('before-restore-'))), 'utf8').includes(KEY), 'and it has no key');

  // ---- Undo
  await win.evaluate(() => e6.backup.undo());
  s = await S0();
  const fl2 = (await win.evaluate(() => e6.follows.list())).map((f) => f.id).join();
  ok(s.muteVideo === true && s.presets.map((p) => p.name).join() === 'Foxes' && fl2 === 'tag:cat', `Undo puts it back (${s.muteVideo}, ${fl2})`);
  ok((await win.evaluate(() => e6.viewed.list())).sort().join() === '501,502,503' && s.hasApiKey, 'Undo keeps viewed and the key');
  ok(await win.evaluate(async () => { try { await e6.backup.undo(); return false; } catch { return true; } }), 'a second Undo has nothing to undo');

  // ---- Replace (the token is used up: open again)
  const sum2 = await win.evaluate(() => e6.backup.open());
  ok(await win.evaluate(async (t) => { try { await e6.backup.restore(t, { mode: 'merge' }); return false; } catch { return true; } }, sum.token), 'a used token is refused');
  await win.evaluate(([t, p]) => e6.backup.restore(t, { mode: 'replace', folders: { Pool: p } }), [sum2.token, ELSEWHERE]);
  s = await S0();
  const fl3 = (await win.evaluate(() => e6.follows.list())).map((f) => f.id).join();
  ok(s.presets.map((p) => p.name).join() === 'Wolves' && fl3 === 'tag:wolf' && s.postsPerPage === 40, `replace: as in the backup (${fl3}, ${s.postsPerPage})`);
  ok(s.saveRoots.Pool === ELSEWHERE, 'a chosen folder is used');
  ok((await win.evaluate(() => e6.viewed.list())).sort().join() === '501,502', 'replace: viewed as in the backup');
  ok(s.hasApiKey && s.username === 'tester', 'replace without a key keeps my sign-in');

  // ---- the key comes back with a backup that has it
  await win.evaluate(() => e6.settings.set({ apiKey: '', username: 'other' }));
  await set('__open', BK);
  const sk = await win.evaluate(() => e6.backup.open());
  ok(sk.includesKey, 'summary says the key is in it');
  ok(sk.otherAccount && sk.otherAccount.from === 'other' && sk.otherAccount.to === 'tester', 'summary says it switches the account');
  const sk2 = await win.evaluate(() => e6.backup.open());
  await win.evaluate((t) => e6.backup.restore(t, { mode: 'merge', keepAccount: true }), sk2.token);
  { const q = await S0(); ok(q.username === 'other', `Keep the account I'm signed in with: no switch (${q.username}, ${q.hasApiKey})`); }
  await win.evaluate(() => e6.backup.undo());
  await win.evaluate((t) => e6.backup.restore(t, { mode: 'merge' }), sk.token);
  s = await S0();
  ok(s.hasApiKey && s.username === 'tester', 'restored with the key: signed in again');
  // Without a keyring (some Linux setups) the key can't be encrypted; the app says so in Settings.
  if ((await win.evaluate(() => e6.app.info())).keyStorage !== 'none') ok(!fs.readFileSync(path.join(P, 'settings.json'), 'utf8').includes(KEY), 'the key is stored encrypted, as usual');

  // ---- bad files
  const bad = async (content, re, what) => {
    const f = path.join(T, 'bad.json'); fs.writeFileSync(f, content); await set('__open', f);
    const msg = await win.evaluate(async () => { try { await e6.backup.open(); return 'opened'; } catch (e) { return e.message; } });
    ok(re.test(msg), `${what} (${msg})`);
  };
  await bad('{not json', /isn't valid JSON/, 'not JSON is refused');
  await bad(JSON.stringify({ app: 'Something', format: 1 }), /isn't a backup from this app/, 'another app\'s file is refused');
  await bad(JSON.stringify({ app: 'F-e6-tch', format: 9 }), /format this version doesn't know/, 'an unknown format is refused');
  const hostile = { app: 'F-e6-tch', format: 1, settings: { postsPerPage: 'lots', requestIntervalMs: 1, username: 'a b', apiKey: 'has space' }, follows: [{ kind: 'evil', query: 'x' }, 'str'], presets: [{ name: 'x'.repeat(500), state: {} }], history: 5, readerProgress: [{ poolId: -1 }], viewed: { abc: 1, 5: -3 }, record: { removed: { 'x': {} } } };
  fs.writeFileSync(path.join(T, 'h.json'), JSON.stringify(hostile)); await set('__open', path.join(T, 'h.json'));
  const sh = await win.evaluate(() => e6.backup.open());
  ok(sh.counts.follows === 0 && sh.counts.presets === 0 && sh.counts.history === 0 && sh.counts.readerProgress === 0 && sh.counts.viewed === 0 && sh.counts.removed === 0 && !sh.includesKey, `junk is cleaned out (${JSON.stringify(sh.counts)})`);
  await win.evaluate((t) => e6.backup.restore(t, { mode: 'merge' }), sh.token);
  s = await S0();
  ok(s.requestIntervalMs >= 500 && s.hasApiKey && s.username === 'tester', `values are clamped and a bad sign-in is dropped (${s.requestIntervalMs})`);

  // ---- weekly
  ok(!fs.readdirSync(path.join(P, 'backups')).some((n) => n.startsWith('auto-')), 'no weekly backup while it\'s off');

  // ---- the UI
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("Backup")');
  ok(await win.locator('#dlg button:has-text("Undo last restore")').isEnabled(), 'Undo last restore is offered after a restore');
  await win.click('#dlg button:has-text("Back up…")');
  await win.check('#dlg label:has-text("Include my API key") input');
  ok(/use your e621 account/.test(await win.textContent('#dlg')) && await win.locator('.warn-red').isVisible(), 'ticking the key shows the warning');
  await win.keyboard.press('Escape');
  fs.writeFileSync(B1, JSON.stringify(b1x)); await set('__open', B1);
  await win.evaluate(() => Backup.restore());
  await win.waitForSelector('#dlg h2:has-text("Restore a backup")');
  const txt = await win.textContent('#dlg');
  ok(/follows: 1/.test(txt) && /no API key: yours stays/.test(txt) && txt.includes(`Pool: the backup uses ${NOWHERE}`) && /network folder \(not checked\)/.test(txt), 'restore dialog shows the summary and the folders');
  await win.check('#dlg input[name=rmode] >> nth=1');
  ok(await win.locator('#dlg button.danger:has-text("Replace everything")').count() === 1 && /anything not in the backup is removed/.test(await win.textContent('#dlg')), 'Replace: red button and a note');
  await win.check('#dlg input[name=rmode] >> nth=0');
  await win.screenshot({ path: path.join(OUT, 'backup.png') });
  await win.click('#dlg .btns button:has-text("Restore")');
  await win.waitForSelector('#toasts :text("Backup restored")');
  ok(true, 'restore from the dialog');
  // Back up from Settings: unsaved edits are saved first, and Cancel comes back to Settings.
  await win.evaluate(() => Dialogs.open('settings'));
  await win.waitForSelector('#dlg legend:has-text("Backup")');
  await win.fill('#dlg .row:has(label:text-is("Posts per page")) input', '77');
  await win.click('#dlg button:text-is("Back up…")');
  await win.waitForSelector('#dlg h2:has-text("Back up")');
  ok(await win.evaluate(async () => (await e6.settings.get()).postsPerPage) === 77, 'Back up… saved the Settings edit first');
  await win.click('#dlg .btns button:has-text("Cancel")');
  ok(await win.locator('#dlg legend:has-text("Backup")').count() === 1, 'Cancel goes back to Settings');
  await win.click('#dlg button:text-is("Restore…")');
  await win.waitForSelector('#dlg h2:has-text("Restore a backup")');
  await win.click('#dlg .btns button:has-text("Cancel")');
  ok(await win.locator('#dlg legend:has-text("Backup")').count() === 1, 'and from Restore too');
  await win.keyboard.press('Escape');

  // Merge adds the backup's shortcuts to yours; one that clashes goes back to its default.
  await win.evaluate(() => e6.settings.set({ shortcuts: { 'viewer.next': ['ArrowRight'], save: ['D'] } }));
  const bs = JSON.parse(JSON.stringify(b1x));
  bs.settings.shortcuts = { help: ['Ctrl+H'], 'grid.zoom': ['D'] };
  fs.writeFileSync(path.join(T, 'sc.json'), JSON.stringify(bs)); await set('__open', path.join(T, 'sc.json'));
  const ssum = await win.evaluate(() => e6.backup.open());
  await win.evaluate((t) => e6.backup.restore(t, { mode: 'merge' }), ssum.token);
  const sc = (await S0()).shortcuts;
  ok(JSON.stringify(sc.save) === '["D"]' && JSON.stringify(sc.help) === '["Ctrl+H"]' && !('grid.zoom' in sc), `merge keeps my keys, adds the backup's, drops a clash (${JSON.stringify(sc)})`);
  await win.evaluate(() => e6.backup.undo());

  await win.evaluate(() => e6.settings.set({ autoBackup: true }));
  await app.close();

  // weekly backup on the next start (after a minute): checked via the module's own call
  const app2 = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: P } });
  await app2.evaluate(() => { globalThis.fetch = async () => new Response('[]', { status: 200 }); });
  const w2 = await app2.firstWindow();
  await w2.waitForSelector('#grid', { state: 'attached' });
  const end = Date.now() + 75000;
  while (Date.now() < end && !fs.readdirSync(path.join(P, 'backups')).some((n) => n.startsWith('auto-'))) await new Promise((r) => setTimeout(r, 1000));
  const autos = fs.readdirSync(path.join(P, 'backups')).filter((n) => n.startsWith('auto-'));
  ok(autos.length === 1, 'weekly backup written a minute after start');
  ok(autos.length && !fs.readFileSync(path.join(P, 'backups', autos[0]), 'utf8').includes(KEY), 'without the key');
  await app2.close();
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
