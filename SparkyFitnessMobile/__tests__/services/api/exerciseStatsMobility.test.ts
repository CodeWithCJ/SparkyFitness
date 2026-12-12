import type {
  ExerciseActivityQueryItem,
  ExerciseActivityQueryResponse,
} from '@workspace/shared';
import { apiFetch } from '../../../src/services/api/apiClient';
import {
  fetchMobilitySessionsPage,
  firstMobilitySessionsCursor,
} from '../../../src/services/api/exerciseStatsApi';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));

const mockApiFetch = jest.mocked(apiFetch);
const bounds = { startDate: '2026-09-01', endDate: '2026-09-30' };

function activity(id: string, day: string): ExerciseActivityQueryItem {
  return {
    id,
    userId: 'user',
    exerciseName: 'Stretch',
    category: null,
    entryDate: day,
    entryTime: null,
    durationMinutes: 0.75,
    movingDurationMinutes: null,
    distanceMeters: null,
    distanceFormatted: null,
    avgPaceSecondsPerKm: null,
    formattedPace: null,
    caloriesBurned: 4,
    avgHeartRate: null,
    source: 'manual',
    notes: null,
    hasGpsTrack: false,
  };
}

function serverPage(
  page: number,
  totalPages: number,
  items: ExerciseActivityQueryItem[]
): ExerciseActivityQueryResponse {
  return { page, totalPages, items, pageSize: 25, totalCount: items.length };
}

beforeEach(() => {
  mockApiFetch.mockReset();
});

it('merges individually paginated mobility categories newest first', async () => {
  const signal = new AbortController().signal;
  const mobility = activity('mobility', '2026-09-25');
  const stretching = activity('stretching', '2026-09-24');
  const flexibility = activity('flexibility', '2026-09-23');
  const earlierMobility = activity('earlier-mobility', '2026-09-19');
  const moreMobility = activity('more-mobility', '2026-09-18');
  const earlierFlexibility = activity('earlier-flexibility', '2026-09-14');
  const earlierStretching = activity('earlier-stretching', '2026-09-11');
  const moreStretching = activity('more-stretching', '2026-09-10');
  const oldestMobility = activity('oldest-mobility', '2026-09-08');

  mockApiFetch
    .mockResolvedValueOnce(serverPage(1, 2, [mobility, earlierMobility]))
    .mockResolvedValueOnce(serverPage(1, 2, [stretching, earlierStretching]))
    .mockResolvedValueOnce(serverPage(1, 1, [flexibility, earlierFlexibility]))
    .mockResolvedValueOnce(serverPage(2, 2, [moreMobility, oldestMobility]))
    .mockResolvedValueOnce(serverPage(2, 2, [moreStretching]));

  const first = await fetchMobilitySessionsPage({
    ...bounds,
    cursor: firstMobilitySessionsCursor,
    signal,
  });
  expect(first.items).toEqual([
    mobility,
    stretching,
    flexibility,
    earlierMobility,
  ]);
  expect(first.nextCursor).toBeDefined();
  if (!first.nextCursor) throw new Error('Expected more mobility pages');
  const second = await fetchMobilitySessionsPage({
    ...bounds,
    cursor: first.nextCursor,
    signal,
  });
  expect(second.items).toEqual([
    moreMobility,
    earlierFlexibility,
    earlierStretching,
  ]);
  expect(second.nextCursor).toBeDefined();
  if (!second.nextCursor) throw new Error('Expected a final mobility page');
  const last = await fetchMobilitySessionsPage({
    ...bounds,
    cursor: second.nextCursor,
    signal,
  });
  expect(last).toEqual({
    items: [moreStretching, oldestMobility],
    nextCursor: undefined,
  });

  const requests = mockApiFetch.mock.calls.map(([{ endpoint }]) => {
    const url = new URL(endpoint, 'https://example.test');
    expect(url.pathname).toBe('/api/exercise-stats/query');
    expect(url.searchParams.get('startDate')).toBe(bounds.startDate);
    expect(url.searchParams.get('endDate')).toBe(bounds.endDate);
    expect(url.searchParams.get('sortBy')).toBe('entry_date');
    expect(url.searchParams.get('sortOrder')).toBe('desc');
    return [
      url.searchParams.get('category'),
      url.searchParams.get('page'),
      url.searchParams.get('includeSyncedMobility'),
    ];
  });
  expect(requests).toEqual([
    ['mobility', '1', 'true'],
    ['stretching', '1', null],
    ['flexibility', '1', null],
    ['mobility', '2', 'true'],
    ['stretching', '2', null],
  ]);
  expect(
    mockApiFetch.mock.calls.every(([request]) => request.signal === signal)
  ).toBe(true);
});

it('stops when the selected range contains no mobility entries', async () => {
  mockApiFetch.mockResolvedValue(serverPage(1, 1, []));
  await expect(
    fetchMobilitySessionsPage({
      ...bounds,
      cursor: firstMobilitySessionsCursor,
    })
  ).resolves.toEqual({ items: [], nextCursor: undefined });
});
