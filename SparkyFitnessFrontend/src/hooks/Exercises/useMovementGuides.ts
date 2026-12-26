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
      mutationFn: (ids: string[]) =>
        Promise.all(ids.map((id) => deleteMovementGuide(id))),
      onSettled: refresh,
    }),
  };
}
