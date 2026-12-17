'use strict';
// 7-Zip integration for Compact: the copy bundled with the Windows app, else an installed 7-Zip.
// Archives are LZMA2 at maximum level, non-solid so one file can be read back quickly.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');
const settings = require('./settings');
const { isLocalPath } = require('./util');

/** @type {string[]} */
const CANDIDATES = /** @type {string[]} */ ([
  // Bundled with the installed app, then a staged copy in a dev checkout.
  process.platform === 'win32' && process.resourcesPath && path.join(process.resourcesPath, 'tools', '7zip', '7z.exe'),
  process.platform === 'win32' && path.join(__dirname, '..', 'tools', '7zip', '7z.exe'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, '7-Zip', '7z.exe'),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], '7-Zip', '7z.exe'),
  process.env.ProgramW6432 && path.join(process.env.ProgramW6432, '7-Zip', '7z.exe'),
].filter(Boolean));

/**
 * A configured 7-Zip must be an absolute path to a program named 7z, 7za or 7zz.
 * @param {string} p
 */
function isSevenZipPath(p) {
  return isLocalPath(p) && /^7z[az]?(\.exe)?$/i.test(path.basename(p));
}

// Kept until the sevenZipPath setting changes or the program disappears.
/** @type {{ key: string, exe: string | null } | null} */
let found = null;
/** @returns {string | null} the 7-Zip program, or null when there is none */
function find() {
  const key = settings.get().sevenZipPath || '';
  if (found && found.key === key && (found.exe === null || fs.existsSync(found.exe))) return found.exe;
  found = { key, exe: search() };
  return found.exe;
}

/** @returns {string | null} */
function search() {
  const set = settings.get().sevenZipPath;
  if (set && isSevenZipPath(set) && fs.existsSync(set) && !isP7zip(set)) return set;
  for (const c of CANDIDATES) if (fs.existsSync(c)) return c;
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    // Linux: the 7zip package gives 7zz (and on newer releases 7z); p7zip's 7z is skipped.
    for (const exe of process.platform === 'win32' ? ['7z.exe', '7za.exe', '7zz.exe'] : ['7zz', '7z', '7za']) {
      const p = path.join(dir, exe);
      if (dir && fs.existsSync(p) && !isP7zip(p)) return p;
    }
  }
  return null;
}

/**
 * p7zip (the old Linux port, last released as 16.02 in 2016) has known security holes and
 * reads the archives Compact makes from library folders, so it is never used: Linux takes
 * the 7zip package (7zz) instead. Its 7z/7za are small scripts that run /usr/lib/p7zip/.
 * @param {string} p
 */
function isP7zip(p) {
  if (process.platform === 'win32') return false;
  try {
    if (/[\\/]p7zip[\\/]/.test(fs.realpathSync(p))) return true;
    const st = fs.statSync(p);
    if (st.size > 4096) return false;
    return /p7zip/.test(fs.readFileSync(p, 'latin1'));
  } catch { return false; }
}

const NOT_FOUND = '7-Zip wasn\'t found. Install it (Linux: sudo apt install 7zip; the older p7zip isn\'t used) or set its path in Settings';

/**
 * Runs 7-Zip and returns its output: raw bytes with collect, otherwise text.
 * @overload
 * @param {string[]} args
 * @param {{ cwd?: string, collect: true }} opts
 * @returns {Promise<Buffer>}
 */
/**
 * @overload
 * @param {string[]} args
 * @param {{ cwd?: string, collect?: false }} [opts]
 * @returns {Promise<string>}
 */
/**
 * @param {string[]} args
 * @param {{ cwd?: string, collect?: boolean }} [opts]
 * @returns {Promise<Buffer | string>}
 */
// Running 7-Zip processes, so they can be stopped when the app quits.
/** @type {Set<import('child_process').ChildProcess>} */
const children = new Set();
function killAll() { for (const c of children) c.kill(); }

/**
 * Runs 7-Zip. With toFile, stdout is streamed into that file instead of collected.
 * @param {string[]} args
 * @param {{ cwd?: string, collect?: boolean, toFile?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<any>}
 */
function run(args, { cwd, collect = false, toFile, timeoutMs = 6 * 3600e3 } = {}) {
  const exe = find();
  if (!exe) return Promise.reject(new Error(NOT_FOUND));
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd, windowsHide: true });
    children.add(p);
    const timer = setTimeout(() => p.kill(), timeoutMs);
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    let written = 0;
    /** @type {fs.WriteStream | null} */
    const sink = toFile ? fs.createWriteStream(toFile) : null;
    let sinkError = /** @type {Error | null} */ (null);
    if (sink) {
      sink.on('error', (e) => { sinkError = e; p.kill(); });
      p.stdout.on('data', (d) => { written += d.length; });
      p.stdout.pipe(sink);
    } else p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { if (err.length < 64) err.push(d); });
    p.on('error', (e) => { clearTimeout(timer); children.delete(p); sink?.destroy(); reject(e); });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      children.delete(p);
      const finish = () => {
        const stdout = Buffer.concat(out);
        if (sinkError) return reject(sinkError);
        if (code !== 0) return reject(new Error(`7-Zip ${signal ? 'was stopped' : `exited with code ${code}`}: ${Buffer.concat(err).toString().trim() || stdout.toString().trim().slice(-400)}`));
        resolve(sink ? written : collect ? stdout : stdout.toString('utf8'));
      };
      if (sink && !sink.closed) sink.end(finish); else finish();
    });
  });
}

/**
 * Packs files into a new archive, written to <archive>.part and renamed when complete.
 * @param {string} archive
 * @param {string} cwd    the folder the files are in
 * @param {string[]} names bare file names inside cwd
 */
async function create(archive, cwd, names) {
  const list = archive + '.list';
  await fsp.writeFile(list, names.join('\r\n'), 'utf8');
  const tmp = archive + '.part';
  await fsp.rm(tmp, { force: true });
  try {
    await run(['a', '-t7z', '-mx=9', '-m0=LZMA2', '-ms=off', '-mmt=on', '-bd', '-y', '-scsUTF-8', tmp, `@${list}`], { cwd });
    await fsp.rename(tmp, archive);
  } finally {
    await fsp.rm(list, { force: true });
    await fsp.rm(tmp, { force: true });
  }
}

/** @typedef {{ size: number, packed: number | null, crc: string }} ArchiveEntry */

/**
 * Runs 7-Zip's own test (decompresses everything, checks stored CRCs), then lists entries.
 * @param {string} archive
 * @returns {Promise<Map<string, ArchiveEntry>>}
 */
async function testAndList(archive) {
  await test(archive);
  return list(archive);
}

/** 7-Zip's full test: decompresses everything and checks the stored CRCs. @param {string} archive */
async function test(archive) { await run(['t', '-bd', archive]); }

/**
 * Lists the entries (reads only the archive's index).
 * @param {string} archive
 * @returns {Promise<Map<string, ArchiveEntry>>}
 */
async function list(archive) {
  const txt = await run(['l', '-slt', '-ba', '-sccUTF-8', archive]);
  /** @type {Map<string, ArchiveEntry>} */
  const entries = new Map();
  for (const block of txt.split(/\r?\n\r?\n/)) {
    /** @type {Record<string, string>} */
    const f = {};
    for (const line of block.split(/\r?\n/)) { const i = line.indexOf(' = '); if (i > 0) f[line.slice(0, i)] = line.slice(i + 3); }
    if (f.Path && f.Attributes?.includes('D') !== true) {
      entries.set(f.Path, { size: Number(f.Size), packed: f['Packed Size'] ? Number(f['Packed Size']) : null, crc: (f.CRC || '').toLowerCase() || (Number(f.Size) === 0 ? '00000000' : '') });
    }
  }
  return entries;
}

/**
 * @param {string} archive
 * @param {string} name
 * @returns {Promise<Buffer>}
 */
/**
 * Extracts one entry into dest (streamed, never held in memory).
 * @param {string} archive
 * @param {string} name
 * @param {string} dest
 */
async function extractTo(archive, name, dest) {
  const bytes = await run(['e', '-so', '-bd', '-sccUTF-8', archive, '--', name], { toFile: dest, timeoutMs: 10 * 60e3 });
  // 7-Zip exits 0 with no output when the name matches nothing.
  if (!bytes) throw new Error(`${name} not found in ${path.basename(archive)}`);
}

module.exports = { find, create, test, list, testAndList, extractTo, killAll, isSevenZipPath, NOT_FOUND };
