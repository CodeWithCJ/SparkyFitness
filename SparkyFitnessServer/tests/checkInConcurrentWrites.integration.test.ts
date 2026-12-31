/**
 * Check-ins are unique per user and day. Two writes for the same day that
 * overlap take turns on a per-user lock, ranked or not, so the second reads
 * the day only after the first lands and keeps both writes' values. The insert
 * still updates on conflict as a backstop.
 *
 * Skipped unless a test database is reachable, since the tests briefly lock
 * the whole check-in table.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { parseGarminHealthMeasurements } from '../integrations/garminconnect/garminMeasurementMapping.js';
import { endPool } from '../db/poolManager.js';
import measurementRepository from '../models/measurementRepository.js';
import { processHealthData } from '../services/measurementService.js';
import measurementSourceRepository from '../models/measurementSourceRepository.js';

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
  // These tests lock the whole table, so only run against a test database.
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

describe.runIf(RUN)('overlapping check-in writes for one day', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const dayRows = async (entryDate: string) =>
    (
      await db.query(
        `SELECT steps, weight, body_fat_percentage
         FROM public.check_in_measurements
         WHERE user_id = $1 AND entry_date = $2`,
        [userId, entryDate]
      )
    ).rows;

  let gate: pg.Client;

  // Holds back inserts (but not reads) until every write is waiting: the
  // first to insert, the others for the per-user check-in lock it holds, which
  // makes them read the day only after it lands.
  const raceToInsert = async (writes: (() => Promise<unknown>)[]) => {
    await gate.query('BEGIN');
    await gate.query('LOCK TABLE public.check_in_measurements IN SHARE MODE');
    const running = writes.map((write) => write());
    try {
      await vi.waitFor(
        async () => {
          const waiting = await db.query(
            `SELECT
               count(*) FILTER (WHERE c.relname = 'check_in_measurements')::int AS on_table,
               count(*) FILTER (WHERE l.locktype = 'advisory')::int AS on_lock
             FROM pg_locks l
             LEFT JOIN pg_class c ON c.oid = l.relation
             WHERE NOT l.granted`
          );
          expect(waiting.rows[0].on_table).toBeGreaterThanOrEqual(1);
          expect(waiting.rows[0].on_lock).toBeGreaterThanOrEqual(
            writes.length - 1
          );
        },
        { timeout: 10000, interval: 50 }
      );
    } finally {
      // Release the table even if the writes never reached it.
      await gate.query('COMMIT');
    }
    await Promise.all(running);
  };

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    gate = ownerClient();
    await gate.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `checkin-race-${userId}@example.test`]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await gate.end();
    await endPool();
  });

  it('keeps the larger step total', async () => {
    await raceToInsert([
      () =>
        measurementRepository.upsertStepData(
          userId,
          userId,
          5000,
          '2026-09-20',
          'Fitbit'
        ),
      () =>
        measurementRepository.upsertStepData(
          userId,
          userId,
          8000,
          '2026-09-20',
          'Fitbit'
        ),
    ]);

    expect(await dayRows('2026-09-20')).toEqual([
      { steps: 8000, weight: null, body_fat_percentage: null },
    ]);
  });

  it('keeps both measurements written to one day', async () => {
    await raceToInsert([
      () =>
        measurementRepository.upsertCheckInMeasurements(
          userId,
          userId,
          '2026-09-21',
          { weight: 80 },
          'Fitbit'
        ),
      () =>
        measurementRepository.upsertCheckInMeasurements(
          userId,
          userId,
          '2026-09-21',
          { body_fat_percentage: 20 },
          'Fitbit'
        ),
    ]);

    expect(await dayRows('2026-09-21')).toEqual([
      { steps: null, weight: 80, body_fat_percentage: 20 },
    ]);
  });

  it('never applies an edit to a replacement row for the same owner and day', async () => {
    const day = '2026-09-26';
    const original = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 80 },
      'Fitbit'
    );
    await measurementRepository.deleteCheckInMeasurements(
      original.id,
      userId,
      userId
    );
    const replacement = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 82 },
      'Fitbit'
    );
    expect(replacement.id).not.toEqual(original.id);

    const edit = await measurementRepository.updateCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 75 },
      'manual',
      original.id
    );
    expect(edit).toBeFalsy();
    expect(await dayRows(day)).toEqual([
      { steps: null, weight: 82, body_fat_percentage: null },
    ]);
  });

  it('checks the delegate for edits and deletes and attributes only permitted writes', async () => {
    const delegate = randomUUID();
    const email = `delegate-${delegate}@example.test`;
    const day = '2026-09-28';
    const { id } = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 80 },
      'Fitbit'
    );
    const edit = () =>
      measurementRepository.updateCheckInMeasurements(
        userId,
        delegate,
        day,
        { weight: 75 },
        'manual',
        id
      );
    const remove = () =>
      measurementRepository.deleteCheckInMeasurements(id, userId, delegate);
    const snapshot = async () =>
      (
        await db.query(
          `SELECT c.weight, c.updated_at, c.updated_by_user_id, s.source
       FROM public.check_in_measurements c
       JOIN public.check_in_measurement_sources s ON s.check_in_measurement_id = c.id AND s.field = 'weight'
       WHERE c.id = $1`,
          [id]
        )
      ).rows;
    await db.query(
      'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true)',
      [delegate, email]
    );
    try {
      const before = await snapshot();
      expect(before).toHaveLength(1);
      expect(await edit()).toBeNull();
      expect(await remove()).toBe(false);
      expect(await snapshot()).toEqual(before);
      await db.query(
        `INSERT INTO public.family_access
        (owner_user_id,family_user_id,family_email,access_permissions,is_active,status)
        VALUES ($1,$2,$3,'{"can_manage_checkin":true}',true,'active')`,
        [userId, delegate, email]
      );
      await edit();
      expect(await snapshot()).toEqual([
        expect.objectContaining({
          weight: 75,
          updated_by_user_id: delegate,
          source: 'manual',
        }),
      ]);
      expect(await remove()).toBe(true);
      expect(await dayRows(day)).toEqual([]);
    } finally {
      await db.query('DELETE FROM public."user" WHERE id = $1', [delegate]);
    }
  });

  it('queues a delete behind an in-flight sync for this owner', async () => {
    const day = '2026-09-27';
    const row = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 80 },
      'Fitbit'
    );
    await gate.query('BEGIN');
    await gate.query(
      "SELECT pg_advisory_xact_lock(hashtext('check-in-sources:' || $1))",
      [userId]
    );
    const deletion = measurementRepository.deleteCheckInMeasurements(
      row.id,
      userId,
      userId
    );
    try {
      await vi.waitFor(
        async () => {
          const waiting = await db.query(
            `SELECT 1 FROM pg_locks
             WHERE locktype = 'advisory' AND NOT granted
               AND objid = hashtext('check-in-sources:' || $1)::oid`,
            [userId]
          );
          expect(waiting.rowCount).toBe(1);
        },
        { timeout: 3000, interval: 25 }
      );
      expect(await dayRows(day)).toHaveLength(1);
    } finally {
      await gate.query('COMMIT');
    }
    expect(await deletion).toBe(true);
    expect(await dayRows(day)).toHaveLength(0);
  });

  it('keeps a manual edit made while a sync holds the day', async () => {
    const original = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      '2026-09-23',
      { weight: 80 },
      'Fitbit'
    );
    await gate.query('BEGIN');
    await gate.query(
      "SELECT pg_advisory_xact_lock(hashtext('check-in-sources:' || $1))",
      [userId]
    );
    const edit = measurementRepository.updateCheckInMeasurements(
      userId,
      userId,
      '2026-09-23',
      { weight: 75 },
      'manual',
      original.id
    );
    try {
      await vi.waitFor(
        async () => {
          const waiting = await db.query(
            `SELECT count(*)::int AS n FROM pg_locks
             WHERE locktype = 'advisory' AND NOT granted`
          );
          expect(waiting.rows[0].n).toBe(1);
        },
        { timeout: 10000, interval: 50 }
      );
      // What a sync holding the lock would write after reading the day.
      await gate.query(
        `UPDATE public.check_in_measurements SET weight = 90
         WHERE user_id = $1 AND entry_date = '2026-09-23'`,
        [userId]
      );
    } finally {
      await gate.query('COMMIT');
    }
    await edit;

    const stored = await db.query(
      `SELECT c.weight, s.source
       FROM public.check_in_measurements c
       JOIN public.check_in_measurement_sources s
         ON s.check_in_measurement_id = c.id AND s.field = 'weight'
       WHERE c.user_id = $1 AND c.entry_date = '2026-09-23'`,
      [userId]
    );
    expect(stored.rows).toEqual([{ weight: 75, source: 'manual' }]);
  });

  it('preserves paired water after weight-only edits and clears it with the percentage', async () => {
    const day = '2026-10-11';
    const save = (values: {
      weight?: number;
      body_water_percentage?: number | null;
    }) =>
      measurementRepository.upsertCheckInMeasurements(
        userId,
        userId,
        day,
        values,
        'manual'
      );
    const initial = await save({ weight: 80, body_water_percentage: 50 });
    expect(Number(initial.body_water_mass_kg)).toBe(40);
    expect(Number((await save({ weight: 82 })).body_water_mass_kg)).toBe(40);
    // The extra response field must never let a client supply a different mass.
    const forged = { weight: 83, body_water_mass_kg: 10 };
    const kept = await measurementRepository.updateCheckInMeasurements(
      userId,
      userId,
      day,
      forged,
      'manual',
      initial.id
    );
    expect(Number(kept?.body_water_mass_kg)).toBe(40);
    // A form may post every visible field, including the unchanged percentage.
    const echoed = await measurementRepository.updateCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 84, body_water_percentage: 50 },
      'manual',
      initial.id
    );
    expect(Number(echoed?.body_water_mass_kg)).toBe(40);
    const edited = await save({ weight: 82, body_water_percentage: 45 });
    expect(Number(edited.body_water_mass_kg)).toBeCloseTo(36.9);
    expect(
      (await save({ body_water_percentage: null })).body_water_mass_kg
    ).toBeNull();
    expect(
      Number((await save({ body_water_percentage: 50 })).body_water_mass_kg)
    ).toBe(41);
  });

  it.each([
    ['2026-10-17', false],
    ['2026-10-18', true],
  ] as const)(
    'saves a mass for date-only Garmin records on %s (reversed %s)',
    async (date, reverse) => {
      const records = parseGarminHealthMeasurements({
        body_composition: [{ date, weight: 80, body_water_percentage: 50 }],
      });
      expect(records).toHaveLength(2);
      const result = await processHealthData(
        reverse ? records.reverse() : records,
        userId,
        userId
      );
      expect(result.errors).toEqual([]);
      const [row] =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          date,
          date
        );
      expect(row).toMatchObject({
        weight: 80,
        body_water_percentage: 50,
        body_water_mass_kg: 40,
      });
    }
  );

  it('keeps the original water mass when Garmin replays a day after a manual weight edit', async () => {
    const date = '2026-10-22';
    const sync = async () => {
      const records = parseGarminHealthMeasurements({
        body_composition: [{ date, weight: 80, body_water_percentage: 50 }],
      });
      const result = await processHealthData(records, userId, userId);
      expect(result.errors).toEqual([]);
      const [row] =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          date,
          date
        );
      return row;
    };
    await db.query(
      `INSERT INTO public.user_preferences (user_id, measurement_source_priority)
       VALUES ($1, '{Garmin}')
       ON CONFLICT (user_id) DO UPDATE
       SET measurement_source_priority = EXCLUDED.measurement_source_priority`,
      [userId]
    );
    try {
      expect(await sync()).toMatchObject({
        weight: 80,
        body_water_mass_kg: 40,
      });
      await measurementRepository.upsertCheckInMeasurements(
        userId,
        userId,
        date,
        { weight: 82 },
        'manual'
      );
      // Ranking protects the manual weight but still accepts Garmin's water.
      expect(await sync()).toMatchObject({
        weight: 82,
        body_water_percentage: 50,
        body_water_mass_kg: 40,
        sources: { weight: 'manual', body_water_percentage: 'garmin' },
      });
    } finally {
      await measurementSourceRepository.setMeasurementSourcePriority(
        userId,
        []
      );
    }
  });

  it('preserves only known, unpaired water conversions from the same source without a ranking', async () => {
    const entryDate = '2026-10-23';
    const save = async (
      source: string,
      measurements: Record<string, number>,
      bodyWaterMassKg?: number
    ) => {
      const [row] = await measurementRepository.bulkUpsertCheckInMeasurements(
        userId,
        userId,
        [{ entryDate, source, measurements, bodyWaterMassKg }]
      );
      return row.body_water_mass_kg === null
        ? null
        : Number(row.body_water_mass_kg);
    };
    const water = { body_water_percentage: 50.125 };
    expect(await save('Garmin', water)).toBeNull();
    // The first weight uses the stored 50.13%. A replay must keep that estimate.
    expect(await save('manual', { weight: 80 })).toBeCloseTo(40.104, 4);
    expect(await save('Garmin', water)).toBeCloseTo(40.104, 4);
    await save('manual', { weight: 82 });
    expect(await save('garmin', water)).toBeCloseTo(40.104, 4);
    const single = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      entryDate,
      water,
      'Garmin'
    );
    expect(Number(single.body_water_mass_kg)).toBeCloseTo(40.104, 4);
    expect(await save('Fitbit', water)).toBeCloseTo(41.1025, 4);
    expect(await save('Fitbit', { body_water_percentage: 50 })).toBe(41);
    // Stronger evidence wins even at the same percentage.
    expect(
      await save('Fitbit', { body_water_percentage: 50, weight: 84 })
    ).toBe(42);
    expect(await save('Fitbit', { body_water_percentage: 50 }, 43)).toBe(43);
  });

  it.each([
    ['2026-10-24', 'upsert', false],
    ['2026-10-25', 'edit', false],
    ['2026-10-26', 'bulk', false],
    ['2026-10-27', 'upsert', true],
    ['2026-10-28', 'edit', true],
    ['2026-10-29', 'bulk', true],
  ] as const)(
    'estimates water once when the first weight arrives separately on %s (%s, form echo %s)',
    async (date, path, echo) => {
      const initial = await measurementRepository.upsertCheckInMeasurements(
        userId,
        userId,
        date,
        { body_water_percentage: 50 },
        'Garmin'
      );
      expect(initial.body_water_mass_kg).toBeNull();
      const save = async (weight: number) => {
        const values = echo
          ? { weight, body_water_percentage: 50 }
          : { weight };
        if (path === 'edit') {
          return measurementRepository.updateCheckInMeasurements(
            userId,
            userId,
            date,
            values,
            'manual',
            initial.id
          );
        }
        if (path === 'bulk') {
          const [row] =
            await measurementRepository.bulkUpsertCheckInMeasurements(
              userId,
              userId,
              [{ entryDate: date, source: 'manual', measurements: values }]
            );
          return row;
        }
        return measurementRepository.upsertCheckInMeasurements(
          userId,
          userId,
          date,
          values,
          'manual'
        );
      };
      expect(Number((await save(80)).body_water_mass_kg)).toBe(40);
      await save(82);
      const [row] =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          date,
          date
        );
      expect(row).toMatchObject({
        weight: 82,
        body_water_percentage: 50,
        body_water_mass_kg: 40,
        sources: { weight: 'manual', body_water_percentage: 'Garmin' },
      });
    }
  );

  it('fills only missing first-weight estimates across mixed bulk updates', async () => {
    const first = '2026-11-01';
    const known = '2026-11-02';
    const legacy = '2026-11-03';
    const changed = '2026-11-04';
    for (const date of [first, known, legacy, changed]) {
      await measurementRepository.upsertCheckInMeasurements(
        userId,
        userId,
        date,
        date === first
          ? { body_water_percentage: 50 }
          : { weight: 80, body_water_percentage: 50 },
        'manual'
      );
    }
    // Old rows with both daily values and no known pairing stay unknown.
    await db.query(
      'UPDATE check_in_measurements SET body_water_mass_kg = NULL WHERE user_id = $1 AND entry_date = $2',
      [userId, legacy]
    );
    const rows = await measurementRepository.bulkUpsertCheckInMeasurements(
      userId,
      userId,
      [
        { entryDate: first, source: 'Garmin', measurements: { weight: 80 } },
        { entryDate: known, source: 'Garmin', measurements: { weight: 82 } },
        { entryDate: legacy, source: 'Garmin', measurements: { weight: 82 } },
        {
          entryDate: changed,
          source: 'Garmin',
          measurements: { body_water_percentage: 55 },
        },
      ]
    );
    expect(rows.map((row) => row.body_water_mass_kg)).toEqual([
      40,
      40,
      null,
      44,
    ]);
  });

  it('uses the saved weight for a later percentage edit and freezes the result', async () => {
    const date = '2026-10-19';
    const initial = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      date,
      { weight: 80 },
      'manual'
    );
    const edit = (values: {
      weight?: number;
      body_water_percentage?: number;
    }) =>
      measurementRepository.updateCheckInMeasurements(
        userId,
        userId,
        date,
        values,
        'manual',
        initial.id
      );
    expect(
      Number((await edit({ body_water_percentage: 50 }))?.body_water_mass_kg)
    ).toBe(40);
    expect(Number((await edit({ weight: 82 }))?.body_water_mass_kg)).toBe(40);
    expect(
      Number((await edit({ body_water_percentage: 51 }))?.body_water_mass_kg)
    ).toBeCloseTo(41.82);
    // Yesterday's weight cannot supply today's percentage.
    const alone = await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      '2026-10-20',
      { body_water_percentage: 50 },
      'manual'
    );
    expect(alone.body_water_mass_kg).toBeNull();
  });

  it('estimates date-only water with the weight that survives ranking', async () => {
    const date = '2026-10-21';
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      date,
      { weight: 80 },
      'manual'
    );
    await db.query(
      `INSERT INTO public.user_preferences (user_id, measurement_source_priority)
       VALUES ($1, '{Garmin}')
       ON CONFLICT (user_id) DO UPDATE
       SET measurement_source_priority = EXCLUDED.measurement_source_priority`,
      [userId]
    );
    try {
      const result = await processHealthData(
        [
          { date, type: 'weight', source: 'Garmin', value: 82 },
          { date, type: 'body_water_percentage', source: 'Garmin', value: 50 },
        ],
        userId,
        userId
      );
      expect(result.errors).toEqual([]);
      const [row] =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          date,
          date
        );
      expect(row).toMatchObject({
        weight: 80,
        body_water_percentage: 50,
        body_water_mass_kg: 40,
      });
    } finally {
      await db.query(
        "UPDATE public.user_preferences SET measurement_source_priority = '{}' WHERE user_id = $1",
        [userId]
      );
    }
  });

  it('uses the winning percentage to estimate missing mass and protects known mass', async () => {
    const firstWeight = '2026-10-30';
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      firstWeight,
      { body_water_percentage: 50 },
      'manual'
    );
    const day = '2026-10-12';
    const otherDay = '2026-10-13';
    for (const entryDate of [day, otherDay]) {
      await measurementRepository.upsertCheckInMeasurements(
        userId,
        userId,
        entryDate,
        { weight: 80, body_water_percentage: 50 },
        'Fitbit'
      );
    }
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      day,
      { body_water_percentage: 55, weight: 80 },
      'manual'
    );
    // The unchanged weight still belongs to Fitbit. Garmin can now replace
    // that weight but must not replace the higher-priority manual water.
    await db.query(
      `INSERT INTO public.user_preferences (user_id, measurement_source_priority)
       VALUES ($1, '{Garmin,Fitbit}')
       ON CONFLICT (user_id) DO UPDATE
       SET measurement_source_priority = EXCLUDED.measurement_source_priority`,
      [userId]
    );
    try {
      const [kept, unpaired, estimated] =
        await measurementRepository.bulkUpsertCheckInMeasurements(
          userId,
          userId,
          [
            {
              entryDate: day,
              source: 'Garmin',
              measurements: { weight: 82, body_water_percentage: 60 },
            },
            {
              entryDate: otherDay,
              source: 'Garmin',
              measurements: { body_water_percentage: 65 },
            },
            {
              entryDate: firstWeight,
              source: 'Garmin',
              measurements: { weight: 80, body_water_percentage: 60 },
              bodyWaterMassKg: 48,
            },
          ]
        );
      // Only the weight wins. The estimate uses the saved 50%, not Garmin's 60%.
      expect(estimated).toMatchObject({
        weight: 80,
        body_water_percentage: 50,
        body_water_mass_kg: 40,
      });
      expect(Number(kept.weight)).toBe(82);
      expect(Number(kept.body_water_percentage)).toBe(55);
      expect(Number(kept.body_water_mass_kg)).toBe(44);
      expect(Number(unpaired.body_water_mass_kg)).toBe(52);
      const rows =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          day,
          day
        );
      expect(Number(rows[0].body_water_mass_kg)).toBe(44);
      expect(rows[0].sources).toEqual({
        weight: 'Garmin',
        body_water_percentage: 'manual',
      });
    } finally {
      await db.query(
        "UPDATE public.user_preferences SET measurement_source_priority = '{}' WHERE user_id = $1",
        [userId]
      );
    }
  });

  it('retains the exact incoming mass through percentage rounding and later weight syncs', async () => {
    const entryDate = '2026-10-14';
    const source = 'Health Connect';
    const [initial] = await measurementRepository.bulkUpsertCheckInMeasurements(
      userId,
      userId,
      [
        { entryDate, source, measurements: { weight: 82 } },
        {
          entryDate,
          source,
          measurements: {},
          bodyWaterMassKg: 40,
          fromWeight: () => ({ body_water_percentage: 48.78 }),
        },
      ]
    );
    expect(Number(initial.body_water_mass_kg)).toBe(40);
    const [changed] = await measurementRepository.bulkUpsertCheckInMeasurements(
      userId,
      userId,
      [{ entryDate, source, measurements: { weight: 84 } }]
    );
    expect(Number(changed.body_water_mass_kg)).toBe(40);
    const [updated] = await measurementRepository.bulkUpsertCheckInMeasurements(
      userId,
      userId,
      [
        {
          entryDate,
          source,
          measurements: { weight: 86, body_water_percentage: 50 },
        },
        { entryDate, source, measurements: { weight: 88 } },
      ]
    );
    expect(Number(updated.weight)).toBe(88);
    expect(Number(updated.body_water_mass_kg)).toBe(43);
  });

  it('keeps an echoed percentage with its source but attributes a new mass at the same percentage', async () => {
    const date = '2026-10-15';
    const read = async () => {
      const [row] =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          date,
          date
        );
      return row;
    };
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      date,
      { weight: 80, body_water_percentage: 50 },
      'Garmin'
    );
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      date,
      { weight: 82, body_water_percentage: 50 },
      'manual'
    );
    expect(await read()).toMatchObject({
      body_water_mass_kg: 40,
      sources: { body_water_percentage: 'Garmin' },
    });

    // This is a new measurement, even though 41 / 82 is also 50%.
    const result = await processHealthData(
      [{ date, type: 'BodyWaterMass', source: 'manual', value: 41 }],
      userId,
      userId
    );
    expect(result.errors).toEqual([]);
    expect(await read()).toMatchObject({
      body_water_percentage: 50,
      body_water_mass_kg: 41,
      sources: { body_water_percentage: 'manual' },
    });
  });

  it('pairs water within a sync independently of which daily weight wins', async () => {
    const date = '2026-10-16';
    const reading = {
      date,
      source: 'Health Connect',
      timestamp: date + 'T07:00:00Z',
    };
    const water = { ...reading, type: 'BodyWaterMass', value: 40 };
    const morning = { ...reading, type: 'weight', value: 80 };
    const evening = { ...morning, value: 82, timestamp: date + 'T18:00:00Z' };
    const read = async () => {
      const [row] =
        await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          date,
          date
        );
      return row;
    };
    for (const [batch, dailyWeight] of [
      [[morning, water, evening], 82],
      [[evening, morning, water], 80],
      [[water, morning, evening], 82],
    ] as const) {
      const result = await processHealthData(batch, userId, userId);
      expect(result.errors).toEqual([]);
      expect(await read()).toMatchObject({
        weight: dailyWeight,
        body_water_percentage: 50,
        body_water_mass_kg: 40,
      });
    }
    // This would round to 100% at 80 kg and would fit the daily 82 kg.
    // Reject it against the unrounded pair and keep the valid reading.
    const invalid = await processHealthData(
      [morning, { ...water, value: 80.001 }, evening],
      userId,
      userId
    );
    expect(invalid.errors).toHaveLength(1);
    expect(await read()).toMatchObject({
      weight: 82,
      body_water_percentage: 50,
      body_water_mass_kg: 40,
    });
  });

  it('converts body water with a weight typed in just before the write', async () => {
    const day = '2026-09-24';
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      userId,
      day,
      { weight: 80 },
      'Fitbit'
    );
    await db.query(
      `INSERT INTO public.user_preferences (user_id, measurement_source_priority)
       VALUES ($1, '{"Health Connect",Fitbit}')
       ON CONFLICT (user_id) DO UPDATE
       SET measurement_source_priority = EXCLUDED.measurement_source_priority`,
      [userId]
    );
    await gate.query('BEGIN');
    await gate.query(
      "SELECT pg_advisory_xact_lock(hashtext('check-in-sources:' || $1))",
      [userId]
    );
    const sync = measurementRepository.bulkUpsertCheckInMeasurements(
      userId,
      userId,
      [
        {
          entryDate: day,
          measurements: { weight: 100 },
          source: 'Health Connect',
        },
        {
          entryDate: day,
          measurements: {},
          source: 'Health Connect',
          fromWeight: (weight) =>
            weight ? { body_water_percentage: (45 / weight) * 100 } : null,
        },
      ]
    );
    try {
      await vi.waitFor(
        async () => {
          const waiting = await db.query(
            `SELECT count(*)::int AS n FROM pg_locks
             WHERE locktype = 'advisory' AND NOT granted`
          );
          expect(waiting.rows[0].n).toBe(1);
        },
        { timeout: 10000, interval: 50 }
      );
      // What a manual edit holding the lock would write.
      await gate.query(
        `WITH edited AS (
           UPDATE public.check_in_measurements SET weight = 90
           WHERE user_id = $1 AND entry_date = $2 RETURNING id
         )
         UPDATE public.check_in_measurement_sources s SET source = 'manual'
         FROM edited
         WHERE s.check_in_measurement_id = edited.id AND s.field = 'weight'`,
        [userId, day]
      );
    } finally {
      await gate.query('COMMIT');
    }
    await sync;
    await db.query(
      `UPDATE public.user_preferences SET measurement_source_priority = '{}'
       WHERE user_id = $1`,
      [userId]
    );

    const stored = await db.query(
      `SELECT weight::float, body_water_percentage::float
       FROM public.check_in_measurements
       WHERE user_id = $1 AND entry_date = $2`,
      [userId, day]
    );
    expect(stored.rows).toEqual([{ weight: 90, body_water_percentage: 50 }]);
  });

  it('still offers a source whose values another one replaced', async () => {
    for (const source of ['Polar', 'Withings', 'withings']) {
      await measurementRepository.upsertCheckInMeasurements(
        userId,
        userId,
        '2026-09-25',
        { weight: 80 },
        source
      );
    }
    await measurementRepository.upsertStepData(
      userId,
      userId,
      5000,
      '2026-09-25',
      'Oura'
    );

    const { available_sources: sources } =
      await measurementSourceRepository.getMeasurementSourcePriority(userId);
    expect(sources).toContain('Polar');
    expect(
      sources.filter((source) => source.toLowerCase() === 'withings')
    ).toHaveLength(1);
    expect(sources).not.toContain('Oura');
  });

  it('merges two overlapping batches', async () => {
    await raceToInsert([
      () =>
        measurementRepository.bulkUpsertCheckInMeasurements(userId, userId, [
          {
            entryDate: '2026-09-22',
            measurements: { weight: 81, steps: 3000 },
            source: 'Fitbit',
          },
        ]),
      () =>
        measurementRepository.bulkUpsertCheckInMeasurements(userId, userId, [
          {
            entryDate: '2026-09-22',
            measurements: { body_fat_percentage: 21, steps: 4000 },
            source: 'Fitbit',
          },
        ]),
    ]);

    expect(await dayRows('2026-09-22')).toEqual([
      { steps: 4000, weight: 81, body_fat_percentage: 21 },
    ]);
  });
});
