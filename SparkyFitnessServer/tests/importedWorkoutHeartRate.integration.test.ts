/**
 * The imported-workout heart rate fill against a real database. The fill
 * reads its candidate workouts before it locks one, so the write itself has
 * to recheck, under the entry's row lock, that the workout's session still has
 * no heart rate: one entered by hand meanwhile must be kept. A pass started
 * by a delegate's upload writes as that delegate, so row-level security
 * checks their own grant at the write.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { dbContextStorage, endPool } from '../db/poolManager.js';
import exerciseEntryService from '../services/exerciseEntryService.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import { processStravaActivities } from '../integrations/strava/stravaDataProcessor.js';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import {
  attachHeartRateToImportedWorkouts,
  sessionWindow,
  windowStillStands,
} from '../services/importedWorkoutHeartRate.js';
import {
  getImportedEntriesWithoutHeartRate,
  getImportedEntriesWithoutHeartRateWithClient,
  getImportedSessionsWithoutHeartRate,
  getImportedSessionsWithoutHeartRateWithClient,
  type TelemetryDbClient,
} from '../models/workoutTelemetryRepository.js';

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
  const delegateId = randomUUID();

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

  const fill = (
    entryId: string,
    options: Pick<
      NonNullable<
        Parameters<
          typeof exerciseEntryService.attachWatchTelemetryToExerciseEntry
        >[11]
      >,
      'onlyIfConfirmed'
    > = {}
  ) =>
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
      undefined,
      { onlyIfSessionHasNoHeartRate: true, ...options }
    );

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `imported-hr-${userId}@example.test`]
    );
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [delegateId, `imported-hr-delegate-${delegateId}@example.test`]
    );
    // What a delegate needs to upload readings and have workouts filled.
    await db.query(
      `INSERT INTO public.family_access
         (owner_user_id, family_user_id, family_email, access_permissions,
          is_active, status)
       VALUES ($1, $2, $3, $4::jsonb, true, 'active')`,
      [
        userId,
        delegateId,
        `imported-hr-delegate-${delegateId}@example.test`,
        JSON.stringify({ can_manage_diary: true, can_manage_checkin: true }),
      ]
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
    await db.query('DELETE FROM public.exercises WHERE user_id = $1', [userId]);
    await db.query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [userId]
    );
    await db.query(
      'DELETE FROM public.family_access WHERE owner_user_id = $1',
      [userId]
    );
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [userId, delegateId],
    ]);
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

  it("takes a session's timing from one raw record when its entries disagree", async () => {
    const [timed, other] = await insertSession();
    const raw = async (
      entryId: string,
      date: string,
      durationSeconds: number,
      createdAt: string
    ) =>
      db.query(
        `INSERT INTO public.exercise_entry_activity_details
           (exercise_entry_id, provider_name, detail_type, detail_data,
            created_at, created_by_user_id, updated_by_user_id)
         VALUES ($1, 'Liftosaur', 'full_activity_data', $2::jsonb, $3, $4, $4)`,
        [
          entryId,
          JSON.stringify({ workout: { date, durationSeconds } }),
          createdAt,
          userId,
        ]
      );
    // Taking each field's MAX on its own would pair the newer record's start
    // with the older one's duration ('780' sorts after '3600' as text).
    await raw(timed, '2026-11-25T12:16:00Z', 780, '2026-11-25T13:00:00Z');
    await raw(other, '2026-11-25T12:20:00Z', 3600, '2026-11-26T09:00:00Z');

    const sessions = await getImportedSessionsWithoutHeartRate(
      userId,
      '2026-11-25',
      '2026-11-25',
      ['Liftosaur']
    );
    const session = sessions.find((candidate) => candidate.id === timed);
    expect(session).toMatchObject({
      workout_date: '2026-11-25T12:16:00Z',
      workout_duration_seconds: '780',
    });
  });

  it('finds single Strava entries without heart rate, timed by their raw record', async () => {
    const insert = async (avg: number | null) =>
      (
        await db.query(
          `INSERT INTO public.exercise_entries
             (user_id, entry_date, exercise_name, duration_minutes,
              calories_burned, source, source_id, avg_heart_rate)
           VALUES ($1, '2026-11-25', 'Row', 13, 100, 'Strava', $2, $3)
           RETURNING id`,
          [userId, randomUUID(), avg]
        )
      ).rows[0].id as string;
    const without = await insert(null);
    const measured = await insert(140);
    for (const id of [without, measured]) {
      await db.query(
        `INSERT INTO public.exercise_entry_activity_details
           (exercise_entry_id, provider_name, detail_type, detail_data,
            created_by_user_id, updated_by_user_id)
         VALUES ($1, 'Strava', 'full_activity_data', $2::jsonb, $3, $3)`,
        [
          id,
          JSON.stringify({
            start_date: '2026-11-25T12:16:00Z',
            elapsed_time: 780,
          }),
          userId,
        ]
      );
    }

    const found = await getImportedEntriesWithoutHeartRate(
      userId,
      '2026-11-25',
      '2026-11-25',
      ['Strava']
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      id: without,
      entry_time: null,
      workout_date: '2026-11-25T12:16:00Z',
      workout_duration_seconds: '780',
    });
  });

  it('times a Strava entry whose raw record is stored as JSON text', async () => {
    const timing = JSON.stringify({
      start_date: '2026-11-25T12:16:00Z',
      elapsed_time: 780,
    });
    const insert = async (stored: string) => {
      const id = (
        await db.query(
          `INSERT INTO public.exercise_entries
             (user_id, entry_date, exercise_name, duration_minutes,
              calories_burned, source, source_id)
           VALUES ($1, '2026-11-25', 'Row', 13, 100, 'Strava', $2)
           RETURNING id`,
          [userId, randomUUID()]
        )
      ).rows[0].id as string;
      await db.query(
        `INSERT INTO public.exercise_entry_activity_details
           (exercise_entry_id, provider_name, detail_type, detail_data,
            created_by_user_id, updated_by_user_id)
         VALUES ($1, 'Strava', 'full_activity_data', to_jsonb($2::text), $3, $3)`,
        [id, stored, userId]
      );
      return id;
    };
    const once = await insert(timing);
    const twice = await insert(JSON.stringify(timing));
    const notJson = await insert('not json');

    const found = await getImportedEntriesWithoutHeartRate(
      userId,
      '2026-11-25',
      '2026-11-25',
      ['Strava']
    );
    for (const id of [once, twice]) {
      expect(found.find((entry) => entry.id === id)).toMatchObject({
        workout_date: '2026-11-25T12:16:00Z',
        workout_duration_seconds: '780',
      });
    }
    expect(found.some((entry) => entry.id === notJson)).toBe(false);
    // The recheck under the entry's lock reads it the same way.
    expect(await fill(once, await confirmAsReadNow(once, 'Strava'))).toBe(true);
  });

  /** The check a pass would make at the write, from the timing read now. */
  const confirmAsReadNow = async (
    entryId: string,
    source: 'Liftosaur' | 'Strava'
  ) => {
    const day = '2026-11-25';
    const [read, reread] =
      source === 'Strava'
        ? [
            getImportedEntriesWithoutHeartRate,
            getImportedEntriesWithoutHeartRateWithClient,
          ]
        : [
            getImportedSessionsWithoutHeartRate,
            getImportedSessionsWithoutHeartRateWithClient,
          ];
    const candidate = (await read(userId, day, day, [source])).find(
      ({ id }) => id === entryId
    )!;
    const window = sessionWindow(candidate, 'UTC')!;
    return {
      onlyIfConfirmed: (client: unknown) =>
        windowStillStands(
          client as TelemetryDbClient,
          entryId,
          window,
          'UTC',
          (on, id) => reread(on, userId, day, day, [source], id)
        ),
    };
  };
  const setEntry = (id: string, time: string, minutes: number) =>
    db.query(
      `UPDATE public.exercise_entries
       SET entry_time = $2, duration_minutes = $3 WHERE id = $1`,
      [id, time, minutes]
    );

  it('writes nothing when the entry it was timed by has moved since', async () => {
    const [timed] = await insertSession();
    const check = await confirmAsReadNow(timed, 'Liftosaur');

    // The other entry still holds the session's start, so shorten this one.
    await setEntry(timed, '12:16:00', 5);
    expect(await fill(timed, check)).toBe(false);
    expect((await heartRate(timed)).avg).toBeNull();

    await setEntry(timed, '12:16:00', 13);
    expect(await fill(timed, check)).toBe(true);
    expect((await heartRate(timed)).avg).toBe(117);
  });

  it.each([
    ['starts earlier', '12:06:00', 0],
    ['lasts longer', '12:16:00', 40],
  ])(
    'writes nothing when another entry of the session now %s',
    async (_name, time, minutes) => {
      const [timed, other] = await insertSession();
      const check = await confirmAsReadNow(timed, 'Liftosaur');

      await setEntry(other, time, minutes);
      expect(await fill(timed, check)).toBe(false);
      expect((await heartRate(timed)).avg).toBeNull();

      await setEntry(other, '12:16:00', 0);
      expect(await fill(timed, check)).toBe(true);
    }
  );

  it('waits for a Strava re-sync and writes nothing when it changed the length', async () => {
    const id = (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, entry_date, exercise_name, duration_minutes,
            calories_burned, source, source_id)
         VALUES ($1, '2026-11-25', 'Row', 13, 100, 'Strava', $2)
         RETURNING id`,
        [userId, randomUUID()]
      )
    ).rows[0].id as string;
    await db.query(
      `INSERT INTO public.exercise_entry_activity_details
         (exercise_entry_id, provider_name, detail_type, detail_data,
          created_by_user_id, updated_by_user_id)
       VALUES ($1, 'Strava', 'full_activity_data', $2::jsonb, $3, $3)`,
      [
        id,
        JSON.stringify({
          start_date: '2026-11-25T12:16:00Z',
          elapsed_time: 780,
        }),
        userId,
      ]
    );
    const check = await confirmAsReadNow(id, 'Strava');

    // The re-sync holds the entry's row while it stores the new raw timing.
    await db.query('BEGIN');
    await db.query(
      'UPDATE public.exercise_entries SET updated_at = now() WHERE id = $1',
      [id]
    );
    const filling = fill(id, check);
    await db.query(
      `UPDATE public.exercise_entry_activity_details
       SET detail_data = detail_data || '{"elapsed_time": 1500}'
       WHERE exercise_entry_id = $1`,
      [id]
    );
    await db.query('COMMIT');

    expect(await filling).toBe(false);
    expect((await heartRate(id)).avg).toBeNull();
    expect(await fill(id, await confirmAsReadNow(id, 'Strava'))).toBe(true);
  });

  it('times a Strava entry by the newest summary when its detail fetch failed', async () => {
    const exerciseId = (
      await db.query(
        `INSERT INTO public.exercises (user_id, name, source, category)
         VALUES ($1, 'Row', 'Strava', 'Cardio') RETURNING id`,
        [userId]
      )
    ).rows[0].id as string;
    const save = (
      options: Parameters<typeof exerciseEntryRepository.createExerciseEntry>[5]
    ) =>
      exerciseEntryRepository.createExerciseEntry(
        userId,
        {
          exercise_id: exerciseId,
          entry_date: '2026-11-25',
          duration_minutes: 13,
          calories_burned: 100,
          source_id: 'strava-timing',
        },
        userId,
        'Strava',
        null,
        options
      );
    const entry = await save({
      activityDetail: {
        provider_name: 'Strava',
        detail_type: 'full_activity_data',
        detail_data: {
          start_date: '2026-11-25T08:00:00Z',
          elapsed_time: 3600,
          laps: [{ lap_index: 1 }],
        },
        created_by_user_id: userId,
        updated_by_user_id: userId,
      },
    });
    await save({
      activityDetailPatch: {
        provider_name: 'Strava',
        detail_type: 'full_activity_data',
        fields: { start_date: '2026-11-25T12:16:00Z', elapsed_time: 780 },
      },
    });

    const found = await getImportedEntriesWithoutHeartRate(
      userId,
      '2026-11-25',
      '2026-11-25',
      ['Strava']
    );
    expect(found.find(({ id }) => id === entry.id)).toMatchObject({
      workout_date: '2026-11-25T12:16:00Z',
      workout_duration_seconds: '780',
    });
    const { rows } = await db.query(
      `SELECT detail_data -> 'laps' AS laps
       FROM public.exercise_entry_activity_details
       WHERE exercise_entry_id = $1`,
      [entry.id]
    );
    expect(rows).toEqual([{ laps: [{ lap_index: 1 }] }]);
  });

  describe('a Strava re-sync of a filled activity', () => {
    const save = async (elapsed: number, exerciseId: string, key: string) => {
      const timing = {
        start_date: '2026-11-25T12:16:00Z',
        elapsed_time: elapsed,
      };
      const entry = await exerciseEntryRepository.createExerciseEntry(
        userId,
        {
          exercise_id: exerciseId,
          entry_date: '2026-11-25',
          duration_minutes: 13,
          calories_burned: 100,
          source_id: key,
        },
        userId,
        'Strava',
        null,
        {
          activityDetailPatch: {
            provider_name: 'Strava',
            detail_type: 'full_activity_data',
            fields: timing,
          },
          currentTimingWithoutHeartRate: timing,
        }
      );
      return entry.id as string;
    };
    const filled = async () => {
      const exerciseId = (
        await db.query(
          `INSERT INTO public.exercises (user_id, name, source, category)
           VALUES ($1, 'Row', 'Strava', 'Cardio') RETURNING id`,
          [userId]
        )
      ).rows[0].id as string;
      const key = randomUUID();
      const id = await save(780, exerciseId, key);
      expect(await fill(id, await confirmAsReadNow(id, 'Strava'))).toBe(true);
      return {
        id,
        resync: (elapsed: number) => save(elapsed, exerciseId, key),
      };
    };
    const taggedWith = async (id: string) =>
      (
        await db.query(
          `SELECT count(*)::int AS n
           FROM public.health_metric_samples h,
                jsonb_array_elements(h.samples) s
           WHERE h.user_id = $1 AND s ->> 'ex' = $2`,
          [userId, id]
        )
      ).rows[0].n as number;
    const storedReadings = async () =>
      (
        await db.query(
          `SELECT COALESCE(sum(jsonb_array_length(samples)), 0)::int AS n
           FROM public.health_metric_samples WHERE user_id = $1`,
          [userId]
        )
      ).rows[0].n as number;

    it('keeps the fill when the timing is the same', async () => {
      const { id, resync } = await filled();
      expect(await resync(780)).toBe(id);
      expect((await heartRate(id)).avg).toBe(117);
      expect(await taggedWith(id)).toBe(READINGS.length);
    });

    it('releases the fill when the length changed, so it can be redone', async () => {
      const { id, resync } = await filled();
      const before = await storedReadings();
      await resync(600);
      expect(await heartRate(id)).toEqual({ avg: null, max: null, zones: 0 });
      expect(await taggedWith(id)).toBe(0);
      expect(await storedReadings()).toBe(before);
      expect(await fill(id, await confirmAsReadNow(id, 'Strava'))).toBe(true);
    });

    it.each([
      ['a person entered', "manual_fields = '{avg_heart_rate}'"],
      ['Strava sent', 'watch_telemetry_observed_at = NULL'],
    ])('keeps heart rate %s', async (_name, change) => {
      const { id, resync } = await filled();
      await db.query(
        `UPDATE public.exercise_entries SET ${change} WHERE id = $1`,
        [id]
      );
      await resync(600);
      expect((await heartRate(id)).avg).toBe(117);
    });

    // 117 is also the fill's own average: the number alone proves nothing.
    it.each([140, 117])(
      "keeps Strava's own average of %i when the timing then changes",
      async (average) => {
        const activity = {
          id: Math.floor(Math.random() * 1e9),
          name: `Row ${randomUUID()}`,
          sport_type: 'Rowing',
          start_date: '2026-11-25T12:16:00Z',
          start_date_local: '2026-11-25T12:16:00Z',
          moving_time: 780,
          elapsed_time: 780,
        };
        const sync = async (changes: object) =>
          expect(
            await processStravaActivities(userId, userId, [
              { ...activity, ...changes },
            ])
          ).toEqual({ processed: 1, failed: 0 });
        await sync({});
        const id = (
          await db.query(
            `SELECT id FROM public.exercise_entries
             WHERE user_id = $1 AND source_id = $2`,
            [userId, String(activity.id)]
          )
        ).rows[0].id as string;
        expect(await fill(id, await confirmAsReadNow(id, 'Strava'))).toBe(true);

        const before = await storedReadings();
        await sync({ average_heartrate: average });
        // Nothing of the fill is left beside Strava's own average.
        const native = { avg: average, max: null, zones: 0 };
        expect(await heartRate(id)).toEqual(native);
        expect(await taggedWith(id)).toBe(0);
        expect(await storedReadings()).toBe(before);
        await sync({ elapsed_time: 600 });
        expect(await heartRate(id)).toEqual(native);
      }
    );

    it('frees the readings when a delegate with diary access alone syncs', async () => {
      const { id, resync } = await filled();
      const setPermissions = (permissions: object) =>
        db.query(
          `UPDATE public.family_access SET access_permissions = $2::jsonb
           WHERE owner_user_id = $1`,
          [userId, JSON.stringify(permissions)]
        );
      await setPermissions({ can_manage_diary: true });
      try {
        await dbContextStorage.run({ authenticatedUserId: delegateId }, () =>
          resync(600)
        );
        expect(await heartRate(id)).toEqual({ avg: null, max: null, zones: 0 });
        expect(await taggedWith(id)).toBe(0);
      } finally {
        await setPermissions({
          can_manage_diary: true,
          can_manage_checkin: true,
        });
      }
    });

    it.each(['watch', undefined] as const)(
      'keeps what a watch uploaded to the entry (label %s)',
      async (hrSource) => {
        const exerciseId = (
          await db.query(
            `INSERT INTO public.exercises (user_id, name, source, category)
             VALUES ($1, 'Row', 'Strava', 'Cardio') RETURNING id`,
            [userId]
          )
        ).rows[0].id as string;
        const key = randomUUID();
        const id = await save(780, exerciseId, key);
        await exerciseEntryService.attachWatchTelemetryToExerciseEntry(
          userId,
          userId,
          id,
          READINGS,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          hrSource
        );
        const measured = await heartRate(id);
        expect(measured.avg).toBe(117);

        await save(600, exerciseId, key);
        expect(await heartRate(id)).toEqual(measured);
        expect(await taggedWith(id)).toBe(READINGS.length);
      }
    );
  });

  describe('a pass started by a delegate', () => {
    const seedReadings = () =>
      upsertSamplesByDay(
        userId,
        userId,
        'heart_rate',
        'Fitbit',
        READINGS.map((reading) => ({
          entry_date: reading.t.slice(0, 10),
          timestamp: new Date(reading.t),
          bpm: reading.bpm,
        })),
        { mode: 'replace' }
      );
    const passAs = (actingUserId: string) =>
      attachHeartRateToImportedWorkouts(userId, '2026-11-25', '2026-11-25', {
        actingUserId,
        nowMs: Date.parse('2026-11-26T12:00:00Z'),
      });
    const clearSessions = async () => {
      await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
        userId,
      ]);
      await db.query(
        'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
        [userId]
      );
    };

    it('fills the workout with diary access', async () => {
      await clearSessions();
      await seedReadings();
      const [timed] = await insertSession();

      expect(await passAs(delegateId)).toBe(1);
      expect((await heartRate(timed)).avg).toBe(117);
    });

    it('writes nothing once the grant is revoked', async () => {
      await clearSessions();
      await seedReadings();
      const [timed] = await insertSession();
      await db.query(
        'UPDATE public.family_access SET is_active = false WHERE owner_user_id = $1',
        [userId]
      );
      try {
        expect(await passAs(delegateId)).toBe(0);
        expect((await heartRate(timed)).avg).toBeNull();
      } finally {
        await db.query(
          'UPDATE public.family_access SET is_active = true WHERE owner_user_id = $1',
          [userId]
        );
      }
    });
  });
});
