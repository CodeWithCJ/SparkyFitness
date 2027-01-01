import { useQuery } from '@tanstack/react-query';
import { fetchExerciseById } from '../services/api/exerciseApi';

/** The movement type chosen for an exercise, or null to go by its name. */
export function useExerciseMovementType(exerciseId?: string): string | null {
  const { data } = useQuery({
    queryKey: ['exerciseMovementType', exerciseId],
    queryFn: () => fetchExerciseById(exerciseId!),
    enabled: !!exerciseId,
  });
  return data?.movement_type ?? null;
}
