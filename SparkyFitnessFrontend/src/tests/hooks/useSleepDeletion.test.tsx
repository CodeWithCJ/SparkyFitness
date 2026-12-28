import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reportKeys } from '@/api/keys/reports';
import { deleteSleepEntry } from '@/api/CheckIn/sleep';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';
import { useDeleteSleepEntryMutation } from '@/hooks/CheckIn/useSleep';

jest.mock('@/api/CheckIn/sleep', () => ({
  deleteSleepEntry: jest.fn().mockResolvedValue(null),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

it('clears cached morning readings after deleting a contributing sleep entry', async () => {
  const client = new QueryClient();
  const day = '2026-11-02';
  const userId = 'subject';
  const range = [
    ...reportKeys.dailyScoresAll,
    'morningRecovery',
    day,
    90,
    { userId },
  ];
  const night = [
    ...reportKeys.dailyScoresAll,
    'latestAppleHealthNight',
    '2026-11-01',
    day,
    { userId },
  ];
  client.setQueryData(range, {
    rows: [{ date: day, morning: { state: 'fixed', score: 81 } }],
  });
  client.setQueryData(night, { date: day, measurements: { hrv: 64 } });
  const { result } = renderHook(
    () => ({
      inactive: useRecoveryV4(day, 90, userId, false),
      deletion: useDeleteSleepEntryMutation(),
    }),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );

  expect(result.current.inactive.data?.rows[0]?.morning?.score).toBe(81);
  await act(async () => {
    await result.current.deletion.mutateAsync('sleep-entry');
  });

  expect(jest.mocked(deleteSleepEntry).mock.calls[0]?.[0]).toBe('sleep-entry');
  expect(client.getQueryData(range)).toBeUndefined();
  expect(client.getQueryData(night)).toBeUndefined();
  await waitFor(() => expect(result.current.inactive.data).toBeUndefined());
});
