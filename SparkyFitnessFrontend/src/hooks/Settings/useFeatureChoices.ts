import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChoiceFeatureKey, FeatureChoicesPatch } from '@workspace/shared';
import { featureChoicesKeys } from '@/api/keys/settings';
import {
  getFeatureChoices,
  updateFeatureChoices,
} from '@/api/Settings/featureChoices';
import { startedOn } from '@/utils/queryOwner';

/**
 * The person's explicit feature choices (#3487), both platforms; this
 * website reads `web`. While they load or after a failed load, `data` is
 * undefined, and from a server older than Features it is null: either way
 * every feature is at its default, so nothing disappears because of a network
 * error or an old server. Someone acting for the person reads the person's
 * own (the server answers 403 when their grant does not cover settings, and
 * the defaults apply).
 */
export function useFeatureChoicesQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: featureChoicesKeys.all,
    queryFn: getFeatureChoices,
    enabled: options?.enabled ?? true,
  });
}

/** Whether a choice switch can be used: only once the choices have loaded,
 * since a guess could undo one made elsewhere, and not on a server older than
 * Features, which cannot store one (Retry would never help there). */
export type FeatureChoiceState =
  'ready' | 'loading' | 'loadFailed' | 'serverTooOld';

/**
 * Saves a change to the choices, for one platform or both. Saves run one at a
 * time, so a quick off and on lands in order; each cancels the reads that
 * started before or during it (they can answer with the choices from before),
 * and an answer that arrives after another account took over is dropped.
 */
export function useUpdateFeatureChoices() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: 'feature-choices' },
    mutationFn: (change: FeatureChoicesPatch) => updateFeatureChoices(change),
    onMutate: async () => {
      const started = startedOn(queryClient, featureChoicesKeys.all);
      await queryClient.cancelQueries({ queryKey: featureChoicesKeys.all });
      return started;
    },
    onSuccess: async (data, _change, started) => {
      if (!started.isCurrent()) return;
      await queryClient.cancelQueries({ queryKey: featureChoicesKeys.all });
      if (started.isCurrent()) {
        queryClient.setQueryData(featureChoicesKeys.all, data);
      }
    },
  });
}

/** Turns one feature on or off on this website only. */
export function useSetWebFeatureChoice() {
  const query = useFeatureChoicesQuery();
  const { mutate, isPending } = useUpdateFeatureChoices();

  const state: FeatureChoiceState =
    query.data === null
      ? 'serverTooOld'
      : query.data !== undefined
        ? 'ready'
        : query.isError
          ? 'loadFailed'
          : 'loading';
  const setFeatureOn = useCallback(
    (feature: ChoiceFeatureKey, on: boolean) => {
      if (state !== 'ready') return;
      mutate({ web: { [feature]: on } });
    },
    [state, mutate]
  );
  const { refetch } = query;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);

  return { state, isPending, setFeatureOn, reload };
}
