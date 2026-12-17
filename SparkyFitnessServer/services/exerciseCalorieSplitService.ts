import exerciseEntryRepository from '../models/exerciseEntry.js';
import preferenceRepository from '../models/preferenceRepository.js';
import {
  applyExerciseCalorieBurnDedup,
  buildDailyExerciseCalorieSplitRows,
  resolveCalorieBurnDedupMode,
} from './calorieBalanceService.js';
import type { ExerciseSessionResponse } from '@workspace/shared';
import type { CalorieBurnDedupMode } from '@workspace/shared';
import type { DailyExerciseCalorieSplit } from '../models/exerciseEntry.js';
import { log } from '../config/logging.js';

/**
 * Shared entry points for applying the user's calorie-burn deduplication mode
 * (#2613) to ranged exercise totals and diary session trees.
 *
 * When the mode is `off` (the default), the existing fast grouped SQL is used
 * so behaviour and query shape stay exactly as they were before this feature.
 */

export async function getUserCalorieBurnDedupMode(
  userId: string
): Promise<CalorieBurnDedupMode> {
  try {
    const preferences = await preferenceRepository.getUserPreferences(userId);
    return resolveCalorieBurnDedupMode(preferences?.calorie_burn_dedup_mode);
  } catch (error) {
    log(
      'warn',
      `Could not load calorie burn deduplication mode for user ${userId}, using off:`,
      error
    );
    return 'off';
  }
}

/**
 * Per-day active / logged / step splits for an inclusive date range, deduping
 * overlapping logged workouts when the user opted in.
 */
export async function getDedupedDailyExerciseCalorieSplits(
  userId: string,
  startDate: string,
  endDate: string,
  dedupMode?: CalorieBurnDedupMode
): Promise<DailyExerciseCalorieSplit[]> {
  const mode = dedupMode ?? (await getUserCalorieBurnDedupMode(userId));
  if (mode === 'off') {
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
  return buildDailyExerciseCalorieSplitRows(rows, mode);
}

/** Annotates a day's sessions with `calorie_counted` / `deduplicated_by`. */
export async function annotateUserExerciseSessions(
  userId: string,
  sessions: readonly ExerciseSessionResponse[]
): Promise<ExerciseSessionResponse[]> {
  const mode = await getUserCalorieBurnDedupMode(userId);
  if (mode === 'off') return [...sessions];
  return applyExerciseCalorieBurnDedup(sessions, mode).sessions;
}

export default {
  getUserCalorieBurnDedupMode,
  getDedupedDailyExerciseCalorieSplits,
  annotateUserExerciseSessions,
};
