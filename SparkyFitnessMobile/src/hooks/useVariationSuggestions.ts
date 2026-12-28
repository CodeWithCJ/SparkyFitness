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
      // Only this switch: the adaptive one is never written from a copy.
      saveWorkoutCoachingSettings({ variation_suggestions: value }),
    onSuccess: (saved) => {
      queryClient.setQueryData(workoutCoachingSettingsQueryKey, saved);
    },
  });

  return {
    // Off until the settings have loaded, so a prompt cannot show for an
    // account that turned it off; an older server that omits the field is on.
    enabled: query.isSuccess && query.data.variation_suggestions !== false,
    isLoading: query.isLoading,
    isUpdating: mutation.isPending,
    saveFailed: mutation.isError,
    setEnabled: mutation.mutate,
  };
}
