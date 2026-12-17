'use strict';
// The e621 client: User-Agent, sign-in header, retries on 5xx, and IQDB's own spacing.
const { dirs } = require('./electron-stub');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settings = require('../../main/settings');
const cache = require('../../main/cache');
const api = require('../../main/api');
const { version } = require('../../package.json');

/** @type {Array<{ url: string, at: number, headers: Record<string, string>, method: string }>} */
let calls = [];
/** @type {(url: URL, n: number) => Response | Promise<Response>} */
let answer = () => new Response('[]');
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), at: Date.now(), headers: init.headers || {}, method: init.method || 'GET' });
  return answer(new URL(String(url)), calls.length);
};
const posts = (...ids) => JSON.stringify({ posts: ids.map((id) => ({ id, rating: 's', tags: { general: ['a'] }, file: { md5: 'a'.repeat(32), ext: 'png', url: null }, preview: {}, sample: {}, score: { total: 0 }, flags: {} })) });

test.before(() => {
  fs.rmSync(path.join(dirs.userData, 'settings.json'), { force: true });
  settings.load();
  settings.update({ requestIntervalMs: 500 });
  cache.init();
});
test.beforeEach(async () => { calls = []; await cache.clear(); });

test('User-Agent names the app and the user; the key goes only in Authorization', async () => {
  assert.equal(api.userAgent(), `F-e6-tch/${version} (anonymous desktop client)`);
  answer = () => new Response(posts(1));
  await api.searchPosts({ tags: 'wolf' });
  assert.equal(calls[0].headers['User-Agent'], `F-e6-tch/${version} (anonymous desktop client)`);
  assert.equal(calls[0].headers.Authorization, undefined);
  settings.update({ username: 'tester', apiKey: 'AbCdEfGhIjKlMnOpQrStUvWx' });
  await api.searchPosts({ tags: 'fox' });
  assert.equal(calls[1].headers['User-Agent'], `F-e6-tch/${version} (by tester on e621)`);
  assert.equal(calls[1].headers.Authorization, 'Basic ' + Buffer.from('tester:AbCdEfGhIjKlMnOpQrStUvWx').toString('base64'));
  assert.ok(!calls[1].url.includes('AbCdEf'), 'never in the address');
  settings.update({ username: '', apiKey: '' });
});

test('a 503 is tried again after 2 s; a lasting one gives up with the status', async () => {
  answer = (_u, n) => (n === 1 ? new Response('busy', { status: 503 }) : new Response(posts(2)));
  const got = await api.searchPosts({ tags: 'retry_once', maxTries: 2 });
  assert.equal(got[0].id, 2);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].at - calls[0].at >= 1950, `waited ${calls[1].at - calls[0].at} ms`);
  calls = [];
  answer = () => new Response(JSON.stringify({ message: 'down' }), { status: 502 });
  await assert.rejects(api.searchPosts({ tags: 'always_down', maxTries: 2 }), (/** @type {any} */ e) => e.status === 502 && /down/.test(e.message));
  assert.equal(calls.length, 2);
});

test('a 404 or 422 is not tried again', async () => {
  answer = () => new Response(JSON.stringify({ reason: 'not found' }), { status: 404 });
  await assert.rejects(api.searchPosts({ tags: 'missing' }), (/** @type {any} */ e) => e.status === 404);
  assert.equal(calls.length, 1);
});

test('requests are spaced by requestIntervalMs, and the same answer is cached', async () => {
  answer = () => new Response(posts(3));
  await Promise.all([api.searchPosts({ tags: 'a' }), api.searchPosts({ tags: 'b' }), api.searchPosts({ tags: 'c' })]);
  assert.equal(calls.length, 3);
  assert.ok(calls[1].at - calls[0].at >= 480 && calls[2].at - calls[1].at >= 480, `gaps ${calls[1].at - calls[0].at}, ${calls[2].at - calls[1].at}`);
  await api.searchPosts({ tags: 'a' });
  assert.equal(calls.length, 3, 'served from the cache');
});

test('IQDB lookups start at least 4 s after the last one ended', async () => {
  // The first lookup takes a second to answer: the next may start only 4 s after that answer.
  let first = true;
  answer = async (u) => {
    if (u.pathname !== '/iqdb_queries.json') return new Response(posts());
    if (first) { first = false; await new Promise((r) => setTimeout(r, 1000)); }
    return new Response('[]');
  };
  await Promise.all([api.iqdb({ url: 'https://example.com/a.jpg' }), api.iqdb({ url: 'https://example.com/b.jpg' })]);
  const iq = calls.filter((c) => c.url.includes('iqdb_queries'));
  assert.equal(iq.length, 2);
  const firstAnswered = iq[0].at + 1000;
  assert.ok(iq[1].at - firstAnswered >= 3950, `the second lookup started ${iq[1].at - firstAnswered} ms after the first answered`);
});
