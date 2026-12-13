// Scores all pages with the strict ten checks and writes the honest scorecard into PROGRESS.md.
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const ROOT = 'docs/src/features';
const BANNED = ['seamless', 'robust', 'powerful', 'leverage', 'simply', 'just'];
const walk = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []
  );

const pick = (txt, re) => {
  const lines = txt.split('\n');
  for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return { n: i + 1, t: lines[i].trim().slice(0, 100) };
  return null;
};

const cache = new Map();
const inCode = (label) => {
  if (cache.has(label)) return cache.get(label);
  let hit = '';
  try {
    hit = execSync('grep -rl -F --include=*.tsx --include=*.ts -- ' + JSON.stringify(label) + ' SparkyFitnessFrontend/src SparkyFitnessMobile/App.tsx SparkyFitnessMobile/screens SparkyFitnessMobile/components 2>/dev/null | head -1', { encoding: 'utf8' }).trim();
  } catch {
    hit = '';
  }
  cache.set(label, hit);
  return hit;
};

const rows = [];
for (const file of walk(ROOT).sort()) {
  const rel = file.replace(ROOT + '/', '');
  const txt = fs.readFileSync(file, 'utf8');
  const open = [];
  const c1 = pick(txt, /^(?![#!|>]|Next step|\s*$|\*\*No picture)/);
  if (!c1) open.push('no intro');
  if (!pick(txt, /^\d+\.\s/)) open.push('no steps');
  if (!pick(txt, /\b(you see|shows|says|appears|you get)\b/i)) open.push('no seen-after line');
  if (!pick(txt, /^Next step:/)) open.push('no next step');
  const hasPic = !!pick(txt, /^!\[/);
  const hasReason = !!pick(txt, /^(\*\*)?No picture:/i);
  if (!hasPic && !hasReason) open.push('no picture or reason');
  if (!pick(txt, /(does not work|If it does not|When it does not|fails|refused|error|warning)/i)) open.push('no failure line');
  const bad = BANNED.filter((w) => new RegExp('\\b' + w + '\\b', 'i').test(txt));
  if (bad.length) open.push('banned: ' + bad.join(','));
  const bold = [...new Set((txt.match(/\*\*[^*]+\*\*/g) || []).map((s) => s.slice(2, -2).trim()))];
  if (bold.length < 3) open.push('under 3 bold labels');
  const labels = bold.filter((b) => /^[A-Z0-9+−][\w &/+.−-]{1,28}$/.test(b) && !b.endsWith('.'));
  const unproven = labels.filter((l) => !inCode(l));
  if (unproven.length) open.push('labels not in code (' + unproven.length + '): ' + unproven.slice(0, 4).join(', '));
  rows.push([rel, open, bold.length, labels.length, unproven.length]);
}

const at100 = rows.filter((r) => r[1].length === 0);
const openRows = rows.filter((r) => r[1].length);

const out = [
  '',
  '## Scorecard, strict rule and evidence, 2026-12-12',
  '',
  'A page is 100 only when the strict checker passes and every bold label is found in the app code. Anything else is listed with what is missing.',
  '',
  'Counts: ' + at100.length + ' pages at 100, ' + openRows.length + ' open.',
  '',
  '| Page | Status |',
  '| --- | --- |',
  ...rows.map(([rel, open]) => '| ' + rel + ' | ' + (open.length ? 'open: ' + open.join('; ') : '100') + ' |'),
];
fs.writeFileSync('/tmp/scorecard.md', out.join('\n') + '\n');
fs.writeFileSync('/tmp/scorecard.json', JSON.stringify(rows, null, 1));
console.log('pages=' + rows.length + ' at100=' + at100.length + ' open=' + openRows.length);
const reasons = {};
for (const [, open] of openRows) for (const o of open) {
  const k = o.split(':')[0].split(' (')[0];
  reasons[k] = (reasons[k] || 0) + 1;
}
console.log('reasons: ' + Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '=' + v).join(', '));
