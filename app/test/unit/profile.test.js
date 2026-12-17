'use strict';
// Moving the settings folder from the old name (e6-desktop) to F-e6-tch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { userDataDir, documentsDir } = require('../../main/profile');

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'f6prof-'));
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const read = (f) => fs.readFileSync(f, 'utf8');

test('no old folder: the new one', () => {
  const ad = fresh();
  assert.equal(userDataDir(ad), path.join(ad, 'F-e6-tch'));
});

test('only the old folder: renamed into place', () => {
  const ad = fresh();
  put(path.join(ad, 'e6-desktop', 'settings.json'), 'old');
  put(path.join(ad, 'e6-desktop', 'cache', 'api', 'x.json'), '1');
  assert.equal(userDataDir(ad), path.join(ad, 'F-e6-tch'));
  assert.equal(read(path.join(ad, 'F-e6-tch', 'settings.json')), 'old');
  assert.ok(fs.existsSync(path.join(ad, 'F-e6-tch', 'cache', 'api', 'x.json')));
  assert.ok(!fs.existsSync(path.join(ad, 'e6-desktop')));
});

test('the installer made the new folder first: old files win, its fresh credentials stay', () => {
  const ad = fresh();
  put(path.join(ad, 'e6-desktop', 'settings.json'), 'old settings');
  put(path.join(ad, 'e6-desktop', 'Local State'), 'old key');
  put(path.join(ad, 'e6-desktop', 'pending-credentials.json'), 'old creds');
  put(path.join(ad, 'F-e6-tch', 'pending-credentials.json'), 'new creds');
  put(path.join(ad, 'F-e6-tch', 'Local State'), 'new empty state');
  assert.equal(userDataDir(ad), path.join(ad, 'F-e6-tch'));
  assert.equal(read(path.join(ad, 'F-e6-tch', 'settings.json')), 'old settings');
  assert.equal(read(path.join(ad, 'F-e6-tch', 'Local State')), 'old key', 'the key that decrypts the saved API key');
  assert.equal(read(path.join(ad, 'F-e6-tch', 'pending-credentials.json')), 'new creds');
  assert.ok(!fs.existsSync(path.join(ad, 'e6-desktop')));
});

test('already moved: credentials an old installer left behind are handed over, never left', () => {
  const ad = fresh();
  put(path.join(ad, 'F-e6-tch', 'settings.json'), 'new');
  put(path.join(ad, 'e6-desktop', 'pending-credentials.json'), 'late creds');
  assert.equal(userDataDir(ad), path.join(ad, 'F-e6-tch'));
  assert.equal(read(path.join(ad, 'F-e6-tch', 'pending-credentials.json')), 'late creds');
  assert.ok(!fs.existsSync(path.join(ad, 'e6-desktop', 'pending-credentials.json')));
  put(path.join(ad, 'e6-desktop', 'pending-credentials.json'), 'older creds');
  userDataDir(ad);
  assert.equal(read(path.join(ad, 'F-e6-tch', 'pending-credentials.json')), 'late creds', 'the one already there is kept');
  assert.ok(!fs.existsSync(path.join(ad, 'e6-desktop', 'pending-credentials.json')));
});

test('saves stay where they already are in Documents', () => {
  const docs = fresh();
  assert.equal(documentsDir(docs), path.join(docs, 'F-e6-tch'));
  fs.mkdirSync(path.join(docs, 'e6-desktop'));
  assert.equal(documentsDir(docs), path.join(docs, 'e6-desktop'));
  fs.mkdirSync(path.join(docs, 'F-e6-tch'));
  assert.equal(documentsDir(docs), path.join(docs, 'F-e6-tch'));
});
