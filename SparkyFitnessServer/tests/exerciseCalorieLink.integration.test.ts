/**
 * Linking a logged workout to the same strength session synced from a watch
 * (#2353) treats the synced session, several exercise entries under one
 * exercise_preset_entry_id as Garmin writes them, as one workout. These tests
 * run the service as the app role, so the real SQL, grants and row-level
 * security apply, and check what is persisted on every entry of both sides.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { CalorieLinkResolution } from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import {
  clearCalorieLink,
  getCalorieLinkSuggestions,
  restoreRememberedCalorieLinks,
  setCalorieLink,
} from '../services/exerciseCalorieLinkService.js';
import exerciseEntryRepository, {
  deleteExerciseEntry,
} from '../models/exerciseEntry.js';
import { getTrainingLoadSessions } from '../models/reportRepository.js';
import { getStrengthVolumeDays } from '../models/compareRepository.js';
import { createShoe, getShoes } from '../models/shoeRepository.js';
import { deleteSyncedDataBySource } from '../models/syncedDataRepository.js';
import {
  createBike,
  createBikeComponent,
  getBikeById,
  getBikes,
} from '../models/bikeRepository.js';
import { getEntriesWithDistance } from '../models/runGoalRepository.js';
import yearInReviewRepository from '../models/yearInReviewRepository.js';
import exerciseStatsService from '../services/exerciseStatsService.js';
import { getExerciseMetricDays } from '../models/customReportMetricsRepository.js';
import { createLoggedWorkoutForEntry } from '../services/loggedWorkoutForEntryService.js';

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

const DAY = '2026-10-23';

interface Seeded {
  manualId: string;
  syncedIds: [string, string];
  syncedPresetId: string;
}

describe.runIf(RUN)('linking a synced strength session', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const insertPreset = async (name: string, source: string) =>
    (
      await db.query(
        `INSERT INTO public.exercise_preset_entries
           (user_id, name, entry_date, source, created_by_user_id)
         VALUES ($1, $2, $3, $4, $1)
         RETURNING id`,
        [userId, name, DAY, source]
      )
    ).rows[0].id as string;

  const insertEntry = async (
    name: string,
    calories: number,
    source: string,
    sourceId: string | null,
    presetId: string | null,
    sortOrder: number,
    time: string
  ) =>
    (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, entry_time, exercise_name, duration_minutes,
            calories_burned, sort_order, source, source_id,
            exercise_preset_entry_id)
         VALUES ($1, $2, $3, $4, 30, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          userId,
          DAY,
          time,
          name,
          calories,
          sortOrder,
          source,
          sourceId,
          presetId,
        ]
      )
    ).rows[0].id as string;

  // A logged workout of 475, and a synced Garmin session of two entries
  // (300 + 275 = 575) that overlaps it.
  const seed = async (): Promise<Seeded> => {
    const manualId = await insertEntry(
      'Bench Press',
      475,
      'manual',
      null,
      null,
      0,
      '10:00'
    );
    const syncedPresetId = await insertPreset('Strength', 'garmin');
    const a = await insertEntry(
      'Squat',
      300,
      'garmin',
      '9001_0',
      syncedPresetId,
      0,
      '10:05'
    );
    const b = await insertEntry(
      'Row',
      275,
      'garmin',
      '9001_1',
      syncedPresetId,
      1,
      '10:20'
    );
    return { manualId, syncedIds: [a, b], syncedPresetId };
  };

  const rows = async (ids: string[]) =>
    (
      await db.query(
        `SELECT id, calories_burned::float8 AS calories_burned,
                calories_applied::float8 AS calories_applied,
                calorie_link_id, calorie_link_resolution
         FROM public.exercise_entries
         WHERE id = ANY($1::uuid[])`,
        [ids]
      )
    ).rows as Array<{
      id: string;
      calories_burned: number;
      calories_applied: number | null;
      calorie_link_id: string | null;
      calorie_link_resolution: string | null;
    }>;

  const clean = async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [userId]
    );
  };

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `calorie-link-${userId}@example.test`]
    );
    await db.query(
      'INSERT INTO public.user_preferences (user_id) VALUES ($1)',
      [userId]
    );
  });

  beforeEach(clean);

  afterAll(async () => {
    await clean();
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('offers the session once, with its calories summed, whichever entry anchors it', async () => {
    const { manualId, syncedIds } = await seed();

    const result = await getCalorieLinkSuggestions(userId, userId, manualId);

    expect(result.manual_total_calories).toBe(475);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: syncedIds[0],
      name: 'Strength',
      source: 'garmin',
      start_time: '10:05',
      duration_minutes: 60,
      calories_burned: 575,
      match: 'overlap',
    });
  });

  // Manual 475 against synced 575: `higher` keeps the synced side only when the
  // whole session's total is compared, `average` is (475 + 575) / 2.
  it.each<
    [CalorieLinkResolution, number | undefined, number | null, number | null]
  >([
    ['sparkyfitness', undefined, null, 0],
    ['synced', undefined, 0, null],
    ['higher', undefined, 0, null],
    ['lower', undefined, null, 0],
    ['average', undefined, 525, 0],
    ['custom', 430.26, 430.3, 0],
  ])(
    '%s counts the right side and leaves the estimates alone',
    async (resolution, custom, manualApplied, syncedApplied) => {
      const { manualId, syncedIds } = await seed();

      await setCalorieLink(userId, userId, manualId, {
        synced_entry_id: syncedIds[0],
        resolution,
        ...(custom === undefined ? {} : { custom_calories: custom }),
      });

      const saved = await rows([manualId, ...syncedIds]);
      const byId = new Map(saved.map((row) => [row.id, row]));
      expect(byId.get(manualId)).toMatchObject({
        calories_burned: 475,
        calories_applied: manualApplied,
        calorie_link_resolution: resolution,
      });
      for (const [id, burned] of [
        [syncedIds[0], 300],
        [syncedIds[1], 275],
      ] as const) {
        expect(byId.get(id)).toMatchObject({
          calories_burned: burned,
          calories_applied: syncedApplied,
          calorie_link_resolution: resolution,
        });
      }
      expect(new Set(saved.map((row) => row.calorie_link_id)).size).toBe(1);
      expect(saved[0]!.calorie_link_id).not.toBeNull();
    }
  );

  it('reads the link back by the id the sheet was offered, then unlinks every entry', async () => {
    const { manualId, syncedIds } = await seed();
    await setCalorieLink(userId, userId, manualId, {
      synced_entry_id: syncedIds[0],
      resolution: 'average',
    });

    const linked = await getCalorieLinkSuggestions(userId, userId, manualId);
    expect(linked.link).toEqual({
      resolution: 'average',
      synced_entry_id: syncedIds[0],
      supplies: { exercises: 'this', route: 'other', heart_rate: 'other' },
    });
    expect(linked.candidates.map((c) => c.id)).toEqual([syncedIds[0]]);

    await clearCalorieLink(userId, userId, manualId);

    const cleared = await rows([manualId, ...syncedIds]);
    expect(cleared).toHaveLength(3);
    for (const row of cleared) {
      expect(row).toMatchObject({
        calories_applied: null,
        calorie_link_id: null,
        calorie_link_resolution: null,
      });
    }
    expect(
      cleared.map((row) => row.calories_burned).sort((x, y) => x - y)
    ).toEqual([275, 300, 475]);
  });

  it('refuses a session when one of its entries is already linked elsewhere', async () => {
    const { manualId, syncedIds } = await seed();
    await db.query(
      `UPDATE public.exercise_entries
       SET calorie_link_id = $2, calorie_link_resolution = 'synced',
           calories_applied = 0
       WHERE id = $1`,
      [syncedIds[1], randomUUID()]
    );

    await expect(
      setCalorieLink(userId, userId, manualId, {
        synced_entry_id: syncedIds[0],
        resolution: 'synced',
      })
    ).rejects.toMatchObject({ status: 409 });

    const [first] = await rows([manualId]);
    expect(first).toMatchObject({
      calories_applied: null,
      calorie_link_id: null,
    });
    const [partner] = await rows([syncedIds[0]]);
    expect(partner).toMatchObject({
      calories_applied: null,
      calorie_link_id: null,
    });
  });
});

describe.runIf(RUN)('linking a preset workout to its watch copy', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const insertEntry = async (
    source: string,
    sourceId: string | null,
    calories: number,
    heartRate: number | null,
    reps: number | null
  ) => {
    const id = (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, entry_time, exercise_name, duration_minutes,
            calories_burned, source, source_id, avg_heart_rate, category)
         VALUES ($1, $2, '10:00', 'Bench Press', 30, $3, $4, $5, $6, 'strength')
         RETURNING id`,
        [userId, DAY, calories, source, sourceId, heartRate]
      )
    ).rows[0].id as string;
    if (reps !== null) {
      await db.query(
        `INSERT INTO public.exercise_entry_sets
           (exercise_entry_id, set_number, reps, weight)
         VALUES ($1, 1, $2, 100)`,
        [id, reps]
      );
    }
    return id;
  };

  const link = async (watchReps: number | null) => {
    const presetId = await insertEntry('Workout Preset', null, 200, null, 10);
    const watchId = await insertEntry('garmin', '7001', 300, 140, watchReps);
    await setCalorieLink(userId, userId, presetId, {
      synced_entry_id: watchId,
      resolution: 'synced',
    });
    return { presetId, watchId };
  };

  const stored = async (id: string) =>
    (
      await db.query(
        `SELECT calorie_link_id, calorie_link_role, link_supplies,
                calories_applied::float8 AS calories_applied
         FROM public.exercise_entries WHERE id = $1`,
        [id]
      )
    ).rows[0];

  const clean = () =>
    db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `preset-link-${userId}@example.test`]
    );
    await db.query(
      'INSERT INTO public.user_preferences (user_id) VALUES ($1)',
      [userId]
    );
  });

  beforeEach(clean);

  afterAll(async () => {
    await clean();
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('stores which side is which and what each supplies', async () => {
    const { presetId, watchId } = await link(null);

    expect(await stored(presetId)).toMatchObject({
      calorie_link_role: 'primary',
      link_supplies: ['exercises'],
      calories_applied: 0,
    });
    expect(await stored(watchId)).toMatchObject({
      calorie_link_role: 'secondary',
      link_supplies: ['route', 'heart_rate'],
    });
  });

  it('keeps the lifting load of the preset side in training load', async () => {
    await link(null);

    const sessions = await getTrainingLoadSessions(userId, DAY, DAY);

    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      durationMinutes: 30,
      avgHeartRate: 140,
    });
    expect(sessions[0]!.muscularLoad).toBeGreaterThan(0);
  });

  it('counts the sets once when both copies have them', async () => {
    await link(8);

    const days = await getStrengthVolumeDays(userId, DAY, DAY);

    expect(Number(days[0]!.volumeKg)).toBe(1000);
  });

  it('counts the other copy again once the watch entry is deleted', async () => {
    const { presetId, watchId } = await link(null);

    await deleteExerciseEntry(watchId, userId);

    expect(await stored(presetId)).toMatchObject({
      calorie_link_id: null,
      calorie_link_role: null,
      link_supplies: null,
      calories_applied: null,
    });
  });
});

describe.runIf(RUN)('adding exercises to a synced workout', () => {
  let db: pg.Client;
  const userId = randomUUID();
  let exerciseId: string;
  let watchId: string;

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, name, email) VALUES ($1, \'Adds\', $2)',
      [userId, `${userId}@example.test`]
    );
    exerciseId = (
      await db.query(
        `INSERT INTO public.exercises (name, user_id, is_custom, source, category, calories_per_hour)
         VALUES ('Bench Press', $1, TRUE, 'manual', 'strength', 300)
         RETURNING id`,
        [userId]
      )
    ).rows[0].id;
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
  });

  beforeEach(async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [userId]
    );
    watchId = (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, entry_time, exercise_name, duration_minutes,
            calories_burned, source, source_id, avg_heart_rate)
         VALUES ($1, $2, '07:00', 'Strength Training', 45, 320, 'Apple Health', 'hk-1', 128)
         RETURNING id`,
        [userId, DAY]
      )
    ).rows[0].id;
  });

  const body = () => ({
    id: randomUUID(),
    exercises: [
      {
        exercise_id: exerciseId,
        sort_order: 0,
        duration_minutes: 0,
        sets: [{ set_number: 1, reps: 8, weight: 60 }],
      },
    ],
  });

  const stored = async () =>
    (
      await db.query(
        `SELECT id, source, calorie_link_id, calories_applied::float8 AS applied,
                link_supplies
         FROM public.exercise_entries WHERE user_id = $1 ORDER BY source`,
        [userId]
      )
    ).rows;

  it('creates a linked session once and counts the watch', async () => {
    const request = body();
    const first = await createLoggedWorkoutForEntry(
      userId,
      userId,
      watchId,
      request
    );
    const repeat = await createLoggedWorkoutForEntry(
      userId,
      userId,
      watchId,
      request
    );

    expect(first.replayed).toBe(false);
    expect(repeat.replayed).toBe(true);
    expect(repeat.session.id).toBe(first.session.id);
    const rows = await stored();
    expect(rows).toHaveLength(2);
    const [watch, logged] = rows;
    expect(logged.calorie_link_id).toBe(watch.calorie_link_id);
    expect(watch.calorie_link_id).not.toBeNull();
    expect(logged.applied).toBe(0);
    expect(logged.link_supplies).toEqual(['exercises']);
    expect(watch.link_supplies).toEqual(['route', 'heart_rate']);
  });

  it('refuses an id that belongs to an unrelated workout', async () => {
    const request = body();
    await createLoggedWorkoutForEntry(userId, userId, watchId, request);
    const other = (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, entry_time, exercise_name, duration_minutes,
            calories_burned, source, source_id)
         VALUES ($1, $2, '09:00', 'Run', 20, 100, 'garmin', 'other-1')
         RETURNING id`,
        [userId, DAY]
      )
    ).rows[0].id;

    await expect(
      createLoggedWorkoutForEntry(userId, userId, other, request)
    ).rejects.toMatchObject({ status: 409 });
  });

  it('saves nothing when the synced workout is already linked', async () => {
    await createLoggedWorkoutForEntry(userId, userId, watchId, body());

    await expect(
      createLoggedWorkoutForEntry(userId, userId, watchId, body())
    ).rejects.toMatchObject({ status: 409 });
    expect(await stored()).toHaveLength(2);
  });
});

describe.runIf(RUN)('making a link again after a re-sync', () => {
  let db: pg.Client;
  const userId = randomUUID();
  const libraryId = randomUUID();
  let manualId: string;

  const insertEntry = async (source: string, sourceId: string | null) =>
    (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, entry_time, exercise_name, duration_minutes,
            calories_burned, source, source_id)
         VALUES ($1, $2, '10:00', 'Run', 30, 300, $3, $4)
         RETURNING id`,
        [userId, DAY, source, sourceId]
      )
    ).rows[0].id as string;

  const sync = async (sourceId: string) => {
    await exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDate(
      userId,
      DAY,
      DAY,
      'garmin'
    );
    const id = await insertEntry('garmin', sourceId);
    await restoreRememberedCalorieLinks(userId);
    return id;
  };

  const linkOf = async (id: string) =>
    (
      await db.query(
        `SELECT calorie_link_id, calorie_link_resolution,
                calories_applied::float8 AS applied
         FROM public.exercise_entries WHERE id = $1`,
        [id]
      )
    ).rows[0];

  const memories = async () =>
    (
      await db.query(
        'SELECT * FROM public.workout_link_memories WHERE user_id = $1',
        [userId]
      )
    ).rows;

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      `INSERT INTO public."user" (id, name, email, email_verified)
       VALUES ($1, 'link-memory', $2, true)`,
      [userId, `${userId}@link.test`]
    );
  });

  beforeEach(async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    manualId = await insertEntry('manual', null);
    const watchId = await insertEntry('garmin', '42');
    await setCalorieLink(userId, userId, manualId, {
      synced_entry_id: watchId,
      resolution: 'custom',
      custom_calories: 123,
    });
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
  });

  it('links the returned workout with the earlier choices', async () => {
    const newId = await sync('42');

    const manual = await linkOf(manualId);
    const watch = await linkOf(newId);
    expect(watch.calorie_link_id).toBe(manual.calorie_link_id);
    expect(manual.calorie_link_resolution).toBe('custom');
    expect(manual.applied + watch.applied).toBe(123);
    expect(await memories()).toHaveLength(0);
  });

  it('hands the calories back when the provider data is deleted', async () => {
    await deleteSyncedDataBySource(userId, 'garmin');

    const manual = await linkOf(manualId);
    expect(manual.calorie_link_id).toBeNull();
    expect(await memories()).toHaveLength(1);

    const newId = await sync('42');
    expect((await linkOf(newId)).calorie_link_id).toBe(
      (await linkOf(manualId)).calorie_link_id
    );
  });

  it('does not link a workout that was moved to another day', async () => {
    await db.query(
      `UPDATE public.exercise_entries SET entry_date = entry_date + 1
       WHERE id = $1`,
      [manualId]
    );
    const newId = await sync('42');

    expect((await linkOf(newId)).calorie_link_id).toBeNull();
    expect((await linkOf(manualId)).calorie_link_id).toBeNull();
  });

  it('leaves a workout with another provider id alone', async () => {
    const newId = await sync('43');

    expect((await linkOf(newId)).calorie_link_id).toBeNull();
    expect((await linkOf(manualId)).calorie_link_id).toBeNull();
    expect(await memories()).toHaveLength(1);
  });

  it('forgets a link the person removed', async () => {
    await clearCalorieLink(userId, userId, manualId);
    const newId = await sync('42');

    expect((await linkOf(newId)).calorie_link_id).toBeNull();
    expect(await memories()).toHaveLength(0);
  });

  it('does not remember an id that is only the library exercise', async () => {
    await db.query(
      `UPDATE public.exercise_entries SET source_id = $2
       WHERE user_id = $1 AND source = 'garmin'`,
      [userId, libraryId]
    );
    await db.query(
      "INSERT INTO public.exercises (id, name, user_id, source) VALUES ($1, 'Run', $2, 'garmin')",
      [libraryId, userId]
    );
    await db.query(
      `UPDATE public.exercise_entries SET exercise_id = $2
       WHERE user_id = $1 AND source = 'garmin'`,
      [userId, libraryId]
    );
    await sync(libraryId);

    expect(await memories()).toHaveLength(0);
  });
});

describe.runIf(RUN)('distance totals of a linked run', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const insertRun = async (source: string) =>
    (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, entry_time, exercise_name, duration_minutes,
            calories_burned, distance, elevation_gain_meters, source, source_id)
         VALUES ($1, $2, '07:00', 'Running', 30, 300, 5, 40, $3, $4)
         RETURNING id`,
        [userId, DAY, source, `${source}-${randomUUID()}`]
      )
    ).rows[0].id as string;

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `linked-distance-${userId}@example.test`]
    );
    await db.query(
      'INSERT INTO public.user_preferences (user_id) VALUES ($1)',
      [userId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('counts the run once in run goals, shoe and bike mileage and reports', async () => {
    const first = await insertRun('healthkit');
    const second = await insertRun('garmin');
    const shoe = await createShoe(userId, {
      name: 'Shoe',
      brand: 'Brand',
      model: 'Model',
    });
    const bike = await createBike(userId, { name: 'Bike' });
    await db.query(
      'UPDATE public.exercise_entries SET shoe_id = $2, bike_id = $3 WHERE user_id = $1',
      [userId, shoe.id, bike.id]
    );
    await setCalorieLink(userId, userId, first, {
      synced_entry_id: second,
      resolution: 'synced',
    });

    const goalRuns = await getEntriesWithDistance(userId, DAY, DAY);
    expect(goalRuns).toHaveLength(1);
    const [storedShoe] = await getShoes(userId, userId);
    expect(storedShoe!.total_distance_km).toBe(5);
    const [storedBike] = await getBikes(userId, userId);
    expect(storedBike!.total_distance_km).toBe(5);
    for (const [metric, value] of [
      ['exerciseDistance', 5],
      ['elevationGain', 40],
      ['workoutCount', 1],
    ] as const) {
      const days = await getExerciseMetricDays(userId, metric, DAY, DAY);
      expect(days[DAY]).toBe(value);
    }
  });

  it('counts the set time of the copy that supplies it', async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    const watch = await insertRun('healthkit');
    const app = await insertRun('garmin');
    await db.query(
      'UPDATE public.exercise_entries SET duration_minutes = 0 WHERE id = $1',
      [app]
    );
    await db.query(
      `INSERT INTO public.exercise_entry_sets
         (exercise_entry_id, set_number, duration)
       VALUES ($1, 1, 600)`,
      [app]
    );
    await setCalorieLink(userId, userId, app, {
      synced_entry_id: watch,
      resolution: 'synced',
    });
    const minutes = async () =>
      (
        await yearInReviewRepository.getYearInReviewRows(userId, DAY, DAY)
      ).months.reduce((sum, month) => sum + month.minutes, 0);
    const supply = (side: string) =>
      db.query(
        `UPDATE public.exercise_entries
         SET link_supplies = CASE WHEN id = $2
           THEN ARRAY['route']::text[] ELSE ARRAY['exercises']::text[] END
         WHERE user_id = $1`,
        [userId, side]
      );

    await supply(app);
    expect(await minutes()).toBe(10);
    await supply(watch);
    expect(await minutes()).toBe(30);
  });

  it('keeps what only one copy has and averages heart rate once', async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    const watch = await insertRun('healthkit');
    const app = await insertRun('garmin');
    // The watch supplies route and heart rate; only the app's copy is named a
    // run, and only it has a distance.
    await db.query(
      `UPDATE public.exercise_entries
       SET distance = NULL, exercise_name = 'Workout', avg_heart_rate = 140,
           elevation_gain_meters = 40
       WHERE id = $1`,
      [watch]
    );
    await db.query(
      'UPDATE public.exercise_entries SET avg_heart_rate = 100 WHERE id = $1',
      [app]
    );
    await setCalorieLink(userId, userId, app, {
      synced_entry_id: watch,
      resolution: 'synced',
    });
    await db.query(
      `UPDATE public.exercise_entries
       SET link_supplies = CASE WHEN id = $2
         THEN ARRAY['route','heart_rate'] ELSE ARRAY['exercises'] END
       WHERE user_id = $1`,
      [userId, watch]
    );

    const stats = await exerciseStatsService.getExerciseStatsSummary(userId, {
      interval: 'month',
      startDate: DAY,
      endDate: DAY,
      unitSystem: 'metric',
    });
    expect(stats.totals).toMatchObject({
      totalDistanceMeters: 5000,
      avgHeartRate: 140,
      totalElevationGainMeters: 40,
      workoutCount: 1,
    });
    const goalRuns = await getEntriesWithDistance(userId, DAY, DAY);
    expect(goalRuns).toMatchObject([{ distanceKm: 5 }]);

    // With a distance on both, the supplier now covers the copy named a run.
    await db.query(
      'UPDATE public.exercise_entries SET distance = 5 WHERE id = $1',
      [watch]
    );
    expect(await getEntriesWithDistance(userId, DAY, DAY)).toMatchObject([
      { distanceKm: 5 },
    ]);

    // Only the copy that does not supply heart rate recorded zones.
    await db.query(
      `INSERT INTO public.exercise_entry_hr_zones
         (user_id, exercise_entry_id, entry_date, zone_index, seconds_in_zone)
       VALUES ($1, $2, $3, 2, 600)`,
      [userId, app, DAY]
    );
    const zoned = await exerciseStatsService.getExerciseStatsSummary(userId, {
      interval: 'month',
      startDate: DAY,
      endDate: DAY,
      unitSystem: 'metric',
    });
    expect(zoned.heartRateZoneDistribution.zone2EnduranceSeconds).toBe(600);

    // A supplier with zones and no average still replaces the other copy's.
    await db.query(
      'UPDATE public.exercise_entries SET avg_heart_rate = NULL WHERE id = $1',
      [watch]
    );
    await db.query(
      `INSERT INTO public.exercise_entry_hr_zones
         (user_id, exercise_entry_id, entry_date, zone_index, seconds_in_zone)
       VALUES ($1, $2, $3, 2, 300)`,
      [userId, watch, DAY]
    );
    const supplied = await exerciseStatsService.getExerciseStatsSummary(
      userId,
      {
        interval: 'month',
        startDate: DAY,
        endDate: DAY,
        unitSystem: 'metric',
      }
    );
    expect(supplied.heartRateZoneDistribution.zone2EnduranceSeconds).toBe(300);

    // Neither value on the supplier: still one ride.
    const bike = await createBike(userId, { name: 'Second bike' });
    await db.query(
      `UPDATE public.exercise_entries SET bike_id = $2,
         duration_minutes = CASE WHEN id = $3 THEN 0 ELSE duration_minutes END
       WHERE user_id = $1`,
      [userId, bike.id, watch]
    );
    const bikes = await getBikes(userId, userId);
    expect(bikes.find((row) => row.id === bike.id)).toMatchObject({
      ride_count: 1,
      total_distance_km: 5,
    });

    // A supplier with a moving time and no duration still counts the ride once.
    const component = await createBikeComponent(userId, bike.id, {
      component_type: 'chain',
      name: 'Chain',
      installed_on: DAY,
    });
    await db.query(
      `UPDATE public.exercise_entries SET
         moving_time_seconds = CASE WHEN id = $2 THEN 1800 ELSE NULL END
       WHERE user_id = $1`,
      [userId, watch]
    );
    const timed = await getBikeById(userId, bike.id);
    expect(timed!.total_moving_time_seconds).toBe(1800);
    expect(
      timed!.components.find((row) => row.id === component!.id)?.hours
    ).toBe(0.5);
  });
});
