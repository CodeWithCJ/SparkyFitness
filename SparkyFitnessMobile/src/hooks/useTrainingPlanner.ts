import { useMutation } from '@tanstack/react-query';
import {
  applyTrainingWeek,
  suggestTrainingWeek,
  undoTrainingWeek,
} from '../services/api/trainingPlannerApi';
import { useInvalidateWorkoutPlans } from './useWorkoutPlans';

/**
 * Looks for better lifting days, and applies or undoes them. What is on screen
 * is refreshed after a refusal too: it means it was out of date.
 */
export function useTrainingPlanner() {
  const refresh = useInvalidateWorkoutPlans();
  return {
    suggest: useMutation({ mutationFn: suggestTrainingWeek }),
    apply: useMutation({ mutationFn: applyTrainingWeek, onSettled: refresh }),
    undo: useMutation({ mutationFn: undoTrainingWeek, onSettled: refresh }),
  };
}
