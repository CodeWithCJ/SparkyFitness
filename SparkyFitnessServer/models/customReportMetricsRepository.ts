import { getClient } from '../db/poolManager.js';
import {
  isCustomReportCategory,
  isPlannedEntryRow,
  oralCareSessionsCoveredBySync,
  type CustomReportCategoryData,
  type DaySeries,
  type PlannedEntryRowInput,
} from '@workspace/shared';
import { MAIN_SLEEP_ORDER_SQL } from './sleepRepository.js';
import {
  coveredByLinkedSyncSql,
  workoutEntryPredicateSql,
} from '../utils/exerciseLoadSql.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
} from '../utils/plannedEntrySql.js';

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

const CUFF_COLUMNS = {
  systolic: { column: 'systolic_mmhg', min: 30, max: 300 },
  diastolic: { column: 'diastolic_mmhg', min: 30, max: 300 },
  cuffPulse: { column: 'pulse_bpm', min: 25, max: 250 },
} as const;

/**
 * Systolic pressure, diastolic pressure or the cuff's pulse by day: the mean of the day's readings, manual and
 * synced together. A value outside what a person can have (a device glitch) is left out.
 */
export async function getBloodPressureDays(
  userId: string,
  part: keyof typeof CUFF_COLUMNS,
  from: string,
  to: string
): Promise<DaySeries> {
  const { column, min, max } = CUFF_COLUMNS[part];
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(${column}) AS value
       FROM vitals_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND ${column} BETWEEN ${min} AND ${max}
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

/**
 * Bowel movements a day, or the day's mean Bristol type. A day with nothing
 * logged is missing; a day marked "no movement" counts 0 movements.
 */
export async function getBowelDays(
  userId: string,
  key: 'bowelMovements' | 'bristolAverage',
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    key === 'bristolAverage'
      ? `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, AVG(bristol_type) AS value
           FROM bowel_movements
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
            AND bristol_type IS NOT NULL
          GROUP BY entry_date`
      : `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, COUNT(*) AS value
           FROM bowel_movements
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
          GROUP BY entry_date
         UNION ALL
         SELECT TO_CHAR(n.entry_date, 'YYYY-MM-DD') AS day, 0 AS value
           FROM bowel_no_movement_days n
          WHERE n.user_id = $1 AND n.entry_date BETWEEN $2 AND $3
            AND NOT EXISTS (
              SELECT 1 FROM bowel_movements b
               WHERE b.user_id = n.user_id AND b.entry_date = n.entry_date
            )`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.value);
    if (value !== null) out[row.day] = value;
  }
  return out;
}

/**
 * The person's own numeric categories by day: the mean of the day's entries, in the unit
 * the category records. A category that is not theirs, is not a number, or whose stored
 * unit is uncertain (`isCustomReportCategory`) is left out, as is text that is no number.
 */
export async function getCustomCategoryDays(
  userId: string,
  categoryIds: readonly string[],
  from: string,
  to: string
): Promise<Record<string, CustomReportCategoryData>> {
  const rows = await query<{
    id: string;
    unit: string;
    data_type: string | null;
    day: string | null;
    value: Numeric | null;
  }>(
    userId,
    `SELECT cc.id, cc.measurement_type AS unit, cc.data_type,
            TO_CHAR(cm.entry_date, 'YYYY-MM-DD') AS day,
            AVG(CASE WHEN BTRIM(cm.value) ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][-+]?[0-9]{1,3})?$'
                     THEN BTRIM(cm.value)::numeric END) AS value
       FROM custom_categories cc
       LEFT JOIN custom_measurements cm
         ON cm.category_id = cc.id AND cm.user_id = cc.user_id
        AND cm.entry_date BETWEEN $3 AND $4
      WHERE cc.user_id = $1 AND cc.id = ANY($2::uuid[])
      GROUP BY cc.id, cc.measurement_type, cc.data_type, cm.entry_date
      ORDER BY cc.id, cm.entry_date ASC`,
    [userId, categoryIds, from, to]
  );
  const out: Record<string, CustomReportCategoryData> = {};
  for (const row of rows) {
    if (
      !isCustomReportCategory({
        data_type: row.data_type,
        measurement_type: row.unit,
      })
    )
      continue;
    const category = (out[row.id] ??= { unit: row.unit, days: {} });
    const value = finite(row.value);
    if (row.day !== null && value !== null) category.days[row.day] = value;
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

/** Average overnight respiration rate (breaths/min) by day from the main sleep entry. */
export async function getRespirationRateDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    `SELECT DISTINCT ON (entry_date)
            TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
            average_respiration_value AS value
       FROM sleep_entries
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        AND average_respiration_value IS NOT NULL AND average_respiration_value > 0
      ORDER BY ${MAIN_SLEEP_ORDER_SQL}`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    const value = finite(row.value);
    if (value !== null) out[row.day] = value;
  }
  return out;
}

/** Count of taken medication/supplement doses per day (scheduled and as-needed). */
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
        AND status IN ('taken', 'prn_taken')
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

interface OralCareMetricRow {
  id: string;
  day: string;
  care_type: string;
  provider: string;
  start_time: Date | string | null;
  end_time: Date | string | null;
  duration_seconds: number | null;
}

async function loadUncoveredOralCareRows(
  userId: string,
  from: string,
  to: string
): Promise<OralCareMetricRow[]> {
  const rows = await query<OralCareMetricRow>(
    userId,
    `SELECT id,
            TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
            care_type,
            provider,
            start_time,
            end_time,
            duration_seconds
       FROM oral_care_sessions
      WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
      ORDER BY entry_date ASC, COALESCE(start_time, created_at) ASC`,
    [userId, from, to]
  );
  const byDay = new Map<string, OralCareMetricRow[]>();
  for (const row of rows) {
    const list = byDay.get(row.day) ?? [];
    list.push(row);
    byDay.set(row.day, list);
  }
  const out: OralCareMetricRow[] = [];
  for (const dayRows of byDay.values()) {
    const covered = oralCareSessionsCoveredBySync(
      dayRows.map((r) => ({
        id: r.id,
        care_type: r.care_type,
        provider: r.provider,
        start_time:
          r.start_time instanceof Date
            ? r.start_time.toISOString()
            : r.start_time,
        end_time:
          r.end_time instanceof Date ? r.end_time.toISOString() : r.end_time,
        duration_seconds: r.duration_seconds,
      }))
    );
    for (const r of dayRows) {
      if (!covered.has(r.id)) out.push(r);
    }
  }
  return out;
}

/** Count of oral care sessions per day (excluding manual rows covered by synced brushings). */
export async function getOralCareSessionDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await loadUncoveredOralCareRows(userId, from, to);
  const out: DaySeries = {};
  for (const row of rows) {
    out[row.day] = (out[row.day] ?? 0) + 1;
  }
  return out;
}

/** Total brushing duration (minutes) per day from oral_care_sessions (excluding covered manual rows). */
export async function getBrushingMinutesDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await loadUncoveredOralCareRows(userId, from, to);
  const out: DaySeries = {};
  for (const row of rows) {
    if (
      row.care_type === 'brushing' &&
      row.duration_seconds !== null &&
      row.duration_seconds > 0
    ) {
      out[row.day] = (out[row.day] ?? 0) + row.duration_seconds / 60.0;
    }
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

/**
 * A night a source did not stage (#4126) has 0 deep, REM and light sleep. Its
 * stage metrics are no data, not zero, as in the apps' stage averages.
 */
const STAGE_METRIC_GUARD: Partial<Record<SleepMetricExpr, string>> = {
  deepSleepMinutes: 'deep_sleep_seconds',
  remSleepMinutes: 'rem_sleep_seconds',
  lightSleepMinutes: 'light_sleep_seconds',
};
const HAS_MEASURED_STAGES_SQL =
  'COALESCE(deep_sleep_seconds, 0) + COALESCE(light_sleep_seconds, 0) + COALESCE(rem_sleep_seconds, 0) > 0';

export async function getSleepMetricDays(
  userId: string,
  metric: SleepMetricExpr,
  from: string,
  to: string
): Promise<DaySeries> {
  const column = SLEEP_EXPR_SQL[metric];
  // The day's main sleep is still chosen on the stored column, so an unstaged
  // night reads as no data rather than handing the day to a staged nap.
  const expr = STAGE_METRIC_GUARD[metric]
    ? `CASE WHEN ${HAS_MEASURED_STAGES_SQL} THEN ${column} END`
    : column;
  const filter = STAGE_METRIC_GUARD[metric] ?? column;
  // lowestSpo2 takes the minimum across all sleep entries on that day; all other
  // sleep metrics read the day's main sleep entry via MAIN_SLEEP_ORDER_SQL.
  const sql =
    metric === 'lowestSpo2'
      ? `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, MIN(${expr}) AS value
           FROM sleep_entries
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
            AND (${filter}) IS NOT NULL
          GROUP BY entry_date
          ORDER BY entry_date ASC`
      : `SELECT DISTINCT ON (entry_date)
                TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
                (${expr}) AS value
           FROM sleep_entries
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
            AND (${filter}) IS NOT NULL
          ORDER BY ${MAIN_SLEEP_ORDER_SQL}`;
  const rows = await query<{ day: string; value: Numeric | null }>(
    userId,
    sql,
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

export async function getExerciseMetricDays(
  userId: string,
  metric: ExerciseMetricKind,
  from: string,
  to: string
): Promise<DaySeries> {
  const workoutFilter =
    metric === 'workoutCount' ? `AND ${workoutEntryPredicateSql('e')}` : '';
  // What a linked workout's other copy already provides adds nothing here.
  const coveredColumn =
    metric === 'exerciseDistance'
      ? 'distance'
      : metric === 'elevationGain'
        ? 'elevation_gain_meters'
        : metric === 'workoutCount'
          ? 'duration_minutes'
          : null;
  const linkedFilter = coveredColumn
    ? `AND NOT ${coveredByLinkedSyncSql('e', coveredColumn)}`
    : '';
  const rows = await query<{
    day: string;
    value: Numeric | null;
    workout_plan_assignment_id: string | null;
    source: string | null;
    created_at: Date | string | null;
    updated_at: Date | string | null;
    edited: boolean;
    sets: PlannedEntryRowInput['sets'];
    session: PlannedEntryRowInput['session'];
  }>(
    userId,
    `SELECT TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS day,
            ${
              metric === 'exerciseCalories'
                ? 'COALESCE(e.calories_applied, e.calories_burned)'
                : metric === 'exerciseDistance'
                  ? 'e.distance'
                  : metric === 'elevationGain'
                    ? 'e.elevation_gain_meters'
                    : '1'
            } AS value,
            e.workout_plan_assignment_id,
            e.source,
            e.created_at,
            e.updated_at,
            ${plannedEntryEditedSql('e')} AS edited,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'completed_at', s.completed_at,
                       'started_at', s.started_at))
                FROM exercise_entry_sets s
               WHERE s.exercise_entry_id = e.id), '[]'::json) AS sets,
            CASE WHEN epe.id IS NULL THEN NULL
                 ELSE ${plannedSessionJsonSql('epe', 'e')}
            END AS session
       FROM exercise_entries e
       LEFT JOIN exercise_preset_entries epe
         ON epe.id = e.exercise_preset_entry_id AND epe.user_id = e.user_id
      WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
        ${workoutFilter}
        ${linkedFilter}
      ORDER BY e.entry_date ASC`,
    [userId, from, to]
  );
  const out: DaySeries = {};
  for (const row of rows) {
    if (isPlannedEntryRow(row)) continue;
    const value = finite(row.value);
    if (value !== null && value > 0) {
      out[row.day] = (out[row.day] ?? 0) + value;
    }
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
