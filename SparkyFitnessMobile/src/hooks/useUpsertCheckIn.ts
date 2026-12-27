import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { saveCheckIn } from '../offline/wellnessWrites';
import {
  goalWeightPlanQueryKey,
  latestMeasurementsOnOrBeforeRootQueryKey,
  measurementsQueryKey,
} from './queryKeys';
import { refreshHealthSyncCache } from './refreshHealthSyncCache';
import { addLog } from '../services/LogService';
import type { CheckInMeasurement } from '../types/measurements';

interface UpsertCheckInVars {
  entryDate: string;
  weight?: number | null;
  neck?: number | null;
  waist?: number | null;
  hips?: number | null;
  steps?: number | null;
  height?: number | null;
  bodyFatPercentage?: number | null;
  muscleMassKg?: number | null;
  boneMassKg?: number | null;
  bodyWaterPercentage?: number | null;
  bmr?: number | null;
}

export function useUpsertCheckIn(options?: { showErrorToast?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: UpsertCheckInVars) =>
      saveCheckIn(
        vars,
        queryClient.getQueryData<CheckInMeasurement>(
          measurementsQueryKey(vars.entryDate)
        )
      ),
    onSuccess: (data, vars) => {
      queryClient.setQueryData<CheckInMeasurement>(
        measurementsQueryKey(vars.entryDate),
        data
      );
      // The saved row may now be the newest value on or before any cached day at
      // or after it, so the whole carry-forward family has to be recomputed.
      // `staleTime` is Infinity app-wide, so a later cached day would otherwise
      // keep serving its pre-save suggestion.
      queryClient.invalidateQueries({
        queryKey: latestMeasurementsOnOrBeforeRootQueryKey,
      });
      // The goal weight plan is built from the weigh-in trend.
      queryClient.invalidateQueries({ queryKey: goalWeightPlanQueryKey });
      refreshHealthSyncCache(queryClient);
    },
    onError: (error) => {
      addLog(`Failed to upsert check-in: ${error}`, 'ERROR');
      // Standalone callers rely on this toast. Multi-mutation flows pass
      // showErrorToast:false so the orchestrating screen owns the single
      // user-facing error message.
      if (options?.showErrorToast !== false) {
        Toast.show({
          type: 'error',
          text1: t('checkIn.saveFailed', { defaultValue: 'Save failed' }),
          text2: t('checkIn.saveMessage', {
            defaultValue: 'Could not save measurements. Please try again.',
          }),
        });
      }
    },
  });
}
