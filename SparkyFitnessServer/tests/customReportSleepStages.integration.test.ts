/**
 * Custom report sleep-stage metrics against a migrated PostgreSQL: a night a
 * source did not stage (#4126) is no data, not zero minutes.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endPool } from '../db/poolManager.js';
import { getSleepMetricDays } from '../models/customReportMetricsRepository.js';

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

describe.skipIf(!reachable)('sleep stage metrics (PostgreSQL)', () => {
  let db: pg.Client;

  const addSleep = (day: string, hours: number, deep: number, light: number) =>
    db.query(
      `INSERT INTO sleep_entries
         (user_id, entry_date, bedtime, wake_time, duration_in_seconds,
          time_asleep_in_seconds, source, deep_sleep_seconds,
          light_sleep_seconds, rem_sleep_seconds, awake_sleep_seconds)
       VALUES ($1, $2::date, $2::date + time '00:00',
               $2::date + make_interval(hours => $3), $3 * 3600, $3 * 3600,
               'test', $4, $5, 0, 600)`,
      [userId, day, hours, deep, light]
    );

  beforeAll(async () => {
    db = client();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `sleep-stages-${userId}@example.test`]
    );
    // A staged night, then an unstaged night with a staged nap on the same day.
    await addSleep('2026-03-01', 8, 3600, 7200);
    await addSleep('2026-03-02', 8, 0, 0);
    await addSleep('2026-03-02', 1, 900, 900);
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('leaves the unstaged night out rather than counting zero or a nap', async () => {
    const light = await getSleepMetricDays(
      userId,
      'lightSleepMinutes',
      '2026-03-01',
      '2026-03-02'
    );
    expect(light).toEqual({ '2026-03-01': 120 });
  });

  it('still reports awake time for the unstaged night', async () => {
    const awake = await getSleepMetricDays(
      userId,
      'awakeSleepMinutes',
      '2026-03-01',
      '2026-03-02'
    );
    expect(awake).toEqual({ '2026-03-01': 10, '2026-03-02': 10 });
  });
});
