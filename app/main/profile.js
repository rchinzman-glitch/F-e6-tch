'use strict';
// Where settings and the cache live. The app used to be called "e6 desktop" and kept
// them in <appData>/e6-desktop; they move to <appData>/F-e6-tch on the first start
// after the rename, so nobody loses their settings, saved API key or cache.

const fs = require('fs');
const path = require('path');

const DIR = 'F-e6-tch';
const OLD_DIR = 'e6-desktop';
const PENDING = 'pending-credentials.json';

/**
 * The settings folder, moving the old one into place if needed.
 * @param {string} appData  the system's per-user app data folder
 * @returns {string}
 */
function userDataDir(appData) {
  const dir = path.join(appData, DIR);
  const old = path.join(appData, OLD_DIR);
  if (!fs.existsSync(old)) return dir;
  if (fs.existsSync(path.join(dir, 'settings.json'))) {
    // Already moved. An older installer may still have left credentials in the old
    // folder: hand them to the new one (read and deleted on start), never leave them.
    const pending = path.join(old, PENDING);
    if (fs.existsSync(pending)) {
      try {
        if (fs.existsSync(path.join(dir, PENDING))) fs.unlinkSync(pending);
        else fs.renameSync(pending, path.join(dir, PENDING));
      } catch { /* in use: tried again next start */ }
    }
    return dir;
  }
  try {
    if (!fs.existsSync(dir)) {
      fs.renameSync(old, dir);
      return dir;
    }
    // The installer may already have made the new folder to leave credentials in:
    // move the old entries across one by one. The new folder has no settings yet, so
    // the old files win (Local State holds the key that decrypts the saved API key),
    // except the installer's fresh credentials. Folders already there are kept.
    for (const name of fs.readdirSync(old)) {
      const from = path.join(old, name);
      const to = path.join(dir, name);
      if (!fs.existsSync(to)) fs.renameSync(from, to);
      else if (name === PENDING) fs.unlinkSync(from); // the installer's newer copy wins
      else if (fs.statSync(to).isFile() && fs.statSync(to).isFile() && fs.statSync(from).isFile()) {
        fs.unlinkSync(to);
        fs.renameSync(from, to);
      }
    }
    try { fs.rmdirSync(old); } catch { /* not empty: something stayed behind, left as it is */ }
    return dir;
  } catch {
    // Couldn't move (a file in use, permissions): keep using the old folder for now.
    return fs.existsSync(path.join(dir, 'settings.json')) ? dir : old;
  }
}

/**
 * The default folder for saves inside Documents: the old name if that's where saves
 * already are, so they don't split across two folders.
 * @param {string} documents
 * @returns {string}
 */
function documentsDir(documents) {
  const old = path.join(documents, OLD_DIR);
  const dir = path.join(documents, DIR);
  return fs.existsSync(old) && !fs.existsSync(dir) ? old : dir;
}

module.exports = { userDataDir, documentsDir, DIR, OLD_DIR };
