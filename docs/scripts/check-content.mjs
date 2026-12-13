// Fails a page when content went down against git HEAD without a written reason.
// Usage: node docs/scripts/check-content.mjs [--verbose]
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const ROOT = 'docs/src/features';
const REASONS_FILE = 'docs/scripts/removal-reasons.json';
const reasons = fs.existsSync(REASONS_FILE) ? JSON.parse(fs.readFileSync(REASONS_FILE, 'utf8')) : {};
const verbose = process.argv.includes('--verbose');

const walk = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []
  );

const headOf = (rel) => {
  try {
    return execSync('git show HEAD:' + JSON.stringify('docs/src/features/' + rel), { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
};

const rows = [];
for (const file of walk(ROOT).sort()) {
  const rel = file.replace(ROOT + '/', '');
  const now = fs.readFileSync(file, 'utf8');
  const head = headOf(rel);
  if (head === null) {
    rows.push({ rel, added: true, removed: [], delta: now.split('\n').length, missingReason: [] });
    continue;
  }
  const nowLines = new Set(now.split('\n').map((l) => l.trim()));
  const headLines = head.split('\n');
  const removed = [];
  for (const line of headLines) {
    const t = line.trim();
    if (!t) continue;
    if (nowLines.has(t)) continue;
    removed.push(t);
  }
  const allowed = reasons[rel] || {};
  const missingReason = removed.filter((r) => !allowed[r]);
  rows.push({ rel, removed, delta: now.split('\n').length - headLines.length, missingReason });
}

const bad = rows.filter((r) => r.missingReason.length);
const thinner = rows.filter((r) => r.delta < 0);
console.log('pages=' + rows.length + ' pagesWithUnjustifiedRemoval=' + bad.length + ' thinnerThanHead=' + thinner.length);
console.log('removedLines=' + rows.reduce((n, r) => n + r.removed.length, 0) + ' unjustified=' + rows.reduce((n, r) => n + r.missingReason.length, 0));
for (const r of bad) {
  console.log('OPEN ' + r.rel + ' delta=' + r.delta);
  for (const line of r.missingReason.slice(0, 8)) console.log('   - ' + line.slice(0, 110));
}
if (verbose) for (const r of thinner) console.log('THIN ' + r.rel + ' delta=' + r.delta);
fs.writeFileSync('/tmp/content-score.json', JSON.stringify(rows, null, 1));
process.exitCode = bad.length || thinner.length ? 1 : 0;
