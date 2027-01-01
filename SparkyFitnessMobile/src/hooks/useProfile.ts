import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchGoalWeightPlan,
  fetchProfile,
  saveTargetWeight,
  updateTargetBodyFat,
} from '../services/api/profileApi';
import { goalWeightPlanQueryKey, profileQueryKey } from './queryKeys';

export function useProfile(enabled = true) {
  const query = useQuery({
    queryKey: profileQueryKey,
    queryFn: fetchProfile,
    enabled,
    staleTime: 1000 * 60 * 30, // 30 minutes - profile rarely changes
  });

  return {
    profile: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface SaveTargetWeightInput {
  targetWeightKg: number | null;
  /** YYYY-MM-DD, null to remove the date, or omitted to keep it. */
  targetDate?: string | null;
}

/** Saves or clears the goal weight (kg) and its date, and refreshes the profile, charts and plan. */
export function useSetTargetWeight() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ targetWeightKg, targetDate }: SaveTargetWeightInput) =>
      saveTargetWeight(targetWeightKg, targetDate),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: profileQueryKey }),
        queryClient.invalidateQueries({ queryKey: goalWeightPlanQueryKey }),
      ]),
  });

  return {
    saveTargetWeight: mutation.mutateAsync,
    isSaving: mutation.isPending,
  };
}

/** The goal weight plan; off until a goal weight is saved. */
export function useGoalWeightPlan(enabled: boolean) {
  const query = useQuery({
    queryKey: goalWeightPlanQueryKey,
    queryFn: fetchGoalWeightPlan,
    enabled,
    // The app keeps queries fresh forever, but the plan moves with weigh-ins
    // and the day, so it is read again each time the screen opens.
    refetchOnMount: 'always',
  });
  return { plan: query.data, isLoading: query.isLoading };
}

/** Saves or clears the body fat goal, then refreshes the profile it is read from. */
export function useSetTargetBodyFat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetBodyFatPercentage: number | null) =>
      updateTargetBodyFat(targetBodyFatPercentage),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: profileQueryKey }),
  });
}
