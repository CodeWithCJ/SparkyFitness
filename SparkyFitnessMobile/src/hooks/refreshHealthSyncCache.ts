import type { QueryClient } from '@tanstack/react-query';
import {
  adaptiveTdeeRangeQueryKeyRoot,
  bloodAlcoholRootQueryKey,
  bloodPressureRootQueryKey,
  bodyBatteryStressRootQueryKey,
  customReportDataQueryKeyRoot,
  exerciseHistoryResetQueryKey,
  exerciseStatsQueryKeyRoot,
  glucoseSamplesQueryKeyRoot,
  glucoseContextQueryKeyRoot,
  customMeasurementsRootQueryKey,
  skinTemperatureQueryKeyRoot,
  sleepDayQueryKeyRoot,
  sleepNeedQueryKey,
  sleepRangeQueryKeyRoot,
  vo2MaxRangeQueryKeyRoot,
  heartRateRangeQueryKeyRoot,
  heartRateReportQueryKeyRoot,
  heartRateSamplesQueryKeyRoot,
  heartRateDaySleepQueryKeyRoot,
  shoesQueryKey,
  mobilitySessionsRootQueryKey,
  watchTrainingRootQueryKey,
  zone2TrendRootQueryKey,
} from './queryKeys';

const dailySummaryQueryFamily = ['dailySummary'] as const;
const measurementsQueryFamily = ['measurements'] as const;
const measurementsRangeQueryFamily = ['measurementsRange'] as const;
const exerciseHistoryQueryFamily = ['exerciseHistory'] as const;

export function refreshHealthSyncCache(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: glucoseContextQueryKeyRoot });
  void queryClient.invalidateQueries({ queryKey: glucoseSamplesQueryKeyRoot });
  void queryClient.invalidateQueries({
    queryKey: customMeasurementsRootQueryKey,
  });
  void queryClient.invalidateQueries({ queryKey: dailySummaryQueryFamily });
  void queryClient.invalidateQueries({ queryKey: ['goalsRange'] });
  void queryClient.invalidateQueries({ queryKey: measurementsQueryFamily });
  // The blood alcohol estimate reads the latest weight and height.
  void queryClient.invalidateQueries({ queryKey: bloodAlcoholRootQueryKey });
  // Apple Health and Health Connect can sync blood pressure readings.
  void queryClient.invalidateQueries({ queryKey: bloodPressureRootQueryKey });
  void queryClient.invalidateQueries({
    queryKey: measurementsRangeQueryFamily,
  });
  // Sleep is uploaded by the same health-sync run. Default staleTime is Infinity,
  // so without this the diary keeps a partial observer payload until a process
  // restart (reload) refetches /api/sleep.
  void queryClient.invalidateQueries({ queryKey: sleepDayQueryKeyRoot });
  void queryClient.invalidateQueries({ queryKey: sleepRangeQueryKeyRoot });
  // Sleep need reads the same sleep plus the workouts synced alongside it.
  void queryClient.invalidateQueries({ queryKey: sleepNeedQueryKey });
  // Sleeping wrist temperature is written with the night's sleep.
  void queryClient.invalidateQueries({
    queryKey: skinTemperatureQueryKeyRoot,
  });
  // A Garmin sync started from the app brings the day's Body Battery and stress.
  void queryClient.invalidateQueries({
    queryKey: bodyBatteryStressRootQueryKey,
  });
  // The heart rate report's day timeline reads its own sleep query
  void queryClient.invalidateQueries({
    queryKey: heartRateDaySleepQueryKeyRoot,
  });
  // The server links synced runs to the default pair of shoes, so the pairs'
  // mileage changes with the workouts this sync uploaded.
  void queryClient.invalidateQueries({ queryKey: shoesQueryKey });
  // A custom report's daily values come from the same synced data.
  void queryClient.invalidateQueries({
    queryKey: customReportDataQueryKeyRoot,
  });
  // The expenditure estimate is worked out from the weights this sync brought in.
  void queryClient.invalidateQueries({
    queryKey: adaptiveTdeeRangeQueryKeyRoot,
  });
  // VO2 max arrives in the same sync as a custom measurement.
  void queryClient.invalidateQueries({ queryKey: vo2MaxRangeQueryKeyRoot });
  // Resting heart rate and recovery arrive in the same sync; the report's
  // previous-period query is not refetched on focus, so refresh both families.
  void queryClient.invalidateQueries({ queryKey: heartRateRangeQueryKeyRoot });
  void queryClient.invalidateQueries({ queryKey: heartRateReportQueryKeyRoot });
  void queryClient.invalidateQueries({ queryKey: exerciseStatsQueryKeyRoot });
  // The Zone 2 trend reads the runs and heart rate this sync uploaded.
  void queryClient.invalidateQueries({ queryKey: zone2TrendRootQueryKey });
  void queryClient.invalidateQueries({ queryKey: watchTrainingRootQueryKey });
  void queryClient.invalidateQueries({
    queryKey: mobilitySessionsRootQueryKey,
  });
  // Raw readings behind the report's range and day timelines and the cardio
  // session heart rate chart
  void queryClient.invalidateQueries({
    queryKey: heartRateSamplesQueryKeyRoot,
  });
  void queryClient.invalidateQueries({
    queryKey: exerciseHistoryQueryFamily,
    refetchType: 'none',
  });

  queryClient.removeQueries({
    queryKey: exerciseHistoryQueryFamily,
    type: 'inactive',
  });
  queryClient.setQueryData(exerciseHistoryResetQueryKey, Date.now());
}
