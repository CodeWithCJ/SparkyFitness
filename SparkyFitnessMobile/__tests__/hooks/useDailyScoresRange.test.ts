import { renderHook, waitFor } from '@testing-library/react-native';
import { useDailyScoresRange } from '../../src/hooks/useDailyScoresRange';
import { fetchDailyScoresRange } from '../../src/services/api/reportsApi';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/reportsApi', () => ({
  fetchDailyScoresRange: jest.fn(),
}));

jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));

const fetchRange = jest.mocked(fetchDailyScoresRange);
const END = '2026-12-28';

// As the app does: nothing is refetched just because it is shown again.
const setup = (days: number, enabled = true) => {
  const client = createTestQueryClient({
    queries: { retry: false, staleTime: Infinity },
  });
  return renderHook(
    (props: { days: number }) => useDailyScoresRange(END, props.days, enabled),
    { initialProps: { days }, wrapper: createQueryWrapper(client) }
  );
};

describe('useDailyScoresRange', () => {
  beforeEach(() => {
    fetchRange.mockReset();
    fetchRange.mockImplementation(async (start, end) => ({
      start,
      end,
      days: [],
    }));
  });

  it('has 30 days ready once 7 have loaded', async () => {
    const { result, rerender } = setup(7);
    await waitFor(() => expect(fetchRange).toHaveBeenCalledTimes(2));
    expect(fetchRange.mock.calls).toEqual([
      ['2026-12-22', END],
      ['2026-11-29', END],
    ]);
    rerender({ days: 30 });
    expect(result.current.days).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(fetchRange).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing more after 30 days, or while it is off', async () => {
    const { result } = setup(30);
    await waitFor(() => expect(result.current.days).toEqual([]));
    expect(fetchRange).toHaveBeenCalledTimes(1);
    setup(7, false);
    expect(fetchRange).toHaveBeenCalledTimes(1);
  });

  it('keeps showing 7 days when the early fetch fails', async () => {
    fetchRange.mockImplementation(async (start, end) => {
      if (start === '2026-11-29') throw new Error('offline');
      return { start, end, days: [] };
    });
    const { result } = setup(7);
    await waitFor(() => expect(fetchRange).toHaveBeenCalledTimes(2));
    expect(result.current).toEqual({
      days: [],
      isLoading: false,
      isError: false,
    });
  });
});
