import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getOnboardingStatus,
  resetOnboardingStatus,
  setTargetWeight,
  skipOnboarding,
  submitOnboardingData,
} from '@/api/Onboarding/onboarding';
import { onboardingKeys } from '@/api/keys/onboarding';
import { useTranslation } from 'react-i18next';
import { userKeys } from '@/api/keys/admin';
import { OnboardingData } from '@/types/onboarding';
import { cycleKeys } from '@/hooks/useCycle';

export const useOnboardingStatus = (enabled: boolean) => {
  return useQuery({
    queryKey: onboardingKeys.status(),
    queryFn: getOnboardingStatus,
    enabled: enabled,
    staleTime: Infinity,
  });
};

export const useSubmitOnboarding = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (data: OnboardingData) => submitOnboardingData(data),
    onSuccess: () => {
      // Finishing as Female may have turned cycle on (#3487 step 7). The cycle
      // settings query is active across the app and still holds "no
      // settings", so refresh it too, or the Cycle tab waits for a reload.
      // Not awaited: finishing the wizard does not wait for it.
      void queryClient.invalidateQueries({ queryKey: cycleKeys.settings() });
      return queryClient.invalidateQueries({
        queryKey: onboardingKeys.status(),
      });
    },
    meta: {
      errorMessage: t(
        'onboarding.submissionFailed',
        'Could not save your plan. Please try again.'
      ),
      successMessage: t(
        'onboarding.planReady',
        'Your personalized plan is ready to go.'
      ),
    },
  });
};

export const useResetOnboarding = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: resetOnboardingStatus,
    onSuccess: () => {
      return queryClient.invalidateQueries({
        queryKey: onboardingKeys.status(),
      });
    },
    meta: {
      errorMessage: t(
        'goals.goalsSettings.errorResettingOnboarding',
        'Failed to reset onboarding status.'
      ),
      successMessage: t(
        'goals.goalsSettings.resetOnboardingSuccess',
        'Onboarding status has been reset.'
      ),
    },
  });
};

export const useSkipOnboarding = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: skipOnboarding,
    onSuccess: () => {
      return queryClient.invalidateQueries({
        queryKey: onboardingKeys.status(),
      });
    },
    meta: {
      errorMessage: t(
        'onboarding.skipFailed',
        'Could not skip onboarding. Please try again.'
      ),
    },
  });
};

export const useSetTargetWeight = (userId: string) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (targetWeightKg: number | null) =>
      setTargetWeight(targetWeightKg),
    onSuccess: () => {
      return queryClient.invalidateQueries({
        queryKey: userKeys.profile(userId),
      });
    },
    meta: {
      errorMessage: t(
        'goals.goalsSettings.goalWeightSaveFailed',
        'Failed to save goal weight.'
      ),
      successMessage: t(
        'goals.goalsSettings.goalWeightSaved',
        'Goal weight saved.'
      ),
    },
  });
};
