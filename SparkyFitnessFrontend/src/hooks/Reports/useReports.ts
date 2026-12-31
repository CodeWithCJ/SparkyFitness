import { useEffect } from 'react';
import { loadDailySummaryRange } from '@/api/Diary/dailySummaryService';
import {
  addDays,
  withRecoveryCorrections,
  type TrainingConsistencyModality,
} from '@workspace/shared';
import { useRecoveryCorrections } from '@/hooks/Exercises/useRecoveryCorrections';
import { fetchCustomEntries } from '@/api/CheckIn/checkInService';
import { checkInKeys } from '@/api/keys/checkin';
import { reportKeys } from '@/api/keys/reports';
import { getMuscleRecovery } from '@/api/Exercises/workoutCoaching';
import { getAdaptiveTdeeRange } from '@/api/Reports/adaptiveTdeeRangeService';
import {
  getExerciseDashboardData,
  getTrainingConsistency,
  getStrengthVolume,
  getDailyScores,
  getDailyScoresRange,
  getFitnessFatigue,
  getTrainingCalendar,
  getRunEstimates,
  getAlcoholWeekReport,
  getHydrationNutritionRange,
  getWorkoutDays,
  loadReportsData,
} from '@/api/Reports/reportsService';
import {
  stressChartPoints,
  type StressSeriesRow,
} from '@/utils/rawStressSeries';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCustomCategories } from '../CheckIn/useCheckIn';
import {
  RAW_STRESS_DATA_CATEGORY_NAME,
  todayInZone,
  weekStartOf,
  type DailyCalorieBalanceRow,
} from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';

export const useRawStressData = (userId?: string | null) => {
  const { data: categories } = useCustomCategories(userId);
  const { t } = useTranslation();
  const categoryId = categories?.find(
    (cat) => cat.name === RAW_STRESS_DATA_CATEGORY_NAME
  )?.id;

  return useQuery({
    queryKey: checkInKeys.rawStressData(userId!, categoryId!),
    queryFn: async () => {
      const customMeasurements: StressSeriesRow[] = await fetchCustomEntries(
        categoryId as string,
        userId!
      );
      return stressChartPoints(customMeasurements);
    },
    enabled: !!categoryId && !!userId,
    meta: {
      errorMessage: t(
        'reports.failedToLoadStress',
        'Failed to load stress data.'
      ),
    },
  });
};

export const useReportsData = (
  startDate: string,
  endDate: string,
  userId: string | null,
  enabled: boolean = true
) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: reportKeys.core(startDate, endDate, userId!),
    queryFn: () => loadReportsData(startDate, endDate, userId!),
    enabled: Boolean(startDate && endDate) && !!userId && enabled,
    meta: {
      errorMessage: t(
        'reports.failedToLoadCoreData',
        'Failed to load core reports data.'
      ),
    },
  });
};

/**
 * Per-day calorie balance for the report window, keyed by date.
 *
 * The Reports page consumes this rather than recomputing the balance from raw exercise
 * entries, so it agrees with the Diary by construction instead of by convention. See
 * issue #2094 for what the browser-side derivation got wrong.
 */
export const useCalorieBalanceRange = (
  startDate: string,
  endDate: string,
  userId: string | null,
  enabled: boolean = true
) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: reportKeys.calorieBalance(startDate, endDate, userId!),
    queryFn: () => loadDailySummaryRange(startDate, endDate, userId!),
    enabled: Boolean(startDate && endDate) && !!userId && enabled,
    select: (data): Record<string, DailyCalorieBalanceRow> =>
      Object.fromEntries(data.days.map((day) => [day.date, day])),
    meta: {
      errorMessage: t(
        'reports.failedToLoadCalorieBalance',
        'Failed to load calorie balance data.'
      ),
    },
  });
};

/**
 * The adaptive TDEE estimate across the report's range, for the expenditure chart.
 *
 * Kept for a minute: logging a weigh-in or a meal changes the whole curve, and the
 * route recomputes every day, so it is not worth asking again on each focus.
 */
export const useAdaptiveTdeeRange = (
  startDate: string,
  endDate: string,
  userId: string | null,
  enabled: boolean = true
) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: reportKeys.adaptiveTdeeRange(startDate, endDate, userId!),
    queryFn: () => getAdaptiveTdeeRange(startDate, endDate),
    enabled: Boolean(startDate && endDate) && !!userId && enabled,
    staleTime: 60_000,
    meta: {
      errorMessage: t(
        'reports.expenditure.loadFailed',
        "Couldn't load your expenditure estimate."
      ),
    },
  });
};

export const useExerciseDashboardData = (
  startDate: string,
  endDate: string,
  userId?: string | null,
  equipment: string | null = null,
  muscle: string | null = null,
  exercise: string | null = null
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.exerciseDashboard(
      startDate,
      endDate,
      userId!,
      equipment,
      muscle,
      exercise
    ),
    queryFn: () =>
      getExerciseDashboardData(
        startDate,
        endDate,
        userId!,
        equipment,
        muscle,
        exercise
      ),
    enabled: Boolean(startDate && endDate) && !!userId,
    meta: {
      errorMessage: t(
        'reports.failedToLoadExerciseDashboard',
        'Failed to load exercise dashboard data.'
      ),
    },
  });
};

export const useTrainingConsistency = (
  userId?: string | null,
  modality: TrainingConsistencyModality = 'all'
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.trainingConsistency(userId ?? undefined, modality),
    queryFn: () => getTrainingConsistency(userId ?? undefined, modality),
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'trainingConsistency.loadFailed',
        'Failed to load training consistency.'
      ),
    },
  });
};

export const useDailyScores = (date: string, userId?: string | null) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.dailyScores(date, userId ?? undefined),
    queryFn: () => getDailyScores(date, userId ?? undefined),
    enabled: !!userId && !!date,
    meta: {
      errorMessage: t('dailyScores.loadFailed', 'Failed to load daily scores.'),
    },
  });
};

/** The longest history the Daily Scores chart shows. */
const LONGEST_SCORES_RANGE_DAYS = 30;

/**
 * The scores of the `days` days ending on `end`, for the history chart. Once a
 * shorter range has loaded, the longest one is fetched too, so switching to it
 * does not wait. Both chart consumers show errors inline.
 */
export const useDailyScoresRange = (
  end: string,
  days: number,
  userId?: string | null
) => {
  const queryClient = useQueryClient();
  const start = addDays(end, -(days - 1));
  const query = useQuery({
    queryKey: reportKeys.dailyScoresRange(start, end, userId ?? undefined),
    queryFn: () => getDailyScoresRange(start, end, userId ?? undefined),
    enabled: !!userId && !!end,
  });

  const loaded = query.data !== undefined;
  useEffect(() => {
    if (!userId || !loaded || days >= LONGEST_SCORES_RANGE_DAYS) return;
    const longStart = addDays(end, -(LONGEST_SCORES_RANGE_DAYS - 1));
    // No `meta`, so a failed early fetch shows no error toast.
    void queryClient.prefetchQuery({
      queryKey: reportKeys.dailyScoresRange(longStart, end, userId),
      queryFn: () => getDailyScoresRange(longStart, end, userId),
    });
  }, [queryClient, userId, loaded, days, end]);

  return query;
};

export const useFitnessFatigue = (userId?: string | null) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.fitnessFatigue(userId ?? undefined),
    queryFn: () => getFitnessFatigue(userId ?? undefined),
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'fitnessFatigue.loadFailed',
        'Failed to load readiness and form.'
      ),
    },
  });
};

/** Planned against completed training between two days (at most 120). */
export const useTrainingCalendar = (
  start: string,
  end: string,
  userId?: string | null
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.trainingCalendar(start, end, userId ?? undefined),
    queryFn: () => getTrainingCalendar(start, end, userId ?? undefined),
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'trainingCalendar.loadFailed',
        'Could not load your training calendar.'
      ),
    },
  });
};

export const useRunEstimates = (userId?: string | null) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.runEstimates(userId ?? undefined),
    queryFn: () => getRunEstimates(userId ?? undefined),
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'runEstimates.loadFailed',
        'Failed to load running estimates.'
      ),
    },
  });
};

export const useStrengthVolume = (userId?: string | null) => {
  const { t } = useTranslation();
  const { timezone, firstDayOfWeek } = usePreferences();
  // The week is part of the key so the card refreshes when the calendar week
  // turns over, not only on a focus or a mutation.
  const weekStart = weekStartOf(todayInZone(timezone), firstDayOfWeek);
  return useQuery({
    queryKey: reportKeys.strengthVolume(userId ?? undefined, weekStart),
    queryFn: () => getStrengthVolume(userId ?? undefined),
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'strengthVolume.loadFailed',
        'Failed to load weekly muscle volume.'
      ),
    },
  });
};

/**
 * Today's recovery labels with the person's own corrections, whatever dates
 * the report shows. `setCorrection` is missing while acting for someone else.
 */
export const useMuscleRecovery = (userId?: string | null) => {
  const { data } = useQuery({
    queryKey: reportKeys.muscleRecovery(userId ?? undefined),
    queryFn: getMuscleRecovery,
    enabled: !!userId,
  });
  const { corrections, setCorrection } = useRecoveryCorrections();
  return {
    data: data && withRecoveryCorrections(data, corrections),
    corrections,
    setCorrection,
  };
};

export const useAlcoholWeekReport = (
  date: string,
  userId?: string | null,
  enabled: boolean = true
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.alcoholWeek(date, userId ?? undefined),
    queryFn: () => getAlcoholWeekReport(date, userId ?? undefined),
    enabled: Boolean(date) && enabled,
    meta: {
      errorMessage: t(
        'reports.failedToLoadAlcoholWeek',
        'Failed to load weekly alcohol data.'
      ),
    },
  });
};

// #2348: water_ml is deliberately absent from the RANGE_COLS-driven nutrition
// data (design-decisions correction 3), so Trends needs its own range query
// for the bespoke hydration chart. Caffeine/alcohol already ride the existing
// nutritionData prop via NutritionChartsGrid.
/**
 * Per-day workout counts for the heatmap. Fetched on its own fixed window so
 * the heatmap shows the last 12 months regardless of the report's date filter,
 * without loading 12 months of the heavy exercise dashboard (#2461).
 */
export const useWorkoutDays = (
  startDate: string,
  endDate: string,
  userId?: string | null
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.workoutDays(startDate, endDate, userId ?? undefined),
    queryFn: () => getWorkoutDays(startDate, endDate, userId ?? undefined),
    enabled: Boolean(startDate) && Boolean(endDate),
    meta: {
      errorMessage: t(
        'reports.failedToLoadWorkoutHeatmap',
        'Failed to load workout heatmap data.'
      ),
    },
  });
};

export const useHydrationNutritionRange = (
  startDate: string,
  endDate: string,
  userId?: string | null,
  enabled: boolean = true
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: reportKeys.hydrationNutritionRange(
      startDate,
      endDate,
      userId ?? undefined
    ),
    queryFn: () =>
      getHydrationNutritionRange(startDate, endDate, userId ?? undefined),
    enabled: Boolean(startDate) && Boolean(endDate) && enabled,
    meta: {
      errorMessage: t(
        'reports.failedToLoadHydrationTrend',
        'Failed to load hydration trend data.'
      ),
    },
  });
};
