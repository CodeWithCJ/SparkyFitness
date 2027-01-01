import { useQuery } from '@tanstack/react-query';
import { fetchExerciseById } from '../services/api/exerciseApi';

/**
 * The movement type chosen for an exercise, null to go by its name, or
 * undefined while it is still being read (offline it goes by the name).
 */
export function useExerciseMovementType(
  exerciseId?: string
): string | null | undefined {
  const { data, isLoading } = useQuery({
    queryKey: ['exerciseMovementType', exerciseId],
    queryFn: () => fetchExerciseById(exerciseId!),
    enabled: !!exerciseId,
  });
  return isLoading ? undefined : (data?.movement_type ?? null);
}
