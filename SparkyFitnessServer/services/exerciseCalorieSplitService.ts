import exerciseEntryRepository from '../models/exerciseEntry.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import {
  applyExerciseCalorieBurnDedup,
  buildDailyExerciseCalorieSplitRows,
  resolveCalorieBurnDedupMode,
} from './calorieBalanceService.js';
import { calorieBurnDedupModeOnDay } from './calorieRuleHistoryService.js';
import { addDays, type ExerciseSessionResponse } from '@workspace/shared';
import type { CalorieBurnDedupMode } from '@workspace/shared';
import type { DailyExerciseCalorieSplit } from '../models/exerciseEntry.js';

export type CalorieBurnDedupModeResolver = (
  day: string
) => CalorieBurnDedupMode;

async function loadCalorieBurnDedupModeResolver(
  userId: string,
  startDate: string,
  endDate: string
): Promise<CalorieBurnDedupModeResolver> {
  const [preferences, history] = await Promise.all([
    preferenceRepository.getUserPreferences(userId),
    calorieRuleHistoryRepository.getCalorieRuleHistory(
      userId,
      startDate,
      endDate
    ),
  ]);
  return (day) => calorieBurnDedupModeOnDay(preferences, history, day);
}

/**
 * Shared entry points for applying the user's calorie-burn deduplication mode
 * (#2613) to ranged exercise totals and diary session trees.
 *
 * When the mode is `off` (the default), the existing fast grouped SQL is used
 * so behaviour and query shape stay exactly as they were before this feature.
 */

/**
 * Per-day active / logged / step splits for an inclusive date range, deduping
 * overlapping logged workouts when the user opted in.
 */
export async function getCalorieBurnDedupModeOnDay(
  userId: string,
  day: string
): Promise<CalorieBurnDedupMode> {
  const resolver = await loadCalorieBurnDedupModeResolver(userId, day, day);
  return resolver(day);
}

export async function getDedupedDailyExerciseCalorieSplits(
  userId: string,
  startDate: string,
  endDate: string,
  resolveMode?: CalorieBurnDedupModeResolver
): Promise<DailyExerciseCalorieSplit[]> {
  const modeOnDay =
    resolveMode ??
    (await loadCalorieBurnDedupModeResolver(userId, startDate, endDate));
  let anyNonOffDay = false;
  for (let day = startDate; day <= endDate; day = addDays(day, 1)) {
    if (modeOnDay(day) !== 'off') {
      anyNonOffDay = true;
      break;
    }
  }
  if (!anyNonOffDay) {
    return exerciseEntryRepository.getDailyExerciseCalorieSplitRange(
      userId,
      startDate,
      endDate
    );
  }
  const rows = await exerciseEntryRepository.getExerciseCalorieEntryRowsRange(
    userId,
    startDate,
    endDate
  );
  return buildDailyExerciseCalorieSplitRows(rows, modeOnDay);
}

/** Annotates a day's sessions with `calorie_counted` / `deduplicated_by`. */
export async function annotateUserExerciseSessions(
  userId: string,
  sessions: readonly ExerciseSessionResponse[],
  date?: string
): Promise<ExerciseSessionResponse[]> {
  const day =
    date ?? sessions.find((session) => session.entry_date)?.entry_date;
  const mode = day
    ? await getCalorieBurnDedupModeOnDay(userId, day)
    : resolveCalorieBurnDedupMode(undefined);
  if (mode === 'off') return [...sessions];
  return applyExerciseCalorieBurnDedup(sessions, mode).sessions;
}

export default {
  getCalorieBurnDedupModeOnDay,
  getDedupedDailyExerciseCalorieSplits,
  annotateUserExerciseSessions,
};
