import { renderHook, waitFor } from '@testing-library/react-native';
import type { HealthMetricSamples } from '@workspace/shared';
import { useWorkoutHeartRateSeries } from '../../src/hooks/useWorkoutHeartRateSeries';
import { fetchHeartRateSamples } from '../../src/services/api/exerciseStatsApi';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/exerciseStatsApi', () => ({
  fetchHeartRateSamples: jest.fn(),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { timezone: 'UTC' } }),
}));

const mockSamples = fetchHeartRateSamples as jest.MockedFunction<
  typeof fetchHeartRateSamples
>;

const DAY = '2026-12-13';

const exercise = (
  id: string,
  avgHeartRate: number | null
): Parameters<typeof useWorkoutHeartRateSeries>[0][number] => ({
  id,
  avg_heart_rate: avgHeartRate,
  entry_date: DAY,
  entry_time: null,
  record_timezone: null,
  duration_minutes: 10,
});

const bucket = (samples: { t: string; bpm: number; ex?: string }[]) =>
  ({ metric: 'heart_rate', samples }) as unknown as HealthMetricSamples;

describe('useWorkoutHeartRateSeries', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  afterEach(() => queryClient.clear());

  const renderSeries = (exercises: ReturnType<typeof exercise>[]) =>
    renderHook(() => useWorkoutHeartRateSeries(exercises, DAY), {
      wrapper: createQueryWrapper(queryClient),
    });

  test('joins the exercises in time order, counted from the first reading', async () => {
    mockSamples.mockResolvedValue([
      bucket([
        { t: `${DAY}T10:12:00Z`, bpm: 150, ex: 'squat' },
        { t: `${DAY}T10:10:00Z`, bpm: 140, ex: 'squat' },
        { t: `${DAY}T10:10:00Z`, bpm: 140, ex: 'bench' },
        { t: `${DAY}T10:00:00Z`, bpm: 100, ex: 'bench' },
        // Another workout of the same day.
        { t: `${DAY}T18:00:00Z`, bpm: 170, ex: 'run' },
      ]),
    ]);
    const { result } = renderSeries([
      exercise('squat', 145),
      exercise('bench', 120),
    ]);

    await waitFor(() => expect(result.current).toHaveLength(3));
    expect(result.current.map((p) => [p.elapsedMinutes, p.bpm])).toEqual([
      [0, 100],
      [10, 140],
      [12, 150],
    ]);
    expect(mockSamples).toHaveBeenCalledTimes(1);
    expect(mockSamples).toHaveBeenCalledWith('2026-12-12', '2026-12-14');
  });

  test('finds readings stored under the day before the workout', async () => {
    // 00:15 on the 13th in Tokyo is still the 12th in the account's timezone.
    mockSamples.mockImplementation(async (start) =>
      start <= '2026-12-12'
        ? [
            bucket([
              { t: '2026-12-12T15:15:00Z', bpm: 110 },
              { t: '2026-12-12T15:20:00Z', bpm: 130 },
              // After the workout.
              { t: '2026-12-12T16:00:00Z', bpm: 80 },
            ]),
          ]
        : []
    );
    const { result } = renderSeries([
      {
        ...exercise('ride', 120),
        entry_time: '00:15:00',
        record_timezone: 'Asia/Tokyo',
      },
    ]);

    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(result.current.map((p) => p.bpm)).toEqual([110, 130]);
  });

  test('asks for nothing when no exercise has heart rate', () => {
    const { result } = renderSeries([exercise('bench', null)]);

    expect(result.current).toEqual([]);
    expect(mockSamples).not.toHaveBeenCalled();
  });
});
