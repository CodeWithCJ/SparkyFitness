import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { goalKeys } from '@/api/keys/goals';
import { dailyProgressKeys, waterIntakeKeys } from '@/api/keys/diary';
import { onboardingKeys } from '@/api/keys/onboarding';
import { reportKeys } from '@/api/keys/reports';
import type { QueryClient } from '@tanstack/react-query';

import { loadGoals, saveGoals } from '@/api/Goals/goals';
import {
  createGoalPreset,
  deleteGoalPreset,
  getGoalPresets,
  updateGoalPreset,
} from '@/api/Goals/goals';
import {
  createWeeklyGoalPlan,
  deleteWeeklyGoalPlan,
  getWeeklyGoalPlans,
  updateWeeklyGoalPlan,
} from '@/api/Goals/goals';
import { fetchDietPhases, saveDietPhases } from '@/api/Goals/dietPhases';
import { HttpApiError } from '@/api/api';
import { toast } from '@/hooks/use-toast';
import { startedOn } from '@/utils/queryOwner';
import type { DietPhasesResponse, SaveDietPhasesBody } from '@workspace/shared';
import type { ExpandedGoals, GoalPreset, WeeklyGoalPlan } from '@/types/goals';
import { DEFAULT_GOALS } from '@/constants/goals';

import i18n from 'i18next';
// --- DAILY GOALS ---

export const useDailyGoals = (date: string) => {
  return useQuery<ExpandedGoals>({
    queryKey: goalKeys.daily.byDate(date),
    queryFn: async () => {
      const data = await loadGoals(date);
      return (data as ExpandedGoals) || DEFAULT_GOALS;
    },
    placeholderData: (previousData) => previousData,
  });
};

export const useDailyGoalsRange = (
  startDate: string,
  endDate: string,
  enabled: boolean = true,
  adjust: boolean = false // Reports use raw stored goals — stable, never jumps on settings change
) => {
  return useQuery<Record<string, ExpandedGoals>>({
    queryKey: goalKeys.daily.byDate(startDate, endDate, adjust),
    queryFn: async () => {
      const data = await loadGoals(startDate, endDate, adjust);
      return (data as Record<string, ExpandedGoals>) || {};
    },
    placeholderData: (previousData) => previousData,
    enabled: enabled,
  });
};

export const useGoalPresets = () => {
  return useQuery({
    queryKey: goalKeys.presets.all(),
    queryFn: getGoalPresets,
    meta: {
      errorMessage: i18n.t(
        'hooks.useGoals.failedToLoadGoalPresets',
        'Failed to load goal presets.'
      ),
    },
  });
};

export const useSaveGoalsMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      date,
      goals,
      cascade,
    }: {
      date: string;
      goals: ExpandedGoals;
      cascade: boolean;
    }) => saveGoals(date, goals, cascade),
    onSuccess: () => {
      // The goal weight plan reads the calorie goal's pace.
      void queryClient.invalidateQueries({
        queryKey: onboardingKeys.goalWeightPlan(),
      });
      return queryClient.invalidateQueries({
        queryKey: goalKeys.daily.all(),
      });
    },
    meta: {
      successMessage: t(
        'goals.goalsSettings.goalsUpdatedSuccess',
        'Goals updated and will apply for the next 6 months (or until your next future goal)'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorSavingGoals',
        'An unexpected error occurred while saving goals'
      ),
    },
  });
};

// --- GOAL PRESETS ---

export const useCreatePresetMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (presetData: GoalPreset) => createGoalPreset(presetData),
    onSuccess: () => {
      return queryClient.invalidateQueries({
        queryKey: goalKeys.presets.all(),
      });
    },
    meta: {
      successMessage: t(
        'goals.goalsSettings.presetCreatedSuccess',
        'Goal preset created successfully.'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorSavingPreset',
        'Failed to save goal preset.'
      ),
    },
  });
};

export const useUpdatePresetMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: GoalPreset }) =>
      updateGoalPreset(id, data),
    onSuccess: () =>
      invalidateResolvedGoals(queryClient, goalKeys.presets.all()),
    meta: {
      successMessage: t(
        'goals.goalsSettings.presetUpdatedSuccess',
        'Goal preset updated successfully.'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorSavingPreset',
        'Failed to save goal preset.'
      ),
    },
  });
};

export const useDeletePresetMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (id: string) => deleteGoalPreset(id),
    onSuccess: () =>
      invalidateResolvedGoals(queryClient, goalKeys.presets.all()),
    meta: {
      successMessage: t(
        'goals.goalsSettings.presetDeletedSuccess',
        'Goal preset deleted successfully.'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorDeletingPreset',
        'Failed to delete goal preset.'
      ),
    },
  });
};

/**
 * A preset or weekly plan decides which goal a day uses, so changing one also
 * changes the day's resolved goal, the Diary summary and report goal lines.
 */
const invalidateResolvedGoals = (
  queryClient: QueryClient,
  ownKey: readonly unknown[]
) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ownKey }),
    queryClient.invalidateQueries({ queryKey: goalKeys.daily.all() }),
    queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all }),
    queryClient.invalidateQueries({ queryKey: reportKeys.all }),
    queryClient.invalidateQueries({ queryKey: waterIntakeKeys.all }),
    // The resolved water goal sits outside waterIntakeKeys.all.
    queryClient.invalidateQueries({ queryKey: ['goals', 'water'] }),
  ]);

// --- WEEKLY GOAL PLANS ---

export const useWeeklyGoalPlans = () => {
  return useQuery({
    queryKey: goalKeys.plans.all(),
    queryFn: getWeeklyGoalPlans,
    meta: {
      errorMessage: i18n.t(
        'hooks.useGoals.failedToLoadWeeklyPlans',
        'Failed to load weekly plans.'
      ),
    },
  });
};
export const useCreateWeeklyPlanMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (planData: WeeklyGoalPlan) => createWeeklyGoalPlan(planData),
    onSuccess: () => invalidateResolvedGoals(queryClient, goalKeys.plans.all()),
    meta: {
      successMessage: t(
        'goals.goalsSettings.weeklyPlanCreatedSuccess',
        'Weekly plan created successfully.'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorSavingWeeklyPlan',
        'Failed to save weekly plan.'
      ),
    },
  });
};

export const useUpdateWeeklyPlanMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: WeeklyGoalPlan }) =>
      updateWeeklyGoalPlan(id, data),
    onSuccess: () => invalidateResolvedGoals(queryClient, goalKeys.plans.all()),
    meta: {
      successMessage: t(
        'goals.goalsSettings.weeklyPlanUpdatedSuccess',
        'Weekly plan updated successfully.'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorSavingWeeklyPlan',
        'Failed to save weekly plan.'
      ),
    },
  });
};

export const useDeleteWeeklyPlanMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (id: string) => deleteWeeklyGoalPlan(id),
    onSuccess: () => invalidateResolvedGoals(queryClient, goalKeys.plans.all()),
    meta: {
      successMessage: t(
        'goals.goalsSettings.weeklyPlanDeletedSuccess',
        'Weekly plan deleted successfully.'
      ),
      errorMessage: t(
        'goals.goalsSettings.errorDeletingWeeklyPlan',
        'Failed to delete weekly plan.'
      ),
    },
  });
};

// --- DIET PHASES ---

export const useDietPhases = () => {
  return useQuery<DietPhasesResponse>({
    queryKey: goalKeys.dietPhases(),
    queryFn: fetchDietPhases,
    meta: {
      errorMessage: i18n.t(
        'goals.dietPhases.loadError',
        'Failed to load diet phases.'
      ),
    },
  });
};

/** The message for a refused plan, by the server's `code`. */
function dietPhaseErrorMessage(error: unknown): string {
  const code = error instanceof HttpApiError ? error.code : undefined;
  if (code === 'overlap') {
    return i18n.t(
      'goals.dietPhases.errorOverlap',
      'Phases overlap: each day can belong to one phase only.'
    );
  }
  if (code === 'past_locked') {
    return i18n.t(
      'goals.dietPhases.errorPastLocked',
      'Past days keep the settings they were logged with. A phase that has started can only change from today on.'
    );
  }
  return i18n.t('goals.dietPhases.saveError', 'Failed to save diet phases.');
}

/**
 * Saves the whole plan. Phases decide each day's Goal Mode, so the resolved
 * goals, the Diary summary and reports are refreshed with it.
 */
export const useSaveDietPhasesMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (body: SaveDietPhasesBody) => saveDietPhases(body),
    onMutate: () => startedOn(queryClient, goalKeys.dietPhases()),
    onSuccess: (data, _body, started) => {
      // An account switch while the save was in flight: its answer is not for
      // whoever is on screen now.
      if (!started.isCurrent()) return;
      queryClient.setQueryData(goalKeys.dietPhases(), data);
      // Entering or leaving a maintenance phase changes the maintenance card.
      queryClient.invalidateQueries({
        queryKey: onboardingKeys.maintenanceRange(),
      });
      return invalidateResolvedGoals(queryClient, goalKeys.dietPhases());
    },
    onError: (error) => {
      toast({
        title: t('goals.dietPhases.saveErrorTitle', 'Diet phases not saved'),
        description: dietPhaseErrorMessage(error),
        variant: 'destructive',
      });
    },
    meta: {
      successMessage: t('goals.dietPhases.saved', 'Diet phases saved.'),
    },
  });
};
