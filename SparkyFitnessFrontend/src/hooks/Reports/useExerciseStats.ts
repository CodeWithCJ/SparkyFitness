import { useQuery } from '@tanstack/react-query';
import type { ExerciseStatsActivityGroup } from '@workspace/shared';
import {
  loadExerciseStatsSummary,
  queryExerciseActivities,
  loadExercisePRs,
  loadMatchedCourses,
  loadBestEfforts,
} from '@/api/Reports/exerciseStatsService';
import { reportKeys } from '@/api/keys/reports';

export const useExerciseStatsSummary = (
  interval: 'day' | 'week' | 'month' | 'year' = 'month',
  startDate?: string | null,
  endDate?: string | null,
  userId?: string,
  unitSystem: 'metric' | 'imperial' = 'metric',
  activityGroup?: ExerciseStatsActivityGroup
) => {
  return useQuery({
    queryKey: [
      ...reportKeys.all,
      'exerciseStatsSummary',
      interval,
      startDate,
      endDate,
      userId,
      unitSystem,
      activityGroup,
    ],
    queryFn: () =>
      loadExerciseStatsSummary(
        interval,
        startDate,
        endDate,
        userId,
        unitSystem,
        activityGroup
      ),
  });
};

export const useExercisePRs = (
  userId?: string,
  unitSystem: 'metric' | 'imperial' = 'metric'
) => {
  return useQuery({
    queryKey: ['exercisePRs', userId, unitSystem],
    queryFn: () => loadExercisePRs(userId, unitSystem),
  });
};

export const useExerciseActivities = (
  startDate?: string | null,
  endDate?: string | null,
  userId?: string,
  unitSystem: 'metric' | 'imperial' = 'metric',
  page = 1,
  activityGroup?: ExerciseStatsActivityGroup
) => {
  return useQuery({
    queryKey: [
      ...reportKeys.all,
      'exerciseActivities',
      startDate,
      endDate,
      userId,
      unitSystem,
      page,
      activityGroup,
    ],
    queryFn: () =>
      queryExerciseActivities({
        startDate,
        endDate,
        userId,
        unitSystem,
        page,
        activityGroup,
        pageSize: 50,
        sortBy: 'entry_date',
        sortOrder: 'desc',
      }),
  });
};

export const useMatchedCourses = (
  userId?: string,
  unitSystem: 'metric' | 'imperial' = 'metric'
) => {
  return useQuery({
    queryKey: ['matchedCourses', userId, unitSystem],
    queryFn: () => loadMatchedCourses(userId, unitSystem),
  });
};

export { queryExerciseActivities };

/**
 * The fastest stretch of each distance found inside any run. Keyed under the
 * reports family, so the exercise invalidation reloads it after a workout is
 * saved, edited or deleted.
 */
export const useBestEfforts = (userId?: string, enabled = true) => {
  return useQuery({
    queryKey: reportKeys.bestEfforts(userId),
    queryFn: () => loadBestEfforts(userId),
    enabled,
  });
};
