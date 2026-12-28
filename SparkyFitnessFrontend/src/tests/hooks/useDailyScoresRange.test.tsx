import { renderHook, waitFor } from '@testing-library/react';
import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getDailyScoresRange } from '@/api/Reports/reportsService';
import { useDailyScoresRange } from '@/hooks/Reports/useReports';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string) => defaultValue ?? key,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCustomCategories: () => ({ data: [] }),
}));
jest.mock('@/api/CheckIn/checkInService', () => ({}));
jest.mock('@/api/Diary/dailySummaryService', () => ({}));
jest.mock('@/api/Reports/reportsService', () => ({
  getDailyScoresRange: jest.fn(),
}));

const fetchRange = jest.mocked(getDailyScoresRange);
const END = '2026-12-28';

const setup = (days: number) => {
  const toasts: unknown[] = [];
  const client = new QueryClient({
    // The app shows a toast for a failed query that has an error message.
    queryCache: new QueryCache({
      onError: (_error, query) => {
        if (query.meta?.errorMessage) toasts.push(query.meta.errorMessage);
      },
    }),
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    (props: { days: number }) => useDailyScoresRange(END, props.days, 'u1'),
    { initialProps: { days }, wrapper }
  );
  return { ...hook, toasts };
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
      ['2026-12-22', END, 'u1'],
      ['2026-11-29', END, 'u1'],
    ]);
    await waitFor(() => {
      rerender({ days: 30 });
      expect(result.current.data?.start).toBe('2026-11-29');
    });
    expect(fetchRange).toHaveBeenCalledTimes(2);
  });

  it('shows no error when only the early fetch fails', async () => {
    fetchRange.mockImplementation(async (start, end) => {
      if (start === '2026-11-29') throw new Error('offline');
      return { start, end, days: [] };
    });
    const { result, toasts } = setup(7);
    await waitFor(() => expect(fetchRange).toHaveBeenCalledTimes(2));
    expect(result.current.isSuccess).toBe(true);
    expect(toasts).toEqual([]);
  });
});
