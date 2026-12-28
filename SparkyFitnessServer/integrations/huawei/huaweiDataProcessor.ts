/**
 * Writes Huawei's daily totals and activity records into the same tables the
 * other providers use. Re-syncing a range is safe: every write updates in place.
 */
import {
  HUAWEI_NON_WORKOUT_TYPES,
  HUAWEI_SPORT_TYPES,
  instantHourMinute,
  instantToDay,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import exerciseRepository from '../../models/exercise.js';
import exerciseEntryRepository from '../../models/exerciseEntry.js';
import measurementRepository from '../../models/measurementRepository.js';
import * as genericHealthRepository from '../../models/genericHealthRepository.js';
import { upsertCustomMeasurementLogic } from '../../utils/providerCustomMeasurement.js';
import {
  HUAWEI_DAILY_DATA_TYPES,
  HUAWEI_PROVIDER,
  HUAWEI_SOURCE,
  type HuaweiDailyKind,
} from './huaweiConstants.js';
import {
  activityRecordSchema,
  dailyGroupSchema,
  fieldNumber,
  samplePointSchema,
  type HuaweiActivityRecord,
} from './huaweiTypes.js';
import type { ActivityWindowResult } from './huaweiFetch.js';
import { applyWorkoutDetail } from './huaweiWorkoutDetail.js';

const HALF_DAY_MS = 12 * 60 * 60 * 1000;

export type HuaweiDailyGroups = Partial<Record<HuaweiDailyKind, unknown[]>>;

/** One value per day; a day Huawei has nothing for is absent, not zero. */
export function dailyTotals(
  groups: unknown[],
  kind: HuaweiDailyKind,
  timezone: string
): Map<string, number> {
  const { field } = HUAWEI_DAILY_DATA_TYPES[kind];
  const totals = new Map<string, number>();
  for (const item of groups) {
    const group = dailyGroupSchema.safeParse(item);
    if (!group.success) continue;
    // Noon, so the day does not depend on the offset the window was asked in.
    const day = instantToDay(group.data.startTime + HALF_DAY_MS, timezone);
    for (const set of group.data.sampleSet ?? []) {
      for (const raw of set.samplePoints ?? []) {
        const point = samplePointSchema.safeParse(raw);
        const value = point.success ? fieldNumber(point.data, field) : null;
        if (value === null || value < 0) continue;
        totals.set(day, (totals.get(day) ?? 0) + value);
      }
    }
  }
  return totals;
}

async function processDailyTotals(
  userId: string,
  createdByUserId: string,
  groups: HuaweiDailyGroups,
  timezone: string
): Promise<void> {
  const totals = (kind: HuaweiDailyKind) =>
    dailyTotals(groups[kind] ?? [], kind, timezone);
  const steps = totals('steps');
  const distance = totals('distance');
  const calories = totals('activeCalories');
  const days = new Set([
    ...steps.keys(),
    ...distance.keys(),
    ...calories.keys(),
  ]);
  if (days.size === 0) return;
  const categories = await measurementRepository.getCustomCategories(userId);
  const rounded = (value: number | undefined) =>
    value === undefined ? undefined : Math.round(value);

  for (const day of [...days].sort()) {
    const daySteps = rounded(steps.get(day));
    const dayDistance = rounded(distance.get(day));
    // Active energy only: Huawei gives no total, so none is written.
    const dayCalories = rounded(calories.get(day));
    if (daySteps !== undefined) {
      await measurementRepository.upsertStepData(
        userId,
        createdByUserId,
        daySteps,
        day,
        HUAWEI_SOURCE
      );
    }
    await genericHealthRepository.upsertDailyHealthMetrics(
      userId,
      createdByUserId,
      {
        user_id: userId,
        entry_date: day,
        source_provider: HUAWEI_PROVIDER,
        total_steps: daySteps,
        total_distance_meters: dayDistance,
        active_calories: dayCalories,
      }
    );
    if (dayCalories !== undefined) {
      await upsertCustomMeasurementLogic(
        userId,
        createdByUserId,
        {
          categoryName: 'Active Calories',
          value: dayCalories,
          unit: 'kcal',
          entryDate: day,
          entryHour: 0,
          entryTimestamp: new Date(day).toISOString(),
          frequency: 'Daily',
        },
        HUAWEI_SOURCE,
        categories
      );
    }
  }
}

/** `value` when it lies in the column's range, otherwise left out. */
const within = (value: number | null, min: number, max: number) =>
  value !== null && value >= min && value <= max ? value : null;

const whole = (value: number | null) =>
  value === null ? null : Math.round(value);

/** The entry columns Huawei has a value for. */
export function workoutMeasurements(record: HuaweiActivityRecord) {
  const summary = (record.activitySummary?.dataSummary ?? []).flatMap(
    (item) => {
      const parsed = samplePointSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }
  );
  const named = (name: string) =>
    summary.find((point) => point.dataTypeName === `com.huawei.${name}`);
  const value = (name: string, field: string) =>
    fieldNumber(named(name), field);
  const positive = (number: number | null) =>
    number !== null && number > 0 ? number : null;

  const heartRate =
    named('continuous.exercise_heart_rate.statistics') ??
    named('continuous.heart_rate.statistics');
  const performance = record.activitySummary?.performanceSummary as
    Record<string, unknown> | null | undefined;
  const score = (key: string) =>
    typeof performance?.[key] === 'number'
      ? (performance[key] as number)
      : null;
  const distance = positive(value('continuous.distance.total', 'distance'));
  const elapsed = record.endTime
    ? Math.round((record.endTime - record.startTime) / 1000)
    : null;
  const altitude = (field: string) =>
    value('continuous.altitude.statistics', field);

  return Object.fromEntries(
    Object.entries({
      calories_burned: positive(
        value('continuous.calories.burnt.total', 'calories_total')
      ),
      distance:
        distance === null ? null : parseFloat((distance / 1000).toFixed(2)),
      avg_heart_rate: whole(positive(fieldNumber(heartRate, 'avg'))),
      max_heart_rate: within(whole(fieldNumber(heartRate, 'max')), 30, 250),
      steps: within(
        whole(positive(value('continuous.steps.total', 'steps'))),
        0,
        2_000_000
      ),
      avg_cadence: whole(
        positive(value('continuous.steps.rate.statistics', 'avg'))
      ),
      max_cadence: whole(
        positive(value('continuous.steps.rate.statistics', 'max'))
      ),
      elevation_gain_meters: altitude('ascent_total'),
      elevation_loss_meters: altitude('descent_total'),
      min_elevation_meters: altitude('min'),
      max_elevation_meters: altitude('max'),
      aerobic_training_effect: within(score('aerobicTrainingStress'), 1, 5),
      anaerobic_training_effect: within(score('anaerobicTrainingStress'), 1, 5),
      vo2_max_estimate: within(score('vo2Max'), 10, 100),
      training_load: positive(score('loadPeak')),
      moving_time_seconds: whole(
        positive(record.activeTime ? record.activeTime / 1000 : null)
      ),
      elapsed_time_seconds: positive(elapsed),
    }).filter(([, entry]) => entry !== null && entry !== undefined)
  );
}

async function processWorkout(
  userId: string,
  createdByUserId: string,
  record: HuaweiActivityRecord,
  timezone: string
): Promise<void> {
  const sport = HUAWEI_SPORT_TYPES[record.activityType];
  const name = sport?.name ?? 'Workout';
  let exercise = await exerciseRepository.findExerciseByNameAndUserId(
    name,
    userId
  );
  if (!exercise) {
    exercise = await exerciseRepository.createExercise({
      user_id: userId,
      name,
      category: sport?.category ?? 'Other',
      source: HUAWEI_SOURCE,
      is_custom: true,
      shared_with_public: false,
    });
  }
  const start = new Date(record.startTime);
  const { hour, minute } = instantHourMinute(start, timezone);
  const pad = (n: number) => String(n).padStart(2, '0');
  const milliseconds =
    record.activeTime && record.activeTime > 0
      ? record.activeTime
      : (record.endTime ?? record.startTime) - record.startTime;
  // The raw record without its second-by-second detail, which is stored as
  // route, laps and heart rate instead.
  const { details: _details, ...summary } = record;
  const measurements = workoutMeasurements(record);
  const entry = await exerciseEntryRepository.createExerciseEntry(
    userId,
    {
      exercise_id: exercise.id,
      entry_date: instantToDay(start, timezone),
      entry_time: `${pad(hour)}:${pad(minute)}`,
      duration_minutes: Math.round(milliseconds / 60_000),
      ...measurements,
      // shared activitySport parses "Type: X." back out of the notes.
      notes: `Synced from Huawei Health. Type: ${sport?.key ?? record.activityType}.`,
      source_id: record.id,
      sets: [],
    },
    createdByUserId,
    HUAWEI_SOURCE,
    null,
    {
      activityDetail: {
        provider_name: HUAWEI_SOURCE,
        detail_type: 'full_activity_data',
        detail_data: summary,
        created_by_user_id: createdByUserId,
        updated_by_user_id: createdByUserId,
      },
    }
  );
  if (entry?.id) {
    // The entry is saved; a route or series that fails only costs the detail,
    // and the workout is counted as failed so the next sync retries it.
    await applyWorkoutDetail(
      userId,
      createdByUserId,
      entry.id,
      record,
      measurements
    );
  }
}

/** Whether a record is one to log. */
const isLoggable = (record: HuaweiActivityRecord) =>
  record.duplicate !== 1 &&
  record.abnormal !== 1 &&
  !!record.endTime &&
  record.endTime > record.startTime &&
  !HUAWEI_NON_WORKOUT_TYPES.has(record.activityType);

/** Ids to keep when clearing: everything Huawei still has, loggable or not. */
function keptId(item: unknown): string[] {
  const record = item as { id?: unknown; duplicate?: unknown } | null;
  // A record Huawei now calls a duplicate is removed.
  return record?.id && Number(record.duplicate) !== 1
    ? [String(record.id)]
    : [];
}

async function processWorkouts(
  userId: string,
  createdByUserId: string,
  windows: ActivityWindowResult[],
  timezone: string
): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;
  const keepSourceIds = windows.flatMap((window) =>
    window.records.flatMap(keptId)
  );

  // Clear workouts removed at Huawei, only where the window was read whole. A
  // window with no record and no deletion is left alone, so an unexpectedly
  // empty answer cannot wipe history. A record without an id could be any
  // stored workout, so its window deletes nothing either.
  for (const window of windows) {
    if (
      !window.complete ||
      (window.records.length === 0 && window.deleted.length === 0) ||
      window.records.some((item) => !(item as { id?: unknown } | null)?.id)
    ) {
      continue;
    }
    await exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDate(
      userId,
      window.start,
      window.end,
      HUAWEI_SOURCE,
      undefined,
      keepSourceIds
    );
  }

  const seen = new Set<string>();
  for (const window of windows) {
    for (const item of window.records) {
      const parsed = activityRecordSchema.safeParse(item);
      if (!parsed.success) {
        failed += 1;
        log('warn', `[huawei] Unreadable activity record for user ${userId}.`);
        continue;
      }
      const record = parsed.data;
      if (seen.has(record.id) || !isLoggable(record)) continue;
      seen.add(record.id);
      try {
        await processWorkout(userId, createdByUserId, record, timezone);
        processed += 1;
      } catch (error) {
        failed += 1;
        log(
          'error',
          `[huawei] Could not store a workout for user ${userId}: ${(error as Error).message}`
        );
      }
    }
  }
  return { processed, failed };
}

export { processDailyTotals, processWorkouts };
export default { processDailyTotals, processWorkouts };
