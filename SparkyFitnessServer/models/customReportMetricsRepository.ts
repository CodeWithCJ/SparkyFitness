import { getClient } from '../db/poolManager.js';
import type { DaySeries } from '@workspace/shared';

// Daily values for the custom report metrics Compare does not have: water, body
// measurements and blood pressure. Every read is scoped to the user, as the other
// report readers are.

type Numeric = string | number;

async function query<Row>(
  userId: string,
  sql: string,
  params: unknown[]
): Promise<Row[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(sql, params);
    return result.rows as Row[];
  } finally {
    client.release();
  }
}

function finite(value: Numeric | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Water drunk each day, in ml, on days with a drink logged. */
export async function getWaterDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; ml: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, SUM(water_ml) AS ml
       FROM water_intake
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.ml);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

export type BodyMeasurementColumn = 'body_fat_percentage' | 'waist';

// A closed list, because the column name goes into the statement text.
const BODY_COLUMNS: readonly BodyMeasurementColumn[] = [
  'body_fat_percentage',
  'waist',
];

/** A check-in body measurement by day (body fat in percent, waist in cm), where one was entered. */
export async function getBodyMeasurementDays(
  userId: string,
  column: BodyMeasurementColumn,
  from: string,
  to: string
): Promise<DaySeries> {
  if (!BODY_COLUMNS.includes(column)) {
    throw new RangeError(`unknown body measurement ${String(column)}`);
  }
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, ${column} AS value
       FROM check_in_measurements
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND ${column} IS NOT NULL
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.value);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

/**
 * Systolic or diastolic pressure by day: the mean of the day's readings, manual and
 * synced together. A value outside what a person can have (a device glitch) is left out.
 */
export async function getBloodPressureDays(
  userId: string,
  part: 'systolic' | 'diastolic',
  from: string,
  to: string
): Promise<DaySeries> {
  const column = part === 'systolic' ? 'systolic_mmhg' : 'diastolic_mmhg';
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(${column}) AS value
       FROM vitals_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND ${column} BETWEEN 30 AND 300
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.value);
    if (value !== null) out[row.day] = value;
  }
  return out;
}
