'use strict';
// JPEG XL (libjxl cjxl/djxl) for Compact: JPEGs are recompressed losslessly
// (--lossless_jpeg=1), which keeps the data needed to rebuild the exact original
// file, byte for byte, with djxl.

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const settings = require('./settings');
const { isLocalPath } = require('./util');

/** @typedef {{ cjxl: string, djxl: string, dir: string }} JxlTools */

/** Folders to look in for cjxl/djxl, most specific first. */
function candidateDirs() {
  /** @type {string[]} */
  const dirs = [];
  const set = settings.get().jxlDir;
  if (set && isLocalPath(set)) dirs.push(set); // never a network folder
  // Bundled with the installed app (resources\tools\jxl).
  if (process.resourcesPath) dirs.push(path.join(process.resourcesPath, 'tools', 'jxl'));
  dirs.push(path.join(__dirname, '..', 'tools', 'jxl'));
  const la = process.env.LOCALAPPDATA;
  if (la) {
    dirs.push(path.join(la, 'Microsoft', 'WinGet', 'Links'));
    const pk = path.join(la, 'Microsoft', 'WinGet', 'Packages');
    try {
      for (const d of fs.readdirSync(pk)) if (/^libjxl\./i.test(d)) {
        dirs.push(path.join(pk, d, 'x64-windows-static', 'bin'), path.join(pk, d, 'bin'), path.join(pk, d));
      }
    } catch { /* no WinGet packages folder */ }
  }
  for (const d of String(process.env.PATH || '').split(path.delimiter)) if (d) dirs.push(d);
  return dirs;
}

// The search walks several folders, so its answer is kept until the jxlDir setting
// changes or the tools it found disappear.
/** @type {{ key: string, tools: JxlTools | null } | null} */
let found = null;
/** @returns {JxlTools | null} */
function find() {
  const key = settings.get().jxlDir || '';
  if (found && found.key === key && (found.tools === null || (fs.existsSync(found.tools.cjxl) && fs.existsSync(found.tools.djxl)))) return found.tools;
  found = { key, tools: search() };
  return found.tools;
}

/** @returns {JxlTools | null} */
function search() {
  const ext = process.platform === 'win32' ? '.exe' : '';
  for (const d of candidateDirs()) {
    const c = path.join(d, 'cjxl' + ext), dj = path.join(d, 'djxl' + ext);
    if (fs.existsSync(c) && fs.existsSync(dj)) return { cjxl: c, djxl: dj, dir: d };
  }
  return null;
}

/**
 * @param {string} exe
 * @param {string[]} args
 * @returns {Promise<void>}
 */
function run(exe, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsHide: true });
    /** @type {Buffer[]} */
    const err = [];
    p.stderr.on('data', (d) => err.push(d));
    p.stdout.on('data', () => { /* drained so the tool never blocks on a full pipe */ });
    p.on('error', reject);
    p.on('close', (code) => code === 0 ? resolve() : reject(new Error(`${path.basename(exe)} failed (${code}): ${Buffer.concat(err).toString().trim().slice(-300)}`)));
  });
}

/** @param {Buffer} buf */
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

/**
 * Converts a JPEG to JPEG XL next to it (<file>.jxl, the name it gets in the archive),
 * rebuilds it from the .jxl and checks the rebuilt bytes against expectMd5. Returns the
 * .jxl path and size (the caller removes it), or null when this JPEG can't be stored
 * losslessly. A <file>.jxl already there can only be a leftover of a run that crashed
 * (compact holds the folder lock, and nothing else writes that name), so it is replaced.
 * @param {string} jpgPath
 * @param {string} expectMd5
 * @returns {Promise<{ path: string, size: number } | null>}
 */
async function encodeVerified(jpgPath, expectMd5) {
  const tools = find();
  if (!tools) throw new Error('JPEG XL tools (cjxl/djxl) weren\'t found.');
  const out = jpgPath + '.jxl';
  await fsp.rm(out, { force: true });
  const back = path.join(os.tmpdir(), `e6jxl-${process.pid}-${crypto.randomBytes(6).toString('hex')}.jpg`);
  try {
    await run(tools.cjxl, [jpgPath, out, '--lossless_jpeg=1', '-e', '7', '--quiet']);
    await run(tools.djxl, [out, back, '--quiet']);
    const ok = md5(await fsp.readFile(back)) === expectMd5;
    if (!ok) { await fsp.rm(out, { force: true }); return null; }
    const st = await fsp.stat(out);
    return { path: out, size: st.size };
  } catch {
    await fsp.rm(out, { force: true });
    return null;
  } finally {
    await fsp.rm(back, { force: true });
  }
}

/**
 * Rebuilds the original JPEG from a lossless JPEG XL file, file to file.
 * @param {string} jxlFile
 * @param {string} jpgFile
 */
async function decodeFile(jxlFile, jpgFile) {
  const tools = find();
  if (!tools) throw new Error('JPEG XL tools (cjxl/djxl) weren\'t found, so this archived JPEG can\'t be opened.');
  await run(tools.djxl, [jxlFile, jpgFile, '--quiet']);
}

module.exports = { find, encodeVerified, decodeFile };
