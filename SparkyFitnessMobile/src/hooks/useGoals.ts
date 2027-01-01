import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchDailyGoals,
  fetchGoalsRange,
  saveDailyGoals,
} from '../services/api/goalsApi';
import {
  fetchNutrientGoalPreferences,
  saveNutrientGoalPreference,
  type NutrientGoalPreference,
} from '../services/api/nutrientGoalPreferencesApi';
import {
  createGoalPreset,
  deleteGoalPreset,
  fetchGoalPresets,
  updateGoalPreset,
} from '../services/api/goalPresetsApi';
import {
  createWeeklyGoalPlan,
  deleteWeeklyGoalPlan,
  fetchWeeklyGoalPlans,
  updateWeeklyGoalPlan,
} from '../services/api/weeklyGoalPlansApi';
import { fetchDietPhases, saveDietPhases } from '../services/api/dietPhasesApi';
import type { SaveDietPhasesBody } from '@workspace/shared';
import type { DailyGoals, GoalPreset, WeeklyGoalPlan } from '../types/goals';
import {
  dailySummaryRootQueryKey,
  goalPresetsQueryKey,
  goalsQueryKey,
  goalsRangeQueryKey,
  nutrientGoalPreferencesQueryKey,
  weeklyGoalPlansQueryKey,
  dietPhasesQueryKey,
  maintenanceRangeQueryKey,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export function useGoalsQuery(date: string, { enabled = true } = {}) {
  const query = useQuery({
    queryKey: goalsQueryKey(date),
    queryFn: () => fetchDailyGoals(date),
    enabled,
  });
  return {
    goals: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** Today's goal after adaptive/dynamic adjustments, which differs from the saved row. */
export function useAdjustedDailyGoal(date: string, enabled: boolean) {
  const query = useQuery({
    queryKey: goalsRangeQueryKey(date, date, true),
    queryFn: () => fetchGoalsRange(date, date, true),
    enabled,
  });
  return {
    adjustedGoal: query.data?.[date],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useSaveGoalsMutation() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({
      date,
      goals,
      cascade,
    }: {
      date: string;
      goals: DailyGoals;
      cascade: boolean;
    }) => saveDailyGoals(date, goals, cascade),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['goals'] });
      queryClient.invalidateQueries({ queryKey: ['goalsRange'] });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootQueryKey });
    },
  });
  return {
    saveGoals: mutation.mutateAsync,
    isPending: mutation.isPending,
  };
}

export function useNutrientGoalPreferences({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: nutrientGoalPreferencesQueryKey,
    queryFn: fetchNutrientGoalPreferences,
    enabled,
  });
  return { directions: query.data, isLoading: query.isLoading };
}

export function useSaveNutrientGoalPreferences() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (
      updates: { key: string; preference: NutrientGoalPreference }[]
    ) => {
      for (const { key, preference } of updates) {
        await saveNutrientGoalPreference(key, preference);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: nutrientGoalPreferencesQueryKey,
      });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootQueryKey });
    },
  });
  return mutation.mutateAsync;
}

export function useGoalPresets({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: goalPresetsQueryKey,
    queryFn: fetchGoalPresets,
    enabled,
  });
  return { presets: query.data ?? [], isLoading: query.isLoading };
}

// Presets and weekly plans decide which goal applies on a given day, so any
// change to them can change the resolved goals everywhere.
const invalidateResolvedGoals = (
  queryClient: ReturnType<typeof useQueryClient>
) => {
  queryClient.invalidateQueries({ queryKey: ['goals'] });
  queryClient.invalidateQueries({ queryKey: ['goalsRange'] });
  queryClient.invalidateQueries({ queryKey: dailySummaryRootQueryKey });
};

export function useGoalPresetMutations() {
  const queryClient = useQueryClient();
  const onSettled = () => {
    queryClient.invalidateQueries({ queryKey: goalPresetsQueryKey });
    queryClient.invalidateQueries({ queryKey: weeklyGoalPlansQueryKey });
    invalidateResolvedGoals(queryClient);
  };
  const create = useMutation({ mutationFn: createGoalPreset, onSettled });
  const update = useMutation({
    mutationFn: ({ id, preset }: { id: string; preset: GoalPreset }) =>
      updateGoalPreset(id, preset),
    onSettled,
  });
  const remove = useMutation({ mutationFn: deleteGoalPreset, onSettled });
  return {
    createPreset: create.mutateAsync,
    updatePreset: update.mutateAsync,
    deletePreset: remove.mutateAsync,
    isPending: create.isPending || update.isPending || remove.isPending,
  };
}

export function useWeeklyGoalPlans({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: weeklyGoalPlansQueryKey,
    queryFn: fetchWeeklyGoalPlans,
    enabled,
  });
  return { plans: query.data ?? [], isLoading: query.isLoading };
}

export function useWeeklyGoalPlanMutations() {
  const queryClient = useQueryClient();
  const onSettled = () => {
    queryClient.invalidateQueries({ queryKey: weeklyGoalPlansQueryKey });
    invalidateResolvedGoals(queryClient);
  };
  const create = useMutation({ mutationFn: createWeeklyGoalPlan, onSettled });
  const update = useMutation({
    mutationFn: ({ id, plan }: { id: string; plan: WeeklyGoalPlan }) =>
      updateWeeklyGoalPlan(id, plan),
    onSettled,
  });
  const remove = useMutation({ mutationFn: deleteWeeklyGoalPlan, onSettled });
  return {
    createPlan: create.mutateAsync,
    updatePlan: update.mutateAsync,
    deletePlan: remove.mutateAsync,
    isPending: create.isPending || update.isPending || remove.isPending,
  };
}

export function useDietPhases({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: dietPhasesQueryKey,
    queryFn: fetchDietPhases,
    enabled,
  });
  // The list is read against today's date: a new day on return shows it.
  useRefetchOnFocus(query.refetch, enabled);
  return {
    dietPhases: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** Saves the whole plan; phases decide each day's Goal Mode. */
export function useSaveDietPhases() {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (body: SaveDietPhasesBody) => saveDietPhases(body),
    onSuccess: (data) => {
      queryClient.setQueryData(dietPhasesQueryKey, data);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: dietPhasesQueryKey });
      // A maintenance phase from today changes the maintenance card.
      queryClient.invalidateQueries({ queryKey: maintenanceRangeQueryKey });
      invalidateResolvedGoals(queryClient);
    },
  });
  return { savePhases: save.mutateAsync, isPending: save.isPending };
}
