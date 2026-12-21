import {
  addDays,
  instantToDay,
  resolveBackgroundStepCalories,
  resolveExerciseCalories,
  type CalorieBurnDedupMode,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import measurementRepository from '../models/measurementRepository.js';
import type { ExerciseCalorieStats } from './calorieBalanceService.js';
import { splitActivity } from './dayBurnProjection.js';
import {
  getDedupedDailyExerciseCalorieSplits,
  type CalorieBurnDedupModeResolver,
} from './exerciseCalorieSplitService.js';

interface ActivityCheckIn {
  entry_date: string | Date;
  steps?: string | number | null;
  weight?: string | number | null;
  height?: string | number | null;
}

/** One day's activity as the diary takes it in, before it is resolved. */
export interface DailyActivity {
  exercise: ExerciseCalorieStats;
  backgroundStepCalories: number;
}

/** The day's activity total, by the diary's device/workout/step policy. */
export function resolveDailyActivity({
  exercise,
  backgroundStepCalories,
}: DailyActivity): number {
  return resolveExerciseCalories(
    exercise.otherCalories,
    exercise.activeCalories,
    backgroundStepCalories
  ).calories;
}

/** Historical activity per day, split into the same inputs the diary uses. */
export async function getDailyActivity(
  userId: string,
  startDate: string,
  endDate: string,
  measurements: readonly ActivityCheckIn[],
  includeCheckin = true,
  dedupMode?: CalorieBurnDedupMode | CalorieBurnDedupModeResolver,
  dedupCandidateDays?: readonly string[]
): Promise<Map<string, DailyActivity>> {
  const resolveMode: CalorieBurnDedupModeResolver | undefined =
    typeof dedupMode === 'function'
      ? dedupMode
      : dedupMode !== undefined
        ? () => dedupMode
        : undefined;
  const [splits, seed, fallback] = await Promise.all([
    getDedupedDailyExerciseCalorieSplits(
      userId,
      startDate,
      endDate,
      resolveMode,
      dedupCandidateDays
    ),
    includeCheckin
      ? measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
          userId,
          startDate
        )
      : null,
    includeCheckin
      ? measurementRepository.getLatestWeightHeight(userId, startDate)
      : { weightKg: null, heightCm: null },
  ]);
  const splitByDate = new Map(splits.map((row) => [row.entry_date, row]));
  const rows = measurements
    .map((row) => ({ ...row, day: String(row.entry_date).slice(0, 10) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const stepsByDate = new Map(
    rows.map((row) => [row.day, Number(row.steps) || 0])
  );
  let weight = Number(seed?.weight) || Number(fallback.weightKg);
  let height = Number(seed?.height) || Number(fallback.heightCm);
  let cursor = 0;
  const result = new Map<string, DailyActivity>();
  for (let day = startDate; day <= endDate; day = addDays(day, 1)) {
    while (cursor < rows.length && rows[cursor].day <= day) {
      const row = rows[cursor++];
      if (Number(row.weight) > 0) weight = Number(row.weight);
      if (Number(row.height) > 0) height = Number(row.height);
    }
    const split = splitByDate.get(day);
    const stepCalories = includeCheckin
      ? resolveBackgroundStepCalories({
          totalSteps: stepsByDate.get(day) ?? 0,
          activitySteps: Number(split?.activity_steps) || 0,
          weightKg: weight,
          heightCm: height,
        })
      : 0;
    result.set(day, {
      exercise: {
        activeCalories: Number(split?.active_calories) || 0,
        otherCalories: Number(split?.other_calories) || 0,
        activitySteps: Number(split?.activity_steps) || 0,
      },
      backgroundStepCalories: stepCalories,
    });
  }
  return result;
}

/** Resolves historical activity with the same device/workout/step policy as the diary. */
export async function getAdaptiveActivityCalories(
  ...args: Parameters<typeof getDailyActivity>
): Promise<Map<string, number>> {
  const days = await getDailyActivity(...args);
  return new Map(
    [...days].map(([day, activity]) => [day, resolveDailyActivity(activity)])
  );
}

/** Four weeks covers every weekday four times over. */
const USUAL_ACTIVITY_WINDOW_DAYS = 28;
/** Fewer days than this says more about the gaps than the person. */
const MIN_USUAL_ACTIVITY_DAYS = 7;

const median = (sorted: readonly number[]): number => {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export interface UsualActivityOptions {
  /** The day being balanced. Only a day still in progress needs the history. */
  date: string;
  timezone: string;
  /** The day's calorie goal adjustment mode. Only Device Projection uses it. */
  adjustmentMode: string | null | undefined;
  includeCheckin: boolean;
  now?: Date;
}

/**
 * The everyday activity a person usually gets outside their logged workouts,
 * for Device Projection to expect by the end of a day in progress (#3933).
 *
 * It is the median over the finished days of the last four weeks that
 * recorded any, so a rest day or a forgotten watch doesn't drag it about.
 * Null when Device Projection isn't estimating a day in progress, or there
 * isn't a week of history yet, and the activity level is used instead.
 */
export async function getUsualActivityCalories(
  userId: string,
  {
    date,
    timezone,
    adjustmentMode,
    includeCheckin,
    now = new Date(),
  }: UsualActivityOptions
): Promise<number | null> {
  const today = instantToDay(now, timezone);
  if ((adjustmentMode !== 'tdee' && adjustmentMode !== 'smart') || date < today)
    return null;
  const startDate = addDays(today, -USUAL_ACTIVITY_WINDOW_DAYS);
  const endDate = addDays(today, -1);
  try {
    const measurements: ActivityCheckIn[] = includeCheckin
      ? await measurementRepository.getCheckInMeasurementsByDateRange(
          userId,
          startDate,
          endDate
        )
      : [];
    const days = await getDailyActivity(
      userId,
      startDate,
      endDate,
      measurements,
      includeCheckin
    );
    const everyday = [...days.values()]
      .map(
        (day) =>
          splitActivity(resolveDailyActivity(day), day.exercise.otherCalories)
            .everyday
      )
      .filter((kcal) => kcal > 0)
      .sort((a, b) => a - b);
    return everyday.length >= MIN_USUAL_ACTIVITY_DAYS
      ? Math.round(median(everyday))
      : null;
  } catch (error) {
    log(
      'warn',
      `Usual activity fetch failed for user ${userId}, using the activity level:`,
      error
    );
    return null;
  }
}
