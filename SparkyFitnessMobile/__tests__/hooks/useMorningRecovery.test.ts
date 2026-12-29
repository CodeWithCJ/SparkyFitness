import { useQuery } from '@tanstack/react-query';
import { useTodayInZone } from '../../src/hooks/useDeviceClock';
import { useMorningRecovery } from '../../src/hooks/useMorningRecovery';
import { useRefetchOnForeground } from '../../src/hooks/useRefetchOnForeground';

jest.mock('@tanstack/react-query', () => ({
  useQuery: jest.fn(() => ({})),
}));

jest.mock('../../src/hooks/useDeviceClock', () => ({
  useTodayInZone: jest.fn(() => '2026-12-24'),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { timezone: 'Europe/Berlin' } }),
}));

jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));

jest.mock('../../src/hooks/useRefetchOnForeground', () => ({
  useRefetchOnForeground: jest.fn(),
}));

jest.mock('../../src/services/api/reportsApi', () => ({
  fetchMorningRecovery: jest.fn(),
}));

it('uses the account date and waits if the device date is already tomorrow', () => {
  const query = jest.mocked(useQuery);
  expect(useMorningRecovery('2026-12-25').isFuture).toBe(true);
  expect(useTodayInZone).toHaveBeenCalledWith('Europe/Berlin');
  expect(query.mock.lastCall?.[0].enabled).toBe(false);

  expect(useMorningRecovery().isFuture).toBe(false);
  expect(query.mock.lastCall?.[0].enabled).toBe(true);
  expect(query.mock.lastCall?.[0].queryKey).toEqual([
    'dailyScores',
    'morningRecovery',
    '2026-12-24',
    7,
  ]);
});

it('refreshes fixed results on foreground to track separately recalculated inputs', () => {
  const refetch = jest.fn();
  jest.mocked(useQuery).mockReturnValueOnce({
    refetch,
    data: [
      {
        date: '2026-12-24',
        score: 69,
        morning: { state: 'fixed', score: 72, fixedAt: '2026-12-24T09:00:00Z' },
      },
    ],
  } as unknown as ReturnType<typeof useQuery>);
  useMorningRecovery();
  expect(useRefetchOnForeground).toHaveBeenLastCalledWith(refetch, true);
});
