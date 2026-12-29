import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { useSyncHealthData } from '../../src/hooks/useSyncHealthData';
import { syncHealthData as healthConnectSyncData } from '../../src/services/healthConnectService';
import { isSyncInFlight } from '../../src/services/autoSyncCoordinator';
import { saveLastSyncedTime } from '../../src/services/storage';
import { addLog } from '../../src/services/LogService';
import { serverConnectionQueryKey } from '../../src/hooks/queryKeys';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/healthConnectService', () => ({
  syncHealthData: jest.fn(),
}));

let mockConfigGeneration = 0;
jest.mock('../../src/services/storage', () => ({
  serverConfigGeneration: () => mockConfigGeneration,
  saveLastSyncedTime: jest.fn(),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockToastShow = Toast.show as jest.MockedFunction<typeof Toast.show>;

const mockHealthConnectSyncData = healthConnectSyncData as jest.MockedFunction<
  typeof healthConnectSyncData
>;
const mockSaveLastSyncedTime = saveLastSyncedTime as jest.MockedFunction<
  typeof saveLastSyncedTime
>;
const mockAddLog = addLog as jest.MockedFunction<typeof addLog>;

describe('useSyncHealthData', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  const testParams = {
    timeRange: '3d' as const,
    healthMetricStates: { steps: true, calories: false },
  };

  describe('mutation success', () => {
    test('calls healthConnectSyncData with correct parameters', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(mockHealthConnectSyncData).toHaveBeenCalledWith(
          testParams.timeRange,
          testParams.healthMetricStates,
          // Telemetry is not forced unless the caller asks: sync-on-open and
          // background runs must stay cheap.
          false
        );
      });
    });

    test('forwards forceTelemetry when the user asks to re-send details', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate({ ...testParams, forceTelemetry: true });
      });

      await waitFor(() => {
        expect(mockHealthConnectSyncData).toHaveBeenCalledWith(
          testParams.timeRange,
          testParams.healthMetricStates,
          true
        );
      });
    });

    test('saves last synced time on success', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(mockSaveLastSyncedTime).toHaveBeenCalledWith('wb:test:');
      });
    });

    test('does not save last synced time when sync completes with metric errors', async () => {
      const onSuccess = jest.fn();
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [
          { type: 'Steps', error: 'startTime must be before endTime' },
        ],
      });

      const { result } = renderHook(() => useSyncHealthData({ onSuccess }), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockSaveLastSyncedTime).not.toHaveBeenCalled();
      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'info', text1: 'Sync incomplete' })
      );
      expect(onSuccess).not.toHaveBeenCalled();
    });

    test('shows info toast on mutate and success toast on completion', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'info', text1: 'Syncing health data…' })
      );
      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', text1: 'Sync complete' })
      );
    });

    test('does not show toast when showToasts is false', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(
        () => useSyncHealthData({ showToasts: false }),
        {
          wrapper: createQueryWrapper(queryClient),
        }
      );

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockToastShow).not.toHaveBeenCalled();
    });

    test('keeps the original scoped write private after an account switch', async () => {
      const onSuccess = jest.fn();
      mockHealthConnectSyncData.mockResolvedValueOnce({
        success: true,
        importScope: 'wb:old:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockImplementationOnce(async () => {
        mockConfigGeneration++;
        return '2024-01-15T10:00:00Z';
      });
      const { result } = renderHook(() => useSyncHealthData({ onSuccess }), {
        wrapper: createQueryWrapper(queryClient),
      });
      await act(async () => {
        await result.current.mutateAsync(testParams);
      });
      expect(mockSaveLastSyncedTime).toHaveBeenCalledWith('wb:old:');
      expect(onSuccess).not.toHaveBeenCalled();
    });

    test.each([
      ['verification-failed', 'verify the active account'],
      ['sync-cancelled', 'sync settings changed'],
    ] as const)('explains %s in the UI', async (errorCode, phrase) => {
      mockHealthConnectSyncData.mockResolvedValueOnce({
        success: false,
        errorCode,
        syncErrors: [],
      });
      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });
      await act(async () => {
        result.current.mutate(testParams);
      });
      await waitFor(() =>
        expect(mockToastShow).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            text2: expect.stringContaining(phrase),
          })
        )
      );
    });

    test('calls onSuccess callback with last synced time', async () => {
      const onSuccess = jest.fn();
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData({ onSuccess }), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith('2024-01-15T10:00:00Z');
      });
    });

    test('invalidates server connection on success', async () => {
      const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: serverConnectionQueryKey,
      });
    });
  });

  describe('mutation error', () => {
    test('throws error when sync result is not successful', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: 'Sync failed',
        syncErrors: [],
      });

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });
    });

    test('shows error toast by default', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: 'Server unavailable',
        syncErrors: [],
      });

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(mockToastShow).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            text1: 'Sync Error',
            text2: 'The health data sync failed: Server unavailable',
          })
        );
      });
    });

    test('does not show error toast when showToasts is false', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: 'Server unavailable',
        syncErrors: [],
      });

      const { result } = renderHook(
        () => useSyncHealthData({ showToasts: false }),
        {
          wrapper: createQueryWrapper(queryClient),
        }
      );

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });

      expect(mockToastShow).not.toHaveBeenCalled();
    });

    test('logs error on failure', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: 'Connection timeout',
        syncErrors: [],
      });

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(mockAddLog).toHaveBeenCalledWith(
          'Sync Error: Connection timeout',
          'ERROR'
        );
      });
    });

    test('calls onError callback with error', async () => {
      const onError = jest.fn();
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: 'Network error',
        syncErrors: [],
      });

      const { result } = renderHook(() => useSyncHealthData({ onError }), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(onError).toHaveBeenCalledWith(expect.any(Error));
      });
    });

    test('handles unknown error gracefully', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: undefined,
        syncErrors: [],
      });

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(mockToastShow).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            text1: 'Sync Error',
            text2: 'The health data sync failed: Unknown sync error',
          })
        );
      });
    });
  });

  describe('mutation state', () => {
    test('isPending transitions correctly during mutation', async () => {
      let resolvePromise: (value: { success: boolean; syncErrors: [] }) => void;
      mockHealthConnectSyncData.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvePromise = resolve;
          })
      );
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      // Initially not pending
      expect(result.current.isPending).toBe(false);

      // Start mutation
      act(() => {
        result.current.mutate(testParams);
      });

      // Should be pending while waiting
      await waitFor(() => {
        expect(result.current.isPending).toBe(true);
      });

      // Resolve the promise
      await act(async () => {
        resolvePromise!({ success: true, syncErrors: [] });
      });

      // Should no longer be pending
      await waitFor(() => {
        expect(result.current.isPending).toBe(false);
      });
    });

    test('isSuccess is true after successful mutation', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: true,
        importScope: 'wb:test:',
        syncErrors: [],
      });
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });
    });
  });

  describe('sync in-flight marker', () => {
    type SyncResult = Awaited<ReturnType<typeof healthConnectSyncData>>;

    test('marks the sync in flight while it runs and clears on success', async () => {
      let resolveSync!: (value: SyncResult) => void;
      mockHealthConnectSyncData.mockImplementation(
        () =>
          new Promise<SyncResult>((resolve) => {
            resolveSync = resolve;
          })
      );
      mockSaveLastSyncedTime.mockResolvedValue('2024-01-15T10:00:00Z');

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      act(() => {
        result.current.mutate(testParams);
      });
      await waitFor(() => {
        expect(isSyncInFlight()).toBe(true);
      });

      await act(async () => {
        resolveSync({ success: true, syncErrors: [] });
      });
      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });
      expect(isSyncInFlight()).toBe(false);
    });

    test('clears the marker when the sync fails', async () => {
      mockHealthConnectSyncData.mockResolvedValue({
        success: false,
        error: 'boom',
        syncErrors: [],
      });

      const { result } = renderHook(() => useSyncHealthData(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(testParams);
      });
      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });

      expect(isSyncInFlight()).toBe(false);
    });
  });
});
