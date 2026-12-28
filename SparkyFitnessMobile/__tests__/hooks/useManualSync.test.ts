import { act, renderHook } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { useManualSync } from '../../src/hooks/useManualSync';
import {
  __resetManualSyncStatusStoreForTests,
  useManualSyncStatusStore,
} from '../../src/stores/manualSyncStatusStore';
import {
  postManualSync,
  manualSyncErrorOf,
} from '../../src/services/api/manualSyncApi';
import { refreshHealthSyncCache } from '../../src/hooks/refreshHealthSyncCache';
import { invalidateWaterIntakeQueries } from '../../src/hooks/invalidateWaterIntake';
import { invalidateExerciseCache } from '../../src/hooks/invalidateExerciseCache';
import {
  bikesQueryKey,
  externalProvidersQueryKey,
} from '../../src/hooks/queryKeys';
import { initializeI18n } from '../../src/localization/i18n';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';
import { ApiError } from '../../src/services/api/errors';
import { TimeoutError } from '../../src/utils/concurrency';

let mockConnected = true;
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: mockConnected }),
}));
const mockRows = [
  {
    id: 'garmin-1',
    provider_type: 'garmin',
    is_active: true,
    provider_name: 'G',
  },
  { id: 'hevy-1', provider_type: 'hevy', is_active: true, provider_name: 'H' },
];
jest.mock('../../src/hooks/useManualSyncProviders', () => ({
  useManualSyncProviders: () => ({
    rows: mockRows,
    types: ['garmin', 'hevy'],
    isLoading: false,
  }),
}));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 'server-1'),
  getActiveServerConfig: jest.fn(async () => ({ id: 'server-1' })),
}));
jest.mock('../../src/services/api/manualSyncApi', () => ({
  ...jest.requireActual('../../src/services/api/manualSyncApi'),
  postManualSync: jest.fn(),
}));
jest.mock('../../src/hooks/refreshHealthSyncCache', () => ({
  refreshHealthSyncCache: jest.fn(),
}));
jest.mock('../../src/hooks/invalidateWaterIntake', () => ({
  invalidateWaterIntakeQueries: jest.fn(),
}));
jest.mock('../../src/hooks/invalidateExerciseCache', () => ({
  invalidateExerciseCache: jest.fn(),
}));

const mockPost = postManualSync as jest.MockedFunction<typeof postManualSync>;
const toast = Toast.show as jest.Mock;

const record = (key: string) =>
  useManualSyncStatusStore.getState().byServer['server-1']?.[key];

function setup() {
  const queryClient = createTestQueryClient();
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const { result } = renderHook(() => useManualSync(), {
    wrapper: createQueryWrapper(queryClient),
  });
  return { result, invalidate, queryClient };
}

describe('useManualSync', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Toast, 'show').mockImplementation(() => {});
    mockConnected = true;
    __resetManualSyncStatusStoreForTests();
  });

  it('explains it needs a connection and sends nothing when offline', async () => {
    mockConnected = false;
    const { result } = setup();

    await act(() => result.current.sync('garmin'));

    expect(mockPost).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        text1: 'Syncing needs a connection to your server.',
      })
    );
    expect(record('garmin')).toBeUndefined();
  });

  it('syncs one type, records it and refreshes what a sync changes', async () => {
    mockPost.mockResolvedValue({ failedPhases: [], serviceUnreachable: false });
    const { result, invalidate, queryClient } = setup();

    await act(() => result.current.sync('garmin'));

    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0]?.[0].path).toBe('/integrations/garmin/sync');
    expect(record('garmin')).toMatchObject({ lastStatus: 'ok' });
    expect(record('garmin')?.running).toBeUndefined();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', text2: '1 service synced' })
    );
    expect(refreshHealthSyncCache).toHaveBeenCalledWith(queryClient);
    expect(invalidateWaterIntakeQueries).toHaveBeenCalled();
    expect(invalidateExerciseCache).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: bikesQueryKey });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: externalProvidersQueryKey,
    });
  });

  it('marks the item running while it syncs and ignores a second tap', async () => {
    let finish: (value: unknown) => void = () => {};
    mockPost.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const { result } = setup();

    let first: Promise<void> | undefined;
    act(() => {
      first = result.current.sync('garmin');
      void result.current.sync('garmin');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(record('garmin')?.running).toBe(true);

    await act(async () => {
      finish({ failedPhases: [], serviceUnreachable: false });
      await first;
    });
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(record('garmin')?.running).toBeUndefined();
  });

  it('reports a Garmin sync that finished with a failed phase as partial', async () => {
    mockPost.mockResolvedValue({
      failedPhases: ['nutrition'],
      serviceUnreachable: false,
    });
    const { result } = setup();

    await act(() => result.current.sync('garmin'));

    expect(record('garmin')).toMatchObject({ lastStatus: 'partial' });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        text2: "Garmin synced, but nutrition didn't.",
      })
    );
  });

  it('shows a 409 as already syncing and records nothing', async () => {
    mockPost.mockRejectedValue(
      new ApiError('409', 409, '{"code":"SYNC_ALREADY_RUNNING"}')
    );
    const { result } = setup();

    await act(() => result.current.sync('hevy'));

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ text2: 'Hevy is already syncing.' })
    );
    expect(record('hevy')).toEqual({});
  });

  it('says a timed-out sync is still running on the server', async () => {
    mockPost.mockRejectedValue(new TimeoutError('Sync', 1));
    const { result } = setup();

    await act(() => result.current.sync('hevy'));

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        text2: 'Still syncing on the server. Check back in a minute.',
      })
    );
    expect(record('hevy')?.running).not.toBe(true);
    expect(record('hevy')?.lastStatus).toBeUndefined();
  });

  it('says a read-only key can not sync', async () => {
    mockPost.mockRejectedValue(
      new ApiError('403', 403, '{"error":"This API key is read-only."}')
    );
    const { result } = setup();

    await act(() => result.current.sync('hevy'));

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        text2: "This API key can only read, so it can't sync.",
      })
    );
  });

  it('names what failed', async () => {
    mockPost.mockRejectedValue(new ApiError('500', 500, 'boom'));
    const { result } = setup();

    await act(() => result.current.sync('garmin'));

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text2: "Couldn't sync Garmin.",
      })
    );
  });

  it('syncs all the connected services one after another', async () => {
    const order: string[] = [];
    mockPost.mockImplementation(async (request) => {
      order.push(request.path);
      return {};
    });
    const { result } = setup();

    await act(() => result.current.sync('syncAll'));

    expect(order).toEqual([
      '/integrations/garmin/sync',
      '/integrations/hevy/sync',
    ]);
    expect(record('syncAll')).toMatchObject({ lastStatus: 'ok' });
    expect(record('garmin')).toMatchObject({ lastStatus: 'ok' });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ text2: '2 services synced' })
    );
  });

  it('skips a type that is already running when syncing all', async () => {
    useManualSyncStatusStore.getState().begin('server-1', ['garmin']);
    mockPost.mockResolvedValue({});
    const { result } = setup();

    await act(() => result.current.sync('syncAll'));

    expect(mockPost.mock.calls.map((call) => call[0].path)).toEqual([
      '/integrations/hevy/sync',
    ]);
  });

  it('uses the shared error reader for what the API throws', () => {
    expect(manualSyncErrorOf(new ApiError('409', 409, '{}'))).toEqual({
      status: 409,
    });
  });
});
