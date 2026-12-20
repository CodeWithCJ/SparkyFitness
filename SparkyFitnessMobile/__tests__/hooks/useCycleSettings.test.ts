import { AppState, type AppStateStatus } from 'react-native';
import { renderHook, waitFor, act } from '@testing-library/react-native';
import { useQuery } from '@tanstack/react-query';
import {
  refreshCycleSettings,
  useCycleSettings,
  useCycleSettingsForegroundRefresh,
} from '../../src/hooks/useCycleSettings';
import { getSettings, putSettings } from '../../src/services/api/cycleApi';
import {
  cycleFertilityQueryKey,
  cycleInsightsQueryKey,
  cycleOverviewQueryKey,
  serverConfigsQueryKey,
  serverConnectionQueryKey,
} from '../../src/hooks/queryKeys';
import type { SharedCycleSettings } from '../../src/types/womensHealth';
import {
  createTestQueryClient,
  createQueryWrapper,
  showServerOnScreen,
  testServer,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/cycleApi', () => ({
  getSettings: jest.fn(),
  putSettings: jest.fn(),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockGetSettings = getSettings as jest.MockedFunction<typeof getSettings>;
const mockPutSettings = putSettings as jest.MockedFunction<typeof putSettings>;

const cycleOff: SharedCycleSettings = {
  enabled: false,
  mode: 'standard',
  luteal_phase_length: 14,
  birth_control_method: 'none',
  conditions: [],
  show_fertile_window: true,
  preferred_products: [],
  dismissed_prompts: [],
  terminology: 'default',
  discreet_mode: false,
};
const cycleOn: SharedCycleSettings = { ...cycleOff, enabled: true };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('useCycleSettings', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
    showServerOnScreen(queryClient);
  });

  afterEach(() => {
    queryClient.clear();
  });

  test('fetches settings on mount', async () => {
    mockGetSettings.mockResolvedValue({
      enabled: true,
      mode: 'standard',
      luteal_phase_length: 14,
      birth_control_method: 'none',
      conditions: [],
      show_fertile_window: true,
      preferred_products: [],
      dismissed_prompts: [],
      terminology: 'default',
      discreet_mode: false,
    });

    const { result } = renderHook(() => useCycleSettings(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(mockGetSettings).toHaveBeenCalled();
    expect(result.current.settings).toEqual({
      enabled: true,
      mode: 'standard',
      luteal_phase_length: 14,
      birth_control_method: 'none',
      conditions: [],
      show_fertile_window: true,
      preferred_products: [],
      dismissed_prompts: [],
      terminology: 'default',
      discreet_mode: false,
    });
  });

  test('mutates settings successfully', async () => {
    const originalSettings = {
      enabled: false,
      mode: 'standard' as const,
      luteal_phase_length: 14,
      birth_control_method: 'none',
      conditions: [],
      show_fertile_window: true,
      preferred_products: [],
      dismissed_prompts: [],
      terminology: 'default' as const,
      discreet_mode: false,
    };
    mockGetSettings.mockResolvedValue(originalSettings);

    const { result } = renderHook(() => useCycleSettings(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const updatedSettings = { ...originalSettings, enabled: true };
    mockPutSettings.mockResolvedValue(updatedSettings);

    await act(async () => {
      await result.current.updateSettingsAsync({ enabled: true });
    });

    expect(mockPutSettings).toHaveBeenCalledWith({ enabled: true }, testServer);
    await waitFor(() => {
      expect(result.current.settings).toEqual(updatedSettings);
    });
  });

  test('saves nothing, and rejects, when the server on screen is not known', async () => {
    mockGetSettings.mockResolvedValue(null);
    const { result } = renderHook(() => useCycleSettings(), {
      wrapper: createQueryWrapper(queryClient),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    queryClient.removeQueries({ queryKey: serverConfigsQueryKey });
    await expect(
      result.current.updateSettingsAsync({ mark_onboarded: true })
    ).rejects.toThrow('No server on screen');
    expect(mockPutSettings).not.toHaveBeenCalled();
  });
});

// #3864: cycle turned on or off on the website or another phone.
describe('refreshCycleSettings', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
    showServerOnScreen(queryClient);
    queryClient.setQueryData(serverConnectionQueryKey, true);
  });

  afterEach(() => {
    queryClient.clear();
    jest.restoreAllMocks();
  });

  async function renderLoadedSettings() {
    mockGetSettings.mockResolvedValueOnce(cycleOff);
    const hook = renderHook(() => useCycleSettings(), {
      wrapper: createQueryWrapper(queryClient),
    });
    await waitFor(() => expect(hook.result.current.settings).toEqual(cycleOff));
    return hook;
  }

  test('reloads settings read a moment ago, so a change made elsewhere shows', async () => {
    const { result } = await renderLoadedSettings();
    mockGetSettings.mockResolvedValueOnce(cycleOn);

    await act(() => refreshCycleSettings(queryClient));

    expect(mockGetSettings).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.settings).toEqual(cycleOn));
  });

  /** A query an open Cycle screen reads, which the server works out from the
   * settings, under the key shape the app uses. */
  async function renderWorkedOut(
    queryKey: readonly unknown[],
    fetch: () => Promise<string>
  ) {
    const hook = renderHook(
      () => useQuery({ queryKey, queryFn: fetch, staleTime: Infinity }),
      { wrapper: createQueryWrapper(queryClient) }
    );
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    return hook;
  }

  test('reloads what the server works out from the settings only when they changed', async () => {
    await renderLoadedSettings();
    const fetches = [
      [...cycleOverviewQueryKey, 'today'],
      cycleInsightsQueryKey,
      [...cycleFertilityQueryKey, 'today'],
    ].map((queryKey) => ({
      queryKey,
      fetch: jest.fn<Promise<string>, []>().mockResolvedValue('worked out'),
    }));
    for (const { queryKey, fetch } of fetches) {
      await renderWorkedOut(queryKey, fetch);
    }

    mockGetSettings.mockResolvedValueOnce({ ...cycleOff });
    await act(() => refreshCycleSettings(queryClient));
    for (const { fetch } of fetches) expect(fetch).toHaveBeenCalledTimes(1);

    mockGetSettings.mockResolvedValueOnce(cycleOn);
    await act(() => refreshCycleSettings(queryClient));
    for (const { fetch } of fetches) {
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    }
  });

  test('tries again, on the next refresh, a reload of what the server works out that failed', async () => {
    await renderLoadedSettings();
    const getFertility = jest
      .fn<Promise<string>, []>()
      .mockResolvedValueOnce('from the old settings')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('from the new settings');
    const fertility = await renderWorkedOut(
      [...cycleFertilityQueryKey, 'today'],
      getFertility
    );

    // The settings change lands, the fertility reload does not.
    mockGetSettings.mockResolvedValueOnce(cycleOn);
    await act(() => refreshCycleSettings(queryClient));
    await waitFor(() => expect(fertility.result.current.isError).toBe(true));
    expect(fertility.result.current.data).toBe('from the old settings');

    // Next return: the settings are the same, the failed reload is retried.
    mockGetSettings.mockResolvedValueOnce({ ...cycleOn });
    await act(() => refreshCycleSettings(queryClient));
    await waitFor(() =>
      expect(fertility.result.current.data).toBe('from the new settings')
    );

    // Once it has landed, an unchanged refresh leaves it alone.
    mockGetSettings.mockResolvedValueOnce({ ...cycleOn });
    await act(() => refreshCycleSettings(queryClient));
    expect(getFertility).toHaveBeenCalledTimes(3);
  });

  test('settles only once what the server works out has reloaded, so a pull waits for it', async () => {
    await renderLoadedSettings();
    const reloadedInsights = deferred<string>();
    const getInsights = jest
      .fn<Promise<string>, []>()
      .mockResolvedValueOnce('from the old settings')
      .mockReturnValueOnce(reloadedInsights.promise);
    const insights = renderHook(
      () =>
        useQuery({
          queryKey: cycleInsightsQueryKey,
          queryFn: getInsights,
          staleTime: Infinity,
        }),
      { wrapper: createQueryWrapper(queryClient) }
    );
    await waitFor(() =>
      expect(insights.result.current.data).toBe('from the old settings')
    );

    mockGetSettings.mockResolvedValueOnce(cycleOn);
    let settled = false;
    const refresh = refreshCycleSettings(queryClient).then(() => {
      settled = true;
    });
    await waitFor(() => expect(getInsights).toHaveBeenCalledTimes(2));
    expect(settled).toBe(false);

    await act(async () => {
      reloadedInsights.resolve('from the new settings');
      await refresh;
    });
    expect(settled).toBe(true);
  });

  test('asks nothing while no server is known to answer', async () => {
    await renderLoadedSettings();

    queryClient.removeQueries({ queryKey: serverConnectionQueryKey });
    await act(() => refreshCycleSettings(queryClient));
    queryClient.setQueryData(serverConnectionQueryKey, false);
    await act(() => refreshCycleSettings(queryClient));

    expect(mockGetSettings).toHaveBeenCalledTimes(1);
  });

  test('asks nothing while a settings write is on its way, and keeps its answer', async () => {
    const { result } = await renderLoadedSettings();
    const write = deferred<SharedCycleSettings>();
    mockPutSettings.mockReturnValueOnce(write.promise);
    mockGetSettings.mockResolvedValue(cycleOff);

    act(() => result.current.updateSettings({ enabled: true }));
    await waitFor(() => expect(mockPutSettings).toHaveBeenCalled());
    await act(() => refreshCycleSettings(queryClient));
    expect(mockGetSettings).toHaveBeenCalledTimes(1);

    await act(async () => write.resolve(cycleOn));
    await waitFor(() => expect(result.current.isUpdating).toBe(false));
    expect(result.current.settings).toEqual(cycleOn);
    expect(mockGetSettings).toHaveBeenCalledTimes(1);
  });

  test('keeps a read already on its way instead of starting another', async () => {
    const { result } = await renderLoadedSettings();
    const read = deferred<SharedCycleSettings | null>();
    mockGetSettings.mockReturnValueOnce(read.promise);

    act(() => {
      void result.current.refetch();
    });
    const refresh = refreshCycleSettings(queryClient);
    expect(mockGetSettings).toHaveBeenCalledTimes(2);

    await act(async () => {
      read.resolve(cycleOn);
      await refresh;
    });
    expect(mockGetSettings).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.settings).toEqual(cycleOn));
  });

  test('resolves, and keeps the last answer, when the reload fails', async () => {
    const { result } = await renderLoadedSettings();
    mockGetSettings.mockRejectedValueOnce(new Error('offline'));

    await act(async () => {
      await expect(refreshCycleSettings(queryClient)).resolves.toBeUndefined();
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.settings).toEqual(cycleOff);
  });

  test('reloads them each time the app comes back to the foreground', async () => {
    let listener: ((status: AppStateStatus) => void) | undefined;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, callback) => {
        listener = callback;
        return { remove: jest.fn() };
      });
    mockGetSettings.mockResolvedValueOnce(cycleOff);
    const { result } = renderHook(
      () => {
        useCycleSettingsForegroundRefresh();
        return useCycleSettings();
      },
      { wrapper: createQueryWrapper(queryClient) }
    );
    await waitFor(() => expect(result.current.settings).toEqual(cycleOff));

    mockGetSettings.mockResolvedValueOnce(cycleOn);
    act(() => listener?.('background'));
    expect(mockGetSettings).toHaveBeenCalledTimes(1);
    act(() => listener?.('active'));

    await waitFor(() => expect(result.current.settings).toEqual(cycleOn));
    expect(mockGetSettings).toHaveBeenCalledTimes(2);
  });
});
