import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { newUuid } from '../../src/utils/ids';
import { getActiveServerConfig } from '../../src/services/storage';
import { useCopyFromYesterday } from '../../src/hooks/useCopyFromYesterday';
import { ApiError } from '../../src/services/api/errors';
import { Alert } from 'react-native';
import {
  profileQueryKey,
  foodEntriesRangeRootQueryKey,
} from '../../src/hooks/queryKeys';
import { showServerOnScreen, testServer } from './queryTestUtils';
import {
  canCopyMealsAtomically,
  submitMealCopy,
  copyFoodEntries,
} from '../../src/services/api/foodEntriesApi';
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: { id: 'e94280b5-466d-4ae0-8acf-ab95d35c4c76' },
  }),
}));
jest.mock('../../src/utils/ids', () => ({
  newUuid: jest.fn(() => '3ccc0019-44b9-430d-a9b7-2a33740e4113'),
}));
import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { useCopyFoodEntries } from '../../src/hooks/useCopyFoodEntries';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/foodEntriesApi', () => ({
  copyFoodEntries: jest.fn(),
  canCopyMealsAtomically: jest.fn(),
  submitMealCopy: jest.fn(),
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
}));

jest.mock('react-native-toast-message', () => ({
  show: jest.fn(),
  hide: jest.fn(),
}));

const mockCopyFoodEntries = copyFoodEntries as jest.MockedFunction<
  typeof copyFoodEntries
>;

const payload = {
  sourceDate: '2026-05-15',
  sourceMealType: 'f256dd46-60cd-43a7-ab71-8fa9199ef134',
  targetDate: '2026-05-16',
  targetMealType: 'b902d91b-a635-4454-8b2d-1a86eb3bbdcc',
};

describe('useCopyFoodEntries', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getActiveServerConfig).mockResolvedValue(testServer);
    // Tests clear the client explicitly. Don't leave five-minute cache
    // timers running when the last hook unmounts after a server switch.
    queryClient = createTestQueryClient({
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    });
    showServerOnScreen(queryClient);
    queryClient.setQueryData(profileQueryKey, {
      id: 'e94280b5-466d-4ae0-8acf-ab95d35c4c76',
    });
    jest.mocked(canCopyMealsAtomically).mockResolvedValue(true);
    jest
      .mocked(submitMealCopy)
      .mockResolvedValue({ copied: 1, skippedEmpty: 0, replayed: false });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    queryClient.clear();
  });

  const confirmLegacyCopy = () => {
    jest.mocked(canCopyMealsAtomically).mockResolvedValueOnce(false);
    jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _body, buttons) =>
        buttons?.[1]?.onPress?.()
      );
  };

  test('offers the original retry only on the matching server after switching away and back', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const api = jest.mocked(submitMealCopy);
    api.mockRejectedValueOnce(new Error('lost reply'));
    jest
      .mocked(newUuid)
      .mockReturnValueOnce('8f746991-3841-4972-a6de-427198164833');
    const open = (server: typeof testServer) => {
      queryClient.clear();
      showServerOnScreen(queryClient, server);
      queryClient.setQueryData(profileQueryKey, {
        id: 'e94280b5-466d-4ae0-8acf-ab95d35c4c76',
      });
      jest.mocked(getActiveServerConfig).mockResolvedValue(server);
      return renderHook(() => useCopyFoodEntries(), {
        wrapper: createQueryWrapper(queryClient),
      });
    };
    const first = open(testServer);
    act(() => first.result.current.copyMeal(payload));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    first.unmount();

    bumpAccountGeneration();
    const second = open({
      ...testServer,
      id: 'server-b',
      url: 'https://b.example.com',
    });
    act(() => second.result.current.copyMeal(payload));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(2));
    expect(alert).not.toHaveBeenCalled();
    expect(api.mock.calls[1][0].client_id).not.toBe(
      api.mock.calls[0][0].client_id
    );
    second.unmount();

    bumpAccountGeneration();
    const back = open(testServer);
    act(() => back.result.current.copyMeal(payload));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(api).toHaveBeenCalledTimes(2);
    act(() => alert.mock.calls[0][2]?.[1]?.onPress?.());
    await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    expect(api.mock.calls[2]).toEqual(api.mock.calls[0]);
  });

  test('shows replay status alongside the actionable yesterday preference', async () => {
    const change = jest.fn();
    jest.mocked(submitMealCopy).mockResolvedValueOnce({
      copied: 1,
      skippedEmpty: 0,
      replayed: true,
    });
    const { result } = renderHook(() => useCopyFromYesterday(change), {
      wrapper: createQueryWrapper(queryClient),
    });
    act(() =>
      result.current.copyFromYesterday({
        kind: 'selected',
        mealIds: [payload.sourceMealType],
        targetDate: payload.targetDate,
      })
    );
    await waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(1));
    const notice = jest.mocked(Toast.show).mock.calls[0][0];
    expect(notice.text2).toContain(
      'Already saved. No additional entries were added.'
    );
    expect(notice.text2).toContain('Change preference');
    act(() => notice.props?.onPress());
    expect(change).toHaveBeenCalledTimes(1);
  });

  test('invalidates the target day summary and caffeine kinetics after a successful copy', async () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    mockCopyFoodEntries.mockResolvedValue(undefined);

    const { result } = renderHook(() => useCopyFoodEntries(), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      result.current.copyMeal(payload);
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['dailySummary', '2026-05-16'],
        refetchType: 'all',
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['caffeineActive', '2026-05-16'],
        refetchType: 'all',
      });
    });

    invalidateSpy.mockRestore();
  });

  test('calls onSuccess with the payload after a successful copy', async () => {
    mockCopyFoodEntries.mockResolvedValue(undefined);
    const onSuccess = jest.fn();

    const { result } = renderHook(() => useCopyFoodEntries({ onSuccess }), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      result.current.copyMeal(payload);
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(payload);
    });
  });

  test('does not call onSuccess when the copy fails', async () => {
    jest.mocked(submitMealCopy).mockRejectedValueOnce(new Error('boom'));
    const onSuccess = jest.fn();

    const { result } = renderHook(() => useCopyFoodEntries({ onSuccess }), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      result.current.copyMeal(payload);
    });

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      );
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test.each([
    ['single-day', 'success'],
    ['single-day', 'failure'],
    ['multi-day', 'success'],
    ['multi-day', 'failure'],
  ] as const)(
    'ignores a late legacy %s %s after an account change',
    async (mode, outcome) => {
      confirmLegacyCopy();
      const reply = Promise.withResolvers<void>();
      mockCopyFoodEntries.mockReturnValueOnce(reply.promise);
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      const dismiss = jest.fn();
      const { result } = renderHook(
        () =>
          useCopyFoodEntries({ onSuccess: dismiss, onManySuccess: dismiss }),
        { wrapper: createQueryWrapper(queryClient) }
      );

      act(() => {
        if (mode === 'single-day') result.current.copyMeal(payload);
        else
          result.current.copyMealToDays([
            payload,
            { ...payload, targetDate: '2026-05-17' },
          ]);
      });
      await waitFor(() => {
        expect(mockCopyFoodEntries).toHaveBeenCalledTimes(1);
        expect(result.current.isPending).toBe(true);
      });

      // Reauthentication clears the cache, but the old request can still settle
      // after the next account has opened a new copy sheet.
      act(() => {
        queryClient.clear();
        bumpAccountGeneration();
        if (outcome === 'success') reply.resolve();
        else reply.reject(new Error('Lost reply'));
      });

      await waitFor(() => expect(result.current.isPending).toBe(false));
      expect(mockCopyFoodEntries).toHaveBeenCalledTimes(
        mode === 'single-day' ? 1 : 2
      );
      for (const [, config] of mockCopyFoodEntries.mock.calls)
        expect(config).toEqual(testServer);
      expect(invalidate).not.toHaveBeenCalled();
      expect(dismiss).not.toHaveBeenCalled();
      expect(Toast.show).not.toHaveBeenCalled();
    }
  );

  describe('copyMealToDays (#2920)', () => {
    const toDay = (targetDate: string) => ({ ...payload, targetDate });

    test('uses one immutable UUID for 31 days and an overlapping retry, even after remounting', async () => {
      const invalidations = jest.spyOn(queryClient, 'invalidateQueries');
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const days = Array.from({ length: 31 }, (_, i) =>
        toDay('2026-07-' + String(i + 1).padStart(2, '0'))
      );
      const api = jest.mocked(submitMealCopy);
      api.mockRejectedValueOnce(new Error('lost reply'));
      const wrapper = createQueryWrapper(queryClient);
      const first = renderHook(() => useCopyFoodEntries(), { wrapper });
      act(() => {
        first.result.current.copyMealToDays(days);
        first.result.current.copyMealToDays(days);
      });
      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'error' })
        )
      );
      expect(api).toHaveBeenCalledTimes(1);
      expect(api.mock.calls[0][0]).toMatchObject({
        targetDates: days.map((d) => d.targetDate),
        kind: 'meal',
        useCurrentTime: false,
      });
      expect(
        invalidations.mock.calls.filter(
          ([filters]) => filters?.queryKey === foodEntriesRangeRootQueryKey
        )
      ).toHaveLength(1);
      for (const day of days)
        expect(invalidations).toHaveBeenCalledWith({
          queryKey: ['dailySummary', day.targetDate],
          refetchType: 'all',
        });
      first.unmount();
      const second = renderHook(() => useCopyFoodEntries(), { wrapper });
      act(() =>
        second.result.current.copyMeal({ ...days[0], useCurrentTime: true })
      );
      await waitFor(() => expect(alert).toHaveBeenCalled());
      expect(alert.mock.calls[0][1]).toContain('2026-07-31');
      act(() => alert.mock.calls[0][2]?.[0]?.onPress?.());
      await waitFor(() => expect(second.result.current.isPending).toBe(false));
      expect(api).toHaveBeenCalledTimes(1);
      act(() => second.result.current.copyMeal(days[3]));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
      act(() => alert.mock.calls[1][2]?.[1]?.onPress?.());
      await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
      expect(api.mock.calls[1]).toEqual(api.mock.calls[0]);
      expect(mockCopyFoodEntries).not.toHaveBeenCalled();
    });

    test('does not invalidate or dismiss another account after a switch', async () => {
      const onSuccess = jest.fn();
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      jest.mocked(submitMealCopy).mockImplementationOnce(async () => {
        showServerOnScreen(queryClient, { ...testServer, id: 'other' });
        return { copied: 1, skippedEmpty: 0, replayed: false };
      });
      const { result } = renderHook(() => useCopyFoodEntries({ onSuccess }), {
        wrapper: createQueryWrapper(queryClient),
      });
      act(() => result.current.copyMeal(payload));
      await waitFor(() => expect(submitMealCopy).toHaveBeenCalledTimes(1));
      expect(onSuccess).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      expect(Toast.show).not.toHaveBeenCalled();
    });

    test('ignores a late reply even after returning to the same server', async () => {
      jest.mocked(submitMealCopy).mockImplementationOnce(async () => {
        bumpAccountGeneration();
        bumpAccountGeneration();
        return { copied: 1, skippedEmpty: 0, replayed: false };
      });
      const settled = jest.fn();
      const { result } = renderHook(() => useCopyFromYesterday(), {
        wrapper: createQueryWrapper(queryClient),
      });
      act(() =>
        result.current.copyFromYesterday(
          { kind: 'all', targetDate: payload.targetDate },
          { onSettled: settled }
        )
      );
      await waitFor(() => expect(settled).toHaveBeenCalled());
      expect(submitMealCopy).toHaveBeenCalledTimes(1);
      expect(Toast.show).not.toHaveBeenCalled();
    });

    test.each([
      [['2026-05-16'], 'Confirmed 0 of 1 day'],
      [['2026-05-16', '2026-05-17'], 'Confirmed 1 of 2 days'],
    ] as const)(
      'pluralizes by the total selected dates %j',
      async (dates, message) => {
        confirmLegacyCopy();
        mockCopyFoodEntries.mockRejectedValueOnce(new Error('Lost reply'));
        if (dates.length === 2)
          mockCopyFoodEntries.mockResolvedValueOnce(undefined);
        const { result } = renderHook(() => useCopyFoodEntries(), {
          wrapper: createQueryWrapper(queryClient),
        });

        act(() => result.current.copyMealToDays(dates.map(toDay)));
        await waitFor(() =>
          expect(Toast.show).toHaveBeenCalledWith(
            expect.objectContaining({ text1: message })
          )
        );
      }
    );

    test('keeps legacy partial results after the user confirms the warning', async () => {
      confirmLegacyCopy();
      mockCopyFoodEntries
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce(undefined);
      const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
      const onManySuccess = jest.fn();
      const { result } = renderHook(
        () => useCopyFoodEntries({ onManySuccess }),
        { wrapper: createQueryWrapper(queryClient) }
      );

      await act(async () => {
        await result.current.copyMealToDays([
          toDay('2026-05-16'),
          toDay('2026-05-17'),
          toDay('2026-05-18'),
        ]);
      });

      await waitFor(() => expect(mockCopyFoodEntries).toHaveBeenCalledTimes(3));
      expect(
        mockCopyFoodEntries.mock.calls.map(([sent]) => sent.targetDate)
      ).toEqual(['2026-05-16', '2026-05-17', '2026-05-18']);
      // Every day goes to the account the copy started for.
      expect(
        mockCopyFoodEntries.mock.calls.map(([, config]) => config)
      ).toEqual([testServer, testServer, testServer]);
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['dailySummary', '2026-05-18'],
        refetchType: 'all',
      });
      // A lost legacy reply may also have committed. Refresh that date too.
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['dailySummary', '2026-05-17'],
        refetchType: 'all',
      });
      expect(onManySuccess).toHaveBeenCalledWith(['2026-05-16', '2026-05-18']);
      expect(Toast.show).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: 'Confirmed 2 of 3 days',
          text2: 'Check your diary before retrying: 2026-05-17',
        })
      );
      expect(result.current.isPending).toBe(false);
      invalidateSpy.mockRestore();
    });

    test('separates legacy rejections from uncertain days when no save is confirmed', async () => {
      confirmLegacyCopy();
      mockCopyFoodEntries
        .mockRejectedValueOnce(new ApiError('Forbidden', 403))
        .mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      const onManySuccess = jest.fn();
      const { result } = renderHook(
        () => useCopyFoodEntries({ onManySuccess }),
        { wrapper: createQueryWrapper(queryClient) }
      );
      act(() =>
        result.current.copyMealToDays([
          toDay('2026-05-16'),
          toDay('2026-05-17'),
        ])
      );
      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({
            text1: 'Confirmed 0 of 2 days',
            text2:
              'Not copied: 2026-05-16\nCheck your diary before retrying: 2026-05-17',
          })
        )
      );
      expect(onManySuccess).not.toHaveBeenCalled();
      expect(mockCopyFoodEntries).toHaveBeenCalledTimes(2);
      expect(submitMealCopy).not.toHaveBeenCalled();
    });

    test('tells the person when the account cannot be read, and sends nothing', async () => {
      jest
        .mocked(getActiveServerConfig)
        .mockRejectedValueOnce(new Error('storage'));
      const { result } = renderHook(() => useCopyFoodEntries(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        await result.current.copyMealToDays([toDay('2026-05-16')]);
      });

      await waitFor(() => expect(Toast.show).toHaveBeenCalled());
      expect(mockCopyFoodEntries).not.toHaveBeenCalled();
      expect(Toast.show).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'error' })
      );
      expect(result.current.isPending).toBe(false);
    });

    test('reports success when every day was copied', async () => {
      mockCopyFoodEntries.mockResolvedValue(undefined);
      const { result } = renderHook(() => useCopyFoodEntries(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        await result.current.copyMealToDays([
          toDay('2026-05-16'),
          toDay('2026-05-17'),
        ]);
      });

      await waitFor(() => expect(Toast.show).toHaveBeenCalled());
      expect(Toast.show).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'success' })
      );
    });
  });
});
