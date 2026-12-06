/**
 * The imported-workout heart rate fill against a real database. The fill
 * reads its candidate workouts before it locks one, so the write itself has
 * to recheck, under the entry's row lock, that the workout's session still has
 * no heart rate: one entered by hand meanwhile must be kept.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import exerciseEntryService from '../services/exerciseEntryService.js';

function ownerClient() {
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
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  // It seeds and deletes users, so only ever against a test database.
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

/** One reading a minute through a 13-minute workout at 12:16 UTC. */
const READINGS = Array.from({ length: 14 }, (_, minute) => ({
  t: new Date(
    Date.parse('2026-11-25T12:16:00Z') + minute * 60_000
  ).toISOString(),
  bpm: 110 + minute,
}));

describe.runIf(RUN)('imported workout heart rate fill (PostgreSQL)', () => {
  let db: pg.Client;
  const userId = randomUUID();

  /** A Liftosaur session of two exercises; returns [timed, other]. */
  const insertSession = async (): Promise<[string, string]> => {
    const preset = (
      await db.query(
        `INSERT INTO public.exercise_preset_entries
           (user_id, name, entry_date, source)
         VALUES ($1, 'Liftosaur workout', '2026-11-25', 'Liftosaur')
         RETURNING id`,
        [userId]
      )
    ).rows[0].id as string;
    const insert = async (time: string | null, minutes: number) =>
      (
        await db.query(
          `INSERT INTO public.exercise_entries
             (user_id, entry_date, entry_time, exercise_name, duration_minutes,
              calories_burned, source, exercise_preset_entry_id)
           VALUES ($1, '2026-11-25', $2, 'Squat', $3, 100, 'Liftosaur', $4)
           RETURNING id`,
          [userId, time, minutes, preset]
        )
      ).rows[0].id as string;
    return [await insert('12:16:00', 13), await insert('12:16:00', 0)];
  };

  const heartRate = async (id: string) =>
    (
      await db.query(
        `SELECT avg_heart_rate::float AS avg, max_heart_rate::float AS max,
                (SELECT count(*)::int FROM public.exercise_entry_hr_zones z
                  WHERE z.exercise_entry_id = e.id) AS zones
         FROM public.exercise_entries e WHERE id = $1`,
        [id]
      )
    ).rows[0] as { avg: number | null; max: number | null; zones: number };

  const fill = (entryId: string) =>
    exerciseEntryService.attachWatchTelemetryToExerciseEntry(
      userId,
      userId,
      entryId,
      READINGS,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'Fitbit',
      { onlyIfSessionHasNoHeartRate: true }
    );

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `imported-hr-${userId}@example.test`]
    );
  });

  afterAll(async () => {
    await db.query(
      'DELETE FROM public.health_metric_samples WHERE user_id = $1',
      [userId]
    );
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [userId]
    );
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('writes heart rate to a session that still has none', async () => {
    const [timed] = await insertSession();

    expect(await fill(timed)).toBe(true);

    const stored = await heartRate(timed);
    expect(stored.avg).toBe(117);
    expect(stored.max).toBe(123);
    expect(stored.zones).toBeGreaterThan(0);
  });

  it('keeps an average entered by hand since the candidates were read', async () => {
    const [timed] = await insertSession();
    await db.query(
      'UPDATE public.exercise_entries SET avg_heart_rate = 98 WHERE id = $1',
      [timed]
    );

    expect(await fill(timed)).toBe(false);

    const stored = await heartRate(timed);
    expect(stored.avg).toBe(98);
    expect(stored.max).toBeNull();
    expect(stored.zones).toBe(0);
  });

  it('writes nothing when another exercise of the session has heart rate', async () => {
    const [timed, other] = await insertSession();
    await db.query(
      'UPDATE public.exercise_entries SET avg_heart_rate = 105 WHERE id = $1',
      [other]
    );

    expect(await fill(timed)).toBe(false);
    expect((await heartRate(timed)).avg).toBeNull();
  });
});
