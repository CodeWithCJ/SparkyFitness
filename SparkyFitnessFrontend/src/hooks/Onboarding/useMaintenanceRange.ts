import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  MaintenanceRangeResponse,
  SetMaintenanceRangeBody,
} from '@workspace/shared';
import {
  dismissMaintenanceCard,
  getMaintenanceRange,
  getMaintenanceReview,
  saveMaintenanceRange,
} from '@/api/Onboarding/onboarding';
import { onboardingKeys } from '@/api/keys/onboarding';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';

/**
 * The person's maintenance range and which card to show. Owner only: nothing is
 * read while acting for someone else. The Goal Mode is part of the key, so a
 * switch to or from maintenance is picked up at once.
 */
export const useMaintenanceRange = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { goalMode, goalModeCustomPercentage, goalModeWeeklyChangeKg } =
    usePreferences();
  return useQuery({
    queryKey: [
      ...onboardingKeys.maintenanceRange(),
      goalMode,
      goalModeCustomPercentage,
      goalModeWeeklyChangeKg,
    ],
    queryFn: getMaintenanceRange,
    enabled: !isActingOnBehalf,
    meta: {
      errorMessage: t(
        'goals.maintenanceRange.loadFailed',
        'Failed to load the maintenance range.'
      ),
    },
  });
};

export const useMaintenanceReview = (enabled: boolean) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: onboardingKeys.maintenanceReview(),
    queryFn: getMaintenanceReview,
    enabled,
    meta: {
      errorMessage: t(
        'goals.maintenanceRange.reviewFailed',
        'Failed to load your last 4 weeks.'
      ),
    },
  });
};

export const useMaintenanceRangeActions = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: onboardingKeys.maintenanceRange(),
    });
  const meta = {
    errorMessage: t(
      'goals.maintenanceRange.saveFailed',
      'Could not save your range.'
    ),
  };
  const save = useMutation<
    MaintenanceRangeResponse,
    Error,
    SetMaintenanceRangeBody
  >({ mutationFn: saveMaintenanceRange, onSuccess: refresh, meta });
  const dismiss = useMutation({
    mutationFn: dismissMaintenanceCard,
    onSuccess: refresh,
    meta,
  });
  return { save, dismiss };
};
