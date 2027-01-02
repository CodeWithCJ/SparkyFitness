import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  exerciseEntryKeys,
  exerciseKeys,
  exerciseSearchKeys,
  presetKeys,
  workoutCoachingKeys,
} from '@/api/keys/exercises';
import {
  bloodAlcoholKeys,
  caffeineKeys,
  dailyCompletenessKeys,
  dailyProgressKeys,
  diaryReportKeys,
  foodEntryKeys,
  foodEntryMealKeys,
  waterIntakeKeys,
} from '@/api/keys/diary';
import { checkInKeys, sleepKeys } from '@/api/keys/checkin';
import { chatbotKeys } from '@/api/keys/ai';
import { foodKeys, mealKeys } from '@/api/keys/meals';
import { userAiConfigKeys } from '@/api/keys/admin';
import { goalKeys } from '@/api/keys/goals';
import { reportKeys } from '@/api/keys/reports';
import { fastingKeys } from '@/api/keys/fasting';
import { runProgramKeys } from '@/api/keys/runPrograms';
import { externalProviderKeys } from '@/api/keys/settings';
import { garminKeys } from '@/api/keys/integrations';
import { achievementKeys } from '@/api/keys/achievements';
import { challengeKeys } from '@/api/keys/challenges';
import { injuryKeys } from '@/api/keys/injuries';

/**
 * After a Garmin sync: the provider list carries the Garmin status (last sync,
 * whether the Garmin service answered), and so does useGarminStatus.
 */
export const useGarminStatusInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: externalProviderKeys.lists() });
    queryClient.invalidateQueries({ queryKey: garminKeys.status });
  }, [queryClient]);
};

export const useDiaryInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
    queryClient.invalidateQueries({ queryKey: exerciseEntryKeys.all });
    queryClient.invalidateQueries({ queryKey: exerciseKeys.all });
    queryClient.invalidateQueries({ queryKey: injuryKeys.all });
    queryClient.invalidateQueries({ queryKey: presetKeys.all });
    queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
    queryClient.invalidateQueries({ queryKey: dailyCompletenessKeys.all });
    queryClient.invalidateQueries({ queryKey: foodEntryKeys.all });
    queryClient.invalidateQueries({ queryKey: foodEntryMealKeys.all });
    queryClient.invalidateQueries({ queryKey: diaryReportKeys.all });
    queryClient.invalidateQueries({ queryKey: foodKeys.all });
    queryClient.invalidateQueries({ queryKey: mealKeys.all });
    queryClient.invalidateQueries({ queryKey: waterIntakeKeys.all });
    // A linked water container logs a coffee as a food entry, so pressing "+"
    // moves the caffeine curve as surely as logging one by hand does.
    queryClient.invalidateQueries({ queryKey: caffeineKeys.all });
    queryClient.invalidateQueries({ queryKey: bloodAlcoholKeys.all });
    queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    queryClient.invalidateQueries({ queryKey: sleepKeys.all });
    queryClient.invalidateQueries({ queryKey: goalKeys.all });
    queryClient.invalidateQueries({ queryKey: reportKeys.all });
    queryClient.invalidateQueries({ queryKey: ['workoutPlanTemplates'] });
    queryClient.invalidateQueries({ queryKey: fastingKeys.all });
    queryClient.invalidateQueries({ queryKey: runProgramKeys.all });
    // Challenge scores come from workouts and steps.
    queryClient.invalidateQueries({ queryKey: challengeKeys.allStandings() });
    queryClient.invalidateQueries({ queryKey: achievementKeys.scored() });
  }, [queryClient]);
};

export const useChatInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: chatbotKeys.all,
    });
  }, [queryClient]);
};

export const useFoodEntryInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
    queryClient.invalidateQueries({ queryKey: foodEntryMealKeys.all });
    queryClient.invalidateQueries({ queryKey: foodEntryKeys.all });
    queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
    // Food is one of the Day completeness categories, so its pill must refresh
    // with the diary instead of waiting for the 5-minute staleTime.
    queryClient.invalidateQueries({ queryKey: dailyCompletenessKeys.all });
    queryClient.invalidateQueries({ queryKey: diaryReportKeys.all });
    queryClient.invalidateQueries({ queryKey: reportKeys.all });
    queryClient.invalidateQueries({ queryKey: foodKeys.all });
    queryClient.invalidateQueries({ queryKey: mealKeys.all });
    // A food entry created from a water container owns its water log row
    // (ON DELETE CASCADE), so deleting the food changes the day's water too.
    queryClient.invalidateQueries({ queryKey: waterIntakeKeys.all });
    // Caffeine kinetics is a derived view over the same entries: logging or
    // editing a coffee moves the whole curve, and its query is keyed by date
    // rather than by entry, so nothing else would refresh it. The blood
    // alcohol estimate is the same kind of view over the same entries.
    queryClient.invalidateQueries({ queryKey: caffeineKeys.all });
    queryClient.invalidateQueries({ queryKey: bloodAlcoholKeys.all });
    // Fasting auto-calculation and check-in measurements/status derive from food logs.
    // Logging or updating foods directly shifts fasting windows, eating windows, and check-in state.
    queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    queryClient.invalidateQueries({ queryKey: fastingKeys.all });
    queryClient.invalidateQueries({ queryKey: achievementKeys.scored() });
  }, [queryClient]);
};

export const useMealInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: mealKeys.all });
    queryClient.invalidateQueries({ queryKey: foodKeys.all });
    queryClient.invalidateQueries({ queryKey: foodEntryMealKeys.all });
    // The dated meal planner caches recipe names and calculated nutrition.
    // (Its key is spelled out: the planner hook imports this file.)
    queryClient.invalidateQueries({ queryKey: ['mealPlanner'] });
    queryClient.invalidateQueries({ queryKey: diaryReportKeys.all });
    queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
    queryClient.invalidateQueries({ queryKey: reportKeys.all });
    queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    queryClient.invalidateQueries({ queryKey: fastingKeys.all });
  }, [queryClient]);
};

export const useDailyProgressInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
    queryClient.invalidateQueries({
      queryKey: dailyProgressKeys.all,
    });
  }, [queryClient]);
};

export const useExerciseInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
    queryClient.invalidateQueries({ queryKey: exerciseKeys.all });
    // Library search results and their equipment filter list.
    queryClient.invalidateQueries({ queryKey: exerciseSearchKeys.all });
    queryClient.invalidateQueries({ queryKey: presetKeys.all });
    queryClient.invalidateQueries({ queryKey: ['workoutPlanTemplates'] });
    queryClient.invalidateQueries({ queryKey: exerciseEntryKeys.all });
    queryClient.invalidateQueries({ queryKey: injuryKeys.all });
    queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
    queryClient.invalidateQueries({ queryKey: goalKeys.all });
    queryClient.invalidateQueries({ queryKey: diaryReportKeys.all });
    queryClient.invalidateQueries({ queryKey: reportKeys.all });
    queryClient.invalidateQueries({ queryKey: runProgramKeys.all });
    queryClient.invalidateQueries({ queryKey: challengeKeys.allStandings() });
    queryClient.invalidateQueries({ queryKey: achievementKeys.scored() });
  }, [queryClient]);
};

/**
 * A run program change moves the workout the Diary offers, and a completion
 * can be linked to a diary entry, so the program, workout plan, diary progress
 * and exercise entry families refresh together.
 */
export const useRunProgramInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: runProgramKeys.all });
    queryClient.invalidateQueries({ queryKey: ['workoutPlanTemplates'] });
    queryClient.invalidateQueries({ queryKey: exerciseEntryKeys.all });
    queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
    queryClient.invalidateQueries({ queryKey: reportKeys.trainingCalendars });
    queryClient.invalidateQueries({ queryKey: reportKeys.allRaces });
  }, [queryClient]);
};

/**
 * Time off moves the program's dates, the week streak and the suggested
 * weights, so everything drawn from them refreshes with it.
 */
export const useTrainingBreakInvalidation = () => {
  const queryClient = useQueryClient();
  const invalidateProgram = useRunProgramInvalidation();

  return useCallback(() => {
    invalidateProgram();
    queryClient.invalidateQueries({ queryKey: reportKeys.all });
    queryClient.invalidateQueries({ queryKey: workoutCoachingKeys.all });
  }, [queryClient, invalidateProgram]);
};

export const useAiConfigInvalidation = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: userAiConfigKeys.all,
    });
  }, [queryClient]);
};
