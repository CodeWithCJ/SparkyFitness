/**
 * The day's main sleep against a migrated PostgreSQL (#4126): of the records
 * that are the same night, the most detailed wins, while a nap or a partial
 * record never stands in for the night.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endPool } from '../db/poolManager.js';
import { getMainSleepDays } from '../models/compareRepository.js';
import {
  MAIN_SLEEP_ORDER_SQL,
  mainSleepOrderSql,
} from '../utils/mainSleepOrderSql.js';

const userId = randomUUID();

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
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  const probe = client();
  try {
    try {
      await probe.connect();
    } catch {
      return false;
    }
    try {
      await probe.query('SELECT 1 FROM public.sleep_entries LIMIT 0');
      return true;
    } catch (error) {
      if (process.env.CI === 'true') throw error;
      return false;
    }
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

interface SleepRecord {
  day: string;
  source: string;
  /** Bedtime and wake time as ISO instants. */
  bed: string;
  wake: string;
  deep?: number;
  light?: number;
  rem?: number;
  awake?: number;
  hrv?: number;
}

describe.skipIf(!reachable)('main sleep order (PostgreSQL)', () => {
  let db: pg.Client;
  const ids = new Map<string, string>();

  const addSleep = async (key: string, r: SleepRecord) => {
    const seconds =
      (new Date(r.wake).getTime() - new Date(r.bed).getTime()) / 1000;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO sleep_entries
         (user_id, entry_date, bedtime, wake_time, duration_in_seconds,
          time_asleep_in_seconds, source, deep_sleep_seconds,
          light_sleep_seconds, rem_sleep_seconds, awake_sleep_seconds,
          avg_overnight_hrv)
       VALUES ($1, $2::date, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        userId,
        r.day,
        r.bed,
        r.wake,
        seconds,
        r.source,
        r.deep ?? 0,
        r.light ?? 0,
        r.rem ?? 0,
        r.awake ?? 0,
        r.hrv ?? null,
      ]
    );
    ids.set(key, rows[0].id);
  };

  const mainSleepIds = async (sql: string, alias = '') => {
    const { rows } = await db.query<{ day: string; id: string }>(
      `SELECT DISTINCT ON (${alias || 'sleep_entries'}.entry_date)
              TO_CHAR(${alias || 'sleep_entries'}.entry_date, 'YYYY-MM-DD') AS day,
              ${alias || 'sleep_entries'}.id
         FROM sleep_entries ${alias}
        WHERE ${alias || 'sleep_entries'}.user_id = $1
        ORDER BY ${sql}`,
      [userId]
    );
    return Object.fromEntries(rows.map((row) => [row.day, row.id]));
  };

  const staged = { deep: 3600, light: 14400, rem: 5400, awake: 600 };

  beforeAll(async () => {
    db = client();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `main-sleep-${userId}@example.test`]
    );
    // The issue's case: an 8 h phone estimate and a 7.5 h staged watch night.
    await addSleep('generic1', {
      day: '2026-04-01',
      source: 'phone',
      bed: '2026-03-31T22:00:00Z',
      wake: '2026-04-01T06:00:00Z',
    });
    await addSleep('watch1', {
      day: '2026-04-01',
      source: 'watch',
      bed: '2026-03-31T22:30:00Z',
      wake: '2026-04-01T06:00:00Z',
      ...staged,
    });
    // A generic night and a staged nap: the nap never stands in for it.
    await addSleep('night2', {
      day: '2026-04-02',
      source: 'phone',
      bed: '2026-04-01T22:00:00Z',
      wake: '2026-04-02T06:00:00Z',
    });
    await addSleep('nap2', {
      day: '2026-04-02',
      source: 'watch',
      bed: '2026-04-02T13:00:00Z',
      wake: '2026-04-02T14:00:00Z',
      deep: 600,
      light: 2400,
      rem: 600,
    });
    // A staged record that covers only part of the night is partial.
    await addSleep('night3', {
      day: '2026-04-03',
      source: 'phone',
      bed: '2026-04-02T22:00:00Z',
      wake: '2026-04-03T06:00:00Z',
    });
    await addSleep('partial3', {
      day: '2026-04-03',
      source: 'watch',
      bed: '2026-04-02T22:00:00Z',
      wake: '2026-04-03T01:00:00Z',
      ...staged,
    });
    // Two staged records of one night: the one with more measures wins.
    await addSleep('ring4', {
      day: '2026-04-04',
      source: 'ring',
      bed: '2026-04-03T22:00:00Z',
      wake: '2026-04-04T06:00:00Z',
      ...staged,
    });
    await addSleep('watch4', {
      day: '2026-04-04',
      source: 'watch',
      bed: '2026-04-03T22:10:00Z',
      wake: '2026-04-04T06:00:00Z',
      ...staged,
      hrv: 55,
    });
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('keeps the most detailed record of the night, never a nap or a partial one', async () => {
    expect(await mainSleepIds(MAIN_SLEEP_ORDER_SQL)).toEqual({
      '2026-04-01': ids.get('watch1'),
      '2026-04-02': ids.get('night2'),
      '2026-04-03': ids.get('night3'),
      '2026-04-04': ids.get('watch4'),
    });
  });

  it('orders the same way when the query names the table by an alias', async () => {
    expect(await mainSleepIds(mainSleepOrderSql('se'), 'se')).toEqual(
      await mainSleepIds(MAIN_SLEEP_ORDER_SQL)
    );
  });

  it('feeds per-day values, such as Compare, from that record', async () => {
    const days = await getMainSleepDays(userId, '2026-04-01', '2026-04-01');
    expect(days[0]?.timeAsleepSeconds).toBe(7.5 * 3600);
  });
});
