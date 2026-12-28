/**
 * A person's own measurement categories and the cuff's pulse in a custom report, against
 * a migrated PostgreSQL. Skipped when no database is reachable.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endPool } from '../db/poolManager.js';
import {
  getBloodPressureDays,
  getCustomCategoryDays,
} from '../models/customReportMetricsRepository.js';

const userId = randomUUID();
const otherId = randomUUID();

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
    try {
      await probe.connect();
    } catch (error) {
      if (required) throw error;
      return false;
    }
    try {
      await probe.query('SELECT 1 FROM public.custom_measurements LIMIT 0');
      return true;
    } catch (error) {
      if (required || process.env.CI === 'true') throw error;
      return false;
    }
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

describe.skipIf(!reachable)('custom report categories (PostgreSQL)', () => {
  let db: pg.Client;

  const addCategory = async (owner: string, unit: string, dataType: string) => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO custom_categories (id, user_id, name, measurement_type, frequency, data_type)
       VALUES ($1, $2, $3, $4, 'All', $5)`,
      [id, owner, `cat ${id.slice(0, 8)}`, unit, dataType]
    );
    return id;
  };
  const addValue = (
    owner: string,
    category: string,
    day: string,
    value: string
  ) =>
    db.query(
      `INSERT INTO custom_measurements (user_id, category_id, value, entry_date)
       VALUES ($1, $2, $3, $4)`,
      [owner, category, value, day]
    );

  beforeAll(async () => {
    db = client();
    await db.connect();
    for (const id of [userId, otherId])
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `report-categories-${id}@example.test`]
      );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [userId, otherId],
    ]);
    await db.end();
    await endPool();
  });

  it("averages a day's numbers, skips text, and stays inside the range", async () => {
    const flow = await addCategory(userId, 'L/min', 'numeric');
    const empty = await addCategory(userId, 'points', 'numeric');
    await addValue(userId, flow, '2026-01-01', '100');
    await addValue(userId, flow, '2026-01-02', '400');
    await addValue(userId, flow, '2026-01-02', ' 420.5 ');
    await addValue(userId, flow, '2026-01-03', 'not taken');
    await addValue(userId, flow, '2026-01-04', '-1.5');
    expect(
      await getCustomCategoryDays(
        userId,
        [flow, empty],
        '2026-01-02',
        '2026-01-31'
      )
    ).toEqual({
      [flow]: {
        unit: 'L/min',
        days: { '2026-01-02': 410.25, '2026-01-04': -1.5 },
      },
      [empty]: { unit: 'points', days: {} },
    });
  });

  it('reads a value the driver wrote with an exponent', async () => {
    const tiny = await addCategory(userId, 'mg/L', 'numeric');
    await addValue(userId, tiny, '2026-02-01', '1e-7');
    await addValue(userId, tiny, '2026-02-02', '2.5E+3');
    await addValue(userId, tiny, '2026-02-03', '1e');
    expect(
      await getCustomCategoryDays(userId, [tiny], '2026-02-01', '2026-02-28')
    ).toEqual({
      [tiny]: {
        unit: 'mg/L',
        days: { '2026-02-01': 1e-7, '2026-02-02': 2500 },
      },
    });
  });

  it("leaves out someone else's, text and uncertain-unit categories", async () => {
    const theirs = await addCategory(otherId, 'L/min', 'numeric');
    await addValue(otherId, theirs, '2026-01-02', '300');
    const text = await addCategory(userId, 'note', 'text');
    await addValue(userId, text, '2026-01-02', '5');
    const pounds = await addCategory(userId, 'lbs', 'numeric');
    await addValue(userId, pounds, '2026-01-02', '80');
    expect(
      await getCustomCategoryDays(
        userId,
        [theirs, text, pounds],
        '2026-01-01',
        '2026-01-31'
      )
    ).toEqual({});
  });

  it("averages the cuff's pulse by day and skips readings without one", async () => {
    for (const [day, pulse] of [
      ['2026-01-05', 60],
      ['2026-01-05', 71],
      ['2026-01-06', null],
    ])
      await db.query(
        `INSERT INTO vitals_entries
           (user_id, entry_date, "timestamp", systolic_mmhg, diastolic_mmhg, pulse_bpm, source_provider)
         VALUES ($1, $2::date, now(), 120, 80, $3, 'manual')`,
        [userId, day, pulse]
      );
    expect(
      await getBloodPressureDays(
        userId,
        'cuffPulse',
        '2026-01-01',
        '2026-01-31'
      )
    ).toEqual({ '2026-01-05': 65.5 });
  });
});
