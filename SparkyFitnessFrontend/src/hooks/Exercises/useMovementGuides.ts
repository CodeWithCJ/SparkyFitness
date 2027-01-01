import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SaveMovementGuideBody } from '@workspace/shared';
import {
  deleteMovementGuide,
  fetchMovementGuides,
  saveMovementGuide,
} from '@/api/Exercises/movementGuides';

const movementGuideKeys = {
  all: ['movement-guides'] as const,
  exercise: (id: string) => ['movement-guides', id] as const,
};

export const useMovementGuides = (exerciseId: string) =>
  useQuery({
    queryKey: movementGuideKeys.exercise(exerciseId),
    queryFn: () => fetchMovementGuides(exerciseId),
  });

export const useAllMovementGuides = (enabled = true) =>
  useQuery({
    queryKey: movementGuideKeys.all,
    queryFn: () => fetchMovementGuides(),
    enabled,
  });

export function useMovementGuideMutations() {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: movementGuideKeys.all });
  return {
    save: useMutation({
      mutationFn: (body: SaveMovementGuideBody) => saveMovementGuide(body),
      onSuccess: refresh,
    }),
    remove: useMutation({
      // Every delete settles before the list is read again.
      mutationFn: async (ids: string[]) => {
        const results = await Promise.allSettled(
          ids.map((id) => deleteMovementGuide(id))
        );
        const failed = results.find((r) => r.status === 'rejected');
        if (failed) throw failed.reason;
      },
      onSettled: refresh,
    }),
  };
}
