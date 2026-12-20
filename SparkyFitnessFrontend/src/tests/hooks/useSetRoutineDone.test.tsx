import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import type { RoutinesResponse } from '@workspace/shared';
import { useSetRoutineDone } from '@/hooks/CheckIn/useRoutines';
import { setRoutineDone } from '@/api/Routines/routinesService';
import { routinesKeys } from '@/api/keys/routines';

jest.mock('@/api/Routines/routinesService', () => ({
  fetchRoutinesForDay: jest.fn(),
  setRoutineDone: jest.fn(),
}));

let mockActiveUserId = 'owner';
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: mockActiveUserId }),
}));

const day = (date: string, done: boolean | null): RoutinesResponse =>
  ({
    date,
    routines: [
      {
        id: 'r1',
        name: 'Brush teeth',
        display_name: null,
        routine_group: null,
        notes: null,
        schedule_type: null,
        schedule_days_of_week: null,
        schedule_interval_days: null,
        schedule_start_date: null,
        reminder_times: null,
        due: true,
        done,
        streak: 1,
      },
    ],
  }) as RoutinesResponse;

function setup() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useSetRoutineDone(), { wrapper });
  return { client, hook };
}

beforeEach(() => {
  mockActiveUserId = 'owner';
  jest.mocked(setRoutineDone).mockReset();
});

test('a tick refreshes every cached routine day, since streaks span days', async () => {
  jest.mocked(setRoutineDone).mockResolvedValue({} as never);
  const { client, hook } = setup();
  client.setQueryData(routinesKeys.day('2026-12-19'), day('2026-12-19', true));
  client.setQueryData(routinesKeys.day('2026-12-20'), day('2026-12-20', true));

  await act(async () => {
    await hook.result.current.mutateAsync({
      categoryId: 'r1',
      date: '2026-12-19',
      done: false,
    });
  });

  expect(
    client.getQueryState(routinesKeys.day('2026-12-20'))?.isInvalidated
  ).toBe(true);
});

test('a failed tick restores the day on the same profile', async () => {
  jest.mocked(setRoutineDone).mockRejectedValue(new Error('offline'));
  const { client, hook } = setup();
  const key = routinesKeys.day('2026-12-20');
  client.setQueryData(key, day('2026-12-20', null));

  await act(async () => {
    await hook.result.current
      .mutateAsync({ categoryId: 'r1', date: '2026-12-20', done: true })
      .catch(() => {});
  });

  expect(client.getQueryData<RoutinesResponse>(key)?.routines[0]?.done).toBe(
    null
  );
});

test('a failed tick does not bring the old profile back after a switch', async () => {
  let reject: (error: Error) => void = () => {};
  jest.mocked(setRoutineDone).mockImplementation(
    () =>
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      })
  );
  const { client, hook } = setup();
  const key = routinesKeys.day('2026-12-20');
  client.setQueryData(key, day('2026-12-20', null));

  let pending: Promise<unknown> = Promise.resolve();
  await act(async () => {
    pending = hook.result.current
      .mutateAsync({ categoryId: 'r1', date: '2026-12-20', done: true })
      .catch(() => {});
  });

  // Another profile takes over: the cache is cleared and the hook re-renders.
  mockActiveUserId = 'family-member';
  client.clear();
  hook.rerender();

  await act(async () => {
    reject(new Error('offline'));
    await pending;
  });

  expect(client.getQueryData(key)).toBeUndefined();
});
