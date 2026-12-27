import { z } from 'zod';
import {
  adaptiveTdeeRangeResponseSchema,
  recoveryNightInputsSchema,
  type AdaptiveTdeeRangeResponse,
  type DailyScoresRangeResponse,
  type DailyScoresResponse,
  type ExerciseDashboardSummary,
  type RunningEstimatesResponse,
  type FitnessFatigueResponse,
  type TrainingCalendarResponse,
  type TrainingConsistency,
  type TrainingConsistencyModality,
  type StrengthVolume,
  type TrainingLoad,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import { CACHE_COLLECTIONS } from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';

export interface NutritionTrendPoint {
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  saturated_fat: number;
  polyunsaturated_fat: number;
  monounsaturated_fat: number;
  trans_fat: number;
  cholesterol: number;
  sodium: number;
  potassium: number;
  dietary_fiber: number;
  sugars: number;
  vitamin_a: number;
  vitamin_c: number;
  calcium: number;
  iron: number;
  caffeine_mg: number;
  water_ml: number;
  alcohol_g: number;
  added_sugars: number;
  [customNutrient: string]: string | number;
}

export const fetchNutritionTrends = (
  startDate: string,
  endDate: string
): Promise<NutritionTrendPoint[]> =>
  apiFetch<NutritionTrendPoint[]>({
    endpoint: `/api/reports/mini-nutrition-trends?startDate=${encodeURIComponent(
      startDate
    )}&endDate=${encodeURIComponent(endDate)}`,
    serviceName: 'Reports API',
    operation: 'fetch nutrition trends',
  });

export const fetchExerciseDashboard = (
  startDate: string,
  endDate: string
): Promise<ExerciseDashboardSummary> =>
  apiFetch<ExerciseDashboardSummary>({
    endpoint: `/api/reports/exercise-dashboard?startDate=${encodeURIComponent(
      startDate
    )}&endDate=${encodeURIComponent(endDate)}`,
    serviceName: 'Reports API',
    operation: 'fetch exercise dashboard',
  });

/** `modality` narrows the days and streak to strength or cardio workouts (#3516). */
export const fetchTrainingConsistency = (
  modality: TrainingConsistencyModality = 'all'
): Promise<TrainingConsistency> =>
  apiFetch<TrainingConsistency>({
    endpoint: `/api/reports/training-consistency?modality=${modality}`,
    serviceName: 'Reports API',
    operation: 'fetch training consistency',
  });

export const fetchStrengthVolume = (): Promise<StrengthVolume> =>
  apiFetch<StrengthVolume>({
    endpoint: '/api/reports/strength-volume',
    serviceName: 'Reports API',
    operation: 'fetch strength volume',
  });

export const fetchTrainingLoad = (): Promise<TrainingLoad> =>
  apiFetch<TrainingLoad>({
    endpoint: '/api/reports/training-load',
    serviceName: 'Reports API',
    operation: 'fetch training load',
  });

/** The day's Recovery, Strain and Sleep scores (0 to 100, against the person's own history). */
export const fetchDailyScores = (date: string): Promise<DailyScoresResponse> =>
  apiFetch<DailyScoresResponse>({
    endpoint: `/api/reports/daily-scores?date=${encodeURIComponent(date)}`,
    serviceName: 'Reports API',
    operation: 'fetch daily scores',
  });

/** Recovery, Strain and Sleep for every day from `start` to `end` (at most 31 days). */
export const fetchDailyScoresRange = (
  start: string,
  end: string
): Promise<DailyScoresRangeResponse> =>
  apiFetch<DailyScoresRangeResponse>({
    endpoint: `/api/reports/daily-scores/range?start=${encodeURIComponent(
      start
    )}&end=${encodeURIComponent(end)}`,
    serviceName: 'Reports API',
    operation: 'fetch daily scores range',
  });

// The app displays both the saved morning and the latest calculation.
const recoveryScore = z.number().min(0).max(100).nullable();
const recoveryPointMeasurements = z.object({
  source: z.string().nullable().optional(),
  nightInputs: recoveryNightInputsSchema.optional(),
});
const morningRecoveryResponseSchema = z.object({
  rows: z
    .array(
      recoveryPointMeasurements.extend({
        date: z.iso.date(),
        score: recoveryScore,
        status: z.enum(['ok', 'learning', 'noData']).optional(),
        morning: z.object({
          state: z.enum(['fixed', 'provisional', 'historical']),
          score: recoveryScore,
          fixedAt: z.iso.datetime({ offset: true }).nullable(),
          point: recoveryPointMeasurements.optional(),
        }),
      })
    )
    .max(30),
});

export type MorningRecoveryDay = z.infer<
  typeof morningRecoveryResponseSchema
>['rows'][number];

export async function fetchMorningRecovery(
  end: string,
  days: 7 | 30,
  signal?: AbortSignal
): Promise<MorningRecoveryDay[] | null> {
  const params = new URLSearchParams({ end, days: String(days) });
  try {
    const response = await apiFetch<unknown>({
      endpoint: `/api/reports/recovery-v4?${params}`,
      serviceName: 'Reports API',
      operation: 'fetch morning recovery',
      logResponseBody: false,
      signal,
    });
    return morningRecoveryResponseSchema.parse(response).rows;
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return null;
    throw error;
  }
}

export const fetchFitnessFatigue = (): Promise<FitnessFatigueResponse> =>
  apiFetch<FitnessFatigueResponse>({
    endpoint: '/api/reports/fitness-fatigue',
    serviceName: 'Reports API',
    operation: 'fetch fitness and fatigue',
  });

/**
 * The adaptive TDEE estimate across a range, for the expenditure chart: a point a day up
 * to six months, a point a week beyond. Nothing is stored; the server works each day out
 * from the logs and the calorie settings in force on it.
 */
export const fetchAdaptiveTdeeRange = async (
  startDate: string,
  endDate: string
): Promise<AdaptiveTdeeRangeResponse> =>
  adaptiveTdeeRangeResponseSchema.parse(
    await apiFetch<unknown>({
      endpoint: `/api/adaptive-tdee/range?startDate=${encodeURIComponent(
        startDate
      )}&endDate=${encodeURIComponent(endDate)}`,
      serviceName: 'Reports API',
      operation: 'fetch expenditure history',
    })
  );

export const fetchRunEstimates = (): Promise<RunningEstimatesResponse> =>
  apiFetch<RunningEstimatesResponse>({
    endpoint: '/api/reports/run-estimates',
    serviceName: 'Reports API',
    operation: 'fetch running estimates',
  });

export const trainingCalendarCacheKey = (start: string, end: string) =>
  `${start}_${end}`;

export const fetchTrainingCalendarFromServer = (
  start: string,
  end: string
): Promise<TrainingCalendarResponse> =>
  apiFetch<TrainingCalendarResponse>({
    endpoint: `/api/reports/training-calendar?start=${encodeURIComponent(
      start
    )}&end=${encodeURIComponent(end)}`,
    serviceName: 'Reports API',
    operation: 'fetch training calendar',
  });

/** Answers from the phone's copy of that range when the server is away. */
export const fetchTrainingCalendar = (
  start: string,
  end: string
): Promise<TrainingCalendarResponse> =>
  withOfflineFallback<TrainingCalendarResponse>({
    fetch: () => fetchTrainingCalendarFromServer(start, end),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.trainingCalendar, [
        { key: trainingCalendarCacheKey(start, end), payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.trainingCalendar,
        trainingCalendarCacheKey(start, end)
      );
      return row ? (row.payload as TrainingCalendarResponse) : null;
    },
  });
