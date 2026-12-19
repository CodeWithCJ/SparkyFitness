import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';

import type {
  GarminStatus,
  WatchConnectivityEvents,
  WatchContextPayload,
} from '../../modules/watch-connectivity';

jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: {
    isSupported: jest.fn(() => true),
    isGarminAvailable: jest.fn(() => true),
    updateContext: jest.fn(() => Promise.resolve()),
    addListener: jest.fn(),
  },
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/services/garminSync', () => ({
  getGarminSync: jest.fn(),
  garminAccountEpoch: jest.fn(() => 0),
  stopGarminWhenDisabled: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../src/constants/garmin', () => ({
  isGarminWatchEnabled: jest.fn(() => true),
}));
// What rendering the whole bridge needs, for the account epoch of a push.
// The same objects on every render, as React Query and the stores give, so
// a rerender changes `pushContext` only when something it reads changes.
const mockStable = {
  noData: { data: undefined },
  noPreferences: { preferences: undefined },
  noCustomNutrients: { customNutrients: [] },
  noSummary: { summary: undefined },
  // Today's summary once it has loaded: only then does Garmin get a push.
  loadedSummary: {
    summary: {
      date: '2026-11-19',
      calorieGoal: 2000,
      caloriesConsumed: 1200,
      caloriesBurned: 300,
      activeCalories: 300,
      otherExerciseCalories: 0,
      netCalories: 900,
      remainingCalories: 1100,
      protein: { consumed: 80, goal: 140 },
      carbs: { consumed: 150, goal: 200 },
      fat: { consumed: 40, goal: 65 },
      fiber: { consumed: 20, goal: 30 },
      stepCalories: 0,
      exerciseMinutes: 0,
      exerciseMinutesGoal: 0,
      exerciseCaloriesGoal: 0,
      stepsGoal: 0,
      waterConsumed: 0,
      waterGoal: 0,
      waterFromFood: 0,
      waterManual: null,
      foodEntries: [],
      exerciseEntries: [],
      calorieBalance: {
        eaten: 1200,
        burned: 300,
        remaining: 1100,
        goal: 2000,
        net: 900,
        progress: 45,
        bmr: 1700,
        exerciseSource: 'active',
        tdeeProjection: null,
      },
      goals: {},
      customNutrientTotals: {},
      customNutrientGoals: {},
    },
    dataUpdatedAt: 1,
  },
  noSleep: { wakeUp: null, naps: [] },
  noSuggestions: { recentExercises: [], topExercises: [] },
  noPresets: { presets: [] },
  noPlans: { plans: [] },
  noRunProgram: { status: null, enabled: false },
  noRunPlans: [],
};
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual<typeof import('@tanstack/react-query')>(
    '@tanstack/react-query'
  ),
  useQuery: jest.fn(() => mockStable.noData),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(() => mockStable.noPreferences),
}));
jest.mock('../../src/hooks/useCustomNutrients', () => ({
  useCustomNutrients: jest.fn(() => mockStable.noCustomNutrients),
}));
jest.mock('../../src/hooks/useDailySummary', () => ({
  useDailySummary: jest.fn(() => mockStable.noSummary),
}));
jest.mock('../../src/hooks/useSleepDay', () => ({
  useSleepDay: jest.fn(() => mockStable.noSleep),
}));
jest.mock('../../src/hooks/useSuggestedExercises', () => ({
  useSuggestedExercises: jest.fn(() => mockStable.noSuggestions),
}));
jest.mock('../../src/hooks/useWorkoutPresets', () => ({
  useWorkoutPresets: jest.fn(() => mockStable.noPresets),
}));
jest.mock('../../src/hooks/useActiveWorkoutPlan', () => ({
  useActiveWorkoutPlans: jest.fn(() => mockStable.noPlans),
}));
jest.mock('../../src/hooks/useFasting', () => ({
  useCurrentFast: jest.fn(() => mockStable.noData),
}));
jest.mock('../../src/hooks/useZone2HeartRateBand', () => ({
  useZone2HeartRateBand: jest.fn(() => null),
}));
jest.mock('../../src/hooks/useWatchHeartRateZoneFloors', () => ({
  useWatchHeartRateZoneFloors: jest.fn(() => null),
}));
jest.mock('../../src/services/runProgramService', () => ({
  useRunProgram: jest.fn(() => mockStable.noRunProgram),
}));
jest.mock('../../src/utils/watchRunPlans', () => ({
  buildWatchRunPlans: jest.fn(() => mockStable.noRunPlans),
}));
jest.mock('../../src/services/watchIndoorScale', () => ({
  getWatchIndoorScale: jest.fn(() => Promise.resolve(null)),
  onWatchIndoorScaleChange: jest.fn(() => () => {}),
}));
jest.mock('../../src/services/gpsRecordingService', () => ({
  getRecordingPreferences: jest.fn(() =>
    Promise.resolve({
      audioCues: false,
      autoPause: false,
      checkInMinutes: 0,
      heartRateBand: null,
      paceBand: null,
    })
  ),
  onRecordingPreferenceChange: jest.fn(() => () => {}),
}));
jest.mock('../../src/services/watchServerCredentials', () => ({
  syncWatchServerCredentials: jest.fn(),
  isPayloadForActiveServer: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../src/services/api/measurementsApi', () => ({
  fetchMeasurementsRange: jest.fn(() => Promise.resolve([])),
}));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(() => Promise.resolve('server-1')),
}));

import {
  hasWatchTransport,
  relinkGarminSync,
  sendContextToWatches,
  subscribeGarminSync,
  useGarminWatchSync,
  useWatchCheckInBridge,
} from '../../src/hooks/useWatchCheckInBridge';
import {
  garminAccountEpoch,
  getGarminSync,
  stopGarminWhenDisabled,
  type GarminSync,
} from '../../src/services/garminSync';
import { syncWatchServerCredentials } from '../../src/services/watchServerCredentials';
import { buildGarminSnapshot } from '../../src/utils/garminSnapshot';
import { addLog } from '../../src/services/LogService';
import { isGarminWatchEnabled } from '../../src/constants/garmin';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';

const watch = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: {
      isSupported: jest.Mock;
      isGarminAvailable?: jest.Mock;
      updateContext: jest.Mock;
      addListener: jest.Mock;
    };
  }
).default;
const mockedGetGarminSync = getGarminSync as jest.MockedFunction<
  typeof getGarminSync
>;
const mockedGarminEnabled = isGarminWatchEnabled as jest.MockedFunction<
  typeof isGarminWatchEnabled
>;
const mockedAccountEpoch = garminAccountEpoch as jest.MockedFunction<
  typeof garminAccountEpoch
>;
const mockedSyncCredentials = syncWatchServerCredentials as jest.MockedFunction<
  typeof syncWatchServerCredentials
>;
const mockedUseDailySummary = (
  jest.requireMock('../../src/hooks/useDailySummary') as {
    useDailySummary: jest.Mock;
  }
).useDailySummary;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function fakeGarminSync(): jest.Mocked<GarminSync> {
  return {
    publish: jest.fn(() => Promise.resolve()),
    accountEpoch: jest.fn(() => 0),
    resync: jest.fn(() => Promise.resolve()),
    clearStaleWatches: jest.fn(() => Promise.resolve(true)),
    updateStatus: jest.fn(),
    start: jest.fn(() => Promise.resolve()),
    refreshDevices: jest.fn(() => Promise.resolve()),
    forgetAll: jest.fn(),
    clearAccount: jest.fn(() => Promise.resolve()),
  };
}

const context: WatchContextPayload = {
  pushedAt: 1_763_500_000_000,
  today: '2026-11-19',
  history: [],
  ackedClientIds: [],
  failedClientIds: [],
  energyUnit: 'kcal',
  workoutServerId: 'server-1',
  caloriesConsumed: 1200,
  caloriesBurned: 300,
  caloriesRemaining: 900,
  calorieGoalProgress: 0.5,
  goalNutrients: [],
};

describe('sendContextToWatches', () => {
  let garmin: jest.Mocked<GarminSync>;

  beforeEach(() => {
    jest.clearAllMocks();
    garmin = fakeGarminSync();
    mockedGetGarminSync.mockReturnValue(garmin);
    watch.isSupported.mockReturnValue(true);
    watch.updateContext.mockResolvedValue(undefined);
  });

  test('sends the context and publishes its Garmin snapshot, with the account epoch, when both transports are there', async () => {
    await expect(sendContextToWatches(context, 2, true)).resolves.toBe(true);

    expect(watch.updateContext).toHaveBeenCalledWith(context);
    expect(garmin.publish).toHaveBeenCalledWith(
      buildGarminSnapshot(context),
      2
    );
  });

  test('a push that started before there was a Garmin sync publishes nothing to it', async () => {
    await sendContextToWatches(context, null, true);

    expect(watch.updateContext).toHaveBeenCalledWith(context);
    expect(garmin.publish).not.toHaveBeenCalled();
  });

  test('starts both sends before waiting for either', () => {
    watch.updateContext.mockReturnValue(new Promise<void>(() => {}));

    void sendContextToWatches(context, 0, true);

    expect(watch.updateContext).toHaveBeenCalledTimes(1);
    expect(garmin.publish).toHaveBeenCalledTimes(1);
  });

  test('a failed Wear OS push still publishes the Garmin snapshot', async () => {
    watch.updateContext.mockRejectedValue(new Error('data layer down'));

    // Answers that the context did not reach the watch.
    await expect(sendContextToWatches(context, 0, true)).resolves.toBe(false);

    expect(garmin.publish).toHaveBeenCalledTimes(1);
    expect(addLog).toHaveBeenCalledWith(
      'Watch context push failed: Error: data layer down',
      'WARNING'
    );
  });

  test('does not wait for the Garmin publish, which can take a send timeout per watch', async () => {
    garmin.publish.mockReturnValue(new Promise<void>(() => {}));

    const outcome = await Promise.race([
      sendContextToWatches(context, 0, true).then(() => 'returned'),
      flush().then(() => 'still waiting'),
    ]);

    expect(outcome).toBe('returned');
    expect(garmin.publish).toHaveBeenCalledTimes(1);
  });

  test('a failed Garmin publish does not affect the Wear OS push', async () => {
    garmin.publish.mockRejectedValue(new Error('no Garmin Connect'));

    await expect(sendContextToWatches(context, 0, true)).resolves.toBe(true);
    await flush();

    expect(watch.updateContext).toHaveBeenCalledWith(context);
    expect(addLog).toHaveBeenCalledWith(
      'Garmin snapshot push failed: Error: no Garmin Connect',
      'WARNING'
    );
  });

  test('a send that throws before returning a promise is logged too', async () => {
    watch.updateContext.mockImplementation(() => {
      throw new Error('bridge gone');
    });

    await sendContextToWatches(context, 0, true);

    expect(garmin.publish).toHaveBeenCalledTimes(1);
    expect(addLog).toHaveBeenCalledWith(
      'Watch context push failed: Error: bridge gone',
      'WARNING'
    );
  });

  test('without a Garmin sync (no Garmin Connect, iOS) only the context goes out', async () => {
    mockedGetGarminSync.mockReturnValue(null);

    await sendContextToWatches(context, 0, true);

    expect(watch.updateContext).toHaveBeenCalledTimes(1);
    expect(garmin.publish).not.toHaveBeenCalled();
    expect(addLog).not.toHaveBeenCalled();
  });

  test('with Garmin only, the Wear OS context is not sent', async () => {
    watch.isSupported.mockReturnValue(false);

    await expect(sendContextToWatches(context, 0, true)).resolves.toBe(false);

    expect(watch.updateContext).not.toHaveBeenCalled();
    expect(garmin.publish).toHaveBeenCalledTimes(1);
  });

  test('with no Apple Watch or Wear OS watch paired, only Garmin gets the push', async () => {
    await expect(sendContextToWatches(context, 0, false)).resolves.toBe(false);

    expect(watch.updateContext).not.toHaveBeenCalled();
    expect(garmin.publish).toHaveBeenCalledWith(
      buildGarminSnapshot(context),
      0
    );
  });
});

describe('subscribeGarminSync', () => {
  type ResyncListener = WatchConnectivityEvents['onGarminResync'];
  type StatusListener = WatchConnectivityEvents['onGarminStatusChange'];

  let resyncListener: ResyncListener | null;
  let statusListener: StatusListener | null;
  let removes: jest.Mock[];
  let appStateHandler: ((state: AppStateStatus) => void) | null;
  let appStateRemove: jest.Mock;
  let garmin: jest.Mocked<GarminSync>;

  const foreground = async () => {
    appStateHandler?.('active');
    await flush();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resyncListener = null;
    statusListener = null;
    removes = [];
    appStateHandler = null;
    appStateRemove = jest.fn();
    garmin = fakeGarminSync();
    mockedGetGarminSync.mockReturnValue(garmin);
    watch.addListener.mockImplementation(
      (event: keyof WatchConnectivityEvents, listener: unknown) => {
        if (event === 'onGarminResync') {
          resyncListener = listener as ResyncListener;
        }
        if (event === 'onGarminStatusChange') {
          statusListener = listener as StatusListener;
        }
        const remove = jest.fn();
        removes.push(remove);
        return { remove };
      }
    );
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, handler) => {
        appStateHandler = handler as (state: AppStateStatus) => void;
        return { remove: appStateRemove };
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('listens, then starts the link and reads the watches', async () => {
    subscribeGarminSync();
    await flush();

    expect(watch.addListener).toHaveBeenCalledWith(
      'onGarminResync',
      expect.any(Function)
    );
    expect(watch.addListener).toHaveBeenCalledWith(
      'onGarminStatusChange',
      expect.any(Function)
    );
    expect(garmin.start).toHaveBeenCalledTimes(1);
    expect(garmin.refreshDevices).toHaveBeenCalledTimes(1);
    expect(garmin.start.mock.invocationCallOrder[0]).toBeLessThan(
      garmin.refreshDevices.mock.invocationCallOrder[0] ?? 0
    );
    // Both listeners first, so the status events the start causes are heard.
    expect(
      Math.max(...watch.addListener.mock.invocationCallOrder)
    ).toBeLessThan(garmin.start.mock.invocationCallOrder[0] ?? 0);
  });

  test('passes on resyncs and status changes to the sync of the moment', () => {
    subscribeGarminSync();
    const later = fakeGarminSync();
    mockedGetGarminSync.mockReturnValue(later);

    resyncListener?.({ deviceId: '42', reason: 'requested' });
    const status: GarminStatus = {
      state: 'ready',
      devices: [{ id: '42', name: 'fēnix', connected: true, app: 'installed' }],
    };
    statusListener?.(status);

    expect(later.resync).toHaveBeenCalledWith('42');
    expect(later.updateStatus).toHaveBeenCalledWith(status);
    expect(garmin.resync).not.toHaveBeenCalled();

    // Turned off meanwhile: the events are dropped.
    mockedGetGarminSync.mockReturnValue(null);
    expect(() =>
      resyncListener?.({ deviceId: '42', reason: 'connected' })
    ).not.toThrow();
  });

  test('does nothing where this install does not use Garmin', async () => {
    mockedGetGarminSync.mockReturnValue(null);

    subscribeGarminSync();
    await flush();

    expect(watch.addListener).not.toHaveBeenCalled();
    expect(garmin.start).not.toHaveBeenCalled();
  });

  test('turns a leftover native link off once at startup, not on each foreground', async () => {
    // A release install: the sync is off, but a development build may have
    // left the native flag that starts the link without JS.
    mockedGetGarminSync.mockReturnValue(null);

    subscribeGarminSync();
    await foreground();
    await foreground();

    expect(stopGarminWhenDisabled).toHaveBeenCalledTimes(1);
  });

  test('Garmin Connect installed while the app ran is picked up on the next foreground', async () => {
    mockedGetGarminSync.mockReturnValue(null);
    subscribeGarminSync();

    mockedGetGarminSync.mockReturnValue(garmin);
    await foreground();

    expect(watch.addListener).toHaveBeenCalledTimes(2);
    expect(garmin.start).toHaveBeenCalledTimes(1);
    expect(garmin.refreshDevices).toHaveBeenCalledTimes(1);
  });

  test('empties stale watches once, after the first start and read, not on each foreground', async () => {
    subscribeGarminSync();
    await flush();

    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(1);
    expect(garmin.refreshDevices.mock.invocationCallOrder[0]).toBeLessThan(
      garmin.clearStaleWatches.mock.invocationCallOrder[0]
    );

    await foreground();
    await foreground();

    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(1);
  });

  test('a sweep that did not conclude runs again on the next foreground, until one does', async () => {
    // An unreadable cache, or a watch list not known yet, says nothing.
    garmin.clearStaleWatches
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    subscribeGarminSync();
    await flush();
    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(1);

    await foreground();
    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(2);

    await foreground();
    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(2);
  });

  test('a sweep still running is not started again', async () => {
    let conclude: (concluded: boolean) => void = () => {};
    garmin.clearStaleWatches.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        conclude = resolve;
      })
    );
    subscribeGarminSync();
    await flush();

    await foreground();
    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(1);

    conclude(false);
    await flush();
    await foreground();
    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(2);
  });

  test('a start that fails leaves the sweep for the next foreground', async () => {
    garmin.start.mockRejectedValueOnce(new Error('no Garmin Connect'));
    subscribeGarminSync();
    await flush();
    expect(garmin.clearStaleWatches).not.toHaveBeenCalled();

    await foreground();

    expect(garmin.clearStaleWatches).toHaveBeenCalledTimes(1);
  });

  test('each foreground starts the link again and reads the watches, without listening twice', async () => {
    subscribeGarminSync();
    await flush();

    await foreground();
    appStateHandler?.('background');
    await flush();

    expect(watch.addListener).toHaveBeenCalledTimes(2);
    expect(garmin.start).toHaveBeenCalledTimes(2);
    expect(garmin.refreshDevices).toHaveBeenCalledTimes(2);
  });

  test('the cleanup stops listening and forgets every record', () => {
    const stop = subscribeGarminSync();

    stop();

    expect(removes).toHaveLength(2);
    for (const remove of removes) expect(remove).toHaveBeenCalledTimes(1);
    expect(appStateRemove).toHaveBeenCalledTimes(1);
    expect(garmin.forgetAll).toHaveBeenCalledTimes(1);
  });

  test('useGarminWatchSync subscribes with no server involved and cleans up on unmount', async () => {
    const { unmount } = renderHook(() => useGarminWatchSync());
    await flush();

    expect(garmin.start).toHaveBeenCalledTimes(1);

    unmount();

    for (const remove of removes) expect(remove).toHaveBeenCalledTimes(1);
    expect(garmin.forgetAll).toHaveBeenCalledTimes(1);
  });

  test('useGarminWatchSync answers whether the sync is linked, turning true when Garmin becomes available and false when it goes', async () => {
    mockedGetGarminSync.mockReturnValue(null);
    const { result } = renderHook(() => useGarminWatchSync());
    await act(flush);
    expect(result.current).toBe(false);

    mockedGetGarminSync.mockReturnValue(garmin);
    await act(async () => {
      relinkGarminSync();
      await flush();
    });
    expect(result.current).toBe(true);

    // The simulator switch turned off, or Garmin Connect removed, then a
    // return to the foreground.
    mockedGetGarminSync.mockReturnValue(null);
    await act(foreground);

    expect(result.current).toBe(false);
  });

  test('useGarminWatchSync is already true on the first render when Garmin was available at mount', () => {
    // The first render's value, not the settled one: starting false would
    // flip at once and make the bridge set up its listeners and push twice.
    const seen: boolean[] = [];
    renderHook(() => {
      const linked = useGarminWatchSync();
      seen.push(linked);
      return linked;
    });

    expect(seen[0]).toBe(true);
  });
});

describe('hasWatchTransport', () => {
  test('is true with Wear OS or the Apple Watch alone', () => {
    watch.isSupported.mockReturnValue(true);
    mockedGarminEnabled.mockReturnValue(false);
    expect(hasWatchTransport()).toBe(true);
  });

  test('is true where this install uses Garmin, alone', () => {
    watch.isSupported.mockReturnValue(false);
    mockedGarminEnabled.mockReturnValue(true);
    expect(hasWatchTransport()).toBe(true);
  });

  test('is false with neither, including Garmin Connect in a build without Garmin', () => {
    watch.isSupported.mockReturnValue(false);
    watch.isGarminAvailable?.mockReturnValue(true);
    mockedGarminEnabled.mockReturnValue(false);
    expect(hasWatchTransport()).toBe(false);
  });
});

describe('useWatchCheckInBridge Garmin account epoch', () => {
  let garmin: jest.Mocked<GarminSync>;

  beforeEach(() => {
    jest.clearAllMocks();
    garmin = fakeGarminSync();
    mockedGetGarminSync.mockReturnValue(garmin);
    mockedGarminEnabled.mockReturnValue(true);
    mockedUseDailySummary.mockReturnValue(mockStable.loadedSummary);
    watch.isSupported.mockReturnValue(false);
    watch.addListener.mockImplementation(() => ({ remove: jest.fn() }));
  });

  test('a push hands publish the epoch from before its fetch, so the sync can drop it after a clear mid-fetch', async () => {
    let answer: (serverId: string | null) => void = () => {};
    mockedSyncCredentials.mockReturnValue(
      new Promise<string | null>((resolve) => {
        answer = resolve;
      })
    );
    mockedAccountEpoch.mockReturnValue(3);

    const { unmount } = renderHook(() => useWatchCheckInBridge(true));
    await act(flush);
    expect(mockedSyncCredentials).toHaveBeenCalled();

    // The account is cleared (sign-in again to the same server) mid-fetch.
    mockedAccountEpoch.mockReturnValue(4);
    await act(async () => {
      answer('server-1');
      await flush();
    });

    expect(garmin.publish).toHaveBeenCalledTimes(1);
    expect(garmin.publish).toHaveBeenCalledWith(
      expect.objectContaining({ owner: 'server-1' }),
      3
    );
    unmount();
  });

  test('a push that crossed midnight before the bridge caught up gives Garmin nothing', async () => {
    const localization = jest.requireMock('expo-localization') as {
      getCalendars?: jest.Mock;
    };
    const previous = localization.getCalendars;
    const zone = { current: 'Pacific/Pago_Pago' }; // UTC-11
    localization.getCalendars = jest.fn(() => [{ timeZone: zone.current }]);
    try {
      mockedAccountEpoch.mockReturnValue(0);
      mockedSyncCredentials.mockResolvedValue('server-1');
      const { unmount } = renderHook(() => useWatchCheckInBridge(true));
      await act(flush);
      const requestContext = watch.addListener.mock.calls.find(
        ([event]) => event === 'onContextRequest'
      )?.[1] as (() => void) | undefined;
      expect(requestContext).toBeDefined();
      garmin.publish.mockClear();

      // The date moves on (UTC+14 is always a later date) before the bridge
      // renders again, and a watch asks: that push blanks the day's figures.
      zone.current = 'Pacific/Kiritimati';
      await act(async () => {
        requestContext?.();
        await flush();
      });

      // Only the new day's push reaches Garmin, with its day.
      expect(garmin.publish).toHaveBeenCalled();
      for (const [snapshot] of garmin.publish.mock.calls) {
        expect(snapshot.topics.goals).toHaveProperty('day');
      }
      unmount();
    } finally {
      localization.getCalendars = previous;
    }
  });

  test("a watch request that lands while the account changes does not publish the previous account's figures", async () => {
    mockedAccountEpoch.mockReturnValue(0);
    mockedSyncCredentials.mockResolvedValue('server-1');
    const { unmount } = renderHook(() => useWatchCheckInBridge(true));
    await act(flush);
    expect(garmin.publish).toHaveBeenCalledTimes(1);
    const requestContext = watch.addListener.mock.calls.find(
      ([event]) => event === 'onContextRequest'
    )?.[1] as (() => void) | undefined;
    expect(requestContext).toBeDefined();
    garmin.publish.mockClear();

    // A sign-in again to the same server: the account generation moves on
    // and the Garmin account is cleared (a new epoch) before the bridge
    // renders for the new account, and a watch asks meanwhile.
    bumpAccountGeneration();
    mockedAccountEpoch.mockReturnValue(1);
    await act(async () => {
      requestContext?.();
      await flush();
    });

    expect(garmin.publish).not.toHaveBeenCalled();
    unmount();
  });

  test('with Garmin available at mount, the listeners are set up once', async () => {
    mockedSyncCredentials.mockResolvedValue('server-1');

    const { unmount } = renderHook(() => useWatchCheckInBridge(true));
    await act(flush);

    expect(
      watch.addListener.mock.calls.filter(
        ([event]) => event === 'onContextRequest'
      )
    ).toHaveLength(1);
    unmount();
  });

  test('Garmin becoming available after mount, with no other watch transport, adds the listeners and pushes', async () => {
    mockedGetGarminSync.mockReturnValue(null);
    mockedGarminEnabled.mockReturnValue(false);
    mockedSyncCredentials.mockResolvedValue('server-1');

    const { unmount } = renderHook(() => useWatchCheckInBridge(true));
    await act(flush);
    expect(watch.addListener).not.toHaveBeenCalledWith(
      'onContextRequest',
      expect.any(Function)
    );

    // The simulator switch, or Garmin Connect installed while the app runs.
    mockedGarminEnabled.mockReturnValue(true);
    mockedGetGarminSync.mockReturnValue(garmin);
    await act(async () => {
      relinkGarminSync();
      await flush();
    });

    expect(watch.addListener).toHaveBeenCalledWith(
      'onContextRequest',
      expect.any(Function)
    );
    expect(garmin.publish).toHaveBeenCalledTimes(1);
    unmount();
  });
});

describe('useWatchCheckInBridge outbound gate with Garmin', () => {
  const mockedUseCustomNutrients = (
    jest.requireMock('../../src/hooks/useCustomNutrients') as {
      useCustomNutrients: jest.Mock;
    }
  ).useCustomNutrients;
  let garmin: jest.Mocked<GarminSync>;

  beforeEach(() => {
    jest.clearAllMocks();
    garmin = fakeGarminSync();
    mockedGetGarminSync.mockReturnValue(garmin);
    mockedGarminEnabled.mockReturnValue(true);
    mockedAccountEpoch.mockReturnValue(0);
    mockedSyncCredentials.mockResolvedValue('server-1');
    mockedUseDailySummary.mockReturnValue(mockStable.loadedSummary);
    watch.isSupported.mockReturnValue(true);
    watch.updateContext.mockResolvedValue(undefined);
    watch.addListener.mockImplementation(() => ({ remove: jest.fn() }));
  });

  test("Garmin gets nothing until today's summary has loaded, while the other watches still get the push", async () => {
    mockedUseDailySummary.mockReturnValue(mockStable.noSummary);
    const { rerender, unmount } = renderHook(() =>
      useWatchCheckInBridge(true, true)
    );
    await act(flush);
    expect(watch.updateContext).toHaveBeenCalled();
    expect(garmin.publish).not.toHaveBeenCalled();

    mockedUseDailySummary.mockReturnValue(mockStable.loadedSummary);
    rerender(undefined);
    await act(flush);

    expect(garmin.publish).toHaveBeenCalledTimes(1);
    expect(garmin.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        topics: {
          goals: expect.objectContaining({
            day: expect.any(String),
            consumed: 1200,
          }),
        },
      }),
      0
    );
    unmount();
  });

  test('with no Apple Watch or Wear OS watch paired, a linked Garmin sync still gets its data and the push', async () => {
    const { unmount } = renderHook(() => useWatchCheckInBridge(true, false));
    await act(flush);

    expect(mockedUseCustomNutrients).toHaveBeenLastCalledWith({
      enabled: true,
    });
    expect(garmin.publish).toHaveBeenCalledTimes(1);
    expect(watch.updateContext).not.toHaveBeenCalled();
    unmount();
  });

  test('with neither a paired watch nor Garmin, nothing is fetched or pushed', async () => {
    mockedGetGarminSync.mockReturnValue(null);
    mockedGarminEnabled.mockReturnValue(false);

    const { unmount } = renderHook(() => useWatchCheckInBridge(true, false));
    await act(flush);

    expect(mockedUseCustomNutrients).toHaveBeenLastCalledWith({
      enabled: false,
    });
    expect(garmin.publish).not.toHaveBeenCalled();
    expect(watch.updateContext).not.toHaveBeenCalled();
    unmount();
  });

  test('Garmin going away closes the gate again on a phone with no paired watch', async () => {
    const { unmount } = renderHook(() => useWatchCheckInBridge(true, false));
    await act(flush);
    expect(mockedUseCustomNutrients).toHaveBeenLastCalledWith({
      enabled: true,
    });

    // The simulator switch turned off in Settings → Garmin.
    mockedGarminEnabled.mockReturnValue(false);
    mockedGetGarminSync.mockReturnValue(null);
    await act(async () => {
      relinkGarminSync();
      await flush();
    });

    expect(mockedUseCustomNutrients).toHaveBeenLastCalledWith({
      enabled: false,
    });
    unmount();
  });

  test('a watch paired while the Garmin sync keeps pushes on gets the context at once', async () => {
    const { rerender, unmount } = renderHook(
      ({ paired }: { paired: boolean }) => useWatchCheckInBridge(true, paired),
      { initialProps: { paired: false } }
    );
    await act(flush);
    expect(watch.updateContext).not.toHaveBeenCalled();

    rerender({ paired: true });
    await act(flush);

    expect(watch.updateContext).toHaveBeenCalled();
    unmount();
  });
});
