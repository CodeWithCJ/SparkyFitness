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

export type BodyMeasurementColumn =
  | 'body_fat_percentage'
  | 'waist'
  | 'neck'
  | 'hips'
  | 'muscle_mass_kg'
  | 'bone_mass_kg'
  | 'body_water_percentage'
  | 'bmr';

// A closed list, because the column name goes into the statement text.
const BODY_COLUMNS: readonly BodyMeasurementColumn[] = [
  'body_fat_percentage',
  'waist',
  'neck',
  'hips',
  'muscle_mass_kg',
  'bone_mass_kg',
  'body_water_percentage',
  'bmr',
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

/** Blood glucose by day (mg/dL): mean of the day's readings. */
export async function getBloodGlucoseDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(blood_glucose_mgdl) AS value
       FROM vitals_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND blood_glucose_mgdl IS NOT NULL AND blood_glucose_mgdl > 0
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

/** Body temperature by day (°C): mean of the day's readings within physiological bounds. */
export async function getBodyTemperatureDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(body_temperature_celsius) AS value
       FROM vitals_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND body_temperature_celsius BETWEEN 30 AND 45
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

/** Completed fasting hours by day (attributed to the local completion date). */
export async function getFastingHoursDays(
  userId: string,
  from: string,
  to: string,
  tz: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; hours: Numeric | null }>(
    userId,
    `SELECT TO_CHAR((COALESCE(end_time, start_time) AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS day,
            SUM(duration_minutes) / 60.0 AS hours
       FROM fasting_logs
      WHERE user_id = $1
        AND status = 'COMPLETED'
        AND duration_minutes > 0
        AND (COALESCE(end_time, start_time) AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
      GROUP BY 1
      ORDER BY 1 ASC`,
    [userId, from, to, tz]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.hours);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

export type DailyHealthMetricColumn =
  | 'avg_stress_level'
  | 'max_stress_level'
  | 'body_battery_highest'
  | 'body_battery_lowest'
  | 'body_battery_charged'
  | 'body_battery_drained'
  | 'floors_ascended'
  | 'training_readiness_score'
  | 'chronic_training_load'
  | 'acute_training_load'
  | 'acwr_ratio';

const DAILY_HEALTH_COLUMNS: readonly DailyHealthMetricColumn[] = [
  'avg_stress_level',
  'max_stress_level',
  'body_battery_highest',
  'body_battery_lowest',
  'body_battery_charged',
  'body_battery_drained',
  'floors_ascended',
  'training_readiness_score',
  'chronic_training_load',
  'acute_training_load',
  'acwr_ratio',
];

/** Daily health metric (stress, body battery, readiness) from daily_health_metrics. */
export async function getDailyHealthMetricDays(
  userId: string,
  column: DailyHealthMetricColumn,
  from: string,
  to: string
): Promise<DaySeries> {
  if (!DAILY_HEALTH_COLUMNS.includes(column)) {
    throw new RangeError(`unknown daily health metric ${String(column)}`);
  }
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, ${column} AS value
       FROM daily_health_metrics
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND ${column} IS NOT NULL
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

/** Average overnight respiration rate (breaths/min) by day from sleep_entries. */
export async function getRespirationRateDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(average_respiration_value) AS value
       FROM sleep_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND average_respiration_value IS NOT NULL AND average_respiration_value > 0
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

/** Count of taken medication/supplement doses per day. */
export async function getMedicationDoseDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; count: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, COUNT(*) AS count
       FROM medication_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND status = 'taken'
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.count);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

/** Average symptom severity on days with logged symptoms. */
export async function getSymptomSeverityDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(severity) AS value
       FROM symptom_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND severity IS NOT NULL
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

/** Count of oral care sessions per day. */
export async function getOralCareSessionDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; count: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, COUNT(*) AS count
       FROM oral_care_sessions
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.count);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

/** Total brushing duration (minutes) per day from oral_care_sessions. */
export async function getBrushingMinutesDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; minutes: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
            SUM(duration_seconds) / 60.0 AS minutes
       FROM oral_care_sessions
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND care_type = 'brushing' AND duration_seconds > 0
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.minutes);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

/** Sleep entry metric (stages, efficiency, stress, awake count, SpO2) by day. */
export type SleepMetricExpr =
  | 'deepSleepMinutes'
  | 'remSleepMinutes'
  | 'lightSleepMinutes'
  | 'awakeSleepMinutes'
  | 'sleepEfficiency'
  | 'sleepStress'
  | 'awakeCount'
  | 'restlessMoments'
  | 'spo2'
  | 'lowestSpo2';

const SLEEP_EXPR_SQL: Record<SleepMetricExpr, string> = {
  deepSleepMinutes: 'deep_sleep_seconds / 60.0',
  remSleepMinutes: 'rem_sleep_seconds / 60.0',
  lightSleepMinutes: 'light_sleep_seconds / 60.0',
  awakeSleepMinutes: 'awake_sleep_seconds / 60.0',
  sleepEfficiency:
    'time_asleep_in_seconds * 100.0 / NULLIF(duration_in_seconds, 0)',
  sleepStress: 'avg_sleep_stress',
  awakeCount: 'awake_count',
  restlessMoments: 'restless_moments_count',
  spo2: 'average_spo2_value',
  lowestSpo2: 'lowest_spo2_value',
};

export async function getSleepMetricDays(
  userId: string,
  metric: SleepMetricExpr,
  from: string,
  to: string
): Promise<DaySeries> {
  const expr = SLEEP_EXPR_SQL[metric];
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(${expr}) AS value
       FROM sleep_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND (${expr}) IS NOT NULL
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

/** Exercise aggregate metric (calories, distance, workout count, elevation gain) by day. */
export type ExerciseMetricKind =
  'exerciseCalories' | 'exerciseDistance' | 'workoutCount' | 'elevationGain';

const EXERCISE_EXPR_SQL: Record<ExerciseMetricKind, string> = {
  exerciseCalories: 'SUM(calories_burned)',
  exerciseDistance: 'SUM(distance)',
  workoutCount: 'COUNT(*)',
  elevationGain: 'SUM(elevation_gain_meters)',
};

export async function getExerciseMetricDays(
  userId: string,
  metric: ExerciseMetricKind,
  from: string,
  to: string
): Promise<DaySeries> {
  const expr = EXERCISE_EXPR_SQL[metric];
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, ${expr} AS value
       FROM exercise_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
      GROUP BY entry_date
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

/** Medication adherence (%) per day: taken / (taken + skipped) * 100. */
export async function getMedicationAdherenceDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; pct: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
            COUNT(*) FILTER (WHERE status = 'taken') * 100.0 /
              NULLIF(COUNT(*) FILTER (WHERE status IN ('taken', 'skipped')), 0) AS pct
       FROM medication_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND status IN ('taken', 'skipped')
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.pct);
    if (value !== null) out[row.day] = value;
  }
  return out;
}

/** Total GLP-1 / injection dose (mg) per day. */
export async function getGlp1DoseDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; mg: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, SUM(dose_mg) AS mg
       FROM injection_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND dose_mg IS NOT NULL AND dose_mg > 0
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.mg);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}

/** Peak symptom severity on days with logged symptoms. */
export async function getPeakSymptomSeverityDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
            MAX(COALESCE(peak_severity, severity)) AS value
       FROM symptom_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND COALESCE(peak_severity, severity) IS NOT NULL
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

/** Count of symptom episodes per day. */
export async function getSymptomCountDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; count: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, COUNT(*) AS count
       FROM symptom_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
      GROUP BY entry_date
      ORDER BY entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.count);
    if (value !== null && value > 0) out[row.day] = value;
  }
  return out;
}
