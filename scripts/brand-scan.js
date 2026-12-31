'use strict';
// Fails if any third-party brand name appears anywhere in the repo.
// Names are assembled from fragments so this file stays clean itself.
const fs = require('fs');
const path = require('path');
const frag = (...parts) => parts.join('');
const BRANDS = [
  frag('band', 'lab'), frag('able', 'ton'), frag('pro ', 'tools'),
  frag('fl ', 'studio'), frag('fruity', 'loops'), frag('logic ', 'pro'),
  frag('garage', 'band'), frag('cub', 'ase'), frag('rea', 'per'),
  frag('sun', 'o'), frag('udi', 'o'), frag('distro', 'kid'),
  frag('united', 'masters'), frag('spot', 'ify'), frag('sound', 'cloud'),
  frag('you', 'tube'), frag('tik', 'tok'), frag('insta', 'gram'),
  frag('studio ', 'one'), frag('grok', 'bot'), frag('chat', 'gpt'),
  frag('open', 'ai'), frag('anthro', 'pic'), frag('clau', 'de'),
  frag('gem', 'ini'), frag('eleven', 'labs'), frag('waves ', 'audio'),
  frag('izot', 'ope'), frag('native ', 'instruments'), frag('ser', 'um'),
  frag('xf', 'er'), frag('loop', 'masters'),
];
const root = path.join(__dirname, '..');
let hits = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'data') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      const text = fs.readFileSync(full, 'utf8').toLowerCase();
      for (const brand of BRANDS) {
        const re = new RegExp('\\b' + brand.replace(/ /g, '\\s+') + '\\b');
        if (re.test(text)) {
          console.error('BRAND HIT: ' + brand + ' in ' + path.relative(root, full));
          hits++;
        }
      }
    }
  }
}
walk(root);
if (hits) { console.error(hits + ' brand hits'); process.exit(1); }
console.log('brand scan clean: no third-party brand names in repo');
