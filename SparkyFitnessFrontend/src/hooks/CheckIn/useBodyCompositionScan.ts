import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  importBodyComposition,
  scanBodyComposition,
} from '@/api/CheckIn/bodyCompositionService';
import { checkInKeys } from '@/api/keys/checkin';
import { dailyProgressKeys } from '@/api/keys/diary';
import { onboardingKeys } from '@/api/keys/onboarding';
import { reportKeys } from '@/api/keys/reports';

export const useScanBodyComposition = () =>
  useMutation({
    mutationFn: ({
      document,
      mimeType,
    }: {
      document: string;
      mimeType: string;
    }) => scanBodyComposition(document, mimeType),
    // No toast: the dialog shows a failure inline.
    meta: { silentError: true },
  });

export const useImportBodyComposition = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: importBodyComposition,
    // A failed request may still have been saved, so refetch either way.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: checkInKeys.all });
      queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
      queryClient.invalidateQueries({ queryKey: reportKeys.all });
      queryClient.invalidateQueries({
        queryKey: onboardingKeys.goalWeightPlan(),
      });
      queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
    },
    meta: {
      errorMessage: t(
        'checkIn.bodyScan.saveFailed',
        'Could not save these measurements.'
      ),
    },
  });
};
