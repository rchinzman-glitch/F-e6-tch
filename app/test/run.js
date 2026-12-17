'use strict';
// Runs the end-to-end tests one after another (each starts the app with a mocked e621).
//   npm test              all of them
//   npm test -- lock tidy only those
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const dir = path.join(__dirname, 'e2e');
const all = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort();
const want = process.argv.slice(2);
const pick = want.length ? all.filter((f) => want.some((w) => f.startsWith(w))) : all;
/** The follow test has two phases (A: set up, B: after a restart). */
const runs = pick.flatMap((f) => (f === 'follow.test.js' ? [[f, 'A'], [f, 'B']] : [[f]]));

let failed = 0;
for (const [f, ...args] of runs) {
  const name = [f.replace('.test.js', ''), ...args].join(' ');
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(dir, f), ...args], { encoding: 'utf8', timeout: 10 * 60e3 });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  // At least one check must have run and passed, and none failed.
  const ok = r.status === 0 && /ALL PASS/.test(out) && /^PASS /m.test(out) && !/^FAIL /m.test(out) && !/PAGEERROR/.test(out);
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  (${Math.round((Date.now() - t0) / 1000)} s)`);
  if (!ok) console.log(out.split(/\r?\n/).filter((l) => /FAIL|CRASH|PAGEERROR|Error/.test(l)).slice(0, 20).map((l) => '      ' + l).join('\n'));
}
console.log(failed ? `\n${failed} of ${runs.length} failed` : `\nAll ${runs.length} passed`);
process.exit(failed ? 1 : 0);
