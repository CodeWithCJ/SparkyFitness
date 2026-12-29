import { HttpApiError } from '@/api/api';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { dailyProgressKeys } from '@/api/keys/diary';
import { exerciseEntryKeys } from '@/api/keys/exercises';
import { reportKeys } from '@/api/keys/reports';
import {
  applyTrainingWeek,
  suggestTrainingWeek,
  undoTrainingWeek,
} from '@/api/Exercises/trainingPlanner';
import { workoutPlanKeys } from '@/hooks/Exercises/useWorkoutPlans';

/** The card shows a failure itself. */
const meta = { silentError: true };

/** Looks for better lifting days, and applies or undoes them. */
export const useTrainingPlanner = () => {
  const queryClient = useQueryClient();
  // Moved days change the plan, the calendar and, in prefill mode, the diary
  // entries the server writes ahead.
  const refresh = () => {
    for (const queryKey of [
      workoutPlanKeys.all,
      reportKeys.trainingCalendars,
      exerciseEntryKeys.all,
      dailyProgressKeys.all,
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
  return {
    suggest: useMutation({ mutationFn: suggestTrainingWeek, meta }),
    // Also after a refusal: it means what is on screen is out of date.
    apply: useMutation({
      mutationFn: applyTrainingWeek,
      onSettled: refresh,
      meta,
    }),
    undo: useMutation({
      mutationFn: undoTrainingWeek,
      onSettled: refresh,
      meta,
    }),
  };
};

/** The server refused because the training is not what it was any more. */
export const isTrainingChanged = (error: unknown): boolean =>
  error instanceof HttpApiError && error.status === 409;
