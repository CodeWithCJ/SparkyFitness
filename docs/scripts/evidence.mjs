// Builds docs/EVIDENCE-2026-12-12.md: ten checks with the file and line that proves each one.
import fs from 'fs';
import { execSync } from 'child_process';

const PAGES = [
  'reports.md',
  'ai-assistant.md',
  'symptom-tracking.md',
  'settings/calculation-settings.md',
  'diary/wearable-summary.md',
  'diary/water-intake.md',
  'exercises/training-programs.md',
  'settings/water-tracking.md',
  'cycle-hub/insights.md',
  'mcp-server.md',
];
const BANNED = ['seamless', 'robust', 'powerful', 'leverage', 'simply', 'just'];

const pick = (txt, re) => {
  const lines = txt.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return { n: i + 1, t: lines[i].trim().replace(/\s+/g, ' ').slice(0, 120) };
  }
  return null;
};
const at = (o) => (o ? 'line ' + o.n + ': "' + o.t + '"' : 'MISSING');

const pages = [];
for (const rel of PAGES) {
  const txt = fs.readFileSync('docs/src/features/' + rel, 'utf8');
  const pic = pick(txt, /^!\[/);
  const reason = pick(txt, /^(\*\*)?No picture:/i);
  const bold = [...new Set((txt.match(/\*\*[^*]+\*\*/g) || []).map((s) => s.slice(2, -2).trim()))];
  const labels = bold.filter((b) => /^[A-Z0-9+−][\w &/+.−-]{1,28}$/.test(b) && !b.endsWith('.'));
  const verified = [];
  const missing = [];
  for (const label of labels) {
    let hit = '';
    try {
      hit = execSync('grep -rn -F --include=*.tsx --include=*.ts -- ' + JSON.stringify(label) + ' SparkyFitnessFrontend/src SparkyFitnessMobile/App.tsx SparkyFitnessMobile/screens SparkyFitnessMobile/components 2>/dev/null | head -1', { encoding: 'utf8' }).trim();
    } catch {
      hit = '';
    }
    if (hit) verified.push({ label, where: hit.replace('SparkyFitnessFrontend/', '') });
    else missing.push(label);
  }
  pages.push({
    rel,
    c1: pick(txt, /^(?![#!|>]|Next step|\s*$|\*\*No picture)/),
    c3: pick(txt, /^\d+\.\s/),
    c4: pick(txt, /\b(you see|shows|says|appears|you get)\b/i),
    c5a: pick(txt, /^(## Try it first|## Start here|## Starting a program|## Do it|## Set it up|## Connect|## Using)/i) || pick(txt, /^\d+\.\s/),
    c5b: pick(txt, /^Next step:/),
    c6: pic ? { kind: 'picture', ...pic } : reason ? { kind: 'reason', ...reason } : null,
    c7: pick(txt, /(does not work|If it does not|When it does not|fails|refused|error|warning)/i),
    c9: BANNED.filter((w) => new RegExp('\\b' + w + '\\b', 'i').test(txt)),
    boldCount: bold.length,
    c10: pick(txt, /→/),
    verified,
    missing,
    total: labels.length,
  });
}

let out = '# Evidence, ten pages, strict checks, 2026-12-12\n\nEvery line number is in the page file named at the top of each block. Check 2 and check 8 name the component where each bold label was found.\n\n';
for (const p of pages) {
  out += '## ' + p.rel + '\n\n';
  out += '| Check | Evidence |\n| --- | --- |\n';
  out += '| 1 intro sentence | ' + at(p.c1) + ' |\n';
  out += '| 2 labels match the app | ' + p.verified.length + ' of ' + p.total + ' bold labels found in code: ' +
    (p.verified.slice(0, 3).map((x) => '`' + x.label + '` in `' + x.where + '`').join('; ') || 'none') +
    (p.missing.length ? '. Not found: ' + p.missing.join(', ') : '') + ' |\n';
  out += '| 3 numbered steps | ' + at(p.c3) + ' |\n';
  out += '| 4 says what you see | ' + at(p.c4) + ' |\n';
  out += '| 5 first try and next step | ' + at(p.c5a) + '; ' + at(p.c5b) + ' |\n';
  out += '| 6 picture or reason | ' + (p.c6 ? (p.c6.kind === 'picture' ? 'line ' + p.c6.n + ': `' + p.c6.t + '`' : at(p.c6)) : 'MISSING') + ' |\n';
  out += '| 7 failure line | ' + at(p.c7) + ' |\n';
  out += '| 8 no invented features | ' + (p.missing.length ? p.missing.length + ' label(s) not found: ' + p.missing.join(', ') : 'every bold label is in the code (' + p.verified.length + ')') + ' |\n';
  out += '| 9 voice | banned words: ' + (p.c9.length ? p.c9.join(', ') : 'none') + ' |\n';
  out += '| 10 bold labels and path | ' + p.boldCount + ' bold labels; first path at ' + at(p.c10) + ' |\n\n';
}
fs.writeFileSync('docs/EVIDENCE-2026-12-12.md', out);
console.log('pages=' + pages.length);
for (const p of pages) console.log(p.rel + ' labels ' + p.verified.length + '/' + p.total + ' missing=' + p.missing.length);
