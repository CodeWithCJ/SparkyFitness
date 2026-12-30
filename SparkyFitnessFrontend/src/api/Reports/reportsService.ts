import { apiCall } from '@/api/api';
import { dateRangeWindows } from '@/api/dateRangeWindows';
import { ExerciseDashboardData, ReportResponse } from '@/types/reports';
import { compareDays } from '@workspace/shared';
import type {
  AlcoholWeekResponse,
  HydrationNutritionRangeResponse,
  DailyScoresRangeResponse,
  DailyScoresResponse,
  FitnessFatigueResponse,
  RunningEstimatesResponse,
  TrainingConsistency,
  TrainingConsistencyModality,
  StrengthVolume,
  TrainingCalendarResponse,
  WorkoutDaysResponse,
} from '@workspace/shared';

export const loadReportsData = async (
  startDate: string,
  endDate: string,
  userId?: string
): Promise<ReportResponse> => {
  const params = new URLSearchParams({
    startDate,
    endDate,
  });
  if (userId) params.append('userId', userId);
  const response = await apiCall(`/reports?${params.toString()}`, {
    method: 'GET',
  });
  return response;
}; // Closing brace for loadReportsData

export const getExerciseDashboardData = async (
  startDate: string,
  endDate: string,
  userId?: string,
  equipment: string | null = null,
  muscle: string | null = null,
  exercise: string | null = null
): Promise<ExerciseDashboardData> => {
  const params = new URLSearchParams({
    startDate,
    endDate,
  });
  if (userId) params.append('userId', userId);
  if (equipment) params.append('equipment', equipment);
  if (muscle) params.append('muscle', muscle);
  if (exercise) params.append('exercise', exercise);
  const response = await apiCall(
    `/reports/exercise-dashboard?${params.toString()}`,
    {
      method: 'GET',
    }
  );
  return response;
};

export const getTrainingConsistency = async (
  userId?: string,
  modality: TrainingConsistencyModality = 'all'
): Promise<TrainingConsistency> => {
  const params = new URLSearchParams();
  if (userId) params.append('userId', userId);
  if (modality !== 'all') params.append('modality', modality);
  const query = params.toString();
  return apiCall(`/reports/training-consistency${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
};

export const getFitnessFatigue = async (
  userId?: string
): Promise<FitnessFatigueResponse> => {
  const params = new URLSearchParams();
  if (userId) params.append('userId', userId);
  const query = params.toString();
  return apiCall(`/reports/fitness-fatigue${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
};

export const getTrainingCalendar = async (
  start: string,
  end: string,
  userId?: string
): Promise<TrainingCalendarResponse> => {
  const params = new URLSearchParams({ start, end });
  if (userId) params.append('userId', userId);
  return apiCall(`/reports/training-calendar?${params.toString()}`, {
    method: 'GET',
  });
};

export const getDailyScores = async (
  date?: string,
  userId?: string
): Promise<DailyScoresResponse> => {
  const params = new URLSearchParams();
  if (date) params.append('date', date);
  if (userId) params.append('userId', userId);
  const query = params.toString();
  return apiCall(`/reports/daily-scores${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
};

/** Recovery, Strain and Sleep for every day from `start` to `end` (at most 31 days). */
export const getDailyScoresRange = async (
  start: string,
  end: string,
  userId?: string
): Promise<DailyScoresRangeResponse> => {
  const params = new URLSearchParams({ start, end });
  if (userId) params.append('userId', userId);
  return apiCall(`/reports/daily-scores/range?${params.toString()}`, {
    method: 'GET',
    suppressErrorToast: true,
  });
};

export const getRunEstimates = async (
  userId?: string
): Promise<RunningEstimatesResponse> => {
  const params = new URLSearchParams();
  if (userId) params.append('userId', userId);
  const query = params.toString();
  return apiCall(`/reports/run-estimates${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
};

export const getStrengthVolume = async (
  userId?: string
): Promise<StrengthVolume> => {
  const params = new URLSearchParams();
  if (userId) params.append('userId', userId);
  const query = params.toString();
  return apiCall(`/reports/strength-volume${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
};

export const getAlcoholWeekReport = async (
  date: string,
  userId?: string
): Promise<AlcoholWeekResponse> => {
  const params = new URLSearchParams({ date });
  if (userId) params.append('userId', userId);
  const response = await apiCall(
    `/v2/reports/alcohol-week?${params.toString()}`,
    {
      method: 'GET',
    }
  );
  return response;
};

/** Days with logged workouts (and counts) — the workout heatmap source. */
export const getWorkoutDays = async (
  startDate: string,
  endDate: string,
  userId?: string
): Promise<WorkoutDaysResponse> => {
  const params = new URLSearchParams({ start: startDate, end: endDate });
  if (userId) params.append('userId', userId);
  return apiCall(`/v2/reports/workout-days?${params.toString()}`, {
    method: 'GET',
  });
};

/**
 * Multi-year reports need several requests because the endpoint caps each inclusive range at 366 days to bound its zero-fill work.
 * Fetch windows sequentially to limit server load, and combine the daily rows so the chart calculates its average over the full range.
 * Reject inverted ranges and propagate request failures rather than returning an empty or partial report.
 */
export const getHydrationNutritionRange = async (
  startDate: string,
  endDate: string,
  userId?: string
): Promise<HydrationNutritionRangeResponse> => {
  if (compareDays(startDate, endDate) > 0) {
    throw new Error('Hydration range start must not be after end');
  }
  const days: HydrationNutritionRangeResponse['days'] = [];
  for (const window of dateRangeWindows(startDate, endDate, 366)) {
    const params = new URLSearchParams({
      start: window.startDate,
      end: window.endDate,
    });
    if (userId) params.append('userId', userId);
    const response: HydrationNutritionRangeResponse = await apiCall(
      `/v2/reports/hydration-nutrition-range?${params.toString()}`,
      {
        method: 'GET',
      }
    );
    days.push(...response.days);
  }
  return { days };
};
