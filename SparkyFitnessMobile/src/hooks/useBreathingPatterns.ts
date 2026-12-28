import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteBreathingPattern,
  fetchBreathingPatterns,
  saveBreathingPattern,
} from '../services/api/mindfulnessApi';

// Beside, not under, `mindfulness`: logging a session changes no pattern.
const breathingPatternsQueryKey = ['breathingPatterns'] as const;

/**
 * The person's saved breathing patterns, read only while the guide is open.
 * `canSave` is false until they load, and on a server too old to keep any; the
 * built-in and typed patterns work without them.
 */
export function useBreathingPatterns({ enabled }: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: breathingPatternsQueryKey,
    queryFn: fetchBreathingPatterns,
    enabled,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: breathingPatternsQueryKey });

  const saveMutation = useMutation({
    mutationFn: saveBreathingPattern,
    onSuccess: refresh,
  });
  const deleteMutation = useMutation({
    mutationFn: deleteBreathingPattern,
    onSuccess: refresh,
  });

  return {
    patterns: query.data?.patterns ?? [],
    canSave: query.isSuccess,
    savePattern: saveMutation.mutateAsync,
    deletePattern: deleteMutation.mutateAsync,
    isSaving: saveMutation.isPending,
  };
}
