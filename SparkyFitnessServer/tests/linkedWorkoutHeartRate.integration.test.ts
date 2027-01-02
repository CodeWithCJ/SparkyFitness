/**
 * Heart rate for a logged workout from the synced workout it is linked to,
 * against a real database: the query, the link and the write together.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endPool } from '../db/poolManager.js';
import { setCalorieLink } from '../services/exerciseCalorieLinkService.js';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import { attachHeartRateToLinkedWorkouts } from '../services/linkedWorkoutHeartRate.js';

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
const DAY = '2026-11-25';

describe.runIf(RUN)('linked workout heart rate (PostgreSQL)', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const insertSession = async () =>
    (
      await db.query(
        `INSERT INTO public.exercise_preset_entries
           (user_id, name, entry_date, source, created_by_user_id)
         VALUES ($1, 'Workout', $2, 'sparky', $1) RETURNING id`,
        [userId, DAY]
      )
    ).rows[0].id as string;

  const insertEntry = async (
    source: string,
    sourceId: string | null,
    presetId: string | null
  ) =>
    (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, exercise_name, duration_minutes,
            calories_burned, source, source_id, exercise_preset_entry_id)
         VALUES ($1, $2, 'Bicycling, Stationary', 13, 100, $3, $4, $5)
         RETURNING id`,
        [userId, DAY, source, sourceId, presetId]
      )
    ).rows[0].id as string;

  const insertGoogleRide = async () => {
    const id = await insertEntry('Google Health', randomUUID(), null);
    await db.query(
      `INSERT INTO public.exercise_entry_activity_details
         (exercise_entry_id, provider_name, detail_type, detail_data,
          created_by_user_id, updated_by_user_id)
       VALUES ($1, 'Google Health', 'full_activity_data', $2::jsonb, $3, $3)`,
      [
        id,
        JSON.stringify({
          exercise: {
            interval: {
              startTime: `${DAY}T12:16:00Z`,
              endTime: `${DAY}T12:29:00Z`,
            },
          },
        }),
        userId,
      ]
    );
    return id;
  };

  const averages = async (ids: string[]) =>
    (
      await db.query(
        `SELECT avg_heart_rate::float AS avg FROM public.exercise_entries
         WHERE id = ANY($1::uuid[])`,
        [ids]
      )
    ).rows.map((row: { avg: number | null }) => row.avg);

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `linked-hr-${userId}@example.test`]
    );
    await upsertSamplesByDay(
      userId,
      userId,
      'heart_rate',
      'Google Health',
      Array.from({ length: 30 }, (_, minute) => ({
        entry_date: DAY,
        timestamp: new Date(Date.parse(`${DAY}T12:10:00Z`) + minute * 60_000),
        bpm: 120,
      })),
      { mode: 'replace' }
    );
  });

  afterAll(async () => {
    for (const table of [
      'health_metric_samples',
      'exercise_entries',
      'exercise_preset_entries',
    ]) {
      await db.query(`DELETE FROM public.${table} WHERE user_id = $1`, [
        userId,
      ]);
    }
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('leaves a session of several exercises alone', async () => {
    const session = await insertSession();
    const first = await insertEntry('sparky', null, session);
    const second = await insertEntry('sparky', null, session);
    await setCalorieLink(userId, userId, first, {
      synced_entry_id: await insertGoogleRide(),
      resolution: 'sparkyfitness',
    });

    expect(
      await attachHeartRateToLinkedWorkouts(userId, { entryId: first })
    ).toBe(0);
    expect(await averages([first, second])).toEqual([null, null]);
  });

  it('fills a ride with no start time, once', async () => {
    const ride = await insertEntry('sparky', null, await insertSession());
    const synced = await insertGoogleRide();
    await setCalorieLink(userId, userId, ride, {
      synced_entry_id: synced,
      resolution: 'sparkyfitness',
    });

    const range = { startDate: DAY, endDate: DAY };
    expect(await attachHeartRateToLinkedWorkouts(userId, range)).toBe(1);
    expect(await averages([ride])).toEqual([120]);
    // Both copies can draw their chart: 12:16 to 12:29, a reading a minute.
    const tagged = await db.query(
      `SELECT s ->> 'ex' AS ex, count(*)::int AS readings
       FROM public.health_metric_samples, jsonb_array_elements(samples) s
       WHERE user_id = $1 AND s ->> 'ex' IS NOT NULL
       GROUP BY 1`,
      [userId]
    );
    expect(new Map(tagged.rows.map((row) => [row.ex, row.readings]))).toEqual(
      new Map([
        [ride, 14],
        [synced, 14],
      ])
    );
    expect(await attachHeartRateToLinkedWorkouts(userId, range)).toBe(0);
  });
});
