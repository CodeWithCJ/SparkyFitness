// Writes the page scorecard into docs/PROGRESS.md.
import fs from 'fs';
const rows = JSON.parse(fs.readFileSync('/tmp/page-score.json', 'utf8'));
const SPECIAL = {
  'diary/wearable-summary.md': 'Blocked: no picture until the server runs Reset sample data',
  'settings/oauth-clients.md': 'Blocked: no picture until the server turns on Remote MCP OAuth',
  'comparison.md': 'No picture needed: the page compares other products',
};
const out = ['', '## Scorecard, 2026-12-12', '', 'A page is 100 or it is open with what is missing. Progress is the count at 100.', '', '| Page | Status |', '| --- | --- |'];
let at100 = 0, open = 0, blocked = 0, noPic = 0;
for (const [page, miss] of rows.sort((a, b) => a[0].localeCompare(b[0]))) {
  const key = page.replace(/\.md$/, '.md');
  let status;
  if (miss.length) { status = 'open: ' + miss.join('; '); open++; }
  else {
    at100++;
    if (SPECIAL[key]) { status = '100. ' + SPECIAL[key]; if (key !== 'comparison.md') blocked++; else noPic++; }
    else status = '100';
  }
  out.push(`| ${page} | ${status} |`);
}
out.push('', 'Counts: ' + at100 + ' pages at 100, ' + open + ' open. Of the 100s, ' + blocked + ' are blocked on a server action and ' + noPic + ' needs no picture.');
fs.appendFileSync('docs/PROGRESS.md', out.join('\n') + '\n');
console.log('at100=' + at100 + ' open=' + open + ' blocked=' + blocked + ' noPictureNeeded=' + noPic);
