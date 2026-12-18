import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  calculateAge,
  entryCaloriesCounted,
  isUsableMeasuredBmr,
  todayInZone,
} from '@workspace/shared';
import { dailyProgressKeys } from '@/api/keys/diary';
import { userManagementService } from '@/api/Admin/userManagementService';
import {
  getMostRecentMeasurement,
  loadLatestCheckInMeasurements,
} from '@/api/CheckIn/checkInService';
import { adaptiveTdeeService } from '@/api/Settings/adaptiveTdeeService';
import { calculateBmr, BmrAlgorithm } from '@/services/bmrService';
import { userKeys } from '@/api/keys/admin';
import { exerciseEntryKeys } from '@/api/keys/exercises';
import { loadDailySummary } from '@/api/Diary/dailySummaryService';
import { fetchExerciseEntries } from '@/api/Exercises/exerciseEntryService';

export const useAdaptiveTdee = (date: string) => {
  return useQuery({
    queryKey: dailyProgressKeys.adaptiveTdee(date),
    queryFn: () => adaptiveTdeeService.getAdaptiveTdee(date),
    staleTime: 1000 * 60 * 60, // 1 hour
  });
};

export const useDailySummary = (date: string) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: dailyProgressKeys.summary(date),
    queryFn: () => loadDailySummary(date),
    enabled: !!date,
    meta: {
      errorMessage: t(
        'dailyProgress.summaryLoadError',
        'Failed to load daily summary.'
      ),
    },
  });
};

export const useDailyExerciseStats = (date: string) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: exerciseEntryKeys.dailyStats(date),
    queryFn: () => fetchExerciseEntries(date),
    enabled: !!date,
    select: (data) => {
      let activeCalories = 0;
      let otherCalories = 0;
      let activitySteps = 0;

      data.forEach((groupedEntry) => {
        if (groupedEntry.type === 'preset' && groupedEntry.exercises) {
          groupedEntry.exercises.forEach((entry) => {
            if (entry.calorie_counted !== false) {
              if (entry.exercise_snapshot?.name === 'Active Calories') {
                activeCalories += Number(entryCaloriesCounted(entry));
              } else {
                otherCalories += Number(entryCaloriesCounted(entry));
              }
            }
            activitySteps += Number(entry.steps || 0);
          });
        } else if (groupedEntry.type === 'individual') {
          if (groupedEntry.calorie_counted !== false) {
            if (groupedEntry.exercise_snapshot?.name === 'Active Calories') {
              activeCalories += Number(entryCaloriesCounted(groupedEntry));
            } else {
              otherCalories += Number(entryCaloriesCounted(groupedEntry));
            }
          }
          activitySteps += Number(groupedEntry.steps || 0);
        }
      });

      return {
        entries: data,
        activeCalories,
        otherCalories,
        activitySteps,
      };
    },
    meta: {
      errorMessage: t(
        'dailyProgress.exerciseLoadError',
        'Failed to load exercise entries.'
      ),
    },
  });
};

export const useDailySteps = (date: string) => {
  return useQuery({
    queryKey: dailyProgressKeys.steps(date),
    queryFn: () => loadLatestCheckInMeasurements(date),
    enabled: !!date,
    select: (data) => {
      const steps = data?.steps || 0;
      return {
        steps,
      };
    },
  });
};
export const useMostRecentWeightQuery = (enabled = true) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: dailyProgressKeys.measurements.mostRecent('weight'),
    queryFn: () => getMostRecentMeasurement('weight'),
    enabled,
    meta: {
      errorMessage: t(
        'measurements.errorLoadingWeight',
        'Failed to load most recent weight.'
      ),
    },
  });
};

export const useMostRecentHeightQuery = (enabled = true) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: dailyProgressKeys.measurements.mostRecent('height'),
    queryFn: () => getMostRecentMeasurement('height'),
    enabled,
    meta: {
      errorMessage: t(
        'measurements.errorLoadingHeight',
        'Failed to load most recent height.'
      ),
    },
  });
};

export const useMostRecentBodyFatQuery = (enabled = true) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: dailyProgressKeys.measurements.mostRecent('body_fat_percentage'),
    queryFn: () => getMostRecentMeasurement('body_fat_percentage'),
    enabled,
    meta: {
      errorMessage: t(
        'measurements.errorLoadingBodyFat',
        'Failed to load most recent body fat.'
      ),
    },
  });
};

/**
 * Measured BMR for a single day.
 *
 * Unlike weight or height this is never carried forward: a measured BMR describes
 * the day it was recorded, so on a day without a reading the caller falls back to
 * the user's chosen formula. Carrying it forward kept a stale reading driving the
 * calorie target long after syncing stopped (issue #2395).
 */
export const useMostRecentBmrQuery = (onDate: string, enabled = true) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: dailyProgressKeys.measurements.mostRecent('bmr', onDate),
    queryFn: () => getMostRecentMeasurement('bmr', onDate),
    enabled: enabled && Boolean(onDate),
    meta: {
      errorMessage: t(
        'measurements.errorLoadingBmr',
        'Failed to load most recent BMR.'
      ),
    },
  });
};

/**
 * @param overrides Unsaved values to preview against. The Settings page holds its
 * pending edits in local state, so without these the live preview would keep
 * showing the last *saved* preference and only catch up after a save and reload.
 */
export const useCalculatedBMR = (overrides?: {
  bmrAlgorithm?: string;
  useExternalBmr?: boolean;
}) => {
  const { user } = useAuth();
  const {
    bmrAlgorithm: savedBmrAlgorithm,
    includeBmrInNetCalories,
    useExternalBmr: savedUseExternalBmr,
    timezone,
  } = usePreferences();
  const bmrAlgorithm = overrides?.bmrAlgorithm ?? savedBmrAlgorithm;
  const useExternalBmr = overrides?.useExternalBmr ?? savedUseExternalBmr;

  const { data: userProfile } = useQuery({
    queryKey: userKeys.profile(user?.id ?? ''),
    queryFn: () => userManagementService.getUserProfile(),
    enabled: !!user?.id,
  });

  const { data: weightData } = useMostRecentWeightQuery();
  const { data: heightData } = useMostRecentHeightQuery();
  const { data: bodyFatData } = useMostRecentBodyFatQuery();
  const { data: bmrData } = useMostRecentBmrQuery(todayInZone(timezone));

  const rawMeasured = bmrData?.bmr ? Number(bmrData.bmr) : null;

  // The formula estimate is computed first, because a measured reading is only
  // trusted once it has been checked against this person's own estimate. It stays
  // null when the profile is too incomplete to compute one, in which case the
  // absolute bounds decide alone. Mirrors the server (calorieBalanceService).
  const canComputeFormula = Boolean(
    userProfile &&
    weightData?.weight &&
    heightData?.height &&
    userProfile.gender
  );

  let formulaBmr: number | null = null;
  if (canComputeFormula) {
    const age = userProfile!.date_of_birth
      ? calculateAge(userProfile!.date_of_birth, timezone)
      : 0;
    try {
      const computed = calculateBmr(
        bmrAlgorithm as BmrAlgorithm,
        weightData!.weight,
        heightData!.height,
        age,
        userProfile!.gender as 'male' | 'female',
        bodyFatData?.body_fat_percentage
      );
      // `calculateBmr` does not throw on incomplete input — it warns and returns 0
      // (e.g. Katch-McArdle with no body-fat reading). A zero is "no estimate", not
      // an estimate of zero, so it must not reach the ratio check or the caller.
      formulaBmr = computed > 0 ? computed : null;
    } catch {
      formulaBmr = null;
    }
  }

  // Same opt-in gate as the server: without it the Diary would show a measured
  // BMR the goal calculation had already discarded.
  if (
    useExternalBmr &&
    isUsableMeasuredBmr(rawMeasured, formulaBmr) &&
    rawMeasured !== null
  ) {
    return {
      bmr: rawMeasured,
      measuredBmr: rawMeasured,
      includeInNet: includeBmrInNetCalories || false,
      weight: weightData?.weight || 0,
      height: heightData?.height || 0,
    };
  }

  // One shape for every outcome, so consumers never have to branch on which keys
  // are present. With no usable BMR there is nothing to subtract, so net calories
  // must exclude it regardless of the user's preference.
  if (formulaBmr === null) {
    return {
      bmr: 0,
      measuredBmr: null,
      includeInNet: false,
      weight: weightData?.weight || 0,
      height: heightData?.height || 0,
    };
  }

  return {
    bmr: formulaBmr,
    measuredBmr: null,
    includeInNet: includeBmrInNetCalories || false,
    weight: weightData!.weight,
    height: heightData!.height,
  };
};
