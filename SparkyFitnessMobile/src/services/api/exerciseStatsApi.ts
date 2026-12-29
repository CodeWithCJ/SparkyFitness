import type {
  BestEffortsResponse,
  ExerciseActivityQueryItem,
  ExerciseActivityQueryResponse,
  ExercisePRMatrixResponse,
  ExerciseEntryGpsPoints,
  ExerciseEntryHrZones,
  ExerciseEntryLaps,
  ExerciseEntryResponse,
  HealthMetricSamples,
  PowerCurveResponse,
  Zone2TrendResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const SERVICE = 'Exercise Stats API';

interface ActivitySessionsPageRequest {
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
  unitSystem?: 'metric' | 'imperial';
  activityGroup?: 'mobility';
  signal?: AbortSignal;
}

const fetchActivitySessionsPage = ({
  startDate,
  endDate,
  page,
  pageSize,
  unitSystem = 'metric',
  activityGroup,
  signal,
}: ActivitySessionsPageRequest): Promise<ExerciseActivityQueryResponse> => {
  const params = new URLSearchParams({
    startDate,
    endDate,
    page: String(page),
    pageSize: String(pageSize),
    unitSystem,
    sortBy: 'entry_date',
    sortOrder: 'desc',
  });
  if (activityGroup === 'mobility') {
    // Older servers ignore activityGroup, so retain their exact category filter.
    params.set('category', 'mobility');
    params.set('activityGroup', activityGroup);
    params.set('includeSyncedMobility', 'true');
  }
  return apiFetch<ExerciseActivityQueryResponse>({
    endpoint: `/api/exercise-stats/query?${params.toString()}`,
    serviceName: SERVICE,
    operation: activityGroup
      ? 'fetch mobility sessions'
      : 'fetch cardio sessions',
    signal,
  });
};

/** Without a category filter, the server applies its default Cardio filter. */
export const fetchCardioSessionsPage = (
  request: Omit<ActivitySessionsPageRequest, 'activityGroup'>
) => fetchActivitySessionsPage(request);

export const fetchMobilitySessionsPage = (
  request: Omit<ActivitySessionsPageRequest, 'activityGroup'>
) => fetchActivitySessionsPage({ ...request, activityGroup: 'mobility' });

export const fetchExerciseEntry = (
  id: string
): Promise<ExerciseEntryResponse> =>
  apiFetch<ExerciseEntryResponse>({
    endpoint: `/api/exercise-entries/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'fetch exercise entry',
  });

/** One row holding every trackpoint, or null when the workout has no route. */
export const fetchWorkoutGpsPoints = async (
  id: string
): Promise<ExerciseEntryGpsPoints | null> => {
  const response = await apiFetch<{ data: ExerciseEntryGpsPoints | null }>({
    endpoint: `/api/generic-health/workout-gps/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'fetch workout route',
  });
  return response?.data ?? null;
};

/** Distance against active time for an entry with no route, or null. */
export const fetchExerciseEntryDistanceSeries = async (
  id: string
): Promise<[number, number][] | null> => {
  const response = await apiFetch<{ points: [number, number][] | null }>({
    endpoint: `/api/exercise-entries/${encodeURIComponent(id)}/distance-series`,
    serviceName: SERVICE,
    operation: 'fetch workout distance series',
  });
  return response?.points ?? null;
};

export const fetchWorkoutHrZones = async (
  id: string
): Promise<ExerciseEntryHrZones[]> => {
  const response = await apiFetch<{ data: ExerciseEntryHrZones[] }>({
    endpoint: `/api/generic-health/workout-hr-zones/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'fetch workout heart-rate zones',
  });
  return response?.data ?? [];
};

/** A workout's stored laps (Garmin, FIT, Strava and others), oldest first. */
export const fetchWorkoutLaps = async (
  id: string
): Promise<ExerciseEntryLaps[]> => {
  const response = await apiFetch<{ data: ExerciseEntryLaps[] }>({
    endpoint: `/api/generic-health/workout-laps/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'fetch workout laps',
  });
  return response?.data ?? [];
};

export const fetchHeartRateSamples = async (
  startDate: string,
  endDate: string
): Promise<HealthMetricSamples[]> => {
  const params = new URLSearchParams({
    metric: 'heart_rate',
    startDate,
    endDate,
  });
  const response = await apiFetch<{ data: HealthMetricSamples[] }>({
    endpoint: `/api/generic-health/samples?${params.toString()}`,
    serviceName: SERVICE,
    operation: 'fetch heart-rate samples',
  });
  return response?.data ?? [];
};

/** Best efforts per sport and distance (cardio) plus estimated strength maxes. */
export const fetchPersonalRecords = (
  unitSystem: 'metric' | 'imperial'
): Promise<ExercisePRMatrixResponse> =>
  apiFetch<ExercisePRMatrixResponse>({
    endpoint: `/api/exercise-stats/prs?unitSystem=${unitSystem}`,
    serviceName: SERVICE,
    operation: 'fetch personal records',
  });

/** The fastest 1 km, mile, 5 km, 10 km and half marathon found inside any run. */
export const fetchBestEfforts = (): Promise<BestEffortsResponse> =>
  apiFetch<BestEffortsResponse>({
    endpoint: '/api/exercise-stats/best-efforts',
    serviceName: SERVICE,
    operation: 'fetch best efforts',
  });
const WINDOW_PAGE_SIZE = 100;
/** A safety stop; a few months of workouts is a few pages at most. */
const WINDOW_MAX_PAGES = 50;

/** Every cardio session between two days (YYYY-MM-DD), newest first, in metric units. */
export async function fetchCardioSessionsWindow(
  startDate: string,
  endDate: string
): Promise<ExerciseActivityQueryItem[]> {
  const items: ExerciseActivityQueryItem[] = [];
  for (let page = 1; page <= WINDOW_MAX_PAGES; page++) {
    const result = await fetchCardioSessionsPage({
      startDate,
      endDate,
      page,
      pageSize: WINDOW_PAGE_SIZE,
      unitSystem: 'metric',
    });
    items.push(...result.items);
    if (page >= result.totalPages) return items;
  }
  // A truncated window would feed averages and trend baselines as if complete.
  throw new Error(
    `Cardio session window exceeds ${WINDOW_MAX_PAGES * WINDOW_PAGE_SIZE} entries`
  );
}

/**
 * Best average power for each duration (5 s to an hour) over the rides with
 * power, in the last `days` days and over every ride the server read.
 */
export const fetchPowerCurve = (days = 90): Promise<PowerCurveResponse> =>
  apiFetch<PowerCurveResponse>({
    endpoint: `/api/exercise-stats/power-curve?days=${days}`,
    serviceName: SERVICE,
    operation: 'fetch power curve',
  });

/** How much of each week's running was in heart rate zone 2, by lap. */
export const fetchZone2Trend = (
  weekStartsOn: number
): Promise<Zone2TrendResponse> =>
  apiFetch<Zone2TrendResponse>({
    endpoint: `/api/exercise-stats/zone2-trend?weekStartsOn=${weekStartsOn}`,
    serviceName: SERVICE,
    operation: 'fetch zone 2 trend',
  });
