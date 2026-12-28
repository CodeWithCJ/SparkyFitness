/**
 * Saved breathing patterns and the pattern on a session, against a migrated
 * PostgreSQL. Skipped when no database is reachable.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BREATHING_PATTERNS_MAX } from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import {
  deleteBreathingPattern,
  listBreathingPatterns,
  saveBreathingPattern,
} from '../models/breathingPatternRepository.js';
import {
  createMindfulnessSession,
  getMindfulnessSessionById,
  updateMindfulnessSession,
} from '../models/mindfulnessRepository.js';

const userId = randomUUID();
const otherId = randomUUID();
const TIMING = { inhale: 4, hold_in: 0, exhale: 6, hold_out: 0 };

function client() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (!process.env.SPARKY_FITNESS_DB_HOST) {
    if (required) {
      throw new Error('REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST.');
    }
    return false;
  }
  const probe = client();
  try {
    await probe.connect();
    await probe.query('SELECT 1 FROM public.breathing_patterns LIMIT 0');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

describe.skipIf(!reachable)('breathing patterns (PostgreSQL)', () => {
  let db: pg.Client;

  beforeAll(async () => {
    db = client();
    await db.connect();
    for (const id of [userId, otherId]) {
      await db.query(
        `INSERT INTO public."user" (id, name, email, email_verified, created_at, updated_at)
         VALUES ($1, 'Breath Test', $2, true, now(), now())`,
        [id, `${id}@example.com`]
      );
    }
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = ANY($1)', [
      [userId, otherId],
    ]);
    await db.end();
    await endPool();
  });

  it('replaces a pattern of the same name, and keeps each person to their own', async () => {
    const first = await saveBreathingPattern(userId, {
      name: 'Evening',
      ...TIMING,
    });
    const second = await saveBreathingPattern(userId, {
      name: 'evening',
      ...TIMING,
      exhale: 8,
    });
    expect(second?.id).toBe(first?.id);
    expect(await listBreathingPatterns(userId)).toEqual([
      { id: first?.id, name: 'evening', ...TIMING, exhale: 8 },
    ]);
    expect(await listBreathingPatterns(otherId)).toEqual([]);
    expect(await deleteBreathingPattern(otherId, first?.id ?? '')).toBe(false);
  });

  it('refuses a new name at the limit but still replaces one', async () => {
    // Seeded here, not left over from another test: exactly the limit.
    await db.query('DELETE FROM public.breathing_patterns WHERE user_id = $1', [
      userId,
    ]);
    for (let i = 1; i <= BREATHING_PATTERNS_MAX; i += 1) {
      await saveBreathingPattern(userId, { name: `Pattern ${i}`, ...TIMING });
    }
    expect(
      await saveBreathingPattern(userId, { name: 'One more', ...TIMING })
    ).toBeNull();
    expect(
      await saveBreathingPattern(userId, { name: 'Pattern 1', ...TIMING })
    ).not.toBeNull();
  });

  it('keeps the pattern on a session when an edit leaves it out', async () => {
    const breath_pattern = { key: 'custom', name: 'Evening', ...TIMING };
    const created = await createMindfulnessSession(userId, {
      entry_date: '2026-12-28',
      duration_seconds: 60,
      session_type: 'breathwork',
      provider: 'manual',
      breath_pattern,
    });
    expect(created.breath_pattern).toEqual(breath_pattern);
    await updateMindfulnessSession(userId, created.id, { notes: 'Calm' });
    const read = await getMindfulnessSessionById(userId, created.id);
    expect(read).toMatchObject({ notes: 'Calm', breath_pattern });
  });
});
