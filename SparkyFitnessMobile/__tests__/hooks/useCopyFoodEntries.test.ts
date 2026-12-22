import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { ApiError } from '../../src/services/api/errors';
import { useCopyFoodEntries } from '../../src/hooks/useCopyFoodEntries';
import { copyFoodEntries } from '../../src/services/api/foodEntriesApi';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/foodEntriesApi', () => ({
  copyFoodEntries: jest.fn(),
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(async () => ({ id: 'server-a' })),
}));

jest.mock('react-native-toast-message', () => ({
  show: jest.fn(),
}));

const mockCopyFoodEntries = copyFoodEntries as jest.MockedFunction<
  typeof copyFoodEntries
>;

const payload = {
  sourceDate: '2026-05-15',
  sourceMealType: 'breakfast',
  targetDate: '2026-05-16',
  targetMealType: 'lunch',
};

describe('useCopyFoodEntries', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  afterEach(() => {
    queryClient.clear();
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
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', text1: 'Meal copied' })
      );
    });
  });

  test('does not call onSuccess when the copy fails', async () => {
    mockCopyFoodEntries.mockRejectedValue(new Error('boom'));
    const onSuccess = jest.fn();

    const { result } = renderHook(() => useCopyFoodEntries({ onSuccess }), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      result.current.copyMeal(payload);
    });

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text1: 'Failed to copy meal' })
      );
      expect(result.current.isPending).toBe(false);
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test.each([
    ['single-day', 'success'],
    ['single-day', 'failure'],
    ['multi-day', 'success'],
    ['multi-day', 'failure'],
  ] as const)(
    'ignores a late %s %s after an account change',
    async (mode, outcome) => {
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
        else void result.current.copyMealToDays([payload]);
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
      expect(invalidate).not.toHaveBeenCalled();
      expect(dismiss).not.toHaveBeenCalled();
      expect(Toast.show).not.toHaveBeenCalled();
    }
  );

  describe('copyMealToDays (#2920)', () => {
    const toDay = (targetDate: string) => ({ ...payload, targetDate });

    test.each([
      [['2026-05-16'], 'Confirmed 0 of 1 day'],
      [['2026-05-16', '2026-05-17'], 'Confirmed 1 of 2 days'],
    ] as const)(
      'pluralizes by the total selected dates %j',
      async (dates, message) => {
        mockCopyFoodEntries.mockRejectedValueOnce(new Error('Lost reply'));
        if (dates.length === 2)
          mockCopyFoodEntries.mockResolvedValueOnce(undefined);
        const { result } = renderHook(() => useCopyFoodEntries(), {
          wrapper: createQueryWrapper(queryClient),
        });

        await act(async () => {
          await result.current.copyMealToDays(dates.map(toDay));
        });

        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ text1: message })
        );
      }
    );

    test('refreshes an unconfirmed day and continues without resending it', async () => {
      mockCopyFoodEntries
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Lost reply'))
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

      expect(
        mockCopyFoodEntries.mock.calls.map(([sent]) => sent.targetDate)
      ).toEqual(['2026-05-16', '2026-05-17', '2026-05-18']);
      // Every day goes to the account the copy started for.
      expect(
        mockCopyFoodEntries.mock.calls.map(([, config]) => config)
      ).toEqual([{ id: 'server-a' }, { id: 'server-a' }, { id: 'server-a' }]);
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['dailySummary', '2026-05-18'],
        refetchType: 'all',
      });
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

    test('distinguishes a rejected date from a lost reply with no confirmed days', async () => {
      mockCopyFoodEntries
        .mockRejectedValueOnce(new ApiError('Forbidden', 403))
        .mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      const onManySuccess = jest.fn();
      const { result } = renderHook(
        () => useCopyFoodEntries({ onManySuccess }),
        {
          wrapper: createQueryWrapper(queryClient),
        }
      );
      await act(async () => {
        await result.current.copyMealToDays([
          toDay('2026-05-16'),
          toDay('2026-05-17'),
        ]);
      });
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          text1: 'Confirmed 0 of 2 days',
          text2:
            'Not copied: 2026-05-16\nCheck your diary before retrying: 2026-05-17',
        })
      );
      expect(invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['dailySummary', '2026-05-17'] })
      );
      expect(invalidate).not.toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['dailySummary', '2026-05-16'] })
      );
      expect(onManySuccess).not.toHaveBeenCalled();
      expect(mockCopyFoodEntries).toHaveBeenCalledTimes(2);
    });

    test('tells the person when the account cannot be read, and sends nothing', async () => {
      const { getActiveServerConfig } = jest.requireMock(
        '../../src/services/storage'
      ) as { getActiveServerConfig: jest.Mock };
      getActiveServerConfig.mockRejectedValueOnce(new Error('storage'));
      const { result } = renderHook(() => useCopyFoodEntries(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        await result.current.copyMealToDays([toDay('2026-05-16')]);
      });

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

      expect(Toast.show).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'success' })
      );
    });
  });
});
