'use strict';
// Writes the keyboard shortcut table in docs/USER_GUIDE.md from renderer/shortcuts.js,
// between the <!-- shortcuts --> and <!-- /shortcuts --> markers. npm run docs:shortcuts
const fs = require('fs');
const path = require('path');
const { SHORTCUTS, keyLabel } = require('../renderer/shortcuts.js');

const NAMES = { global: 'Everywhere', grid: 'Post grid', viewer: 'Viewer', reader: 'Reader', slideshow: 'Slideshow' };
const guide = path.join(__dirname, '..', '..', 'docs', 'USER_GUIDE.md');
const lines = [];
for (const [ctx, name] of Object.entries(NAMES)) {
  const defs = SHORTCUTS.filter((d) => d.contexts.includes(ctx));
  if (!defs.length) continue;
  lines.push('', `**${name}**`, '', '| Keys | Does |', '|---|---|');
  for (const d of defs) lines.push(`| ${d.keys.map((k) => `<kbd>${keyLabel(k)}</kbd>`).join(' or ') || 'none'} | ${d.label} |`);
}
const text = fs.readFileSync(guide, 'utf8');
const re = /(<!-- shortcuts -->)[\s\S]*?(<!-- \/shortcuts -->)/;
if (!re.test(text)) throw new Error('USER_GUIDE.md has no <!-- shortcuts --> markers');
fs.writeFileSync(guide, text.replace(re, `$1\n${lines.join('\n')}\n\n$2`));
console.log(`Wrote ${SHORTCUTS.length} shortcuts.`);
