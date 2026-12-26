import {
  canReplaceMeasurement,
  CALORIE_BURN_DEDUP_MAX_ENTRIES_PER_DAY,
  EXERCISE_ENTRY_MAX_SETS,
  compareByEntryTime,
  deriveWorkoutSessionStatus,
  DEFAULT_EXERCISE_LOAD_CONVENTION,
  earliestEntryTime,
  isAppLoggedWorkoutSource,
  type ExerciseEntryHrZonesInitializer,
  type ExercisePresetEntries,
  type HeartRateSource,
  type WorkoutSessionStatusSet,
  classifyActivitySport,
} from '@workspace/shared';
import { exerciseLockKey } from '../utils/exerciseLockKey.js';
import { getClient, getSystemClient } from '../db/poolManager.js';
import type { PoolClient } from 'pg';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import { log } from '../config/logging.js';
import exerciseRepository from './exercise.js';
import {
  getSourcePriorityWithClient,
  recordSeenSourcesWithClient,
} from './measurementSourceRepository.js';
import activityDetailsRepository from './activityDetailsRepository.js';
import * as workoutTelemetryRepository from './workoutTelemetryRepository.js';
import type { WorkoutEntryWithoutHeartRate } from './workoutTelemetryRepository.js';
import {
  bodyWeightJoinSql,
  countedSessionsSql,
  coveredByLinkedSyncSql,
  workoutEntryPredicateSql,
} from '../utils/exerciseLoadSql.js';
import { assertSetWeightSign } from '../utils/setWeightSign.js';
import { ValidationError } from '../utils/errors.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
  unfinishedPresetSessionSql,
} from '../utils/plannedEntrySql.js';
import {
  getDefaultShoeForRunWithClient,
  getShoeForGarminGearWithClient,
} from './shoeRepository.js';
import { getDefaultBikeForRideWithClient } from './bikeRepository.js';
import {
  mergeManualFields,
  storedManualFields,
  withoutManualFields,
} from '../utils/manualFields.js';
import {
  clearCalorieLinkOfEntryWithClient,
  clearCalorieLinksForPresetEntryWithClient,
  clearCalorieLinksOfEntriesWithClient,
  lockCalorieLinkParticipantsWithClient,
  reapplyCalorieLinkWithClient,
} from '../services/exerciseCalorieLinkService.js';
/**
 * Updates a daily calorie import, retaining entries created against shared exercises.
 * A matching exercise takes precedence; legacy matches require the same source.
 */
async function upsertExerciseEntryData(
  userId: string,
  createdByUserId: string,
  exerciseId: string,
  caloriesBurned: number,
  date: string,
  source = 'Health Data'
) {
  log('info', 'upsertExerciseEntryData received date parameter:', date);
  // Fall back to 'Health Data' for falsy sources (e.g. an explicit null bypasses the default param).
  // The raw value goes into the source column; clients map it to a display name.
  // HealthKit is shown to users as "Apple Health" in notes; other sources display as-is.
  const sourceValue = source || 'Health Data';
  const sourceLabel =
    sourceValue === 'HealthKit' ? 'Apple Health' : sourceValue;
  let exerciseName = 'Unknown Exercise'; // Default value
  try {
    const exercise = await exerciseRepository.getExerciseById(
      exerciseId,
      userId
    );
    if (exercise) {
      exerciseName = exercise.name;
      log(
        'info',
        `Fetched exercise name: ${exerciseName} for exerciseId: ${exerciseId}`
      );
    } else {
      log(
        'warn',
        `Exercise with ID ${exerciseId} not found for user ${userId}. Using default name.`
      );
    }
  } catch (error) {
    log('error', 'Error fetching active calories exercise name:', error);
    throw new Error(
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Failed to check existing active calories exercise entry or fetch exercise name: ${error.message}`,
      { cause: error }
    );
  }
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Look up and write the day's entry under one lock, or two overlapping
    // imports (two devices, or a retry on another server) both find no entry
    // and both insert one. exercise_entries has no unique key to catch that.
    // Keyed by day, not exercise or source: the legacy match below lets one
    // entry answer for several exercise ids and sources.
    await acquireActiveCaloriesLockWithClient(client, userId, date);
    let existingEntry;
    try {
      const existingResult = await client.query(
        `SELECT id, calories_burned, source FROM exercise_entries
         WHERE user_id = $1 AND entry_date = $3
           AND (exercise_id = $2 OR (
             $4 = 'Active Calories' AND exercise_name = $4 AND source = $5
             AND duration_minutes = 0 AND exercise_preset_entry_id IS NULL
             AND source_id IS NULL
           ))
         ORDER BY (exercise_id = $2) DESC, created_at, id LIMIT 1`,
        [userId, exerciseId, date, exerciseName, sourceValue]
      );
      existingEntry = existingResult.rows[0];
    } catch (error) {
      log(
        'error',
        'Error checking for existing active calories exercise entry:',
        error
      );
      throw new Error(
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        `Failed to check existing active calories exercise entry or fetch exercise name: ${error.message}`,
        { cause: error }
      );
    }
    await recordSeenSourcesWithClient(client, userId, [sourceValue]);
    if (
      existingEntry &&
      !canReplaceMeasurement(
        await getSourcePriorityWithClient(client, userId),
        existingEntry.source,
        sourceValue
      )
    ) {
      log(
        'info',
        `Keeping the active calories of ${date}: ${existingEntry.source} is ranked above ${sourceValue}.`
      );
      const kept = await client.query(
        'SELECT * FROM exercise_entries WHERE id = $1',
        [existingEntry.id]
      );
      await client.query('COMMIT');
      return kept.rows[0];
    }
    let result;
    if (existingEntry) {
      log(
        'info',
        `Existing active calories entry found for ${date}, updating calories from ${existingEntry.calories_burned} to ${caloriesBurned}.`
      );
      try {
        const updateResult = await client.query(
          'UPDATE exercise_entries SET calories_burned = $1, notes = $2, updated_by_user_id = $3, exercise_name = $4, source = $5, exercise_id = $7, updated_at = now() WHERE id = $6 RETURNING *',
          [
            caloriesBurned,
            `Active calories logged from ${sourceLabel} (updated).`,
            createdByUserId,
            exerciseName,
            sourceValue,
            existingEntry.id,
            exerciseId,
          ]
        );
        result = updateResult.rows[0];
      } catch (error) {
        log('error', 'Error updating active calories exercise entry:', error);
        throw new Error(
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
          `Failed to update active calories exercise entry: ${error.message}`,
          { cause: error }
        );
      }
    } else {
      log(
        'info',
        `No existing active calories entry found for ${date}, inserting new entry.`
      );
      try {
        const insertResult = await client.query(
          `INSERT INTO exercise_entries (user_id, exercise_id, entry_date, calories_burned, duration_minutes, notes, created_by_user_id, exercise_name, source)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [
            userId,
            exerciseId,
            date,
            caloriesBurned,
            0,
            `Active calories logged from ${sourceLabel}.`,
            createdByUserId,
            exerciseName,
            sourceValue,
          ]
        );
        result = insertResult.rows[0];
      } catch (error) {
        log('error', 'Error inserting active calories exercise entry:', error);
        throw new Error(
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
          `Failed to insert active calories exercise entry: ${error.message}`,
          { cause: error }
        );
      }
    }
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function acquireActiveCaloriesLockWithClient(
  client: PoolClient,
  userId: string,
  date: string
): Promise<void> {
  // Cast in SQL so every spelling of the same day takes the same lock.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('active-calories:' || $1 || ':' || $2::date))",
    [userId, date]
  );
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function _getExerciseEntryByIdWithClient(client: any, id: any) {
  const result = await client.query(
    `SELECT ee.*,
             COALESCE(
               (SELECT json_agg(set_data ORDER BY set_data.set_number)
                FROM (
                  SELECT ees.id, ees.set_number, ees.set_type, ees.reps, ees.weight, ees.duration, ees.rest_time, ees.notes, ees.rpe, ees.rir, ees.side, to_char(ees.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at, to_char(ees.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at, ees.is_pr, ees.distance
                  FROM exercise_entry_sets ees
                  WHERE ees.exercise_entry_id = ee.id
                ) AS set_data
               ), '[]'::json
             ) AS sets,
             ee.distance,
             ee.avg_heart_rate
      FROM exercise_entries ee
      WHERE ee.id = $1`,
    [id]
  );
  const exerciseEntry = result.rows[0];
  if (exerciseEntry && exerciseEntry.equipment) {
    try {
      exerciseEntry.equipment = JSON.parse(exerciseEntry.equipment);
    } catch (e) {
      log(
        'error',
        `Error parsing equipment for exercise entry ${exerciseEntry.id}:`,
        e
      );
      exerciseEntry.equipment = [];
    }
  }
  if (exerciseEntry && exerciseEntry.primary_muscles) {
    try {
      exerciseEntry.primary_muscles = JSON.parse(exerciseEntry.primary_muscles);
    } catch (e) {
      log(
        'error',
        `Error parsing primary_muscles for exercise entry ${exerciseEntry.id}:`,
        e
      );
      exerciseEntry.primary_muscles = [];
    }
  }
  if (exerciseEntry && exerciseEntry.secondary_muscles) {
    try {
      exerciseEntry.secondary_muscles = JSON.parse(
        exerciseEntry.secondary_muscles
      );
    } catch (e) {
      log(
        'error',
        `Error parsing secondary_muscles for exercise entry ${exerciseEntry.id}:`,
        e
      );
      exerciseEntry.secondary_muscles = [];
    }
  }
  if (exerciseEntry && exerciseEntry.instructions) {
    try {
      exerciseEntry.instructions = JSON.parse(exerciseEntry.instructions);
    } catch (e) {
      log(
        'error',
        `Error parsing instructions for exercise entry ${exerciseEntry.id}:`,
        e
      );
      exerciseEntry.instructions = [];
    }
  }
  if (exerciseEntry && exerciseEntry.images) {
    try {
      exerciseEntry.images = JSON.parse(exerciseEntry.images);
    } catch (e) {
      log(
        'error',
        `Error parsing images for exercise entry ${exerciseEntry.id}:`,
        e
      );
      exerciseEntry.images = [];
    }
  }
  return exerciseEntry;
}
// Snapshot list columns (equipment/muscles/instructions/images) are TEXT
// holding JSON. Merged values may be raw text read straight from the row
// (`SELECT *`) or arrays from the client/exercise refetch — only encode what
// isn't already encoded. Stringifying the raw text again would add an
// escaping layer on every save, doubling the stored value each time.
function toJsonColumnText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

// Workout telemetry columns added by 20260730000000_create_generic_health_and_workout_tables.sql
// and 20260731000000_complete_workout_telemetry.sql. Every provider sync path (currently Garmin)
// populates a subset of these keys on entryData/mergedData by name; keeping the INSERT/UPDATE
// column list driven off this single array is what stops a future addition from being silently
// dropped the way the original 26 columns were.
export const EXERCISE_ENTRY_TELEMETRY_COLUMNS = [
  'max_heart_rate',
  'heart_rate_recovery_1min',
  'avg_respiration_brpm',
  'max_respiration_brpm',
  'avg_speed_mps',
  'max_speed_mps',
  'avg_cadence',
  'max_cadence',
  'avg_power_watts',
  'max_power_watts',
  'normalized_power_watts',
  'tss_score',
  'intensity_factor',
  'ground_contact_time_ms',
  'vertical_oscillation_mm',
  'stride_length_cm',
  'avg_temperature_celsius',
  'max_temperature_celsius',
  'elevation_gain_meters',
  'elevation_loss_meters',
  'floors_climbed',
  'stroke_count',
  'training_load',
  'aerobic_training_effect',
  'anaerobic_training_effect',
  'vo2_max_estimate',
  'moving_time_seconds',
  'elapsed_time_seconds',
  'work_time_seconds',
  'resting_calories',
  'active_calories',
  'avg_moving_speed_mps',
  'min_elevation_meters',
  'max_elevation_meters',
  'weather_temp_celsius',
  'weather_condition',
  'weather_wind_speed_mps',
  'weather_humidity_percentage',
  'gear_name',
  'gear_external_id',
  'workout_effort',
  'calories_applied',
] as const;

const INT4_MAX = 2147483647;

// The telemetry columns that are integer or smallint in exercise_entries, with
// the range Postgres accepts for each. Health platforms report counts and
// durations as doubles (HealthKit sums swimming stroke samples to values like
// 120.99894867182387), and Postgres rejects a fractional or out-of-range value,
// which fails the whole sync batch.
export const EXERCISE_ENTRY_INTEGER_TELEMETRY_RANGES: ReadonlyMap<
  string,
  readonly [number, number]
> = new Map([
  ['heart_rate_recovery_1min', [-INT4_MAX - 1, INT4_MAX]],
  ['stroke_count', [-INT4_MAX - 1, INT4_MAX]],
  ['moving_time_seconds', [-INT4_MAX - 1, INT4_MAX]],
  ['elapsed_time_seconds', [-INT4_MAX - 1, INT4_MAX]],
  ['work_time_seconds', [-INT4_MAX - 1, INT4_MAX]],
  // chk_exercise_entries_workout_effort
  ['workout_effort', [1, 10]],
]);

/**
 * Returns the value to bind for one telemetry column. Integer columns get the
 * value rounded, and a value the column can't hold becomes null: telemetry is
 * optional, and one bad reading shouldn't cost the whole sync batch. Other
 * columns pass through unchanged, and undefined becomes null.
 */
export function telemetryValueFor(column: string, value: unknown): unknown {
  if (value === undefined) return null;
  const range = EXERCISE_ENTRY_INTEGER_TELEMETRY_RANGES.get(column);
  if (!range) return value;
  // pg hands numeric columns back as strings, so a merged update can carry one.
  const numeric =
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) return value;
  const rounded = Math.round(numeric);
  return rounded >= range[0] && rounded <= range[1] ? rounded : null;
}

function telemetryValuesFrom(
  source: Record<string, unknown> | null | undefined
): unknown[] {
  return EXERCISE_ENTRY_TELEMETRY_COLUMNS.map((column) =>
    telemetryValueFor(column, source?.[column])
  );
}

/**
 * Targeted update of ONLY the telemetry columns on an existing exercise_entries row —
 * unlike updateExerciseEntry (a separate, older function that unconditionally nulls
 * every non-telemetry column it isn't given), this touches nothing else. Used by the
 * workout-telemetry backfill script to re-derive telemetry from the stored raw JSON
 * backup without disturbing the rest of the row.
 */
/** Column names this module is allowed to write via the telemetry-only update. */
type TelemetryColumn = (typeof EXERCISE_ENTRY_TELEMETRY_COLUMNS)[number];

/** Partial telemetry payload: any subset of the telemetry columns. */
export type TelemetryFields = Partial<Record<TelemetryColumn, unknown>>;

/** Minimal pg client surface needed to run a parameterised statement. */
export interface TelemetryUpdateClient {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
}

async function _updateExerciseEntryTelemetryOnlyWithClient(
  client: TelemetryUpdateClient,
  id: string,
  userId: string,
  telemetryFields: TelemetryFields
) {
  // Only the columns actually supplied are written. Previously every telemetry
  // column was included, with absent ones coerced to null, so a partial payload
  // (a provider that reports power but not running dynamics, say) wiped the
  // columns it had nothing to say about.
  const columns = EXERCISE_ENTRY_TELEMETRY_COLUMNS.filter(
    (column) => telemetryFields?.[column] !== undefined
  );
  if (columns.length === 0) return;

  const setClause = columns
    .map((column, index) => `${column} = $${index + 1}`)
    .join(', ');
  await client.query(
    `UPDATE exercise_entries SET ${setClause}, updated_at = now()
     WHERE id = $${columns.length + 1} AND user_id = $${columns.length + 2}`,
    [
      ...columns.map((column) =>
        telemetryValueFor(column, telemetryFields[column])
      ),
      id,
      userId,
    ]
  );
}

async function updateExerciseEntryTelemetryOnly(
  id: string,
  userId: string,
  telemetryFields: TelemetryFields
) {
  const client = await getClient(userId);
  try {
    await _updateExerciseEntryTelemetryOnlyWithClient(
      client,
      id,
      userId,
      telemetryFields
    );
  } finally {
    client.release();
  }
}

/**
 * Writes a provider's own average and maximum heart rate over the values taken
 * from its samples. A value not given keeps what is stored, and so does an
 * average the person corrected in the diary.
 */
async function updateExerciseEntryHeartRate(
  id: string,
  userId: string,
  heartRate: { avg_heart_rate?: unknown; max_heart_rate?: unknown }
) {
  const client = await getClient(userId);
  try {
    await client.query(
      `UPDATE exercise_entries
       SET avg_heart_rate = CASE
             WHEN 'avg_heart_rate' = ANY(COALESCE(manual_fields, '{}'))
               THEN avg_heart_rate
             ELSE COALESCE($1, avg_heart_rate)
           END,
           max_heart_rate = COALESCE($2, max_heart_rate), updated_at = now()
       WHERE id = $3 AND user_id = $4`,
      [
        heartRate.avg_heart_rate ?? null,
        heartRate.max_heart_rate ?? null,
        id,
        userId,
      ]
    );
  } finally {
    client.release();
  }
}

/** Partial payload accepted by applyWatchTelemetryAtomically. */
export interface WatchTelemetryFields {
  avg_heart_rate?: number | null;
  max_heart_rate?: number | null;
  /**
   * Measured active energy, overriding the duration-and-sets estimate the
   * server derives when an entry is saved without one.
   */
  calories_burned?: number | null;
  /**
   * The same measurement, kept in its own column as the durable record of
   * provenance. `calories_burned` is the figure the diary totals and is
   * recomputed whenever a session is edited; `active_calories` is a
   * telemetry column, preserved across those edits, and is what lets the
   * edit path tell a measurement apart from an estimate.
   */
  active_calories?: number | null;
  /**
   * Latest sample instant in the series this write came from. Later flushes
   * of the same workout carry a later (or equal) value; an older in-flight
   * request with the same max HR / calories must not overwrite avg HR or
   * zones once a newer snapshot has committed.
   */
  watch_telemetry_observed_at?: string | Date | null;
  /**
   * Wall-clock minutes the watch spent on this exercise. A later flush must
   * not replace a longer window with a shorter one. When this measurement
   * exists it is the exercise's duration: the phone's share of elapsed time
   * must not sit underneath it, or the exercises add up to more than the
   * workout lasted.
   */
  duration_minutes?: number | null;
  /** High-water mark of `duration_minutes` reported by the watch. */
  watch_duration_minutes?: number | null;
  /** Stride length in cm; null clears it. */
  stride_length_cm?: number | null;
  /** Average cadence in steps per minute; null clears it. */
  avg_cadence?: number | null;
  /** What measured the heart rate: 'watch' or 'headphones'. */
  hr_source?: HeartRateSource | null;
}

/**
 * Partial update of just avg/max heart rate on an existing exercise entry.
 * Same "touch nothing else" contract as _updateExerciseEntryTelemetryOnlyWithClient
 * rather than updateExerciseEntry, which merges the whole row and would need
 * every other column resupplied. Used to fill in HR captured on a paired
 * watch after the entry itself was already created by the live-workout
 * start/reconcile flow.
 */
function watchTelemetrySetClause(fields: WatchTelemetryFields): {
  columns: (keyof WatchTelemetryFields)[];
  setClause: string;
} {
  const columns = (
    Object.keys(fields) as (keyof WatchTelemetryFields)[]
  ).filter((column) => fields[column] !== undefined);
  return {
    columns,
    setClause: columns
      .map((column, index) => `${column} = $${index + 1}`)
      .join(', '),
  };
}

async function _updateExerciseEntryWatchTelemetryWithClient(
  client: workoutTelemetryRepository.TelemetryDbClient,
  id: string,
  userId: string,
  fields: WatchTelemetryFields
) {
  const { columns, setClause } = watchTelemetrySetClause(fields);
  if (columns.length === 0) return;
  await client.query(
    `UPDATE exercise_entries SET ${setClause}, updated_at = now()
     WHERE id = $${columns.length + 1} AND user_id = $${columns.length + 2}`,
    [...columns.map((column) => fields[column]), id, userId]
  );
}

/**
 * Drop proposed max-HR / calories that would roll a stored snapshot backwards.
 * `skipHr` also means the caller must not replace zone rows from that series.
 */
function observedAtMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const ms =
    value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(ms) ? ms : null;
}

export function filterStaleWatchTelemetryFields(
  entry: {
    max_heart_rate?: unknown;
    active_calories?: unknown;
    watch_telemetry_observed_at?: unknown;
    duration_minutes?: unknown;
    watch_duration_minutes?: unknown;
  },
  fields: WatchTelemetryFields
): { fields: WatchTelemetryFields; skipHr: boolean } {
  const next: WatchTelemetryFields = { ...fields };
  const incomingObserved = observedAtMs(next.watch_telemetry_observed_at);
  const storedObserved = observedAtMs(entry.watch_telemetry_observed_at);
  const staleSnapshot =
    incomingObserved !== null &&
    storedObserved !== null &&
    incomingObserved <= storedObserved;
  const storedMax = Number(entry.max_heart_rate);
  const skipHr =
    staleSnapshot ||
    (typeof next.max_heart_rate === 'number' &&
      entry.max_heart_rate !== null &&
      entry.max_heart_rate !== undefined &&
      Number.isFinite(storedMax) &&
      next.max_heart_rate < storedMax);
  if (skipHr) {
    delete next.avg_heart_rate;
    delete next.max_heart_rate;
    delete next.watch_telemetry_observed_at;
    // The label says what measured the stored heart rate. A snapshot that
    // was not stored must not relabel the one that was.
    delete next.hr_source;
  }
  const storedCalories = Number(entry.active_calories);
  if (
    typeof next.active_calories === 'number' &&
    entry.active_calories !== null &&
    entry.active_calories !== undefined &&
    entry.active_calories !== '' &&
    Number.isFinite(storedCalories) &&
    next.active_calories < storedCalories
  ) {
    delete next.calories_burned;
    delete next.active_calories;
  }
  const proposedDuration = next.duration_minutes;
  const storedWatchDuration = finiteNonNegative(entry.watch_duration_minutes);
  if (
    typeof proposedDuration === 'number' &&
    Number.isFinite(proposedDuration)
  ) {
    const watchHigh =
      storedWatchDuration === null
        ? proposedDuration
        : Math.max(storedWatchDuration, proposedDuration);
    const measured = Math.round(watchHigh * 100) / 100;
    next.watch_duration_minutes = measured;
    next.duration_minutes = measured;
  }
  return { fields: next, skipHr };
}

/** Finite minutes, or null when the column is empty. `''` must not become 0. */
function finiteNonNegative(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Duration written by an ordinary entry save. A watch measurement, when one
 * exists, is this exercise's duration. The phone's share of the workout is
 * used only when the watch never measured it.
 */
export function ordinaryDurationMinutes(
  proposed: unknown,
  stored: unknown,
  watchMeasured: unknown
): unknown {
  if (proposed === undefined) return stored;
  const watchMinutes = finiteNonNegative(watchMeasured);
  if (watchMinutes !== null) return watchMinutes;
  return proposed;
}

export type WatchTelemetryZoneSpec = {
  zone_index: number;
  zone_lower_bpm: number;
  /** null for the open-ended top zone. */
  zone_upper_bpm: number | null;
  seconds_in_zone: number;
  zone_method?: ExerciseEntryHrZonesInitializer['zone_method'];
};

/**
 * Lock the entry, reject a stale snapshot against that locked row, then write
 * scalars and HR zones in the same transaction. Two flushes that both read
 * the pre-lock snapshot can otherwise both pass and the older one commits last.
 */
async function applyWatchTelemetryAtomically(
  id: string,
  userId: string,
  actingUserId: string,
  proposed: WatchTelemetryFields,
  zones: WatchTelemetryZoneSpec[] | null,
  /**
   * Runs before COMMIT, while this entry's row lock is still held, and only
   * when the heart-rate snapshot was accepted. The series write belongs here:
   * doing it after COMMIT let an older flush store samples the lock had
   * already rejected, or land them after a newer flush. It gets this
   * transaction's client, so its writes commit or roll back with the entry
   * and it never waits for a second connection.
   */
  onHrAccepted?: (client: PoolClient) => Promise<void>,
  /**
   * The zones are Apple's total for the whole workout, not this exercise.
   * Drop the other exercises of the same session so a combined chart does
   * not count that time again.
   */
  sessionZones = false,
  /**
   * Write nothing when the entry's workout session already has heart rate,
   * checked under the row lock. The imported-workout fill reads its candidates
   * before this lock, and a hand-entered average saved since must not be
   * overwritten.
   */
  onlyIfSessionHasNoHeartRate = false,
  /**
   * Write nothing when the entry belongs to an unfinished workout session,
   * checked under the row lock.
   */
  onlyIfSessionFinished = false,
  /**
   * Write nothing when the entry's day, time, duration or session is no longer
   * what the caller read, or it has an average heart rate by now, checked
   * under the row lock: the readings were picked for that span, and an average
   * entered since must not be overwritten.
   */
  onlyIfUnchanged?: WorkoutEntryWithoutHeartRate
): Promise<boolean> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    try {
      // Advisory locks before the row lock. Taking the row first and then
      // waiting on a link another transaction already holds deadlocks.
      await lockCalorieLinkParticipantsWithClient(client, userId, [id]);
      const locked = await client.query(
        'SELECT * FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      const entry = locked.rows[0] as
        | {
            entry_date: string;
            max_heart_rate?: unknown;
            active_calories?: unknown;
            watch_telemetry_observed_at?: unknown;
            exercise_preset_entry_id?: string | null;
            calorie_link_id?: string | null;
            manual_fields?: unknown;
          }
        | undefined;
      if (!entry) {
        const error = new Error('Exercise entry not found.');
        // @ts-expect-error TS(2339): Property 'status' does not exist on type 'Error'.
        error.status = 404;
        throw error;
      }
      if (onlyIfSessionHasNoHeartRate) {
        const { rows } = await client.query(
          `SELECT 1 FROM exercise_entries
           WHERE user_id = $1
             AND (id = $2 OR exercise_preset_entry_id = $3)
             AND avg_heart_rate IS NOT NULL
           LIMIT 1`,
          [userId, id, entry.exercise_preset_entry_id ?? null]
        );
        if (rows.length > 0) {
          await client.query('ROLLBACK');
          return false;
        }
      }
      if (onlyIfSessionFinished && entry.exercise_preset_entry_id) {
        const { rows } = await client.query(
          `SELECT 1 FROM exercise_preset_entries epe
           WHERE epe.id = $1
             AND epe.user_id = $2
             AND ${unfinishedPresetSessionSql('epe', '$2')}
           LIMIT 1`,
          [entry.exercise_preset_entry_id, userId]
        );
        if (rows.length > 0) {
          await client.query('ROLLBACK');
          return false;
        }
      }
      if (onlyIfUnchanged) {
        // Compared in the forms getWorkoutEntriesWithoutHeartRate reads.
        const { rows } = await client.query(
          `SELECT 1 FROM exercise_entries
           WHERE id = $1
             AND user_id = $2
             AND entry_date = $3::date
             AND entry_time = $4::time
             AND record_timezone IS NOT DISTINCT FROM $5
             AND duration_minutes::float8 = $6::float8
             AND COALESCE(exercise_preset_entry_id, id) = $7::uuid
             AND avg_heart_rate IS NULL`,
          [
            id,
            userId,
            onlyIfUnchanged.entry_date,
            onlyIfUnchanged.entry_time,
            onlyIfUnchanged.record_timezone,
            onlyIfUnchanged.duration_minutes,
            onlyIfUnchanged.workout_id,
          ]
        );
        if (rows.length === 0) {
          await client.query('ROLLBACK');
          return false;
        }
      }
      const { fields, skipHr } = filterStaleWatchTelemetryFields(
        entry,
        proposed
      );
      // Read under the row lock: an average corrected in the diary stays.
      if (storedManualFields(entry.manual_fields).includes('avg_heart_rate')) {
        delete fields.avg_heart_rate;
      }
      await _updateExerciseEntryWatchTelemetryWithClient(
        client,
        id,
        userId,
        fields
      );
      if (!skipHr && zones !== null) {
        await workoutTelemetryRepository._replaceExerciseEntryHrZonesWithClient(
          client,
          userId,
          id,
          zones.map((zone) => ({
            user_id: userId,
            exercise_entry_id: id,
            entry_date: entry.entry_date,
            zone_index: zone.zone_index,
            zone_lower_bpm: zone.zone_lower_bpm,
            zone_upper_bpm: zone.zone_upper_bpm,
            seconds_in_zone: zone.seconds_in_zone,
            zone_method: zone.zone_method,
          }))
        );
      }
      if (!skipHr && sessionZones && entry.exercise_preset_entry_id) {
        await client.query(
          `DELETE FROM exercise_entry_hr_zones
           WHERE user_id = $1
             AND exercise_entry_id IN (
               SELECT id FROM exercise_entries
               WHERE user_id = $1
                 AND exercise_preset_entry_id = $2
                 AND id <> $3
             )`,
          [userId, entry.exercise_preset_entry_id, id]
        );
      }
      if (!skipHr && onHrAccepted) {
        await onHrAccepted(client);
      }
      // Measured calories replace the estimate. A linked workout has to
      // recount both sides from that new estimate before this transaction ends.
      if (fields.calories_burned !== undefined && entry.calorie_link_id) {
        await reapplyCalorieLinkWithClient(
          client,
          userId,
          entry.calorie_link_id
        );
      }
      await client.query('COMMIT');
      return !skipHr && proposed.avg_heart_rate !== undefined;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

/**
 * Builds an edit from the entry as stored once the edit holds the entry's
 * lock, for a caller that fills in the fields the request left out. Filled in
 * from a read taken before the lock, they would write back values another
 * writer (a watch upload, another edit) has changed since.
 */
type ResolveExerciseEntryUpdate = (currentEntry: Record<string, unknown>) => {
  updateData: Record<string, unknown>;
  markManualFields: readonly string[];
};

// A set's started_at is optional for clients (#2840): an update that omits it
// keeps the stored value, an explicit null clears it. Clients that do not know
// the field yet must not wipe a start recorded by a newer one.
interface SetStartedAtInput {
  id?: string | number | null;
  started_at?: string | null;
}

function toStoredSetId(id: SetStartedAtInput['id']): number | null {
  if (id === undefined || id === null) return null;
  const numericId = typeof id === 'number' ? id : Number.parseInt(id, 10);
  return Number.isFinite(numericId) ? numericId : null;
}

// Value to write when the sets of an entry are replaced (delete + insert): an
// omitted started_at is taken from the stored set with the same id.
function resolveReplacedSetStartedAt(
  set: SetStartedAtInput,
  storedStartedAt: ReadonlyMap<number, Date | string | null>
): Date | string | null {
  if (set.started_at !== undefined) return set.started_at;
  const storedId = toStoredSetId(set.id);
  return storedId === null ? null : (storedStartedAt.get(storedId) ?? null);
}

// Same rule for a set's side: an update that omits it keeps the stored side of
// the set with the same id, an explicit null means both sides. A client from
// before side tracking must not wipe a side set by a newer one.
function resolveReplacedSetSide(
  set: SetStartedAtInput & { side?: string | null },
  storedSide: ReadonlyMap<number, string | null>
): string | null {
  if (set.side !== undefined) return set.side;
  const storedId = toStoredSetId(set.id);
  return storedId === null ? null : (storedSide.get(storedId) ?? null);
}

async function _updateExerciseEntryWithClient(
  client: PoolClient,
  id: string,
  userId: string,
  updateData: Record<string, unknown>,
  updatedByUserId: string,
  entrySource: string | undefined,
  // A caller that can recover from a vanished row (the sync path, which just
  // inserts a replacement) passes returnNullIfMissing and gets null instead of
  // an exception. Callers acting on a user-chosen entry leave it unset, because
  // for them a missing row really is an error.
  //
  // preserveManualFields: a re-sent provider workout leaves the fields the
  // user edited (manual_fields) alone. markManualFields: a diary edit records
  // the fields it changed, so the next sync knows to keep them.
  options: {
    returnNullIfMissing?: boolean;
    preserveManualFields?: boolean;
    markManualFields?: readonly string[];
    resolveUpdate?: ResolveExerciseEntryUpdate;
    deferCalorieLinkReapply?: boolean;
    preserveExistingTelemetryColumns?: readonly string[];
  } = {}
) {
  // A link created after an unlocked read would be ignored, and locking one
  // side before the other deadlocks. Take the entry and its link first, then
  // reread.
  await lockCalorieLinkParticipantsWithClient(client, userId, [id]);
  // Fetch existing entry to get current snapshot values if not provided in
  // updateData. The update below writes every column back, and some writers
  // (the distance correction) skip the locks above, so the row lock makes
  // this read wait for them instead of restoring what they replaced.
  const existingEntryResult = await client.query(
    'SELECT * FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR UPDATE',
    [id, userId]
  );
  if (existingEntryResult.rows.length === 0) {
    if (options.returnNullIfMissing) {
      return null;
    }
    throw new Error('Exercise entry not found for update.');
  }
  const currentEntry = existingEntryResult.rows[0];
  let markManualFields = options.markManualFields ?? [];
  if (options.resolveUpdate) {
    if (updateData.sets !== undefined) {
      // The edit comparison uses the same locked snapshot as scalar fields.
      // Reading sets before this lock could freeze an unchanged client save,
      // or miss a correction committed by another writer.
      const currentSets = await client.query<Record<string, unknown>>(
        'SELECT * FROM exercise_entry_sets WHERE exercise_entry_id = $1 ORDER BY set_number, id',
        [id]
      );
      currentEntry.sets = currentSets.rows;
    }
    ({ updateData, markManualFields } = options.resolveUpdate(currentEntry));
  }
  const currentManualFields = storedManualFields(currentEntry.manual_fields);
  if (options.preserveManualFields) {
    updateData = withoutManualFields(updateData, currentManualFields);
  }
  const manualFields = mergeManualFields(currentManualFields, markManualFields);
  // Merge updateData with currentEntry to ensure all fields are present for the update statement
  // Prioritize updateData, then currentEntry, then defaults
  const mergedData = {
    ...currentEntry, // Start with existing data
    ...updateData, // Overlay with new data
    exercise_id:
      updateData.exercise_id !== undefined
        ? updateData.exercise_id
        : currentEntry.exercise_id,
    duration_minutes: ordinaryDurationMinutes(
      updateData.duration_minutes,
      currentEntry.duration_minutes,
      currentEntry.watch_duration_minutes
    ),
    calories_burned:
      updateData.calories_burned !== undefined
        ? updateData.calories_burned
        : currentEntry.calories_burned,
    entry_date:
      updateData.entry_date !== undefined
        ? updateData.entry_date
        : currentEntry.entry_date,
    entry_time:
      updateData.entry_time !== undefined
        ? updateData.entry_time
        : currentEntry.entry_time,
    record_timezone:
      updateData.record_timezone !== undefined
        ? updateData.record_timezone
        : currentEntry.record_timezone,
    notes:
      updateData.notes !== undefined ? updateData.notes : currentEntry.notes,
    workout_plan_assignment_id:
      updateData.workout_plan_assignment_id !== undefined
        ? updateData.workout_plan_assignment_id
        : currentEntry.workout_plan_assignment_id,
    image_url:
      updateData.image_url === null
        ? null
        : updateData.image_url !== undefined
          ? updateData.image_url
          : currentEntry.image_url,
    distance:
      updateData.distance !== undefined
        ? updateData.distance
        : currentEntry.distance,
    avg_heart_rate:
      updateData.avg_heart_rate !== undefined
        ? updateData.avg_heart_rate
        : currentEntry.avg_heart_rate,
    sort_order:
      updateData.sort_order !== undefined
        ? updateData.sort_order
        : currentEntry.sort_order,
    superset_group:
      updateData.superset_group !== undefined
        ? updateData.superset_group
        : currentEntry.superset_group,
    // Snapshot fields - these should ideally come from the exercise itself if exercise_id is updated
    exercise_name: updateData.exercise_name || currentEntry.exercise_name,
    calories_per_hour:
      updateData.calories_per_hour || currentEntry.calories_per_hour,
    category: updateData.category || currentEntry.category,
    modality: updateData.modality || currentEntry.modality,
    source: entrySource || currentEntry.source, // Use provided entrySource or existing
    source_id: updateData.source_id || currentEntry.source_id,
    force: updateData.force || currentEntry.force,
    level: updateData.level || currentEntry.level,
    mechanic: updateData.mechanic || currentEntry.mechanic,
    equipment: updateData.equipment || currentEntry.equipment,
    primary_muscles: updateData.primary_muscles || currentEntry.primary_muscles,
    secondary_muscles:
      updateData.secondary_muscles || currentEntry.secondary_muscles,
    instructions: updateData.instructions || currentEntry.instructions,
    images: updateData.images || currentEntry.images,
    water_estimated:
      updateData.water_estimated !== undefined
        ? updateData.water_estimated
        : currentEntry.water_estimated,
  };
  // The entry's copy of the Health activity type (#1750) changes only when the
  // entry is moved to another exercise, like its other snapshot fields.
  let refreshedHealthActivityType: string | null | undefined;
  // If exercise_id is explicitly updated, re-fetch snapshot data from the exercise
  if (
    typeof updateData.exercise_id === 'string' &&
    updateData.exercise_id !== currentEntry.exercise_id
  ) {
    const exercise = await exerciseRepository.getExerciseById(
      updateData.exercise_id,
      userId,
      client
    );
    if (!exercise) {
      throw Object.assign(new Error('Exercise not found.'), { status: 404 });
    }
    mergedData.exercise_name = exercise.name;
    mergedData.calories_per_hour = exercise.calories_per_hour;
    mergedData.category = exercise.category;
    mergedData.modality = exercise.modality;
    mergedData.load_convention = exercise.load_convention;
    // Only synced entries own a provider workout instance. App-logged entries
    // follow the replacement exercise's library identity instead.
    mergedData.source_id = isAppLoggedWorkoutSource(mergedData.source)
      ? exercise.source_id
      : updateData.source_id || currentEntry.source_id || exercise.source_id;
    mergedData.force = exercise.force;
    mergedData.level = exercise.level;
    mergedData.mechanic = exercise.mechanic;
    mergedData.equipment = exercise.equipment;
    mergedData.primary_muscles = exercise.primary_muscles;
    mergedData.secondary_muscles = exercise.secondary_muscles;
    mergedData.instructions = exercise.instructions;
    mergedData.images = exercise.images;
    refreshedHealthActivityType = exercise.health_activity_type ?? null;
  }
  // Telemetry columns: prefer an explicitly-provided updateData value, otherwise keep
  // whatever is already on the row. Using a raw object spread for these would let an
  // `undefined` key present in updateData (e.g. a metric Garmin didn't compute for this
  // activity type) silently blank out a previously-synced value.
  const preserveExistingColumns = new Set(
    options.preserveExistingTelemetryColumns ?? []
  );
  const hasStoredTelemetryValue = (value: unknown): boolean =>
    value !== null && value !== undefined && value !== '';
  const hasStoredSpeedSummary =
    hasStoredTelemetryValue(currentEntry.avg_speed_mps) ||
    hasStoredTelemetryValue(currentEntry.max_speed_mps);
  for (const column of EXERCISE_ENTRY_TELEMETRY_COLUMNS) {
    // A live link owns calories_applied. The estimate may change; the link is
    // reapplied below from the stored resolution, not from this request.
    const linkOwnsApplied =
      column === 'calories_applied' && currentEntry.calorie_link_id;
    const keepStoredSpeedSummary =
      preserveExistingColumns.has(column) &&
      (column === 'avg_speed_mps' ||
        column === 'max_speed_mps' ||
        column === 'avg_moving_speed_mps') &&
      hasStoredSpeedSummary;
    const keepStoredTelemetry =
      keepStoredSpeedSummary ||
      (preserveExistingColumns.has(column) &&
        hasStoredTelemetryValue(currentEntry[column]));
    mergedData[column] =
      !linkOwnsApplied &&
      !keepStoredTelemetry &&
      updateData[column] !== undefined
        ? updateData[column]
        : currentEntry[column];
  }
  // Resolved again in the UPDATE against the row's own
  // watch_duration_minutes: telemetry can commit the measurement between the
  // read above and this write. When that column is set it is the duration,
  // not a floor under the phone's share of the workout. A null proposal with
  // no measurement leaves the column null.
  const telemetryParams = telemetryValuesFrom(mergedData);
  const telemetrySetClause = EXERCISE_ENTRY_TELEMETRY_COLUMNS.map(
    (column, index) => `${column} = $${32 + index}`
  ).join(',\n      ');
  const updateResult = await client.query(
    `UPDATE exercise_entries SET
      exercise_id = $1,
      duration_minutes = CASE
        WHEN watch_duration_minutes IS NOT NULL
          THEN watch_duration_minutes
        ELSE $2::numeric
      END,
      calories_burned = $3,
      entry_date = $4,
      notes = $5,
      workout_plan_assignment_id = $6,
      image_url = $7,
      distance = $8,
      avg_heart_rate = $9,
      -- The label says what measured the stored heart rate; a different
      -- number typed in by hand is not that measurement.
      hr_source = CASE
        WHEN avg_heart_rate IS DISTINCT FROM $9 THEN NULL
        ELSE hr_source
      END,
      updated_by_user_id = $10,
      exercise_name = $11,
      calories_per_hour = $12,
      category = $13,
      source = $14,
      source_id = $15,
      force = $16,
      level = $17,
      mechanic = $18,
      equipment = $19,
      primary_muscles = $20,
      secondary_muscles = $21,
      instructions = $22,
      images = $23,
      sort_order = $24,
      steps = $25,
      water_estimated = $26,
      superset_group = $27,
      entry_time = $30,
      modality = $31,
      ${telemetrySetClause},
      record_timezone = $${32 + EXERCISE_ENTRY_TELEMETRY_COLUMNS.length},
      manual_fields = $${33 + EXERCISE_ENTRY_TELEMETRY_COLUMNS.length}::text[],
      health_activity_type = CASE
        WHEN $${34 + EXERCISE_ENTRY_TELEMETRY_COLUMNS.length}::boolean
          THEN $${35 + EXERCISE_ENTRY_TELEMETRY_COLUMNS.length}::text
        ELSE health_activity_type
      END,
      updated_at = now()
    WHERE id = $28 AND user_id = $29
    RETURNING id`,
    [
      mergedData.exercise_id,
      mergedData.duration_minutes,
      mergedData.calories_burned,
      mergedData.entry_date,
      mergedData.notes,
      mergedData.workout_plan_assignment_id,
      mergedData.image_url,
      mergedData.distance,
      mergedData.avg_heart_rate,
      updatedByUserId,
      mergedData.exercise_name,
      mergedData.calories_per_hour,
      mergedData.category,
      mergedData.source,
      mergedData.source_id,
      mergedData.force,
      mergedData.level,
      mergedData.mechanic,
      toJsonColumnText(mergedData.equipment),
      toJsonColumnText(mergedData.primary_muscles),
      toJsonColumnText(mergedData.secondary_muscles),
      toJsonColumnText(mergedData.instructions),
      toJsonColumnText(mergedData.images),
      mergedData.sort_order || 0,
      mergedData.steps || null,
      mergedData.water_estimated || null,
      mergedData.superset_group ?? null,
      id,
      userId,
      mergedData.entry_time ?? null,
      mergedData.modality ?? null,
      ...telemetryParams,
      mergedData.record_timezone ?? null,
      // NULL while nothing is marked, so an untouched row keeps its shape.
      manualFields.length > 0 ? manualFields : null,
      refreshedHealthActivityType !== undefined,
      refreshedHealthActivityType ?? null,
    ]
  );
  // The row can be deleted by a competing writer between the existence check
  // above and this UPDATE: a successful UPDATE would hold a row lock until
  // commit, so the only interleaving that reaches here with no row is one where
  // the delete committed first. Left unchecked the UPDATE affects zero rows
  // without erroring, and the child writes below then run against an id that no
  // longer exists. Because the sets and activity-detail RLS policies resolve
  // their parent through an EXISTS subquery, that surfaces as a row-level
  // security violation rather than the foreign-key error it really is.
  if (updateResult.rowCount === 0) {
    if (options.returnNullIfMissing) {
      return null;
    }
    throw new Error('Exercise entry not found for update.');
  }
  // The load convention is part of the exercise snapshot; it changes only when
  // the entry is pointed at another exercise.
  if (
    mergedData.load_convention &&
    mergedData.load_convention !== currentEntry.load_convention
  ) {
    await client.query(
      'UPDATE exercise_entries SET load_convention = $1 WHERE id = $2 AND user_id = $3',
      [mergedData.load_convention, id, userId]
    );
  }
  // Handle sets update
  if (updateData.sets !== undefined) {
    // Only modify sets if they are explicitly provided. The rows are replaced,
    // so read the stored started_at first to keep it for sets sent back by id.
    const storedStartedAtResult = await client.query(
      'SELECT id, started_at, side FROM exercise_entry_sets WHERE exercise_entry_id = $1',
      [id]
    );
    const storedSide = new Map<number, string | null>(
      (storedStartedAtResult.rows as { id: number; side: string | null }[]).map(
        (row) => [row.id, row.side]
      )
    );
    const storedStartedAt = new Map<number, Date | string | null>(
      (
        storedStartedAtResult.rows as {
          id: number;
          started_at: Date | string | null;
        }[]
      ).map((row) => [row.id, row.started_at])
    );
    await client.query(
      'DELETE FROM exercise_entry_sets WHERE exercise_entry_id = $1',
      [id]
    );
    if (Array.isArray(updateData.sets) && updateData.sets.length > 0) {
      assertSetWeightSign(updateData.sets, mergedData.modality);
      const sets = updateData.sets as Record<string, unknown>[];
      const setsValues = sets.map((set) => [
        id,
        set.set_number,
        set.set_type,
        set.reps,
        set.weight,
        set.duration,
        set.rest_time,
        set.notes,
        set.rpe,
        set.rir ?? null,
        resolveReplacedSetSide(set, storedSide),
        set.completed_at ?? null,
        set.is_pr ?? false,
        set.distance ?? null,
        resolveReplacedSetStartedAt(set, storedStartedAt),
      ]);
      const setsQuery = format(
        'INSERT INTO exercise_entry_sets (exercise_entry_id, set_number, set_type, reps, weight, duration, rest_time, notes, rpe, rir, side, completed_at, is_pr, distance, started_at) VALUES %L',
        setsValues
      );
      await client.query(setsQuery);
    }
  }
  if (currentEntry.calorie_link_id && !options.deferCalorieLinkReapply) {
    await reapplyCalorieLinkWithClient(
      client,
      userId,
      currentEntry.calorie_link_id
    );
  }
  return _getExerciseEntryByIdWithClient(client, id);
}
// _updateExerciseEntryWithClient hands back the whole entry row, but the create
// path below only needs the identity of the row it touched: the full entry is
// re-read through _getExerciseEntryByIdWithClient before being returned.
interface MatchedExerciseEntry {
  id: string;
}

/**
 * Serializes destructive range deletes and deduplicating writes for one
 * user's provider source until the surrounding transaction ends.
 */
async function acquireExerciseEntrySyncLockWithClient(
  client: PoolClient,
  userId: string,
  entrySource: string
): Promise<void> {
  const key = `exercise-entry-sync:${userId}:${entrySource}`;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
}

/** One set of an entry being created; columns of exercise_entry_sets. */
interface ExerciseEntrySetInput {
  set_number?: number | null;
  set_type?: string | null;
  reps?: number | null;
  weight?: number | string | null;
  duration?: number | null;
  rest_time?: number | null;
  notes?: string | null;
  rpe?: number | null;
  rir?: number | null;
  /** 'left' or 'right'; null is both sides together. */
  side?: 'left' | 'right' | null;
  completed_at?: string | Date | null;
  is_pr?: boolean | null;
  distance?: number | null;
  started_at?: string | Date | null;
}

/**
 * What every create path (diary, presets, plans, chatbot, Garmin, FIT,
 * Liftosaur, health data) passes. Fields a path does not know are left out;
 * the telemetry columns (EXERCISE_ENTRY_TELEMETRY_COLUMNS) and other provider
 * extras ride along under the index signature and are read by name, and the
 * whole object also feeds the update path when the entry already exists.
 */
interface ExerciseEntryCreateInput {
  [column: string]: unknown;
  /** A client-chosen entry id, so the entry keeps its identity across saves. */
  id?: string | null;
  exercise_id: string | null;
  entry_date: string;
  exercise_name?: string | null;
  duration_minutes?: number | null;
  calories_burned?: number | null;
  notes?: string | null;
  workout_plan_assignment_id?: string | number | null;
  image_url?: string | null;
  source_id?: string | null;
  distance?: number | null;
  avg_heart_rate?: number | null;
  sort_order?: number | null;
  steps?: number | null;
  water_estimated?: number | null;
  superset_group?: string | number | null;
  entry_time?: string | null;
  record_timezone?: string | null;
  /** A pair the caller chose; left out, a new run gets the default pair. */
  shoe_id?: string | null;
  /** A bike the caller chose; left out, a new outdoor ride gets the default bike. */
  bike_id?: string | null;
  sets?: ExerciseEntrySetInput[] | null;
}

/**
 * The shoe a newly created entry starts with: the one the caller set, else
 * the pair linked to the Garmin gear a Garmin run carries, else
 * the user's default pair when the entry is a run (see
 * getDefaultShoeForRunWithClient for the date rule). Applies to every source
 * (provider syncs, imports, the diary, the AI chat, the app's recorder),
 * because they all create entries here. Only new entries get it: an entry
 * updated in place keeps the shoe the user set or removed.
 */
async function shoeForNewEntryWithClient(
  client: PoolClient,
  userId: string,
  entryData: ExerciseEntryCreateInput,
  snapshot: { name?: string | null; category?: string | null },
  entrySource: string
): Promise<string | null> {
  if (entryData.shoe_id !== undefined) {
    return typeof entryData.shoe_id === 'string' ? entryData.shoe_id : null;
  }
  if (
    entrySource.toLowerCase() === 'garmin' &&
    typeof entryData.gear_external_id === 'string' &&
    entryData.gear_external_id
  ) {
    const linked = await getShoeForGarminGearWithClient(
      client,
      userId,
      entryData.gear_external_id
    );
    if (linked) return linked;
  }
  const { sport } = classifyActivitySport({
    exerciseName: entryData.exercise_name || snapshot.name,
    category: snapshot.category,
    notes: entryData.notes,
  });
  if (sport !== 'running') return null;
  return getDefaultShoeForRunWithClient(client, userId, entryData.entry_date);
}

/**
 * The bike a newly created ride starts with: the one the caller set, else the
 * user's default bike when the entry reads as a ride with a distance (an
 * indoor session with none is left for the person to assign). Applies to every
 * source, like the default shoe, so synced rides count toward component wear.
 */
async function bikeForNewEntryWithClient(
  client: PoolClient,
  userId: string,
  entryData: ExerciseEntryCreateInput,
  snapshot: { name?: string | null; category?: string | null }
): Promise<string | null> {
  if (entryData.bike_id !== undefined) {
    return typeof entryData.bike_id === 'string' ? entryData.bike_id : null;
  }
  if (!((entryData.distance ?? 0) > 0)) return null;
  // The app records an indoor ride under its own name; a trainer session is
  // not on any bike's mileage unless the person assigns it.
  if (/\bindoor\b/i.test(entryData.exercise_name ?? '')) return null;
  const { sport } = classifyActivitySport({
    exerciseName: entryData.exercise_name || snapshot.name,
    category: snapshot.category,
    notes: entryData.notes,
  });
  if (sport !== 'cycling') return null;
  return getDefaultBikeForRideWithClient(client, userId, entryData.entry_date);
}

async function _createExerciseEntryWithClient(
  client: PoolClient,
  userId: string,
  entryData: ExerciseEntryCreateInput,
  createdByUserId: string,
  entrySource = 'Manual',
  exercisePresetEntryId: string | null = null,
  options: {
    skipDuplicateCheck?: boolean;
    deferCalorieLinkReapply?: boolean;
    preserveExistingTelemetryColumns?: readonly string[];
  } = {}
) {
  try {
    if (
      entryData.sets !== undefined &&
      entryData.sets !== null &&
      (!Array.isArray(entryData.sets) ||
        entryData.sets.length > EXERCISE_ENTRY_MAX_SETS)
    ) {
      throw new ValidationError(
        `Exercise entry sets must be an array of at most ${EXERCISE_ENTRY_MAX_SETS} items.`
      );
    }
    // Check for existing entry
    // treat entries without a preset ID as unique if their exercise_id, entry_date, and source match.
    // For entries within a preset, we always allow duplicates (no uniqueness check).
    // Callers that must always insert (e.g. the chatbot, where logging the
    // same exercise twice in a day means two workouts) pass skipDuplicateCheck.
    const syncDuplicateCheck = entryData.source_id ? true : false;
    if (syncDuplicateCheck) {
      await acquireExerciseEntrySyncLockWithClient(client, userId, entrySource);
    }
    const skipManualDuplicateCheck = [
      'HealthKit',
      'Health Connect',
      'Fitbit',
      'Strava',
      'coros_mcp',
    ].includes(entrySource);
    // Both deduplication lookups live behind one function so that the update
    // path can re-run exactly the lookup that produced its match. Returns the
    // id of the matched entry, or null when this is a genuinely new one.
    const findExistingEntryId = async (): Promise<string | null> => {
      let existingEntryResult;
      // 1. Attempt precise sync deduplication via source_id if available
      if (syncDuplicateCheck) {
        existingEntryResult = await client.query(
          'SELECT id FROM exercise_entries WHERE user_id = $1 AND source = $2 AND source_id = $3',
          [userId, entrySource, entryData.source_id]
        );
      }
      // 2. If no source_id match and NOT a sync source, fall back to "Manual" deduplication (name/date).
      // Skip this fallback when source_id was provided: a source_id miss means it's a genuinely new
      // activity (different activityId), so we must INSERT rather than match on exercise_id + date.
      if (
        !existingEntryResult?.rows?.length &&
        !exercisePresetEntryId &&
        !skipManualDuplicateCheck &&
        !syncDuplicateCheck &&
        !options.skipDuplicateCheck
      ) {
        if (entryData.workout_plan_assignment_id) {
          // If it's linked to a workout plan assignment, it's unique by that assignment ID and date.
          existingEntryResult = await client.query(
            'SELECT id FROM exercise_entries WHERE user_id = $1 AND workout_plan_assignment_id = $2 AND entry_date = $3',
            [userId, entryData.workout_plan_assignment_id, entryData.entry_date]
          );
        } else {
          // For manual entries (no assignment), keep traditional uniqueness check by exercise_id and date.
          // We explicitly ensure workout_plan_assignment_id is NULL to avoid matching template-generated entries.
          existingEntryResult = await client.query(
            'SELECT id FROM exercise_entries WHERE user_id = $1 AND exercise_id = $2 AND entry_date = $3 AND source = $4 AND exercise_preset_entry_id IS NULL AND workout_plan_assignment_id IS NULL',
            [userId, entryData.exercise_id, entryData.entry_date, entrySource]
          );
        }
      }
      return existingEntryResult?.rows?.[0]?.id ?? null;
    };
    let newEntryId: string;
    let operation: 'created' | 'updated';
    // The matched row can be gone by the time we update it. A provider sync
    // range-deletes by source and day span before re-inserting, so an
    // overlapping sync of the same source is enough. For delete-then-insert
    // ingest a vanished parent means "insert", not "fail", so fall through to
    // the create path below rather than writing children against a dead id.
    let updatedEntry: MatchedExerciseEntry | null = null;
    const existingEntryId = await findExistingEntryId();
    if (existingEntryId) {
      log(
        'info',
        `Existing exercise entry found for user ${userId}, exercise ${entryData.exercise_id}, date ${entryData.entry_date}, source ${entrySource}. Updating entry ${existingEntryId}.`
      );
      updatedEntry = await _updateExerciseEntryWithClient(
        client,
        existingEntryId,
        userId,
        entryData,
        createdByUserId,
        entrySource,
        // A source_id match is the same provider workout sent again: keep
        // what the user corrected since the last sync.
        {
          returnNullIfMissing: true,
          preserveManualFields: syncDuplicateCheck,
          deferCalorieLinkReapply: options.deferCalorieLinkReapply,
          preserveExistingTelemetryColumns:
            options.preserveExistingTelemetryColumns,
        }
      );
      if (!updatedEntry) {
        // The writer that deleted the row is a delete-then-insert sync, so it
        // may already have committed its own replacement for the same natural
        // key. exercise_entries has no unique constraint to catch a duplicate,
        // so inserting blindly here would store the workout twice. Re-run the
        // same lookup and update that row instead. Once only: a sync that keeps
        // racing falls through to the insert rather than spinning, which leaves
        // a much smaller window than the one this closes.
        const replacementEntryId = await findExistingEntryId();
        log(
          'warn',
          `Exercise entry ${existingEntryId} was deleted by a concurrent writer before it could be updated (user ${userId}, source ${entrySource}, date ${entryData.entry_date}). ${
            replacementEntryId
              ? `Updating the replacement entry ${replacementEntryId} that writer left behind.`
              : 'Inserting a replacement.'
          }`
        );
        if (replacementEntryId) {
          updatedEntry = await _updateExerciseEntryWithClient(
            client,
            replacementEntryId,
            userId,
            entryData,
            createdByUserId,
            entrySource,
            {
              returnNullIfMissing: true,
              preserveManualFields: syncDuplicateCheck,
              deferCalorieLinkReapply: options.deferCalorieLinkReapply,
              preserveExistingTelemetryColumns:
                options.preserveExistingTelemetryColumns,
            }
          );
        }
      }
    }
    if (updatedEntry) {
      newEntryId = updatedEntry.id;
      operation = 'updated';
    } else {
      // No existing entry, create a new one
      // 1. Fetch the exercise details to create the snapshot. The shared
      // advisory lock is held until this transaction ends, so a concurrent
      // change of the exercise's volume counting waits and then reaches this
      // new entry too. It is not a row lock: logging someone else's public or
      // family-shared exercise only needs SELECT access to it.
      await client.query(
        'SELECT pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))',
        [exerciseLockKey(String(entryData.exercise_id))]
      );
      const exerciseSnapshotQuery = await client.query(
        `SELECT name, calories_per_hour, category, source, source_id, force, level, mechanic, equipment, primary_muscles, secondary_muscles, instructions, images, modality, health_activity_type, load_convention, bodyweight_percentage
         FROM exercises WHERE id = $1`,
        [entryData.exercise_id]
      );
      if (exerciseSnapshotQuery.rows.length === 0) {
        throw Object.assign(new Error('Exercise not found.'), {
          status: 404,
        });
      }
      const snapshot = exerciseSnapshotQuery.rows[0];
      // 2. Insert the exercise entry with the snapshot data. A client-provided
      // entry id (a new app adds an exercise mid-workout with its own uuid via
      // create-in-reconcile) is inserted explicitly so the entry keeps its
      // identity across saves; otherwise the column defaults to
      // gen_random_uuid(). The id is appended last to keep the base column
      // list unchanged.
      const entryValues = [
        userId,
        entryData.exercise_id,
        entryData.duration_minutes || 0, // Ensure duration_minutes is not null
        entryData.calories_burned || 0,
        entryData.entry_date,
        entryData.notes,
        entryData.workout_plan_assignment_id || null,
        entryData.image_url || null,
        createdByUserId,
        entryData.exercise_name || snapshot.name, // exercise_name
        snapshot.calories_per_hour,
        snapshot.category,
        entrySource,
        entryData.source_id || snapshot.source_id, // Use entryData.source_id if available (instance ID), fallback to snapshot (def ID)
        snapshot.force,
        snapshot.level,
        snapshot.mechanic,
        snapshot.equipment,
        snapshot.primary_muscles,
        snapshot.secondary_muscles,
        snapshot.instructions,
        snapshot.images,
        entryData.distance ?? null, // Ensure distance is not undefined
        entryData.avg_heart_rate || null, // Ensure avg_heart_rate is not undefined
        exercisePresetEntryId, // New parameter
        entryData.sort_order || 0,
        entryData.steps || null,
        entryData.water_estimated || null,
        entryData.superset_group ?? null,
        entryData.entry_time ?? null,
        snapshot.modality,
        snapshot.load_convention ?? DEFAULT_EXERCISE_LOAD_CONVENTION,
        ...telemetryValuesFrom(entryData),
        entryData.record_timezone ?? null,
        snapshot.health_activity_type ?? null,
        await shoeForNewEntryWithClient(
          client,
          userId,
          entryData,
          snapshot,
          entrySource
        ),
        await bikeForNewEntryWithClient(client, userId, entryData, snapshot),
        snapshot.bodyweight_percentage ?? 100,
      ];
      const hasClientId = entryData.id !== undefined && entryData.id !== null;
      const idColumn = hasClientId ? ', id' : '';
      if (hasClientId) entryValues.push(entryData.id);
      const baseColumns =
        'user_id, exercise_id, duration_minutes, calories_burned, entry_date, notes, ' +
        'workout_plan_assignment_id, image_url, created_by_user_id, ' +
        'exercise_name, calories_per_hour, category, source, source_id, force, level, mechanic, ' +
        'equipment, primary_muscles, secondary_muscles, instructions, images, ' +
        'distance, avg_heart_rate, exercise_preset_entry_id, sort_order, steps, water_estimated, ' +
        'superset_group, entry_time, modality, load_convention';
      const allColumns = `${baseColumns}, ${EXERCISE_ENTRY_TELEMETRY_COLUMNS.join(', ')}, record_timezone, health_activity_type, shoe_id, bike_id, bodyweight_percentage${idColumn}`;
      const placeholders = entryValues
        .map((_, index) => `$${index + 1}`)
        .join(', ');
      const entryResult = await client.query(
        `INSERT INTO exercise_entries (${allColumns})
         VALUES (${placeholders}) RETURNING id`,
        entryValues
      );
      newEntryId = entryResult.rows[0].id;
      if (Array.isArray(entryData.sets) && entryData.sets.length > 0) {
        assertSetWeightSign(entryData.sets, snapshot.modality);
        const setsValues = entryData.sets.map((set) => [
          newEntryId,
          set.set_number,
          set.set_type,
          set.reps,
          set.weight,
          set.duration,
          set.rest_time,
          set.notes,
          set.rpe,
          set.rir ?? null,
          set.side ?? null,
          set.completed_at ?? null,
          set.is_pr ?? false,
          set.distance ?? null,
          set.started_at ?? null,
        ]);
        const setsQuery = format(
          'INSERT INTO exercise_entry_sets (exercise_entry_id, set_number, set_type, reps, weight, duration, rest_time, notes, rpe, rir, side, completed_at, is_pr, distance, started_at) VALUES %L',
          setsValues
        );
        await client.query(setsQuery);
      }
      operation = 'created';
    }
    const entry = await _getExerciseEntryByIdWithClient(client, newEntryId);
    return { entry, operation };
  } catch (error) {
    log(
      'error',
      'Error creating/updating exercise entry with snapshot:',
      error
    );
    throw error;
  }
}
// The raw provider dump that belongs with the entry being written. A caller
// that has one passes it here instead of storing it afterwards, so the pair is
// written in a single transaction: exercise_entry_activity_details resolves its
// parent through an EXISTS subquery in its RLS policy, so an insert against a
// parent that is committed but has since been deleted fails as a row-level
// security violation and the detail is silently lost.
interface ExerciseEntryActivityDetail {
  provider_name: string;
  detail_type: string;
  // Either the object itself or its JSON text; the repository normalises both.
  detail_data: unknown;
  created_by_user_id: string;
  updated_by_user_id: string;
}
/** Some fields of a raw record, for a sync that did not get all of it. */
interface ExerciseEntryActivityDetailPatch {
  provider_name: string;
  detail_type: string;
  fields: Record<string, unknown>;
}
async function createExerciseEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryData: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  entrySource = 'Manual',
  exercisePresetEntryId: string | null = null,
  options: {
    skipDuplicateCheck?: boolean;
    activityDetail?: ExerciseEntryActivityDetail | null;
    /**
     * Used only without `activityDetail`: updates these fields of the stored
     * record and keeps the rest, or stores them alone when there is none.
     */
    activityDetailPatch?: ExerciseEntryActivityDetailPatch;
    preserveExistingTelemetryColumns?: readonly string[];
  } = {}
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const { entry, operation } = await _createExerciseEntryWithClient(
      client,
      userId,
      entryData,
      createdByUserId,
      entrySource,
      exercisePresetEntryId,
      options
    );
    if (options.activityDetail) {
      if (operation === 'updated') {
        await activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient(
          client,
          userId,
          entry.id,
          options.activityDetail.provider_name,
          options.activityDetail.detail_type
        );
      }
      await activityDetailsRepository._createActivityDetailWithClient(client, {
        ...options.activityDetail,
        exercise_entry_id: entry.id,
      });
    } else if (options.activityDetailPatch) {
      const { provider_name, detail_type, fields } =
        options.activityDetailPatch;
      const patched =
        operation === 'updated' &&
        (await activityDetailsRepository._patchActivityDetailWithClient(
          client,
          entry.id,
          provider_name,
          detail_type,
          fields
        ));
      if (!patched && Object.keys(fields).length > 0) {
        await activityDetailsRepository._createActivityDetailWithClient(
          client,
          {
            exercise_entry_id: entry.id,
            provider_name,
            detail_type,
            detail_data: fields,
            created_by_user_id: createdByUserId,
            updated_by_user_id: createdByUserId,
          }
        );
      }
    }
    await client.query('COMMIT');
    return entry;
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      'Error creating/updating exercise entry with snapshot:',
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExerciseEntryById(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    return _getExerciseEntryByIdWithClient(client, id);
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExerciseEntryOwnerId(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const entryResult = await client.query(
      'SELECT user_id FROM exercise_entries WHERE id = $1',
      [id]
    );
    return entryResult.rows[0]?.user_id;
  } finally {
    client.release();
  }
}

/**
 * Whether any diary entry or workout preset exercise, of any user, still
 * points at this image. Read without row-level security so a file only
 * another user's row references is never taken for unused. A failed check
 * counts as referenced: a stray file on disk is better than a lost photo.
 */
async function isExerciseImageReferenced(imageUrl: string): Promise<boolean> {
  try {
    const client = await getSystemClient();
    try {
      const result = await client.query(
        // Case-insensitive, so a differently cased spelling of the same file
        // on a case-insensitive filesystem still counts as a reference.
        `SELECT 1 FROM exercise_entries WHERE lower(image_url) = lower($1)
         UNION ALL
         SELECT 1 FROM workout_preset_exercises WHERE lower(image_url) = lower($1)
         LIMIT 1`,
        [imageUrl]
      );
      return result.rows.length > 0;
    } finally {
      client.release();
    }
  } catch (error) {
    log(
      'warn',
      'Could not check references to an exercise image; keeping it',
      error
    );
    return true;
  }
}

async function updateExerciseEntry(
  id: string,
  userId: string,
  actingUserId: string,
  updateData: Record<string, unknown>,
  // Fields this edit changed on a synced entry, kept on the next re-sync.
  markManualFields: readonly string[] = [],
  resolveUpdate?: ResolveExerciseEntryUpdate
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Pass the caller's source through as-is (possibly undefined). Defaulting
    // to 'manual' here reassigned every provider-synced entry to 'manual' on
    // any diary edit, which silently broke "delete my <provider> data" for that
    // row. _updateExerciseEntryWithClient already falls back to the entry's
    // existing source when this is absent.
    const updatedEntry = await _updateExerciseEntryWithClient(
      client,
      id,
      userId,
      updateData,
      actingUserId,
      typeof updateData.source === 'string' ? updateData.source : undefined,
      { markManualFields, resolveUpdate }
    );
    await client.query('COMMIT');
    return updatedEntry;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
async function updateExerciseEntriesDateByPresetEntryIdWithClient(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presetEntryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updatedByUserId: any
) {
  await client.query(
    `UPDATE exercise_entries
     SET entry_date = $1,
         updated_by_user_id = $2,
         updated_at = now()
     WHERE user_id = $3 AND exercise_preset_entry_id = $4`,
    [entryDate, updatedByUserId, userId, presetEntryId]
  );
}
/**
 * The non-null workout plan assignment id associated with the child
 * exercise_entries of a grouped session, or null when the session is not
 * linked to a workout plan.
 */
async function getWorkoutPlanAssignmentIdByPresetEntryIdWithClient(
  client: PoolClient,
  userId: string,
  presetEntryId: string
): Promise<number | null> {
  interface AssignmentRow {
    workout_plan_assignment_id: number;
  }
  const result = await client.query<AssignmentRow>(
    `SELECT DISTINCT workout_plan_assignment_id
       FROM exercise_entries
      WHERE user_id = $1
        AND exercise_preset_entry_id = $2
        AND workout_plan_assignment_id IS NOT NULL`,
    [userId, presetEntryId]
  );

  return result.rows[0]?.workout_plan_assignment_id ?? null;
}
async function deleteExerciseEntriesByPresetEntryIdWithClient(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presetEntryId: any
) {
  await clearCalorieLinksForPresetEntryWithClient(
    client,
    userId,
    presetEntryId
  );
  await client.query(
    `DELETE FROM exercise_entries
     WHERE user_id = $1 AND exercise_preset_entry_id = $2`,
    [userId, presetEntryId]
  );
}
async function _deleteExerciseEntryWithClient(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  id: any
) {
  await lockCalorieLinkParticipantsWithClient(client, userId, [id]);
  await clearCalorieLinkOfEntryWithClient(client, userId, id);
  const result = await client.query(
    'DELETE FROM exercise_entries WHERE id = $1 AND user_id = $2 RETURNING id',
    [id, userId]
  );
  return result.rowCount > 0;
}

// Reconcile exercise_entry_sets rows against an incoming payload,
// preserving existing set IDs so clients can key UI state off them.
// Callers must guarantee that exerciseEntryId belongs to the current RLS user.
async function _reconcileExerciseEntrySetsWithClient(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseEntryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sets: any
) {
  const incoming = Array.isArray(sets) ? sets : [];
  const modalityResult = await client.query(
    'SELECT modality FROM exercise_entries WHERE id = $1',
    [exerciseEntryId]
  );
  assertSetWeightSign(incoming, modalityResult.rows[0]?.modality ?? null);

  const existingResult = await client.query(
    'SELECT id FROM exercise_entry_sets WHERE exercise_entry_id = $1',
    [exerciseEntryId]
  );
  const existingIds = new Set(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    existingResult.rows.map((row: any) => row.id)
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inserts: any[] = [];
  const referencedIds = new Set();

  for (const set of incoming) {
    if (set.id !== undefined && set.id !== null) {
      const numericId =
        typeof set.id === 'number' ? set.id : Number.parseInt(set.id, 10);
      if (!Number.isFinite(numericId) || !existingIds.has(numericId)) {
        log(
          'warn',
          `Rejected set reconcile: set id ${set.id} not found on exercise entry ${exerciseEntryId}`
        );
        const error = new Error('Set does not belong to this exercise entry.');
        // @ts-expect-error TS(2339): Property 'status' does not exist on type 'Error'.
        error.status = 400;
        throw error;
      }
      referencedIds.add(numericId);
      updates.push({ ...set, id: numericId });
    } else {
      inserts.push(set);
    }
  }

  const idsToDelete = [...existingIds].filter((id) => !referencedIds.has(id));

  if (idsToDelete.length > 0) {
    await client.query(
      'DELETE FROM exercise_entry_sets WHERE id = ANY($1::int[]) AND exercise_entry_id = $2',
      [idsToDelete, exerciseEntryId]
    );
  }

  for (const set of updates) {
    await client.query(
      `UPDATE exercise_entry_sets
       SET set_number = $1,
           set_type = $2,
           reps = $3,
           weight = $4,
           duration = $5,
           rest_time = $6,
           notes = $7,
           rpe = $8,
           completed_at = $9,
           is_pr = $10,
           distance = $11,
           rir = $12,
           side = CASE WHEN $18::boolean THEN $13 ELSE side END,
           started_at = CASE WHEN $16::boolean THEN $17::timestamptz ELSE started_at END
       WHERE id = $14 AND exercise_entry_id = $15`,
      [
        set.set_number,
        set.set_type ?? null,
        set.reps ?? null,
        set.weight ?? null,
        set.duration ?? null,
        set.rest_time ?? null,
        set.notes ?? null,
        set.rpe ?? null,
        set.completed_at ?? null,
        set.is_pr ?? false,
        set.distance ?? null,
        set.rir ?? null,
        set.side ?? null,
        set.id,
        exerciseEntryId,
        // Omitted keeps the stored start; null clears it (#2840).
        set.started_at !== undefined,
        set.started_at ?? null,
        // Omitted keeps the stored side; null means both sides.
        set.side !== undefined,
      ]
    );
  }

  if (inserts.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const setsValues = inserts.map((set: any) => [
      exerciseEntryId,
      set.set_number,
      set.set_type ?? null,
      set.reps ?? null,
      set.weight ?? null,
      set.duration ?? null,
      set.rest_time ?? null,
      set.notes ?? null,
      set.rpe ?? null,
      set.rir ?? null,
      set.side ?? null,
      set.completed_at ?? null,
      set.is_pr ?? false,
      set.distance ?? null,
      set.started_at ?? null,
    ]);
    const setsQuery = format(
      'INSERT INTO exercise_entry_sets (exercise_entry_id, set_number, set_type, reps, weight, duration, rest_time, notes, rpe, rir, side, completed_at, is_pr, distance, started_at) VALUES %L',
      setsValues
    );
    await client.query(setsQuery);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteExerciseEntry(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    await lockCalorieLinkParticipantsWithClient(client, userId, [id]);
    await clearCalorieLinkOfEntryWithClient(client, userId, id);
    const result = await client.query(
      'DELETE FROM exercise_entries WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    await client.query('COMMIT');
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
/**
 * Row shape of the preset SELECT in the V1 diary path, taken from the shared
 * database schema so the columns stay in sync with it (#1995 phase 1). The
 * lifecycle columns must ride along so the status can be derived from the
 * same rows that define it.
 */
type DiaryPresetEntryRow = Pick<
  ExercisePresetEntries,
  | 'id'
  | 'workout_preset_id'
  | 'name'
  | 'description'
  | 'notes'
  | 'location'
  | 'created_at'
  | 'entry_date'
  | 'source'
  | 'finished_at'
  | 'revision'
>;

/**
 * Session child fields the status derivation reads on the V1 diary path. The
 * children are loosely shaped legacy rows; only the fields the derivation
 * touches are declared.
 */
interface DiaryPresetChildExercise {
  workout_plan_assignment_id?: string | null;
  sets?: WorkoutSessionStatusSet[] | null;
}

async function getExerciseEntriesByDate(userId: any, selectedDate: any) {
  const client = await getClient(userId);
  try {
    // 1. Fetch all exercise preset entries for the given date and user
    const presetEntriesResult = await client.query(
      `SELECT id, workout_preset_id, name, description, notes, created_at, source, location,
              entry_date, finished_at, revision
       FROM exercise_preset_entries
       WHERE user_id = $1 AND entry_date = $2
       ORDER BY created_at ASC`,
      [userId, selectedDate]
    );
    const presetEntries = presetEntriesResult.rows;
    // 2. Fetch all individual exercise entries for the given date and user
    const individualEntriesResult = await client.query(
      `SELECT
         ee.*,
         COALESCE(
           (SELECT json_agg(set_data ORDER BY set_data.set_number)
            FROM (
              SELECT ees.id, ees.set_number, ees.set_type, ees.reps, ees.weight, ees.duration, ees.rest_time, ees.notes, ees.rpe, ees.rir, ees.side, to_char(ees.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at, to_char(ees.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at, ees.is_pr, ees.distance
              FROM exercise_entry_sets ees
              WHERE ees.exercise_entry_id = ee.id
            ) AS set_data
           ), '[]'::json
          ) AS sets,
          ee.distance,
          ee.avg_heart_rate
        FROM exercise_entries ee
        WHERE ee.user_id = $1 AND ee.entry_date = $2
        ORDER BY ee.sort_order ASC, ee.created_at ASC`,
      [userId, selectedDate]
    );
    const allExerciseEntries = individualEntriesResult.rows;
    // Map to store grouped exercises
    const groupedEntries = new Map();
    // Initialize grouped entries with preset entries
    presetEntries.forEach((preset: DiaryPresetEntryRow) => {
      groupedEntries.set(preset.id, {
        type: 'preset',
        id: preset.id,
        workout_preset_id: preset.workout_preset_id,
        name: preset.name,
        description: preset.description,
        notes: preset.notes,
        location: preset.location ?? null,
        created_at: preset.created_at,
        entry_date: preset.entry_date,
        source: preset.source,
        finished_at: preset.finished_at,
        revision: preset.revision,
        exercises: [], // This will hold the individual exercise entries
        total_duration_minutes: 0, // Initialize total duration for the preset
      });
    });
    // Batched lookup of activity details for every entry/preset on this day in one
    // query, instead of one query per entry. Raw provider sync dumps (Garmin's
    // full_activity_data/full_workout_data) come back with detail_data stripped —
    // the diary only needs to know a raw dump exists (to offer it as an on-demand
    // reference), not ship it inline; calculations must use the relational columns.
    const {
      byEntryId: activityDetailsByEntryId,
      byPresetEntryId: activityDetailsByPresetId,
    } =
      await activityDetailsRepository.getActivityDetailsSummaryForEntriesAndPresets(
        userId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        allExerciseEntries.map((row: any) => row.id),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        presetEntries.map((preset: any) => preset.id)
      );

    // Process individual exercise entries
    const entriesWithDetails =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      allExerciseEntries.map((row: any) => {
        const activityDetails = activityDetailsByEntryId.get(row.id) || [];

        const {
          exercise_name,
          category,
          modality,
          load_convention,
          bodyweight_percentage,
          calories_per_hour,
          source,
          source_id,
          force,
          level,
          mechanic,
          equipment,
          primary_muscles,
          secondary_muscles,
          instructions,
          images,
          ...entryData
        } = row;

        return {
          ...entryData,
          image_url: row.image_url,
          name: exercise_name,
          exercise_snapshot: {
            // Renamed from 'exercises' to 'exercise_snapshot' to avoid confusion with the grouping
            id: entryData.exercise_id, // Add the exercise_id here
            name: exercise_name,
            category: category,
            modality: modality,
            load_convention: load_convention,
            bodyweight_percentage: bodyweight_percentage,
            calories_per_hour: calories_per_hour,
            source: source,
            source_id: source_id,
            force: force,
            level: level,
            mechanic: mechanic,
            equipment: equipment,
            primary_muscles: primary_muscles,
            secondary_muscles: secondary_muscles,
            instructions: instructions,
            images: images,
          },
          activity_details: activityDetails,
        };
      });
    // Group exercises under their respective preset entries or as individual entries
    const finalEntriesMap = new Map(); // Use a Map to ensure unique top-level entries
    // Process individual exercise entries first, associating them with presets
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    entriesWithDetails.forEach((entry: any) => {
      if (
        entry.exercise_preset_entry_id &&
        groupedEntries.has(entry.exercise_preset_entry_id)
      ) {
        const preset = groupedEntries.get(entry.exercise_preset_entry_id);
        preset.exercises.push(entry);
        preset.exercises.sort(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (a: any, b: any) =>
            (a.sort_order || 0) - (b.sort_order || 0) ||
            // @ts-expect-error TS(2362): The left-hand side of an arithmetic operation must... Remove this comment to see the full error message
            new Date(a.created_at) - new Date(b.created_at)
        ); // Ensure sub-exercises are sorted
        preset.total_duration_minutes += entry.duration_minutes || 0; // Sum duration for the preset
      } else {
        // Add individual exercises that are not part of any preset
        finalEntriesMap.set(entry.id, {
          type: 'individual',
          ...entry,
        });
      }
    });
    // Now add the preset entries (which now contain their associated exercises) to the final list
    for (const preset of groupedEntries.values()) {
      preset.activity_details = activityDetailsByPresetId.get(preset.id) || [];
      // #1995 phase 1 lifecycle: derive the session status from the same rows
      // that define it. Never stored, so it can never drift from the data.
      const finishedAt =
        preset.finished_at instanceof Date
          ? preset.finished_at.toISOString()
          : preset.finished_at
            ? String(preset.finished_at)
            : null;
      preset.finished_at = finishedAt;
      preset.revision = Number(preset.revision ?? 1);
      preset.status = deriveWorkoutSessionStatus({
        source: preset.source,
        finishedAt,
        hasPlanAssignment: (preset.exercises || []).some(
          (exercise: DiaryPresetChildExercise) =>
            (exercise.workout_plan_assignment_id ?? null) !== null
        ),
        sets: (preset.exercises || []).flatMap(
          (exercise: DiaryPresetChildExercise) => exercise.sets || []
        ),
      });
      finalEntriesMap.set(preset.id, preset); // Add preset to map, overwriting if already present (shouldn't happen for presets)
    }
    const finalEntries = Array.from(finalEntriesMap.values()); // Convert map values to an array

    const getEntryTime = (entry: any) => {
      if (entry.type === 'individual') {
        return entry.entry_time || null;
      }
      if (entry.type === 'preset') {
        return earliestEntryTime(entry.exercises || []);
      }
      return null;
    };

    // Entries with a time sort chronologically first; the rest keep the old
    // sort_order + created_at ordering
    finalEntries.sort(
      (a, b) =>
        compareByEntryTime(getEntryTime(a), getEntryTime(b)) ||
        (a.sort_order || 0) - (b.sort_order || 0) ||
        // @ts-expect-error TS(2362): Date arithmetic
        new Date(a.created_at) - new Date(b.created_at)
    );
    log(
      'debug',
      `getExerciseEntriesByDate: Returning grouped entries for user ${userId} on ${selectedDate}:`,
      finalEntries
    );
    return finalEntries;
  } finally {
    client.release();
  }
}

/**
 * Progress rows for the reports dashboard. `has_telemetry` says whether the
 * web activity card has something to draw: a route, laps or time in zone.
 * Summary columns (average heart rate, speed, ...) do not count, since a card
 * with only those is empty, and the source is never consulted, so any
 * provider or phone-recorded run that stores these rows gets a card.
 */
async function getExerciseProgressData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
         ee.id AS exercise_entry_id,
         ee.entry_date,
         ee.duration_minutes,
         ee.calories_burned,
         ee.notes,
         ee.image_url,
         ee.distance,
         ee.avg_heart_rate,
         ee.source AS provider_name,
         ee.exercise_preset_entry_id,
         epe.name AS exercise_preset_entry_name,
         epe.workout_format,
         ee.modality AS entry_modality,
         ee.exercise_name,
         e.category,
         COALESCE(ee.modality, e.modality) AS modality,
         ee.load_convention,
         ee.bodyweight_percentage::float8 AS bodyweight_percentage,
         -- Body weight that day, for a bodyweight exercise's load
         -- (effectiveLoadKg in @workspace/shared).
         bw.weight::float8 AS body_weight_kg,
         (
           EXISTS (
             SELECT 1 FROM exercise_entry_gps_points eegp
              WHERE eegp.exercise_entry_id = ee.id
           )
           OR EXISTS (
             SELECT 1 FROM exercise_entry_laps eel
              WHERE eel.exercise_entry_id = ee.id
           )
           OR EXISTS (
             SELECT 1 FROM exercise_entry_hr_zones eez
              WHERE eez.exercise_entry_id = ee.id
           )
         ) AS has_telemetry,
         COALESCE(
           (SELECT json_agg(set_data ORDER BY set_data.set_number)
            FROM (
              SELECT ees.id, ees.set_number, ees.set_type, ees.reps, ees.weight, ees.duration, ees.rest_time, ees.notes, ees.rpe, ees.rir, ees.side, to_char(ees.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at, to_char(ees.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at, ees.is_pr, ees.distance
              FROM exercise_entry_sets ees
              WHERE ees.exercise_entry_id = ee.id
            ) AS set_data
           ), '[]'::json
         ) AS sets,
         -- What the shared isPlannedEntryRow needs, so a prefilled plan row
         -- nobody started counts as nothing on the trend charts.
         -- COALESCE: created_at is nullable, and the schema wants a boolean.
         ${plannedEntryEditedSql('ee')} AS edited,
         CASE WHEN epe.id IS NULL THEN NULL ELSE ${plannedSessionJsonSql('epe', 'ee')} END AS session
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe ON epe.id = ee.exercise_preset_entry_id
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       ${bodyWeightJoinSql('ee')}
       WHERE ee.user_id = $1
         AND ee.exercise_id = $2
         AND ee.entry_date BETWEEN $3 AND $4
       ORDER BY ee.entry_date ASC`,
      [userId, exerciseId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExerciseHistory(userId: any, exerciseId: any, limit = 5) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
         ee.entry_date,
         ee.duration_minutes,
         ee.calories_burned,
         ee.notes,
         ee.image_url,
         ee.distance,
         ee.avg_heart_rate,
         COALESCE(
           (SELECT json_agg(set_data ORDER BY set_data.set_number)
            FROM (
              SELECT ees.id, ees.set_number, ees.set_type, ees.reps, ees.weight, ees.duration, ees.rest_time, ees.notes, ees.rpe, ees.rir, ees.side, to_char(ees.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at, to_char(ees.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at, ees.is_pr, ees.distance
              FROM exercise_entry_sets ees
              WHERE ees.exercise_entry_id = ee.id
            ) AS set_data
           ), '[]'::json
         ) AS sets
       FROM exercise_entries ee
       WHERE ee.user_id = $1
         AND ee.exercise_id = $2
       ORDER BY ee.entry_date DESC, ee.created_at DESC
       LIMIT $3`,
      [userId, exerciseId, limit]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getBestSetForExercise(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any,
  excludePresetEntryId: string | null = null
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ee.entry_date::TEXT AS entry_date, ees.weight, ees.reps, ees.set_number
         FROM exercise_entries ee
         JOIN exercise_entry_sets ees ON ees.exercise_entry_id = ee.id
         -- LEFT JOIN: ad-hoc and imported entries have no session and count
         -- as standard work.
         LEFT JOIN exercise_preset_entries epe ON epe.id = ee.exercise_preset_entry_id
        WHERE ee.user_id = $1
          AND ee.exercise_id = $2
          -- A bodyweight set with no weight is body weight alone: it ranks
          -- as +0 so a plain pull-up can still hold the rep record.
          AND (ees.weight IS NOT NULL OR ee.modality = 'bodyweight_reps')
          AND (ees.set_type IS NULL OR regexp_replace(LOWER(ees.set_type), '[^a-z0-9]', '', 'g') NOT LIKE 'warmup%')
          AND COALESCE(epe.workout_format, 'standard') = 'standard'
          AND ($3::uuid IS NULL OR ee.exercise_preset_entry_id IS DISTINCT FROM $3)
        ORDER BY COALESCE(ees.weight, 0) DESC,
                 ees.reps DESC NULLS LAST,
                 ees.distance DESC NULLS LAST,
                 ees.duration DESC NULLS LAST,
                 ee.entry_date DESC,
                 ee.created_at DESC,
                 ees.set_number DESC,
                 ees.id DESC
        LIMIT 1`,
      [userId, exerciseId, excludePresetEntryId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}
async function getLastSetForExercise(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any,
  excludePresetEntryId: string | null = null
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ee.entry_date::TEXT AS entry_date, ees.weight, ees.reps, ees.set_number
         FROM exercise_entries ee
         JOIN exercise_entry_sets ees ON ees.exercise_entry_id = ee.id
        WHERE ee.user_id = $1
          AND ee.exercise_id = $2
          AND (ees.weight IS NOT NULL OR ees.reps IS NOT NULL)
          AND ($3::uuid IS NULL OR ee.exercise_preset_entry_id IS DISTINCT FROM $3)
        ORDER BY ee.entry_date DESC,
                 ee.created_at DESC,
                 ees.set_number DESC,
                 ees.id DESC
        LIMIT 1`,
      [userId, exerciseId, excludePresetEntryId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}
export interface RecentSessionRow {
  entry_date: string;
  sets:
    | {
        id: string;
        set_number: number;
        set_type: string | null;
        weight: number | null;
        reps: number | null;
        duration: number | null;
        distance: number | null;
      }[]
    | null;
}
async function getRecentSessionsForExercise(
  userId: string,
  exerciseId: string,
  excludePresetEntryId: string | null = null,
  limit = 3,
  presetId: number | null = null
): Promise<RecentSessionRow[]> {
  const client = await getClient(userId);
  try {
    // Preset scoping must not leave a brand-new preset with an empty history
    // card: when the preset itself has no qualifying sessions yet, fall back to
    // the exercise's global recent sessions so the in-progress view still has
    // something to compare against (issue: presetId-scoped stats returned []
    // for a fresh preset while lastSet/global stats were populated).
    //
    // The scope decision runs in the SAME statement as the select (via a CTE)
    // so a preset session committing concurrently cannot race the probe: the
    // probe and the main query read a single snapshot. The probe applies the
    // same excludePresetEntryId exclusion as the main query, so today's
    // in-progress session cannot keep preset scoping active when it is the
    // preset's only qualifying history.
    const result = await client.query(
      `WITH scoped_preset AS (
         SELECT CASE
           WHEN $5::integer IS NULL THEN NULL
           WHEN EXISTS (
             SELECT 1
               FROM exercise_entries ee
               JOIN exercise_preset_entries epe ON epe.id = ee.exercise_preset_entry_id
              WHERE ee.user_id = $1
                AND ee.exercise_id = $2
                AND epe.workout_preset_id = $5::integer
                AND ($3::uuid IS NULL OR ee.exercise_preset_entry_id IS DISTINCT FROM $3::uuid)
                AND EXISTS (
                  SELECT 1 FROM exercise_entry_sets ees
                   WHERE ees.exercise_entry_id = ee.id
                     AND (ees.weight IS NOT NULL OR ees.reps IS NOT NULL OR ees.duration IS NOT NULL OR ees.distance IS NOT NULL)
                )
           ) THEN $5::integer
           ELSE NULL
         END AS preset_id
       )
       SELECT
         ee.entry_date::TEXT AS entry_date,
         (SELECT json_agg(set_data ORDER BY set_data.set_number, set_data.id)
            FROM (
              SELECT ees.id, ees.set_number, ees.set_type, ees.weight, ees.reps, ees.duration, ees.distance
                FROM exercise_entry_sets ees
               WHERE ees.exercise_entry_id = ee.id
                 AND (ees.weight IS NOT NULL OR ees.reps IS NOT NULL OR ees.duration IS NOT NULL OR ees.distance IS NOT NULL)
            ) AS set_data
         ) AS sets
       FROM exercise_entries ee
       CROSS JOIN scoped_preset sp
       WHERE ee.user_id = $1
         AND ee.exercise_id = $2
         AND ($3::uuid IS NULL OR ee.exercise_preset_entry_id IS DISTINCT FROM $3::uuid)
         AND (
           $5::integer IS NULL
           OR sp.preset_id IS NULL
           OR EXISTS (
             SELECT 1 FROM exercise_preset_entries epe
              WHERE epe.id = ee.exercise_preset_entry_id
                AND epe.workout_preset_id = sp.preset_id
           )
         )
         AND EXISTS (
           SELECT 1 FROM exercise_entry_sets ees
            WHERE ees.exercise_entry_id = ee.id
              AND (ees.weight IS NOT NULL OR ees.reps IS NOT NULL OR ees.duration IS NOT NULL OR ees.distance IS NOT NULL)
         )
       ORDER BY ee.entry_date DESC, ee.created_at DESC, ee.id DESC
       LIMIT $4`,
      [userId, exerciseId, excludePresetEntryId, limit, presetId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function deleteExerciseEntriesByEntrySourceAndDateWithClient(
  client: PoolClient,
  userId: string,
  startDate: string,
  endDate: string,
  entrySource: string,
  excludedExerciseName?: string,
  // source_ids present in the payload that triggered this cleanup. Those rows
  // are about to be updated in place by the dedupe in
  // _createExerciseEntryWithClient, which merges over the existing row and so
  // keeps the telemetry columns the payload omits. Deleting them first would
  // instead cascade away exercise_entry_gps_points / _laps / _hr_zones and
  // re-insert a summary, silently dropping a workout's route and heart rate on
  // the next sync that re-sends it without telemetry — which is exactly what
  // the enriched-session reuse cache makes every sync do once a session has
  // been collected once (#2191, #2300).
  //
  keepSourceIds?: string[],
  // Name of a per-day summary entry to keep (#3620). A row is kept only when it
  // has the summary's shape: no source_id, zero duration, not part of a preset,
  // and its library exercise has this name (or, once the library exercise was
  // deleted and exercise_id set to NULL, its snapshot name does). These are the
  // predicates upsertExerciseEntryData uses to find the summary again. Unset
  // keeps nothing extra.
  keepDailySummaryName?: string,
  // Entry ids to keep whatever their source_id (#3467). A sync that cleans up
  // after writing (Garmin) passes the rows it just wrote or updated, so a row
  // without a source_id, inserted moments ago, is not swept away with the
  // stale ones. Unset keeps nothing extra.
  keepEntryIds?: string[]
) {
  await acquireExerciseEntrySyncLockWithClient(client, userId, entrySource);
  // Only added when a summary name is given, so every other caller sends
  // exactly the query and parameters it always did.
  const keepDailySummarySql =
    keepDailySummaryName === undefined
      ? ''
      : `
       AND NOT (
         $7::text IS NOT NULL
         AND source_id IS NULL
         AND duration_minutes = 0
         AND exercise_preset_entry_id IS NULL
         AND (
           EXISTS (
             SELECT 1
             FROM exercises e
             WHERE e.id = exercise_entries.exercise_id
               AND e.name = $7
           )
           OR (
             exercise_id IS NULL
             AND COALESCE(exercise_name = $7, FALSE)
           )
         )
       )`;
  // Same rule: only added when entry ids are given. Its parameter follows
  // whichever of the parameters above are present.
  const keepEntryIdsParam = keepDailySummaryName === undefined ? 7 : 8;
  const keepEntryIdsSql =
    keepEntryIds === undefined
      ? ''
      : `
       AND NOT (id = ANY($${keepEntryIdsParam}::uuid[]))`;
  // Get IDs of exercise entries to be deleted
  const readCleanupCandidates = () =>
    client.query<{ id: string }>(
      `SELECT id FROM exercise_entries
     WHERE user_id = $1
       AND entry_date BETWEEN $2 AND $3
       AND source = $4
       AND (
         $5::text IS NULL
         OR NOT EXISTS (
           SELECT 1
           FROM exercises e
           WHERE e.id = exercise_entries.exercise_id
             AND e.name = $5
         )
       )
       AND (
         $6::text[] IS NULL
         OR source_id IS NULL
         OR NOT (source_id = ANY($6::text[]))
       )${keepDailySummarySql}${keepEntryIdsSql}`,
      [
        userId,
        startDate,
        endDate,
        entrySource,
        excludedExerciseName ?? null,
        keepSourceIds && keepSourceIds.length > 0 ? keepSourceIds : null,
        ...(keepDailySummaryName === undefined ? [] : [keepDailySummaryName]),
        ...(keepEntryIds === undefined ? [] : [keepEntryIds]),
      ]
    );
  const entryIdsResult = await readCleanupCandidates();
  const entryIds = entryIdsResult.rows.map((row) => row.id);
  if (entryIds.length > 0) {
    // A resync deletes the synced side in bulk. Clear the link first so the
    // logged workout that stays behind counts its own estimate again.
    await lockCalorieLinkParticipantsWithClient(client, userId, entryIds);
    await clearCalorieLinksOfEntriesWithClient(client, userId, entryIds);
    // Delete associated activity details
    await client.query(
      'DELETE FROM exercise_entry_activity_details WHERE exercise_entry_id = ANY($1::uuid[])',
      [entryIds]
    );
    log(
      'info',
      `[exerciseEntry] Deleted activity details for ${entryIds.length} exercise entries.`
    );
    // Delete associated sets
    await client.query(
      'DELETE FROM exercise_entry_sets WHERE exercise_entry_id = ANY($1::uuid[])',
      [entryIds]
    );
    log(
      'info',
      `[exerciseEntry] Deleted sets for ${entryIds.length} exercise entries.`
    );
    // Delete the exercise entries themselves
    const result = await client.query(
      'DELETE FROM exercise_entries WHERE id = ANY($1::uuid[])',
      [entryIds]
    );
    log(
      'info',
      `[exerciseEntry] Deleted ${result.rowCount} exercise entries with source '${entrySource}' for user ${userId} from ${startDate} to ${endDate}.`
    );
    return result.rowCount;
  }
  log(
    'info',
    `[exerciseEntry] No exercise entries with source '${entrySource}' found for user ${userId} from ${startDate} to ${endDate}.`
  );
  return 0;
}

async function deleteExerciseEntriesByEntrySourceAndDate(
  userId: string,
  startDate: string,
  endDate: string,
  entrySource: string,
  excludedExerciseName?: string,
  keepSourceIds?: string[],
  keepDailySummaryName?: string
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const deletedCount =
      await deleteExerciseEntriesByEntrySourceAndDateWithClient(
        client,
        userId,
        startDate,
        endDate,
        entrySource,
        excludedExerciseName,
        keepSourceIds,
        keepDailySummaryName
      );
    await client.query('COMMIT');
    return deletedCount;
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error deleting exercise entries by source and date: ${error instanceof Error ? error.message : String(error)}`,
      { userId, startDate, endDate, entrySource, error }
    );
    throw error;
  } finally {
    client.release();
  }
}
// Per-day exercise totals over a date range. Backs the chatbot
// sparky_get_daily_exercise_totals and sparky_get_daily_report tools.
// `entry_count` counts workout sessions (countedSessionsSql); a device's daily
// "Active Calories" row is not one, but the day keeps its row so its calories
// stay visible. Duration, distance and steps leave out a logged entry whose
// linked synced partner has that value (coveredByLinkedSyncSql). SUM over the
// integer `steps` column is a bigint, which node-pg returns as a string, so it
// is cast; the numeric sums already parse to numbers (db/poolManager.ts).
async function getDailyExerciseTotalsRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH sessions AS (${countedSessionsSql(
        'e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3'
      )})
       , session_days AS (
         SELECT entry_date, COUNT(*)::int AS sessions FROM sessions GROUP BY entry_date
       )
       SELECT ee.entry_date,
              COALESCE(MAX(sd.sessions), 0)::int AS entry_count,
              SUM(CASE WHEN ${coveredByLinkedSyncSql('ee', 'duration_minutes')} THEN 0
                       ELSE COALESCE(ee.duration_minutes, 0) END) AS duration_minutes,
              SUM(COALESCE(ee.calories_applied, ee.calories_burned, 0)) AS calories_burned,
              SUM(CASE WHEN ${coveredByLinkedSyncSql('ee', 'distance')} THEN 0
                       ELSE COALESCE(ee.distance, 0) END) AS distance,
              SUM(CASE WHEN ${coveredByLinkedSyncSql('ee', 'steps')} THEN 0
                       ELSE COALESCE(ee.steps, 0) END)::float8 AS steps
       FROM exercise_entries ee
       LEFT JOIN session_days sd ON sd.entry_date = ee.entry_date
       WHERE ee.user_id = $1 AND ee.entry_date BETWEEN $2 AND $3
       GROUP BY ee.entry_date
       ORDER BY ee.entry_date ASC`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * Days with at least one logged workout in [startDate, endDate], with the
 * entry count — the Reports workout heatmap's source (#2461). Device
 * "Active Calories" summary rows are not workouts, matching the exercise
 * dashboard's own filter; `IS DISTINCT FROM` keeps null-named rows counted.
 */
async function getWorkoutDayCounts(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{ date: string; count: number }[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS date,
              COUNT(*)::int AS count
       FROM exercise_entries
       WHERE user_id = $1
         AND entry_date BETWEEN $2 AND $3
         AND exercise_name IS DISTINCT FROM 'Active Calories'
       GROUP BY entry_date
       ORDER BY entry_date ASC`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

export interface DailyExerciseCalorieSplit {
  entry_date: string;
  active_calories: number;
  other_calories: number;
  activity_steps: number;
}

/**
 * Per-day active / logged / step splits for a whole range, in one query.
 *
 * This is the ranged equivalent of walking `getExerciseEntriesByDateV2`'s session tree
 * through `extractExerciseStats`. The tree exists for the Diary's UI; the calorie balance
 * only ever reduces it to these three sums, and both individual entries and preset
 * children live in this one table, so a GROUP BY reproduces it exactly.
 *
 * Two predicates carry the whole correctness of #2094:
 *
 *  - `IS DISTINCT FROM`, never `<>`. `exercise_name` is nullable, and `<>` yields NULL for
 *    a null-named row, so its calories would land in neither bucket and silently vanish --
 *    the same class of undercount this fix exists to remove.
 *  - `exercise_preset_entry_id IS NULL` on the active bucket, because `extractExerciseStats`
 *    folds every preset child into the logged arm regardless of its name. Without it, an
 *    "Active Calories" row inside a preset would be classified one way by the Diary and
 *    another way here.
 *
 * Deliberately not `getDailyExerciseTotalsRange`: that cannot separate the device summary
 * row from logged workouts, which is precisely the discrimination this needs.
 */
async function getDailyExerciseCalorieSplitRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<DailyExerciseCalorieSplit[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date,
              COALESCE(SUM(COALESCE(calories_applied, calories_burned)) FILTER (
                WHERE exercise_name = 'Active Calories'
                  AND exercise_preset_entry_id IS NULL), 0)::float8 AS active_calories,
              COALESCE(SUM(COALESCE(calories_applied, calories_burned)) FILTER (
                WHERE exercise_name IS DISTINCT FROM 'Active Calories'
                   OR exercise_preset_entry_id IS NOT NULL), 0)::float8 AS other_calories,
              COALESCE(SUM(steps), 0)::int AS activity_steps
       FROM exercise_entries
       WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
       GROUP BY entry_date
       ORDER BY entry_date ASC`,
      [userId, startDate, endDate]
    );
    return result.rows as DailyExerciseCalorieSplit[];
  } finally {
    client.release();
  }
}

/** One exercise entry row per logged workout, used to deduplicate ranged burns. */
export interface ExerciseCalorieEntryRow {
  id: string;
  entry_date: string;
  entry_time: string | null;
  duration_minutes: number | null;
  calories_burned: number;
  calories_applied: number | null;
  source: string | null;
  exercise_name: string | null;
  category: string | null;
  exercise_preset_entry_id: string | null;
  steps: number;
}

/**
 * Raw rows behind `getDailyExerciseCalorieSplitRange`, for the opt-in
 * calorie-burn deduplication modes (#2613). Kept separate so the default
 * `off` path stays a single grouped query.
 */
async function getExerciseCalorieEntryRowsRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<ExerciseCalorieEntryRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH ranked AS (
         SELECT id,
                TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date,
                entry_time::text AS entry_time,
                duration_minutes::float8 AS duration_minutes,
                COALESCE(calories_burned, 0)::float8 AS calories_burned,
                calories_applied::float8 AS calories_applied,
                source,
                exercise_name,
                category,
                exercise_preset_entry_id,
                COALESCE(steps, 0)::int AS steps,
                ROW_NUMBER() OVER (
                  PARTITION BY entry_date ORDER BY created_at ASC, id ASC
                ) AS rn,
                COUNT(*) OVER (PARTITION BY entry_date) AS day_entry_count
         FROM exercise_entries
         WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
       )
       SELECT id, entry_date, entry_time, duration_minutes, calories_burned,
              calories_applied, source, exercise_name, category,
              exercise_preset_entry_id, steps, day_entry_count
       FROM ranked
       WHERE rn <= $4
       ORDER BY entry_date ASC, rn ASC`,
      [userId, startDate, endDate, CALORIE_BURN_DEDUP_MAX_ENTRIES_PER_DAY]
    );
    const rows = result.rows as Array<
      ExerciseCalorieEntryRow & { day_entry_count?: number | string }
    >;
    const overflow = rows.find(
      (row) =>
        Number(row.day_entry_count ?? 0) >
        CALORIE_BURN_DEDUP_MAX_ENTRIES_PER_DAY
    );
    if (overflow) {
      throw Object.assign(
        new Error(
          `Calorie-burn deduplication supports at most ${CALORIE_BURN_DEDUP_MAX_ENTRIES_PER_DAY} exercise entries per day; ${overflow.entry_date} has ${overflow.day_entry_count}.`
        ),
        { status: 400 }
      );
    }
    return rows.map(({ day_entry_count: _dayEntryCount, ...row }) => row);
  } finally {
    client.release();
  }
}

// Entry-level diary rows for a date range, plus all their sets, with catalog
// name/category. Backs the chatbot sparky_get_exercise_diary tool.
async function getExerciseDiaryRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const entriesResult = await client.query(
      `SELECT ee.*, e.name AS exercise_name_from_catalog, e.category AS exercise_category_from_catalog
       FROM exercise_entries ee
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       WHERE ee.user_id = $1 AND ee.entry_date BETWEEN $2 AND $3
       ORDER BY ee.entry_date ASC, ee.created_at ASC`,
      [userId, startDate, endDate]
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entryIds = entriesResult.rows.map((row: any) => row.id);
    let sets: Record<string, unknown>[] = [];
    if (entryIds.length > 0) {
      const setsResult = await client.query(
        `SELECT * FROM exercise_entry_sets
         WHERE exercise_entry_id = ANY($1)
         ORDER BY exercise_entry_id, set_number ASC`,
        [entryIds]
      );
      sets = setsResult.rows;
    }
    return { entries: entriesResult.rows, sets };
  } finally {
    client.release();
  }
}

export interface ExerciseDiarySession {
  id: string;
  name: string | null;
  notes: string | null;
  location: string | null;
}

export interface ExerciseDiaryScore {
  exercise_entry_id: string | null;
  exercise_preset_entry_id: string | null;
  detail_type: string;
  detail_data: unknown;
}

// One page of a date range's exercise entries, with catalog name/category,
// the sets of those entries, the sessions they belong to, their WOD scores and
// the range's total entry count. A null date leaves that side open; `latest`
// puts the newest first. A device's
// daily "Active Calories" row is left out unless includeDailyEnergy is set;
// a logged workout's exercise with that name (a preset child) stays, as in
// getDailyExerciseCalorieSplitRange. Within one call the reads share a
// snapshot, so total_count matches the page.
// Backs the chatbot sparky_get_exercise_diary tool.
async function getExerciseDiaryPage(
  userId: string,
  startDate: string | null,
  endDate: string | null,
  {
    limit,
    offset,
    includeDailyEnergy = false,
    latest = false,
  }: {
    limit: number;
    offset: number;
    includeDailyEnergy?: boolean;
    latest?: boolean;
  }
) {
  const client = await getClient(userId);
  let rollbackFailed = false;
  try {
    const direction = latest ? 'DESC' : 'ASC';
    const where = `ee.user_id = $1 AND ($2::date IS NULL OR ee.entry_date >= $2::date) AND ($3::date IS NULL OR ee.entry_date <= $3::date)${
      includeDailyEnergy
        ? ''
        : ` AND (${workoutEntryPredicateSql('ee')} OR ee.exercise_preset_entry_id IS NOT NULL)`
    }`;
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const countResult = await client.query(
      `SELECT COUNT(*)::int AS total FROM exercise_entries ee WHERE ${where}`,
      [userId, startDate, endDate]
    );
    const entriesResult = await client.query(
      `SELECT ee.*, e.name AS exercise_name_from_catalog, e.category AS exercise_category_from_catalog
       FROM exercise_entries ee
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       WHERE ${where}
       ORDER BY ee.entry_date ${direction} NULLS LAST, ee.created_at ${direction} NULLS LAST, ee.sort_order ASC, ee.id ASC
       LIMIT $4 OFFSET $5`,
      [userId, startDate, endDate, limit, offset]
    );
    const entryIds = entriesResult.rows.map((row: { id: string }) => row.id);
    const sessionIds = [
      ...new Set(
        entriesResult.rows.flatMap(
          (row: { exercise_preset_entry_id: string | null }) =>
            row.exercise_preset_entry_id ? [row.exercise_preset_entry_id] : []
        )
      ),
    ];
    let sets: Record<string, unknown>[] = [];
    let sessions: ExerciseDiarySession[] = [];
    let scores: ExerciseDiaryScore[] = [];
    if (entryIds.length > 0) {
      const setsResult = await client.query(
        `SELECT * FROM exercise_entry_sets
         WHERE exercise_entry_id = ANY($1)
         ORDER BY exercise_entry_id, set_number ASC`,
        [entryIds]
      );
      sets = setsResult.rows;
      const scoresResult = await client.query(
        `SELECT exercise_entry_id, exercise_preset_entry_id, detail_type, detail_data
         FROM exercise_entry_activity_details
         WHERE detail_type = 'wod_score'
           AND (exercise_entry_id = ANY($1::uuid[]) OR exercise_preset_entry_id = ANY($2::uuid[]))`,
        [entryIds, sessionIds]
      );
      scores = scoresResult.rows;
    }
    if (sessionIds.length > 0) {
      const sessionsResult = await client.query(
        `SELECT id, name, notes, location
         FROM exercise_preset_entries WHERE id = ANY($1::uuid[])`,
        [sessionIds]
      );
      sessions = sessionsResult.rows;
    }
    await client.query('COMMIT');
    return {
      entries: entriesResult.rows,
      sets,
      sessions,
      scores,
      totalCount: countResult.rows[0].total as number,
    };
  } catch (error) {
    // A connection that cannot roll back is not given back to the pool.
    rollbackFailed = await client.query('ROLLBACK').then(
      () => false,
      () => true
    );
    throw error;
  } finally {
    client.release(rollbackFailed || undefined);
  }
}

// Paged entries for one exercise in a date range, plus the total count.
// Backs the chatbot sparky_get_exercise_usage tool.
async function getExerciseUsage(
  userId: string,
  exerciseId: string,
  startDate: string,
  endDate: string,
  limit: number,
  offset: number
) {
  const client = await getClient(userId);
  try {
    const countResult = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM exercise_entries
       WHERE user_id = $1 AND exercise_id = $2 AND entry_date BETWEEN $3 AND $4`,
      [userId, exerciseId, startDate, endDate]
    );
    const dataResult = await client.query(
      `SELECT * FROM exercise_entries
       WHERE user_id = $1 AND exercise_id = $2 AND entry_date BETWEEN $3 AND $4
       ORDER BY entry_date DESC, created_at DESC
       LIMIT $5 OFFSET $6`,
      [userId, exerciseId, startDate, endDate, limit, offset]
    );
    return {
      rows: dataResult.rows,
      totalCount: countResult.rows[0]?.count ?? 0,
    };
  } finally {
    client.release();
  }
}

async function getWaterEstimatedSumForDate(
  userId: string,
  date: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT COALESCE(SUM(water_estimated), 0) as total FROM exercise_entries WHERE user_id = $1 AND entry_date = $2 AND water_estimated IS NOT NULL',
      [userId, date]
    );
    return parseInt(result.rows[0].total, 10);
  } finally {
    client.release();
  }
}

async function getWaterEstimatedSumForDateRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<Record<string, number>> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') as date, COALESCE(SUM(water_estimated), 0) as total
       FROM exercise_entries
       WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3 AND water_estimated IS NOT NULL
       GROUP BY entry_date`,
      [userId, startDate, endDate]
    );
    const map: Record<string, number> = {};
    for (const row of result.rows) {
      map[row.date] = parseInt(row.total, 10);
    }
    return map;
  } finally {
    client.release();
  }
}

/**
 * Queries which sourceIds already exist for a given user and source.
 */
async function getExistingSourceIds(
  userId: string,
  source: string,
  sourceIds: string[]
): Promise<Set<string>> {
  if (sourceIds.length === 0) {
    return new Set<string>();
  }
  const client = await getClient(userId);
  try {
    const res = await client.query(
      'SELECT source_id FROM exercise_entries WHERE user_id = $1 AND source = $2 AND source_id = ANY($3::text[])',
      [userId, source, sourceIds]
    );
    const existing = new Set<string>();
    for (const row of res.rows as Array<{ source_id: string | null }>) {
      if (row.source_id) {
        existing.add(row.source_id);
      }
    }
    return existing;
  } finally {
    client.release();
  }
}

export { upsertExerciseEntryData };
export { _createExerciseEntryWithClient };
export { acquireExerciseEntrySyncLockWithClient };
export { createExerciseEntry };
export { getExerciseEntryById };
export { getExerciseEntryOwnerId };
export { updateExerciseEntry };
export { isExerciseImageReferenced };
export { updateExerciseEntryTelemetryOnly };
export { updateExerciseEntryHeartRate };
export { _updateExerciseEntryTelemetryOnlyWithClient };
export { updateExerciseEntriesDateByPresetEntryIdWithClient };
export { getWorkoutPlanAssignmentIdByPresetEntryIdWithClient };
export { deleteExerciseEntriesByPresetEntryIdWithClient };
export { deleteExerciseEntry };
export { getExerciseEntriesByDate };
export { getExerciseProgressData };
export { getExerciseHistory };
export { getBestSetForExercise };
export { getLastSetForExercise };
export { getRecentSessionsForExercise };
export { deleteExerciseEntriesByEntrySourceAndDate };
export { deleteExerciseEntriesByEntrySourceAndDateWithClient };
export { getDailyExerciseTotalsRange };
export { getWorkoutDayCounts };
export { getDailyExerciseCalorieSplitRange };
export { getExerciseCalorieEntryRowsRange };
export { getExerciseDiaryRange };
export { getExerciseDiaryPage };
export { getExerciseUsage };
export { getWaterEstimatedSumForDate };
export { getWaterEstimatedSumForDateRange };
export { getExistingSourceIds };
export default {
  getDailyExerciseCalorieSplitRange,
  getExerciseCalorieEntryRowsRange,
  upsertExerciseEntryData,
  _createExerciseEntryWithClient,
  _updateExerciseEntryWithClient,
  _deleteExerciseEntryWithClient,
  _reconcileExerciseEntrySetsWithClient,
  createExerciseEntry,
  getExerciseEntryById,
  getExerciseEntryOwnerId,
  updateExerciseEntry,
  isExerciseImageReferenced,
  updateExerciseEntryTelemetryOnly,
  updateExerciseEntryHeartRate,
  _updateExerciseEntryTelemetryOnlyWithClient,
  applyWatchTelemetryAtomically,
  filterStaleWatchTelemetryFields,
  updateExerciseEntriesDateByPresetEntryIdWithClient,
  getWorkoutPlanAssignmentIdByPresetEntryIdWithClient,
  deleteExerciseEntriesByPresetEntryIdWithClient,
  deleteExerciseEntry,
  getExerciseEntriesByDate,
  getExerciseProgressData,
  getExerciseHistory,
  getBestSetForExercise,
  getLastSetForExercise,
  getRecentSessionsForExercise,
  deleteExerciseEntriesByEntrySourceAndDate,
  deleteExerciseEntriesByEntrySourceAndDateWithClient,
  getDailyExerciseTotalsRange,
  getWorkoutDayCounts,
  getExerciseDiaryRange,
  getExerciseDiaryPage,
  getExerciseUsage,
  getWaterEstimatedSumForDate,
  getWaterEstimatedSumForDateRange,
  getExistingSourceIds,
};
