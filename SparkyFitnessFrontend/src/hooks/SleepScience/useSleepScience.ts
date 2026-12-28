import { sleepScienceKeys } from '@/api/keys/sleepScience';
import {
  calculateBaseline,
  getBedtime,
  getChronotype,
  getDailyNeed,
  getDataSufficiency,
  getEnergyCurve,
  getSleepDebt,
} from '@/api/SleepScience/sleepScience';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

export const useSleepDebtQuery = (targetUserId?: string) => {
  return useQuery({
    queryKey: sleepScienceKeys.sleepDebt(targetUserId),
    queryFn: () => getSleepDebt(targetUserId),
    staleTime: 5 * 60 * 1000, // 5 min
  });
};

export const useDailyNeedQuery = (date?: string, targetUserId?: string) => {
  return useQuery({
    queryKey: sleepScienceKeys.dailyNeed(
      date ?? 'server-default',
      targetUserId
    ),
    queryFn: () => getDailyNeed(date, targetUserId),
    staleTime: 5 * 60 * 1000,
  });
};

export const useBedtimeQuery = (targetUserId?: string) => {
  return useQuery({
    queryKey: sleepScienceKeys.bedtime(targetUserId),
    queryFn: () => getBedtime(targetUserId),
    // The bedtime in settings is part of the answer and can just have changed.
    staleTime: 0,
    // A report left open past midnight still shows "tonight".
    refetchInterval: 15 * 60 * 1000,
  });
};

export const useEnergyCurveQuery = (targetUserId?: string) => {
  return useQuery({
    queryKey: sleepScienceKeys.energyCurve(targetUserId),
    queryFn: () => getEnergyCurve(targetUserId),
    staleTime: 5 * 60 * 1000,
  });
};

export const useChronotypeQuery = (targetUserId?: string) => {
  return useQuery({
    queryKey: sleepScienceKeys.chronotype(targetUserId),
    queryFn: () => getChronotype(targetUserId),
    staleTime: 30 * 60 * 1000, // 30 min — stable data
  });
};

export const useDataSufficiencyQuery = (targetUserId?: string) => {
  return useQuery({
    queryKey: sleepScienceKeys.dataSufficiency(targetUserId),
    queryFn: () => getDataSufficiency(targetUserId),
    staleTime: 10 * 60 * 1000,
  });
};

export const useCalculateBaselineMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (windowDays?: number) => calculateBaseline(windowDays),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: sleepScienceKeys.all });
    },
    meta: {
      successMessage: t(
        'sleepScience.baselineCalculated',
        'Sleep need baseline calculated successfully'
      ),
      errorMessage: t(
        'sleepScience.baselineError',
        'Failed to calculate sleep need baseline'
      ),
    },
  });
};
