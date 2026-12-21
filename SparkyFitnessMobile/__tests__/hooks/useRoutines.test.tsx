import { act, renderHook, waitFor } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type { RoutinesResponse } from '@workspace/shared';
import {
  useSetRoutineDone,
  routinesQueryKey,
} from '../../src/hooks/useRoutines';
import { setRoutineDone } from '../../src/services/api/routinesApi';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { initializeI18n } from '../../src/localization/i18n';
import {
  createQueryWrapper,
  createTestQueryClient,
  showServerOnScreen,
} from './queryTestUtils';

jest.mock('../../src/services/api/routinesApi', () => ({
  fetchRoutinesForDay: jest.fn(),
  setRoutineDone: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockSet = jest.mocked(setRoutineDone);
const showToast = Toast.show as jest.Mock;
const date = '2026-12-20';
const response: RoutinesResponse = {
  date,
  routines: [
    {
      id: 'r1',
      name: 'Brush teeth',
      display_name: 'Brush teeth',
      routine_group: null,
      notes: null,
      schedule_type: 'daily',
      schedule_days_of_week: null,
      schedule_interval_days: null,
      schedule_start_date: null,
      reminder_times: null,
      due: true,
      done: false,
      streak: 1,
    },
  ],
};

beforeAll(async () => {
  await initializeI18n('en');
});

beforeEach(() => {
  jest.clearAllMocks();
});

it('shows an error toast and rolls back when saving a routine tick fails', async () => {
  const client = createTestQueryClient();
  showServerOnScreen(client);
  client.setQueryData(routinesQueryKey(date), response);
  mockSet.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useSetRoutineDone(), {
    wrapper: createQueryWrapper(client),
  });

  await act(async () => {
    await result.current
      .mutateAsync({ routineId: 'r1', date, done: true })
      .catch(() => undefined);
  });

  await waitFor(() =>
    expect(showToast).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Error',
      text2: 'Could not save the routine.',
    })
  );
  expect(client.getQueryData(routinesQueryKey(date))).toEqual(response);
  client.clear();
});

it('does not restore the previous account routines after an account change', async () => {
  let reject: (error: Error) => void = () => {};
  mockSet.mockImplementation(
    () =>
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      })
  );
  const client = createTestQueryClient();
  showServerOnScreen(client);
  const key = routinesQueryKey(date);
  client.setQueryData(key, response);
  const { result } = renderHook(() => useSetRoutineDone(), {
    wrapper: createQueryWrapper(client),
  });

  let pending: Promise<unknown> = Promise.resolve();
  await act(async () => {
    pending = result.current
      .mutateAsync({ routineId: 'r1', date, done: true })
      .catch(() => undefined);
  });
  await waitFor(() => expect(mockSet).toHaveBeenCalled());

  // The next account signs in: the cache is cleared and the generation moves.
  bumpAccountGeneration();
  client.clear();

  await act(async () => {
    reject(new Error('offline'));
    await pending;
  });

  expect(client.getQueryData(key)).toBeUndefined();
});
