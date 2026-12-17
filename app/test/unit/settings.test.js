'use strict';
// settings.json read through normalize(): out-of-range values clamp, unknown ones fall back.
const { dirs } = require('./electron-stub');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settings = require('../../main/settings');
const { PIN_RE } = require('../../main/lock');

const file = path.join(dirs.userData, 'settings.json');
const loadWith = (o) => { fs.writeFileSync(file, JSON.stringify(o)); return settings.load(); };

test('defaults on a first run', () => {
  fs.rmSync(file, { force: true });
  const s = settings.load();
  assert.equal(s.firstRun, true);
  assert.equal(s.requestIntervalMs, 1000);
  assert.equal(s.postsPerPage, 75);
  assert.equal(s.cacheHours, 24);
  assert.equal(s.cacheMaxMB, 2048);
  assert.equal(s.viewedMode, 'dim');
  assert.equal(s.fluffleEnabled, false);
});

test('numbers clamp to their range; junk falls back to the default', () => {
  const s = loadWith({ requestIntervalMs: 10, downloadDelayMs: 1e9, mediaConcurrency: 99, cacheMaxMB: 1, postsPerPage: 'lots', cacheHours: 100, followCheckHours: 0.2, viewedForgetDays: -4, slideInterval: 1000 });
  assert.equal(s.requestIntervalMs, 500, 'at least half a second between e621 calls');
  assert.equal(s.downloadDelayMs, 60000);
  assert.equal(s.mediaConcurrency, 6);
  assert.equal(s.cacheMaxMB, 100);
  assert.equal(s.postsPerPage, 75);
  assert.equal(s.cacheHours, 24, 'the cache never keeps anything past a day');
  assert.equal(s.followCheckHours, 1);
  assert.equal(s.viewedForgetDays, 0);
  assert.equal(s.slideInterval, 60);
  assert.equal(loadWith({ cacheHours: 0 }).cacheHours, 24);
  assert.equal(loadWith({ requestIntervalMs: 2 ** 40 }).requestIntervalMs, 60000, 'no delay past setTimeout\'s limit');
});

test('Browse mode settings clamp', () => {
  const s = loadWith({ browse: { every: 0, drift: 400, order: 'bogus', maxTags: 99.6 } });
  assert.deepEqual(s.browse, { every: 1, drift: 100, order: 'random', maxTags: 30 });
  assert.deepEqual(loadWith({ browse: { every: 12.4, drift: -1, order: 'score', maxTags: 0 } }).browse, { every: 12, drift: 0, order: 'score', maxTags: 1 });
});

test('choices outside the list fall back', () => {
  const s = loadWith({ viewedMode: 'blur', theme: 'neon', font: 'comic', textScale: 333, zoomDelay: 5, lockIdleMin: 7, savedElsewhere: 'move' });
  assert.equal(s.viewedMode, 'dim');
  assert.equal(s.theme, 'dark');
  assert.equal(s.font, 'cascadia');
  assert.equal(s.textScale, 100);
  assert.equal(s.zoomDelay, 400);
  assert.equal(s.lockIdleMin, 15);
  assert.equal(s.savedElsewhere, 'copy');
});

test('consent flags count only when really true', () => {
  const s = loadWith({ fluffleEnabled: 'true', keepTypedTags: 1, autoBackup: 'yes', fluffleNsfw: 0 });
  assert.equal(s.fluffleEnabled, false);
  assert.equal(s.keepTypedTags, false);
  assert.equal(s.autoBackup, false);
  assert.equal(s.fluffleNsfw, true, 'only a real false turns NSFW results off');
  assert.equal(loadWith({ fluffleEnabled: true, fluffleNsfw: false }).fluffleNsfw, false);
});

test('bad names, keys, paths and PIN data are dropped', () => {
  const s = loadWith({ username: 'bad:name', apiKey: 'has a space', saveRoots: { Artist: 'relative/path', Tag: path.join(dirs.documents, 'Tags') }, sevenZipPath: '\\\\server\\share\\7z.exe', pinHash: 'xyz', pinSalt: 'abc', lastVersion: '1.2' });
  assert.equal(s.username, '');
  assert.equal(s.apiKey, '');
  assert.equal(loadWith({ username: 'a b' }).username, '', 'no spaces in a name (it goes in a header)');
  assert.notEqual(s.saveRoots.Artist, 'relative/path');
  assert.ok(path.isAbsolute(s.saveRoots.Artist));
  assert.equal(s.saveRoots.Tag, path.join(dirs.documents, 'Tags'));
  assert.equal(s.sevenZipPath, '', 'a network path is not run');
  assert.equal(s.pinHash, '');
  assert.equal(s.pinSalt, '');
  assert.equal(s.lastVersion, '');
  assert.equal(loadWith({ lastVersion: '0.6.0' }).lastVersion, '0.6.0');
});

test('update() clamps too, and writes the key encrypted', () => {
  loadWith({});
  const s = settings.update({ postsPerPage: 5000, username: 'tester', apiKey: 'AbCdEfGhIjKlMnOpQrStUvWx' });
  assert.equal(s.postsPerPage, 320);
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.apiKey, undefined, 'no plain key on disk');
  assert.ok(disk.apiKeyEnc);
  assert.equal(settings.load().apiKey, 'AbCdEfGhIjKlMnOpQrStUvWx', 'read back through the keyring');
});

test('PIN: 4 to 8 digits', () => {
  for (const ok of ['1234', '00000000', '24680']) assert.ok(PIN_RE.test(ok), ok);
  for (const bad of ['123', '123456789', '12a4', ' 1234', '1234\n', '١٢٣٤', '']) assert.ok(!PIN_RE.test(bad), JSON.stringify(bad));
});
