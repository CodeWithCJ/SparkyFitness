import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchWorkoutCoachingSettings,
  saveWorkoutCoachingSettings,
} from '../services/api/workoutCoachingApi';
import { workoutCoachingSettingsQueryKey } from './queryKeys';

/**
 * Whether the "try a variation?" suggestion shows during a workout (#3167), and
 * a way to turn it off or on. It is an account setting shared with the web; it
 * stays on until the server says otherwise, so a server without it changes
 * nothing.
 */
export function useVariationSuggestions() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: workoutCoachingSettingsQueryKey,
    queryFn: fetchWorkoutCoachingSettings,
  });
  const mutation = useMutation({
    mutationFn: (value: boolean) =>
      saveWorkoutCoachingSettings({
        adaptive_suggestions: query.data?.adaptive_suggestions ?? true,
        variation_suggestions: value,
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(workoutCoachingSettingsQueryKey, saved);
    },
  });

  return {
    enabled: query.data?.variation_suggestions !== false,
    isLoading: query.isLoading,
    isUpdating: mutation.isPending,
    setEnabled: mutation.mutate,
  };
}
