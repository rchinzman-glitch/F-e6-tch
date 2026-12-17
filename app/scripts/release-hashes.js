'use strict';
// Writes dist/SHA256SUMS.txt for this version's installers, to upload with each release:
//   npm run hashes
// Check a download on Windows with: Get-FileHash <file> -Algorithm SHA256
// or on Linux with: sha256sum -c SHA256SUMS.txt --ignore-missing
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { version } = require('../package.json');

const dist = path.join(__dirname, '..', 'dist');
const names = fs.readdirSync(dist).filter((f) => f.includes(version) && /\.(exe|deb)$/.test(f)).sort();
if (!names.length) { console.error(`No ${version} installers in ${dist}`); process.exit(1); }
const lines = names.map((f) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, f))).digest('hex')}  ${f}`);
fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
