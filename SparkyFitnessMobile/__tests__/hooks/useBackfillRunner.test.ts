import { notifyAccountChanged } from '../../src/offline/events';
import { renderHook, act, waitFor } from '@testing-library/react-native';
import { useBackfillRunner } from '../../src/hooks/useBackfillRunner';
import {
  runBackfill,
  type BackfillProgress,
} from '../../src/services/backfillService';
import {
  loadBackfillCheckpoint,
  clearBackfillCheckpoint,
  type BackfillCheckpoint,
} from '../../src/services/backfillCheckpoint';
import { getActiveServerConfig } from '../../src/services/storage';
import { loadHealthPreference } from '../../src/services/healthConnectService';

jest.mock('../../src/services/shared/writebackAccount', () => {
  const resolve = async () => {
    const serverConfig =
      await require('../../src/services/storage').getActiveServerConfig();
    return (
      serverConfig && {
        serverConfig,
        key: (name: string) => name || serverConfig.id,
        importKey: (name: string) => name || serverConfig.id,
        current: () => serverConfig.current?.() ?? true,
        check: () => {},
      }
    );
  };
  return { healthImportAccount: resolve, writebackAccount: resolve };
});

jest.mock('../../src/services/backfillService', () => ({
  runBackfill: jest.fn(),
}));

jest.mock('../../src/services/backfillCheckpoint', () => ({
  loadBackfillCheckpoint: jest.fn(),
  clearBackfillCheckpoint: jest.fn(),
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
}));

jest.mock('../../src/services/healthConnectService', () => ({
  loadHealthPreference: jest.fn(),
}));

jest.mock('../../src/HealthMetrics', () => ({
  HEALTH_METRICS: [
    {
      id: 'steps',
      recordType: 'Steps',
      stateKey: 'isStepsSyncEnabled',
      preferenceKey: 'syncStepsEnabled',
      label: 'Steps',
    },
    {
      id: 'weight',
      recordType: 'Weight',
      stateKey: 'isWeightSyncEnabled',
      preferenceKey: 'syncWeightEnabled',
      label: 'Weight',
    },
  ],
}));

const mockRunBackfill = runBackfill as jest.Mock;
const mockLoadCheckpoint = loadBackfillCheckpoint as jest.Mock;
const mockClearCheckpoint = clearBackfillCheckpoint as jest.Mock;
const mockGetActiveServerConfig = getActiveServerConfig as jest.Mock;
const mockLoadHealthPreference = loadHealthPreference as jest.Mock;

const checkpoint = (
  overrides: Partial<BackfillCheckpoint> = {}
): BackfillCheckpoint => ({
  version: 1,
  status: 'in-progress',
  endEdge: '2026-08-03T04:00:00.000Z',
  cursor: '2026-07-04T04:00:00.000Z',
  floor: '2026-06-20T04:00:00.000Z',
  earliestByRecordType: { Steps: '2026-06-20T10:00:00.000Z' },
  enabledRecordTypes: ['Steps'],
  recordsUploaded: 5,
  startedAt: '2026-08-03T15:00:00.000Z',
  updatedAt: '2026-08-03T15:05:00.000Z',
  ...overrides,
});

describe('useBackfillRunner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetActiveServerConfig.mockResolvedValue({ id: 'server-1' });
    mockLoadCheckpoint.mockResolvedValue(null);
    mockClearCheckpoint.mockResolvedValue(true);
    mockLoadHealthPreference.mockImplementation((key: string) =>
      Promise.resolve(key === 'syncStepsEnabled')
    );
    mockRunBackfill.mockResolvedValue({
      outcome: 'completed',
      recordsUploaded: 3,
    });
  });

  test('mounts to idle when no checkpoint exists', async () => {
    const { result } = renderHook(() => useBackfillRunner());

    await waitFor(() => expect(result.current.status).toBe('idle'));
    expect(result.current.checkpoint).toBeNull();
  });

  test('exposes the count of currently enabled metrics', async () => {
    const { result } = renderHook(() => useBackfillRunner());

    await waitFor(() => expect(result.current.enabledMetricCount).toBe(1));
  });

  test('mounts to interrupted for an in-progress checkpoint and to done for a finished one', async () => {
    mockLoadCheckpoint.mockResolvedValue(checkpoint());
    const interrupted = renderHook(() => useBackfillRunner());
    await waitFor(() =>
      expect(interrupted.result.current.status).toBe('interrupted')
    );
    interrupted.unmount();

    mockLoadCheckpoint.mockResolvedValue(checkpoint({ status: 'done' }));
    const done = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(done.result.current.status).toBe('done'));
  });

  test('flags a frozen metric set that differs from current toggles', async () => {
    mockLoadCheckpoint.mockResolvedValue(
      checkpoint({ enabledRecordTypes: ['Steps', 'Weight'] })
    );

    const { result } = renderHook(() => useBackfillRunner());

    await waitFor(() =>
      expect(result.current.frozenSelectionDiffers).toBe(true)
    );
    expect(result.current.noResumableMetrics).toBe(false);
  });

  test('cannot resume with only newly enabled metrics', async () => {
    mockLoadCheckpoint.mockResolvedValue(
      checkpoint({ enabledRecordTypes: ['Weight'] })
    );
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.noResumableMetrics).toBe(true));
    expect(result.current.enabledMetricCount).toBe(1);
  });

  test('keeps saved progress when Start Over cannot verify the account', async () => {
    mockLoadCheckpoint.mockResolvedValue(checkpoint());
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    mockGetActiveServerConfig.mockResolvedValueOnce(null);
    act(() => result.current.startOver());
    await waitFor(() => expect(result.current.lastOutcome).toBe('no-server'));
    expect(mockClearCheckpoint).not.toHaveBeenCalled();
    expect(result.current.status).toBe('interrupted');
  });

  test('does not flag a matching frozen set', async () => {
    mockLoadCheckpoint.mockResolvedValue(
      checkpoint({ enabledRecordTypes: ['Steps'] })
    );

    const { result } = renderHook(() => useBackfillRunner());

    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    expect(result.current.frozenSelectionDiffers).toBe(false);
  });

  test('preserves the checkpoint on a preference failure and retries without starting a run', async () => {
    mockLoadCheckpoint.mockResolvedValue(checkpoint());
    mockLoadHealthPreference.mockRejectedValueOnce(
      new Error('storage unavailable')
    );
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() =>
      expect(result.current.preferencesUnavailable).toBe(true)
    );
    expect(mockLoadHealthPreference).toHaveBeenCalledWith(
      'syncStepsEnabled',
      'permission'
    );
    expect(result.current.noResumableMetrics).toBe(false);
    expect(result.current.checkpoint).toEqual(checkpoint());
    act(() => result.current.start());
    await waitFor(() => expect(result.current.enabledMetricCount).toBe(1));
    expect(result.current.preferencesUnavailable).toBe(false);
    expect(mockRunBackfill).not.toHaveBeenCalled();
  });

  test('start runs the backfill and settles on the checkpoint-derived state', async () => {
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));

    mockLoadCheckpoint.mockResolvedValue(
      checkpoint({ status: 'done', recordsUploaded: 3 })
    );
    act(() => result.current.start());

    expect(result.current.status).toBe('running');
    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(result.current.lastOutcome).toBe('completed');
    expect(mockRunBackfill).toHaveBeenCalledTimes(1);
  });

  test('re-verifies after a failed config save invalidates the owner without an account event', async () => {
    let current = true;
    mockGetActiveServerConfig.mockResolvedValueOnce({
      id: 'server-1',
      current: () => current,
    });
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));
    mockRunBackfill.mockImplementationOnce(async () => {
      current = false;
      mockLoadCheckpoint.mockResolvedValue(checkpoint());
      return { outcome: 'server-changed', recordsUploaded: 0 };
    });
    act(() => result.current.start());
    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    expect(mockGetActiveServerConfig).toHaveBeenCalledTimes(2);
    expect(result.current.checkpoint).toEqual(checkpoint());
    act(() => result.current.start());
    await waitFor(() => expect(mockRunBackfill).toHaveBeenCalledTimes(2));
  });

  test('discards prior progress if verification changes while refreshing the checkpoint', async () => {
    let current = true;
    mockGetActiveServerConfig.mockResolvedValueOnce({
      id: 'server-1',
      current: () => current,
    });
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));
    mockLoadCheckpoint.mockImplementationOnce(async () => {
      current = false;
      mockGetActiveServerConfig.mockResolvedValue({ id: 'server-2' });
      return checkpoint();
    });
    act(() => result.current.start());
    await waitFor(() =>
      expect(mockLoadCheckpoint).toHaveBeenCalledWith('server-2')
    );
    expect(result.current.status).toBe('idle');
    expect(result.current.checkpoint).toBeNull();
    expect(result.current.lastOutcome).toBeNull();
  });

  test('an interrupting outcome with a surviving checkpoint lands on interrupted', async () => {
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));

    // The account service becomes unreachable as the run pauses.
    // The local checkpoint is still available under the original owner.
    mockGetActiveServerConfig.mockResolvedValue(null);
    mockRunBackfill.mockResolvedValue({
      outcome: 'quota',
      error: 'quota exceeded',
      recordsUploaded: 2,
    });
    mockLoadCheckpoint.mockResolvedValue(checkpoint());
    act(() => result.current.start());

    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    expect(result.current.lastOutcome).toBe('quota');
    expect(result.current.lastError).toBe('quota exceeded');
  });

  test("estimates time remaining from this run's importing pace", async () => {
    let onProgress: ((update: BackfillProgress) => void) | null = null;
    let finishRun: (value: {
      outcome: string;
      recordsUploaded: number;
    }) => void = () => {};
    mockRunBackfill.mockImplementation(
      (opts: { onProgress: (update: BackfillProgress) => void }) => {
        onProgress = opts.onProgress;
        return new Promise((resolve) => {
          finishRun = resolve;
        });
      }
    );

    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));

    act(() => result.current.start());
    await waitFor(() => expect(onProgress).not.toBeNull());

    const emission = (importedDays: number): BackfillProgress => ({
      phase: 'importing',
      totalDays: 90,
      importedDays,
      currentWindow: null,
      recordsUploaded: 0,
      historyAccessGranted: true,
    });

    const nowSpy = jest.spyOn(Date, 'now');
    try {
      // A resume's first emission already carries prior sessions' imported days;
      // it only anchors the pace, producing no estimate.
      nowSpy.mockReturnValue(100_000);
      act(() => onProgress!(emission(30)));
      expect(result.current.estimatedMsRemaining).toBeNull();

      // 30 days in 60s → 2s/day; 30 days remain → 60s.
      nowSpy.mockReturnValue(160_000);
      act(() => onProgress!(emission(60)));
      expect(result.current.estimatedMsRemaining).toBe(60_000);
    } finally {
      nowSpy.mockRestore();
    }

    await act(async () => {
      finishRun({ outcome: 'cancelled', recordsUploaded: 0 });
    });
  });

  test('cancel flips the shouldCancel signal the running backfill polls', async () => {
    let observedShouldCancel: (() => boolean) | null = null;
    let finishRun: (value: {
      outcome: string;
      recordsUploaded: number;
    }) => void = () => {};
    mockRunBackfill.mockImplementation(
      (opts: { shouldCancel: () => boolean }) => {
        observedShouldCancel = opts.shouldCancel;
        return new Promise((resolve) => {
          finishRun = resolve;
        });
      }
    );

    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));

    act(() => result.current.start());
    await waitFor(() => expect(observedShouldCancel).not.toBeNull());
    expect(observedShouldCancel!()).toBe(false);

    act(() => result.current.cancel());
    expect(observedShouldCancel!()).toBe(true);

    await act(async () => {
      finishRun({ outcome: 'cancelled', recordsUploaded: 1 });
    });
  });

  test('unmount signals cancel so the run stops at its next window boundary', async () => {
    let observedShouldCancel: (() => boolean) | null = null;
    mockRunBackfill.mockImplementation(
      (opts: { shouldCancel: () => boolean }) => {
        observedShouldCancel = opts.shouldCancel;
        return new Promise(() => {});
      }
    );

    const { result, unmount } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('idle'));

    act(() => result.current.start());
    await waitFor(() => expect(observedShouldCancel).not.toBeNull());
    expect(observedShouldCancel!()).toBe(false);

    unmount();

    expect(observedShouldCancel!()).toBe(true);
  });

  test('refreshes on account change and ignores an earlier Start Over confirmation', async () => {
    mockLoadCheckpoint.mockResolvedValue(checkpoint());
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    const oldConfirm = result.current.startOver;
    mockGetActiveServerConfig.mockResolvedValue({ id: 'server-2' });
    mockLoadCheckpoint.mockResolvedValue(null);
    act(() => notifyAccountChanged());
    await waitFor(() => expect(result.current.status).toBe('idle'));
    expect(mockLoadCheckpoint).toHaveBeenCalledWith('server-2');
    await act(async () => oldConfirm());
    expect(mockClearCheckpoint).not.toHaveBeenCalled();
  });

  test.each(['before the press', 'during verification'])(
    'Start Over requires a fresh press if the owner goes stale %s',
    async (when) => {
      let current = true;
      mockGetActiveServerConfig.mockResolvedValueOnce({
        id: 'server-1',
        current: () => current,
      });
      const saved = checkpoint({ status: 'done' });
      mockLoadCheckpoint.mockResolvedValue(saved);
      const { result } = renderHook(() => useBackfillRunner());
      await waitFor(() => expect(result.current.status).toBe('done'));

      // A failed credential save invalidates the owner without an account event.
      if (when === 'before the press') current = false;
      else {
        mockGetActiveServerConfig.mockImplementationOnce(async () => {
          current = false;
          return null;
        });
      }
      act(() => result.current.startOver());
      await waitFor(() => {
        expect(mockLoadCheckpoint).toHaveBeenCalledTimes(2);
        expect(result.current.status).toBe('done');
      });
      expect(result.current.checkpoint).toEqual(saved);
      expect(mockClearCheckpoint).not.toHaveBeenCalled();

      act(() => result.current.startOver());
      await waitFor(() => expect(result.current.status).toBe('idle'));
      expect(mockClearCheckpoint).toHaveBeenCalledTimes(1);
      expect(mockClearCheckpoint).toHaveBeenCalledWith('server-1');
      expect(mockRunBackfill).not.toHaveBeenCalled();
    }
  );

  test('Start Over reloads the new profile without clearing it if the owner changes during deletion', async () => {
    let current = true;
    mockGetActiveServerConfig.mockResolvedValueOnce({
      id: 'server-1',
      current: () => current,
    });
    mockLoadCheckpoint.mockResolvedValueOnce(checkpoint({ status: 'done' }));
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('done'));

    const other = checkpoint({ recordsUploaded: 7 });
    mockClearCheckpoint.mockImplementationOnce(async () => {
      current = false;
      mockGetActiveServerConfig.mockResolvedValue({ id: 'server-2' });
      mockLoadCheckpoint.mockResolvedValue(other);
      return true;
    });
    act(() => result.current.startOver());
    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    expect(mockLoadCheckpoint).toHaveBeenLastCalledWith('server-2');
    expect(result.current.checkpoint).toEqual(other);
    expect(mockClearCheckpoint).toHaveBeenCalledTimes(1);
    expect(mockClearCheckpoint).toHaveBeenCalledWith('server-1');
    expect(mockRunBackfill).not.toHaveBeenCalled();
  });

  test('a failed Start Over from the previous account cannot flag the new account', async () => {
    mockLoadCheckpoint.mockResolvedValueOnce(checkpoint({ status: 'done' }));
    const { result } = renderHook(() => useBackfillRunner());
    await waitFor(() => expect(result.current.status).toBe('done'));

    let finishClear!: (cleared: boolean) => void;
    mockClearCheckpoint.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishClear = resolve;
        })
    );
    act(() => result.current.startOver());
    await waitFor(() =>
      expect(mockClearCheckpoint).toHaveBeenCalledWith('server-1')
    );

    const other = checkpoint({ recordsUploaded: 7 });
    mockGetActiveServerConfig.mockResolvedValue({ id: 'server-2' });
    mockLoadCheckpoint.mockResolvedValue(other);
    act(() => notifyAccountChanged());
    await waitFor(() => expect(result.current.status).toBe('interrupted'));
    await act(async () => finishClear(false));

    expect(result.current.checkpoint).toEqual(other);
    expect(result.current.lastOutcome).toBeNull();
    expect(mockClearCheckpoint).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['in-progress', 'interrupted'],
    ['done', 'done'],
  ] as const)(
    'keeps the %s checkpoint when Start Over fails and lets the user retry',
    async (status, initial) => {
      const saved = checkpoint({ status });
      mockLoadCheckpoint.mockResolvedValue(saved);
      mockClearCheckpoint.mockResolvedValueOnce(false);
      const { result } = renderHook(() => useBackfillRunner());
      await waitFor(() => expect(result.current.status).toBe(initial));

      await act(async () => result.current.startOver());
      expect(result.current.status).toBe(initial);
      expect(result.current.checkpoint).toEqual(saved);
      expect(result.current.lastOutcome).toBe('clear-failed');

      await act(async () => result.current.startOver());
      expect(result.current.status).toBe('idle');
      expect(result.current.checkpoint).toBeNull();
      expect(result.current.lastOutcome).toBeNull();
      expect(mockClearCheckpoint).toHaveBeenCalledTimes(2);
      expect(mockRunBackfill).not.toHaveBeenCalled();
    }
  );

  test.each([
    ['in-progress', 'interrupted'],
    ['done', 'done'],
  ] as const)(
    'Start Over clears a verified %s checkpoint without auto-starting',
    async (status, initial) => {
      mockLoadCheckpoint.mockResolvedValue(checkpoint({ status }));
      const { result } = renderHook(() => useBackfillRunner());
      await waitFor(() => expect(result.current.status).toBe(initial));

      mockLoadCheckpoint.mockResolvedValue(null);
      await act(async () => {
        result.current.startOver();
      });

      await waitFor(() => expect(result.current.status).toBe('idle'));
      expect(mockClearCheckpoint).toHaveBeenCalledTimes(1);
      expect(mockClearCheckpoint).toHaveBeenCalledWith('server-1');
      expect(result.current.checkpoint).toBeNull();
      expect(result.current.lastOutcome).toBeNull();
      expect(mockRunBackfill).not.toHaveBeenCalled();

      // The user then starts explicitly.
      await act(async () => result.current.start());
      expect(mockRunBackfill).toHaveBeenCalledTimes(1);
    }
  );
});
