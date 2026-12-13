// Runs the strict ten checks and the content guard on one page.
// Usage: node docs/scripts/check-one.mjs diary/meals.md
import fs from 'fs';
import { execSync } from 'child_process';

const rel = process.argv[2];
if (!rel) {
  console.error('usage: node docs/scripts/check-one.mjs <path under docs/src/features>');
  process.exit(2);
}
const file = 'docs/src/features/' + rel;
const text = fs.readFileSync(file, 'utf8');
const lines = text.split('\n');
const miss = [];
const BANNED = ['seamless', 'robust', 'powerful', 'leverage', 'simply', 'just'];

const first = lines.slice(1).find((l) => l.trim() && !l.startsWith('![') && !l.startsWith('<img') && !l.startsWith('|') && !l.startsWith('#'));
if (!first) miss.push('no intro');
else if (!/[.!?]/.test(first)) miss.push('intro is not a sentence');
else if (/^(this page|this section|here you)/i.test(first.trim())) miss.push('intro starts with "this page"');

if (!/^\d+\.\s/m.test(text)) miss.push('no numbered steps');
if (!/\b(you see|shows|says|appears|you get)\b/i.test(text)) miss.push('no what-you-see');
if (!/^Next step:/m.test(text)) miss.push('no next step');
if (!/^!\[/m.test(text) && !/<img /m.test(text) && !/^(No picture|> No picture)/m.test(text)) miss.push('no picture and no reason');
if (!/(does not work|If it does not|When it does not|fails|refused|error|warning)/i.test(text)) miss.push('no failure line');
const hits = BANNED.filter((w) => new RegExp('\\b' + w + '\\b', 'i').test(text));
if (hits.length) miss.push('banned words: ' + hits.join(', '));
const bold = (text.match(/\*\*[^*]+\*\*/g) || []).length;
if (bold < 3) miss.push('fewer than 3 bold labels');

let head = null;
try {
  head = execSync('git show HEAD:' + JSON.stringify(file), { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
} catch {
  head = null;
}
const headLines = head === null ? [] : head.split('\n');
const nowSet = new Set(lines.map((l) => l.trim()));
const removed = headLines.map((l) => l.trim()).filter((t) => t && !nowSet.has(t));
const delta = head === null ? lines.length : lines.length - headLines.length;

let reasons = {};
if (fs.existsSync('docs/scripts/removal-reasons.json')) reasons = JSON.parse(fs.readFileSync('docs/scripts/removal-reasons.json', 'utf8'))[rel] || {};
const unjustified = removed.filter((r) => !reasons[r]);

console.log('page: ' + rel);
console.log('strict: ' + (miss.length ? 'OPEN - ' + miss.join('; ') : 'passes all ten'));
console.log('content: now=' + lines.length + ' head=' + (headLinks(headLines) || lines.length) + ' delta=' + delta + ' removed=' + removed.length + ' unjustified=' + unjustified.length);
for (const line of unjustified.slice(0, 12)) console.log('   removed: ' + line.slice(0, 110));
function headLinks(h) {
  return h.length;
}
