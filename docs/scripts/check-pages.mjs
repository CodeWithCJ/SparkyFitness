// Scores each user page against the ten rules. Prints one line per page.
import fs from 'fs';
import path from 'path';

const ROOT = 'docs/src/features';
const BANNED = ['seamless', 'robust', 'powerful', 'leverage', 'simply', 'just'];
const walk = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []
  );

const rows = [];
for (const file of walk(ROOT)) {
  const rel = file.replace(ROOT + '/', '');
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const miss = [];

  // 1. First sentence says what the page is for.
  const firstPara = lines.slice(1).find((l) => l.trim() && !l.startsWith('![') && !l.startsWith('|') && !l.startsWith('#'));
  if (!firstPara) miss.push('no intro sentence');
  else if (!/[.!?]/.test(firstPara)) miss.push('intro is not a sentence');
  else if (/^(this page|this section|here you)/i.test(firstPara.trim())) miss.push('intro starts with "this page"');

  // 3 + 4. Steps and what the user sees.
  const hasSteps = /^\d+\.\s/m.test(text);
  const hasSees = /\b(you see|shows|says|appears|you get|the page)\b/i.test(text);
  if (!hasSteps) miss.push('no numbered steps');
  if (!hasSees) miss.push('does not say what you see');

  // 5. Next step line.
  if (!/^Next step:/m.test(text)) miss.push('no next step');

  // 6. Picture or a stated reason.
  const hasPic = /^!\[/m.test(text);
  const hasReason = /^(No picture|> No picture)/m.test(text);
  if (!hasPic && !hasReason) miss.push('no picture and no reason');

  // 7. Failure line: what the user sees when it does not work, and what to check.
  const failureRe = /(does not work|If it does not|When it does not|fails|refused|error|warning)/i;
  if (!failureRe.test(text)) miss.push('no failure line');

  // 9. Human voice.
  // No exemptions: a quoted label is still text the reader sees.
  const prose = text.replace(/\*\*[^*]+\*\*/g, ' ');
  const hits = BANNED.filter((w) => new RegExp('\\b' + w + '\\b', 'i').test(text));
  if (hits.length) miss.push('banned words: ' + hits.join(', '));

  // 10. Bold labels.
  const bold = (text.match(/\*\*[^*]+\*\*/g) || []).length;
  if (bold < 3) miss.push('fewer than 3 bold labels');

  rows.push([rel, miss]);
}
const open = rows.filter((r) => r[1].length);
console.log('pages=' + rows.length + ' at100=' + (rows.length - open.length) + ' open=' + open.length);
const counts = {};
for (const [, miss] of open) for (const m of miss) counts[m.split(':')[0]] = (counts[m.split(':')[0]] || 0) + 1;
console.log('top gaps: ' + Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '=' + v).join(', '));
fs.writeFileSync('/tmp/page-score.json', JSON.stringify(rows, null, 1));
