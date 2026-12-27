import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { addDays, todayInZone } from '@workspace/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { endPool, withFixedActor } from '../db/poolManager.js';
import {
  getRecoveryV4Mornings,
  getRecoveryV4SleepRevision,
  saveRecoveryV4Morning,
  type FixedRecoveryV4Point,
} from '../models/recoveryV4MorningRepository.js';
import {
  deleteSyncedDataBySource,
  getSyncedSourceSummary,
} from '../models/syncedDataRepository.js';
import sleepRepository, {
  deleteSleepEntry,
  deleteSleepStageEventsByEntryId,
} from '../models/sleepRepository.js';
import {
  getLatestAppleHealthObservations,
  getRecoveryV4Nights,
} from '../models/recoveryV4Repository.js';
import { processSleepEntry } from '../services/measurementService.js';
import { MAX_SLEEP_STAGES_PER_ENTRY } from '../utils/sleepStageLimits.js';

const userId = randomUUID();
const day = '2026-03-02';
const originalImport = new Date(`${day}T08:00:00Z`);
const bedtime = '2026-03-01T22:00:00Z';
const split = `${day}T02:00:00Z`;
const wake = `${day}T06:00:00Z`;
const stages = [
  {
    stage_type: 'light',
    start_time: bedtime,
    end_time: split,
    duration_in_seconds: 14400,
  },
  {
    stage_type: 'rem',
    start_time: split,
    end_time: wake,
    duration_in_seconds: 14400,
  },
];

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

async function databaseReady() {
  const required = process.env.REQUIRE_RECOVERY_TEST_DB === '1';
  if (!process.env.SPARKY_FITNESS_DB_HOST) {
    if (required) throw new Error('Recovery tests require PostgreSQL.');
    return false;
  }
  const db = client();
  try {
    await db.connect();
    await db.query('SELECT 1 FROM public.sleep_entry_stages LIMIT 0');
    await db.query(
      'SELECT 1 FROM public.recovery_v4_morning_snapshots LIMIT 0'
    );
    return true;
  } catch (error) {
    if (required || process.env.CI === 'true') throw error;
    return false;
  } finally {
    await db.end().catch(() => {});
  }
}

const ready = await databaseReady();

describe.skipIf(!ready)('sleep import freshness (PostgreSQL)', () => {
  let db: pg.Client;

  beforeAll(async () => {
    db = client();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `sleep-retry-${userId}@example.test`]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  const importStages = (events: typeof stages, hrv = 48) =>
    withFixedActor(userId, () =>
      processSleepEntry(
        userId,
        userId,
        {
          entry_date: day,
          bedtime: events[0]!.start_time,
          wake_time: wake,
          duration_in_seconds: events.length * 14400,
          source: 'HealthKit',
          avg_overnight_hrv: hrv,
          resting_heart_rate: 51,
          stage_events: events,
        },
        undefined,
        { keepExistingBiometrics: true }
      )
    );

  const night = async () => {
    const nights = await withFixedActor(userId, () =>
      getRecoveryV4Nights(userId, day, day)
    );
    expect(nights).toHaveLength(1);
    return nights[0]!;
  };
  const revision = () =>
    withFixedActor(userId, () => getRecoveryV4SleepRevision(userId, day));

  it('ignores a full or partial replay and still detects a changed phase or measurement', async () => {
    const original = await importStages(stages);
    for (const table of ['sleep_entries', 'sleep_entry_stages']) {
      await db.query(
        `UPDATE ${table} SET created_at = $2, updated_at = $2 WHERE user_id = $1`,
        [userId, originalImport]
      );
    }
    expect((await night()).sleepChangedAt).toEqual(originalImport);
    const originalRevision = await revision();

    expect((await importStages(stages)).id).toBe(original.id);
    expect((await importStages(stages.slice(1))).id).toBe(original.id);
    expect(await night()).toMatchObject({
      sleepChangedAt: originalImport,
      sleepMinutes: 480,
      wakeAt: new Date(wake),
    });
    expect(await revision()).toBe(originalRevision);

    const changed = [{ ...stages[1]!, stage_type: 'deep' }];
    await importStages(changed);
    const revised = await night();
    expect(revised.sleepMinutes).toBe(480);
    expect(await revision()).not.toBe(originalRevision);
    expect(revised.sleepChangedAt!.getTime()).toBeGreaterThan(
      originalImport.getTime()
    );

    await importStages(changed, 42);
    expect(await night()).toMatchObject({ hrv: 42, sleepMinutes: 480 });
  });

  it('limits the Apple Health lookup to the last matching night in the requested period', async () => {
    await importStages(stages);
    const lookup = (start: string, end: string) =>
      withFixedActor(userId, () =>
        getLatestAppleHealthObservations(userId, start, end)
      );
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO public.sleep_entries
         (user_id, entry_date, source, bedtime, wake_time, duration_in_seconds)
       VALUES ($1, '2026-03-03', 'HealthKit', '2026-03-03T06:00Z', '2026-03-03T06:00:15Z', 15),
              ($1, '2026-03-04', 'Garmin', '2026-03-03T22:00Z', '2026-03-04T06:00Z', 28800) RETURNING id`,
      [userId]
    );
    try {
      expect(await lookup(addDays(day, -1825), addDays(day, 2))).toMatchObject([
        { date: day, hrv: 48, rhr: 51, sleepMinutes: 480 },
      ]);
      expect(await lookup(addDays(day, -1825), addDays(day, -1))).toEqual([]);
    } finally {
      await db.query(
        'DELETE FROM public.sleep_entries WHERE user_id = $1 AND id = ANY($2::uuid[])',
        [userId, inserted.rows.map(({ id }) => id)]
      );
    }
  });

  it('rolls back both stages and biometrics when storing the merged totals fails', async () => {
    await importStages(stages);
    const before = await revision();
    const update = vi
      .spyOn(sleepRepository, 'updateSleepEntryAggregates')
      .mockRejectedValueOnce(new Error('interrupted import'));
    try {
      await expect(
        importStages(
          [
            {
              stage_type: 'deep',
              start_time: '2026-03-01T21:00:00Z',
              end_time: bedtime,
              duration_in_seconds: 3600,
            },
          ],
          36
        )
      ).rejects.toThrow('interrupted import');
    } finally {
      update.mockRestore();
    }
    expect(await revision()).toBe(before);
    expect(await night()).toMatchObject({
      hrv: 48,
      sleepMinutes: 480,
      wakeAt: new Date(wake),
    });
    const { rows } = await db.query(
      'SELECT stage_type FROM sleep_entry_stages WHERE user_id = $1 ORDER BY start_time',
      [userId]
    );
    expect(rows.map((row) => row.stage_type)).toEqual(['light', 'rem']);
  });

  it('accepts a stage correction at the stored budget and rolls back an excess merge', async () => {
    const start = '2026-03-06T00:00:00Z';
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO public.sleep_entries
        (user_id, entry_date, source, bedtime, wake_time, duration_in_seconds)
       VALUES ($1, '2026-03-06', 'HealthKit', $2, '2026-03-07T00:00:00Z', 86400)
       RETURNING id`,
      [userId, start]
    );
    const entryId = rows[0]!.id;
    try {
      await db.query(
        `INSERT INTO public.sleep_entry_stages
          (entry_id, user_id, stage_type, start_time, end_time, duration_in_seconds)
         SELECT $1, $2, 'light', $3::timestamptz + n * INTERVAL '30 seconds',
                $3::timestamptz + (n + 1) * INTERVAL '30 seconds', 30
         FROM generate_series(0, $4::integer - 1) AS n`,
        [entryId, userId, start, MAX_SLEEP_STAGES_PER_ENTRY]
      );

      const merge = (startTime: string, endTime: string) =>
        withFixedActor(userId, () =>
          sleepRepository.mergeSleepStageEvents(userId, entryId, [
            {
              stage_type: 'rem',
              start_time: startTime,
              end_time: endTime,
              duration_in_seconds: 30,
            },
          ])
        );
      await expect(merge(start, '2026-03-06T00:00:30Z')).resolves.toHaveLength(
        1
      );
      await expect(
        merge('2026-03-07T00:00:00Z', '2026-03-07T00:00:30Z')
      ).rejects.toMatchObject({ name: 'ValidationError' });
      const stored = await db.query<{ count: number; corrected: number }>(
        `SELECT count(*)::int AS count,
                count(*) FILTER (WHERE stage_type = 'rem')::int AS corrected
         FROM public.sleep_entry_stages WHERE entry_id = $1`,
        [entryId]
      );
      expect(stored.rows).toEqual([
        { count: MAX_SLEEP_STAGES_PER_ENTRY, corrected: 1 },
      ]);

      // Model a legacy database that already contains one extra phase.
      await db.query(
        `INSERT INTO public.sleep_entry_stages
           (entry_id, user_id, stage_type, start_time, end_time, duration_in_seconds)
         VALUES ($1, $2, 'awake', '2026-03-06T00:00:00Z', '2026-03-06T00:00:15Z', 15)`,
        [entryId, userId]
      );
      await expect(
        withFixedActor(userId, () =>
          getRecoveryV4SleepRevision(userId, '2026-03-06')
        )
      ).resolves.toBeNull();
      const legacy = await withFixedActor(userId, () =>
        getRecoveryV4Nights(userId, '2026-03-06', '2026-03-06')
      );
      expect(legacy[0]).toMatchObject({
        stagesOverflowed: true,
        sleepMinutes: 1440,
      });

      await withFixedActor(userId, () =>
        sleepRepository.updateSleepEntry(userId, entryId, userId, {
          stage_events: [
            {
              stage_type: 'asleep',
              start_time: start,
              end_time: '2026-03-06T00:00:30Z',
              duration_in_seconds: 30,
            },
          ],
        })
      );
      const replacement = await db.query(
        'SELECT stage_type FROM public.sleep_entry_stages WHERE entry_id = $1',
        [entryId]
      );
      expect(replacement.rows).toEqual([{ stage_type: 'asleep' }]);
    } finally {
      await db.query('DELETE FROM public.sleep_entries WHERE id = $1', [
        entryId,
      ]);
    }
  });

  it('records a stage deletion even when no replacement arrives', async () => {
    const sleep = await importStages(stages);
    await db.query(
      'UPDATE sleep_entries SET created_at = $2, updated_at = $2 WHERE id = $1',
      [sleep.id, originalImport]
    );
    const removeStages = () =>
      withFixedActor(userId, () =>
        deleteSleepStageEventsByEntryId(userId, sleep.id)
      );
    await removeStages();
    const changedAt = (await night()).sleepChangedAt;
    expect(changedAt!.getTime()).toBeGreaterThan(originalImport.getTime());

    await removeStages();
    expect((await night()).sleepChangedAt).toEqual(changedAt);
  });

  it('uses the check-in after the main night rather than after an aggregated nap', async () => {
    const wakeDay = addDays(day, 1);
    const sleepStart = `${day}T22:00:00Z`;
    const mainWake = `${wakeDay}T06:00:00Z`;
    const napWake = `${wakeDay}T10:00:00Z`;
    await withFixedActor(userId, () =>
      processSleepEntry(
        userId,
        userId,
        {
          entry_date: wakeDay,
          bedtime: sleepStart,
          wake_time: napWake,
          duration_in_seconds: 32400,
          source: 'HealthKit',
          stage_events: [
            {
              stage_type: 'light',
              start_time: sleepStart,
              end_time: mainWake,
              duration_in_seconds: 28800,
            },
            {
              stage_type: 'light',
              start_time: `${wakeDay}T09:00:00Z`,
              end_time: napWake,
              duration_in_seconds: 3600,
            },
          ],
        },
        undefined,
        { keepExistingBiometrics: true }
      )
    );
    await db.query(
      `INSERT INTO public.mood_entries (user_id, entry_date, entry_timestamp, source, mood_value)
       VALUES ($1, $2, $3, 'manual', 3), ($1, $2, $4, 'manual', 5)`,
      [userId, wakeDay, `${wakeDay}T06:30:00Z`, `${wakeDay}T10:30:00Z`]
    );
    const nights = await withFixedActor(userId, () =>
      getRecoveryV4Nights(userId, wakeDay, wakeDay)
    );
    expect(nights).toHaveLength(1);
    expect(nights[0]).toMatchObject({
      wakeAt: new Date(mainWake),
      sleepMinutes: 480,
      mood: 3,
    });
  });

  it.each([
    { source: 'HealthKit', replacement: 'none' },
    { source: 'Oura', replacement: 'overlapping window' },
    { source: 'Oura', replacement: 'same window' },
  ])(
    'invalidates only a linked reading on delegated $source sleep deletion (replacement: $replacement)',
    async ({ source, replacement }) => {
      const replacesOriginal = replacement !== 'none';
      const morning = '2026-03-15';
      const nextMorning = addDays(morning, 1);
      const owner = randomUUID();
      const delegate = randomUUID();
      const email = `sleep-delegate-${delegate}@example.test`;
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true), ($3, $4, true)',
        [delegate, email, owner, `sleep-owner-${owner}@example.test`]
      );
      try {
        await db.query(
          `INSERT INTO public.family_access
          (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
         VALUES ($1, $2, $3, '{"can_manage_checkin":true}', true, 'active')`,
          [owner, delegate, email]
        );
        const insertNight = async (
          start = '2026-03-14T22:00Z',
          end = '2026-03-15T06:00Z'
        ) => {
          const { rows } = await db.query<{ id: string }>(
            `INSERT INTO public.sleep_entries
           (user_id, entry_date, source, bedtime, wake_time, duration_in_seconds)
         VALUES ($1, $2, $3, $4, $5, 28800)
         RETURNING id`,
            [owner, morning, source, start, end]
          );
          return rows[0]!.id;
        };
        let entryId = await insertNight();
        for (const [date, ids] of [
          [morning, [entryId]],
          [nextMorning, []],
        ] as const) {
          const snapshot: FixedRecoveryV4Point = {
            date,
            source,
            score: 53,
            status: 'ok',
            core: 60,
            sleepLoss: 5,
            vitalLoss: 2,
            feelingDelta: 0,
            referenceNights: 38,
            missing: [],
          };
          await db.query(
            `INSERT INTO public.recovery_v4_morning_snapshots
            (user_id, wake_date, snapshot, sleep_entry_ids, sleep_start, sleep_end) VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              owner,
              date,
              snapshot,
              ids,
              `${addDays(date, -1)}T22:00:00Z`,
              `${date}T06:00:00Z`,
            ]
          );
        }
        const nap = await db.query<{ id: string }>(
          `INSERT INTO public.sleep_entries
             (user_id, entry_date, source, bedtime, wake_time, duration_in_seconds)
           VALUES ($1, $2, 'HealthKit', '2026-03-15T13:00Z', '2026-03-15T14:00Z', 3600)
           RETURNING id`,
          [owner, morning]
        );
        await withFixedActor(delegate, () =>
          deleteSleepEntry(owner, nap.rows[0]!.id)
        );
        const overlappingEntry = await insertNight();
        await withFixedActor(delegate, () =>
          deleteSleepEntry(owner, overlappingEntry)
        );
        if (!replacesOriginal) {
          await db.query(
            'UPDATE public.sleep_entries SET entry_date = $2, bedtime = $3, wake_time = $4 WHERE id = $1',
            [
              entryId,
              nextMorning,
              `${morning}T22:00:00Z`,
              `${nextMorning}T06:00:00Z`,
            ]
          );
        } else {
          await db.query('DELETE FROM public.sleep_entries WHERE id = $1', [
            entryId,
          ]);
          entryId =
            replacement === 'same window'
              ? await insertNight()
              : await insertNight('2026-03-14T23:00Z', '2026-03-15T07:00Z');
        }
        const before = await withFixedActor(owner, () =>
          getRecoveryV4Mornings(owner, morning, nextMorning)
        );
        expect(before).toHaveLength(2);
        await withFixedActor(delegate, () => deleteSleepEntry(owner, entryId));
        const remaining = await withFixedActor(owner, () =>
          getRecoveryV4Mornings(owner, morning, nextMorning)
        );
        if (replacesOriginal)
          expect(remaining).toEqual(expect.arrayContaining(before));
        expect(remaining.map((row) => row.wake_date).sort()).toEqual(
          replacesOriginal ? [morning, nextMorning] : [nextMorning]
        );
        expect(
          (
            await db.query(
              'SELECT id FROM public.sleep_entries WHERE id = $1',
              [entryId]
            )
          ).rowCount
        ).toBe(0);
      } finally {
        await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
          [delegate, owner],
        ]);
      }
    }
  );

  it('purges only the selected source’s saved measurements and rejects a stale insert', async () => {
    const today = todayInZone('UTC');
    const previous = addDays(today, -1);
    const point: FixedRecoveryV4Point = {
      date: today,
      score: 53,
      status: 'ok',
      core: 60,
      sleepLoss: 5,
      vitalLoss: 2,
      feelingDelta: 0,
      referenceNights: 38,
      source: 'HealthKit',
      missing: [],
      nightInputs: {
        wakeAt: `${today}T06:00:00Z`,
        hrv: 48,
        rhr: 51,
        sleepMinutes: 480,
        wrist: null,
        resp: null,
        spo2: 97,
      },
    };
    const asOwner = <T>(work: () => Promise<T>) => withFixedActor(userId, work);

    await asOwner(() =>
      processSleepEntry(
        userId,
        userId,
        {
          entry_date: today,
          bedtime: `${previous}T22:00:00Z`,
          wake_time: `${today}T06:00:00Z`,
          duration_in_seconds: 28800,
          source: 'HealthKit',
          avg_overnight_hrv: 48,
          resting_heart_rate: 51,
        },
        undefined,
        { keepExistingBiometrics: true }
      )
    );
    const beforeDelete = await asOwner(() =>
      getRecoveryV4SleepRevision(userId, today)
    );
    if (beforeDelete === null)
      throw new Error('Expected a bounded sleep revision');
    expect(
      await asOwner(() =>
        saveRecoveryV4Morning(userId, point, beforeDelete, 'UTC')
      )
    ).toBe(true);
    await db.query(
      `INSERT INTO public.recovery_v4_morning_snapshots (user_id, wake_date, snapshot)
       VALUES ($1, $2, $3::jsonb)`,
      [
        userId,
        previous,
        JSON.stringify({
          ...point,
          date: previous,
          source: 'Garmin',
          nightInputs: undefined,
        }),
      ]
    );

    const sources = await asOwner(() => getSyncedSourceSummary(userId));
    expect(sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'Garmin',
          totalCount: 1,
          byTable: { recovery_v4_morning_snapshots: 1 },
        }),
      ])
    );
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `recovery-v4-snapshots:${userId}`,
    ]);
    const results = Promise.allSettled([
      asOwner(() => deleteSyncedDataBySource(userId, 'HEALTHKIT')),
      asOwner(() => saveRecoveryV4Morning(userId, point, beforeDelete, 'UTC')),
    ]);
    try {
      // Both real transactions must wait on the same user-scoped lock.
      let waiting = 0;
      const deadline = Date.now() + 2000;
      while (waiting < 2 && Date.now() < deadline) {
        const { rows } = await db.query<{ waiting: number }>(
          `SELECT COUNT(*)::int AS waiting
           FROM pg_locks waiter
           JOIN pg_locks holder USING (locktype, database, classid, objid, objsubid)
           WHERE holder.pid = pg_backend_pid() AND holder.granted
             AND holder.locktype = 'advisory' AND NOT waiter.granted`
        );
        waiting = rows[0]!.waiting;
        if (waiting < 2) await delay(20);
      }
      expect(waiting).toBe(2);
    } finally {
      await db.query('COMMIT');
      await results;
    }
    const [deleted, insert] = await results;
    expect(deleted).toMatchObject({
      status: 'fulfilled',
      value: { byTable: { recovery_v4_morning_snapshots: 1 } },
    });
    expect(insert).toEqual({ status: 'fulfilled', value: false });
    const remaining = await asOwner(() =>
      getRecoveryV4Mornings(userId, previous, today)
    );
    expect(remaining.map((row) => row.snapshot.source)).toEqual(['Garmin']);
    expect(
      await asOwner(() =>
        saveRecoveryV4Morning(userId, point, beforeDelete, 'UTC')
      )
    ).toBe(false);
  });
});
