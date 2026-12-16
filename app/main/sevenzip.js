'use strict';
// 7-Zip integration for Compact. Uses the installed 7z.exe (7-Zip is not bundled).
// Archives are LZMA2 at maximum level, non-solid so one file can be read back quickly.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');
const settings = require('./settings');

const CANDIDATES = [
  // Bundled with the installed app, then a staged copy in a dev checkout.
  process.platform === 'win32' && process.resourcesPath && path.join(process.resourcesPath, 'tools', '7zip', '7z.exe'),
  process.platform === 'win32' && path.join(__dirname, '..', 'tools', '7zip', '7z.exe'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, '7-Zip', '7z.exe'),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], '7-Zip', '7z.exe'),
  process.env.ProgramW6432 && path.join(process.env.ProgramW6432, '7-Zip', '7z.exe'),
].filter(Boolean);

// Kept until the sevenZipPath setting changes or the program disappears.
let found = null;
function find() {
  const key = settings.get().sevenZipPath || '';
  if (found && found.key === key && (found.exe === null || fs.existsSync(found.exe))) return found.exe;
  found = { key, exe: search() };
  return found.exe;
}

function search() {
  const set = settings.get().sevenZipPath;
  if (set && fs.existsSync(set)) return set;
  for (const c of CANDIDATES) if (fs.existsSync(c)) return c;
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    // Linux: the 7zip package gives 7zz (and on newer releases 7z); p7zip-full gives 7z.
    for (const exe of process.platform === 'win32' ? ['7z.exe', '7za.exe', '7zz.exe'] : ['7zz', '7z', '7za']) {
      const p = path.join(dir, exe);
      if (dir && fs.existsSync(p)) return p;
    }
  }
  return null;
}

function run(args, { cwd, collect = false } = {}) {
  const exe = find();
  if (!exe) return Promise.reject(new Error('7-Zip was not found. Install it (Linux: sudo apt install 7zip) or set its path in Settings.'));
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd, windowsHide: true });
    const out = [], err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', reject);
    p.on('close', (code) => {
      const stdout = Buffer.concat(out);
      if (code !== 0) return reject(new Error(`7-Zip exited with code ${code}: ${Buffer.concat(err).toString().trim() || stdout.toString().trim().slice(-400)}`));
      resolve(collect ? stdout : stdout.toString('utf8'));
    });
  });
}

// files: bare names inside cwd.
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

// Runs 7-Zip's own test (decompresses everything, checks stored CRCs), then lists entries.
async function testAndList(archive) {
  await run(['t', '-bd', archive]);
  const txt = await run(['l', '-slt', '-ba', '-sccUTF-8', archive]);
  const entries = new Map();
  for (const block of txt.split(/\r?\n\r?\n/)) {
    const f = {};
    for (const line of block.split(/\r?\n/)) { const i = line.indexOf(' = '); if (i > 0) f[line.slice(0, i)] = line.slice(i + 3); }
    if (f.Path && f.Attributes?.includes('D') !== true) {
      entries.set(f.Path, { size: Number(f.Size), packed: f['Packed Size'] ? Number(f['Packed Size']) : null, crc: (f.CRC || '').toLowerCase() || (Number(f.Size) === 0 ? '00000000' : '') });
    }
  }
  return entries;
}

async function readEntry(archive, name) {
  const buf = await run(['e', '-so', '-bd', '-sccUTF-8', archive, '--', name], { collect: true });
  // 7-Zip exits 0 with no output when the name matches nothing.
  if (!buf.length) throw new Error(`${name} not found in ${path.basename(archive)}`);
  return buf;
}

module.exports = { find, create, testAndList, readEntry };
