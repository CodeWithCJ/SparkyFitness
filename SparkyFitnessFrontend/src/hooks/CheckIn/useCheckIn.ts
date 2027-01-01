import type { CheckInMeasurementsResponse } from '@workspace/shared';
import { useQueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import {
  loadCustomCategories,
  fetchRecentCustomMeasurements,
  fetchRecentStandardMeasurements,
  fetchFirstMeasurementDay,
  deleteCustomMeasurement,
  updateCheckInMeasurementField,
  loadLatestCheckInMeasurements,
  loadCheckInMeasurementsForDate,
  loadExistingCustomMeasurements,
  loadLatestManualCustomEntriesOnOrBefore,
  saveCheckInMeasurements,
  saveCustomMeasurement,
  getMostRecentMeasurement,
  createCustomCategory,
} from '@/api/CheckIn/checkInService';
import { checkInKeys } from '@/api/keys/checkin';
import { routinesKeys } from '@/api/keys/routines';
import { onboardingKeys } from '@/api/keys/onboarding';
import { dailyProgressKeys } from '@/api/keys/diary';
import { reportKeys } from '@/api/keys/reports';

export const useCustomCategories = (userId?: string | null) => {
  return useQuery({
    queryKey: checkInKeys.customCategories(userId!),
    queryFn: () => loadCustomCategories(userId!),
    enabled: !!userId,
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadCategories',
        'Failed to load custom categories.'
      ),
    },
  });
};

export const useRecentCustomMeasurements = () => {
  return useQuery({
    queryKey: checkInKeys.recentCustom(),
    queryFn: fetchRecentCustomMeasurements,
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadRecentCustom',
        'Failed to load recent custom measurements.'
      ),
    },
  });
};

/** First day with a check-in or custom measurement, for the Reports "All time" range. */
export const useFirstMeasurementDay = (
  userId: string | undefined,
  enabled: boolean
) =>
  useQuery({
    queryKey: checkInKeys.firstMeasurementDay(userId),
    queryFn: fetchFirstMeasurementDay,
    enabled: enabled && !!userId,
    meta: {
      errorMessage: i18n.t(
        'reports.firstMeasurementDayError',
        'Could not find your first measurement.'
      ),
    },
  });

export const useRecentStandardMeasurements = (
  startDate: string,
  endDate: string,
  enabled = true
) => {
  return useQuery({
    queryKey: checkInKeys.recentStandard(startDate, endDate),
    queryFn: () => fetchRecentStandardMeasurements(startDate, endDate),
    enabled,
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadRecentStandard',
        'Failed to load recent standard measurements.'
      ),
    },
  });
};

/**
 * `silent` is for a page that can do without these values, such as Reports: a
 * failed read shows no toast.
 */
export const useLatestCheckInMeasurements = (
  date: string,
  { enabled = true, silent = false } = {}
) => {
  return useQuery({
    queryKey: checkInKeys.latestCheckIn(date),
    queryFn: () =>
      loadLatestCheckInMeasurements(date, { suppressErrorToast: silent }),
    enabled,
    meta: silent
      ? undefined
      : {
          errorMessage: i18n.t(
            'checkIn.failedToLoadExistingCheckIn',
            'Failed to load existing check-in data.'
          ),
        },
  });
};

export const useCheckInMeasurementsForDate = (date: string) => {
  return useQuery({
    queryKey: checkInKeys.dayCheckIn(date),
    queryFn: () => loadCheckInMeasurementsForDate(date),
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadExistingCheckIn',
        'Failed to load existing check-in data.'
      ),
    },
  });
};

export const useExistingCustomMeasurements = (date: string) => {
  return useQuery({
    queryKey: checkInKeys.existingCustom(date),
    queryFn: () => loadExistingCustomMeasurements(date),
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadExistingCustom',
        'Failed to load existing custom measurements.'
      ),
    },
  });
};

/**
 * Previous manual value per custom category, used as the check-in's
 * previous-value hints.
 *
 * Kept separate from `useExistingCustomMeasurements`, which answers what was
 * recorded on the selected day: the form needs both so a suggestion is never
 * mistaken for an actual value.
 */
export const useLatestManualCustomEntriesOnOrBefore = (date: string) => {
  return useQuery({
    queryKey: checkInKeys.latestManualCustom(date),
    queryFn: () => loadLatestManualCustomEntriesOnOrBefore(date),
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadPreviousCustom',
        'Failed to load previous custom values.'
      ),
    },
  });
};

export const useMostRecentMeasurement = (type: string) => {
  return useQuery({
    queryKey: checkInKeys.mostRecent(type),
    queryFn: () => getMostRecentMeasurement(type),
    meta: {
      errorMessage: i18n.t(
        'checkIn.failedToLoadMostRecent',
        'Failed to load most recent measurement.'
      ),
    },
  });
};

export const useDeleteCustomMeasurementMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string) => deleteCustomMeasurement(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
      queryClient.invalidateQueries({ queryKey: checkInKeys.all });
      queryClient.invalidateQueries({ queryKey: routinesKeys.all });
      queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
    },
    meta: {
      errorMessage: t(
        'checkIn.failedToDeleteMeasurement',
        'Failed to delete measurement.'
      ),
      successMessage: t(
        'checkIn.measurementDeletedSuccessfully',
        'Measurement deleted successfully.'
      ),
    },
  });
};

export const useUpdateCheckInMeasurementFieldMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: updateCheckInMeasurementField,
    onSuccess: async (_, { entry_date, id, field, value }) => {
      // Invalidation alone can reuse a pending initial read with no cached
      // row, letting a pre-delete response put the removed field back.
      const dayKey = checkInKeys.dayCheckIn(entry_date);
      await queryClient.cancelQueries({ queryKey: dayKey, exact: true });
      // Once the form drops its draft it reads this row immediately, before
      // the background refresh finishes (or even if that refresh fails).
      queryClient.setQueryData<CheckInMeasurementsResponse | null>(
        dayKey,
        (row) => (row?.id === id ? { ...row, [field]: value } : row)
      );
      queryClient.invalidateQueries({ queryKey: checkInKeys.all });
      queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
      queryClient.invalidateQueries({ queryKey: reportKeys.all });
      // The goal weight plan and the maintenance check read the weigh-in trend.
      queryClient.invalidateQueries({
        queryKey: onboardingKeys.goalWeightPlan(),
      });
      queryClient.invalidateQueries({
        queryKey: onboardingKeys.maintenanceRange(),
      });
    },
    meta: {
      errorMessage: t(
        'checkIn.failedToUpdateMeasurement',
        'Failed to update measurement.'
      ),
      successMessage: t(
        'checkIn.measurementUpdatedSuccessfully',
        'Measurement updated successfully.'
      ),
    },
  });
};

export const useSaveCheckInMeasurementsMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: saveCheckInMeasurements,
    onMutate: ({ entry_date }) => {
      const query = queryClient.getQueryCache().find({
        queryKey: checkInKeys.dayCheckIn(entry_date),
      });
      return query && { query, dataUpdateCount: query.state.dataUpdateCount };
    },
    onSuccess: (saved, { entry_date }, previous) => {
      const dayKey = checkInKeys.dayCheckIn(entry_date);
      const current = queryClient.getQueryCache().find({ queryKey: dayKey });
      // A failed read changes query state without replacing the data. A profile
      // switch can recreate the same date key with the same count on a new query.
      if (
        saved &&
        previous &&
        current === previous.query &&
        current.state.dataUpdateCount === previous.dataUpdateCount
      ) {
        queryClient.setQueryData(dayKey, saved);
      }
      queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
      queryClient.invalidateQueries({ queryKey: reportKeys.all });
      queryClient.invalidateQueries({
        queryKey: onboardingKeys.goalWeightPlan(),
      });
      queryClient.invalidateQueries({
        queryKey: onboardingKeys.maintenanceRange(),
      });
      return queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    },
    meta: {
      errorMessage: t(
        'checkIn.failedToSaveCheckIn',
        'Failed to save check-in data.'
      ),
      successMessage: t(
        'checkIn.checkInSavedSuccessfully',
        'Check-in data saved successfully!'
      ),
    },
  });
};

export const useSaveCustomMeasurementMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: saveCustomMeasurement,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
      queryClient.invalidateQueries({ queryKey: routinesKeys.all });
      return queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    },
    meta: {
      errorMessage: t(
        'checkIn.failedToSaveCustomMeasurement',
        'Failed to save custom measurement.'
      ),
    },
  });
};

export const useCreateCustomCategoryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: createCustomCategory,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    },
    meta: {
      errorMessage: t(
        'checkIn.failedToCreateCategory',
        'Failed to create category.'
      ),
    },
  });
};
