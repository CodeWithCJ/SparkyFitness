import exerciseEntryRepository from '../models/exerciseEntry.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import {
  applyExerciseCalorieBurnDedup,
  buildDailyExerciseCalorieSplitRows,
  resolveCalorieBurnDedupMode,
} from './calorieBalanceService.js';
import {
  calorieBurnDedupModeOnDay,
  calorieRuleChangeDays,
} from './calorieRuleHistoryService.js';
import type { ExerciseSessionResponse } from '@workspace/shared';
import type { CalorieBurnDedupMode } from '@workspace/shared';
import type { DailyExerciseCalorieSplit } from '../models/exerciseEntry.js';

export type CalorieBurnDedupModeResolver = (
  day: string
) => CalorieBurnDedupMode;

async function loadCalorieBurnDedupModeResolver(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{
  modeOnDay: CalorieBurnDedupModeResolver;
  candidateDays: string[];
}> {
  const [preferences, history] = await Promise.all([
    preferenceRepository.getUserPreferences(userId),
    calorieRuleHistoryRepository.getCalorieRuleHistory(
      userId,
      startDate,
      endDate
    ),
  ]);
  return {
    modeOnDay: (day) => calorieBurnDedupModeOnDay(preferences, history, day),
    candidateDays: calorieRuleChangeDays(history, startDate, endDate),
  };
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
  const { modeOnDay } = await loadCalorieBurnDedupModeResolver(
    userId,
    day,
    day
  );
  return modeOnDay(day);
}

export async function getDedupedDailyExerciseCalorieSplits(
  userId: string,
  startDate: string,
  endDate: string,
  resolveMode?: CalorieBurnDedupModeResolver,
  candidateDays?: readonly string[]
): Promise<DailyExerciseCalorieSplit[]> {
  let modeOnDay = resolveMode;
  let days = candidateDays;
  if (!modeOnDay) {
    const loaded = await loadCalorieBurnDedupModeResolver(
      userId,
      startDate,
      endDate
    );
    modeOnDay = loaded.modeOnDay;
    days = loaded.candidateDays;
  }
  const anyNonOffDay = (days && days.length > 0 ? days : [startDate]).some(
    (day) => modeOnDay!(day) !== 'off'
  );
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
