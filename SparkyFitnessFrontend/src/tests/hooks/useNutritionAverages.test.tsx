import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useNutritionAverages } from '@/hooks/Reports/useNutritionAverages';
import { getDailyCompleteness } from '@/api/Diary/dailyCompletenessService';
import type { NutritionData } from '@/types/reports';
import type { ExpandedGoals } from '@/types/goals';

jest.mock('@/api/Diary/dailyCompletenessService', () => ({
  getDailyCompleteness: jest.fn(),
}));

it('applies the diary override, threshold and cutoff without counting gaps', async () => {
  const client = new QueryClient();
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  jest.mocked(getDailyCompleteness).mockResolvedValue({
    startDate: dates[0]!,
    endDate: dates[3]!,
    days: [
      {
        date: dates[0]!,
        categories: [
          {
            category: 'food',
            derivedHasEntries: true,
            explicitStatus: 'partial',
          },
        ],
      },
    ],
  });
  const { result } = renderHook(
    () =>
      useNutritionAverages({
        startDate: dates[0]!,
        endDate: dates[3]!,
        today: dates[3]!,
        owner: 'test',
        active: true,
        points: [
          { date: dates[0], calories: 2000 },
          { date: dates[2], calories: 400 },
          { date: dates[3], calories: 100 },
        ] as NutritionData[],
        goals: { [dates[2]!]: { calories: 2000 } as ExpandedGoals },
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  await waitFor(() =>
    expect([...result.current.included]).toEqual(['2026-12-03'])
  );
  expect(getDailyCompleteness).toHaveBeenCalledWith(dates[0], dates[3], 'test');
  expect(result.current.excluded).toEqual([
    '2026-12-01',
    '2026-12-02',
    '2026-12-04',
  ]);
  act(() => result.current.setMinimum(50));
  expect(result.current.included.size).toBe(0);
  act(() => result.current.setMinimum(0));
  client.clear();
});
