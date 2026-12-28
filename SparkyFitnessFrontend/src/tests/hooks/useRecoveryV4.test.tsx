import type { PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getRecoveryV4 } from '@/api/Reports/recoveryV4Api';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';

jest.mock('@/api/Reports/recoveryV4Api', () => ({ getRecoveryV4: jest.fn() }));

const end = '2026-12-28';

it.each([
  { status: 'noData', hasWeeklyScore: false, expectedCalls: 2 },
  { status: 'learning', hasWeeklyScore: false, expectedCalls: 2 },
  { status: 'noData', hasWeeklyScore: true, expectedCalls: 2 },
  { status: 'learning', hasWeeklyScore: true, expectedCalls: 1 },
  {
    status: 'noData',
    source: 'garmin',
    missing: ['hrv'],
    hasWeeklyScore: true,
    expectedCalls: 1,
  },
  {
    status: 'noData',
    failRefetch: true,
    hasWeeklyScore: true,
    expectedCalls: 2,
  },
] as const)(
  'polls a provisional $status night at five minutes (weekly: $hasWeeklyScore, source: $source, refetch error: $failRefetch)',
  async ({ status, hasWeeklyScore, expectedCalls, ...scenario }) => {
    jest.useFakeTimers();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const fetch = jest.mocked(getRecoveryV4);
    const response: Awaited<ReturnType<typeof getRecoveryV4>> = {
      end,
      days: 7,
      rows: [
        {
          date: end,
          status,
          source: scenario.source ?? null,
          missing: [...(scenario.missing ?? [])],
          core: null,
          sleepLoss: null,
          vitalLoss: 0,
          feelingDelta: 0,
          referenceNights: 0,
          score: null,
          morning: {
            state: 'provisional',
            score: null,
            fixedAt: null,
            readyAt: null,
          },
        },
      ],
    };
    fetch.mockReset().mockResolvedValue(response);
    if ('failRefetch' in scenario) {
      fetch
        .mockResolvedValueOnce(response)
        .mockRejectedValueOnce(new Error('Network error'));
    }
    const { unmount, result } = renderHook(
      () =>
        useRecoveryV4(end, 7, 'subject', true, {
          watchMorning: true,
          hasWeeklyScore,
        }),
      {
        wrapper: ({ children }: PropsWithChildren) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );

    try {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(240_000);
      });
      expect(fetch).toHaveBeenCalledTimes(expectedCalls);
      if ('failRefetch' in scenario) {
        await act(async () => {
          await jest.advanceTimersByTimeAsync(300_000);
        });
        expect(result.current.isError).toBe(true);
        expect(fetch).toHaveBeenCalledTimes(2);
      }
    } finally {
      unmount();
      client.clear();
      jest.useRealTimers();
    }
  }
);
