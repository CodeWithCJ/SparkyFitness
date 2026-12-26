import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MovementGuideResponse,
  SaveMovementGuideBody,
} from '@workspace/shared';
import {
  removeGuide,
  saveGuideOrQueue,
  withWaitingGuides,
} from '../offline/movementGuideOffline';
import { fetchMovementGuides } from '../services/api/movementGuidesApi';

export const movementGuidesQueryKey = ['movementGuides'] as const;

export function useMovementGuides(exerciseId: string | undefined) {
  const query = useQuery({
    queryKey: movementGuidesQueryKey,
    queryFn: async () => {
      try {
        return await withWaitingGuides(await fetchMovementGuides());
      } catch (error) {
        // A first guide saved offline exists before any list was ever read.
        const waiting = await withWaitingGuides({ guides: [] });
        if (waiting.guides.length === 0) throw error;
        return waiting;
      }
    },
    // The phone's copy and waiting saves are readable with no connection.
    networkMode: 'always',
  });
  const guides = (query.data?.guides ?? []).filter(
    (guide) => guide.exercise_id === exerciseId
  );
  return { ...query, guides };
}

export function useMovementGuideMutations() {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: movementGuidesQueryKey });
  return {
    save: useMutation({
      mutationFn: (body: SaveMovementGuideBody) => saveGuideOrQueue(body),
      networkMode: 'always',
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (guides: MovementGuideResponse[]) =>
        Promise.all(guides.map(removeGuide)),
      onSettled: refresh,
    }),
  };
}
