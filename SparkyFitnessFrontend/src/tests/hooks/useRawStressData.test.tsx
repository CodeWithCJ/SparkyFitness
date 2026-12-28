import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useRawStressData } from '@/hooks/Reports/useReports';

// #3848: a manual copy of a day's stress series, saved by the old check-in
// field, sits next to Garmin's row. The chart must draw that day once.

const day =
  '{"{\\"time\\":\\"2026-11-20T00:00:00+00:00\\",\\"stress_level\\":30}",' +
  '"{\\"time\\":\\"2026-11-20T00:03:00+00:00\\",\\"stress_level\\":32}"}';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string) => defaultValue ?? key,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCustomCategories: () => ({
    data: [{ id: 'cat-stress', name: 'Raw Stress Data' }],
  }),
}));
jest.mock('@/api/CheckIn/checkInService', () => ({
  fetchCustomEntries: jest.fn(async () => [
    { entry_date: '2026-11-20', source: 'garmin', value: day },
    { entry_date: '2026-11-20', source: 'manual', value: day },
  ]),
}));
jest.mock('@/api/Diary/dailySummaryService', () => ({}));
jest.mock('@/api/Reports/reportsService', () => ({}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {children}
  </QueryClientProvider>
);

describe('useRawStressData', () => {
  it('draws a day once when a manual copy sits next to the synced series', async () => {
    const { result } = renderHook(() => useRawStressData('u1'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((point) => point.stress_level)).toEqual([
      30, 32,
    ]);
  });
});
