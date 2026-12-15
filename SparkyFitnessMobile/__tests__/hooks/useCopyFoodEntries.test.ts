import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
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
      expect(result.current.isPending).toBe(false);
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  describe('copyMealToDays (#2920)', () => {
    const toDay = (targetDate: string) => ({ ...payload, targetDate });

    test('copies to each day in order and keeps going past a failed day', async () => {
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
      expect(invalidateSpy).not.toHaveBeenCalledWith({
        queryKey: ['dailySummary', '2026-05-17'],
        refetchType: 'all',
      });
      expect(onManySuccess).toHaveBeenCalledWith(['2026-05-16', '2026-05-18']);
      expect(Toast.show).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: 'error',
          text2: expect.stringContaining('2026-05-17'),
        })
      );
      expect(result.current.isPending).toBe(false);
      invalidateSpy.mockRestore();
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
