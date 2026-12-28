import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountGeneration } from '../offline/accountGeneration';
import type {
  BreathingPatternResponse,
  BreathingPatternsResponse,
  SaveBreathingPatternBody,
} from '@workspace/shared';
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
    onMutate: () => ({ startedUnder: accountGeneration() }),
    onSuccess: (saved: BreathingPatternResponse, _data, context) => {
      // A save made under an account that has gone is not shown on this one.
      if (context?.startedUnder !== accountGeneration()) return;
      // The saved pattern joins the list now, so choosing it does not depend on
      // the refresh succeeding.
      queryClient.setQueryData<BreathingPatternsResponse>(
        breathingPatternsQueryKey,
        (old) =>
          old && {
            ...old,
            patterns: [
              ...old.patterns.filter(({ id }) => id !== saved.id),
              saved,
            ],
          }
      );
      return refresh();
    },
  });
  const deleteMutation = useMutation({
    mutationFn: deleteBreathingPattern,
    onSuccess: refresh,
  });

  /** The saved pattern, or null when another account took over meanwhile. */
  const savePattern = async (body: SaveBreathingPatternBody) => {
    const startedUnder = accountGeneration();
    const saved = await saveMutation.mutateAsync(body);
    return startedUnder === accountGeneration() ? saved : null;
  };

  return {
    patterns: query.data?.patterns ?? [],
    canSave: query.isSuccess,
    savePattern,
    deletePattern: deleteMutation.mutateAsync,
    isSaving: saveMutation.isPending,
  };
}
