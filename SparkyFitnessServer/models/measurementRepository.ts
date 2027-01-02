import {
  withClient,
  withTransaction,
  type DatabaseClient,
  type TransactionClient,
} from '../db/clientScope.js';
import type { PoolClient } from 'pg';
import type {
  CustomMeasurementsResponse,
  DatabaseCheckInMeasurementsMutator,
  DatabaseCustomCategoriesMutator,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { ValidationError } from '../utils/errors.js';
import {
  areSameScaleCustomUnits,
  canonicalCustomStorageUnit,
  convertCustomMeasurement,
  isAllowedLockedCategoryUnit,
  isConvertibleCustomUnit,
  isUnitLockedCustomCategory,
  isValidNumericMeasurementValue,
  isWebCanonicalMetricAlias,
} from '@workspace/shared';
import foodRepository from './foodMisc.js';
import preferenceRepository from './preferenceRepository.js';
import {
  CHECK_IN_SOURCES_SQL,
  getCheckInSourcesWithClient,
  getSourcePriorityWithClient,
  lockCheckInSourcesWithClient,
  recordCheckInSourcesWithClient,
  recordSeenSourcesWithClient,
  WEIGHT_SOURCE_SQL,
  type CheckInSourceWrite,
} from './measurementSourceRepository.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import {
  canReplaceMeasurement,
  isUserOriginatedSource,
  measurementSourceKey,
  resolveBackgroundStepCalories,
  isDayString,
  isValidTimeZone,
  localDateToDay,
  todayInZone,
} from '@workspace/shared';

/**
 * Helper to derive a default UTC entry_timestamp ISO string when omitted or invalid.
 * Avoids timezone jump issues by leveraging isDayString and Date.UTC date construction.
 * Compares entryDate with todayInZone(userTimezone) to detect if logging for the user's current day.
 */
function defaultEntryTimestamp(
  entryTimestamp: string | null | undefined,
  entryDate: string | null | undefined,
  entryHour: number | null | undefined,
  userTimezone?: string | null
): string {
  if (entryTimestamp && entryTimestamp.trim() !== '') {
    return entryTimestamp;
  }
  if (entryDate && isDayString(entryDate)) {
    const parts = entryDate.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);

    if (
      entryHour !== null &&
      entryHour !== undefined &&
      !isNaN(Number(entryHour))
    ) {
      return new Date(
        Date.UTC(year, month - 1, day, Number(entryHour), 0, 0, 0)
      ).toISOString();
    }

    const now = new Date();
    const tz =
      userTimezone && isValidTimeZone(userTimezone) ? userTimezone : 'UTC';
    const currentDayInZone = todayInZone(tz);
    if (entryDate === currentDayInZone) {
      return now.toISOString();
    }

    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0)).toISOString();
  }

  return new Date().toISOString();
}
// SECURITY: Whitelist allowed measurement columns to prevent SQL injection via dynamic keys
const ALLOWED_CHECK_IN_COLUMNS = [
  'weight',
  'neck',
  'waist',
  'hips',
  'steps',
  'height',
  'body_fat_percentage',
  'muscle_mass_kg',
  'bone_mass_kg',
  'body_water_percentage',
  'bmr',
  'resting_heart_rate',
];
// Column types for the batch-UPDATE unnest casts in bulkUpsertCheckInMeasurements.
const CHECK_IN_COLUMN_TYPES: Record<string, string> = {
  weight: 'numeric',
  neck: 'numeric',
  waist: 'numeric',
  hips: 'numeric',
  steps: 'integer',
  height: 'numeric',
  body_fat_percentage: 'numeric',
  muscle_mass_kg: 'numeric',
  bone_mass_kg: 'numeric',
  body_water_percentage: 'numeric',
  body_water_mass_kg: 'numeric',
  bmr: 'numeric',
  resting_heart_rate: 'integer',
};
// Read for the exact day only, never carried forward from an earlier one.
const EXACT_DAY_CHECK_IN_COLUMNS = new Set(['steps', 'bmr']);
// For each column, the row getLatestCheckInMeasurementsOnOrBeforeDate takes its
// value from, so the source it reports belongs to that value. Same conditions
// as the subselects there; `$1` is the user and `$2` the day.
const LATEST_CHECK_IN_ROWS_SQL = ALLOWED_CHECK_IN_COLUMNS.map(
  (column) =>
    `('${column}', (SELECT id FROM check_in_measurements WHERE user_id = $1 AND entry_date ${EXACT_DAY_CHECK_IN_COLUMNS.has(column) ? '=' : '<='} $2 AND ${column} IS NOT NULL${column === 'steps' ? '' : ` AND ${column} > 0`} ORDER BY entry_date DESC LIMIT 1))`
).join(', ');

// Match PostgreSQL NUMERIC(5, 2) rounding, including decimal ties, without
// rounding the incoming percentage used to calculate the original mass.
const storedWaterPercentage = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
});

// A percentage can arrive before the day's first weight. Estimate once under
// the check-in lock. Older rows that already had a weight but no known mass
// have no reliable pairing, so a weight edit must leave those alone.
function massFromFirstWeight(
  previous: Record<string, unknown> | undefined,
  weight: unknown
): number | undefined {
  if (
    previous?.weight !== null ||
    previous.body_water_mass_kg !== null ||
    previous.body_water_percentage === null ||
    previous.body_water_percentage === undefined ||
    !(Number(weight) > 0)
  )
    return undefined;
  return (Number(previous.body_water_percentage) * Number(weight)) / 100;
}

/**
 * The mass belongs to the water reading, never to a later weight edit. An unchanged
 * percentage echoed by a manual form is still the old reading. Prefer a
 * weight supplied with the reading. Otherwise estimate the mass once from
 * the weight this day will keep, while the check-in lock is held.
 */
function waterMassForReading(
  reading: Record<string, unknown>,
  source: string,
  previous?: Record<string, unknown>,
  previousSource?: string,
  dailyWeight: unknown = reading.weight === undefined
    ? previous?.weight
    : reading.weight
): number | null {
  const percentage = reading.body_water_percentage;
  if (percentage === null || percentage === undefined) return null;
  if (
    isUserOriginatedSource(source) &&
    previous?.body_water_percentage !== null &&
    previous?.body_water_percentage !== undefined &&
    Number(previous.body_water_percentage) === Number(percentage)
  ) {
    return previous.body_water_mass_kg === null ||
      previous.body_water_mass_kg === undefined
      ? (massFromFirstWeight(previous, dailyWeight) ?? null)
      : Number(previous.body_water_mass_kg);
  }
  // Without a paired weight or a reading ID, a repeat of the same provider's
  // percentage is indistinguishable from a retry. Keep the known conversion
  // even if a manual edit has changed the day's weight in the meantime.
  if (
    reading.weight === undefined &&
    previous?.body_water_mass_kg !== undefined &&
    previous.body_water_mass_kg !== null &&
    previous.body_water_percentage !== undefined &&
    previous.body_water_percentage !== null &&
    previousSource &&
    measurementSourceKey(previousSource) === measurementSourceKey(source) &&
    storedWaterPercentage.format(Number(previous.body_water_percentage)) ===
      storedWaterPercentage.format(Number(percentage))
  ) {
    return Number(previous.body_water_mass_kg);
  }
  // An explicit clear must not reuse the weight being removed.
  const weight = Number(
    reading.weight === undefined ? dailyWeight : reading.weight
  );
  return weight > 0 ? (Number(percentage) * weight) / 100 : null;
}

/**
 * The source rows for values just written to one check-in. A form saves every
 * field it shows, so a value the person did not change keeps the source it had:
 * only what they typed becomes theirs. A cleared value loses its source.
 */
function checkInSourceWrites(
  checkInId: string,
  before: Record<string, unknown> | undefined,
  written: Record<string, unknown>,
  sourceOf: (field: string) => string,
  suppliedWaterMass = false
): CheckInSourceWrite[] {
  return Object.entries(written).flatMap(
    ([field, value]): CheckInSourceWrite[] => {
      // Mass always follows the percentage's source and ranking.
      if (field === 'body_water_mass_kg') return [];
      if (value === null || value === undefined) {
        return [{ checkInId, field, source: null }];
      }
      const previous = before?.[field];
      const unchanged =
        previous !== null &&
        previous !== undefined &&
        Number(previous) === Number(value);
      // An explicitly supplied mass can change even at the same percentage.
      // Filling an estimate on a form echo does not change the water source.
      const changedMass =
        suppliedWaterMass &&
        field === 'body_water_percentage' &&
        written.body_water_mass_kg !== before?.body_water_mass_kg;
      const source = sourceOf(field);
      if (unchanged && !changedMass && isUserOriginatedSource(source))
        return [];
      return [{ checkInId, field, source }];
    }
  );
}
// Tolerance in milliliters for matching historical manual records with incoming sync data
const WATER_ADOPTION_TOLERANCE_ML = 5;

async function upsertStepData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any,
  source: string
) {
  const client = await getClient(actingUserId); // User-specific operation, using actingUserId for RLS context
  try {
    await client.query('BEGIN');
    // The total read below must still be current when the source is credited.
    await lockCheckInSourcesWithClient(client, userId);
    const existingRecord = await client.query(
      'SELECT * FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2',
      [userId, date]
    );
    let result;
    if (existingRecord.rows.length > 0) {
      // Max-wins per day: an automated sync (device or provider) reports a
      // day's running step total, and reads can arrive out of order (a partial
      // early-day read, late-propagating records, cross-source dedup). GREATEST
      // keeps the largest total seen so a smaller/partial read never clobbers a
      // complete day. Manual user edits go through upsertCheckInMeasurements,
      // which overwrites, so a deliberate correction is still possible.
      const updateResult = await client.query(
        'UPDATE check_in_measurements SET steps = GREATEST($1::integer, steps), updated_at = now(), updated_by_user_id = $2 WHERE entry_date = $3 AND user_id = $4 RETURNING *',
        [value, actingUserId, date, userId]
      );
      result = updateResult.rows[0];
    } else {
      // A concurrent write may have created the day since the lookup; apply
      // the same max-wins update to it instead of failing on the unique key.
      const insertResult = await client.query(
        `INSERT INTO check_in_measurements AS cm (user_id, entry_date, steps, created_by_user_id, updated_by_user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $4, now(), now())
         ON CONFLICT (user_id, entry_date) DO UPDATE
         SET steps = GREATEST(EXCLUDED.steps, cm.steps), updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id
         RETURNING *`,
        [userId, date, value, actingUserId]
      );
      result = insertResult.rows[0];
    }
    // The source is whoever reported the total that was kept.
    const previous = existingRecord.rows[0]?.steps;
    const keptTotal =
      Number(result?.steps) === Number(value) &&
      (previous === null ||
        previous === undefined ||
        Number(value) > Number(previous));
    if (keptTotal) {
      await recordCheckInSourcesWithClient(client, userId, [
        { checkInId: result.id, field: 'steps', source },
      ]);
    }
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
async function upsertWaterData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  waterMl: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any,
  source = 'manual'
) {
  const client = await getClient(actingUserId);
  try {
    // 1. SMART ADOPTION: If this is a sync (non-manual), check for a matching 'manual' record to "adopt"
    // This handles historical sync data that was moved to 'manual' during migration.
    if (source !== 'manual') {
      const existingSourceRecord = await client.query(
        'SELECT id FROM water_intake WHERE user_id = $1 AND entry_date = $2 AND source = $3',
        [userId, date, source]
      );
      if (existingSourceRecord.rows.length === 0) {
        // SMART ADOPTION: Look for a manual record within a tolerance (handles rounding differences)
        const matchingManualRecord = await client.query(
          `SELECT id, water_ml FROM water_intake 
           WHERE user_id = $1 AND entry_date = $2 AND source = 'manual' 
           AND water_ml BETWEEN $3::numeric - $4::numeric AND $3::numeric + $4::numeric
           LIMIT 1`,
          [userId, date, waterMl, WATER_ADOPTION_TOLERANCE_ML]
        );
        if (matchingManualRecord.rows.length > 0) {
          log(
            'info',
            `Adopting manual water record ${matchingManualRecord.rows[0].id} for source '${source}'. (Existing: ${matchingManualRecord.rows[0].water_ml}ml, Sync: ${waterMl}ml)`
          );
          const convertResult = await client.query(
            `UPDATE water_intake SET 
              source = $1, 
              water_ml = $2, -- Update to the sync provider's precise value
              updated_at = now(), 
              updated_by_user_id = $3 
            WHERE id = $4 
            RETURNING *`,
            [source, waterMl, actingUserId, matchingManualRecord.rows[0].id]
          );
          return convertResult.rows[0];
        }
      }
    }
    // 2. Standard atomic upsert by source
    const query = `
      INSERT INTO water_intake (user_id, entry_date, water_ml, source, created_by_user_id, updated_by_user_id, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $5, now(), now())
      ON CONFLICT (user_id, entry_date, source)
      DO UPDATE SET 
        water_ml = $3,
        updated_at = now(),
        updated_by_user_id = $5
      RETURNING *`;
    const values = [userId, date, waterMl, source, actingUserId];
    const result = await client.query(query, values);
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function incrementWaterData(
  userId: string,
  actingUserId: string,
  waterMl: number,
  date: string,
  source = 'manual'
) {
  const client = await getClient(actingUserId);
  try {
    const query = `
      INSERT INTO water_intake (user_id, entry_date, water_ml, source, created_by_user_id, updated_by_user_id, created_at, updated_at)
      VALUES ($1, $2, GREATEST(0::numeric, $3::numeric), $4, $5, $5, now(), now())
      ON CONFLICT (user_id, entry_date, source)
      DO UPDATE SET
        water_ml = GREATEST(0::numeric, water_intake.water_ml + $3::numeric),
        updated_at = now(),
        updated_by_user_id = $5
      RETURNING *`;
    const values = [userId, date, waterMl, source, actingUserId];
    const result = await client.query(query, values);
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWaterIntakeByDate(userId: any, date: any, source = null) {
  const client = await getClient(userId);
  try {
    let query;
    let values;
    if (source) {
      query =
        'SELECT * FROM water_intake WHERE user_id = $1 AND entry_date = $2 AND source = $3';
      values = [userId, date, source];
    } else {
      // Sum all sources for the day. `manual_ml` is broken out separately
      // because only manually logged water can be decremented from the diary
      // "-" control (synced provider rows are owned by their provider), so the
      // UI needs the manual subtotal to know whether that control does anything.
      query = `SELECT COALESCE(SUM(water_ml), 0) as water_ml,
                      COALESCE(SUM(water_ml) FILTER (WHERE source = 'manual'), 0) as manual_ml
               FROM water_intake WHERE user_id = $1 AND entry_date = $2`;
      values = [userId, date];
    }
    const result = await client.query(query, values);
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function getWaterIntakesByDates(userId: string, dates: string[]) {
  const client = await getClient(userId);
  try {
    const query =
      'SELECT entry_date, SUM(water_ml) as water_ml FROM water_intake WHERE user_id = $1 AND entry_date = ANY($2::date[]) GROUP BY entry_date';
    const values = [userId, dates];
    const result = await client.query(query, values);
    return result.rows;
  } finally {
    client.release();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWaterIntakeEntryById(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT * FROM water_intake WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWaterIntakeEntryOwnerId(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const entryResult = await client.query(
      'SELECT user_id FROM water_intake WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return entryResult.rows[0]?.user_id;
  } finally {
    client.release();
  }
}

async function updateWaterIntake(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  id: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  const client = await getClient(actingUserId);
  try {
    const result = await client.query(
      `UPDATE water_intake SET
        water_ml = COALESCE($1, water_ml),
        entry_date = COALESCE($2, entry_date),
        source = COALESCE($3, source),
        updated_at = now(),
        updated_by_user_id = $4
      WHERE id = $5 AND user_id = $6
      RETURNING *`,
      [
        updateData.water_ml,
        updateData.entry_date,
        updateData.source,
        actingUserId,
        id,
        userId,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteWaterIntake(id: any, userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM water_intake WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
/** The check-in upsert inside a transaction the caller has begun. */
async function upsertCheckInMeasurementsWithClient(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  entryDate: string,
  measurements: DatabaseCheckInMeasurementsMutator,
  source: string
) {
  let query;
  let values;
  // Filter out 'id' from measurements to prevent it from being upserted into numeric columns
  const filteredMeasurements: Record<string, unknown> = { ...measurements };
  delete filteredMeasurements.id;
  // SECURITY: Whitelist allowed measurement columns to prevent SQL injection via dynamic keys
  const allowedKeys = Object.keys(filteredMeasurements).filter((key) => {
    if (!ALLOWED_CHECK_IN_COLUMNS.includes(key)) {
      console.warn(`Attempted to upsert unauthorized measurement key: ${key}`);
      return false;
    }
    return true;
  });
  if (allowedKeys.length === 0) {
    // If no measurements are provided, and no existing record, there's nothing to do.
    // If there's an existing record, we don't update it if no new measurements are provided.
    return null; // Return null if no measurements to update/insert
  }
  // Ranked or not: the day read below decides which values keep their
  // source, so it must still be current when the write lands.
  await lockCheckInSourcesWithClient(client, userId);
  const priority = await getSourcePriorityWithClient(client, userId);
  if (allowedKeys.some((key) => key !== 'steps')) {
    await recordSeenSourcesWithClient(client, userId, [source]);
  }
  const existingRecord = await client.query(
    'SELECT * FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2',
    [userId, entryDate]
  );
  const existing = existingRecord.rows[0];
  // With a source ranking, a value a higher source wrote stays; the other
  // fields of this write still land.
  let measurementKeys = allowedKeys;
  const providerWater =
    allowedKeys.includes('body_water_percentage') &&
    !isUserOriginatedSource(source);
  const sources =
    existing && (priority.length > 0 || providerWater)
      ? (await getCheckInSourcesWithClient(client, [existing.id])).get(
          existing.id
        )
      : undefined;
  if (existing && priority.length > 0) {
    measurementKeys = allowedKeys.filter(
      (key) =>
        existing[key] === null ||
        existing[key] === undefined ||
        canReplaceMeasurement(priority, sources?.[key], source)
    );
    if (measurementKeys.length === 0) {
      return existing;
    }
  }
  const mass = measurementKeys.includes('body_water_percentage')
    ? waterMassForReading(
        filteredMeasurements,
        source,
        existing,
        sources?.body_water_percentage
      )
    : massFromFirstWeight(existing, filteredMeasurements.weight);
  if (mass !== undefined) {
    filteredMeasurements.body_water_mass_kg = mass;
    measurementKeys.push('body_water_mass_kg');
  }
  if (existing) {
    const id = existing.id;
    const fields = measurementKeys
      .map((key, index) => `${key} = $${index + 1}`)
      .join(', ');
    // Add updated_by_user_id to update query
    query = `UPDATE check_in_measurements SET ${fields}, updated_at = now(), updated_by_user_id = $${measurementKeys.length + 1} WHERE id = $${measurementKeys.length + 2} RETURNING *`;
    values = [
      ...measurementKeys.map((key) => filteredMeasurements[key]),
      actingUserId,
      id,
    ];
  } else {
    // Add updated_by_user_id to insert query
    const cols = [
      'user_id',
      'entry_date',
      ...measurementKeys,
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ];
    const placeholders = cols.map((_, index) => `$${index + 1}`).join(', ');
    values = [
      userId,
      entryDate,
      ...measurementKeys.map((key) => filteredMeasurements[key]),
      actingUserId,
      actingUserId,
      new Date().toISOString(),
      new Date().toISOString(),
    ];
    // A concurrent write may have created the day since the lookup; update
    // it the same way the branch above would instead of failing on the key.
    const conflictUpdates = measurementKeys
      .map((key) => `${key} = EXCLUDED.${key}`)
      .join(', ');
    query = `INSERT INTO check_in_measurements (${cols.join(', ')}) VALUES (${placeholders})
        ON CONFLICT (user_id, entry_date) DO UPDATE
        SET ${conflictUpdates}, updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id
        RETURNING *`;
  }
  const result = await client.query(query, values);
  // Row-level security hides a row the actor may read but not change, so the
  // update matches nothing instead of failing.
  if (existing && result.rowCount === 0) {
    throw Object.assign(new Error('Not allowed to change this check-in.'), {
      code: '42501',
      statusCode: 403,
    });
  }
  const row = result.rows[0];
  if (row) {
    await recordCheckInSourcesWithClient(
      client,
      userId,
      checkInSourceWrites(
        row.id,
        existing,
        Object.fromEntries(
          measurementKeys.map((key) => [key, filteredMeasurements[key]])
        ),
        () => source
      )
    );
  }
  return row;
}
async function upsertCheckInMeasurements(
  userId: string,
  actingUserId: string,
  entryDate: string,
  measurements: DatabaseCheckInMeasurementsMutator,
  source: string
) {
  const client = await getClient(actingUserId); // User-specific operation, using actingUserId for RLS context
  try {
    await client.query('BEGIN');
    const row = await upsertCheckInMeasurementsWithClient(
      client,
      userId,
      actingUserId,
      entryDate,
      measurements,
      source
    );
    await client.query('COMMIT');
    return row;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
/** One record of a check-in batch. */
export interface CheckInWrite {
  entryDate: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  measurements: Record<string, any>;
  source: string;
  /** Water mass in kg supplied directly or derived from a matched weight. */
  bodyWaterMassKg?: number;
  /**
   * Values that depend on the day's weight, worked out under the write's lock
   * from the weight the day will keep (undefined when it has none). Null when
   * they can't be; the record then writes nothing.
   */
  fromWeight?: (weight: number | undefined) => Record<string, number> | null;
}

/**
 * The weight each day with a `fromWeight` record will keep: the stored one,
 * then the batch's in order, as the write itself decides. Read under the lock.
 */
async function getKeptWeightsWithClient(
  client: PoolClient,
  userId: string,
  entries: CheckInWrite[],
  priority: string[]
): Promise<Map<string, { weight: number; source: string | null }>> {
  const kept = new Map<string, { weight: number; source: string | null }>();
  const dates = new Set(
    entries.filter((entry) => entry.fromWeight).map((entry) => entry.entryDate)
  );
  if (dates.size === 0) return kept;
  const stored = await client.query<{
    entry_date: string;
    weight: string;
    source: string | null;
  }>(
    `SELECT entry_date, weight, ${WEIGHT_SOURCE_SQL}
     FROM check_in_measurements
     WHERE user_id = $1 AND entry_date = ANY($2::date[]) AND weight > 0`,
    [userId, [...dates]]
  );
  for (const row of stored.rows) {
    kept.set(String(row.entry_date), {
      weight: Number(row.weight),
      source: row.source,
    });
  }
  for (const { entryDate, measurements, source } of entries) {
    const weight = Number(measurements?.weight);
    if (!dates.has(entryDate) || !(weight > 0)) continue;
    const current = kept.get(entryDate);
    if (!current || canReplaceMeasurement(priority, current.source, source)) {
      kept.set(entryDate, { weight, source });
    }
  }
  return kept;
}

/**
 * Batch counterpart of upsertCheckInMeasurements/upsertStepData for health-data
 * ingestion: one client + one transaction for the whole batch instead of one
 * client per record. Same-date measurement objects are merged with
 * the highest step total and the last eligible value for other fields.
 * This matches sequential per-record upserts. Identity handling mirrors the per-record
 * functions: getClient(actingUserId) for RLS context, rows target userId, and
 * actingUserId stamps the audit columns.
 *
 * Returns the written DB row for each input entry (same-date entries share
 * their merged row; entries with no allowed columns get null, matching
 * upsertCheckInMeasurements). With a source ranking, an entry whose values all
 * lost to a higher source also gets null; `steps` stays max-wins and is never
 * ranked.
 */
async function bulkUpsertCheckInMeasurements(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  entries: CheckInWrite[]
) {
  if (!entries || entries.length === 0) {
    return [];
  }
  const client = await getClient(actingUserId); // User-specific operation, using actingUserId for RLS context
  try {
    await client.query('BEGIN');
    // Ranked or not: the day read below decides which values keep their
    // source, so it must still be current when the write lands.
    await lockCheckInSourcesWithClient(client, userId);
    const priority = await getSourcePriorityWithClient(client, userId);
    const keptWeights = await getKeptWeightsWithClient(
      client,
      userId,
      entries,
      priority
    );
    // Merge measurements per date, whitelisting
    // columns exactly as upsertCheckInMeasurements does.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mergedByDate = new Map<string, Record<string, any>>();
    const sourcesByDate = new Map<string, Record<string, string>>();
    const waterByDate = new Map<string, CheckInWrite>();
    // The fields each entry brought that no higher source has won (so far).
    const standingFields = entries.map(() => new Set<string>());
    const seenSources = new Set<string>();
    for (const [index, entry] of entries.entries()) {
      const { entryDate, measurements, source, fromWeight } = entry;
      const filteredMeasurements = {
        ...measurements,
        ...fromWeight?.(keptWeights.get(entryDate)?.weight),
      };
      delete filteredMeasurements.id;
      const merged = mergedByDate.get(entryDate) ?? {};
      const sources = sourcesByDate.get(entryDate) ?? {};
      for (const key of Object.keys(filteredMeasurements)) {
        if (!ALLOWED_CHECK_IN_COLUMNS.includes(key)) {
          console.warn(
            `Attempted to upsert unauthorized measurement key: ${key}`
          );
          continue;
        }
        if (key !== 'steps') seenSources.add(source);
        if (
          key !== 'steps' &&
          key in merged &&
          !canReplaceMeasurement(priority, sources[key], source)
        ) {
          continue;
        }
        // A higher source displaces the earlier entries' values for the day,
        // which then no longer count as written for them. A same-rank source
        // only follows them, as the last write always has.
        if (
          key !== 'steps' &&
          key in merged &&
          priority.length > 0 &&
          !canReplaceMeasurement(priority, source, sources[key])
        ) {
          for (let earlier = 0; earlier < index; earlier++) {
            if (entries[earlier].entryDate === entryDate) {
              standingFields[earlier].delete(key);
            }
          }
        }
        standingFields[index].add(key);
        // Match sequential GREATEST updates, including keeping the first
        // source on a tie. Each valid step entry still gets the merged row.
        if (
          key === 'steps' &&
          merged.steps !== undefined &&
          merged.steps !== null &&
          (filteredMeasurements.steps === undefined ||
            filteredMeasurements.steps === null ||
            Number(filteredMeasurements.steps) <= Number(merged.steps))
        ) {
          continue;
        }
        if (key === 'body_water_percentage') waterByDate.set(entryDate, entry);
        merged[key] = filteredMeasurements[key];
        sources[key] = source;
      }
      mergedByDate.set(entryDate, merged);
      sourcesByDate.set(entryDate, sources);
    }
    await recordSeenSourcesWithClient(client, userId, seenSources);
    const hasMeasurements = (date: string) =>
      Object.keys(mergedByDate.get(date)!).length > 0;
    let writableDates = [...mergedByDate.keys()].filter(hasMeasurements);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const writtenByDate = new Map<string, any>();
    if (writableDates.length > 0) {
      const existing = await client.query(
        'SELECT * FROM check_in_measurements WHERE user_id = $1 AND entry_date = ANY($2::date[])',
        [userId, writableDates]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const existingByDate = new Map<string, any>(
        // entry_date comes back as a YYYY-MM-DD string (poolManager DATE parser)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        existing.rows.map((row: any) => [String(row.entry_date), row])
      );
      // Unranked syncs also need the previous water source to detect replays.
      const sourceIds: string[] = [];
      for (const [date, row] of existingByDate) {
        if (
          priority.length > 0 ||
          (waterByDate.has(date) && row.body_water_mass_kg !== null)
        ) {
          sourceIds.push(row.id);
        }
      }
      const recorded = await getCheckInSourcesWithClient(client, sourceIds);
      if (priority.length > 0) {
        for (const [date, row] of existingByDate) {
          const merged = mergedByDate.get(date);
          for (const key of Object.keys(merged ?? {})) {
            if (
              key === 'steps' ||
              row[key] === null ||
              row[key] === undefined ||
              canReplaceMeasurement(
                priority,
                recorded.get(row.id)?.[key],
                sourcesByDate.get(date)?.[key]
              )
            ) {
              continue;
            }
            delete merged![key];
            entries.forEach((entry, index) => {
              if (entry.entryDate === date) standingFields[index].delete(key);
            });
          }
        }
        writableDates = writableDates.filter(hasMeasurements);
      }
      // Apply this only after ranking. If only the weight wins, use the
      // stored percentage, never a rejected water reading.
      for (const date of writableDates) {
        const values = mergedByDate.get(date)!;
        const previous = existingByDate.get(date);
        const reading = waterByDate.get(date);
        if (!reading || values.body_water_percentage === undefined) {
          const estimate = massFromFirstWeight(previous, values.weight);
          if (estimate !== undefined) values.body_water_mass_kg = estimate;
          continue;
        }
        if (values.body_water_percentage === null) continue;
        values.body_water_mass_kg =
          reading.bodyWaterMassKg ??
          waterMassForReading(
            reading.measurements,
            reading.source,
            previous,
            recorded.get(previous?.id)?.body_water_percentage,
            values.weight
          );
      }
      // A new percentage without a usable weight clears a stale mass.
      // Weight-only batches can supply an estimate with no percentage column.
      const mergeColumn = (
        column: string,
        incoming: string,
        columns: string[]
      ) => {
        if (column === 'steps')
          return `steps = GREATEST(${incoming}.steps, cm.steps)`;
        if (
          column === 'body_water_mass_kg' &&
          columns.includes('body_water_percentage')
        ) {
          return `body_water_mass_kg = CASE WHEN ${incoming}.body_water_percentage IS NULL
            AND ${incoming}.body_water_mass_kg IS NULL
            THEN cm.body_water_mass_kg ELSE ${incoming}.body_water_mass_kg END`;
        }
        return `${column} = COALESCE(${incoming}.${column}, cm.${column})`;
      };
      const updateDates = writableDates.filter((date) =>
        existingByDate.has(date)
      );
      const insertDates = writableDates.filter(
        (date) => !existingByDate.has(date)
      );
      if (updateDates.length > 0) {
        // Batch UPDATE via unnest: only columns present in the batch are
        // touched; COALESCE keeps a row's other columns intact (measurement
        // values are validated numbers, never null, so COALESCE is exact).
        // steps is the exception — it is max-wins per day so a smaller/partial
        // sync read can't clobber a complete day's total (see upsertStepData).
        // GREATEST ignores a null u.steps (date not carrying steps this batch),
        // leaving cm.steps intact, exactly as COALESCE would.
        const updateColumns = [
          ...new Set(
            updateDates.flatMap((date) => Object.keys(mergedByDate.get(date)!))
          ),
        ];
        const setClauses = updateColumns
          .map((column) => mergeColumn(column, 'u', updateColumns))
          .join(', ');
        const unnestParams = updateColumns
          .map(
            (column, index) =>
              `$${index + 3}::${CHECK_IN_COLUMN_TYPES[column]}[]`
          )
          .join(', ');
        const updateResult = await client.query(
          `UPDATE check_in_measurements cm
           SET ${setClauses}, updated_at = now(), updated_by_user_id = $1
           FROM unnest($2::uuid[], ${unnestParams}) AS u(id, ${updateColumns.join(', ')})
           WHERE cm.id = u.id
           RETURNING cm.*`,
          [
            actingUserId,
            updateDates.map((date) => existingByDate.get(date).id),
            ...updateColumns.map((column) =>
              updateDates.map((date) => mergedByDate.get(date)![column] ?? null)
            ),
          ]
        );
        for (const row of updateResult.rows) {
          writtenByDate.set(String(row.entry_date), row);
        }
      }
      if (insertDates.length > 0) {
        const insertColumns = [
          ...new Set(
            insertDates.flatMap((date) => Object.keys(mergedByDate.get(date)!))
          ),
        ];
        const nowIso = new Date().toISOString();
        const insertRows = insertDates.map((date) => [
          userId,
          date,
          ...insertColumns.map(
            (column) => mergedByDate.get(date)![column] ?? null
          ),
          actingUserId,
          actingUserId,
          nowIso,
          nowIso,
        ]);
        // A concurrent write may have created a day since the lookup; merge
        // into it exactly as the batch UPDATE above does.
        const conflictUpdates = insertColumns
          .map((column) => mergeColumn(column, 'EXCLUDED', insertColumns))
          .join(', ');
        const insertResult = await client.query(
          format(
            `INSERT INTO check_in_measurements AS cm (user_id, entry_date, ${insertColumns.join(', ')}, created_by_user_id, updated_by_user_id, created_at, updated_at)
             VALUES %L
             ON CONFLICT (user_id, entry_date) DO UPDATE
             SET ${conflictUpdates}, updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id
             RETURNING *`,
            insertRows
          )
        );
        for (const row of insertResult.rows) {
          writtenByDate.set(String(row.entry_date), row);
        }
      }
      const sourceWrites = updateDates.concat(insertDates).flatMap((date) => {
        const row = writtenByDate.get(date);
        if (!row) return [];
        const before = existingByDate.get(date);
        const written = { ...mergedByDate.get(date) };
        // The source of steps is whoever reported the total that was kept.
        if (
          Number(row.steps) !== Number(written.steps) ||
          (before?.steps ?? -1) >= Number(written.steps)
        ) {
          delete written.steps;
        }
        return checkInSourceWrites(
          row.id,
          before,
          written,
          (field) => sourcesByDate.get(date)![field],
          waterByDate.get(date)?.bodyWaterMassKg !== undefined
        );
      });
      await recordCheckInSourcesWithClient(client, userId, sourceWrites);
    }
    await client.query('COMMIT');
    return entries.map(({ entryDate }, index) =>
      standingFields[index].size > 0
        ? (writtenByDate.get(entryDate) ?? null)
        : null
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCheckInMeasurementsByDate(userId: any, date: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'SELECT * FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2',
      [userId, date]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function getLatestCheckInMeasurementsOnOrBeforeDate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `WITH latest_entry AS (
         SELECT id, entry_date, created_at, updated_at, created_by_user_id, updated_by_user_id
         FROM check_in_measurements
         WHERE user_id = $1 AND entry_date <= $2
         ORDER BY entry_date DESC
         LIMIT 1
       )
       SELECT
         le.id,
         $1 as user_id,
         le.entry_date,
         (SELECT weight FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND weight IS NOT NULL AND weight > 0 ORDER BY entry_date DESC LIMIT 1) as weight,
         (SELECT neck FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND neck IS NOT NULL AND neck > 0 ORDER BY entry_date DESC LIMIT 1) as neck,
         (SELECT waist FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND waist IS NOT NULL AND waist > 0 ORDER BY entry_date DESC LIMIT 1) as waist,
         (SELECT hips FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND hips IS NOT NULL AND hips > 0 ORDER BY entry_date DESC LIMIT 1) as hips,
         (SELECT steps FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2 AND steps IS NOT NULL LIMIT 1) as steps,
         (SELECT height FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND height IS NOT NULL AND height > 0 ORDER BY entry_date DESC LIMIT 1) as height,
         (SELECT body_fat_percentage FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND body_fat_percentage IS NOT NULL AND body_fat_percentage > 0 ORDER BY entry_date DESC LIMIT 1) as body_fat_percentage,
         (SELECT muscle_mass_kg FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND muscle_mass_kg IS NOT NULL AND muscle_mass_kg > 0 ORDER BY entry_date DESC LIMIT 1) as muscle_mass_kg,
         (SELECT bone_mass_kg FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND bone_mass_kg IS NOT NULL AND bone_mass_kg > 0 ORDER BY entry_date DESC LIMIT 1) as bone_mass_kg,
         (SELECT body_water_percentage FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND body_water_percentage IS NOT NULL AND body_water_percentage > 0 ORDER BY entry_date DESC LIMIT 1) as body_water_percentage,
         -- Exact date, like steps: a measured BMR applies to the day it was taken
         -- and no other, so days without a reading fall back to the user's formula.
         (SELECT bmr FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2 AND bmr IS NOT NULL AND bmr > 0 LIMIT 1) as bmr,
         (SELECT resting_heart_rate FROM check_in_measurements WHERE user_id = $1 AND entry_date <= $2 AND resting_heart_rate IS NOT NULL AND resting_heart_rate > 0 ORDER BY entry_date DESC LIMIT 1) as resting_heart_rate,
         le.created_at,
         le.updated_at,
         le.created_by_user_id,
         le.updated_by_user_id,
         (SELECT jsonb_object_agg(s.field, s.source)
          FROM (VALUES ${LATEST_CHECK_IN_ROWS_SQL}) AS latest(field, row_id)
          JOIN check_in_measurement_sources s
            ON s.check_in_measurement_id = latest.row_id AND s.field = latest.field
         ) AS sources
       FROM (SELECT 1) AS dummy
       LEFT JOIN latest_entry le ON TRUE`,
      [userId, date]
    );
    const row = result.rows[0];
    if (!row || row.id === null) {
      return null;
    }
    return row;
  } finally {
    client.release();
  }
}

/**
 * Legacy compatibility helper returning synced external BMR / resting-energy values
 * stored as custom measurements for the exact given day, or null if none exists.
 *
 * Active smart scale and health data syncs now land directly in check_in_measurements.bmr.
 */
async function getExternalBmrForDate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any
): Promise<number | null> {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT cm.value
       FROM custom_measurements cm
       JOIN custom_categories cc ON cm.category_id = cc.id
       WHERE cm.user_id = $1
         AND cc.name = 'basal_metabolic_rate'
         AND cm.entry_date = $2
       ORDER BY cm.updated_at DESC, cm.entry_timestamp DESC
       LIMIT 1`,
      [userId, date]
    );
    if (result.rows.length === 0) {
      return null;
    }
    const value = parseFloat(result.rows[0].value);
    return Number.isFinite(value) ? value : null;
  } finally {
    client.release();
  }
}
async function updateCheckInMeasurements(
  userId: string,
  actingUserId: string,
  entryDate: string,
  updateData: DatabaseCheckInMeasurementsMutator,
  source: string,
  id: string
) {
  const fields = Object.entries(updateData).filter(([key]) =>
    ALLOWED_CHECK_IN_COLUMNS.includes(key)
  );
  if (!fields.length) return null;

  return withTransaction(
    { targetUserId: userId, actorUserId: actingUserId },
    async (client) => {
      // Sync also takes the owner lock before reading the day's values. A row
      // deleted and recreated on this date must never inherit the old edit.
      await lockCheckInSourcesWithClient(client, userId);
      const identity = [userId, entryDate, id];
      const where = 'user_id = $1 AND entry_date = $2 AND id = $3';
      const before = await client.query(
        `SELECT * FROM check_in_measurements WHERE ${where} FOR UPDATE`,
        identity
      );
      if (!before.rows[0]) return null;

      const mass = fields.some(([key]) => key === 'body_water_percentage')
        ? waterMassForReading(updateData, source, before.rows[0])
        : massFromFirstWeight(before.rows[0], updateData.weight);
      if (mass !== undefined) fields.push(['body_water_mass_kg', mass]);
      const assignments = fields.map(([key], i) => `${key} = $${i + 5}`);
      const result = await client.query(
        `UPDATE check_in_measurements
       SET ${assignments.join(', ')}, updated_at = now(), updated_by_user_id = $4
       WHERE ${where}
       RETURNING *`,
        [...identity, actingUserId, ...fields.map(([, value]) => value)]
      );
      const row = result.rows[0];
      if (!row) return null;
      await recordCheckInSourcesWithClient(
        client,
        userId,
        checkInSourceWrites(
          row.id,
          before.rows[0],
          Object.fromEntries(fields),
          () => source
        )
      );
      return row;
    }
  );
}

async function deleteCheckInMeasurements(
  id: string,
  userId: string,
  actingUserId: string
) {
  return withTransaction(
    { targetUserId: userId, actorUserId: actingUserId },
    async (client) => {
      await lockCheckInSourcesWithClient(client, userId);
      const result = await client.query(
        'DELETE FROM check_in_measurements WHERE id = $1 AND user_id = $2 RETURNING id',
        [id, userId]
      );
      return result.rows.length > 0;
    }
  );
}
async function getCustomCategories(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT id, name, display_name, frequency, measurement_type, data_type,
              is_archived, is_routine, routine_group, notes, schedule_type,
              schedule_days_of_week, schedule_interval_days,
              schedule_start_date::TEXT AS schedule_start_date,
              reminder_times
       FROM custom_categories WHERE user_id = $1`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
interface CustomCategoryRow {
  id: string;
  name: string;
  display_name: string | null;
  frequency: string;
  measurement_type: string;
  data_type: string | null;
  is_archived?: boolean;
  is_routine?: boolean;
  routine_group?: string | null;
  notes?: string | null;
  schedule_type?: string | null;
  schedule_days_of_week?: number[] | null;
  schedule_interval_days?: number | null;
  schedule_start_date?: string | null;
  reminder_times?: string[] | null;
}

export interface CreateCustomCategoryData extends DatabaseCustomCategoriesMutator {
  user_id: string;
  name: string;
  created_by_user_id?: string;
}

export type UpdateCustomCategoryData = DatabaseCustomCategoriesMutator;

const OPTIONAL_CATEGORY_COLUMNS = [
  'is_routine',
  'routine_group',
  'notes',
  'schedule_type',
  'schedule_days_of_week',
  'schedule_interval_days',
  'schedule_start_date',
  'reminder_times',
  'is_archived',
] as const;

async function createCustomCategoryWithClient(
  client: PoolClient,
  categoryData: CreateCustomCategoryData
) {
  if (
    isUnitLockedCustomCategory(categoryData.name) &&
    !isAllowedLockedCategoryUnit(
      categoryData.name,
      categoryData.measurement_type ?? ''
    )
  ) {
    throw new ValidationError(
      `Cannot create "${categoryData.name}" with unit "${categoryData.measurement_type ?? ''}" because its stored unit must be Celsius (°C).`
    );
  }
  // One category per user and name. A concurrent create of the same name
  // waits for the first and then gets that category, with its settings, so a
  // caller never applies its own defaults to a category someone else made.
  const columns =
    'id, name, display_name, frequency, measurement_type, data_type, ' +
    'is_archived, is_routine, routine_group, notes, schedule_type, schedule_days_of_week, ' +
    'schedule_interval_days, schedule_start_date::TEXT AS schedule_start_date, ' +
    'reminder_times';
  const result = await client.query(
    `INSERT INTO custom_categories (
         user_id, name, display_name, frequency, measurement_type, data_type,
         is_routine, routine_group, notes, schedule_type, schedule_days_of_week,
         schedule_interval_days, schedule_start_date, reminder_times,
         created_by_user_id, updated_by_user_id, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15, now(), now())
       ON CONFLICT (user_id, name) DO NOTHING
       RETURNING ${columns}`,
    [
      categoryData.user_id,
      categoryData.name,
      categoryData.display_name,
      categoryData.frequency,
      categoryData.measurement_type,
      categoryData.data_type,
      categoryData.is_routine ?? false,
      categoryData.routine_group ?? null,
      categoryData.notes ?? null,
      categoryData.schedule_type ?? null,
      categoryData.schedule_days_of_week ?? null,
      categoryData.schedule_interval_days ?? null,
      categoryData.schedule_start_date ?? null,
      categoryData.reminder_times ?? null,
      categoryData.created_by_user_id ?? categoryData.user_id,
    ]
  );
  if (result.rows.length > 0) {
    const category: CustomCategoryRow = result.rows[0];
    return { id: category.id, created: true, category };
  }
  const existing = await client.query(
    `SELECT ${columns} FROM custom_categories WHERE user_id = $1 AND name = $2`,
    [categoryData.user_id, categoryData.name]
  );
  const category: CustomCategoryRow = existing.rows[0];
  return { id: category.id, created: false, category };
}
async function createCustomCategory(categoryData: CreateCustomCategoryData) {
  const client = await getClient(
    categoryData.created_by_user_id ?? categoryData.user_id
  ); // User-specific operation, using created_by_user_id for RLS context
  try {
    return await createCustomCategoryWithClient(client, categoryData);
  } finally {
    client.release();
  }
}

async function updateCustomCategory(
  id: string,
  userId: string,
  actingUserId: string,
  updateData: UpdateCustomCategoryData,
  options?: { requireArchived?: boolean }
) {
  const hasUnitChange = typeof updateData.measurement_type === 'string';
  const hasNameChange = typeof updateData.name === 'string';
  const needsTransaction = hasUnitChange || hasNameChange;
  const update = async (client: DatabaseClient) => {
    let persistedMeasurementType = updateData.measurement_type;
    if (needsTransaction) {
      await lockCustomCategoryUnitsWithClient(client, userId, [id], true);
      const category = await client.query(
        'SELECT name, measurement_type, data_type FROM custom_categories WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (!category.rows.length) return undefined;
      const categoryName = String(category.rows[0].name ?? '');
      const oldRawUnit = String(category.rows[0].measurement_type ?? '');
      const oldDataType = String(category.rows[0].data_type ?? 'numeric');
      const dataType = String(updateData.data_type ?? oldDataType);
      const requestedNewUnit = hasUnitChange
        ? updateData.measurement_type!
        : oldRawUnit;
      const nextName = hasNameChange ? updateData.name! : categoryName;
      if (
        isUnitLockedCustomCategory(categoryName) &&
        nextName.trim().toLowerCase() !== categoryName.trim().toLowerCase()
      ) {
        throw new ValidationError(
          `Cannot rename "${categoryName}" because it is used by built-in health calculations.`
        );
      }
      if (
        !isUnitLockedCustomCategory(categoryName) &&
        isUnitLockedCustomCategory(nextName) &&
        !areSameScaleCustomUnits(requestedNewUnit, '\u00b0c')
      ) {
        throw new ValidationError(
          `Cannot rename category to "${nextName}" with unit "${requestedNewUnit}" because its stored unit must be Celsius (°C).`
        );
      }
      if (hasUnitChange) {
        if (
          oldRawUnit.trim().toLowerCase() ===
          requestedNewUnit.trim().toLowerCase()
        ) {
          // Same unit ignoring case: preserve stored unit verbatim on unchanged
          // edits (e.g. display-name edits), but allow intentional case fixes
          // (e.g. `mmhg` -> `mmHg`, `l` -> `L`) without converting rows.
          persistedMeasurementType =
            oldRawUnit.trim() === requestedNewUnit.trim()
              ? oldRawUnit
              : requestedNewUnit.trim();
        } else {
          const effectiveLockedName = isUnitLockedCustomCategory(nextName)
            ? nextName
            : categoryName;
          const isLocked = isUnitLockedCustomCategory(effectiveLockedName);
          if (
            isLocked &&
            !areSameScaleCustomUnits(requestedNewUnit, '\u00b0c')
          ) {
            throw new ValidationError(
              `Cannot change measurement unit for "${effectiveLockedName}" because its stored unit is required by built-in health calculations.`
            );
          }
          const targetUnit =
            dataType === 'numeric'
              ? canonicalCustomStorageUnit(requestedNewUnit)
              : requestedNewUnit;
          persistedMeasurementType = targetUnit;
          // Lock existing measurement rows so a concurrent writer cannot commit
          // between reading old values and writing converted ones.
          const entries = await client.query(
            'SELECT id, value FROM custom_measurements WHERE user_id = $1 AND category_id = $2 ORDER BY id FOR UPDATE',
            [userId, id]
          );
          const nonEmpty = entries.rows.filter(
            (row) => String(row.value ?? '').trim() !== ''
          );
          const isRelabelingLockedCategoryToCelsius =
            isUnitLockedCustomCategory(categoryName);
          if (
            isLocked &&
            !isRelabelingLockedCategoryToCelsius &&
            !areSameScaleCustomUnits(oldRawUnit, requestedNewUnit) &&
            nonEmpty.length > 0
          ) {
            throw new ValidationError(
              `Cannot change measurement unit for "${effectiveLockedName}" because its stored unit is required by built-in health calculations.`
            );
          }
          if (oldDataType !== dataType && nonEmpty.length > 0) {
            throw new ValidationError(
              'Cannot change both data type and measurement unit while readings exist.'
            );
          }
          if (
            !isRelabelingLockedCategoryToCelsius &&
            oldDataType === 'numeric' &&
            dataType === 'numeric' &&
            nonEmpty.length > 0
          ) {
            const oldIsLegacyAlias = isWebCanonicalMetricAlias(oldRawUnit);
            const requestedIsLegacyAlias =
              isWebCanonicalMetricAlias(requestedNewUnit);
            const effectiveOldUnit = canonicalCustomStorageUnit(oldRawUnit);
            if (
              oldIsLegacyAlias &&
              !areSameScaleCustomUnits(effectiveOldUnit, targetUnit)
            ) {
              throw new ValidationError(
                `Cannot safely convert existing readings from legacy "${oldRawUnit}" to "${requestedNewUnit}" while numeric readings exist because historical entries may mix metric and imperial units. Relabel to "${effectiveOldUnit}" first, or clear existing readings.`
              );
            }
            if (
              requestedIsLegacyAlias &&
              !isConvertibleCustomUnit(effectiveOldUnit)
            ) {
              throw new ValidationError(
                `Cannot change measurement unit from "${oldRawUnit}" to "${requestedNewUnit}" while numeric readings exist because "${requestedNewUnit}" is normalized to canonical "${targetUnit}" storage.`
              );
            }
            const bothKnownConvertible =
              isConvertibleCustomUnit(effectiveOldUnit) &&
              isConvertibleCustomUnit(targetUnit);
            if (
              bothKnownConvertible &&
              !areSameScaleCustomUnits(effectiveOldUnit, targetUnit)
            ) {
              if (
                convertCustomMeasurement(0, effectiveOldUnit, targetUnit) ===
                null
              ) {
                throw new ValidationError(
                  `Cannot change measurement unit from "${oldRawUnit}" to "${requestedNewUnit}" while numeric readings exist.`
                );
              }
              const numeric = nonEmpty.filter((row) =>
                isValidNumericMeasurementValue(row.value)
              );
              if (numeric.length !== nonEmpty.length) {
                throw new ValidationError(
                  'Cannot change measurement unit because one or more readings are not valid numbers.'
                );
              }
              const convertedValues = numeric.map((row) => {
                const converted = convertCustomMeasurement(
                  Number(row.value),
                  effectiveOldUnit,
                  targetUnit
                );
                if (converted === null || !Number.isFinite(converted)) {
                  throw new ValidationError(
                    'Cannot safely convert the category readings.'
                  );
                }
                return String(converted);
              });
              const result = await client.query(
                'UPDATE custom_measurements cm SET value = v.value FROM unnest($1::uuid[], $2::text[]) AS v(id, value) WHERE cm.id = v.id AND cm.user_id = $3',
                [numeric.map((row) => row.id), convertedValues, userId]
              );
              if (result.rowCount !== numeric.length)
                throw new Error('Not allowed to change these measurements.');
            }
          }
        }
      }
    }
    const params: unknown[] = [
      updateData.name,
      updateData.display_name,
      updateData.frequency,
      persistedMeasurementType,
      updateData.data_type,
      actingUserId,
      id,
      userId,
    ];
    // Optional columns are set only when the update carries a defined value: an
    // omitted key or an explicit undefined keeps the stored value, and an
    // explicit null clears it, which COALESCE cannot do.
    const optionalSets: string[] = [];
    for (const column of OPTIONAL_CATEGORY_COLUMNS) {
      if (
        !Object.prototype.hasOwnProperty.call(updateData, column) ||
        updateData[column] === undefined
      ) {
        continue;
      }
      const value =
        column === 'is_routine'
          ? (updateData.is_routine ?? false)
          : updateData[column];
      params.push(value);
      optionalSets.push(`${column} = $${params.length}`);
    }
    const clearDisplayName =
      Object.prototype.hasOwnProperty.call(updateData, 'display_name') &&
      updateData.display_name === null;
    const optionalSql =
      optionalSets.length > 0
        ? `,\n        ${optionalSets.join(',\n        ')}`
        : '';
    const archivedGuard = options?.requireArchived
      ? ' AND is_archived = true'
      : '';
    const result = await client.query(
      `UPDATE custom_categories SET
        name = COALESCE($1, name),
        display_name = ${clearDisplayName ? '$2::text' : 'COALESCE($2, display_name)'},
        frequency = COALESCE($3, frequency),
        measurement_type = COALESCE($4, measurement_type),
        data_type = COALESCE($5, data_type),
        updated_at = now(),
        updated_by_user_id = $6${optionalSql}
      WHERE id = $7 AND user_id = $8${archivedGuard}
      RETURNING id, name, display_name, frequency, measurement_type, data_type, is_archived,
        is_routine, routine_group, notes, schedule_type, schedule_days_of_week,
        schedule_interval_days, schedule_start_date::TEXT AS schedule_start_date,
        reminder_times`,
      params
    );
    if (!result.rows.length && needsTransaction && !options?.requireArchived) {
      throw new Error('Custom category not found or not authorized to update.');
    }
    return result.rows[0];
  };
  const client = await getClient(actingUserId); // User-specific operation, using actingUserId for RLS context
  try {
    if (needsTransaction) await client.query('BEGIN');
    const updated = await update(client);
    if (needsTransaction) await client.query('COMMIT');
    return updated;
  } catch (error) {
    if (needsTransaction) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function archiveCustomCategory(
  id: string,
  userId: string,
  actingUserId: string
): Promise<boolean> {
  const client = await getClient(userId, actingUserId);
  try {
    const result = await client.query(
      `UPDATE custom_categories SET is_archived = true, updated_at = now(), updated_by_user_id = $3
       WHERE id = $1 AND user_id = $2 RETURNING id`,
      [id, userId, actingUserId]
    );
    return result.rows.length > 0;
  } finally {
    client.release();
  }
}
async function deleteCustomCategory(
  id: string,
  userId: string,
  actingUserId: string = userId
): Promise<boolean> {
  return withTransaction(
    { targetUserId: userId, actorUserId: actingUserId },
    async (client) => {
      const category = await client.query(
        'SELECT id FROM custom_categories WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (!category.rowCount) return false;
      await client.query(
        'DELETE FROM custom_measurements WHERE category_id = $1 AND user_id = $2',
        [id, userId]
      );
      await client.query(
        'DELETE FROM custom_categories WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      return true;
    }
  );
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCustomCategoryOwnerId(id: any, userId: any) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT user_id FROM custom_categories WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return result.rows[0]?.user_id;
  } finally {
    client.release();
  }
}

async function getCustomMeasurementEntries(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  limit: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  orderBy: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filterObj: any
) {
  // Renamed filter to filterObj
  const client = await getClient(userId); // User-specific operation
  try {
    let query = `
      SELECT cm.*, cm.entry_date::TEXT,
             json_build_object(
               'name', cc.name,
               'display_name', cc.display_name,
               'measurement_type', cc.measurement_type,
               'frequency', cc.frequency,
               'data_type', cc.data_type
             ) AS custom_categories
      FROM custom_measurements cm
      JOIN custom_categories cc ON cm.category_id = cc.id
      WHERE cm.user_id = $1 AND cm.value IS NOT NULL
    `;
    const queryParams = [userId];
    let paramIndex = 2;
    // RLS will handle filtering by user_id, but we keep it here for explicit filtering
    // in case RLS is disabled or for clarity.
    if (filterObj) {
      if (filterObj.category_id) {
        query += ` AND cm.category_id = $${paramIndex}`;
        queryParams.push(filterObj.category_id);
        paramIndex++;
      }
      // Existing filter logic for 'value.gt.X' - needs to be adapted for filterObj
      // For now, assuming the old filter string format might still be present,
      // but primarily handling category_id.
      if (typeof filterObj.filter === 'string') {
        const filterParts = filterObj.filter.split('.');
        if (
          filterParts.length === 3 &&
          filterParts[0] === 'value' &&
          filterParts[1] === 'gt'
        ) {
          query += ` AND cm.value > $${paramIndex}`;
          queryParams.push(parseFloat(filterParts[2]));
          paramIndex++;
        }
      }
    }
    if (orderBy) {
      const [field, order] = orderBy.split('.');
      const allowedFields = ['entry_timestamp', 'value'];
      const allowedOrders = ['asc', 'desc'];
      if (allowedFields.includes(field) && allowedOrders.includes(order)) {
        query += ` ORDER BY cm.${field} ${order.toUpperCase()}`;
      }
    } else {
      query += ' ORDER BY cm.entry_timestamp DESC';
    }
    if (limit) {
      query += ` LIMIT $${paramIndex}`;
      queryParams.push(parseInt(limit, 10));
      paramIndex++;
    }
    const result = await client.query(query, queryParams);
    return result.rows;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCustomMeasurementEntriesByDate(userId: any, date: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT cm.*,
             json_build_object(
               'name', cc.name,
               'display_name', cc.display_name,
               'measurement_type', cc.measurement_type,
               'frequency', cc.frequency,
               'data_type', cc.data_type
             ) AS custom_categories
       FROM custom_measurements cm
       JOIN custom_categories cc ON cm.category_id = cc.id
       WHERE cm.user_id = $1 AND cm.entry_date = $2
       ORDER BY cm.entry_timestamp DESC`,
      [userId, date]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * Latest MANUAL value per custom category on or before a date — at most one row
 * per category, resolved in a single query.
 *
 * The mobile Daily editor shows these as placeholder hints, so this exists to
 * avoid an N+1 request per category (the list endpoint has no date filter at
 * all, and `most-recent` only knows the fixed check-in columns).
 *
 * `source = 'manual'` is enforced here rather than left to the caller:
 * health-sync samples are historical context that must never be adopted into a
 * manual entry, so they are not suggestions in the first place. `value IS NOT
 * NULL` mirrors the filter the custom-entries list endpoint already applies.
 */
async function getLatestManualCustomEntriesOnOrBeforeDate(
  userId: string,
  date: string
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (cm.category_id)
              cm.id,
              cm.category_id,
              cm.value,
              cm.entry_date::TEXT,
              cm.source
       FROM custom_measurements cm
       JOIN custom_categories cc ON cm.category_id = cc.id
       WHERE cm.user_id = $1
         AND cm.entry_date <= $2
         AND cm.source = 'manual'
         AND cm.value IS NOT NULL
       ORDER BY cm.category_id, cm.entry_date DESC, cm.entry_timestamp DESC, cm.id DESC`,
      [userId, date]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function getCustomMeasurementEntriesByDateRange(
  userId: string,
  startDate: string,
  endDate: string,
  actingUserId: string | null = null,
  source?: string
) {
  const client = await getClient(userId, actingUserId);
  try {
    const params: unknown[] = [userId, startDate, endDate];
    let sourceClause = '';
    if (source) {
      params.push(source);
      sourceClause = ` AND cm.source = $${params.length}`;
    }
    const result = await client.query(
      `SELECT cm.id, cm.category_id, cm.value, cm.notes, cm.source,
              cm.entry_date::TEXT, cm.entry_hour, cm.entry_timestamp,
              json_build_object(
                'id', cc.id,
                'name', cc.name,
                'display_name', cc.display_name,
                'measurement_type', cc.measurement_type,
                'data_type', cc.data_type
              ) AS custom_categories
       FROM custom_measurements cm
       JOIN custom_categories cc ON cm.category_id = cc.id
       WHERE cm.user_id = $1
         AND cm.entry_date BETWEEN $2 AND $3${sourceClause}
       ORDER BY cm.entry_date ASC, cm.entry_timestamp ASC, cm.id ASC`,
      params
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function getCheckInMeasurementsByDateRange(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any,
  actingUserId: string | null = null
) {
  log(
    'debug',
    `[measurementRepository] getCheckInMeasurementsByDateRange called for userId: ${userId}, startDate: ${startDate}, endDate: ${endDate}`
  );
  const client = await getClient(userId, actingUserId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT *, entry_date::TEXT, updated_at, ${CHECK_IN_SOURCES_SQL} FROM check_in_measurements WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3 ORDER BY check_in_measurements.entry_date DESC, updated_at DESC`,
      [userId, startDate, endDate]
    );
    log(
      'debug',
      `[measurementRepository] getCheckInMeasurementsByDateRange returning ${result.rows.length} row(s)`
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getCustomMeasurementsByDateRange(
  userId: string,
  categoryId: string,
  startDate: string,
  endDate: string,
  source: string | null = null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    let query =
      'SELECT cm.category_id, cm.entry_date, cm.entry_timestamp, cm.entry_date AS date, cm.entry_hour AS hour, cm.value, cm.entry_timestamp AS timestamp FROM custom_measurements cm JOIN custom_categories cc ON cc.id = cm.category_id AND cc.user_id = cm.user_id WHERE cm.user_id = $1 AND cm.category_id = $2 AND cm.entry_date BETWEEN $3 AND $4';
    const queryParams = [userId, categoryId, startDate, endDate];
    if (source) {
      query += ' AND cm.source = $5';
      queryParams.push(source);
    }
    query += ' ORDER BY cm.entry_date, cm.entry_timestamp';
    const result = await client.query(query, queryParams);
    return result.rows;
  } finally {
    client.release();
  }
}
async function lockCustomCategoryUnitsWithClient(
  client: DatabaseClient,
  userId: string,
  categoryIds: string[],
  exclusive: boolean
): Promise<void> {
  if (categoryIds.length === 0) return;
  const lockFn = exclusive
    ? 'pg_advisory_xact_lock'
    : 'pg_advisory_xact_lock_shared';
  await client.query(
    `SELECT ${lockFn}(lock_key)
     FROM (
       SELECT DISTINCT hashtext(
                'custom-category-unit:' || $1::text || ':' || category_id::text
              ) AS lock_key
       FROM unnest($2::uuid[]) AS slot(category_id)
       ORDER BY lock_key
     ) ordered`,
    [userId, categoryIds]
  );
}

/**
 * Serializes writes to Daily and Hourly readings of each category and day
 * until the surrounding transaction ends, so two overlapping writes for one
 * slot cannot both find it empty and both insert. A unique index cannot do
 * this: frequency belongs to the category, and the readings of an "All"
 * category legitimately share a day. Locks are taken in one fixed order so
 * two overlapping batches cannot deadlock.
 */
async function lockCustomMeasurementDaysWithClient(
  client: PoolClient,
  userId: string,
  categoryIds: string[],
  entryDates: string[]
): Promise<void> {
  // The date is cast in SQL so every spelling of a day takes the same lock.
  await client.query(
    `SELECT pg_advisory_xact_lock(lock_key)
     FROM (
       SELECT DISTINCT hashtext(
                'custom-measurement:' || $1 || ':' || category_id || ':' || entry_date
              ) AS lock_key
       FROM unnest($2::uuid[], $3::date[]) AS slot(category_id, entry_date)
       ORDER BY lock_key
     ) ordered`,
    [userId, categoryIds, entryDates]
  );
}

async function lockWritableCustomCategoriesWithClient(
  client: PoolClient,
  userId: string,
  categoryIds: string[]
) {
  const uniqueIds = [...new Set(categoryIds)].sort();
  if (uniqueIds.length === 0) return;
  const locked =
    uniqueIds.length === 1
      ? await client.query(
          'SELECT id FROM custom_categories WHERE id = $1 AND user_id = $2 FOR SHARE',
          [uniqueIds[0], userId]
        )
      : await client.query(
          'SELECT id FROM custom_categories WHERE user_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR SHARE',
          [userId, uniqueIds]
        );
  const lockedCount = locked.rowCount ?? locked.rows.length;
  if (lockedCount !== uniqueIds.length) {
    // FOR SHARE enforces the UPDATE RLS policy, so a read-only delegate sees
    // fewer rows here than under plain SELECT. Surface 42501/403 instead of
    // masking permission denial as a missing category.
    const readable =
      uniqueIds.length === 1
        ? await client.query(
            'SELECT id FROM custom_categories WHERE id = $1 AND user_id = $2',
            [uniqueIds[0], userId]
          )
        : await client.query(
            'SELECT id FROM custom_categories WHERE user_id = $1 AND id = ANY($2::uuid[])',
            [userId, uniqueIds]
          );
    const readableCount = readable.rowCount ?? readable.rows.length;
    if (readableCount > lockedCount) {
      throw Object.assign(
        new Error('Not allowed to change this measurement.'),
        {
          code: '42501',
          statusCode: 403,
        }
      );
    }
    throw new Error('Custom category not found.');
  }
}

/**
 * The custom measurement upsert on a caller's client. A 'Daily' or 'Hourly'
 * write reads before it writes, so those need a transaction already begun.
 */
async function upsertCustomMeasurementWithClient(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  categoryId: string,
  value: string | number | boolean,
  entryDate: string,
  entryHour?: number | null,
  entryTimestamp?: string | null,
  notes?: string | null,
  frequency?: string | null,
  source = 'manual',
  userTimezone?: string | null
) {
  let query;
  let values;
  // Normalize entry_hour and entry_timestamp for 'Daily' frequency to prevent duplicates
  let normalizedEntryHour = entryHour ?? null;
  let normalizedEntryTimestamp = entryTimestamp ?? null;
  if (frequency === 'Daily') {
    normalizedEntryHour = 0; // Set hour to 0 for daily measurements
    // Normalize timestamp to the beginning of the day
    if (entryDate && isDayString(entryDate)) {
      const parts = entryDate.split('-');
      normalizedEntryTimestamp = new Date(
        Date.UTC(
          Number(parts[0]),
          Number(parts[1]) - 1,
          Number(parts[2]),
          0,
          0,
          0,
          0
        )
      ).toISOString();
    } else {
      const dateObj = new Date(entryDate);
      dateObj.setUTCHours(0, 0, 0, 0);
      normalizedEntryTimestamp = dateObj.toISOString();
    }
  } else {
    normalizedEntryTimestamp = defaultEntryTimestamp(
      normalizedEntryTimestamp,
      entryDate,
      normalizedEntryHour,
      userTimezone
    );
  }
  // For 'Unlimited' and 'All' frequencies, always insert a new entry.
  // For 'Daily' and 'Hourly', check for existing entries to update.
  if (frequency === 'Unlimited' || frequency === 'All') {
    await lockWritableCustomCategoriesWithClient(client, userId, [categoryId]);
    // Add updated_by_user_id and created_by_user_id to insert query
    query = `
        INSERT INTO custom_measurements (user_id, category_id, value, entry_date, entry_hour, entry_timestamp, notes, created_by_user_id, updated_by_user_id, created_at, updated_at, source)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, now(), now(), $9)
        RETURNING *
      `;
    values = [
      userId,
      categoryId,
      value,
      entryDate,
      normalizedEntryHour,
      normalizedEntryTimestamp,
      notes ?? null,
      actingUserId,
      source,
    ];
  } else {
    // Acquire the day advisory lock before the category FOR SHARE lock so
    // lock order matches bodyCompositionImportService and avoids deadlocks.
    await lockCustomMeasurementDaysWithClient(
      client,
      userId,
      [categoryId],
      [entryDate]
    );
    await lockWritableCustomCategoriesWithClient(client, userId, [categoryId]);
    // For 'Daily' and 'Hourly', check if an entry already exists for the given user, category, date, hour (if applicable) and source
    let existingEntryQuery = `
        SELECT id FROM custom_measurements
        WHERE user_id = $1 AND category_id = $2 AND entry_date = $3 AND source = $4
      `;
    const existingEntryValues: unknown[] = [
      userId,
      categoryId,
      entryDate,
      source,
    ];
    if (frequency === 'Hourly' && normalizedEntryHour !== null) {
      existingEntryQuery += ` AND entry_hour = $${existingEntryValues.length + 1}`;
      existingEntryValues.push(normalizedEntryHour);
    } else if (frequency === 'Daily') {
      // For daily, we only care about the date and source, so entry_hour should not be part of the WHERE clause
      // and we should ensure we're only looking for entries without an hour or with hour 0
      existingEntryQuery += ' AND (entry_hour IS NULL OR entry_hour = 0)';
    }
    const existingEntry = await client.query(
      existingEntryQuery,
      existingEntryValues
    );
    if (existingEntry.rows.length > 0) {
      // Update existing entry with updated_by_user_id
      const id = existingEntry.rows[0].id;
      query = `
          UPDATE custom_measurements
          SET value = $1, entry_timestamp = $2, notes = $3, updated_by_user_id = $4, updated_at = now(), source = $5
          WHERE id = $6
          RETURNING *
        `;
      values = [
        value,
        normalizedEntryTimestamp,
        notes ?? null,
        actingUserId,
        source,
        id,
      ];
    } else {
      // Insert new entry with created_by_user_id and updated_by_user_id
      query = `
          INSERT INTO custom_measurements (user_id, category_id, value, entry_date, entry_hour, entry_timestamp, notes, created_by_user_id, updated_by_user_id, created_at, updated_at, source)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, now(), now(), $9)
          RETURNING *
        `;
      values = [
        userId,
        categoryId,
        value,
        entryDate,
        normalizedEntryHour,
        normalizedEntryTimestamp,
        notes ?? null,
        actingUserId,
        source,
      ];
    }
  }
  const result = await client.query(query, values);
  // As for check-ins above: an update of a row the actor may only read
  // matches nothing instead of failing.
  if (result.rowCount === 0) {
    throw Object.assign(new Error('Not allowed to change this measurement.'), {
      code: '42501',
      statusCode: 403,
    });
  }
  return result.rows[0];
}
async function upsertCustomMeasurement(
  userId: string,
  actingUserId: string,
  categoryId: string,
  value: string | number | boolean,
  entryDate: string,
  entryHour?: number | null,
  entryTimestamp?: string | null,
  notes?: string | null,
  frequency?: string | null,
  source = 'manual',
  userTimezone?: string | null,
  incomingUnit?: string,
  expectedCategoryUnit?: string
) {
  const client = await getClient(actingUserId); // User-specific operation, using actingUserId for RLS context
  try {
    await client.query('BEGIN');
    await lockCustomCategoryUnitsWithClient(
      client,
      userId,
      [categoryId],
      false
    );
    if (incomingUnit !== undefined || expectedCategoryUnit !== undefined) {
      const category = await client.query(
        'SELECT name, measurement_type, data_type FROM custom_categories WHERE id = $1 AND user_id = $2',
        [categoryId, userId]
      );
      const ensureWritableIfCategoryExists = async () => {
        if (category.rows.length > 0) {
          await lockWritableCustomCategoriesWithClient(client, userId, [
            categoryId,
          ]);
        }
      };
      const categoryName = category.rows.length
        ? String(category.rows[0].name ?? '')
        : '';
      const storedUnit = category.rows.length
        ? String(category.rows[0].measurement_type ?? '')
        : '';
      const dataType = category.rows.length
        ? String(category.rows[0].data_type ?? 'numeric')
        : 'numeric';
      if (
        expectedCategoryUnit !== undefined &&
        category.rows.length > 0 &&
        storedUnit.trim().toLowerCase() !==
          expectedCategoryUnit.trim().toLowerCase()
      ) {
        await ensureWritableIfCategoryExists();
        throw new ValidationError(
          'Category measurement unit changed; please refresh and save again.'
        );
      }
      if (
        dataType === 'numeric' &&
        incomingUnit === undefined &&
        String(value ?? '').trim() !== '' &&
        !isValidNumericMeasurementValue(value)
      ) {
        await ensureWritableIfCategoryExists();
        throw new ValidationError(
          'Value must be a valid number for a numeric category.'
        );
      }
      if (incomingUnit !== undefined && dataType === 'numeric') {
        let numericValue: number | null = null;
        if (typeof value === 'number') {
          if (!Number.isFinite(value)) {
            await ensureWritableIfCategoryExists();
            await client.query('COMMIT');
            return null;
          }
          numericValue = value;
        } else if (typeof value === 'string' && value.trim() !== '') {
          if (!isValidNumericMeasurementValue(value)) {
            await ensureWritableIfCategoryExists();
            throw new ValidationError(
              'Value must be a valid number for a numeric category.'
            );
          }
          numericValue = Number(value);
        }
        if (numericValue !== null) {
          if (!category.rows.length) {
            await client.query('COMMIT');
            return null;
          }
          // Legacy mixed-unit categories store 'health' as a placeholder marker;
          // preserve existing imports into them unchanged instead of rejecting.
          const normalizedRawStored = storedUnit.trim().toLowerCase();
          const effectiveStored = canonicalCustomStorageUnit(storedUnit);
          const normalizedEffectiveStored = effectiveStored
            .trim()
            .toLowerCase();
          const normalizedIncoming = incomingUnit.trim().toLowerCase();
          if (isUnitLockedCustomCategory(categoryName)) {
            const isDeltaTemp =
              categoryName.trim().toLowerCase() ===
              'skin temperature variation';
            if (!isAllowedLockedCategoryUnit(categoryName, storedUnit)) {
              await ensureWritableIfCategoryExists();
              await client.query('COMMIT');
              return null;
            }
            if (isDeltaTemp || normalizedRawStored === 'health') {
              // Skin Temperature Variation is a relative °C delta (never affine +32).
              if (!areSameScaleCustomUnits(incomingUnit, '\u00b0c')) {
                await ensureWritableIfCategoryExists();
                await client.query('COMMIT');
                return null;
              }
              value = numericValue;
            } else {
              // Absolute locked temperature (e.g. basal_body_temperature in °C):
              // convert incoming °F -> °C cleanly, reject incompatible units.
              const converted = convertCustomMeasurement(
                numericValue,
                incomingUnit,
                effectiveStored
              );
              if (converted === null || !Number.isFinite(converted)) {
                await ensureWritableIfCategoryExists();
                await client.query('COMMIT');
                return null;
              }
              value = converted;
            }
          } else if (
            normalizedRawStored === 'health' ||
            (normalizedEffectiveStored !== '' &&
              normalizedEffectiveStored === normalizedIncoming)
          ) {
            value = numericValue;
          } else if (
            isConvertibleCustomUnit(incomingUnit) &&
            isConvertibleCustomUnit(effectiveStored)
          ) {
            const converted = convertCustomMeasurement(
              numericValue,
              incomingUnit,
              effectiveStored
            );
            if (converted === null || !Number.isFinite(converted)) {
              await ensureWritableIfCategoryExists();
              await client.query('COMMIT');
              return null;
            }
            value = converted;
          } else {
            value = numericValue;
          }
        }
      }
    }
    const row = await upsertCustomMeasurementWithClient(
      client,
      userId,
      actingUserId,
      categoryId,
      value,
      entryDate,
      entryHour,
      entryTimestamp,
      notes,
      frequency,
      source,
      userTimezone
    );
    await client.query('COMMIT');
    return row;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export interface BulkCustomMeasurementInputRow {
  categoryId: string;
  value: string | number | boolean;
  entryDate: string;
  entryHour?: number | null;
  entryTimestamp?: string | null;
  notes?: string | null;
  frequency: string;
  source?: string | null;
  userTimezone?: string | null;
  incomingUnit?: string;
  expectedCategoryUnit?: string;
}

/**
 * Batch counterpart of upsertCustomMeasurement for health-data ingestion: one
 * client + one transaction for the whole batch instead of one client per
 * record. Rows are deduped by the same existence keys it checks (last row in
 * payload order wins, matching the sequential net effect); 'Unlimited'/'All'
 * frequencies always insert. For generic health-sync `incomingUnit`, values are
 * converted (or skipped on incompatible unit families) when both units are
 * convertible, resolving Web's metric-stored aliases (`lbs`/`st_lbs` -> `kg`,
 * `inches`/`ft_in` -> `cm`) to canonical metric storage; matching units or
 * non-convertible labels (e.g. 'N/A', '%' vs 'percent', custom labels) are
 * stored unchanged.
 * Identity handling mirrors upsertCustomMeasurement: getClient(actingUserId)
 * for RLS context, rows target userId, and actingUserId stamps the audit
 * columns on both INSERT and UPDATE.
 *
 * Returns the written DB row for each input row (deduped rows share their
 * winner's row).
 */
async function bulkUpsertCustomMeasurements(
  userId: string,
  actingUserId: string,
  rows: BulkCustomMeasurementInputRow[],
  userTimezone?: string | null
) {
  if (!rows || rows.length === 0) {
    return [];
  }
  const client = await getClient(actingUserId); // User-specific operation, using actingUserId for RLS context
  try {
    await client.query('BEGIN');
    await lockCustomCategoryUnitsWithClient(
      client,
      userId,
      rows.map((row) => row.categoryId),
      false
    );
    const hasUnitCheckedRows = rows.some(
      (row) =>
        row.incomingUnit !== undefined || row.expectedCategoryUnit !== undefined
    );
    const categoryMetaById = new Map<
      string,
      { name: string; measurement_type: string; data_type: string }
    >();
    if (hasUnitCheckedRows) {
      const checkedIds = [
        ...new Set(
          rows
            .filter(
              (row) =>
                row.incomingUnit !== undefined ||
                row.expectedCategoryUnit !== undefined
            )
            .map((row) => row.categoryId)
        ),
      ];
      const catResult = await client.query(
        'SELECT id, name, measurement_type, data_type FROM custom_categories WHERE user_id = $1 AND id = ANY($2::uuid[])',
        [userId, checkedIds]
      );
      for (const catRow of catResult.rows) {
        categoryMetaById.set(String(catRow.id), {
          name: String(catRow.name ?? ''),
          measurement_type: String(catRow.measurement_type ?? ''),
          data_type: String(catRow.data_type ?? 'numeric'),
        });
      }
    }
    const skippedIndexes = new Set<number>();
    // Normalize entry_hour and entry_timestamp for 'Daily' frequency to
    // prevent duplicates (identical to upsertCustomMeasurement).
    const prepared: Array<
      Omit<BulkCustomMeasurementInputRow, 'source'> & {
        source: string | null;
      }
    > = [];
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      let resolvedValue = row.value;
      if (
        row.incomingUnit !== undefined ||
        row.expectedCategoryUnit !== undefined
      ) {
        const meta = categoryMetaById.get(row.categoryId);
        const storedUnit = meta?.measurement_type ?? '';
        const dataType = meta?.data_type ?? 'numeric';
        if (
          row.expectedCategoryUnit !== undefined &&
          meta !== undefined &&
          storedUnit.trim().toLowerCase() !==
            row.expectedCategoryUnit.trim().toLowerCase()
        ) {
          await lockWritableCustomCategoriesWithClient(client, userId, [
            row.categoryId,
          ]);
          throw new ValidationError(
            'Category measurement unit changed; please refresh and save again.'
          );
        }
        if (
          dataType === 'numeric' &&
          row.incomingUnit === undefined &&
          String(resolvedValue ?? '').trim() !== '' &&
          !isValidNumericMeasurementValue(resolvedValue)
        ) {
          if (meta !== undefined) {
            await lockWritableCustomCategoriesWithClient(client, userId, [
              row.categoryId,
            ]);
          }
          throw new ValidationError(
            'Value must be a valid number for a numeric category.'
          );
        }
        if (row.incomingUnit !== undefined && dataType === 'numeric') {
          let numericValue: number | null = null;
          if (typeof resolvedValue === 'number') {
            if (!Number.isFinite(resolvedValue)) {
              skippedIndexes.add(idx);
            } else {
              numericValue = resolvedValue;
            }
          } else if (
            typeof resolvedValue === 'string' &&
            resolvedValue.trim() !== ''
          ) {
            if (!isValidNumericMeasurementValue(resolvedValue)) {
              if (meta !== undefined) {
                await lockWritableCustomCategoriesWithClient(client, userId, [
                  row.categoryId,
                ]);
              }
              throw new ValidationError(
                'Value must be a valid number for a numeric category.'
              );
            }
            numericValue = Number(resolvedValue);
          }
          if (numericValue !== null) {
            if (meta === undefined) {
              skippedIndexes.add(idx);
            } else {
              const normalizedRawStored = storedUnit.trim().toLowerCase();
              const effectiveStored = canonicalCustomStorageUnit(storedUnit);
              const normalizedEffectiveStored = effectiveStored
                .trim()
                .toLowerCase();
              const normalizedIncoming = row.incomingUnit.trim().toLowerCase();
              if (isUnitLockedCustomCategory(meta.name)) {
                const isDeltaTemp =
                  meta.name.trim().toLowerCase() ===
                  'skin temperature variation';
                if (!isAllowedLockedCategoryUnit(meta.name, storedUnit)) {
                  skippedIndexes.add(idx);
                } else if (isDeltaTemp || normalizedRawStored === 'health') {
                  if (areSameScaleCustomUnits(row.incomingUnit, '\u00b0c')) {
                    resolvedValue = numericValue;
                  } else {
                    skippedIndexes.add(idx);
                  }
                } else {
                  const converted = convertCustomMeasurement(
                    numericValue,
                    row.incomingUnit,
                    effectiveStored
                  );
                  if (converted === null || !Number.isFinite(converted)) {
                    skippedIndexes.add(idx);
                  } else {
                    resolvedValue = converted;
                  }
                }
              } else if (
                normalizedRawStored === 'health' ||
                (normalizedEffectiveStored !== '' &&
                  normalizedEffectiveStored === normalizedIncoming)
              ) {
                resolvedValue = numericValue;
              } else if (
                isConvertibleCustomUnit(row.incomingUnit) &&
                isConvertibleCustomUnit(effectiveStored)
              ) {
                const converted = convertCustomMeasurement(
                  numericValue,
                  row.incomingUnit,
                  effectiveStored
                );
                if (converted === null || !Number.isFinite(converted)) {
                  skippedIndexes.add(idx);
                } else {
                  resolvedValue = converted;
                }
              } else {
                resolvedValue = numericValue;
              }
            }
          }
        }
      }
      let normalizedEntryHour = row.entryHour;
      let normalizedEntryTimestamp = row.entryTimestamp;
      if (row.frequency === 'Daily') {
        normalizedEntryHour = 0; // Set hour to 0 for daily measurements
        // Normalize timestamp to the beginning of the day
        if (row.entryDate && isDayString(row.entryDate)) {
          const parts = row.entryDate.split('-');
          normalizedEntryTimestamp = new Date(
            Date.UTC(
              Number(parts[0]),
              Number(parts[1]) - 1,
              Number(parts[2]),
              0,
              0,
              0,
              0
            )
          ).toISOString();
        } else {
          const dateObj = new Date(row.entryDate);
          dateObj.setUTCHours(0, 0, 0, 0);
          normalizedEntryTimestamp = dateObj.toISOString();
        }
      } else {
        normalizedEntryTimestamp = defaultEntryTimestamp(
          normalizedEntryTimestamp,
          row.entryDate,
          normalizedEntryHour,
          row.userTimezone ?? userTimezone
        );
      }
      prepared.push({
        ...row,
        value: resolvedValue,
        source: row.source === undefined ? 'manual' : row.source,
        entryHour: normalizedEntryHour,
        entryTimestamp: normalizedEntryTimestamp,
      });
    }
    // Existence keys mirror the per-record SELECT: 'Hourly' keys on
    // (category, date, source, hour); 'Daily' on (category, date, source)
    // with hour NULL-or-0; other non-Unlimited frequencies on
    // (category, date, source) with no hour predicate. Frequency comes from
    // the category, so rows sharing a category share a key class.
    const alwaysInsertIndexes: number[] = [];
    const keyByIndex: (string | null)[] = new Array(rows.length).fill(null);
    const winnerByKey = new Map<string, number>();
    for (let i = 0; i < prepared.length; i++) {
      if (skippedIndexes.has(i)) continue;
      const row = prepared[i];
      if (row.frequency === 'Unlimited' || row.frequency === 'All') {
        alwaysInsertIndexes.push(i);
        continue;
      }
      const keyClass =
        row.frequency === 'Hourly' && row.entryHour !== null
          ? `hourly:${row.entryHour}`
          : row.frequency === 'Daily'
            ? 'daily'
            : 'other';
      const key = `${keyClass}|${row.categoryId}|${row.entryDate}|${row.source}`;
      keyByIndex[i] = key;
      winnerByKey.set(key, i); // last row in payload order wins
    }
    const keyedWinnerIndexes = [...winnerByKey.values()];
    // Acquire day advisory locks before category FOR SHARE locks so lock order
    // matches bodyCompositionImportService and avoids deadlocks.
    if (keyedWinnerIndexes.length > 0) {
      await lockCustomMeasurementDaysWithClient(
        client,
        userId,
        keyedWinnerIndexes.map((i) => prepared[i].categoryId),
        keyedWinnerIndexes.map((i) => prepared[i].entryDate)
      );
    }
    const writableCategoryIds = prepared
      .filter(
        (row, idx) =>
          !skippedIndexes.has(idx) || categoryMetaById.has(row.categoryId)
      )
      .map((row) => row.categoryId);
    if (writableCategoryIds.length > 0) {
      await lockWritableCustomCategoriesWithClient(
        client,
        userId,
        writableCategoryIds
      );
    }
    // One superset SELECT for all keyed rows, then exact per-key matching in
    // JS (mirrors the per-record existence SELECT semantics).
    const existingByKey = new Map<string, Record<string, unknown>>();
    if (keyedWinnerIndexes.length > 0) {
      const categoryIds = [
        ...new Set(keyedWinnerIndexes.map((i) => prepared[i].categoryId)),
      ];
      const dates = [
        ...new Set(keyedWinnerIndexes.map((i) => prepared[i].entryDate)),
      ];
      const sources = [
        ...new Set(keyedWinnerIndexes.map((i) => prepared[i].source)),
      ];
      const existing = await client.query(
        `SELECT id, category_id, entry_date, source, entry_hour FROM custom_measurements
         WHERE user_id = $1 AND category_id = ANY($2) AND entry_date = ANY($3::date[]) AND source = ANY($4)`,
        [userId, categoryIds, dates, sources]
      );
      for (const index of keyedWinnerIndexes) {
        const row = prepared[index];
        const match = existing.rows.find((dbRow: Record<string, unknown>) => {
          if (dbRow.category_id !== row.categoryId) return false;
          // entry_date comes back as a YYYY-MM-DD string (poolManager DATE parser)
          if (String(dbRow.entry_date) !== String(row.entryDate)) return false;
          if (dbRow.source !== row.source) return false;
          if (row.frequency === 'Hourly' && row.entryHour !== null) {
            return dbRow.entry_hour === row.entryHour;
          }
          if (row.frequency === 'Daily') {
            return dbRow.entry_hour === null || dbRow.entry_hour === 0;
          }
          return true;
        });
        if (match) {
          existingByKey.set(keyByIndex[index]!, match);
        }
      }
    }
    const writtenByInput: Record<string, unknown>[] = new Array(rows.length);
    const updateIndexes = keyedWinnerIndexes.filter((i) =>
      existingByKey.has(keyByIndex[i]!)
    );
    if (updateIndexes.length > 0) {
      const updateResult = await client.query(
        `UPDATE custom_measurements cm
         SET value = u.value, entry_timestamp = u.entry_timestamp, notes = u.notes, updated_by_user_id = $1, updated_at = now(), source = u.source
         FROM unnest($2::uuid[], $3::text[], $4::timestamptz[], $5::text[], $6::text[]) AS u(id, value, entry_timestamp, notes, source)
         WHERE cm.id = u.id
         RETURNING cm.*`,
        [
          actingUserId,
          updateIndexes.map((i) => existingByKey.get(keyByIndex[i]!)!.id),
          updateIndexes.map((i) => prepared[i].value),
          updateIndexes.map((i) => prepared[i].entryTimestamp),
          updateIndexes.map((i) => prepared[i].notes ?? null),
          updateIndexes.map((i) => prepared[i].source),
        ]
      );
      const updatedById = new Map<string, Record<string, unknown>>(
        updateResult.rows.map((row: Record<string, unknown>) => [
          row.id as string,
          row,
        ])
      );
      for (const index of updateIndexes) {
        const existingRow = existingByKey.get(keyByIndex[index]!);
        if (existingRow && existingRow.id) {
          const updatedRow = updatedById.get(String(existingRow.id));
          if (updatedRow) {
            writtenByInput[index] = updatedRow;
          }
        }
      }
    }
    const insertIndexes = [
      ...alwaysInsertIndexes,
      ...keyedWinnerIndexes.filter((i) => !existingByKey.has(keyByIndex[i]!)),
    ].sort((a, b) => a - b);
    if (insertIndexes.length > 0) {
      const nowIso = new Date().toISOString();
      const insertRows = insertIndexes.map((index) => {
        const row = prepared[index];
        return [
          userId,
          row.categoryId,
          row.value,
          row.entryDate,
          row.entryHour ?? null,
          row.entryTimestamp,
          row.notes ?? null,
          actingUserId,
          actingUserId,
          nowIso,
          nowIso,
          row.source,
        ];
      });
      const insertResult = await client.query(
        format(
          `INSERT INTO custom_measurements (user_id, category_id, value, entry_date, entry_hour, entry_timestamp, notes, created_by_user_id, updated_by_user_id, created_at, updated_at, source)
           VALUES %L RETURNING *`,
          insertRows
        )
      );
      // INSERT ... RETURNING preserves VALUES order, so align by position.
      for (let k = 0; k < insertIndexes.length; k++) {
        writtenByInput[insertIndexes[k]] = insertResult.rows[k];
      }
    }
    // Deduped-away rows share their winner's written row; unit-skipped rows return null.
    for (let i = 0; i < rows.length; i++) {
      if (skippedIndexes.has(i)) {
        writtenByInput[i] = null as unknown as Record<string, unknown>;
      } else if (writtenByInput[i] === undefined && keyByIndex[i] !== null) {
        writtenByInput[i] = writtenByInput[winnerByKey.get(keyByIndex[i]!)!];
      }
    }
    await client.query('COMMIT');
    return writtenByInput;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteCustomMeasurement(id: any, userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM custom_measurements WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
/** Prefer prior measurements, falling back independently to the earliest later value. */
async function getLatestWeightHeight(
  userId: string,
  date: string
): Promise<{ weightKg: number | null; heightCm: number | null }> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
         COALESCE((SELECT weight FROM check_in_measurements
           WHERE user_id = $1 AND entry_date <= $2 AND weight IS NOT NULL AND weight > 0
           ORDER BY entry_date DESC, updated_at DESC LIMIT 1),
           (SELECT weight FROM check_in_measurements
           WHERE user_id = $1 AND entry_date > $2 AND weight IS NOT NULL AND weight > 0
           ORDER BY entry_date ASC, updated_at DESC LIMIT 1)) AS weight,
         COALESCE((SELECT height FROM check_in_measurements
           WHERE user_id = $1 AND entry_date <= $2 AND height IS NOT NULL AND height > 0
           ORDER BY entry_date DESC, updated_at DESC LIMIT 1),
           (SELECT height FROM check_in_measurements
           WHERE user_id = $1 AND entry_date > $2 AND height IS NOT NULL AND height > 0
           ORDER BY entry_date ASC, updated_at DESC LIMIT 1)) AS height`,
      [userId, date]
    );
    const weight = parseFloat(result.rows[0]?.weight);
    const height = parseFloat(result.rows[0]?.height);
    return {
      // `> 0`, not just finite: a stored 0 would otherwise survive the `??` fallbacks
      // downstream and zero out the day's step calories. The per-date Diary lookup
      // filters the same way, and the two must agree.
      weightKg: Number.isFinite(weight) && weight > 0 ? weight : null,
      heightCm: Number.isFinite(height) && height > 0 ? height : null,
    };
  } finally {
    client.release();
  }
}

/**
 * Compute step calories for a user on a given date.
 *
 * Background steps = total check-in steps minus the steps a logged workout already
 * accounted for. `activitySteps` is passed in rather than re-derived from the session
 * tree because the caller has already walked it to split active/logged calories; walking
 * it twice is two implementations of one rule.
 */
async function getStepCaloriesForDate(
  userId: string,
  date: string,
  activitySteps: number
): Promise<number> {
  const [{ weightKg, heightCm }, totalSteps] = await Promise.all([
    getLatestWeightHeight(userId, date),
    getCheckInStepsForDate(userId, date),
  ]);

  return resolveBackgroundStepCalories({
    totalSteps,
    activitySteps,
    weightKg,
    heightCm,
  });
}

/** The day's total step count as recorded on the check-in row, or 0. */
async function getCheckInStepsForDate(
  userId: string,
  date: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT steps FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2',
      [userId, date]
    );
    return parseInt(result.rows[0]?.steps ?? '0', 10) || 0;
  } finally {
    client.release();
  }
}

/**
 * Legacy compatibility helper returning synced resting/BMR values keyed by date for a whole range.
 * Active writes and smart scale syncs land in check_in_measurements.bmr.
 */
async function getExternalBmrByDateRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<Map<string, number>> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (cm.entry_date)
              TO_CHAR(cm.entry_date, 'YYYY-MM-DD') AS entry_date, cm.value
       FROM custom_measurements cm
       JOIN custom_categories cc ON cm.category_id = cc.id
       WHERE cm.user_id = $1
         AND cc.name = 'basal_metabolic_rate'
         AND cm.entry_date BETWEEN $2 AND $3
       ORDER BY cm.entry_date, cm.updated_at DESC, cm.entry_timestamp DESC`,
      [userId, startDate, endDate]
    );
    const byDate = new Map<string, number>();
    for (const row of result.rows) {
      const value = parseFloat(row.value);
      if (Number.isFinite(value)) byDate.set(row.entry_date, value);
    }
    return byDate;
  } finally {
    client.release();
  }
}
/**
 * Most recent check-in values for a user, one column at a time, unbounded by date.
 *
 * Body metrics (weight, height, circumferences, composition) carry forward because
 * there is no alternative source for a day without a reading — you weigh something
 * today whether or not you stepped on the scale.
 *
 * `bmr` is deliberately NOT one of those and must not be read from here for a
 * per-date calculation. A measured BMR has a fallback the others lack — the user's
 * chosen formula, which tracks their current weight — so a stale reading is strictly
 * worse than recomputing. Read it from the check-in row for the date being computed
 * instead (see AdaptiveTdeeService). Reading it from here applied a value recorded
 * today to dates weeks earlier (issue #2395).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getLatestMeasurement(userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT 
         (SELECT id FROM check_in_measurements WHERE user_id = $1 ORDER BY entry_date DESC LIMIT 1) as id,
         $1 as user_id,
         (SELECT entry_date FROM check_in_measurements WHERE user_id = $1 ORDER BY entry_date DESC LIMIT 1) as entry_date,
         (SELECT weight FROM check_in_measurements WHERE user_id = $1 AND weight IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as weight,
         (SELECT neck FROM check_in_measurements WHERE user_id = $1 AND neck IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as neck,
         (SELECT waist FROM check_in_measurements WHERE user_id = $1 AND waist IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as waist,
         (SELECT hips FROM check_in_measurements WHERE user_id = $1 AND hips IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as hips,
         (SELECT steps FROM check_in_measurements WHERE user_id = $1 AND steps IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as steps,
         (SELECT height FROM check_in_measurements WHERE user_id = $1 AND height IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as height,
         (SELECT body_fat_percentage FROM check_in_measurements WHERE user_id = $1 AND body_fat_percentage IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as body_fat_percentage,
         (SELECT muscle_mass_kg FROM check_in_measurements WHERE user_id = $1 AND muscle_mass_kg IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as muscle_mass_kg,
         (SELECT bone_mass_kg FROM check_in_measurements WHERE user_id = $1 AND bone_mass_kg IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as bone_mass_kg,
         (SELECT body_water_percentage FROM check_in_measurements WHERE user_id = $1 AND body_water_percentage IS NOT NULL ORDER BY entry_date DESC LIMIT 1) as body_water_percentage,
         (SELECT created_at FROM check_in_measurements WHERE user_id = $1 ORDER BY entry_date DESC LIMIT 1) as created_at,
         (SELECT updated_at FROM check_in_measurements WHERE user_id = $1 ORDER BY entry_date DESC LIMIT 1) as updated_at`,
      [userId]
    );
    const row = result.rows[0];
    if (row && row.id === null) {
      return null;
    }
    return row;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCustomMeasurementOwnerId(id: any, userId: any) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT user_id FROM custom_measurements WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return result.rows[0]?.user_id;
  } finally {
    client.release();
  }
}
async function getCustomMeasurementCategoryName(
  id: string,
  userId: string
): Promise<string | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT cc.name
       FROM custom_measurements cm
       LEFT JOIN custom_categories cc ON cc.id = cm.category_id
       WHERE cm.id = $1 AND cm.user_id = $2`,
      [id, userId]
    );
    return result.rows[0]?.name ?? null;
  } finally {
    client.release();
  }
}
async function getMostRecentMeasurement(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  measurementType: any,
  onDate?: string
) {
  // SECURITY: Whitelist allowed measurement columns to prevent SQL injection via dynamic column names
  if (!ALLOWED_CHECK_IN_COLUMNS.includes(measurementType)) {
    throw new ValidationError(
      `Invalid measurement type requested: ${measurementType}`
    );
  }
  const client = await getClient(userId); // User-specific operation
  try {
    // `onDate` pins the lookup to a single day rather than "most recent ever".
    // Callers use it for measured BMR, which only applies on the day it was taken.
    const dayFilter = onDate ? 'AND entry_date = $2' : '';
    const params = onDate ? [userId, onDate] : [userId];
    const result = await client.query(
      `SELECT ${measurementType} FROM check_in_measurements
       WHERE user_id = $1 ${dayFilter} AND ${measurementType} IS NOT NULL
       ORDER BY entry_date DESC, updated_at DESC
       LIMIT 1`,
      params
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
export { upsertStepData };
export { upsertWaterData };
export { incrementWaterData };
export { recomputeWaterAggregate };
export { lockWaterAggregates };
export { recomputeWaterAggregateForUser };
export { getWaterIntakesByDates };
export { getWaterIntakeEntryById };
export { getWaterIntakeEntryOwnerId };
export { updateWaterIntake };
export { deleteWaterIntake };
export { upsertCheckInMeasurements };
export { getCheckInMeasurementsByDate };
export { updateCheckInMeasurements };
export { deleteCheckInMeasurements };
export { getCustomCategories };
export { createCustomCategory };
export { updateCustomCategory };
export { archiveCustomCategory };
export { deleteCustomCategory };
export { getCustomMeasurementEntries };
export { getCustomMeasurementEntriesByDate };
export { getCustomMeasurementEntriesByDateRange };
export { getLatestManualCustomEntriesOnOrBeforeDate };
export { getCheckInMeasurementsByDateRange };
export { getCustomMeasurementsByDateRange };
export { getCustomCategoryOwnerId };
export { upsertCustomMeasurement };
export { upsertCheckInMeasurementsWithClient };
export { upsertCustomMeasurementWithClient };
export { createCustomCategoryWithClient };
export { lockCustomMeasurementDaysWithClient };
export { deleteCustomMeasurement };
export { getCustomMeasurementOwnerId };
export { getCustomMeasurementCategoryName };
export { getLatestMeasurement };
export { getLatestCheckInMeasurementsOnOrBeforeDate };
export { getExternalBmrForDate };
export { getMostRecentMeasurement };
export { getStepCaloriesForDate };
export { getLatestWeightHeight };
export { getExternalBmrByDateRange };

// ── Water Intake Entries (granular drink-by-drink tracking) ──────────────

export const WATER_ENTRY_CLIENT_ID_INDEX =
  'idx_water_intake_entries_user_client_id';

/** The drink an earlier request with this client id already logged, if any. */
async function findWaterIntakeLogByClientId(userId: string, clientId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT * FROM water_intake_entries WHERE user_id = $1 AND client_id = $2',
      [userId, clientId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

async function insertWaterIntakeLog(
  userId: string,
  actingUserId: string,
  entryDate: string,
  waterMl: number,
  containerId: number | null,
  containerName: string | null,
  source = 'manual',
  loggedAt: string | null = null,
  // #2115: set when this drink was logged by a container linked to a food.
  // hydrationFactor is snapshotted at log time -- editing the container later
  // must not rewrite history, following container_name's existing precedent.
  foodEntryId: string | null = null,
  hydrationFactor: number | null = null,
  client?: DatabaseClient,
  // Mobile offline-queue idempotency key (water_intake_entries.client_id).
  clientId: string | null = null,
  // #2898: the meal a meal-linked drink logged.
  foodEntryMealId: string | null = null
) {
  const insert = async (activeClient: DatabaseClient) => {
    const result = await activeClient.query(
      `INSERT INTO water_intake_entries
        (user_id, entry_date, water_ml, container_id, container_name, source, created_at, created_by_user_id, logged_at, food_entry_id, hydration_factor, client_id, food_entry_meal_id)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, COALESCE($8, NOW()), $9, $10, $11, $12)
       RETURNING *`,
      [
        userId,
        entryDate,
        waterMl,
        containerId,
        containerName,
        source,
        actingUserId,
        loggedAt,
        foodEntryId,
        hydrationFactor,
        clientId,
        foodEntryMealId,
      ]
    );
    return result.rows[0];
  };
  return client
    ? insert(client)
    : withClient({ targetUserId: userId, actorUserId: actingUserId }, insert);
}

/**
 * Idempotently upserts synced hydration samples by (user_id, source, source_id)
 * instead of deleting-and-replacing a date window. Mobile hydration reads are
 * incremental (a rolling overlap cursor, not a full-day resend), so deleting
 * everything in a calendar-day window and reinserting only what's in the
 * current batch would silently drop earlier same-day entries that aren't in
 * this batch. Per-record upsert makes re-syncing the same record idempotent
 * without ever deleting entries this batch didn't see.
 *
 * Samples without a sourceId can't join that per-record key, and their
 * producers (older mobile apps sending one day-aggregate per day, CSV health
 * imports) re-send the same rows on every sync or re-import. For non-manual
 * sources those samples use replace-per-day semantics instead: each
 * (entry_date, source) receiving unkeyed samples in this batch has ALL its
 * previous rows deleted first — keyed ones included, because an unkeyed
 * day-aggregate is that client's full-day truth for the source, and keyed
 * rows left beside it would double the total with no way to ever adopt the
 * aggregate row (its records already exist keyed). A later per-record sync
 * adopts the aggregate row back into keyed form, so mixed old/new clients
 * self-heal in both directions. Manual unkeyed samples stay additive —
 * wiping the user's tapped-in drink log because a CSV import omitted a
 * source column would destroy real data.
 */
/** A day and source whose daily water total is rebuilt from the drinks ledger. */
interface WaterAggregateKey {
  entryDate: string;
  source: string;
}

/**
 * Takes the transaction-scoped lock of every (date, source) total in `keys`,
 * so a recompute never reads the ledger while another transaction's
 * not-yet-committed drink for that day is about to be counted, and a stale
 * sum is never written over a newer one. Held until the transaction ends.
 *
 * The date is cast to a DATE in PostgreSQL before the lock key is built, so
 * '2026-09-05' and '2026-09-05 00:00:00' (which are the same day to the
 * database) name one lock. The locks are taken in one fixed order, by key
 * hash and not by the caller's order, so two transactions touching the same
 * days in opposite order cannot wait on each other. A transaction that
 * rebuilds more than one total, or writes the ledger first, takes all its
 * locks here before the first write.
 */
async function lockWaterAggregates(
  client: TransactionClient,
  userId: string,
  keys: WaterAggregateKey[]
): Promise<void> {
  if (keys.length === 0) return;
  if (client.getTransactionStatus() !== 'T') {
    throw new Error('Water aggregate locks require an active transaction');
  }
  const hashes = await client.query(
    `SELECT DISTINCT hashtext('water_aggregate:' || $1::text || ':' ||
                              to_char(k.entry_date::date, 'YYYY-MM-DD') || ':' ||
                              k.source) AS lock_key
     FROM unnest($2::text[], $3::text[]) AS k(entry_date, source)
     ORDER BY lock_key`,
    [userId, keys.map((key) => key.entryDate), keys.map((key) => key.source)]
  );
  for (const row of hashes.rows as Array<{ lock_key: number }>) {
    await client.query('SELECT pg_advisory_xact_lock($1)', [row.lock_key]);
  }
}

/**
 * Recomputes and stores the water_intake daily aggregate for one
 * (user, entry_date, source) from the CURRENT contents of water_intake_entries
 * -- SUM-from-source-of-truth, not an incremental `+=`. This is what makes a
 * caller idempotent: run it twice, or after a row was deleted by something
 * that bypassed the service layer (e.g. an ON DELETE CASCADE from a linked
 * food entry), and it converges on the correct total either way, unlike
 * incrementWaterData's `water_intake.water_ml + $delta`, which only stays
 * correct if every mutation that ever touched the ledger also called it with
 * the right delta.
 *
 * Runs on the caller's own client so it can participate in an existing
 * transaction (see upsertWaterIntakeSamples below).
 */
async function recomputeWaterAggregate(
  client: TransactionClient,
  userId: string,
  actingUserId: string,
  entryDate: string,
  source: string
): Promise<number> {
  // One recompute at a time per user, date and source (see
  // lockWaterAggregates).
  await lockWaterAggregates(client, userId, [{ entryDate, source }]);
  const sumRes = await client.query(
    `SELECT COALESCE(SUM(water_ml), 0) as total_ml
     FROM water_intake_entries
     WHERE user_id = $1 AND entry_date = $2 AND source = $3`,
    [userId, entryDate, source]
  );
  const totalMl = Number(sumRes.rows[0]?.total_ml || 0);

  await client.query(
    `INSERT INTO water_intake (user_id, entry_date, water_ml, source, created_by_user_id, updated_by_user_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5, NOW(), NOW())
     ON CONFLICT (user_id, entry_date, source)
     DO UPDATE SET water_ml = $3, updated_at = NOW(), updated_by_user_id = $5`,
    [userId, entryDate, totalMl, source, actingUserId]
  );

  return totalMl;
}

/**
 * Convenience wrapper around recomputeWaterAggregate for callers with no
 * open transaction of their own (e.g. measurementService's manual +/- path).
 * Opens and closes its own client/transaction, mirroring the
 * createFoodWithClient/createFood split in models/food.ts.
 */
async function recomputeWaterAggregateForUser(
  userId: string,
  actingUserId: string,
  entryDate: string,
  source: string
): Promise<number> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    const totalMl = await recomputeWaterAggregate(
      client,
      userId,
      actingUserId,
      entryDate,
      source
    );
    await client.query('COMMIT');
    return totalMl;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function upsertWaterIntakeSamples(
  userId: string,
  actingUserId: string,
  samples: Array<{
    entryDate: string;
    waterMl: number;
    containerId?: number | null;
    containerName: string;
    source: string;
    sourceId?: string | null;
    loggedAt?: string | null;
  }>
) {
  const client = await getClient(actingUserId);
  try {
    await client.query('BEGIN');
    // Every total this batch rebuilds is locked first, in one fixed order,
    // before the first ledger write.
    await lockWaterAggregates(
      client,
      userId,
      samples.map((sample) => ({
        entryDate: sample.entryDate,
        source: sample.source,
      }))
    );

    const writtenRows: Array<Record<string, unknown>> = [];
    const affectedDatesBySource = new Map<string, Set<string>>();

    // Replace-per-day pre-pass for unkeyed non-manual samples (see doc comment):
    // clear each affected (entry_date, source) once, before any of this batch's
    // inserts, so multiple unkeyed samples for the same day in one batch all
    // survive.
    const unkeyedDatesBySource = new Map<string, Set<string>>();
    for (const sample of samples) {
      if (!sample.sourceId && sample.source !== 'manual') {
        const dates =
          unkeyedDatesBySource.get(sample.source) || new Set<string>();
        dates.add(sample.entryDate);
        unkeyedDatesBySource.set(sample.source, dates);
      }
    }
    for (const [source, dates] of unkeyedDatesBySource) {
      for (const dateStr of dates) {
        await client.query(
          `DELETE FROM water_intake_entries
           WHERE user_id = $1 AND entry_date = $2 AND source = $3`,
          [userId, dateStr, source]
        );
      }
    }

    for (const sample of samples) {
      const dates =
        affectedDatesBySource.get(sample.source) || new Set<string>();
      dates.add(sample.entryDate);
      affectedDatesBySource.set(sample.source, dates);

      let res;
      if (sample.sourceId) {
        // Adopt a pre-existing unkeyed row for this exact (user, source, date)
        // if one exists — e.g. a legacy row from before source_id existed
        // (single-total-per-day rows backfilled from the water_intake
        // aggregate). Without this, the first keyed re-sync of that day would
        // insert a second row alongside the legacy one and double the total,
        // since ON CONFLICT can't match a row that has no source_id to
        // conflict against. Expected to be at most one such row per
        // (user, entry_date, source), but that isn't schema-enforced, so the
        // update is bounded to a single row via the ctid subquery — if more
        // than one exists, only one gets adopted instead of stamping the
        // same source_id onto multiple rows (which would trip the partial
        // unique index on (user_id, source, source_id) and fail the batch).
        // The NOT EXISTS guard skips adoption entirely when this source_id is
        // already keyed: a re-sync of a known record must land on the
        // ON CONFLICT update below, not stamp its id onto a second leftover
        // unkeyed row (same unique-index trip, and it would keep failing on
        // every subsequent sync).
        const adopted = await client.query(
          `UPDATE water_intake_entries
           SET source_id = $1,
               water_ml = $2,
               container_id = $3,
               container_name = $4,
               logged_at = COALESCE($5, logged_at)
           WHERE ctid = (
             SELECT ctid FROM water_intake_entries
             WHERE user_id = $6 AND source = $7 AND entry_date = $8 AND source_id IS NULL
             LIMIT 1
           )
           AND NOT EXISTS (
             SELECT 1 FROM water_intake_entries
             WHERE user_id = $6 AND source = $7 AND source_id = $1
           )
           RETURNING *`,
          [
            sample.sourceId,
            sample.waterMl,
            sample.containerId || null,
            sample.containerName,
            sample.loggedAt || null,
            userId,
            sample.source,
            sample.entryDate,
          ]
        );
        if (adopted.rows.length > 0) {
          res = adopted;
        } else {
          res = await client.query(
            `INSERT INTO water_intake_entries
              (user_id, entry_date, water_ml, container_id, container_name, source, source_id, created_at, created_by_user_id, logged_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, COALESCE($9, NOW()))
             ON CONFLICT (user_id, source, source_id) WHERE source IS NOT NULL AND source_id IS NOT NULL
             DO UPDATE SET
               entry_date = EXCLUDED.entry_date,
               water_ml = EXCLUDED.water_ml,
               container_id = EXCLUDED.container_id,
               container_name = EXCLUDED.container_name,
               logged_at = COALESCE($9, water_intake_entries.logged_at)
             RETURNING *`,
            [
              userId,
              sample.entryDate,
              sample.waterMl,
              sample.containerId || null,
              sample.containerName,
              sample.source,
              sample.sourceId,
              actingUserId,
              sample.loggedAt || null,
            ]
          );
        }
      } else {
        log(
          'warn',
          sample.source === 'manual'
            ? `[upsertWaterIntakeSamples] Sample without sourceId for source '${sample.source}'; inserting additively (not deduped).`
            : `[upsertWaterIntakeSamples] Sample without sourceId for source '${sample.source}'; using replace-per-day semantics for ${sample.entryDate}.`
        );
        res = await client.query(
          `INSERT INTO water_intake_entries
            (user_id, entry_date, water_ml, container_id, container_name, source, created_at, created_by_user_id, logged_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, COALESCE($8, NOW()))
           RETURNING *`,
          [
            userId,
            sample.entryDate,
            sample.waterMl,
            sample.containerId || null,
            sample.containerName,
            sample.source,
            actingUserId,
            sample.loggedAt || null,
          ]
        );
      }
      writtenRows.push(res.rows[0]);
    }

    // Recalculate and update daily totals in water_intake for every
    // (source, date) combination touched by this batch's samples.
    for (const [source, dates] of affectedDatesBySource) {
      for (const dateStr of dates) {
        await recomputeWaterAggregate(
          client,
          userId,
          actingUserId,
          dateStr,
          source
        );
      }
    }

    await client.query('COMMIT');
    return writtenRows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Deletes water intake samples matching the specified user, source, and source IDs,
 * and recomputes the water_intake daily aggregate totals for all affected dates.
 *
 * Guarantees:
 * - Enforces RLS context via getClient(userId, actingUserId).
 * - Only deletes entries matching source (never touches manual or other sources).
 * - Recomputes the daily aggregate for every affected entry_date.
 * - Returns array of unique affected entry_date strings.
 */
async function deleteWaterIntakeSamplesBySourceIds(
  userId: string,
  actingUserId: string,
  source: string,
  sourceIds: string[]
): Promise<string[]> {
  if (!sourceIds || sourceIds.length === 0) {
    return [];
  }
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');

    // Lock the totals this delete will rebuild before it writes: find the days
    // first, lock them in the fixed order, then delete.
    const found = await client.query(
      `SELECT DISTINCT entry_date::text AS entry_date
       FROM water_intake_entries
       WHERE user_id = $1 AND source = $2 AND source_id = ANY($3)`,
      [userId, source, sourceIds]
    );
    await lockWaterAggregates(
      client,
      userId,
      found.rows.map((row: { entry_date: string }) => ({
        entryDate: row.entry_date,
        source,
      }))
    );

    const deleteRes = await client.query(
      `DELETE FROM water_intake_entries
       WHERE user_id = $1 AND source = $2 AND source_id = ANY($3)
       RETURNING entry_date`,
      [userId, source, sourceIds]
    );

    const affectedDates: string[] = Array.from(
      new Set(
        deleteRes.rows.map((r: { entry_date: unknown }) => String(r.entry_date))
      )
    );

    for (const dateStr of affectedDates) {
      await recomputeWaterAggregate(
        client,
        userId,
        actingUserId,
        dateStr,
        source
      );
    }

    await client.query('COMMIT');
    return affectedDates;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getWaterIntakeLogsByDates(userId: string, dates: string[]) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, user_id, entry_date, water_ml, container_id, container_name, source, created_at, logged_at
       FROM water_intake_entries
       WHERE user_id = $1 AND entry_date = ANY($2::date[])
       ORDER BY entry_date, logged_at ASC`,
      [userId, dates]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function getWaterIntakeLogByDate(
  userId: string,
  date: string,
  source?: string | null
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      source
        ? `SELECT id, user_id, entry_date, water_ml, container_id, container_name, source, created_at, logged_at, food_entry_id, food_entry_meal_id, hydration_factor, client_id
           FROM water_intake_entries
           WHERE user_id = $1 AND entry_date = $2 AND source = $3
           ORDER BY logged_at DESC`
        : `SELECT id, user_id, entry_date, water_ml, container_id, container_name, source, created_at, logged_at, food_entry_id, food_entry_meal_id, hydration_factor, client_id
           FROM water_intake_entries
           WHERE user_id = $1 AND entry_date = $2
           ORDER BY logged_at DESC`,
      source ? [userId, date, source] : [userId, date]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// #2115: accepts an optional external client so a caller that also needs to
// delete the linked food entry can do both under one transaction.
async function deleteWaterIntakeLog(
  id: string,
  userId: string,
  client?: PoolClient
) {
  const ownClient = !client;
  const activeClient = client ?? (await getClient(userId));
  try {
    const result = await activeClient.query(
      'DELETE FROM water_intake_entries WHERE id = $1 AND user_id = $2 RETURNING id, water_ml, entry_date, source, food_entry_id, food_entry_meal_id',
      [id, userId]
    );
    return result.rows[0] || null;
  } finally {
    if (ownClient) activeClient.release();
  }
}

async function getWaterIntakeLogEntryOwnerId(id: string, userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT user_id FROM water_intake_entries WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return result.rows[0]?.user_id as string | undefined;
  } finally {
    client.release();
  }
}

async function updateWaterIntakeLogTime(
  id: string,
  userId: string,
  loggedAt: string,
  client: DatabaseClient
) {
  const result = await client.query(
    'UPDATE water_intake_entries SET logged_at = $1 WHERE id = $2 AND user_id = $3 RETURNING *',
    [loggedAt, id, userId]
  );
  return result.rows[0] || null;
}

// Per-day water totals over an optional date range (both bounds optional;
// no bounds returns the full history). Used by the chatbot get_water_history
// action.
async function getWaterTotalsByDateRange(
  userId: string,
  startDate?: string,
  endDate?: string
) {
  let query = `
      SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') as entry_date, SUM(water_ml) as total_ml
      FROM water_intake_entries
      WHERE user_id = $1
    `;
  const queryParams: unknown[] = [userId];

  if (startDate) {
    queryParams.push(startDate);
    query += ` AND entry_date >= $${queryParams.length}`;
  }
  if (endDate) {
    queryParams.push(endDate);
    query += ` AND entry_date <= $${queryParams.length}`;
  }

  query += ' GROUP BY entry_date ORDER BY entry_date ASC';

  const { rows } = await withClient({ targetUserId: userId }, (client) =>
    client.query<{
      entry_date: string | Date;
      total_ml: string | number | null;
    }>(query, queryParams)
  );

  if (!startDate || !endDate) return rows;

  // Same opt-in gate as hydrationTotalsService.resolveWaterTotalsForDate
  // (#1557, #1629), applied per-date here so the chatbot's water history
  // and reports.trends agree with the Diary for an opted-in user.
  const preferences = await preferenceRepository.getUserPreferences(userId);
  if (!preferences?.add_food_water_to_intake) return rows;

  const foodRows: Array<{
    entry_date: string | Date;
    food_ml: string | number;
  }> = await foodRepository.getFoodDerivedWaterMlByDateRange(
    userId,
    startDate,
    endDate
  );
  // entry_date rows to a plain YYYY-MM-DD key regardless of whether pg
  // handed back a Date (raw column) or a string (TO_CHAR above).
  // localDateToDay, not toISOString: pg parses a `date` column to local
  // midnight, so converting through UTC lands on the previous day for every
  // negative-offset zone -- food water would be credited to the wrong day.
  const toDateKey = (value: string | Date): string =>
    typeof value === 'string' ? value.slice(0, 10) : localDateToDay(value);

  const foodMlByDate = new Map<string, number>(
    foodRows.map((row) => [toDateKey(row.entry_date), Number(row.food_ml) || 0])
  );

  const mergedByDate = new Map<string, number>(
    rows.map((row) => [toDateKey(row.entry_date), Number(row.total_ml) || 0])
  );
  for (const [entryDate, foodMl] of foodMlByDate) {
    mergedByDate.set(entryDate, (mergedByDate.get(entryDate) || 0) + foodMl);
  }

  return Array.from(mergedByDate.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([entry_date, total_ml]) => ({ entry_date, total_ml }));
}

/** Reads observed instants in one half-open local-day window, retaining source metadata. */
async function getCustomMeasurementTimelineEntries(
  userId: string,
  authenticatedUserId: string,
  start: Date,
  end: Date
): Promise<CustomMeasurementsResponse[]> {
  const client: PoolClient = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query<CustomMeasurementsResponse>(
      `SELECT cm.*, json_build_object(
         'name', cc.name, 'display_name', cc.display_name,
         'measurement_type', cc.measurement_type, 'frequency', cc.frequency,
         'data_type', cc.data_type
       ) AS custom_categories
       FROM custom_measurements cm
       JOIN custom_categories cc ON cm.category_id = cc.id
       WHERE cm.user_id = $1 AND cm.entry_timestamp >= $2 AND cm.entry_timestamp < $3
       ORDER BY cm.entry_timestamp, cm.id`,
      [userId, start, end]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * The earliest day the person has a check-in or a custom measurement, or null.
 * Read as text so no Date conversion can shift the day; LEAST skips a table with no rows.
 */
async function getFirstMeasurementDay(userId: string): Promise<string | null> {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT TO_CHAR(LEAST(
         (SELECT MIN(entry_date) FROM check_in_measurements WHERE user_id = $1),
         (SELECT MIN(cm.entry_date) FROM custom_measurements cm JOIN custom_categories cc ON cc.id = cm.category_id AND cc.user_id = cm.user_id WHERE cm.user_id = $1)
       ), 'YYYY-MM-DD') AS day`,
      [userId]
    );
    return result.rows[0]?.day ?? null;
  } finally {
    client.release();
  }
}

export default {
  getFirstMeasurementDay,
  upsertStepData,
  upsertWaterData,
  incrementWaterData,
  recomputeWaterAggregate,
  lockWaterAggregates,
  recomputeWaterAggregateForUser,
  getWaterIntakeByDate,
  getWaterIntakesByDates,
  getWaterIntakeEntryById,
  getWaterIntakeEntryOwnerId,
  updateWaterIntake,
  deleteWaterIntake,
  insertWaterIntakeLog,
  findWaterIntakeLogByClientId,
  upsertWaterIntakeSamples,
  deleteWaterIntakeSamplesBySourceIds,
  getWaterIntakeLogByDate,
  getWaterIntakeLogsByDates,
  deleteWaterIntakeLog,
  getWaterIntakeLogEntryOwnerId,
  updateWaterIntakeLogTime,
  getWaterTotalsByDateRange,
  upsertCheckInMeasurements,
  bulkUpsertCheckInMeasurements,
  getCheckInMeasurementsByDate,
  updateCheckInMeasurements,
  deleteCheckInMeasurements,
  getCustomCategories,
  createCustomCategory,
  updateCustomCategory,
  archiveCustomCategory,
  deleteCustomCategory,
  getCustomMeasurementEntries,
  getCustomMeasurementEntriesByDate,
  getCustomMeasurementTimelineEntries,
  getCustomMeasurementEntriesByDateRange,
  getLatestManualCustomEntriesOnOrBeforeDate,
  getCheckInMeasurementsByDateRange,
  getCustomMeasurementsByDateRange,
  getCustomCategoryOwnerId,
  upsertCustomMeasurement,
  upsertCheckInMeasurementsWithClient,
  upsertCustomMeasurementWithClient,
  createCustomCategoryWithClient,
  bulkUpsertCustomMeasurements,
  deleteCustomMeasurement,
  getCustomMeasurementOwnerId,
  getCustomMeasurementCategoryName,
  getLatestMeasurement,
  getLatestCheckInMeasurementsOnOrBeforeDate,
  getExternalBmrForDate,
  getMostRecentMeasurement,
  getStepCaloriesForDate,
  getLatestWeightHeight,
  getExternalBmrByDateRange,
};
