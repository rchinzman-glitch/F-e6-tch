// Reverse search from the web: e621 links by post number or MD5 (nothing downloaded), other
// links fetched and searched like a picked file, pictures dragged from a browser (bytes or
// only an address), and what's refused. Mocked.
const { _electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { APP, ELECTRON, OUT } = require('./common');
const T = path.join(OUT, 'rw1');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(path.join(T, 'profile'), { recursive: true });
fs.writeFileSync(path.join(T, 'profile', 'settings.json'), JSON.stringify({ postsPerPage: 40, username: 'tester' }));
const until = async (f, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const MD5 = 'd2517825d2960520db957a862e47fbd7';
const os = require('os');
const lookups = () => new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('f-e6-tch-lookup-')));
/** Left by other runs: not this one's to check. */
const older = lookups();

// Other sites: a picture server on this PC (allowed only with F_E6_TCH_TEST_LOOPBACK).
const http = require('http');
const hits = [];
let PNG = Buffer.alloc(0);
const server = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === '/page.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html></html>'); return; }
  if (req.url === '/missing.png') { res.writeHead(404); res.end('no'); return; }
  if (req.url === '/forbidden.png') { res.writeHead(403); res.end('no'); return; }
  if (req.url === '/to-lan.png') { res.writeHead(302, { location: 'http://192.168.1.1/router.png' }); res.end(); return; }
  if (req.url === '/to-v6.png') { res.writeHead(302, { location: 'http://[::ffff:10.0.0.1]/x.png' }); res.end(); return; }
  if (req.url.startsWith('/loop')) { const n = Number(req.url.slice(5)) || 0; res.writeHead(302, { location: `/loop${n + 1}` }); res.end(); return; }
  if (req.url === '/moved.png') { res.writeHead(301, { location: '/art/thing.png' }); res.end(); return; }
  res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(PNG.length) }); res.end(PNG);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const SITE = `http://127.0.0.1:${/** @type {import('net').AddressInfo} */ (server.address()).port}`;
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, F_E6_TCH_PROFILE: path.join(T, 'profile'), F_E6_TCH_TEST_LOOPBACK: '1' } });
  await app.evaluate(() => { globalThis.fetch = async () => new Response(JSON.stringify({ posts: [] }), { status: 200 }); });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
  await win.waitForSelector('#grid', { state: 'attached' });
  await win.waitForFunction(() => typeof S !== 'undefined' && S.settings);
  await new Promise((r) => setTimeout(r, 800));
  if (await win.locator('#dlg h2').count()) await win.keyboard.press('Escape');
  const png = await win.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#3c6'; x.fillRect(0, 0, 300, 200); return c.toDataURL('image/png').split(',')[1]; });
  PNG = Buffer.from(png, 'base64');

  await app.evaluate((_e, { md5, b64 }) => {
    globalThis.__req = []; globalThis.__iqdb = 0;
    const PNG = Buffer.from(b64, 'base64');
    const raw = (id, m) => ({ id, rating: 's', tags: { general: ['x'] }, score: { total: 1 }, fav_count: 0, file: { md5: m || 'm' + id, ext: 'png', size: 10, width: 1, height: 1, url: null }, preview: { url: null }, sample: { url: null }, flags: {}, relationships: {}, pools: [] });
    const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(String(url));
      globalThis.__req.push(u.hostname + u.pathname + u.search);
      if (u.hostname === 'e621.net' && u.pathname === '/posts.json') {
        const tags = u.searchParams.get('tags') || '';
        if (tags === `md5:${md5} status:any`) return json({ posts: [raw(5742572, md5)] });
        if (tags === 'id:777') return json({ posts: [raw(777)] });
        return json({ posts: [] });
      }
      if (u.pathname === '/iqdb_queries.json') { globalThis.__iqdb++; return json([{ post_id: 9001, score: 88, post: { posts: raw(9001) } }]); }
      return json({ posts: [] });
    };
  }, { md5: MD5, b64: png });

  const open = async () => {
    if (!(await win.locator('#dlg h2:has-text("Reverse search")').count())) {
      await win.evaluate(() => Dialogs.open('reverse'));
      await win.waitForSelector('#dlg h2:has-text("Reverse search")');
    }
  };
  const status = () => win.evaluate(() => [...document.querySelectorAll('#dlg .note')].map((n) => n.textContent).join(' | '));
  const clear = () => win.evaluate(() => { const s = document.querySelector('#dlg .row + .note'); if (s) s.textContent = ''; });
  const lookUp = async (link) => {
    await open();
    await clear();
    await app.evaluate(() => { globalThis.__req = []; globalThis.__iqdb = 0; });
    await win.fill('#dlg input[placeholder*="link"]', link);
    await win.click('#dlg button:has-text("Search")');
  };
  const settled = () => until(async () => /Exact match|possible match|No matches|Couldn't|didn't work/i.test(await status()));

  // e621's own picture link (a sample here): found by its MD5, nothing downloaded or sent to IQDB.
  await lookUp(`https://static1.e621.net/data/sample/d2/51/${MD5}.webp`);
  await settled();
  ok(/Exact match: post #5742572/.test(await status()), 'an e621 picture link is found by its MD5');
  const r1 = await app.evaluate(() => ({ req: globalThis.__req, iqdb: globalThis.__iqdb }));
  ok(r1.iqdb === 0 && !r1.req.some((x) => x.startsWith('static1.')), `nothing downloaded, no IQDB (${r1.req.join(', ')})`);

  // A post page link opens that post.
  await lookUp('https://e621.net/posts/777?q=x');
  await settled();
  ok(/Exact match: post #777/.test(await status()), 'an e621 post link finds that post');

  // Any other picture link: fetched, then checked by MD5 and sent to IQDB as a file.
  hits.length = 0;
  await lookUp(`${SITE}/moved.png`);
  await settled();
  const r3 = await app.evaluate(() => ({ req: globalThis.__req, iqdb: globalThis.__iqdb }));
  ok(hits.join() === '/moved.png,/art/thing.png' && r3.iqdb === 1 && /possible match/.test(await status()), `another site's picture is fetched (through a redirect) and searched (${hits.join()}; ${await status()})`);
  ok(await win.locator('#dlg .result').count() === 1, 'its IQDB match is shown');
  ok(await win.locator('#dlg img[src^="blob:"]').count() === 1, 'with the picture it searched for');

  // A web page, a missing picture and a non-web link are refused with a reason.
  await lookUp(`${SITE}/page.html`);
  await settled();
  ok(/isn't a picture or video/.test(await status()), 'a web page is refused with a hint');
  await lookUp(`${SITE}/missing.png`);
  await settled();
  ok(/Nothing is at that link anymore/.test(await status()), 'a missing picture says so in plain words');
  await lookUp(`${SITE}/forbidden.png`);
  await settled();
  ok(/doesn't let apps download/.test(await status()), 'a refused download suggests dropping the file');

  // This PC and the local network are off limits, also through redirects and inside IPv6.
  for (const [link, what] of [['http://192.168.1.1/router.png', 'a LAN address'], ['http://[::1]/x.png', 'IPv6 loopback'], ['http://169.254.169.254/latest', 'link-local'],
    [`${SITE}/to-lan.png`, 'a redirect to the LAN'], [`${SITE}/to-v6.png`, 'a redirect to an IPv4-mapped private address'], ['http://100.64.0.1/x.png', 'CGNAT'], ['http://[fd00::1]/x.png', 'IPv6 ULA']]) {
    await lookUp(link);
    await settled();
    ok(/this computer or a local network/.test(await status()), `${what} is refused (${(await status()).slice(-70)})`);
  }
  await lookUp(`${SITE}/loop0`);
  await settled();
  ok(/redirects too many times/.test(await status()), 'endless redirects stop');
  await lookUp('file:///C:/Windows/win.ini');
  await settled();
  ok(/Only web links/.test(await status()), 'non-web links are refused');

  // A picture dragged from a browser: a File with no path on disk.
  await app.evaluate(() => { globalThis.__req = []; globalThis.__iqdb = 0; });
  await clear();
  await win.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'from-browser.png', { type: 'image/png' }));
    document.querySelector('#dlg .drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, png);
  await settled();
  ok(/possible match/.test(await status()), `a picture dragged from a browser is searched (${await status()})`);
  ok(await app.evaluate(() => globalThis.__iqdb === 1), 'and sent to IQDB');

  // Only an address dragged in (a link, or a browser that gives no file).
  await app.evaluate(() => { globalThis.__req = []; globalThis.__iqdb = 0; });
  await clear();
  await win.evaluate((md5) => {
    const dt = new DataTransfer();
    dt.setData('text/uri-list', `# comment\nhttps://static1.e621.net/data/${md5.slice(0, 2)}/${md5.slice(2, 4)}/${md5}.png`);
    document.querySelector('#dlg .drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, MD5);
  await settled();
  ok(/Exact match: post #5742572/.test(await status()), 'a dragged e621 address is looked up by MD5');
  ok(await win.inputValue('#dlg input[placeholder*="link"]') !== '', 'and shown in the link box');

  // Any other dragged address waits for Search: dragging alone fetches nothing.
  hits.length = 0; await clear();
  await win.evaluate((u) => {
    const dt = new DataTransfer();
    dt.setData('text/uri-list', u);
    document.querySelector('#dlg .drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, `${SITE}/art/dragged.png`);
  await new Promise((r) => setTimeout(r, 1000));
  ok(hits.length === 0 && /Press Search/.test(await status()) && /dragged\.png$/.test(await win.inputValue('#dlg input[placeholder*="link"]')), 'a dragged link from another site waits for Search');
  await win.click('#dlg button:has-text("Search")');
  await settled();
  ok(hits.join() === '/art/dragged.png', 'and is fetched once Search is pressed');

  // A dropped file that isn't a picture, with no address: says so.
  await clear();
  await win.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([1, 2, 3])], 'notes.txt', { type: 'text/plain' }));
    document.querySelector('#dlg .drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  ok(await until(async () => /Couldn't open that file: .*isn't a picture or video/.test(await status())), 'a dropped non-picture is refused');

  // Straight at the bridge: the size cap and bad input.
  const big = await win.evaluate(() => e6.reverse.fromDrop(new File([new Uint8Array(1)], 'x.png', { type: 'image/png' })).then((r) => !!r.token, (e) => e.message));
  ok(big === true, 'a small dropped picture gives a token');
  const empty = await win.evaluate(() => e6.reverse.fromDrop(new File([], 'x.png', { type: 'image/png' })).then(() => 'ok', (e) => e.message));
  ok(/empty/.test(empty), `an empty drop is refused (${empty})`);

  // The temporary files go at quit.
  const had = new Set([...lookups()].filter((f) => !older.has(f)));
  await app.close();
  server.close();
  const left = [...lookups()].filter((f) => had.has(f));
  ok(had.size === 1 && left.length === 0, `temporary files removed at quit (${had.size} made, ${left.length} left)`);
  if (!fails) fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
})().catch((e) => { console.error('CRASH', e.stack); process.exit(1); });
