import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(
  join(
    here,
    '../db/migrations/20261207120000_batch1_import_and_garmin_fixes.sql'
  ),
  'utf8'
);
// Statements only, not the rationale in the comments.
const sql = raw
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n');

describe('Garmin recovery time migration (#3847)', () => {
  it('converts every Garmin row, not only large values', () => {
    const update = sql.slice(sql.indexOf('UPDATE public.daily_health_metrics'));
    // A value-based selection would leave a short recovery (45 minutes) as 45 hours.
    expect(update).not.toMatch(/recovery_time_hours\s*>\s*\d+/);
    expect(update).toMatch(/ROUND\(recovery_time_hours\s*\/\s*60\.0\)/);
    expect(update).toMatch(/source_provider\s*=\s*'garmin'/);
  });

  it('runs the conversion once, guarded by a marker it then sets', () => {
    expect(sql).toMatch(/NOT LIKE '%\[garmin-minutes-converted\]%'/);
    expect(sql).toMatch(
      /COMMENT ON COLUMN public\.daily_health_metrics\.recovery_time_hours/
    );
    // The marker is written in the same block as the update.
    const block = sql.slice(sql.indexOf('DO $$'));
    expect(block.indexOf('UPDATE')).toBeLessThan(block.indexOf('COMMENT ON'));
  });

  it('relabels only a category fed solely by Garmin', () => {
    expect(sql).toMatch(/m\.source = 'garmin'/);
    expect(sql).toMatch(/m\.source <> 'garmin'/);
  });
});
