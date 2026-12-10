import { renderHook, waitFor } from '@testing-library/react-native';
import type { AdaptiveTdeeRangeResponse } from '@workspace/shared';
import { useAdaptiveTdeeRange } from '../../src/hooks/useAdaptiveTdeeRange';
import { fetchAdaptiveTdeeRange } from '../../src/services/api/reportsApi';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/reportsApi', () => ({
  fetchAdaptiveTdeeRange: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }));

const fetchRange = jest.mocked(fetchAdaptiveTdeeRange);

const response: AdaptiveTdeeRangeResponse = {
  granularity: 'weekly',
  days: [
    {
      date: '2026-11-02',
      tdee: 2500,
      confidence: 'HIGH',
      isFallback: false,
      daysOfData: 40,
    },
  ],
};

const run = (enabled?: boolean) =>
  renderHook(
    () =>
      useAdaptiveTdeeRange({
        startDate: '2026-01-01',
        endDate: '2026-11-02',
        enabled,
      }),
    { wrapper: createQueryWrapper(createTestQueryClient()) }
  );

beforeEach(() => {
  jest.resetAllMocks();
});

test('reads the window and returns its days and granularity', async () => {
  fetchRange.mockResolvedValue(response);
  const { result } = run();
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(fetchRange).toHaveBeenCalledWith('2026-01-01', '2026-11-02');
  expect(result.current.days).toEqual(response.days);
  expect(result.current.granularity).toBe('weekly');
  expect(result.current.isError).toBe(false);
});

test('is empty and daily before an answer arrives', () => {
  fetchRange.mockReturnValue(new Promise(() => undefined));
  const { result } = run();
  expect(result.current.days).toEqual([]);
  expect(result.current.granularity).toBe('daily');
  expect(result.current.isLoading).toBe(true);
});

test('asks nothing while disabled', async () => {
  const { result } = run(false);
  expect(fetchRange).not.toHaveBeenCalled();
  expect(result.current.isLoading).toBe(false);
  expect(result.current.days).toEqual([]);
});

test('reports a failed read', async () => {
  fetchRange.mockRejectedValue(new Error('boom'));
  const { result } = run();
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.days).toEqual([]);
});
