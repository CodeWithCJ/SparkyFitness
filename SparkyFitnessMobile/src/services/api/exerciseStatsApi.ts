import type {
  BestEffortsResponse,
  ExerciseActivityQueryItem,
  ExerciseActivityQueryResponse,
  ExercisePRMatrixResponse,
  ExerciseEntryGpsPoints,
  ExerciseEntryHrZones,
  ExerciseEntryResponse,
  HealthMetricSamples,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const SERVICE = 'Exercise Stats API';

interface ActivitySessionsPageRequest {
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
  unitSystem?: 'metric' | 'imperial';
  category?: string;
  signal?: AbortSignal;
}

const fetchActivitySessionsPage = ({
  startDate,
  endDate,
  page,
  pageSize,
  unitSystem = 'metric',
  category,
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
  if (category) params.set('category', category);
  if (category === 'mobility') params.set('includeSyncedMobility', 'true');
  return apiFetch<ExerciseActivityQueryResponse>({
    endpoint: `/api/exercise-stats/query?${params.toString()}`,
    serviceName: SERVICE,
    operation: category ? 'fetch mobility sessions' : 'fetch cardio sessions',
    signal,
  });
};

/** Without a category filter, the server applies its default Cardio filter. */
export const fetchCardioSessionsPage = (
  request: Omit<ActivitySessionsPageRequest, 'category'>
) => fetchActivitySessionsPage(request);

const MOBILITY_CATEGORIES = ['mobility', 'stretching', 'flexibility'] as const;
const MOBILITY_PAGE_SIZE = 25;

interface MobilityCategoryCursor {
  category: (typeof MOBILITY_CATEGORIES)[number];
  nextPage: number | null;
  buffered: ExerciseActivityQueryItem[];
}

export const firstMobilitySessionsCursor: readonly MobilityCategoryCursor[] =
  MOBILITY_CATEGORIES.map((category) => ({
    category,
    nextPage: 1,
    buffered: [],
  }));

export async function fetchMobilitySessionsPage({
  startDate,
  endDate,
  cursor,
  signal,
}: {
  startDate: string;
  endDate: string;
  cursor: readonly MobilityCategoryCursor[];
  signal?: AbortSignal;
}) {
  const categories = await Promise.all(
    cursor.map(async (category): Promise<MobilityCategoryCursor> => {
      if (category.buffered.length || category.nextPage === null)
        return category;
      const page = await fetchActivitySessionsPage({
        startDate,
        endDate,
        category: category.category,
        page: category.nextPage,
        pageSize: MOBILITY_PAGE_SIZE,
        signal,
      });
      return {
        category: category.category,
        nextPage:
          page.items.length && page.page < page.totalPages
            ? page.page + 1
            : null,
        buffered: page.items,
      };
    })
  );

  // An unfinished category can still have entries as recent as its last
  // buffered day. Hold older entries from the other categories until then.
  let boundaryDay = '';
  for (const { nextPage, buffered } of categories) {
    const lastDay = buffered.at(-1)?.entryDate;
    if (nextPage !== null && lastDay && lastDay > boundaryDay) {
      boundaryDay = lastDay;
    }
  }
  const items = categories
    .flatMap(({ buffered }) =>
      buffered.filter((item) => item.entryDate >= boundaryDay)
    )
    .sort((a, b) => b.entryDate.localeCompare(a.entryDate));
  const nextCursor = categories
    .map((category) => ({
      ...category,
      buffered: category.buffered.filter(
        (item) => item.entryDate < boundaryDay
      ),
    }))
    .filter(
      ({ nextPage, buffered }) => nextPage !== null || buffered.length > 0
    );

  return { items, nextCursor: nextCursor.length ? nextCursor : undefined };
}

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
