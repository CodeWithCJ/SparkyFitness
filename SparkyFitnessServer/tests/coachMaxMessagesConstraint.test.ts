import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_COACH_MESSAGES_PER_DAY } from '@workspace/shared';

const MIGRATIONS = path.join(__dirname, '../db/migrations');

// The last migration that (re)defines the check wins, since migrations run in
// filename order.
function latestMaxMessagesCheck(): { min: number; max: number } {
  let found: { min: number; max: number } | undefined;
  for (const file of readdirSync(MIGRATIONS).sort()) {
    if (!file.endsWith('.sql')) continue;
    const sql = readFileSync(path.join(MIGRATIONS, file), 'utf-8');
    const re =
      /ADD CONSTRAINT chk_coach_profile_max_messages\s+CHECK\s*\(\s*max_messages_per_day BETWEEN (\d+) AND (\d+)\s*\)/gi;
    for (const m of sql.matchAll(re)) {
      found = { min: Number(m[1]), max: Number(m[2]) };
    }
  }
  if (!found) throw new Error('chk_coach_profile_max_messages not found');
  return found;
}

describe('coach_profile max_messages_per_day check', () => {
  it('accepts every value the API schema accepts', () => {
    // The settings screens and PUT /coaches/profile allow 1..MAX; a narrower
    // database check turns a valid save into a 500.
    expect(latestMaxMessagesCheck()).toEqual({
      min: 1,
      max: MAX_COACH_MESSAGES_PER_DAY,
    });
  });
});
