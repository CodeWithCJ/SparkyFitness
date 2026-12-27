import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  AddRunnerRoutineRequest,
  RunnerRoutineId,
} from '@workspace/shared';
import {
  addRunnerRoutine,
  fetchRunnerRoutines,
} from '@/api/Exercises/runnerRoutines';
import { presetKeys } from '@/api/keys/exercises';
import { useExerciseInvalidation } from '@/hooks/useInvalidateKeys';

/** Under the preset list keys, so deleting or editing a preset refreshes it. */
export const useRunnerRoutinesQuery = () =>
  useQuery({
    queryKey: [...presetKeys.lists(), 'runnerRoutines'],
    queryFn: fetchRunnerRoutines,
  });

export const useAddRunnerRoutineMutation = () => {
  const { t } = useTranslation();
  const invalidate = useExerciseInvalidation();
  return useMutation({
    mutationFn: ({
      routineId,
      body,
    }: {
      routineId: RunnerRoutineId;
      body: AddRunnerRoutineRequest;
    }) => addRunnerRoutine(routineId, body),
    // Refreshed on failure too: the server keeps the exercises it added.
    onSettled: invalidate,
    meta: {
      successMessage: t(
        'runnerRoutines.added',
        'Added. Find it under your presets.'
      ),
    },
  });
};
