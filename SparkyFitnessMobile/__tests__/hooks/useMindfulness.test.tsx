import { renderHook, waitFor } from '@testing-library/react-native';
import type { MindfulnessDaySummaryResponse } from '@workspace/shared';
import { useMindfulnessDay } from '../../src/hooks/useMindfulness';
import { fetchMindfulnessDaySummary } from '../../src/services/api/mindfulnessApi';
import { createTestQueryClient, createQueryWrapper } from './queryTestUtils';

jest.mock('../../src/services/api/mindfulnessApi', () => ({
  ...jest.requireActual('../../src/services/api/mindfulnessApi'),
  fetchMindfulnessDaySummary: jest.fn(),
}));

const mockRefetchOnFocus = jest.fn();
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: (...args: unknown[]) => mockRefetchOnFocus(...args),
}));

const mockFetch = fetchMindfulnessDaySummary as jest.MockedFunction<
  typeof fetchMindfulnessDaySummary
>;

const day = {
  sessions: [],
  total_mindful_minutes: 12,
} as unknown as MindfulnessDaySummaryResponse;

describe('useMindfulnessDay', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockResolvedValue(day);
  });

  it('fetches the day and refreshes it on focus by default', async () => {
    const { result } = renderHook(() => useMindfulnessDay('2026-11-29'), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });
    await waitFor(() => expect(result.current.totalMindfulMinutes).toBe(12));
    expect(mockFetch).toHaveBeenCalledWith('2026-11-29', undefined);
    expect(mockRefetchOnFocus).toHaveBeenLastCalledWith(
      expect.any(Function),
      true
    );
  });

  it('fetches nothing while disabled: the Dashboard card is hidden or mindfulness is off (#3487)', async () => {
    const { result } = renderHook(
      () => useMindfulnessDay('2026-11-29', undefined, { enabled: false }),
      { wrapper: createQueryWrapper(createTestQueryClient()) }
    );
    // Give a fetch the chance to start, then check none did.
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockRefetchOnFocus).toHaveBeenLastCalledWith(
      expect.any(Function),
      false
    );
    expect(result.current.totalMindfulMinutes).toBe(0);
  });
});
