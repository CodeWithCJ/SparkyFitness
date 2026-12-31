import type { QueryClient } from '@tanstack/react-query';
import {
  customReportDataQueryKeyRoot,
  glucoseContextQueryKeyRoot,
  exerciseHistoryQueryKey,
  exerciseHistoryResetQueryKey,
  exerciseStatsQueryKeyRoot,
  suggestedExercisesQueryKey,
  bikesQueryKey,
  dailySummaryQueryKey,
  dailySummaryRootQueryKey,
  dailySummaryRangeRootQueryKey,
  workoutSessionQueryKeyRoot,
  workoutLocationsQueryKey,
  strengthVolumeRootQueryKey,
  muscleRecoveryQueryKey,
  trainingCalendarRootQueryKey,
  trainingLoadRootQueryKey,
  fitnessFatigueRootQueryKey,
  dailyScoresRootQueryKey,
  mobilitySessionsRootQueryKey,
  powerCurveRootQueryKey,
  zone2TrendRootQueryKey,
  fitnessTestsQueryKey,
  hybridRaceLastAttemptQueryKeyRoot,
  injuriesQueryKey,
} from './queryKeys';

export function invalidateExerciseCache(
  queryClient: QueryClient,
  entryDate: string
) {
  void queryClient.invalidateQueries({
    queryKey: customReportDataQueryKeyRoot,
  });
  void queryClient.invalidateQueries({ queryKey: glucoseContextQueryKeyRoot });
  void queryClient.invalidateQueries({
    queryKey: [...workoutLocationsQueryKey],
  });
  void queryClient.invalidateQueries({
    queryKey: [...exerciseHistoryQueryKey],
  });
  queryClient.removeQueries({
    queryKey: [...exerciseHistoryQueryKey],
    type: 'inactive',
  });
  queryClient.setQueryData(exerciseHistoryResetQueryKey, Date.now());
  void queryClient.invalidateQueries({
    queryKey: [...suggestedExercisesQueryKey],
  });
  void queryClient.invalidateQueries({
    queryKey: [...exerciseStatsQueryKeyRoot],
  });
  void queryClient.invalidateQueries({
    queryKey: [...strengthVolumeRootQueryKey],
  });
  // Credited exercise counts toward a finished day's allowance, so the weekly
  // budget shown on later days' summaries changes too. Marked stale only: the
  // day and range reads below already refetch, so a screen on one of them does
  // not fetch twice.
  void queryClient.invalidateQueries({
    queryKey: dailySummaryRootQueryKey,
    refetchType: 'none',
  });
  void queryClient.invalidateQueries({ queryKey: muscleRecoveryQueryKey });
  void queryClient.invalidateQueries({
    queryKey: dailySummaryQueryKey(entryDate),
  });
  // Burned calories change the day's budget in reports over a range of days.
  void queryClient.invalidateQueries({
    queryKey: [...dailySummaryRangeRootQueryKey],
  });
  void queryClient.invalidateQueries({ queryKey: ['goalsRange'] });
  // Every cached single-session read, by prefix. Watch telemetry lands on an
  // entry AFTER the workout is saved, so a screen already showing that session
  // — the completion summary most of all, which opens the moment a workout
  // ends — holds a copy with no heart rate in it. Without this the figures
  // appear only on a later visit, which reads as them not working at all.
  void queryClient.invalidateQueries({
    queryKey: [...workoutSessionQueryKeyRoot],
  });
  // A re-synced run can gain a track, so what it holds as a fitness test
  // is read again.
  void queryClient.invalidateQueries({
    queryKey: [...fitnessTestsQueryKey, 'fromActivity'],
  });
  // Bike totals and component wear are derived from the linked entries.
  void queryClient.invalidateQueries({ queryKey: [...bikesQueryKey] });
  // A cardio session read from the list or already open (distance, stride,
  // effort, pace series) and the trends built from the same entries.
  void queryClient.invalidateQueries({ queryKey: ['cardioSessionDetail'] });
  void queryClient.invalidateQueries({ queryKey: ['cardioSessions'] });
  void queryClient.invalidateQueries({
    queryKey: mobilitySessionsRootQueryKey,
  });
  // The attempt a hybrid race is compared with is read from saved workouts.
  void queryClient.invalidateQueries({
    queryKey: [...hybridRaceLastAttemptQueryKeyRoot],
  });
  void queryClient.invalidateQueries({
    queryKey: ['activeWorkoutPlan'],
  });
  void queryClient.invalidateQueries({
    queryKey: ['workoutPlanTemplates'],
  });
  // An injury's training totals (running distance, lifting sets) come from the
  // diary's workouts, and every injury read starts with this prefix.
  void queryClient.invalidateQueries({ queryKey: [...injuriesQueryKey] });
  // Load, readiness and the plan calendar are all worked out from the diary's
  // workouts, so a saved, edited or deleted workout changes every one of them.
  for (const queryKey of [
    trainingLoadRootQueryKey,
    fitnessFatigueRootQueryKey,
    dailyScoresRootQueryKey,
    trainingCalendarRootQueryKey,
    powerCurveRootQueryKey,
    zone2TrendRootQueryKey,
  ]) {
    void queryClient.invalidateQueries({ queryKey: [...queryKey] });
  }
}
