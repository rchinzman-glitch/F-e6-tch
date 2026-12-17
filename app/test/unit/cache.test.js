'use strict';
// The local cache: nothing older than cacheHours (at most a day), media trimmed to cacheMaxMB.
const { dirs } = require('./electron-stub');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settings = require('../../main/settings');
const cache = require('../../main/cache');

const HOUR = 3600e3;
const age = (f, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(f, t, t); };

test.before(() => { fs.rmSync(path.join(dirs.userData, 'settings.json'), { force: true }); settings.load(); cache.init(); });
test.beforeEach(() => cache.clear());

test('API answers: kept for the asked time, never past cacheHours', async () => {
  await cache.putApi('k', { a: 1 });
  assert.deepEqual(await cache.getApi('k', 60e3), { a: 1 });
  const f = fs.readdirSync(path.join(dirs.userData, 'cache', 'api')).map((n) => path.join(dirs.userData, 'cache', 'api', n))[0];
  age(f, 2 * 60e3);
  assert.equal(await cache.getApi('k', 60e3), undefined, 'older than the caller allows');
  assert.deepEqual(await cache.getApi('k', 48 * HOUR), { a: 1 });
  age(f, 25 * HOUR);
  assert.equal(await cache.getApi('k', 48 * HOUR), undefined, 'never past a day, whatever the caller asks');
  settings.update({ cacheHours: 2 });
  age(f, 3 * HOUR);
  assert.equal(await cache.getApi('k', 48 * HOUR), undefined, 'and never past cacheHours');
  settings.update({ cacheHours: 24 });
});

test('media: fresh until cacheHours; purge removes expired files and old .part leftovers', async () => {
  const a = await cache.putMedia('https://static1.e621.net/data/aa/bb/a.png', Buffer.from('a'));
  const b = await cache.putMedia('https://static1.e621.net/data/aa/bb/b.png', Buffer.from('b'));
  assert.equal(path.extname(a), '.png');
  assert.deepEqual(await cache.freshMedia('https://static1.e621.net/data/aa/bb/a.png'), { file: a, size: 1 });
  age(a, 25 * HOUR);
  assert.equal(await cache.freshMedia('https://static1.e621.net/data/aa/bb/a.png'), null);
  const part = b + '.123.abcdef.part';
  fs.writeFileSync(part, 'x'); age(part, 2 * HOUR);
  const fresh = b + '.124.abcdef.part';
  fs.writeFileSync(fresh, 'x');
  assert.equal(await cache.purge(), 2);
  assert.ok(!fs.existsSync(a) && !fs.existsSync(part));
  assert.ok(fs.existsSync(b) && fs.existsSync(fresh), 'a download still being written is left alone');
});

test('media over cacheMaxMB: oldest first, down to 90% of the cap', async () => {
  settings.update({ cacheMaxMB: 100 });
  const MB = 1024 * 1024;
  const files = [];
  for (let i = 0; i < 12; i++) {
    const f = await cache.putMedia(`https://static1.e621.net/data/x/${i}.jpg`, Buffer.alloc(10 * MB));
    age(f, (12 - i) * 60e3); // 0 is the oldest
    files.push(f);
  }
  const removed = await cache.purge();
  const left = files.filter((f) => fs.existsSync(f));
  assert.equal(removed, 3, '120 MB down to 90 MB or less');
  assert.deepEqual(left, files.slice(3), 'the three oldest went');
  assert.ok((await cache.stats()).bytes <= 90 * MB);
  settings.update({ cacheMaxMB: 2048 });
});

test('writeMedia: a failed write leaves nothing behind', async () => {
  await assert.rejects(cache.writeMedia('https://static1.e621.net/data/x/fail.png', async (tmp) => { fs.writeFileSync(tmp, 'half'); throw new Error('cut off'); }), /cut off/);
  assert.equal((await cache.stats()).files, 0);
});
