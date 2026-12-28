import {
  useLiveHeartRateStore,
  useLiveWorkoutEnergyStore,
} from '../../src/stores/liveHeartRateStore';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { PresetSessionResponse } from '@workspace/shared';
import type { Exercise } from '../../src/types/exercise';
import { useWatchWorkoutBridge } from '../../src/hooks/useWatchWorkoutBridge';
import { invalidateExerciseCache } from '../../src/hooks/invalidateExerciseCache';
import { syncExerciseSessionInCache } from '../../src/hooks/syncExerciseSessionInCache';
import { queryClient } from '../../src/hooks/queryClient';
import { buildActiveWorkoutUpdateBody } from '../../src/utils/activeWorkoutPayload';
import * as activeWorkoutAutosave from '../../src/hooks/useActiveWorkoutAutosave';
import {
  runSerializedActiveWorkoutSave,
  saveActiveWorkoutSession,
} from '../../src/hooks/useActiveWorkoutAutosave';
import {
  __resetActiveWorkoutStoreForTests,
  persistActiveWorkoutStoreNow,
  resolveLiveSetId,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  getWorkout,
  updateWorkout,
  deleteWorkout,
  guardedDeleteWorkout,
  attachExerciseEntryWatchTelemetry,
  setExerciseEntryEffort,
} from '../../src/services/api/exerciseApi';
import { addLog } from '../../src/services/LogService';
import {
  __resetWatchTelemetryKeyForTests,
  deleteWatchTelemetryForConfig,
  getWatchDetachedStorageGeneration,
  notifyWatchTelemetryAccountSwitch,
  readWatchTelemetry,
  serializeWatchTelemetry,
  settleWatchTelemetryWrites,
  watchDetachedRevChainKey,
  watchDetachedWorkoutOpsKey,
  writeWatchDetachedStorage,
  writeWatchTelemetry,
  type WatchTelemetrySessionState,
} from '../../src/utils/watchTelemetryPersistence';
import { ApiError } from '../../src/services/api/errors';
import { clearServerConfigCache } from '../../src/services/storage';
import * as sessionAwaitingServer from '../../src/offline/sessionAwaitingServer';
import type { WatchHeartRateBatchPayload } from '../../modules/watch-connectivity';

jest.mock('../../src/services/api/exerciseApi', () => ({
  getWorkout: jest.fn(),
  updateWorkout: jest.fn(),
  deleteWorkout: jest.fn(),
  guardedDeleteWorkout: jest.fn(),
  attachExerciseEntryWatchTelemetry: jest.fn(),
  setExerciseEntryEffort: jest.fn(),
}));

const mockCheckServerConnection = jest.fn();
jest.mock('../../src/services/api/healthDataApi', () => ({
  checkServerConnection: (...args: unknown[]) =>
    mockCheckServerConnection(...args),
}));
const mockQueueActiveWorkout = jest.fn();
jest.mock('../../src/offline/workoutHandOver', () => ({
  queueActiveWorkoutForUpload: (...args: unknown[]) =>
    mockQueueActiveWorkout(...args),
}));

jest.mock('../../src/hooks/invalidateExerciseCache', () => ({
  invalidateExerciseCache: jest.fn(),
}));

jest.mock('../../src/hooks/syncExerciseSessionInCache', () => ({
  syncExerciseSessionInCache: jest.fn(),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

/**
 * Captured mockListeners, keyed by event name, so tests can fire them directly.
 * Named with a `mock` prefix so `jest.mock`'s factory (hoisted above this
 * module's other top-level code) is allowed to close over it.
 */
type Listener = (payload: unknown) => void;
const mockListeners = new Map<string, Listener>();
// The native module queues a batch before it emits the event. Tests that
// fire during restore rely on that queue for the replay.
const queuedHeartRateBatches: {
  clientId?: string;
  queueId?: string;
}[] = [];

jest.mock('../../modules/watch-connectivity', () => {
  const mockModule = {
    isSupported: jest.fn(() => true),
    isPaired: jest.fn(() => true),
    stopWorkout: jest.fn(),
    pendingHeartRateBatches: jest.fn(async () => [...queuedHeartRateBatches]),
    setTelemetryOwner: jest.fn(async () => undefined),
    takeDroppedHeartRateBatchCount: jest.fn(async () => 0),
    ackHeartRateBatches: jest.fn(async (ids: string[]) => {
      const drop = new Set(ids);
      for (let i = queuedHeartRateBatches.length - 1; i >= 0; i -= 1) {
        const batch = queuedHeartRateBatches[i];
        const id = batch.clientId || batch.queueId;
        if (id && drop.has(id)) queuedHeartRateBatches.splice(i, 1);
      }
    }),
    ackDetachedWorkoutEvent: jest.fn(async () => undefined),
    addListener: jest.fn((event: string, callback: Listener) => {
      mockListeners.set(event, callback);
      const remove = jest.fn(() => mockListeners.delete(event));
      return { remove };
    }),
  };
  return { __esModule: true, default: mockModule };
});

const mockUpdateWorkout = updateWorkout as jest.MockedFunction<
  typeof updateWorkout
>;
const mockGetWorkout = getWorkout as jest.MockedFunction<typeof getWorkout>;
const mockAttachTelemetry =
  attachExerciseEntryWatchTelemetry as jest.MockedFunction<
    typeof attachExerciseEntryWatchTelemetry
  >;
const mockSetEffort = setExerciseEntryEffort as jest.MockedFunction<
  typeof setExerciseEntryEffort
>;
const mockAddLog = addLog as jest.MockedFunction<typeof addLog>;
const mockStopWorkout = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: { stopWorkout: jest.Mock };
  }
).default.stopWorkout;
const mockPendingHeartRateBatches = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: {
      pendingHeartRateBatches: jest.Mock;
      ackHeartRateBatches: jest.Mock;
    };
  }
).default.pendingHeartRateBatches;
const mockNativeWatch = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: {
      setTelemetryOwner: jest.Mock;
      takeDroppedHeartRateBatchCount: jest.Mock;
    };
  }
).default;
const mockAckHeartRateBatches = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: { ackHeartRateBatches: jest.Mock };
  }
).default.ackHeartRateBatches;
const mockAckDetachedWorkoutEvent = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: { ackDetachedWorkoutEvent: jest.Mock };
  }
).default.ackDetachedWorkoutEvent;

// The active server config in these tests. The native module stamps every
// batch it receives with the config that was active then.
const OWNER = 'config-a';
const BUFFER_KEY = `sparky.watchTelemetryBuffer.${OWNER}`;

function stamp<T extends object>(batch: T): T & { ownerId: string } {
  return { ownerId: OWNER, ...batch };
}

async function useActiveConfig(ownerId: string | null): Promise<void> {
  clearServerConfigCache();
  if (ownerId) {
    const raw = await AsyncStorage.getItem('serverConfigs');
    let configs: { id: string; url: string; apiKey: string }[] = [];
    if (raw) {
      try {
        configs = JSON.parse(raw) as {
          id: string;
          url: string;
          apiKey: string;
        }[];
      } catch {
        configs = [];
      }
    }
    if (!configs.some((c) => c.id === ownerId)) {
      configs.push({
        id: ownerId,
        url: 'https://sparky.example.com',
        apiKey: '',
      });
      await AsyncStorage.setItem('serverConfigs', JSON.stringify(configs));
    }
    await AsyncStorage.setItem('activeServerConfigId', ownerId);
  } else {
    await AsyncStorage.removeItem('activeServerConfigId');
  }
}

function fire(event: string, payload: unknown) {
  let delivered = payload;
  if (event === 'onHeartRateBatch') {
    delivered = stamp(payload as object);
    queuedHeartRateBatches.push(
      delivered as { clientId?: string; queueId?: string }
    );
  }
  mockListeners.get(event)?.(delivered);
}

/** Hold the telemetry read without also swallowing the account-id lookup. */
function deferTelemetryRead(gate: Promise<string | null>): void {
  const getItem = AsyncStorage.getItem as jest.Mock;
  const previous = getItem.getMockImplementation();
  getItem.mockImplementation(async (key: string) => {
    if (
      key === 'sparky.watchTelemetryBuffer' ||
      key.startsWith('sparky.watchTelemetryBuffer.')
    ) {
      getItem.mockImplementation(previous ?? (() => Promise.resolve(null)));
      return gate;
    }
    if (previous) return previous(key);
    return null;
  });
}

function makeSession(
  overrides: Partial<PresetSessionResponse> = {}
): PresetSessionResponse {
  return {
    type: 'preset',
    id: 'session-1',
    entry_date: '2026-09-17',
    workout_preset_id: null,
    name: 'Push Day',
    description: null,
    notes: null,
    source: 'sparky',
    revision: 1,
    total_duration_minutes: 60,
    activity_details: [],
    exercises: [
      {
        id: 'ex-uuid-1',
        exercise_id: 'ex-1',
        duration_minutes: 20,
        calories_burned: 150,
        entry_date: '2026-09-17',
        notes: null,
        distance: null,
        avg_heart_rate: null,
        source: null,
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          calories_per_hour: 400,
          images: ['bench.jpg'],
        } as any,
        activity_details: [],
        sets: [
          {
            id: 101,
            set_number: 1,
            set_type: 'normal',
            reps: 10,
            weight: 60,
            duration: null,
            rest_time: 60,
            notes: null,
            rpe: null,
          },
        ],
      } as any,
    ],
    ...overrides,
  };
}

function getStore() {
  return useActiveWorkoutStore.getState();
}

describe('useWatchWorkoutBridge', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockListeners.clear();
    queuedHeartRateBatches.length = 0;
    await settleWatchTelemetryWrites();
    await AsyncStorage.clear();
    await useActiveConfig(OWNER);
    mockPendingHeartRateBatches.mockImplementation(async () => [
      ...queuedHeartRateBatches,
    ]);
    __resetActiveWorkoutStoreForTests();
    useLiveHeartRateStore.setState({ reading: null });
    useLiveWorkoutEnergyStore.getState().reset();
    mockUpdateWorkout.mockImplementation(async () => getStore().session!);
    mockAttachTelemetry.mockResolvedValue(undefined);
  });

  it('subscribes to all three watch events when enabled', () => {
    renderHook(() => useWatchWorkoutBridge(true));
    expect(mockListeners.has('onSetCompleted')).toBe(true);
    expect(mockListeners.has('onRestChanged')).toBe(true);
    expect(mockListeners.has('onHeartRateBatch')).toBe(true);
    expect(mockListeners.has('onWorkoutStop')).toBe(true);
  });

  describe('set timer started on the watch', () => {
    const fire = (payload: Record<string, unknown>) =>
      act(() => {
        mockListeners.get('onSetTimerStarted')!(payload);
      });

    beforeEach(() => {
      useActiveWorkoutStore.setState({
        sessionId: 'session-1',
        setTimerStartedAt: {},
        completedSetIds: {},
      });
    });

    it('starts the phone stopwatch from the watch start time', () => {
      renderHook(() => useWatchWorkoutBridge(true));
      const startedAt = Date.now() - 12_000;
      fire({ sessionId: 'session-1', setId: '101', startedAt });
      expect(getStore().setTimerStartedAt['101']).toBe(startedAt);
    });

    it('keeps a stopwatch that is already running', () => {
      const earlier = Date.now() - 30_000;
      useActiveWorkoutStore.setState({ setTimerStartedAt: { '101': earlier } });
      renderHook(() => useWatchWorkoutBridge(true));
      fire({ sessionId: 'session-1', setId: '101', startedAt: Date.now() });
      expect(getStore().setTimerStartedAt['101']).toBe(earlier);
    });

    it('ignores another session, a logged set, and a stale start', () => {
      useActiveWorkoutStore.setState({ completedSetIds: { '102': 1000 } });
      renderHook(() => useWatchWorkoutBridge(true));
      fire({ sessionId: 'other', setId: '101', startedAt: Date.now() });
      fire({ sessionId: 'session-1', setId: '102', startedAt: Date.now() });
      fire({
        sessionId: 'session-1',
        setId: '103',
        startedAt: Date.now() - 4 * 60 * 60 * 1000,
      });
      expect(getStore().setTimerStartedAt).toEqual({});
    });

    it('ignores a start from an earlier arm of the same session', () => {
      const armedAt = Date.now() - 60_000;
      useActiveWorkoutStore.setState({ watchArmedAt: armedAt });
      renderHook(() => useWatchWorkoutBridge(true));
      fire({
        sessionId: 'session-1',
        setId: '101',
        startedAt: Date.now(),
        armedAt: armedAt - 3_600_000,
      });
      expect(getStore().setTimerStartedAt).toEqual({});
      fire({
        sessionId: 'session-1',
        setId: '101',
        startedAt: Date.now(),
        armedAt,
      });
      expect(Object.keys(getStore().setTimerStartedAt)).toEqual(['101']);
    });
  });

  describe('set timer stopped on the watch', () => {
    const fire = (payload: Record<string, unknown>) =>
      act(() => {
        mockListeners.get('onSetTimerStopped')!(payload);
      });
    let startedAt = 0;

    beforeEach(() => {
      startedAt = Date.now() - 20_000;
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.setState({
        sessionId: 'session-1',
        setTimerStartedAt: { '101': startedAt },
        completedSetIds: {},
      });
    });

    it('stops the phone stopwatch and keeps the wrist time as the duration', () => {
      renderHook(() => useWatchWorkoutBridge(true));
      fire({ sessionId: 'session-1', setId: '101', seconds: 19, startedAt });
      expect(getStore().setTimerStartedAt['101']).toBeUndefined();
      expect(getStore().session!.exercises[0].sets[0].duration).toBe(19);
    });

    it('ignores a stop from an earlier run of the same set', () => {
      renderHook(() => useWatchWorkoutBridge(true));
      fire({
        sessionId: 'session-1',
        setId: '101',
        seconds: 19,
        startedAt: startedAt - 30_000,
      });
      expect(getStore().setTimerStartedAt['101']).toBe(startedAt);
      expect(getStore().session!.exercises[0].sets[0].duration).not.toBe(19);
    });

    it('accepts a stop whose start the phone clock clamped forward', () => {
      useActiveWorkoutStore.setState({ setTimerStartedAt: {} });
      renderHook(() => useWatchWorkoutBridge(true));
      const watchStart = Date.now() + 5_000;
      act(() => {
        mockListeners.get('onSetTimerStarted')!({
          sessionId: 'session-1',
          setId: '101',
          startedAt: watchStart,
        });
      });
      expect(getStore().setTimerStartedAt['101']).toBeLessThan(watchStart);
      fire({
        sessionId: 'session-1',
        setId: '101',
        seconds: 19,
        startedAt: watchStart,
      });
      expect(getStore().setTimerStartedAt['101']).toBeUndefined();
      expect(getStore().session!.exercises[0].sets[0].duration).toBe(19);
    });

    it('ignores another session, a logged set and a zero time', () => {
      useActiveWorkoutStore.setState({ completedSetIds: { '102': 1000 } });
      renderHook(() => useWatchWorkoutBridge(true));
      fire({ sessionId: 'other', setId: '101', seconds: 19, startedAt });
      fire({ sessionId: 'session-1', setId: '102', seconds: 19, startedAt });
      fire({ sessionId: 'session-1', setId: '101', seconds: 0, startedAt });
      expect(getStore().setTimerStartedAt['101']).toBeDefined();
    });
  });

  describe('rest changed on the watch', () => {
    const resting = (endsAt: number) => ({
      state: 'resting' as const,
      durationSec: 90,
      endsAt,
      pausedRemainingMs: null,
      scheduledNotificationId: null,
      instanceToken: 1,
    });
    const fire = (payload: Record<string, unknown>) =>
      act(() => {
        mockListeners.get('onRestChanged')!(payload);
      });

    beforeEach(() => {
      useActiveWorkoutStore.setState({ sessionId: 'session-1' });
    });

    it('skips the phone rest when the watch skips the same rest', () => {
      const endsAt = Date.now() + 60_000;
      useActiveWorkoutStore.setState({ rest: resting(endsAt) });
      renderHook(() => useWatchWorkoutBridge(true));
      fire({ sessionId: 'session-1', previousEndsAt: endsAt + 800 });
      expect(getStore().rest.state).toBe('ready');
    });

    it('moves the phone rest by the watch change, once', () => {
      const endsAt = Date.now() + 60_000;
      useActiveWorkoutStore.setState({ rest: resting(endsAt) });
      renderHook(() => useWatchWorkoutBridge(true));
      const payload = {
        sessionId: 'session-1',
        previousEndsAt: endsAt,
        endsAt: endsAt + 15_000,
      };
      fire(payload);
      expect(getStore().rest.endsAt).toBe(endsAt + 15_000);
      // The same message delivered again finds the rest already moved.
      fire(payload);
      expect(getStore().rest.endsAt).toBe(endsAt + 15_000);
    });

    it('ignores a change meant for a different rest or session', () => {
      const endsAt = Date.now() + 60_000;
      useActiveWorkoutStore.setState({ rest: resting(endsAt) });
      renderHook(() => useWatchWorkoutBridge(true));
      fire({ sessionId: 'session-1', previousEndsAt: endsAt - 90_000 });
      fire({ sessionId: 'other', previousEndsAt: endsAt });
      expect(getStore().rest).toMatchObject({ state: 'resting', endsAt });
    });
  });

  it('does not subscribe when disabled', () => {
    renderHook(() => useWatchWorkoutBridge(false));
    expect(mockListeners.size).toBe(0);
  });

  it('completes the matching set and flushes the session on onSetCompleted', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
      });
      // Let the async handler's completeSet + saveActiveWorkoutSession settle.
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getStore().completedSetIds['101']).toBeDefined();
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
  });

  it('un-logs the matching set and ignores a re-delivered transfer on onSetUncompleted', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getStore().completedSetIds['101']).toBeDefined();

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'client-2',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getStore().completedSetIds['101']).toBeUndefined();

    // Logged again on the phone; the same transfer arriving twice must not
    // undo that second log.
    act(() => {
      getStore().completeSet('101', Date.now());
    });
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'client-2',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
    });
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('applies an un-log that arrived before the set was logged', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'client-9',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getStore().completedSetIds['101']).toBeDefined();

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'client-9',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getStore().completedSetIds['101']).toBeUndefined();
  });

  it('ignores an un-log for a session that is not live', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
      getStore().completeSet('101', Date.now());
    });

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'client-3',
        sessionId: 'some-other-session',
        setId: '101',
      });
      await Promise.resolve();
    });
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it.each([
    ['inside the workout', 0, true],
    ['an hour before the workout began', -60 * 60_000, false],
  ])(
    'uses the watch tap time only when it is %s',
    async (_label, offsetMs, used) => {
      renderHook(() => useWatchWorkoutBridge(true));
      act(() => {
        getStore().startWorkout(makeSession());
      });
      const startedAt = getStore().startedAt!;
      const tapped = startedAt + offsetMs;
      const phoneNow = startedAt + 1_000;
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(phoneNow);

      try {
        await act(async () => {
          fire('onSetCompleted', {
            clientId: 'client-1',
            sessionId: 'session-1',
            setId: '101',
            completedAt: new Date(tapped).toISOString(),
          });
          await Promise.resolve();
          await Promise.resolve();
        });
      } finally {
        nowSpy.mockRestore();
      }

      const stamped = getStore().completedSetIds['101'];
      if (used) {
        expect(stamped).toBe(tapped);
      } else {
        // Ignored: the phone stamps its own clock instead.
        expect(stamped).toBe(phoneNow);
      }
    }
  );

  it('applies weight and reps typed on the watch before completing the set', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 82.5,
        reps: 6,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(82.5);
    expect(set.reps).toBe(6);
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('writes the carry distance the watch entered as km', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 40,
        distanceKm: 0.03,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(40);
    expect(set.distance).toBe(0.03);
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('writes the effort the watch picked', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        reps: 8,
        rpe: 9.5,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getStore().session!.exercises[0].sets[0].rpe).toBe(9.5);
  });

  it('applies only RPE on an rpeOnly follow-up for an already-completed set, preserving phone edits', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 80,
        reps: 10,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    const firstCompletedAt = getStore().completedSetIds['101'];
    expect(firstCompletedAt).toBeDefined();

    // Phone edits weight/reps before the watch gets confirmation.
    act(() => {
      getStore().updateSetField('101', { weight: 85, reps: 12 });
    });

    // Delayed Wear OS RPE follow-up still carries the watch's original values,
    // flagged with rpeOnly: true so only RPE is patched on the completed set.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-2',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 80,
        reps: 10,
        rpe: 8.5,
        rpeOnly: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(85);
    expect(set.reps).toBe(12);
    expect(set.rpe).toBe(8.5);
    expect(getStore().completedSetIds['101']).toBe(firstCompletedAt);
  });

  it('still overwrites an already-completed set when a normal completion arrives without rpeOnly', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
      getStore().updateSetField('101', { weight: 85, reps: 12 });
      getStore().completeSet('101');
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'apple-watch-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 90,
        reps: 8,
        rpe: 9,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(90);
    expect(set.reps).toBe(8);
    expect(set.rpe).toBe(9);
  });

  it('recovers full values from an rpeOnly follow-up if the initial completion never arrived', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'wear-rpe-followup-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 82.5,
        reps: 9,
        rpe: 8,
        rpeOnly: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(82.5);
    expect(set.reps).toBe(9);
    expect(set.rpe).toBe(8);
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('ignores a replayed completion for an already-completed set so phone edits survive restarts', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
      getStore().updateSetField('101', { weight: 85, reps: 12, rpe: 9 });
      getStore().completeSet('101');
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'replayed-after-restart-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 80,
        reps: 10,
        rpe: 7,
        replay: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(85);
    expect(set.reps).toBe(12);
    expect(set.rpe).toBe(9);
  });

  it('applies a replayed completion when the set was not yet completed on the phone', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'replayed-missed-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: 80,
        reps: 10,
        rpe: 8,
        replay: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(80);
    expect(set.reps).toBe(10);
    expect(set.rpe).toBe(8);
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('ignores an effort outside 1 to 10', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        reps: 8,
        rpe: 14,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getStore().session!.exercises[0].sets[0].rpe).toBeNull();
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('writes the hold the watch counted down, and leaves reps alone', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        duration: 32,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const set = getStore().session!.exercises[0].sets[0];
    expect(set.duration).toBe(32);
    expect(set.reps).toBe(10);
    expect(getStore().completedSetIds['101']).toBeDefined();
  });

  it('leaves planned values alone when the watch sends none', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'session-1',
        setId: '101',
        weightKg: null,
        reps: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // The fixture's planned 60kg x 10 survives rather than being nulled out.
    const set = getStore().session!.exercises[0].sets[0];
    expect(set.weight).toBe(60);
    expect(set.reps).toBe(10);
  });

  it('ignores a setCompleted for a session that is no longer active', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'client-1',
        sessionId: 'stale-session',
        setId: '101',
      });
      await Promise.resolve();
    });

    expect(getStore().completedSetIds['101']).toBeUndefined();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    expect(mockAddLog).toHaveBeenCalledWith(
      expect.stringContaining('no matching active session'),
      'WARNING'
    );
  });

  it('dedupes a re-delivered setCompleted by clientId', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    const payload = {
      clientId: 'client-1',
      sessionId: 'session-1',
      setId: '101',
    };
    await act(async () => {
      fire('onSetCompleted', payload);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      fire('onSetCompleted', payload);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
  });

  it('clears a live-start session and deletes it from the diary on workoutDiscard, without attaching heart rate', async () => {
    const mockDelete = deleteWorkout as jest.MockedFunction<
      typeof deleteWorkout
    >;
    mockDelete.mockResolvedValue(undefined);
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession(), { createdByLiveStart: true });
    });
    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
    });

    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: 'session-1' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getStore().sessionId).toBeNull();
    expect(mockDelete).toHaveBeenCalledWith('session-1');
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('only clears, without deleting, a discarded session that was not created by the live start', async () => {
    const mockDelete = deleteWorkout as jest.MockedFunction<
      typeof deleteWorkout
    >;
    mockDelete.mockClear();
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(getStore().sessionId).toBeNull();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('attaches telemetry for a session that is opened again after a watch discard', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    expect(getStore().sessionId).toBeNull();

    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
    });
    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      expect.objectContaining({ hrSamples: expect.any(Array) }),
      expect.objectContaining({ id: OWNER })
    );
  });

  it('ignores a workoutDiscard for a session that is not live', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: 'other-session' });
      await Promise.resolve();
    });

    expect(getStore().sessionId).toBe('session-1');
  });

  it('ignores a workoutDiscard from an earlier arm of the same session', async () => {
    const mockDelete = deleteWorkout as jest.MockedFunction<
      typeof deleteWorkout
    >;
    mockDelete.mockClear();
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession(), { createdByLiveStart: true });
      useActiveWorkoutStore.setState({ watchArmedAt: 2_000_000 });
    });

    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: 'session-1', armedAt: 1_000_000 });
      await Promise.resolve();
    });

    expect(getStore().sessionId).toBe('session-1');
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('buffers heart-rate batches for the matching session and attaches them on workoutStop', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
      // A batch for a session that no longer matches is dropped, not merged in.
      fire('onHeartRateBatch', {
        sessionId: 'other-session',
        exerciseEntryId: 'ex-uuid-1',
        samples: [{ t: '2026-09-17T10:00:20.000Z', bpm: 200 }],
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      },
      expect.objectContaining({ id: OWNER })
    );
    expect(getStore().sessionId).toBeNull();
  });

  it("buffers the phone's own heart-rate readings and attaches them when the workout ends", async () => {
    const { result } = renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    // Let the saved buffer restore: readings are only kept once it has.
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    act(() => {
      result.current.ingestPhoneHeartRate('session-1', {
        t: '2026-09-17T10:00:00.000Z',
        bpm: 120,
      });
      result.current.ingestPhoneHeartRate('session-1', {
        t: '2026-09-17T10:00:05.000Z',
        bpm: 124,
      });
      // The same reading twice, and one for another session, are not kept.
      result.current.ingestPhoneHeartRate('session-1', {
        t: '2026-09-17T10:00:05.000Z',
        bpm: 124,
      });
      result.current.ingestPhoneHeartRate('other-session', {
        t: '2026-09-17T10:00:10.000Z',
        bpm: 200,
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'headphones',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:05.000Z', bpm: 124 },
        ],
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it("files the phone's readings under the exercise they were taken in, and each exercise keeps its own source", async () => {
    const { result } = renderHook(() => useWatchWorkoutBridge(true));
    const baseExercise = makeSession().exercises[0];
    const baseSet = baseExercise.sets[0];
    act(() => {
      getStore().startWorkout(
        makeSession({
          exercises: [
            {
              ...baseExercise,
              id: 'ex-uuid-1',
              sets: [{ ...baseSet, id: 101, reps: 10, weight: 60 }],
            },
            {
              ...baseExercise,
              id: 'ex-uuid-2',
              exercise_id: 'ex-2',
              sets: [{ ...baseSet, id: 201, reps: 8, weight: 40 }],
            },
          ],
        })
      );
      useActiveWorkoutStore.setState({
        startedAt: Date.parse('2026-09-17T10:00:00.000Z'),
      });
      getStore().completeSet('101', Date.parse('2026-09-17T10:03:00.000Z'));
    });
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    // The second exercise is the active one now, but these two readings were
    // taken during the first (a phone that was locked caught up late).
    act(() => {
      result.current.ingestPhoneHeartRate('session-1', {
        t: '2026-09-17T10:01:00.000Z',
        bpm: 120,
      });
      result.current.ingestPhoneHeartRate('session-1', {
        t: '2026-09-17T10:01:10.000Z',
        bpm: 122,
      });
      // The watch measured the second exercise.
      fire('onHeartRateBatch', {
        clientId: 'wrist-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-2',
        samples: [
          { t: '2026-09-17T10:04:00.000Z', bpm: 140 },
          { t: '2026-09-17T10:04:10.000Z', bpm: 142 },
        ],
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      expect.objectContaining({
        hrSource: 'headphones',
        hrSamples: [
          { t: '2026-09-17T10:01:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:01:10.000Z', bpm: 122 },
        ],
      }),
      expect.objectContaining({ id: OWNER })
    );
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-2',
      expect.objectContaining({
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:04:00.000Z', bpm: 140 },
          { t: '2026-09-17T10:04:10.000Z', bpm: 142 },
        ],
      }),
      expect.objectContaining({ id: OWNER })
    );
  });

  it("puts the newest sample of a live batch on screen, not an ended workout's", async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        ],
      });
      fire('onHeartRateBatch', {
        sessionId: 'other-session',
        exerciseEntryId: 'ex-uuid-1',
        samples: [{ t: '2026-09-17T10:00:20.000Z', bpm: 200 }],
      });
    });

    // Batches apply once the saved telemetry buffer has been restored.
    await waitFor(() =>
      expect(useLiveHeartRateStore.getState().reading).toEqual({
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        bpm: 128,
        at: Date.parse('2026-09-17T10:00:10.000Z'),
      })
    );
  });

  it('shows a live reading as soon as the watch sends it, for the live session only', () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    const at = Date.now();

    act(() => {
      fire('onLiveHeartRate', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        bpm: 131.4,
        at,
      });
    });
    expect(useLiveHeartRateStore.getState().reading).toEqual({
      sessionId: 'session-1',
      exerciseEntryId: 'ex-uuid-1',
      bpm: 131,
      at,
    });

    act(() => {
      fire('onLiveHeartRate', {
        sessionId: 'other-session',
        exerciseEntryId: 'ex-uuid-1',
        bpm: 190,
        at: at + 1000,
      });
      fire('onLiveHeartRate', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        bpm: 0,
        at: at + 2000,
      });
    });
    expect(useLiveHeartRateStore.getState().reading?.bpm).toBe(131);
  });

  it('skips attaching heart rate for an exercise with fewer than two samples', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [{ t: '2026-09-17T10:00:00.000Z', bpm: 120 }],
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('does not re-attach an unchanged buffer on a second workoutStop', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
    });
    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    mockAttachTelemetry.mockClear();

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('attaches heart rate and stops the watch when the phone ends the workout', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
    });

    // The watch never sends workoutStop here — the wearer finished on the
    // phone, which is the common case and the one that used to strand the
    // buffered samples entirely.
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });

    expect(mockStopWorkout).toHaveBeenCalledWith(
      'session-1',
      expect.any(String),
      false
    );
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('tells the watch to drop the workout when the phone discards it', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [{ t: '2026-09-17T10:00:00.000Z', bpm: 120 }],
      });
    });
    mockAttachTelemetry.mockClear();

    await act(async () => {
      getStore().clearWorkout({ discarded: true });
      await Promise.resolve();
    });

    expect(mockStopWorkout).toHaveBeenCalledWith(
      'session-1',
      expect.any(String),
      true
    );
    // A discarded workout's heart rate is never attached.
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('attributes the watch drain that arrives after the phone ends the workout', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(
        makeSession({
          exercises: [
            {
              id: 'ex-uuid-1',
              exercise_id: 'ex-1',
              sets: [
                {
                  id: 101,
                  set_number: 1,
                  set_type: 'normal',
                  reps: 10,
                  weight: 60,
                },
              ],
            } as any,
            {
              id: 'ex-uuid-2',
              exercise_id: 'ex-2',
              sets: [
                {
                  id: 201,
                  set_number: 1,
                  set_type: 'normal',
                  reps: 8,
                  weight: 40,
                },
              ],
            } as any,
          ],
        })
      );
      useActiveWorkoutStore.setState({
        startedAt: Date.parse('2026-09-17T10:00:00.000Z'),
      });
      getStore().completeSet('101', Date.parse('2026-09-17T10:03:00.000Z'));
    });

    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });
    mockAttachTelemetry.mockClear();

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'late-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:04:00.000Z', bpm: 140 },
          { t: '2026-09-17T10:05:00.000Z', bpm: 144 },
        ],
        durationMinutes: 20,
      });
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-2',
      expect.objectContaining({
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:04:00.000Z', bpm: 140 },
          { t: '2026-09-17T10:05:00.000Z', bpm: 144 },
        ],
      }),
      expect.objectContaining({ id: OWNER })
    );
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        durationMinutes: 3,
      },
      expect.objectContaining({ id: OWNER })
    );
    expect(
      mockAttachTelemetry.mock.calls.filter(
        ([id, body]) => id === 'ex-uuid-1' && body.durationMinutes === 20
      )
    ).toHaveLength(0);
  });

  it('does not let a later agreeing batch restore the watch duration', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(
        makeSession({
          exercises: [
            {
              id: 'ex-uuid-1',
              exercise_id: 'ex-1',
              sets: [
                {
                  id: 101,
                  set_number: 1,
                  set_type: 'normal',
                  reps: 10,
                  weight: 60,
                },
              ],
            } as any,
            {
              id: 'ex-uuid-2',
              exercise_id: 'ex-2',
              sets: [
                {
                  id: 201,
                  set_number: 1,
                  set_type: 'normal',
                  reps: 8,
                  weight: 40,
                },
              ],
            } as any,
          ],
        })
      );
      useActiveWorkoutStore.setState({
        startedAt: Date.parse('2026-09-17T10:00:00.000Z'),
      });
      getStore().completeSet('101', Date.parse('2026-09-17T10:03:00.000Z'));
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:04:00.000Z', bpm: 140 },
          { t: '2026-09-17T10:04:10.000Z', bpm: 142 },
        ],
        durationMinutes: 999999,
      });
      fire('onHeartRateBatch', {
        clientId: 'hr-2',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-2',
        samples: [
          { t: '2026-09-17T10:05:00.000Z', bpm: 150 },
          { t: '2026-09-17T10:05:10.000Z', bpm: 151 },
        ],
        durationMinutes: 999999,
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    const posted = mockAttachTelemetry.mock.calls.map(
      (call) => call[1].durationMinutes
    );
    expect(posted).not.toContain(999999);
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      expect.objectContaining({ durationMinutes: 3 }),
      expect.objectContaining({ id: OWNER })
    );
  });

  it('sums the per-batch energy deltas into one measured calorie figure', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 12.5,
      });
      fire('onHeartRateBatch', {
        clientId: 'hr-2',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [{ t: '2026-09-17T10:01:00.000Z', bpm: 131 }],
        activeEnergyKcal: 7.5,
      });
    });

    await waitFor(() =>
      expect(useLiveWorkoutEnergyStore.getState().energy?.kcal).toBe(20)
    );

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
          { t: '2026-09-17T10:01:00.000Z', bpm: 131 },
        ],
        activeEnergyKcal: 20,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('posts the longest duration the watch reported for the exercise', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [],
        durationMinutes: 4.5,
      });
      fire('onHeartRateBatch', {
        clientId: 'hr-2',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [],
        durationMinutes: 2,
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        durationMinutes: 4.5,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('posts measured energy even when the series is too short to zone', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-energy-only',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [{ t: '2026-09-17T10:00:00.000Z', bpm: 120 }],
        activeEnergyKcal: 9,
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    // hrSamples omitted — one reading spans no time, so there is nothing to
    // bucket into zones — but the calories the watch measured still land.
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        activeEnergyKcal: 9,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('does not double-attach when the watch reports a stop the phone already handled', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
    });

    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);

    // The queued workoutStop lands afterwards. The buffer still holds the
    // samples — it is kept so a late batch can re-post the full series — but
    // nothing has arrived since the last attach, so there is nothing to send.
    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
  });

  it("re-posts the whole series when the watch's final batch lands after the phone finished", async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-late-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 40,
      });
    });

    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);

    // The watch answers the phone's stop signal with whatever HealthKit was
    // still holding — always after the session has already ended here.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'hr-late-2',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:20.000Z', bpm: 134 },
          { t: '2026-09-17T10:00:30.000Z', bpm: 141 },
        ],
        activeEnergyKcal: 7,
      });
      await Promise.resolve();
    });

    // The second post carries the FULL series and the FULL energy, not the
    // tail: the server derives avg/max, calories and the zone rows from
    // whatever one post contains, so a tail-only correction would overwrite
    // the workout's figures with its last minute's.
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(2);
    expect(mockAttachTelemetry).toHaveBeenLastCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
          { t: '2026-09-17T10:00:20.000Z', bpm: 134 },
          { t: '2026-09-17T10:00:30.000Z', bpm: 141 },
        ],
        activeEnergyKcal: 47,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('attaches a final batch for a workout too short to have sent one earlier', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    // Batches are a minute apart, so a workout ended before the first one
    // fires reaches here with the buffer never having seen this session.
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'hr-short',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 118 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 124 },
        ],
        activeEnergyKcal: 9,
      });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 118 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 124 },
        ],
        activeEnergyKcal: 9,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('ignores a batch for a workout that was never this session', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    await act(async () => {
      fire('onHeartRateBatch', {
        sessionId: 'session-from-another-phone',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
      });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('dedupes a re-delivered heart-rate batch by clientId so calories do not double', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    const payload = {
      clientId: 'hr-redeliver',
      sessionId: 'session-1',
      exerciseEntryId: 'ex-uuid-1',
      samples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
      ],
      activeEnergyKcal: 12.5,
    };
    act(() => {
      fire('onHeartRateBatch', payload);
      fire('onHeartRateBatch', payload);
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 12.5,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('skips energy on a batch with no clientId so a redelivery cannot double calories', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });

    act(() => {
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 12.5,
      });
      fire('onHeartRateBatch', {
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
          { t: '2026-09-17T10:00:20.000Z', bpm: 134 },
        ],
        activeEnergyKcal: 7.5,
      });
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });

    // Samples still merge (timestamp-deduped); energy is refused without a
    // clientId because transferUserInfo can redeliver the same delta.
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
          { t: '2026-09-17T10:00:20.000Z', bpm: 134 },
        ],
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('stays subscribed while the server is offline and flushes when it returns', async () => {
    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );
    expect(mockListeners.has('onSetCompleted')).toBe(true);
    expect(mockListeners.has('onRestChanged')).toBe(true);
    expect(mockListeners.has('onHeartRateBatch')).toBe(true);
    expect(mockListeners.has('onWorkoutStop')).toBe(true);
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-offline',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 12.5,
      });
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();

    await act(async () => {
      rerender({ connected: true });
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 12.5,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('reports unposted telemetry so the phone only polls while a flush is outstanding', async () => {
    const onPending = jest.fn();
    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected, onPending),
      { initialProps: { connected: false } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-pending',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 4,
      });
    });
    expect(onPending).toHaveBeenCalledWith(true);
    expect(mockAttachTelemetry).not.toHaveBeenCalled();

    await act(async () => {
      rerender({ connected: true });
      await Promise.resolve();
    });
    expect(onPending).toHaveBeenLastCalledWith(false);
  });
});

describe('useWatchWorkoutBridge across sessions, failures and watch finishes', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockListeners.clear();
    queuedHeartRateBatches.length = 0;
    await settleWatchTelemetryWrites();
    await AsyncStorage.clear();
    await useActiveConfig(OWNER);
    mockPendingHeartRateBatches.mockImplementation(async () => [
      ...queuedHeartRateBatches,
    ]);
    __resetActiveWorkoutStoreForTests();
    mockUpdateWorkout.mockImplementation(async () => getStore().session!);
    mockAttachTelemetry.mockResolvedValue(undefined);
  });

  const twoSamples = [
    { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
    { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
  ];

  it("still attaches a workout's final batch after the next workout has already started", async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    // Finished on the phone with nothing from the watch yet…
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });
    // …and a new workout started before the watch's queued drain arrived.
    act(() => {
      getStore().startWorkout(
        makeSession({ id: 'session-2', entry_date: '2026-09-17' })
      );
    });
    expect(getStore().sessionId).toBe('session-2');

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'hr-drain-1',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
        activeEnergyKcal: 12,
      });
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      'ex-uuid-1',
      {
        hrSource: 'watch',
        hrSamples: twoSamples,
        activeEnergyKcal: 12,
      },
      expect.objectContaining({ id: OWNER })
    );
  });

  it('drops an entry the server permanently rejects instead of retrying it forever', async () => {
    const onPending = jest.fn();
    renderHook(() => useWatchWorkoutBridge(true, true, onPending));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-404',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
      });
    });
    mockAttachTelemetry.mockRejectedValueOnce(
      new ApiError('Server error: 404 - not found', 404)
    );

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
    expect(onPending).toHaveBeenLastCalledWith(false);
    expect(mockAddLog).toHaveBeenCalledWith(
      expect.stringContaining('server rejected it (404)'),
      'WARNING',
      expect.any(Array)
    );

    // Nothing left to post: another stop does not ask the server again.
    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
  });

  it('keeps retrying after a server fault', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-500',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
      });
    });
    mockAttachTelemetry.mockRejectedValueOnce(
      new ApiError('Server error: 500 - boom', 500)
    );

    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(2);
  });

  it.each([401, 408, 429])(
    'keeps telemetry for a retryable %i instead of dropping it',
    async (status) => {
      renderHook(() => useWatchWorkoutBridge(true));
      act(() => {
        getStore().startWorkout(makeSession());
      });
      act(() => {
        fire('onHeartRateBatch', {
          clientId: `hr-${status}`,
          sessionId: 'session-1',
          exerciseEntryId: 'ex-uuid-1',
          samples: twoSamples,
        });
      });
      mockAttachTelemetry.mockRejectedValueOnce(
        new ApiError(`Server error: ${status}`, status)
      );

      await act(async () => {
        getStore().clearWorkout();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);

      await act(async () => {
        fire('onWorkoutStop', { sessionId: 'session-1' });
        await Promise.resolve();
      });
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(2);
    }
  );

  it('hands the workout to the upload queue when a watch finish finds the server away', async () => {
    mockCheckServerConnection.mockResolvedValue(false);
    mockQueueActiveWorkout.mockResolvedValue({ id: 'row-1' });
    const onWatchFinished = jest.fn();
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout(makeSession());
    });
    mockUpdateWorkout.mockRejectedValue(new Error('offline'));
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'set-away',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });

    expect(mockQueueActiveWorkout).toHaveBeenCalledWith({
      finishedAt: expect.any(String),
    });
    expect(getStore().sessionId).toBeNull();
    expect(onWatchFinished).toHaveBeenCalled();
  });

  it('keeps the phone workout open when a watch finish cannot save it', async () => {
    mockCheckServerConnection.mockResolvedValue(true);
    const onWatchFinished = jest.fn();
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout(makeSession());
    });
    mockUpdateWorkout.mockRejectedValue(new Error('offline'));
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'set-offline',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

    expect(getStore().sessionId).toBe('session-1');
    expect(getStore().completedSetIds).toHaveProperty('101');
    expect(onWatchFinished).not.toHaveBeenCalled();
    expect(mockAddLog).toHaveBeenCalledWith(
      expect.stringContaining('kept the phone workout open'),
      'WARNING'
    );
  });

  it('leaves an unknown-session batch queued until restore has finished', async () => {
    let releaseRead: (value: string | null) => void = () => {};
    const gate = new Promise<string | null>((resolve) => {
      releaseRead = resolve;
    });
    deferTelemetryRead(gate);
    const batch = stamp({
      clientId: 'hr-early',
      sessionId: 'session-unknown',
      exerciseEntryId: 'ex-uuid-9',
      samples: twoSamples,
    });
    mockPendingHeartRateBatches.mockResolvedValue([batch]);
    act(() => {
      getStore().startWorkout(makeSession());
    });

    renderHook(() => useWatchWorkoutBridge(true, true));
    act(() => {
      fire('onHeartRateBatch', batch);
    });
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();

    await act(async () => {
      releaseRead(null);
    });
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-early']);
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    expect(mockAddLog).toHaveBeenCalledWith(
      expect.stringContaining('unknown session'),
      'WARNING',
      expect.any(Array)
    );
  });

  it('logs a batch for a session it has no record of instead of dropping it silently', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-stranger',
        sessionId: 'session-unknown',
        exerciseEntryId: 'ex-uuid-9',
        samples: twoSamples,
      });
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-stranger']);
    expect(mockAddLog).toHaveBeenCalledWith(
      expect.stringContaining('unknown session session-unknown'),
      'WARNING',
      expect.any(Array)
    );
  });

  it('keeps an unposted batch across a remount and posts it when the server is back', async () => {
    const first = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-kept',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 9,
      });
    });

    await waitFor(async () => {
      const saved = await readWatchTelemetry(
        () => ({
          samples: new Map(),
          energy: new Map(),
          durations: new Map(),
          durationFromTimeline: false,
          handledBatchClientIds: new Set(),
          hrSources: new Map(),
          entryDate: null,
          unposted: false,
          endedAt: null,
          attribution: null,
        }),
        OWNER
      );
      expect(saved.get('session-1')?.unposted).toBe(true);
    });
    first.unmount();

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        'ex-uuid-1',
        {
          hrSource: 'watch',
          hrSamples: [
            { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
            { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
          ],
          activeEnergyKcal: 9,
        },
        expect.objectContaining({ id: OWNER })
      );
    });
  });

  it('leaves the native queue when restoring saved telemetry fails', async () => {
    const getItem = AsyncStorage.getItem as jest.Mock;
    const previous = getItem.getMockImplementation();
    getItem.mockImplementation(async (key: string) => {
      if (
        key === 'sparky.watchTelemetryBuffer' ||
        key.startsWith('sparky.watchTelemetryBuffer.')
      ) {
        throw new Error('disk');
      }
      if (previous) return previous(key);
      return null;
    });
    mockPendingHeartRateBatches.mockResolvedValue([
      stamp({
        clientId: 'hr-queued',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
      }),
    ]);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('restore failed'),
        'WARNING'
      );
    });
    expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
    getItem.mockImplementation(previous ?? (() => Promise.resolve(null)));
    view.unmount();
  });

  it('does not wipe saved telemetry when the keychain read fails', async () => {
    await AsyncStorage.setItem(BUFFER_KEY, 'sealed-not-plaintext');
    __resetWatchTelemetryKeyForTests();
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(
      new Error('locked')
    );
    (AsyncStorage.removeItem as jest.Mock).mockClear();

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('restore failed'),
        'WARNING'
      );
    });
    expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();
    expect(AsyncStorage.removeItem).not.toHaveBeenCalledWith(BUFFER_KEY);
    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBe('sealed-not-plaintext');
  });

  it('does not let a live batch replace the saved buffer before restore finishes', async () => {
    const empty = (): WatchTelemetrySessionState => ({
      samples: new Map(),
      energy: new Map(),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: 1_000,
      attribution: null,
    });
    const older = empty();
    older.endedAt = Date.now();
    older.samples.set('ex-old', [
      { t: '2026-09-17T09:00:00.000Z', bpm: 100 },
      { t: '2026-09-17T09:00:10.000Z', bpm: 108 },
    ]);
    await writeWatchTelemetry(
      new Map<string, WatchTelemetrySessionState>([['session-old', older]]),
      OWNER
    );
    const stored = await AsyncStorage.getItem(BUFFER_KEY);
    let releaseRead: (value: string | null) => void = () => {};
    const gate = new Promise<string | null>((resolve) => {
      releaseRead = resolve;
    });
    deferTelemetryRead(gate);
    (AsyncStorage.setItem as jest.Mock).mockClear();
    (AsyncStorage.removeItem as jest.Mock).mockClear();
    const batch = stamp({
      clientId: 'hr-live',
      sessionId: 'session-1',
      exerciseEntryId: 'ex-uuid-1',
      samples: twoSamples,
      activeEnergyKcal: 4,
    });
    mockPendingHeartRateBatches.mockResolvedValue([batch]);
    act(() => {
      getStore().startWorkout(makeSession());
    });

    renderHook(() => useWatchWorkoutBridge(true, true));
    act(() => {
      fire('onHeartRateBatch', batch);
    });
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
    expect(AsyncStorage.setItem).not.toHaveBeenCalledWith(
      BUFFER_KEY,
      expect.anything()
    );
    expect(AsyncStorage.removeItem).not.toHaveBeenCalledWith(BUFFER_KEY);

    await act(async () => {
      releaseRead(stored);
    });
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-live']);
    });
    await settleWatchTelemetryWrites();
    const saved = await readWatchTelemetry(empty, OWNER);
    expect(saved.get('session-old')?.samples.get('ex-old')).toHaveLength(2);
    expect(saved.get('session-1')?.energy.get('ex-uuid-1')).toBe(4);
  });

  it('leaves a batch for another server config queued and unapplied', async () => {
    act(() => {
      getStore().startWorkout(makeSession());
    });
    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });
    expect(mockNativeWatch.setTelemetryOwner).toHaveBeenCalledWith(OWNER);

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-other',
        ownerId: 'config-b',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
        activeEnergyKcal: 6,
      });
      fire('onHeartRateBatch', {
        clientId: 'hr-unowned',
        ownerId: undefined,
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
        activeEnergyKcal: 6,
      });
    });
    await settleWatchTelemetryWrites();

    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
    const saved = await readWatchTelemetry(
      (): WatchTelemetrySessionState => ({
        samples: new Map(),
        energy: new Map(),
        durations: new Map(),
        durationFromTimeline: false,
        handledBatchClientIds: new Set(),
        hrSources: new Map(),
        entryDate: null,
        unposted: false,
        endedAt: null,
        attribution: null,
      }),
      OWNER
    );
    expect(saved.get('session-1')?.energy.get('ex-uuid-1')).toBeUndefined();
  });

  it('applies and saves nothing while no server config is active', async () => {
    await useActiveConfig(null);
    act(() => {
      getStore().startWorkout(makeSession());
    });
    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockNativeWatch.setTelemetryOwner).toHaveBeenCalledWith('');
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'hr-nobody',
        ownerId: undefined,
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
      });
    });
    await settleWatchTelemetryWrites();

    expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('retries a failed restore when the app returns to the foreground, then replays the queue', async () => {
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    // react-native's jest setup already mocks this. Swap the implementation
    // and put it back, rather than restoring a spy that would clear it.
    const addEventListener = AppState.addEventListener as jest.Mock;
    const originalAddEventListener = addEventListener.getMockImplementation();
    addEventListener.mockImplementation(
      (_type: string, listener: (state: AppStateStatus) => void) => {
        appStateListeners.push(listener);
        return { remove: jest.fn() };
      }
    );
    const getItem = AsyncStorage.getItem as jest.Mock;
    const previous = getItem.getMockImplementation();
    getItem.mockImplementation(async (key: string) => {
      if (key === BUFFER_KEY) {
        getItem.mockImplementation(previous ?? (() => Promise.resolve(null)));
        throw new Error('disk');
      }
      if (previous) return previous(key);
      return null;
    });
    act(() => {
      getStore().startWorkout(makeSession());
    });
    mockPendingHeartRateBatches.mockResolvedValue([
      stamp({
        clientId: 'hr-waiting',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-1',
        samples: twoSamples,
        activeEnergyKcal: 5,
      }),
    ]);

    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockAddLog).toHaveBeenCalledWith(
          expect.stringContaining('restore failed'),
          'WARNING'
        );
      });
      expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();

      await act(async () => {
        for (const listener of appStateListeners) listener('active');
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-waiting']);
      });
      view.unmount();
    } finally {
      if (originalAddEventListener) {
        addEventListener.mockImplementation(originalAddEventListener);
      }
    }
  });

  it('holds a batch for a known session until the workout store has loaded', async () => {
    jest.useFakeTimers();
    const base = makeSession();
    const session = makeSession({
      exercises: [base.exercises[0], { ...base.exercises[0], id: 'ex-uuid-2' }],
    });
    const saved: WatchTelemetrySessionState = {
      samples: new Map([['ex-uuid-1', twoSamples]]),
      energy: new Map(),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(['hr-earlier']),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: null,
      attribution: null,
    };
    // Plain JSON, which restore still reads, so nothing waits on real crypto
    // while the clock is fake.
    await AsyncStorage.setItem(
      BUFFER_KEY,
      serializeWatchTelemetry(new Map([['session-1', saved]]))
    );
    let finishHydration: (() => void) | undefined;
    const hasHydrated = jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(false);
    const onFinishHydration = jest
      .spyOn(useActiveWorkoutStore.persist, 'onFinishHydration')
      .mockImplementation((listener) => {
        finishHydration = () => listener(useActiveWorkoutStore.getState());
        return () => undefined;
      });
    const later = [
      { t: '2026-09-17T10:05:00.000Z', bpm: 131 },
      { t: '2026-09-17T10:05:10.000Z', bpm: 135 },
    ];
    mockPendingHeartRateBatches.mockResolvedValue([
      stamp({
        clientId: 'hr-second-exercise',
        sessionId: 'session-1',
        exerciseEntryId: 'ex-uuid-2',
        samples: later,
      }),
    ]);

    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, false));
      await act(async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        await jest.advanceTimersByTimeAsync(10_000);
      });
      // Restore went ahead without the store. The session is known from the
      // saved buffer, but not which exercises it has, so nothing is applied.
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      expect(mockAckHeartRateBatches).not.toHaveBeenCalled();

      hasHydrated.mockReturnValue(true);
      await act(async () => {
        getStore().startWorkout(session);
        finishHydration?.();
        await jest.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await settleWatchTelemetryWrites();
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
        'hr-second-exercise',
      ]);
      const stored = await readWatchTelemetry(
        (): WatchTelemetrySessionState => ({ ...saved, samples: new Map() }),
        OWNER
      );
      expect(stored.get('session-1')?.samples.get('ex-uuid-2')).toEqual(later);
      view.unmount();
    } finally {
      hasHydrated.mockRestore();
      onFinishHydration.mockRestore();
      jest.useRealTimers();
    }
  });

  it('saves once and acks once when replaying a backlog', async () => {
    act(() => {
      getStore().startWorkout(makeSession());
    });
    mockPendingHeartRateBatches.mockResolvedValue(
      [0, 1, 2].map((minute) =>
        stamp({
          clientId: `hr-backlog-${minute}`,
          sessionId: 'session-1',
          exerciseEntryId: 'ex-uuid-1',
          samples: [
            { t: `2026-09-17T10:0${minute}:00.000Z`, bpm: 120 + minute },
            { t: `2026-09-17T10:0${minute}:10.000Z`, bpm: 125 + minute },
          ],
        })
      )
    );
    (AsyncStorage.setItem as jest.Mock).mockClear();

    renderHook(() => useWatchWorkoutBridge(true, false));
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalled();
    });

    expect(mockAckHeartRateBatches).toHaveBeenCalledTimes(1);
    expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
      'hr-backlog-0',
      'hr-backlog-1',
      'hr-backlog-2',
    ]);
    const bufferWrites = (AsyncStorage.setItem as jest.Mock).mock.calls.filter(
      ([key]) => key === BUFFER_KEY
    );
    expect(bufferWrites).toHaveLength(1);
  });

  it('restores without the workout store when it never loads, and replays once it does', async () => {
    jest.useFakeTimers();
    let finishHydration: (() => void) | undefined;
    const hasHydrated = jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(false);
    const onFinishHydration = jest
      .spyOn(useActiveWorkoutStore.persist, 'onFinishHydration')
      .mockImplementation((listener) => {
        finishHydration = () => listener(useActiveWorkoutStore.getState());
        return () => undefined;
      });
    const batch = stamp({
      clientId: 'hr-before-store',
      sessionId: 'session-unknown',
      exerciseEntryId: 'ex-uuid-9',
      samples: twoSamples,
    });
    mockPendingHeartRateBatches.mockResolvedValue([batch]);

    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('Workout store has not loaded'),
        'WARNING'
      );
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      // The store has not said which session is live, so the batch stays.
      expect(mockAckHeartRateBatches).not.toHaveBeenCalled();

      hasHydrated.mockReturnValue(true);
      await act(async () => {
        finishHydration?.();
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-before-store']);
      view.unmount();
    } finally {
      hasHydrated.mockRestore();
      onFinishHydration.mockRestore();
      jest.useRealTimers();
    }
  });

  it('puts batches the native queue dropped into the app log', async () => {
    mockNativeWatch.takeDroppedHeartRateBatchCount.mockResolvedValueOnce(3);
    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('dropped 3 batch(es)'),
        'WARNING'
      );
    });
  });

  it("purges the previous account's telemetry when the account changes on the same config", async () => {
    const previous: WatchTelemetrySessionState = {
      samples: new Map([['ex-old', twoSamples]]),
      energy: new Map([['ex-old', 7]]),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(['hr-old']),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: Date.now(),
      attribution: null,
    };
    await writeWatchTelemetry(new Map([['session-old', previous]]), OWNER);
    // The server is unreachable, so the samples are still unposted when the
    // account changes.
    mockAttachTelemetry.mockRejectedValue(new Error('offline'));
    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });
    queuedHeartRateBatches.push(
      stamp({
        clientId: 'hr-queued-old',
        sessionId: 'session-old',
        exerciseEntryId: 'ex-old',
        samples: twoSamples,
      })
    );
    mockPendingHeartRateBatches.mockClear();
    mockAttachTelemetry.mockReset();
    mockAttachTelemetry.mockResolvedValue(undefined);

    // Same server config, different person: the config id does not change.
    await act(async () => {
      notifyWatchTelemetryAccountSwitch(async () => [OWNER]);
    });
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalledTimes(2);
    });
    await settleWatchTelemetryWrites();

    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();
    expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-queued-old']);
    expect(queuedHeartRateBatches).toHaveLength(0);
    view.rerender({ connected: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('does not restore the previous account when its telemetry purge fails', async () => {
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    const addEventListener = AppState.addEventListener as jest.Mock;
    const originalAddEventListener = addEventListener.getMockImplementation();
    addEventListener.mockImplementation(
      (_type: string, listener: (state: AppStateStatus) => void) => {
        appStateListeners.push(listener);
        return { remove: jest.fn() };
      }
    );
    const previous: WatchTelemetrySessionState = {
      samples: new Map([['ex-old', twoSamples]]),
      energy: new Map([['ex-old', 7]]),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(['hr-old']),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: Date.now(),
      attribution: null,
    };
    await writeWatchTelemetry(new Map([['session-old', previous]]), OWNER);
    mockAttachTelemetry.mockRejectedValue(new Error('offline'));

    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, false));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });
      mockPendingHeartRateBatches.mockClear();
      mockAttachTelemetry.mockReset();
      mockAttachTelemetry.mockResolvedValue(undefined);
      const removeItem = AsyncStorage.removeItem as jest.Mock;
      const originalRemoveItem = removeItem.getMockImplementation();
      removeItem.mockImplementationOnce(async () => {
        throw new Error('disk');
      });
      const getItem = AsyncStorage.getItem as jest.Mock;
      getItem.mockClear();

      await act(async () => {
        notifyWatchTelemetryAccountSwitch(async () => [OWNER]);
      });
      await waitFor(() => {
        expect(mockAddLog).toHaveBeenCalledWith(
          expect.stringContaining('purge on account switch failed'),
          'WARNING'
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      // The purge failed, so the buffer is still there, and nothing reads it.
      expect(getItem).not.toHaveBeenCalledWith(BUFFER_KEY);
      expect(await AsyncStorage.getItem(BUFFER_KEY)).not.toBeNull();
      expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();
      getItem.mockClear();
      if (originalRemoveItem) removeItem.mockImplementation(originalRemoveItem);

      await act(async () => {
        for (const listener of appStateListeners) listener('active');
      });
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });
      expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();
      expect(mockAttachTelemetry).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      if (originalAddEventListener) {
        addEventListener.mockImplementation(originalAddEventListener);
      }
    }
  });

  it('purges a config after an account switch even when the bridge is not running', async () => {
    const previous: WatchTelemetrySessionState = {
      samples: new Map([['ex-old', twoSamples]]),
      energy: new Map([['ex-old', 7]]),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(['hr-old']),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: Date.now(),
      attribution: null,
    };
    await writeWatchTelemetry(new Map([['session-old', previous]]), OWNER);
    queuedHeartRateBatches.push(
      stamp({
        clientId: 'hr-queued-old',
        sessionId: 'session-old',
        exerciseEntryId: 'ex-old',
        samples: twoSamples,
      })
    );

    // No bridge mounted, so nothing knows the owner. The purge still runs
    // for the config the identity change names.
    notifyWatchTelemetryAccountSwitch(async () => [OWNER]);
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-queued-old']);
    });
    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('waits for the configs of an identity change before restoring', async () => {
    const previous: WatchTelemetrySessionState = {
      samples: new Map([['ex-old', twoSamples]]),
      energy: new Map([['ex-old', 7]]),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(['hr-old']),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: Date.now(),
      attribution: null,
    };
    await writeWatchTelemetry(new Map([['session-old', previous]]), OWNER);
    mockAttachTelemetry.mockRejectedValue(new Error('offline'));
    renderHook(() => useWatchWorkoutBridge(true, false));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });
    mockPendingHeartRateBatches.mockClear();
    mockAttachTelemetry.mockReset();
    mockAttachTelemetry.mockResolvedValue(undefined);
    const getItem = AsyncStorage.getItem as jest.Mock;
    getItem.mockClear();

    let releaseIds: (ids: string[]) => void = () => {};
    const ids = new Promise<string[]>((resolve) => {
      releaseIds = resolve;
    });
    await act(async () => {
      notifyWatchTelemetryAccountSwitch(() => ids);
    });
    // The ids are still loading, so restore has not read anything yet.
    expect(getItem).not.toHaveBeenCalledWith(BUFFER_KEY);
    expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();

    await act(async () => {
      releaseIds([OWNER]);
    });
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });
    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('keeps restore blocked until the configs of an identity change can be read', async () => {
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    const addEventListener = AppState.addEventListener as jest.Mock;
    const originalAddEventListener = addEventListener.getMockImplementation();
    addEventListener.mockImplementation(
      (_type: string, listener: (state: AppStateStatus) => void) => {
        appStateListeners.push(listener);
        return { remove: jest.fn() };
      }
    );
    const previous: WatchTelemetrySessionState = {
      samples: new Map([['ex-old', twoSamples]]),
      energy: new Map([['ex-old', 7]]),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(['hr-old']),
      hrSources: new Map(),
      entryDate: '2026-09-17',
      unposted: true,
      endedAt: Date.now(),
      attribution: null,
    };
    await writeWatchTelemetry(new Map([['session-old', previous]]), OWNER);
    mockAttachTelemetry.mockRejectedValue(new Error('offline'));

    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, false));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });
      mockPendingHeartRateBatches.mockClear();
      mockAttachTelemetry.mockReset();
      mockAttachTelemetry.mockResolvedValue(undefined);
      const getItem = AsyncStorage.getItem as jest.Mock;
      getItem.mockClear();
      // Storage fails until the test says otherwise, however often the
      // reader is retried.
      let storageWorks = false;
      const readIds = jest.fn(async (): Promise<string[]> => {
        if (!storageWorks) throw new Error('disk');
        return [OWNER];
      });

      await act(async () => {
        notifyWatchTelemetryAccountSwitch(readIds);
      });
      await waitFor(() => {
        expect(mockAddLog).toHaveBeenCalledWith(
          expect.stringContaining('config read on account switch failed'),
          'WARNING'
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      // The ids could not be read, so nothing counts as purged yet.
      expect(getItem).not.toHaveBeenCalledWith(BUFFER_KEY);
      expect(mockPendingHeartRateBatches).not.toHaveBeenCalled();

      storageWorks = true;
      await act(async () => {
        for (const listener of appStateListeners) listener('active');
      });
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });
      expect(readIds.mock.calls.length).toBeGreaterThan(1);
      expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();
      expect(mockAttachTelemetry).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      if (originalAddEventListener) {
        addEventListener.mockImplementation(originalAddEventListener);
      }
    }
  });

  it('applies a heart-rate batch that was queued before JavaScript was listening', async () => {
    act(() => {
      getStore().startWorkout(makeSession());
    });
    mockPendingHeartRateBatches.mockResolvedValue([
      stamp({
        clientId: 'hr-queued',
        sessionId: 'session-unknown',
        exerciseEntryId: 'ex-uuid-9',
        samples: [
          { t: '2026-09-17T11:00:00.000Z', bpm: 110 },
          { t: '2026-09-17T11:00:10.000Z', bpm: 118 },
        ],
        activeEnergyKcal: 4,
      }),
    ]);

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['hr-queued']);
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    const saved = await readWatchTelemetry(
      () => ({
        samples: new Map(),
        energy: new Map(),
        durations: new Map(),
        durationFromTimeline: false,
        handledBatchClientIds: new Set<string>(),
        hrSources: new Map(),
        entryDate: null,
        unposted: false,
        endedAt: null,
        attribution: null,
      }),
      OWNER
    );
    expect(saved.has('session-unknown')).toBe(false);
  });

  it('ends the phone workout and hands the completion params over when the wearer finishes on the watch', async () => {
    const onWatchFinished = jest.fn();
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout(makeSession());
    });
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'set-1',
        sessionId: 'session-1',
        setId: '101',
      });
      await Promise.resolve();
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

    expect(getStore().sessionId).toBeNull();
    expect(onWatchFinished).toHaveBeenCalledTimes(1);
    const celebration = onWatchFinished.mock.calls[0][0];
    expect(celebration?.session.id).toBe('session-1');
    expect(Object.keys(celebration?.completedSetIds ?? {})).toEqual(['101']);
  });

  it('fetches the server revision before stamping when a restored session lacks one', async () => {
    const onWatchFinished = jest.fn();
    mockUpdateWorkout.mockResolvedValue(null);
    mockGetWorkout.mockResolvedValue({ ...makeSession(), revision: 3 });
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout({ ...makeSession(), revision: null } as any);
    });
    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

    expect(mockGetWorkout).toHaveBeenCalledWith('session-1');
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    const [stampId, stampPayload] = mockUpdateWorkout.mock.calls[0];
    expect(stampId).toBe('session-1');
    expect(stampPayload.revision).toBe(3);
    expect(getStore().sessionId).toBeNull();
    expect(onWatchFinished).toHaveBeenCalledTimes(1);
  });

  it('keeps the phone workout open when the server has no revision for a restored session', async () => {
    const onWatchFinished = jest.fn();
    mockUpdateWorkout.mockResolvedValue(null);
    mockGetWorkout.mockResolvedValue({ ...makeSession(), revision: null });
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout({ ...makeSession(), revision: null } as any);
    });
    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

    expect(mockGetWorkout).toHaveBeenCalledWith('session-1');
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    expect(getStore().sessionId).toBe('session-1');
    expect(onWatchFinished).not.toHaveBeenCalled();
  });

  it('does not report a watch finish for a stop the phone already handled', async () => {
    const onWatchFinished = jest.fn();
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout(makeSession());
    });
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
    });
    expect(onWatchFinished).not.toHaveBeenCalled();
  });

  it('does not echo stopWorkout back to the watch for a watch-initiated finish', async () => {
    const onWatchFinished = jest.fn();
    renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    act(() => {
      getStore().startWorkout(makeSession());
    });
    mockStopWorkout.mockClear();

    await act(async () => {
      fire('onWorkoutStop', { sessionId: 'session-1' });
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });

    expect(getStore().sessionId).toBeNull();
    expect(onWatchFinished).toHaveBeenCalledWith(null, 'session-1');
    expect(mockStopWorkout).not.toHaveBeenCalled();
  });
});

describe('useWatchWorkoutBridge workout effort from the watch', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockSetEffort.mockReset();
    mockSetEffort.mockResolvedValue(undefined);
    mockAttachTelemetry.mockResolvedValue(undefined);
    act(() => {
      useActiveWorkoutStore.setState({ pendingSettledWatchStops: [] });
      getStore().clearWorkout();
    });
  });

  const batch = () =>
    fire('onHeartRateBatch', {
      clientId: 'hr-effort-1',
      sessionId: 'session-1',
      exerciseEntryId: 'ex-uuid-1',
      samples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
      ],
    });

  it("files the rating on one of the session's entries once the workout has ended", async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      batch();
    });
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });

    await act(async () => {
      fire('onWorkoutEffort', { sessionId: 'session-1', rating: 8 });
      await Promise.resolve();
    });

    expect(mockSetEffort).toHaveBeenCalledTimes(1);
    expect(mockSetEffort).toHaveBeenCalledWith('ex-uuid-1', 8);
  });

  it('holds a rating that arrives while the workout is still live, then files it', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      batch();
    });

    await act(async () => {
      fire('onWorkoutEffort', { sessionId: 'session-1', rating: 6 });
      await Promise.resolve();
    });
    expect(mockSetEffort).not.toHaveBeenCalled();

    await act(async () => {
      getStore().clearWorkout();
      fire('onWorkoutStop', { sessionId: 'session-1' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockSetEffort).toHaveBeenCalledWith('ex-uuid-1', 6);
  });

  it('ignores a rating outside 1-10', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    act(() => {
      getStore().startWorkout(makeSession());
    });
    act(() => {
      batch();
    });
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });

    await act(async () => {
      fire('onWorkoutEffort', { sessionId: 'session-1', rating: 0 });
      fire('onWorkoutEffort', { sessionId: 'session-1', rating: 11 });
      await Promise.resolve();
    });

    expect(mockSetEffort).not.toHaveBeenCalled();
  });
});

describe('useWatchWorkoutBridge detached Wear OS direct-workout fallback and direct mirror', () => {
  const mockGetWorkout = getWorkout as jest.MockedFunction<typeof getWorkout>;
  const mockUpdateWorkout = updateWorkout as jest.MockedFunction<
    typeof updateWorkout
  >;
  const mockDeleteWorkout = deleteWorkout as jest.MockedFunction<
    typeof deleteWorkout
  >;
  const mockGuardedDeleteWorkout = guardedDeleteWorkout as jest.MockedFunction<
    typeof guardedDeleteWorkout
  >;
  const mockSetEffortLocal = setExerciseEntryEffort as jest.MockedFunction<
    typeof setExerciseEntryEffort
  >;

  const OWNER_CONFIG = {
    id: OWNER,
    name: 'Test Server',
    url: 'https://sparky.example.com',
    apiKey: '',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGetWorkout.mockReset();
    mockUpdateWorkout.mockReset();
    mockDeleteWorkout.mockReset();
    mockGuardedDeleteWorkout.mockReset();
    mockSetEffortLocal.mockReset();
    await AsyncStorage.clear();
    await AsyncStorage.setItem('serverConfigs', JSON.stringify([OWNER_CONFIG]));
    await useActiveConfig(OWNER);
    act(() => {
      useActiveWorkoutStore.setState({ pendingSettledWatchStops: [] });
      getStore().clearWorkout();
    });
  });

  it('patches a detached watch-started session when allowDetachedSync is true and phone store is idle', async () => {
    const serverSession = makeSession({
      id: 'detached-session-1',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(serverSession);
    mockUpdateWorkout.mockResolvedValue({ ...serverSession, revision: 3 });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'wear-det-1',
        sessionId: 'detached-session-1',
        setId: '101',
        weightKg: 65,
        reps: 10,
        rpe: 7.5,
        completedAt: '2026-12-08T14:25:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockGetWorkout).toHaveBeenCalledWith(
      'detached-session-1',
      expect.objectContaining({ id: OWNER, url: OWNER_CONFIG.url })
    );
    const [calledId, body, pinnedConfig] = mockUpdateWorkout.mock.calls[0];
    expect(calledId).toBe('detached-session-1');
    expect(pinnedConfig).toMatchObject({ id: OWNER, url: OWNER_CONFIG.url });
    expect(body.revision).toBe(2);
    expect(body.exercises?.[0].sets[0]).toMatchObject({
      weight: 65,
      reps: 10,
      rpe: 7.5,
      completed_at: '2026-12-08T14:25:00.000Z',
    });
  });

  it('retries once on 409 conflict when patching a detached watch-started session', async () => {
    const staleSession = makeSession({
      id: 'detached-409',
      revision: 2,
      finished_at: null,
    });
    const freshSession = makeSession({
      id: 'detached-409',
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout
      .mockResolvedValueOnce(staleSession)
      .mockResolvedValueOnce(freshSession);
    mockUpdateWorkout
      .mockRejectedValueOnce(new ApiError('conflict', 409))
      .mockResolvedValueOnce({ ...freshSession, revision: 4 });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'wear-409-1',
        sessionId: 'detached-409',
        setId: '101',
        weightKg: 70,
        reps: 8,
        completedAt: '2026-12-08T14:30:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(2);
    expect(mockUpdateWorkout.mock.calls[1][1].revision).toBe(3);
  });

  it('applies a late detached setUncompleted on an already-finished session without restamping finished_at', async () => {
    const finishedSession = makeSession({
      id: 'detached-done',
      revision: 4,
      finished_at: '2026-12-08T15:00:00.000Z',
    });
    finishedSession.exercises[0].sets[0].completed_at =
      '2026-12-08T14:20:00.000Z';
    mockGetWorkout.mockResolvedValue(finishedSession);
    mockUpdateWorkout.mockResolvedValue({ ...finishedSession, revision: 5 });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'wear-late-undo-1',
        sessionId: 'detached-done',
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    const [, body] = mockUpdateWorkout.mock.calls[0];
    expect(body.finished_at).toBeUndefined();
    expect(body.exercises?.[0].sets[0].completed_at).toBeNull();
  });

  it('stamps finished_at, recalculates derived 0 kcal on duration backfill, and files detached effort', async () => {
    const serverSession = makeSession({
      id: 'detached-stop-1',
      revision: 2,
      finished_at: null,
    });
    serverSession.exercises[0].duration_minutes = 0;
    serverSession.exercises[0].calories_burned = 0;
    serverSession.exercises[0].sets[0].completed_at =
      '2026-12-08T14:25:00.000Z';
    mockGetWorkout.mockResolvedValue(serverSession);
    mockUpdateWorkout.mockResolvedValue({
      ...serverSession,
      revision: 3,
      finished_at: '2026-12-08T15:00:00.000Z',
    });
    mockSetEffortLocal.mockResolvedValue(undefined);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-stop-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:00:00.000Z',
        elapsedSeconds: 2400,
        expectedRevision: 2,
      });
      fire('onWorkoutEffort', {
        sessionId: 'detached-stop-1',
        rating: 8,
        ownerId: OWNER,
        allowDetachedSync: true,
        exerciseEntryId: serverSession.exercises[0].id,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockSetEffortLocal).toHaveBeenCalledWith(
        serverSession.exercises[0].id,
        8,
        expect.objectContaining({ id: OWNER, url: OWNER_CONFIG.url })
      );
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T15:00:00.000Z'
    );
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].duration_minutes
    ).toBe(40);
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].calories_burned
    ).toBeUndefined();
  });

  it('deletes a detached watch-started session on workoutDiscard when allowDetachedSync is true', async () => {
    const serverSession = makeSession({
      id: 'detached-discard-1',
      revision: 1,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(serverSession);
    mockGuardedDeleteWorkout.mockResolvedValue(undefined);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-discard-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 1,
      });
    });

    await waitFor(() => {
      expect(mockGuardedDeleteWorkout).toHaveBeenCalledWith(
        'detached-discard-1',
        {
          expectedRevision: 1,
          onlyIfUnfinished: true,
          serverConfig: expect.objectContaining({
            id: OWNER,
            url: OWNER_CONFIG.url,
          }),
        }
      );
    });
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
  });

  it('refuses to send detached effort or workout writes when no matching ServerConfig exists', async () => {
    await AsyncStorage.removeItem('serverConfigs');
    clearServerConfigCache();

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutEffort', {
        sessionId: 'detached-missing-cfg',
        rating: 7,
        ownerId: OWNER,
        allowDetachedSync: true,
        exerciseEntryId: 'ex-uuid-1',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetWorkout).not.toHaveBeenCalled();
    expect(mockSetEffortLocal).not.toHaveBeenCalled();
  });

  it('aborts detached workoutDiscard if the phone resumes the session while GET is in flight', async () => {
    let resolveGet!: (s: PresetSessionResponse) => void;
    const serverSession = makeSession({
      id: 'detached-resumed-1',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockReturnValue(
      new Promise<PresetSessionResponse>((resolve) => {
        resolveGet = resolve;
      })
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-resumed-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 2,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledWith(
        'detached-resumed-1',
        expect.objectContaining({ id: OWNER, url: OWNER_CONFIG.url })
      );
    });

    act(() => {
      getStore().startWorkout(serverSession);
    });

    await act(async () => {
      resolveGet(serverSession);
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockGuardedDeleteWorkout).not.toHaveBeenCalled();
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
  });

  it('ignores detached fallback events whose ownerId does not match the active server config', async () => {
    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'wrong-owner-set',
        sessionId: 'detached-wrong-owner',
        setId: '101',
        weightKg: 60,
        reps: 10,
        ownerId: 'config-other',
        allowDetachedSync: true,
      });
      fire('onWorkoutDiscard', {
        sessionId: 'detached-wrong-owner',
        ownerId: 'config-other',
        allowDetachedSync: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetWorkout).not.toHaveBeenCalled();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
  });

  it('persists a failed detached workoutStop and retries it when serverConnected flips back online', async () => {
    const serverSession = makeSession({
      id: 'detached-offline-stop',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockRejectedValue(new Error('offline'));
    mockUpdateWorkout.mockResolvedValue({
      ...serverSession,
      revision: 3,
      finished_at: '2026-12-08T15:20:00.000Z',
    });

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-offline-stop',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:20:00.000Z',
        elapsedSeconds: 900,
        expectedRevision: 2,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    await waitFor(async () => {
      const persisted = await AsyncStorage.getItem(
        `sparky.watchDetachedWorkoutOps.${OWNER}`
      );
      expect(persisted).toContain('detached-offline-stop');
    });

    mockGetWorkout.mockResolvedValue(serverSession);
    rerender({ connected: true });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T15:20:00.000Z'
    );
    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
  });

  it('preserves Apple Watch behavior by ignoring mismatched sessionId when allowDetachedSync is absent', async () => {
    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'apple-ignore-1',
        sessionId: 'other-session',
        setId: '101',
        weightKg: 50,
        reps: 10,
      });
      fire('onWorkoutStop', {
        sessionId: 'other-session',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetWorkout).not.toHaveBeenCalled();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('retains a failed detached set completion and applies it together with a subsequent detached workoutStop', async () => {
    const serverSession = makeSession({
      id: 'detached-retry-1',
      revision: 2,
      finished_at: null,
    });
    serverSession.exercises[0].duration_minutes = 0;
    mockGetWorkout.mockRejectedValue(new Error('offline'));
    mockUpdateWorkout.mockResolvedValue({
      ...serverSession,
      revision: 3,
      finished_at: '2026-12-08T15:05:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'wear-retry-set-1',
        sessionId: 'detached-retry-1',
        setId: '101',
        weightKg: 75,
        reps: 10,
        completedAt: '2026-12-08T14:40:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    mockGetWorkout.mockResolvedValue(serverSession);
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-retry-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:05:00.000Z',
        elapsedSeconds: 1800,
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    const [, body] = mockUpdateWorkout.mock.calls[0];
    expect(body.finished_at).toBe('2026-12-08T15:05:00.000Z');
    expect(body.exercises?.[0].sets[0]).toMatchObject({
      weight: 75,
      reps: 10,
      completed_at: '2026-12-08T14:40:00.000Z',
    });
  });

  it('retries duplicate detached clientId without moving it after a newer uncomplete', async () => {
    const serverSession = makeSession({
      id: 'detached-order-1',
      revision: 1,
      finished_at: null,
    });
    mockGetWorkout.mockRejectedValue(new Error('offline'));
    mockUpdateWorkout.mockResolvedValue({ ...serverSession, revision: 2 });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'dup-c1',
        sessionId: 'detached-order-1',
        setId: '101',
        weightKg: 80,
        reps: 10,
        completedAt: '2026-12-08T14:20:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      const raw = await AsyncStorage.getItem(
        `sparky.watchDetachedWorkoutOps.${OWNER}`
      );
      expect(raw).toContain('dup-c1');
    });

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'dup-u1',
        sessionId: 'detached-order-1',
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      const raw = await AsyncStorage.getItem(
        `sparky.watchDetachedWorkoutOps.${OWNER}`
      );
      expect(raw).toContain('dup-u1');
    });

    // Redeliver the earlier completion: must retry [dup-c1, dup-u1] in place,
    // leaving set 101 uncompleted rather than appending dup-c1 after dup-u1.
    mockGetWorkout.mockResolvedValue(serverSession);
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'dup-c1',
        sessionId: 'detached-order-1',
        setId: '101',
        weightKg: 80,
        reps: 10,
        completedAt: '2026-12-08T14:20:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].sets[0]
    ).toMatchObject({
      completed_at: null,
    });
  });

  it('orders detached workoutStop ahead of an immediately following workoutEffort', async () => {
    const serverSession = makeSession({
      id: 'detached-seq-1',
      revision: 1,
      finished_at: null,
    });
    const callOrder: string[] = [];
    mockGetWorkout.mockResolvedValue(serverSession);
    mockUpdateWorkout.mockImplementation(async () => {
      callOrder.push('stop');
      return {
        ...serverSession,
        revision: 2,
        finished_at: '2026-12-08T15:10:00.000Z',
      };
    });
    mockSetEffortLocal.mockImplementation(async () => {
      callOrder.push('effort');
      return undefined;
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-seq-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:10:00.000Z',
        elapsedSeconds: 600,
        expectedRevision: 1,
      });
      fire('onWorkoutEffort', {
        sessionId: 'detached-seq-1',
        rating: 9,
        ownerId: OWNER,
        allowDetachedSync: true,
        exerciseEntryId: serverSession.exercises[0].id,
      });
    });

    await waitFor(() => {
      expect(callOrder).toEqual(['stop', 'effort']);
    });
  });

  it('settles an obsolete removed set ID without blocking a valid detached workoutStop', async () => {
    const serverSession = makeSession({
      id: 'detached-removed-set-1',
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout.mockRejectedValue(new Error('offline'));
    mockUpdateWorkout.mockResolvedValue({
      ...serverSession,
      revision: 4,
      finished_at: '2026-12-08T15:30:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'removed-set-c1',
        sessionId: 'detached-removed-set-1',
        setId: '9999',
        weightKg: 70,
        reps: 10,
        completedAt: '2026-12-08T15:10:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    mockGetWorkout.mockResolvedValue(serverSession);
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-removed-set-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:30:00.000Z',
        elapsedSeconds: 600,
        expectedRevision: 3,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T15:30:00.000Z'
    );
  });

  it('keeps detached stop queued when both revision-guarded PUT attempts return 409', async () => {
    const serverSession = makeSession({
      id: 'detached-double-409',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(serverSession);
    mockUpdateWorkout
      .mockRejectedValueOnce(new ApiError('conflict-1', 409))
      .mockRejectedValueOnce(new ApiError('conflict-2', 409))
      .mockResolvedValueOnce({
        ...serverSession,
        revision: 4,
        finished_at: '2026-12-08T15:40:00.000Z',
      });

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-double-409',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:40:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    expect(
      await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
    ).toContain('detached-double-409');

    rerender({ connected: true });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
    });
  });

  it('retains a queued setUncompleted if a subsequent detached discard is refused on a finished session', async () => {
    const finishedSession = makeSession({
      id: 'detached-undo-before-discard',
      revision: 4,
      finished_at: '2026-12-08T15:00:00.000Z',
    });
    finishedSession.exercises[0].sets[0].completed_at =
      '2026-12-08T14:20:00.000Z';
    mockGetWorkout.mockRejectedValue(new Error('offline'));
    mockUpdateWorkout.mockResolvedValue({ ...finishedSession, revision: 5 });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'keep-undo-1',
        sessionId: 'detached-undo-before-discard',
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toContain('keep-undo-1');
    });

    mockGetWorkout.mockResolvedValue(finishedSession);
    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-undo-before-discard',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 4,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockGuardedDeleteWorkout).not.toHaveBeenCalled();
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBeUndefined();
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].sets[0].completed_at
    ).toBeNull();
  });

  it('does not let an unmapped watch_set_ ID block a valid detached workoutStop', async () => {
    const serverSession = makeSession({
      id: 'detached-watch-set-1',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockRejectedValue(new Error('offline'));
    mockUpdateWorkout.mockResolvedValue({
      ...serverSession,
      revision: 3,
      finished_at: '2026-12-08T15:45:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'watch-temp-c1',
        sessionId: 'detached-watch-set-1',
        setId: 'watch_set_temp_99',
        weightKg: 60,
        reps: 12,
        completedAt: '2026-12-08T15:35:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toContain('watch-temp-c1');
    });

    mockGetWorkout.mockResolvedValue(serverSession);
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-watch-set-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:45:00.000Z',
        elapsedSeconds: 600,
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T15:45:00.000Z'
    );
  });

  it('settles a refused detached discard without retrying on a newer revision when another device edited the session', async () => {
    const rev2Session = makeSession({
      id: 'detached-discard-409-rev',
      revision: 2,
      finished_at: null,
    });
    const rev3Session = makeSession({
      id: 'detached-discard-409-rev',
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValueOnce(rev3Session);
    mockGuardedDeleteWorkout.mockRejectedValueOnce(
      new ApiError('conflict', 409)
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-discard-409-rev',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockGuardedDeleteWorkout).toHaveBeenCalledTimes(1);
      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockGuardedDeleteWorkout).toHaveBeenCalledWith(
      'detached-discard-409-rev',
      {
        expectedRevision: 2,
        onlyIfUnfinished: true,
        serverConfig: expect.objectContaining({ id: OWNER }),
      }
    );
    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockGuardedDeleteWorkout).toHaveBeenCalledTimes(1);
  });

  it('keeps a late setUncompleted arriving during a pending detached discard and runs it if discard is refused', async () => {
    const finishedSession = makeSession({
      id: 'detached-late-undo-discard',
      revision: 4,
      finished_at: '2026-12-08T15:00:00.000Z',
    });
    finishedSession.exercises[0].sets[0].completed_at =
      '2026-12-08T14:20:00.000Z';
    let resolveDiscardGet!: (s: ReturnType<typeof makeSession>) => void;
    mockGetWorkout
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDiscardGet = resolve;
          })
      )
      .mockResolvedValue(finishedSession);
    mockUpdateWorkout.mockResolvedValue({ ...finishedSession, revision: 5 });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-late-undo-discard',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 4,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'late-undo-1',
        sessionId: 'detached-late-undo-discard',
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      await Promise.resolve();
    });

    await act(async () => {
      resolveDiscardGet(finishedSession);
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockGuardedDeleteWorkout).not.toHaveBeenCalled();
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].sets[0].completed_at
    ).toBeNull();
  });

  it('skips automatic deletion for a detached discard without a watch-observed expectedRevision', async () => {
    const serverSession = makeSession({
      id: 'detached-discard-no-rev',
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(serverSession);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-discard-no-rev',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockGuardedDeleteWorkout).not.toHaveBeenCalled();
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
  });

  it('carries the watch revision chain through phone fallback PUTs so a subsequent watch discard succeeds', async () => {
    const rev1Session = makeSession({
      id: 'detached-chain-1',
      revision: 1,
      finished_at: null,
    });
    const rev2Session = {
      ...rev1Session,
      revision: 2,
    };
    mockGetWorkout
      .mockResolvedValueOnce(rev1Session)
      .mockResolvedValueOnce(rev2Session);
    mockUpdateWorkout.mockResolvedValueOnce(rev2Session);
    mockGuardedDeleteWorkout.mockResolvedValueOnce(undefined);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'chain-set-1',
        sessionId: 'detached-chain-1',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T14:15:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-chain-1',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 1,
      });
    });

    await waitFor(() => {
      expect(mockGuardedDeleteWorkout).toHaveBeenCalledWith(
        'detached-chain-1',
        {
          expectedRevision: 2,
          onlyIfUnfinished: true,
          serverConfig: expect.objectContaining({ id: OWNER }),
        }
      );
    });
  });

  it('aborts detached workoutStop if the phone resumes the session while GET is in flight', async () => {
    let resolveStopGet!: (s: PresetSessionResponse) => void;
    const serverSession = makeSession({
      id: 'detached-stop-resumed',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockReturnValueOnce(
      new Promise<PresetSessionResponse>((resolve) => {
        resolveStopGet = resolve;
      })
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-stop-resumed',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:30:00.000Z',
        expectedRevision: 2,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    act(() => {
      getStore().startWorkout(serverSession);
    });

    await act(async () => {
      resolveStopGet(serverSession);
    });

    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('fails closed when /guarded-delete returns a generic 404 from an older server', async () => {
    const serverSession = makeSession({
      id: 'detached-old-server',
      revision: 2,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(serverSession);
    mockGuardedDeleteWorkout.mockRejectedValueOnce(
      new ApiError(
        'Cannot POST /api/exercise-preset-entries/.../guarded-delete',
        404
      )
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'detached-old-server',
        ownerId: OWNER,
        allowDetachedSync: true,
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockGuardedDeleteWorkout).toHaveBeenCalledTimes(1);
    });
    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockDeleteWorkout).not.toHaveBeenCalled();
  });

  it('stamps finished_at when a replayed uncertain set completion proves the revision step 1 -> 2', async () => {
    const completedAt = '2026-12-08T14:20:12.345Z';
    const rev2Session = makeSession({
      id: 'detached-uncertain-put',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    mockGetWorkout.mockResolvedValue(rev2Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev2Session,
      revision: 3,
      finished_at: '2026-12-08T14:35:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'uncertain-set-1',
        sessionId: 'detached-uncertain-put',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt,
        replay: true,
        expectedRevision: 1,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-uncertain-put',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T14:35:00.000Z',
        expectedRevision: 1,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T14:35:00.000Z'
    );
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(2);
  });

  it('reconciles a preceding uncertain completion replay before evaluating a restored discard', async () => {
    const completedAt = '2026-12-08T14:22:05.123Z';
    const rev2Session = makeSession({
      id: 'detached-replay-before-discard',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    mockGetWorkout.mockResolvedValue(rev2Session);
    mockGuardedDeleteWorkout.mockResolvedValue(undefined);

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'complete',
          opId: 'complete:replay-before-discard-1',
          ownerId: OWNER,
          sessionId: 'detached-replay-before-discard',
          payload: {
            clientId: 'replay-before-discard-1',
            sessionId: 'detached-replay-before-discard',
            setId: '101',
            weightKg: 60,
            reps: 10,
            completedAt,
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'discard',
          opId: 'discard:detached-replay-before-discard:',
          ownerId: OWNER,
          sessionId: 'detached-replay-before-discard',
          expectedRevision: 1,
          payload: {
            sessionId: 'detached-replay-before-discard',
            ownerId: OWNER,
            allowDetachedSync: true,
            expectedRevision: 1,
          },
        },
      ])
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await waitFor(() => {
      expect(mockGuardedDeleteWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockGuardedDeleteWorkout).toHaveBeenCalledWith(
      'detached-replay-before-discard',
      expect.objectContaining({
        expectedRevision: 2,
        onlyIfUnfinished: true,
      })
    );
  });

  it('does not reuse an already-reconciled 1 -> 2 completion replay to accept a foreign revision 3 edit', async () => {
    const completedAt = '2026-12-08T14:25:09.456Z';
    const rev3Session = makeSession({
      id: 'detached-no-double-count',
      revision: 3,
      finished_at: null,
    });
    rev3Session.exercises[0].sets[0].completed_at = completedAt;
    mockGetWorkout.mockResolvedValue(rev3Session);

    await AsyncStorage.setItem(
      `sparky.watchDetachedRevChain.${OWNER}`,
      JSON.stringify([
        ['detached-no-double-count', { baseRevision: 1, currentRevision: 2 }],
      ])
    );
    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'complete',
          opId: 'complete:no-double-count-1',
          ownerId: OWNER,
          sessionId: 'detached-no-double-count',
          payload: {
            clientId: 'no-double-count-1',
            sessionId: 'detached-no-double-count',
            setId: '101',
            weightKg: 60,
            reps: 10,
            completedAt,
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'stop',
          opId: 'stop:detached-no-double-count:2026-12-08T14:40:00.000Z',
          ownerId: OWNER,
          sessionId: 'detached-no-double-count',
          payload: {
            sessionId: 'detached-no-double-count',
            ownerId: OWNER,
            allowDetachedSync: true,
            finishedAt: '2026-12-08T14:40:00.000Z',
            expectedRevision: 1,
          },
        },
      ])
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await waitFor(async () => {
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('refuses to stamp finished_at when detached workoutStop has no expectedRevision on a revisioned server', async () => {
    const rev3Session = makeSession({
      id: 'detached-missing-rev-stop',
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev3Session);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-missing-rev-stop',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:50:00.000Z',
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('reconciles an uncertain undo only when the server carries the matching SparkyWearOS receipt', async () => {
    const rev3WithReceipt = makeSession({
      id: 'detached-undo-receipt-ok',
      revision: 3,
      finished_at: null,
    });
    rev3WithReceipt.exercises[0].sets[0].completed_at = null;
    rev3WithReceipt.activity_details = [
      {
        id: 'receipt-1',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          client_id: 'undo-client-1',
          set_id: '101',
          action: 'uncomplete',
          base_revision: 2,
        },
      },
    ];
    mockGetWorkout.mockResolvedValueOnce(rev3WithReceipt);
    mockGetWorkout.mockResolvedValueOnce(rev3WithReceipt);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev3WithReceipt,
      revision: 4,
      finished_at: '2026-12-08T15:55:00.000Z',
    });

    const rev3WithoutReceipt = makeSession({
      id: 'detached-undo-no-receipt',
      revision: 3,
      finished_at: null,
    });
    rev3WithoutReceipt.exercises[0].sets[0].completed_at = null;
    rev3WithoutReceipt.activity_details = [];
    mockGetWorkout.mockResolvedValue(rev3WithoutReceipt);

    renderHook(() => useWatchWorkoutBridge(true));

    // Case 1: matching durable receipt proves 2 -> 3 so stop finishes at rev 3.
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'undo-client-1',
        sessionId: 'detached-undo-receipt-ok',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-undo-receipt-ok',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:55:00.000Z',
        expectedRevision: 2,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T15:55:00.000Z'
    );
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(3);

    // Case 2: open set alone (without receipt) does NOT prove 2 -> 3.
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'undo-client-2',
        sessionId: 'detached-undo-no-receipt',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(3);
    });
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-undo-no-receipt',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T15:56:00.000Z',
        expectedRevision: 2,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(4);
    });
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
  });

  it('settles an already-committed uncertain undo without clearing a newer completion at revision 4', async () => {
    const rev4Session = makeSession({
      id: 'detached-undo-recompleted-rev4',
      revision: 4,
      finished_at: null,
    });
    // Another device re-completed set 101 at rev 4 after the watch undo had
    // committed at rev 2 -> 3 and left its SparkyWearOS receipt.
    rev4Session.exercises[0].sets[0].completed_at = '2026-12-08T16:00:00.000Z';
    rev4Session.activity_details = [
      {
        id: 'receipt-undo-old',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          client_id: 'undo-old-1',
          set_id: '101',
          action: 'uncomplete',
          base_revision: 2,
        },
      },
    ];
    mockGetWorkout.mockResolvedValue(rev4Session);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'undo-old-1',
        sessionId: 'detached-undo-recompleted-rev4',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onWorkoutStop', {
        sessionId: 'detached-undo-recompleted-rev4',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T16:01:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalled();
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    // Neither the undo nor the stop may issue a PUT against revision 4.
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('resolves intermediate baselines within a proven chain and counts a receipted undo even when a later watch write re-completed the set', async () => {
    const rev4Session = makeSession({
      id: 'detached-multi-step-chain',
      revision: 4,
      finished_at: null,
    });
    rev4Session.exercises[0].sets[0].completed_at = '2026-12-08T16:10:00.000Z';
    rev4Session.activity_details = [
      {
        id: 'receipt-undo-2',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          client_id: 'multi-undo-2',
          set_id: '101',
          action: 'uncomplete',
          base_revision: 2,
        },
      },
      {
        id: 'receipt-complete-3',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          client_id: 'multi-complete-3',
          set_id: '101',
          action: 'complete',
          base_revision: 3,
        },
      },
    ];
    mockGetWorkout.mockResolvedValue(rev4Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev4Session,
      revision: 5,
      finished_at: '2026-12-08T16:15:00.000Z',
    });

    await AsyncStorage.setItem(
      `sparky.watchDetachedRevChain.${OWNER}`,
      JSON.stringify([
        ['detached-multi-step-chain', { baseRevision: 1, currentRevision: 2 }],
      ])
    );
    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'uncomplete',
          opId: 'uncomplete:multi-undo-2',
          ownerId: OWNER,
          sessionId: 'detached-multi-step-chain',
          payload: {
            clientId: 'multi-undo-2',
            sessionId: 'detached-multi-step-chain',
            setId: '101',
            replay: true,
            expectedRevision: 2,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'complete',
          opId: 'complete:multi-complete-3',
          ownerId: OWNER,
          sessionId: 'detached-multi-step-chain',
          payload: {
            clientId: 'multi-complete-3',
            sessionId: 'detached-multi-step-chain',
            setId: '101',
            weightKg: 60,
            reps: 10,
            completedAt: '2026-12-08T16:10:00.000Z',
            replay: true,
            expectedRevision: 3,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'stop',
          opId: 'stop:detached-multi-step-chain:2026-12-08T16:15:00.000Z',
          ownerId: OWNER,
          sessionId: 'detached-multi-step-chain',
          payload: {
            sessionId: 'detached-multi-step-chain',
            ownerId: OWNER,
            allowDetachedSync: true,
            finishedAt: '2026-12-08T16:15:00.000Z',
            expectedRevision: 2,
          },
        },
      ])
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T16:15:00.000Z'
    );
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(4);
  });

  it('retains a confirmed single-step proof across separate flushes and bridges when the remaining step arrives', async () => {
    const rev4Session = makeSession({
      id: 'detached-split-flush-steps',
      revision: 4,
      finished_at: null,
    });
    rev4Session.exercises[0].sets[0].completed_at = '2026-12-08T16:20:00.000Z';
    rev4Session.activity_details = [
      {
        id: 'split-undo-2',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          client_id: 'split-undo-2',
          set_id: '101',
          action: 'uncomplete',
          base_revision: 2,
        },
      },
      {
        id: 'split-complete-3',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          client_id: 'split-complete-3',
          set_id: '101',
          action: 'complete',
          base_revision: 3,
        },
      },
    ];
    mockGetWorkout.mockResolvedValue(rev4Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev4Session,
      revision: 5,
      finished_at: '2026-12-08T16:25:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    // Flush 1: only undo 2 -> 3 arrives while server is already at rev 4.
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'split-undo-2',
        sessionId: 'detached-split-flush-steps',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(async () => {
      const chainRaw = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainRaw).toContain('detached-split-flush-steps');
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // Flush 2: completion 3 -> 4 + stop expecting 2 arrive separately.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'split-complete-3',
        sessionId: 'detached-split-flush-steps',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T16:20:00.000Z',
        replay: true,
        expectedRevision: 3,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onWorkoutStop', {
        sessionId: 'detached-split-flush-steps',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T16:25:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T16:25:00.000Z'
    );
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(4);
  });

  it('does not reapply a timestamp-confirmed completion retained only to retry a failed chain save', async () => {
    const completedAt = '2026-12-08T16:30:12.789Z';
    const rev2Session = makeSession({
      id: 'detached-chain-save-retry',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    const rev3UnloggedSession = makeSession({
      id: 'detached-chain-save-retry',
      revision: 3,
      finished_at: null,
    });
    rev3UnloggedSession.exercises[0].sets[0].completed_at = null;

    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev3UnloggedSession);

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failRevChainOnce = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failRevChainOnce && key === `sparky.watchDetachedRevChain.${OWNER}`) {
        failRevChainOnce = false;
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const { rerender } = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'proof-only-c1',
          sessionId: 'detached-chain-save-retry',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt,
          replay: true,
          expectedRevision: 1,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      // Wait for initial GET (rev 2) and failed chain persistence keeping op queued.
      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Retry via reconnect while server is now at rev 3 with the set unlogged:
      // must persist the chain and clear the op WITHOUT re-applying the completion.
      rerender({ connected: true });
      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('detached-chain-save-retry');
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('reads appended receipts array and bridges consecutive steps for stop without overwriting earlier receipts', async () => {
    const rev4Session = makeSession({
      id: 'detached-appended-receipts',
      revision: 4,
      finished_at: null,
    });
    rev4Session.exercises[0].sets[0].completed_at = '2026-12-08T17:00:00.000Z';
    rev4Session.activity_details = [
      {
        id: 'appended-row',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          receipts: [
            {
              client_id: 'app-undo-2',
              set_id: '101',
              action: 'uncomplete',
              base_revision: 2,
            },
            {
              client_id: 'app-complete-3',
              set_id: '101',
              action: 'complete',
              base_revision: 3,
            },
          ],
        },
      },
    ];
    mockGetWorkout.mockResolvedValue(rev4Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev4Session,
      revision: 5,
      finished_at: '2026-12-08T17:05:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'app-undo-2',
        sessionId: 'detached-appended-receipts',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        putBaseRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onSetCompleted', {
        clientId: 'app-complete-3',
        sessionId: 'detached-appended-receipts',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T17:00:00.000Z',
        replay: true,
        expectedRevision: 3,
        putBaseRevision: 3,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onWorkoutStop', {
        sessionId: 'detached-appended-receipts',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T17:05:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T17:05:00.000Z'
    );
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(4);
  });

  it('does not treat a timestamp-only match across a revision gap as proof of the intervening step', async () => {
    const completedAt = '2026-12-08T17:10:00.123Z';
    const rev4Session = makeSession({
      id: 'detached-timestamp-gap',
      revision: 4,
      finished_at: null,
    });
    // Another device saved rev 3; watch completion landed at rev 4 with no receipt.
    rev4Session.exercises[0].sets[0].completed_at = completedAt;
    mockGetWorkout.mockResolvedValue(rev4Session);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'gap-c1',
        sessionId: 'detached-timestamp-gap',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt,
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onWorkoutStop', {
        sessionId: 'detached-timestamp-gap',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T17:12:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalled();
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('refuses an uncertain rpeOnly replay without a receipt when server moved past putBaseRevision', async () => {
    const rev5Session = makeSession({
      id: 'detached-rpe-conflict',
      revision: 5,
      finished_at: null,
    });
    rev5Session.exercises[0].sets[0].completed_at = '2026-12-08T17:15:00.000Z';
    rev5Session.exercises[0].sets[0].rpe = 9;
    mockGetWorkout.mockResolvedValue(rev5Session);

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'rpe-stale-1',
        sessionId: 'detached-rpe-conflict',
        setId: '101',
        rpe: 7,
        rpeOnly: true,
        replay: true,
        expectedRevision: 2,
        putBaseRevision: 3,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalled();
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('settles a confirmed replay even when a companion set edit fails transiently so later unlog is not overwritten', async () => {
    const completedAt = '2026-12-08T17:20:00.456Z';
    const secondSet = {
      id: 102,
      set_number: 2,
      set_type: 'normal',
      reps: 8,
      weight: 65,
      duration: null,
      rest_time: 60,
      notes: null,
      rpe: null,
      completed_at: null,
    };
    const rev2Session = makeSession({
      id: 'detached-partial-retry-confirmed',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    rev2Session.exercises[0].sets.push({ ...secondSet } as any);
    const rev3UnloggedSession = makeSession({
      id: 'detached-partial-retry-confirmed',
      revision: 3,
      finished_at: null,
    });
    // Another device unlogged set 101 before retry runs for set 102.
    rev3UnloggedSession.exercises[0].sets[0].completed_at = null;
    rev3UnloggedSession.exercises[0].sets.push({ ...secondSet } as any);
    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev3UnloggedSession);
    mockUpdateWorkout
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce({ ...rev3UnloggedSession, revision: 4 });

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'confirmed-a',
        sessionId: 'detached-partial-retry-confirmed',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt,
        replay: true,
        expectedRevision: 1,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onSetCompleted', {
        clientId: 'pending-b',
        sessionId: 'detached-partial-retry-confirmed',
        setId: '102',
        weightKg: 65,
        reps: 8,
        completedAt: '2026-12-08T17:21:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    // Retry on reconnect: set 101 must NOT be re-completed; only set 102 is updated.
    rerender({ connected: true });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    const retrySets = mockUpdateWorkout.mock.calls[1][1].exercises[0].sets;
    expect(retrySets[0].completed_at).toBeNull();
    expect(retrySets[1].completed_at).toBe('2026-12-08T17:21:00.000Z');
  });

  it('rebuilds proof from an in-memory pending op surviving an enable toggle when both proof and queue saves failed', async () => {
    const completedAt = '2026-12-08T17:30:05.111Z';
    const rev2Session = makeSession({
      id: 'detached-toggle-surviving-proof',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    mockGetWorkout.mockResolvedValue(rev2Session);

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'complete',
          opId: 'toggle-proof-c1',
          ownerId: OWNER,
          sessionId: 'detached-toggle-surviving-proof',
          payload: {
            clientId: 'toggle-proof-c1',
            sessionId: 'detached-toggle-surviving-proof',
            setId: '101',
            weightKg: 60,
            reps: 10,
            completedAt,
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
      ])
    );

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failWrites = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        failWrites &&
        (key === `sparky.watchDetachedRevChain.${OWNER}` ||
          key === `sparky.watchDetachedWorkoutOps.${OWNER}`)
      ) {
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const { rerender } = renderHook(
        ({ enabled }: { enabled: boolean }) => useWatchWorkoutBridge(enabled),
        { initialProps: { enabled: true } }
      );

      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      });
      // Both chain persistence and queue persistence failed, so disk has no chain
      // and still holds the original op without confirmedProofOnly.
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedRevChain.${OWNER}`)
      ).toBeNull();
      const diskOpsBeforeToggle = await AsyncStorage.getItem(
        `sparky.watchDetachedWorkoutOps.${OWNER}`
      );
      expect(diskOpsBeforeToggle).not.toContain('confirmedProofOnly');

      // Toggle off then back on with storage healthy: surviving in-memory op must
      // rebuild step 1 -> 2 and persist it via the proof-only fast path.
      rerender({ enabled: false });
      failWrites = false;
      rerender({ enabled: true });

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('detached-toggle-surviving-proof');
        expect(chainRaw).toContain('"provenSteps":[1]');
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('clears persisted revision-chain version state in place across an enable toggle', async () => {
    const completedAt1 = '2026-12-08T17:35:00.111Z';
    const completedAt2 = '2026-12-08T17:36:00.222Z';
    const rev2Session = makeSession({
      id: 'detached-toggle-persisted-map',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt1;
    const rev3Session = makeSession({
      id: 'detached-toggle-persisted-map',
      revision: 3,
      finished_at: null,
    });
    rev3Session.exercises[0].sets[0].completed_at = completedAt2;
    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev3Session);

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useWatchWorkoutBridge(enabled),
      { initialProps: { enabled: true } }
    );

    // First proof persists rev 1 -> 2 (updating persistedRevChainVersionBySessionRef).
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'map-clear-c1',
        sessionId: 'detached-toggle-persisted-map',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: completedAt1,
        replay: true,
        expectedRevision: 1,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(async () => {
      const chainRaw = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainRaw).toContain('"provenSteps":[1]');
    });

    // Toggle off, clear persisted chain storage (simulating eviction), then toggle back on.
    rerender({ enabled: false });
    await AsyncStorage.removeItem(`sparky.watchDetachedRevChain.${OWNER}`);
    rerender({ enabled: true });

    // Record a fresh step 2 -> 3 (curVer = 1): cleanup must have cleared the live
    // persisted-version map so step 2 is actually written instead of skipped.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'map-clear-c2',
        sessionId: 'detached-toggle-persisted-map',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: completedAt2,
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(async () => {
      const chainRaw = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainRaw).toContain('detached-toggle-persisted-map');
      expect(chainRaw).toContain('"provenSteps":[2]');
    });
  });

  it('retains proof-only work without re-PUTting when proof persistence fails after a successful ordinary detached PUT', async () => {
    const rev2Session = makeSession({
      id: 'detached-put-proof-retry',
      revision: 2,
      finished_at: null,
    });
    const rev3Completed = makeSession({
      id: 'detached-put-proof-retry',
      revision: 3,
      finished_at: null,
    });
    rev3Completed.exercises[0].sets[0].completed_at =
      '2026-12-08T17:40:00.000Z';
    const rev3UnloggedElsewhere = makeSession({
      id: 'detached-put-proof-retry',
      revision: 3,
      finished_at: null,
    });
    rev3UnloggedElsewhere.exercises[0].sets[0].completed_at = null;

    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev3UnloggedElsewhere);
    mockUpdateWorkout
      .mockResolvedValueOnce(rev3Completed)
      .mockResolvedValueOnce({
        ...rev3UnloggedElsewhere,
        revision: 4,
        finished_at: '2026-12-08T17:45:00.000Z',
      });

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failRevChainOnce = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failRevChainOnce && key === `sparky.watchDetachedRevChain.${OWNER}`) {
        failRevChainOnce = false;
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const firstMount = renderHook(() => useWatchWorkoutBridge(true));

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'ordinary-put-c1',
          sessionId: 'detached-put-proof-retry',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T17:40:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        const opsRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedWorkoutOps.${OWNER}`
        );
        expect(opsRaw).toContain('"confirmedProofOnly":true');
        expect(opsRaw).toContain('"provenRevisionStep":2');
      });
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedRevChain.${OWNER}`)
      ).toBeNull();

      // Simulate cold restart: proof-only op must persist step 2 without re-PUTting
      // the set mutation, then allow a delayed stop expecting rev 2 to finish at rev 3.
      firstMount.unmount();
      renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('detached-put-proof-retry');
        expect(chainRaw).toContain('"provenSteps":[2]');
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      // Still only the original PUT; set 101 was never re-applied.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);

      await act(async () => {
        fire('onWorkoutStop', {
          sessionId: 'detached-put-proof-retry',
          ownerId: OWNER,
          allowDetachedSync: true,
          finishedAt: '2026-12-08T17:45:00.000Z',
          expectedRevision: 2,
        });
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout.mock.calls[1][1]).toEqual({
        finished_at: '2026-12-08T17:45:00.000Z',
        revision: 3,
      });
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('uses an earlier same-batch proof to allow a later uncertain undo without putBaseRevision', async () => {
    const completedAt = '2026-12-08T17:50:00.321Z';
    const rev2Session = makeSession({
      id: 'detached-same-batch-undo',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    mockGetWorkout.mockResolvedValue(rev2Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev2Session,
      revision: 3,
    });

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'complete',
          opId: 'batch-complete-1',
          ownerId: OWNER,
          sessionId: 'detached-same-batch-undo',
          payload: {
            clientId: 'batch-complete-1',
            sessionId: 'detached-same-batch-undo',
            setId: '101',
            weightKg: 60,
            reps: 10,
            completedAt,
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'uncomplete',
          opId: 'batch-undo-1',
          ownerId: OWNER,
          sessionId: 'detached-same-batch-undo',
          payload: {
            clientId: 'batch-undo-1',
            sessionId: 'detached-same-batch-undo',
            setId: '101',
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
      ])
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(2);
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].sets[0].completed_at
    ).toBeNull();
  });

  it('uses an earlier same-batch proof for uncertain rpeOnly without putBaseRevision while keeping exact putBaseRevision conflicts rejected', async () => {
    const completedAt = '2026-12-08T17:55:00.654Z';
    const rev2Session = makeSession({
      id: 'detached-same-batch-rpe',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = completedAt;
    rev2Session.exercises[0].sets[0].rpe = null;
    mockGetWorkout.mockResolvedValue(rev2Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev2Session,
      revision: 3,
    });

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'complete',
          opId: 'batch-rpe-complete-1',
          ownerId: OWNER,
          sessionId: 'detached-same-batch-rpe',
          payload: {
            clientId: 'batch-rpe-complete-1',
            sessionId: 'detached-same-batch-rpe',
            setId: '101',
            weightKg: 60,
            reps: 10,
            completedAt,
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'complete',
          opId: 'batch-rpe-only-1',
          ownerId: OWNER,
          sessionId: 'detached-same-batch-rpe',
          payload: {
            clientId: 'batch-rpe-only-1',
            sessionId: 'detached-same-batch-rpe',
            setId: '101',
            rpe: 8,
            rpeOnly: true,
            replay: true,
            expectedRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
        {
          kind: 'uncomplete',
          opId: 'batch-explicit-putbase-conflict-1',
          ownerId: OWNER,
          sessionId: 'detached-same-batch-rpe',
          payload: {
            clientId: 'batch-explicit-putbase-conflict-1',
            sessionId: 'detached-same-batch-rpe',
            setId: '101',
            replay: true,
            expectedRevision: 1,
            putBaseRevision: 1,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
      ])
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(2);
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].sets[0]
    ).toMatchObject({
      rpe: 8,
      completed_at: completedAt,
    });
  });

  it('marks a committed detached completion proof-only before awaiting proof persistence so disabling mid-write never reapplies it', async () => {
    const rev2Session = makeSession({
      id: 'detached-mid-write-disable',
      revision: 2,
      finished_at: null,
    });
    const rev3Completed = makeSession({
      id: 'detached-mid-write-disable',
      revision: 3,
      finished_at: null,
    });
    rev3Completed.exercises[0].sets[0].completed_at =
      '2026-12-08T18:00:00.000Z';
    const rev4UnloggedElsewhere = makeSession({
      id: 'detached-mid-write-disable',
      revision: 4,
      finished_at: null,
    });
    rev4UnloggedElsewhere.exercises[0].sets[0].completed_at = null;

    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev4UnloggedElsewhere);
    mockUpdateWorkout.mockResolvedValueOnce(rev3Completed);

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let rejectRevChain!: (err: Error) => void;
    let revChainWriteStarted = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        !revChainWriteStarted &&
        key === `sparky.watchDetachedRevChain.${OWNER}`
      ) {
        revChainWriteStarted = true;
        return new Promise<void>((_, reject) => {
          rejectRevChain = reject;
        });
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const { rerender } = renderHook(
        ({ enabled }: { enabled: boolean }) => useWatchWorkoutBridge(enabled),
        { initialProps: { enabled: true } }
      );

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'mid-write-disable-c1',
          sessionId: 'detached-mid-write-disable',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T18:00:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(revChainWriteStarted).toBe(true);
      });

      // Disable while proof persistence is still pending, then fail that write.
      rerender({ enabled: false });
      await act(async () => {
        rejectRevChain(new Error('disk full'));
        await Promise.resolve();
        await Promise.resolve();
      });

      // Re-enable with healthy storage: op was already marked confirmedProofOnly
      // before awaiting storage, so it must persist proof via fast path only.
      rerender({ enabled: true });
      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('detached-mid-write-disable');
        expect(chainRaw).toContain('"provenSteps":[2]');
        expect(chainRaw).toContain('"settledOpIds":["mid-write-disable-c1"]');
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('marks confirmed replays proof-only before awaiting storage in retainConfirmedReplays when disabled mid-write', async () => {
    const completedAt = '2026-12-08T18:05:00.456Z';
    const makeTwoSetSession = (
      revision: number,
      set101CompletedAt: string | null
    ): PresetSessionResponse => {
      const session = makeSession({
        id: 'detached-retain-mid-write-disable',
        revision,
        finished_at: null,
      });
      session.exercises[0].sets[0].completed_at = set101CompletedAt;
      session.exercises[0].sets.push({
        ...session.exercises[0].sets[0],
        id: 102,
        set_number: 2,
        reps: 8,
        weight: 65,
        completed_at: null,
      });
      return session;
    };

    const rev2Session = makeTwoSetSession(2, completedAt);
    const rev3UnloggedSession = makeTwoSetSession(3, null);
    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev3UnloggedSession);
    mockUpdateWorkout
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce({ ...rev3UnloggedSession, revision: 4 });

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let rejectRevChain!: (err: Error) => void;
    let revChainWriteStarted = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        !revChainWriteStarted &&
        key === `sparky.watchDetachedRevChain.${OWNER}`
      ) {
        revChainWriteStarted = true;
        return new Promise<void>((_, reject) => {
          rejectRevChain = reject;
        });
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const { rerender } = renderHook(
        ({ enabled }: { enabled: boolean }) => useWatchWorkoutBridge(enabled),
        { initialProps: { enabled: true } }
      );

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'retain-mid-confirmed-a',
          sessionId: 'detached-retain-mid-write-disable',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt,
          replay: true,
          expectedRevision: 1,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetCompleted', {
          clientId: 'retain-mid-pending-b',
          sessionId: 'detached-retain-mid-write-disable',
          setId: '102',
          weightKg: 65,
          reps: 8,
          completedAt: '2026-12-08T18:06:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(revChainWriteStarted).toBe(true);
      });

      rerender({ enabled: false });
      await act(async () => {
        rejectRevChain(new Error('disk full'));
        await Promise.resolve();
        await Promise.resolve();
      });

      rerender({ enabled: true });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      });
      const retrySets = mockUpdateWorkout.mock.calls[1][1].exercises[0].sets;
      expect(retrySets[0].completed_at).toBeNull();
      expect(retrySets[1].completed_at).toBe('2026-12-08T18:06:00.000Z');
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('honors explicit putBaseRevision on uncertain completions so stale replays do not overwrite newer unlogs while baseline retries remain eligible', async () => {
    const rev4OpenSession = makeSession({
      id: 'detached-uncertain-complete-conflict',
      revision: 4,
      finished_at: null,
    });
    rev4OpenSession.exercises[0].sets[0].completed_at = null;
    const rev2OpenSession = makeSession({
      id: 'detached-uncertain-complete-eligible',
      revision: 2,
      finished_at: null,
    });
    rev2OpenSession.exercises[0].sets[0].completed_at = null;

    mockGetWorkout.mockImplementation(async (sessionId: string) =>
      sessionId === 'detached-uncertain-complete-conflict'
        ? rev4OpenSession
        : rev2OpenSession
    );
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev2OpenSession,
      revision: 3,
    });

    renderHook(() => useWatchWorkoutBridge(true));

    // Case 1: server moved from rev 2 to rev 4 without proof -> settle as conflict, no PUT.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'uncertain-complete-stale-1',
        sessionId: 'detached-uncertain-complete-conflict',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T18:10:00.123Z',
        replay: true,
        expectedRevision: 2,
        putBaseRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalledWith(
        'detached-uncertain-complete-conflict',
        expect.anything()
      );
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // Case 2: open set is still at putBaseRevision 2 -> retry applies completion.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'uncertain-complete-ok-1',
        sessionId: 'detached-uncertain-complete-eligible',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T18:11:00.456Z',
        replay: true,
        expectedRevision: 2,
        putBaseRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(2);
    expect(
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0].sets[0].completed_at
    ).toBe('2026-12-08T18:11:00.456Z');
  });

  it('does not reapply a settled ordinary completion after restart when proof persistence succeeded but queue removal failed', async () => {
    const rev2Session = makeSession({
      id: 'detached-failed-remove-after-proof',
      revision: 2,
      finished_at: null,
    });
    const rev3Completed = makeSession({
      id: 'detached-failed-remove-after-proof',
      revision: 3,
      finished_at: null,
    });
    rev3Completed.exercises[0].sets[0].completed_at =
      '2026-12-08T18:15:00.000Z';
    const rev4UnloggedElsewhere = makeSession({
      id: 'detached-failed-remove-after-proof',
      revision: 4,
      finished_at: null,
    });
    rev4UnloggedElsewhere.exercises[0].sets[0].completed_at = null;

    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev4UnloggedElsewhere);
    mockUpdateWorkout.mockResolvedValueOnce(rev3Completed);

    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    const origRemoveItemImpl = removeItemMock.getMockImplementation();
    let failOpsRemoveOnce = true;
    removeItemMock.mockImplementation(async (key: string) => {
      if (
        failOpsRemoveOnce &&
        key === `sparky.watchDetachedWorkoutOps.${OWNER}`
      ) {
        failOpsRemoveOnce = false;
        throw new Error('disk full');
      }
      return origRemoveItemImpl?.(key);
    });

    try {
      const firstMount = renderHook(() => useWatchWorkoutBridge(true));

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'failed-remove-c1',
          sessionId: 'detached-failed-remove-after-proof',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T18:15:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('"provenSteps":[2]');
        expect(chainRaw).toContain('"settledOpIds":["failed-remove-c1"]');
      });
      // Queue removal failed, so the original un-marked op is still on disk.
      const staleDiskOps = await AsyncStorage.getItem(
        `sparky.watchDetachedWorkoutOps.${OWNER}`
      );
      expect(staleDiskOps).toContain('failed-remove-c1');
      expect(staleDiskOps).not.toContain('confirmedProofOnly');

      // Cold restart: settledOpIds must recognize and drop failed-remove-c1 on
      // restore without re-applying it to the unlogged rev-4 session.
      firstMount.unmount();
      renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(async () => {
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    } finally {
      removeItemMock.mockImplementation(origRemoveItemImpl);
    }
  });

  it('persists proof carried by an op whose previous-epoch PUT resolved after re-enable restored', async () => {
    const rev2Session = makeSession({
      id: 'detached-inflight-reenable-proof',
      revision: 2,
      finished_at: null,
    });
    const rev3Completed = makeSession({
      id: 'detached-inflight-reenable-proof',
      revision: 3,
      finished_at: null,
    });
    rev3Completed.exercises[0].sets[0].completed_at =
      '2026-12-08T18:20:00.000Z';

    let resolvePut!: (session: PresetSessionResponse) => void;
    mockGetWorkout
      .mockResolvedValueOnce(rev2Session)
      .mockResolvedValue(rev3Completed);
    mockUpdateWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolvePut = resolve;
          })
      )
      .mockResolvedValueOnce({
        ...rev3Completed,
        revision: 4,
        finished_at: '2026-12-08T18:25:00.000Z',
      });

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useWatchWorkoutBridge(enabled),
      { initialProps: { enabled: true } }
    );

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'in-flight-reenable-c1',
        sessionId: 'detached-inflight-reenable-proof',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T18:20:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    // Disable and re-enable BEFORE the old PUT resolves so the new epoch finishes
    // restore while version is still 0, then let the old PUT resolve.
    rerender({ enabled: false });
    rerender({ enabled: true });
    await act(async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    });

    await act(async () => {
      resolvePut(rev3Completed);
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(async () => {
      const chainRaw = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainRaw).toContain('detached-inflight-reenable-proof');
      expect(chainRaw).toContain('"provenSteps":[2]');
      expect(chainRaw).toContain('"settledOpIds":["in-flight-reenable-c1"]');
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    expect(mockGetWorkout).toHaveBeenCalledTimes(1);

    // A delayed stop expecting revision 2 must now see 2 -> 3 and finish cleanly.
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-inflight-reenable-proof',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T18:25:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockUpdateWorkout.mock.calls[1][1]).toEqual({
      finished_at: '2026-12-08T18:25:00.000Z',
      revision: 3,
    });
  });

  it('attaches merged SparkyWearOS receipts on phone fallback PUTs so a lost response reconciles on retry and lets stop finish', async () => {
    const rev2Session = makeSession({
      id: 'detached-phone-put-receipt',
      revision: 2,
      finished_at: null,
    });
    rev2Session.exercises[0].sets[0].completed_at = '2026-12-08T18:28:00.000Z';
    rev2Session.activity_details = [
      {
        id: 'existing-wod',
        provider_name: 'SparkyFitness',
        detail_type: 'wod_score',
        detail_data: { status: 'rx' },
      },
      {
        id: 'existing-receipt',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          receipts: [
            {
              client_id: 'prev-c0',
              set_id: '100',
              action: 'complete',
              base_revision: 1,
            },
          ],
        },
      },
    ];

    let committedDetails: PresetSessionResponse['activity_details'] = [];
    mockGetWorkout.mockResolvedValueOnce(rev2Session);
    mockUpdateWorkout
      .mockImplementationOnce(async (_id, body) => {
        const incomingDetails = (body.activity_details ?? []).map((d, idx) => ({
          id: `saved-detail-${idx}`,
          provider_name: d.provider_name ?? '',
          detail_type: d.detail_type ?? '',
          detail_data: d.detail_data,
        }));
        const replacedKeys = new Set(
          incomingDetails.map((d) => `${d.provider_name}::${d.detail_type}`)
        );
        // Server update replaces only incoming (provider_name, detail_type)
        // pairs, preserving unrelated rows like SparkyFitness/wod_score.
        committedDetails = [
          ...(rev2Session.activity_details ?? []).filter(
            (d) => !replacedKeys.has(`${d.provider_name}::${d.detail_type}`)
          ),
          ...incomingDetails,
        ];
        // Simulate server committing rev 2 -> 3 with receipts before response drops.
        throw new Error('connection reset after commit');
      })
      .mockResolvedValueOnce({
        ...rev2Session,
        revision: 4,
        finished_at: '2026-12-08T18:35:00.000Z',
      });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'lost-resp-undo-1',
        sessionId: 'detached-phone-put-receipt',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        putBaseRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    // PUT must carry only the merged SparkyWearOS receipt row (preserving prior
    // receipts and omitting other providers like wod_score).
    expect(mockUpdateWorkout.mock.calls[0][1].activity_details).toEqual([
      {
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          receipts: [
            {
              client_id: 'prev-c0',
              set_id: '100',
              action: 'complete',
              base_revision: 1,
            },
            {
              client_id: 'lost-resp-undo-1',
              set_id: '101',
              action: 'uncomplete',
              base_revision: 2,
            },
          ],
        },
      },
    ]);

    // Server now sits at revision 3 with the committed undo + receipt.
    const rev3AfterLostResp = makeSession({
      id: 'detached-phone-put-receipt',
      revision: 3,
      finished_at: null,
    });
    rev3AfterLostResp.exercises[0].sets[0].completed_at = null;
    rev3AfterLostResp.activity_details = committedDetails;
    expect(rev3AfterLostResp.activity_details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider_name: 'SparkyFitness',
          detail_type: 'wod_score',
        }),
      ])
    );
    mockGetWorkout.mockResolvedValue(rev3AfterLostResp);

    // Queue stop expecting revision 2: retry must reconcile lost-resp-undo-1 via
    // its receipt (proving 2 -> 3) and finish the workout at revision 3.
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-phone-put-receipt',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T18:35:00.000Z',
        expectedRevision: 2,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockUpdateWorkout.mock.calls[1][1]).toEqual({
      finished_at: '2026-12-08T18:35:00.000Z',
      revision: 3,
    });
  });

  it('keeps settlement proofs pinned against the 16-session idle cap while queue removal remains unpersisted', async () => {
    const noopOpenSession = (sessionId: string): PresetSessionResponse => {
      const s = makeSession({ id: sessionId, revision: 2, finished_at: null });
      s.exercises[0].sets[0].completed_at = null;
      return s;
    };
    mockGetWorkout.mockImplementation(async (sessionId: string) =>
      noopOpenSession(sessionId)
    );

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'uncomplete',
          opId: 'pinned-noop-undo-0',
          ownerId: OWNER,
          sessionId: 'detached-pin-s0',
          payload: {
            clientId: 'pinned-noop-undo-0',
            sessionId: 'detached-pin-s0',
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
      ])
    );

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    const origRemoveItemImpl = removeItemMock.getMockImplementation();
    let failOpsStorage = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failOpsStorage && key === `sparky.watchDetachedWorkoutOps.${OWNER}`) {
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });
    removeItemMock.mockImplementation(async (key: string) => {
      if (failOpsStorage && key === `sparky.watchDetachedWorkoutOps.${OWNER}`) {
        throw new Error('disk full');
      }
      return origRemoveItemImpl?.(key);
    });

    try {
      const firstMount = renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('detached-pin-s0');
        expect(chainRaw).toContain('pinned-noop-undo-0');
      });

      // Settle 16 newer sessions while queue writes continue failing: s0 must stay
      // pinned because its executable op is still on disk.
      for (let i = 1; i <= 16; i += 1) {
        const sid = `detached-pin-s${i}`;
        await act(async () => {
          fire('onSetUncompleted', {
            clientId: `pinned-noop-undo-${i}`,
            sessionId: sid,
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        });
        await waitFor(async () => {
          const chainRaw = await AsyncStorage.getItem(
            `sparky.watchDetachedRevChain.${OWNER}`
          );
          expect(chainRaw).toContain(sid);
        });
      }

      const chainBeforeRestart = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainBeforeRestart).toContain('detached-pin-s0');
      expect(chainBeforeRestart).toContain('pinned-noop-undo-0');

      // Cold restart with another device having completed set 101 on s0: the
      // pinned settlement proof prevents pinned-noop-undo-0 from clearing it.
      failOpsStorage = false;
      const s0CompletedElsewhere = makeSession({
        id: 'detached-pin-s0',
        revision: 3,
        finished_at: null,
      });
      s0CompletedElsewhere.exercises[0].sets[0].completed_at =
        '2026-12-08T18:40:00.000Z';
      mockGetWorkout.mockResolvedValue(s0CompletedElsewhere);

      firstMount.unmount();
      renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(async () => {
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
      removeItemMock.mockImplementation(origRemoveItemImpl);
    }
  });

  it('guards legacy standalone uncertain completions without putBaseRevision against newer revisions while keeping stop-bundled completions eligible', async () => {
    const rev4Open = (sessionId: string): PresetSessionResponse => {
      const s = makeSession({ id: sessionId, revision: 4, finished_at: null });
      s.exercises[0].sets[0].completed_at = null;
      return s;
    };
    const rev2Open = makeSession({
      id: 'detached-legacy-complete-ok',
      revision: 2,
      finished_at: null,
    });
    rev2Open.exercises[0].sets[0].completed_at = null;

    mockGetWorkout.mockImplementation(async (sessionId: string) =>
      sessionId === 'detached-legacy-complete-ok'
        ? rev2Open
        : rev4Open(sessionId)
    );
    mockUpdateWorkout
      .mockResolvedValueOnce({ ...rev2Open, revision: 3 })
      .mockResolvedValueOnce({
        ...rev4Open('detached-bundled-complete-ok'),
        revision: 5,
      });

    renderHook(() => useWatchWorkoutBridge(true));

    // Case 1: legacy standalone replay with expectedRevision=2 (no putBaseRevision)
    // at server rev 4 -> settle as conflict without re-completing open set.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'legacy-complete-conflict-1',
        sessionId: 'detached-legacy-complete-conflict',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T18:45:00.111Z',
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalledWith(
        'detached-legacy-complete-conflict',
        expect.anything()
      );
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // Case 2: legacy standalone replay at its proved baseline (rev 2) -> eligible.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'legacy-complete-ok-1',
        sessionId: 'detached-legacy-complete-ok',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T18:46:00.222Z',
        replay: true,
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(2);

    // Case 3: stop-bundled completion (replay: true, no expectedRevision/putBaseRevision)
    // on open set at rev 4 -> still applied.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'bundled-complete-ok-1',
        sessionId: 'detached-bundled-complete-ok',
        setId: '101',
        weightKg: 60,
        reps: 10,
        completedAt: '2026-12-08T18:47:00.333Z',
        replay: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockUpdateWorkout.mock.calls[1][1].revision).toBe(4);
    expect(
      mockUpdateWorkout.mock.calls[1][1].exercises?.[0].sets[0].completed_at
    ).toBe('2026-12-08T18:47:00.333Z');
  });

  it('caps each detached PUT to 64 set mutations and defers stop until the final batch so every mutation keeps a receipt', async () => {
    const make65SetSession = (revision: number): PresetSessionResponse => {
      const s = makeSession({
        id: 'detached-batch-cap-65',
        revision,
        finished_at: null,
      });
      const templateSet = s.exercises[0].sets[0];
      s.exercises[0].sets = Array.from({ length: 65 }, (_, idx) => ({
        ...templateSet,
        id: 101 + idx,
        set_number: idx + 1,
        completed_at: null,
      }));
      return s;
    };

    const rev1Session = make65SetSession(1);
    const rev2Session = make65SetSession(2);
    mockGetWorkout
      .mockResolvedValueOnce(rev1Session)
      .mockResolvedValue(rev2Session);
    mockUpdateWorkout
      .mockImplementationOnce(async (_id, body) => {
        if (body.exercises?.[0]?.sets) {
          rev2Session.exercises[0].sets = rev2Session.exercises[0].sets.map(
            (set, idx) => ({
              ...set,
              completed_at:
                body.exercises?.[0]?.sets[idx]?.completed_at ??
                set.completed_at,
            })
          );
        }
        rev2Session.activity_details = (body.activity_details ?? []).map(
          (d, idx) => ({
            id: `r1-${idx}`,
            provider_name: d.provider_name ?? '',
            detail_type: d.detail_type ?? '',
            detail_data: d.detail_data,
          })
        );
        return rev2Session;
      })
      .mockResolvedValueOnce({
        ...rev2Session,
        revision: 3,
        finished_at: '2026-12-08T19:00:00.000Z',
      });

    const ops = [
      ...Array.from({ length: 65 }, (_, idx) => ({
        kind: 'complete' as const,
        opId: `cap-op-${idx}`,
        ownerId: OWNER,
        sessionId: 'detached-batch-cap-65',
        payload: {
          clientId: `cap-op-${idx}`,
          sessionId: 'detached-batch-cap-65',
          setId: String(101 + idx),
          weightKg: 60,
          reps: 10,
          completedAt: `2026-12-08T18:50:${String(idx % 60).padStart(2, '0')}.000Z`,
          ownerId: OWNER,
          allowDetachedSync: true,
        },
      })),
      {
        kind: 'stop' as const,
        opId: 'stop:detached-batch-cap-65:2026-12-08T19:00:00.000Z',
        ownerId: OWNER,
        sessionId: 'detached-batch-cap-65',
        payload: {
          sessionId: 'detached-batch-cap-65',
          ownerId: OWNER,
          allowDetachedSync: true,
          finishedAt: '2026-12-08T19:00:00.000Z',
          expectedRevision: 1,
        },
      },
    ];
    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify(ops)
    );

    renderHook(() => useWatchWorkoutBridge(true));

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });

    const firstBody = mockUpdateWorkout.mock.calls[0][1];
    expect(firstBody.revision).toBe(1);
    expect(firstBody.finished_at).toBeUndefined();
    const firstReceipts = (
      firstBody.activity_details?.[0]?.detail_data as {
        receipts: { client_id: string; base_revision: number }[];
      }
    ).receipts;
    expect(firstReceipts).toHaveLength(64);
    expect(firstReceipts[0]).toMatchObject({
      client_id: 'cap-op-0',
      base_revision: 1,
    });
    expect(firstReceipts[63]).toMatchObject({
      client_id: 'cap-op-63',
      base_revision: 1,
    });

    const secondBody = mockUpdateWorkout.mock.calls[1][1];
    expect(secondBody.revision).toBe(2);
    expect(secondBody.finished_at).toBe('2026-12-08T19:00:00.000Z');
    const secondSets = secondBody.exercises?.[0].sets ?? [];
    expect(secondSets).toHaveLength(65);
    for (let idx = 0; idx < 65; idx += 1) {
      expect(secondSets[idx].completed_at).toBe(
        `2026-12-08T18:50:${String(idx % 60).padStart(2, '0')}.000Z`
      );
    }
    const secondReceipts = (
      secondBody.activity_details?.[0]?.detail_data as {
        receipts: { client_id: string; base_revision: number }[];
      }
    ).receipts;
    expect(secondReceipts[secondReceipts.length - 1]).toMatchObject({
      client_id: 'cap-op-64',
      base_revision: 2,
    });
  });

  it('keeps an unpersisted settled opId pinned past 128 later settlements on the same workout while queue writes fail', async () => {
    const openSession = makeSession({
      id: 'detached-pin-128',
      revision: 2,
      finished_at: null,
    });
    openSession.exercises[0].sets[0].completed_at = null;
    mockGetWorkout.mockResolvedValue(openSession);

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'uncomplete',
          opId: 'same-session-pin-0',
          ownerId: OWNER,
          sessionId: 'detached-pin-128',
          payload: {
            clientId: 'same-session-pin-0',
            sessionId: 'detached-pin-128',
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
      ])
    );

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    const origRemoveItemImpl = removeItemMock.getMockImplementation();
    let failOpsStorage = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failOpsStorage && key === `sparky.watchDetachedWorkoutOps.${OWNER}`) {
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });
    removeItemMock.mockImplementation(async (key: string) => {
      if (failOpsStorage && key === `sparky.watchDetachedWorkoutOps.${OWNER}`) {
        throw new Error('disk full');
      }
      return origRemoveItemImpl?.(key);
    });

    try {
      const firstMount = renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('same-session-pin-0');
      });

      // Fire 128 more settlements on the SAME session while queue writes keep failing.
      await act(async () => {
        for (let i = 1; i <= 128; i += 1) {
          fire('onSetUncompleted', {
            clientId: `same-session-pin-${i}`,
            sessionId: 'detached-pin-128',
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        }
      });

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('same-session-pin-128');
      });
      const chainBeforeRestart = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainBeforeRestart).toContain('same-session-pin-0');

      // Cold restart with another device having completed set 101: pinned op-0
      // must still be recognized as settled and never clear the completion.
      failOpsStorage = false;
      const completedElsewhere = makeSession({
        id: 'detached-pin-128',
        revision: 3,
        finished_at: null,
      });
      completedElsewhere.exercises[0].sets[0].completed_at =
        '2026-12-08T19:05:00.000Z';
      mockGetWorkout.mockResolvedValue(completedElsewhere);

      firstMount.unmount();
      renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(async () => {
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
      removeItemMock.mockImplementation(origRemoveItemImpl);
    }
  });

  it('acknowledges durably settled detached redeliveries before returning on handledSetClientIdsRef without acking unpersisted settlements', async () => {
    const openSession = makeSession({
      id: 'detached-redelivery-ack',
      revision: 2,
      finished_at: null,
    });
    openSession.exercises[0].sets[0].completed_at = null;
    const rev3Session = makeSession({
      id: 'detached-redelivery-ack',
      revision: 3,
      finished_at: null,
    });
    rev3Session.exercises[0].sets[0].completed_at = '2026-12-08T19:10:00.000Z';

    const unpersistedSession = makeSession({
      id: 'detached-redelivery-unpersisted',
      revision: 2,
      finished_at: null,
    });
    unpersistedSession.exercises[0].sets[0].completed_at = null;

    mockGetWorkout.mockImplementation(async (sessionId: string) =>
      sessionId === 'detached-redelivery-unpersisted'
        ? unpersistedSession
        : openSession
    );
    mockUpdateWorkout
      .mockResolvedValueOnce(rev3Session)
      .mockResolvedValueOnce({ ...unpersistedSession, revision: 3 });

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failOpsWrites = true;
    let failRevChainWrites = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failOpsWrites && key === `sparky.watchDetachedWorkoutOps.${OWNER}`) {
        throw new Error('disk full');
      }
      if (
        failRevChainWrites &&
        key === `sparky.watchDetachedRevChain.${OWNER}`
      ) {
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      // Fail the first native ack attempt on settlement so the native copy
      // stays queued and redelivery must exercise the handledSetClientIdsRef ack path.
      mockAckDetachedWorkoutEvent
        .mockRejectedValueOnce(new Error('native ipc busy'))
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('native ipc busy'))
        .mockResolvedValue(undefined);
      renderHook(() => useWatchWorkoutBridge(true));

      // Queue save fails, PUT + proof save succeed, first native ack fails.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'redeliver-complete-1',
          sessionId: 'detached-redelivery-ack',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T19:10:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('redeliver-complete-1');
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledTimes(1);
      });
      mockAckDetachedWorkoutEvent.mockClear();

      // Same-instance redelivery hits handledSetClientIdsRef and must ack native.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'redeliver-complete-1',
          sessionId: 'detached-redelivery-ack',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T19:10:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setCompleted',
          OWNER,
          'redeliver-complete-1'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Same check for an uncomplete whose initial native ack failed after settlement.
      mockAckDetachedWorkoutEvent.mockClear();
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'redeliver-undo-1',
          sessionId: 'detached-redelivery-ack',
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('redeliver-undo-1');
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledTimes(1);
      });
      mockAckDetachedWorkoutEvent.mockClear();

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'redeliver-undo-1',
          sessionId: 'detached-redelivery-ack',
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'redeliver-undo-1'
        );
      });

      // Now fail proof persistence too: settlement is only in memory, so
      // redelivery must NOT ack native.
      failRevChainWrites = true;
      mockAckDetachedWorkoutEvent.mockClear();
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'redeliver-unpersisted-1',
          sessionId: 'detached-redelivery-unpersisted',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T19:12:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      });

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'redeliver-unpersisted-1',
          sessionId: 'detached-redelivery-unpersisted',
          setId: '101',
          weightKg: 60,
          reps: 10,
          completedAt: '2026-12-08T19:12:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();
    } finally {
      failOpsWrites = false;
      failRevChainWrites = false;
      setItemMock.mockImplementation(origSetItemImpl);
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
    }
  });

  it('keeps the revisionless stop guard across scheduled retries after 409 + transient follow-up GET while keeping set edits retryable', async () => {
    const revisionlessSession: PresetSessionResponse = {
      ...makeSession({
        id: 'detached-revisionless-409',
        finished_at: null,
      }),
      revision: undefined,
    };
    revisionlessSession.exercises[0].sets[0].completed_at = null;

    mockGetWorkout
      .mockResolvedValueOnce(revisionlessSession)
      .mockRejectedValueOnce(new Error('transient follow-up get failure'))
      .mockResolvedValue(revisionlessSession);
    mockUpdateWorkout
      .mockRejectedValueOnce(new ApiError('conflict', 409))
      .mockResolvedValueOnce(revisionlessSession);

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'revless-set-1',
        sessionId: 'detached-revisionless-409',
        setId: '101',
        weightKg: 70,
        reps: 8,
        completedAt: '2026-12-08T19:20:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onWorkoutStop', {
        sessionId: 'detached-revisionless-409',
        ownerId: OWNER,
        allowDetachedSync: true,
        finishedAt: '2026-12-08T19:25:00.000Z',
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockUpdateWorkout.mock.calls[0][1].finished_at).toBe(
      '2026-12-08T19:25:00.000Z'
    );

    // Reconnect triggers a fresh flush: conflicted stop must NOT send finished_at
    // again, while the pending set completion still applies cleanly.
    rerender({ connected: true });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    });
    expect(mockUpdateWorkout.mock.calls[1][1].finished_at).toBeUndefined();
    expect(
      mockUpdateWorkout.mock.calls[1][1].exercises?.[0].sets[0].completed_at
    ).toBe('2026-12-08T19:20:00.000Z');
  });

  it('keeps settlement proof pinned until native confirms ack and retries failed native acks', async () => {
    const noopOpenSession = (sessionId: string): PresetSessionResponse => {
      const s = makeSession({ id: sessionId, revision: 2, finished_at: null });
      s.exercises[0].sets[0].completed_at = null;
      return s;
    };
    mockGetWorkout.mockImplementation(async (sessionId: string) =>
      noopOpenSession(sessionId)
    );

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failInitialOpsSaveOnce = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        failInitialOpsSaveOnce &&
        key === `sparky.watchDetachedWorkoutOps.${OWNER}`
      ) {
        failInitialOpsSaveOnce = false;
        throw new Error('disk full');
      }
      return origSetItemImpl?.(key, value);
    });

    let failNativeAckForS0 = true;
    mockAckDetachedWorkoutEvent.mockImplementation(
      async (_type: string, _owner: string, opId: string) => {
        if (failNativeAckForS0 && opId === 'native-pin-undo-0') {
          throw new Error('native ack failed');
        }
      }
    );

    try {
      const { rerender } = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'native-pin-undo-0',
          sessionId: 'detached-native-pin-s0',
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('detached-native-pin-s0');
        expect(chainRaw).toContain('native-pin-undo-0');
        // JS queue removal succeeded, leaving only the unconfirmed native ack.
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });

      // Settle 16 newer sessions with healthy native acks: s0 must stay pinned
      // until native confirms removal of native-pin-undo-0.
      for (let i = 1; i <= 16; i += 1) {
        const sid = `detached-native-pin-s${i}`;
        await act(async () => {
          fire('onSetUncompleted', {
            clientId: `native-pin-undo-${i}`,
            sessionId: sid,
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        });
        await waitFor(async () => {
          const chainRaw = await AsyncStorage.getItem(
            `sparky.watchDetachedRevChain.${OWNER}`
          );
          expect(chainRaw).toContain(sid);
        });
      }

      const chainWhileUnacked = await AsyncStorage.getItem(
        `sparky.watchDetachedRevChain.${OWNER}`
      );
      expect(chainWhileUnacked).toContain('detached-native-pin-s0');
      expect(chainWhileUnacked).toContain('native-pin-undo-0');

      // Once native ack recovers, reconnect retries and confirms removal.
      failNativeAckForS0 = false;
      mockAckDetachedWorkoutEvent.mockClear();
      rerender({ connected: true });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'native-pin-undo-0'
        );
      });
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
    }
  });

  it('retries failed empty-queue cleanup on reconnect when no operations remain in memory', async () => {
    const openSession = makeSession({
      id: 'detached-empty-cleanup',
      revision: 2,
      finished_at: null,
    });
    openSession.exercises[0].sets[0].completed_at = null;
    mockGetWorkout.mockResolvedValue(openSession);

    await AsyncStorage.setItem(
      `sparky.watchDetachedWorkoutOps.${OWNER}`,
      JSON.stringify([
        {
          kind: 'uncomplete',
          opId: 'empty-cleanup-undo-1',
          ownerId: OWNER,
          sessionId: 'detached-empty-cleanup',
          payload: {
            clientId: 'empty-cleanup-undo-1',
            sessionId: 'detached-empty-cleanup',
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          },
        },
      ])
    );

    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    const origRemoveItemImpl = removeItemMock.getMockImplementation();
    let failRemoveOnce = true;
    removeItemMock.mockImplementation(async (key: string) => {
      if (failRemoveOnce && key === `sparky.watchDetachedWorkoutOps.${OWNER}`) {
        failRemoveOnce = false;
        throw new Error('disk full');
      }
      return origRemoveItemImpl?.(key);
    });

    try {
      const { rerender } = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      await waitFor(async () => {
        const chainRaw = await AsyncStorage.getItem(
          `sparky.watchDetachedRevChain.${OWNER}`
        );
        expect(chainRaw).toContain('empty-cleanup-undo-1');
      });
      // Queue removal failed even though 0 ops remain in memory.
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toContain('empty-cleanup-undo-1');

      // Reconnect must retry the empty-queue cleanup without re-fetching/re-mutating.
      rerender({ connected: true });
      await waitFor(async () => {
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      removeItemMock.mockImplementation(origRemoveItemImpl);
    }
  });

  it('closes the detached restore buffer before awaiting native acks so concurrent arrivals are not stranded', async () => {
    const revChainKey = `sparky.watchDetachedRevChain.${OWNER}`;
    await AsyncStorage.setItem(
      revChainKey,
      JSON.stringify([
        [
          'detached-restore-ack-race',
          { provenSteps: [2], settledOpIds: ['settled-buf-undo-1'] },
        ],
      ])
    );

    const openSession = makeSession({
      id: 'detached-restore-ack-race',
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(openSession);
    mockUpdateWorkout.mockResolvedValue({ ...openSession, revision: 4 });

    // Gate the rev-chain read so a settled op enters bufferedDetachedOpsRef,
    // and gate its native ack so a fresh op arrives while the ack is pending.
    let releaseRevChainRead!: () => void;
    const revChainGate = new Promise<void>((resolve) => {
      releaseRevChainRead = resolve;
    });
    let releaseSettledAck!: () => void;
    const settledAckGate = new Promise<void>((resolve) => {
      releaseSettledAck = resolve;
    });

    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const origGetItemImpl = getItemMock.getMockImplementation();
    let gatedChainOnce = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (!gatedChainOnce && key === revChainKey) {
        gatedChainOnce = true;
        await revChainGate;
      }
      return origGetItemImpl?.(key);
    });

    mockAckDetachedWorkoutEvent.mockImplementation(
      async (_type: string, _owner: string, opId: string) => {
        if (opId === 'settled-buf-undo-1') {
          await settledAckGate;
        }
      }
    );

    try {
      renderHook(() => useWatchWorkoutBridge(true));

      await waitFor(() => {
        expect(gatedChainOnce).toBe(true);
      });

      // Fires while restore is still reading storage -> enters restore buffer.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'settled-buf-undo-1',
          sessionId: 'detached-restore-ack-race',
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      // Let restore finish reading and begin the deferred native ack.
      releaseRevChainRead();
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'settled-buf-undo-1'
        );
      });

      // New set completion arrives while the settled op's native ack is pending.
      // Because detachedRestoredRef is already true before native acks run, it
      // must flush immediately instead of being stranded in the closed buffer.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'fresh-concurrent-c2',
          sessionId: 'detached-restore-ack-race',
          setId: '101',
          weightKg: 85,
          reps: 6,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      releaseSettledAck();

      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'settled-buf-undo-1'
        );
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setCompleted',
          OWNER,
          'fresh-concurrent-c2'
        );
      });
    } finally {
      releaseRevChainRead();
      releaseSettledAck();
      getItemMock.mockImplementation(origGetItemImpl);
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
    }
  });

  it('checks durable settlement before applying owned detached-capable redeliveries to a resumed live workout', async () => {
    const sessionId = 'detached-resumed-live-settled';
    const revChainKey = `sparky.watchDetachedRevChain.${OWNER}`;
    await AsyncStorage.setItem(
      revChainKey,
      JSON.stringify([
        [sessionId, { provenSteps: [2], settledOpIds: ['settled-undo-prev'] }],
      ])
    );

    // User resumed the workout live on the phone and completed set 101 again.
    act(() => {
      getStore().startWorkout(makeSession({ id: sessionId, revision: 3 }));
      getStore().completeSet('101', '2026-12-08T19:00:00.000Z');
    });
    expect(getStore().completedSetIds['101']).toBeDefined();

    // Hold restore open so the redelivered undo arrives while settlement data
    // is still loading.
    let releaseRevChainRead!: () => void;
    const revChainGate = new Promise<void>((resolve) => {
      releaseRevChainRead = resolve;
    });
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const origGetItemImpl = getItemMock.getMockImplementation();
    let gatedOnce = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (!gatedOnce && key === revChainKey) {
        gatedOnce = true;
        await revChainGate;
      }
      return origGetItemImpl?.(key);
    });

    try {
      renderHook(() => useWatchWorkoutBridge(true));
      await waitFor(() => {
        expect(gatedOnce).toBe(true);
      });

      // Redeliver previously settled undo while restore is still pending.
      fire('onSetUncompleted', {
        clientId: 'settled-undo-prev',
        sessionId,
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });

      // Set must remain completed while settlement records are still loading.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(getStore().completedSetIds['101']).toBeDefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Once restore completes, durable settlement must suppress the live undo
      // and acknowledge native instead.
      releaseRevChainRead();
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'settled-undo-prev'
        );
      });
      expect(getStore().completedSetIds['101']).toBeDefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      releaseRevChainRead();
      getItemMock.mockImplementation(origGetItemImpl);
    }
  });

  it('honors requireAlreadyCompleted and conflictRetryConfirmed on phone-routed conflict retries', async () => {
    const openSession = makeSession({
      id: 'detached-confirmed-conflict-retry',
      revision: 5,
      finished_at: null,
    });
    openSession.exercises[0].sets[0].completed_at = null;
    mockGetWorkout.mockResolvedValue(openSession);
    mockUpdateWorkout.mockResolvedValue({
      ...openSession,
      revision: 6,
      finished_at: '2026-12-08T19:15:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    // Confirmed RPE conflict retry with requireAlreadyCompleted must NOT
    // re-complete an open set that another device already undid.
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'confirmed-rpe-open-set',
        sessionId: 'detached-confirmed-conflict-retry',
        setId: '101',
        weightKg: 70,
        reps: 8,
        rpe: 9,
        rpeOnly: true,
        requireAlreadyCompleted: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledWith(
        'detached-confirmed-conflict-retry',
        expect.anything()
      );
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setCompleted',
        OWNER,
        'confirmed-rpe-open-set'
      );
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // Confirmed stop conflict retry (without expectedRevision) must stamp
    // finished_at on attempt 0 against the server's current revision when the
    // workout is not actively open on the phone.
    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-confirmed-conflict-retry',
        finishedAt: '2026-12-08T19:15:00.000Z',
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1]).toEqual({
      finished_at: '2026-12-08T19:15:00.000Z',
      revision: 5,
    });
  });

  it('rejects malformed receipt base_revision values without throwing while preserving valid receipts', async () => {
    const nullProtoObj: Record<string, unknown> = Object.create(null);
    const rev3Session = makeSession({
      id: 'detached-malformed-receipt',
      revision: 3,
      finished_at: null,
    });
    rev3Session.exercises[0].sets[0].completed_at = null;
    rev3Session.activity_details = [
      {
        id: 'mixed-receipts',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          receipts: [
            // Array base_revision must NOT coerce [2] -> 2.
            {
              client_id: 'malformed-array-undo',
              set_id: '101',
              action: 'uncomplete',
              base_revision: [2],
            },
            // Null-prototype object base_revision must NOT throw inside parser.
            {
              client_id: 'malformed-obj-undo',
              set_id: '101',
              action: 'uncomplete',
              base_revision: nullProtoObj,
            },
            // Non-strict string must be rejected.
            {
              client_id: 'malformed-str-undo',
              set_id: '101',
              action: 'uncomplete',
              base_revision: '2abc',
            },
            // Valid positive digit-string receipt still reconciles.
            {
              client_id: 'valid-str-undo',
              set_id: '101',
              action: 'uncomplete',
              base_revision: '2',
            },
          ],
        },
      },
    ];
    mockGetWorkout.mockResolvedValue(rev3Session);
    mockUpdateWorkout.mockResolvedValue({
      ...rev3Session,
      revision: 4,
      finished_at: '2026-12-08T19:20:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    // Each malformed receipt ([2], null-prototype object, '2abc') must be
    // rejected without throwing and must NOT prove 2 -> 3 for a stop expecting rev 2.
    for (const [idx, clientId] of [
      'malformed-array-undo',
      'malformed-obj-undo',
      'malformed-str-undo',
    ].entries()) {
      await act(async () => {
        fire('onSetUncompleted', {
          clientId,
          sessionId: 'detached-malformed-receipt',
          setId: '101',
          replay: true,
          expectedRevision: 2,
          putBaseRevision: 2,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onWorkoutStop', {
          sessionId: 'detached-malformed-receipt',
          finishedAt: `2026-12-08T19:20:0${idx}.000Z`,
          expectedRevision: 2,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(
          await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
        ).toBeNull();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    }

    // Valid receipt proves 2 -> 3 and lets the stop finish at revision 3.
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'valid-str-undo',
        sessionId: 'detached-malformed-receipt',
        setId: '101',
        replay: true,
        expectedRevision: 2,
        putBaseRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onWorkoutStop', {
        sessionId: 'detached-malformed-receipt',
        finishedAt: '2026-12-08T19:21:00.000Z',
        expectedRevision: 2,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1]).toEqual({
      finished_at: '2026-12-08T19:21:00.000Z',
      revision: 3,
    });
  });

  it('suppresses live mutation for known settled ops even while another op proof save is in flight', async () => {
    const sessionId = 'detached-settled-dirty-session';
    const revChainKey = `sparky.watchDetachedRevChain.${OWNER}`;
    await AsyncStorage.setItem(
      revChainKey,
      JSON.stringify([
        [sessionId, { provenSteps: [2], settledOpIds: ['earlier-settled-u1'] }],
      ])
    );

    const rev3Session = makeSession({
      id: sessionId,
      revision: 3,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev3Session);
    mockUpdateWorkout.mockResolvedValue({ ...rev3Session, revision: 4 });

    let releaseChainWrite!: () => void;
    const chainWriteGate = new Promise<void>((resolve) => {
      releaseChainWrite = resolve;
    });
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let chainWriteInFlight = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        !chainWriteInFlight &&
        key === revChainKey &&
        value.includes('second-op-c2')
      ) {
        chainWriteInFlight = true;
        await chainWriteGate;
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      renderHook(() => useWatchWorkoutBridge(true));

      // A second detached op commits and advances the session's in-memory
      // proof version while its AsyncStorage write is held in flight.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'second-op-c2',
          sessionId,
          setId: '101',
          weightKg: 80,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(chainWriteInFlight).toBe(true);
      });

      // User resumes the workout live and completes set 101 while the session
      // proof write is still pending (so isSessionProofPersisted is false).
      act(() => {
        getStore().startWorkout(makeSession({ id: sessionId, revision: 4 }));
        getStore().completeSet('101', '2026-12-08T19:25:00.000Z');
      });
      mockUpdateWorkout.mockClear();
      mockAckDetachedWorkoutEvent.mockClear();

      // Redelivering the earlier settled undo must neither uncomplete the live
      // set nor ack native before the session proof write becomes durable.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'earlier-settled-u1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBeDefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'earlier-settled-u1'
      );

      // Once the proof save commits, a subsequent redelivery acknowledges native.
      releaseChainWrite();
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(revChainKey)).toContain(
          'second-op-c2'
        );
      });
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'earlier-settled-u1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'earlier-settled-u1'
        );
      });
      expect(getStore().completedSetIds['101']).toBeDefined();
    } finally {
      releaseChainWrite();
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('pins the confirmed finish revision at first PUT so retries cannot stamp a newer unproven revision', async () => {
    const sessionId = 'detached-confirmed-stop-pin';
    const rev11Session = makeSession({
      id: sessionId,
      revision: 11,
      finished_at: null,
    });
    const rev12Session = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });

    mockGetWorkout
      .mockResolvedValueOnce(rev11Session)
      .mockResolvedValueOnce(rev12Session);
    mockUpdateWorkout.mockRejectedValueOnce(new Error('network timeout'));

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId,
        finishedAt: '2026-12-08T19:30:00.000Z',
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1]).toEqual({
      finished_at: '2026-12-08T19:30:00.000Z',
      revision: 11,
    });
    expect(
      await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
    ).toContain('"pinnedStopRevision":11');

    // Another device advances the server to revision 12 before reconnect retry.
    // The pinned baseline (11) must refuse finishing unproven revision 12.
    rerender({ connected: true });
    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
  });

  it('uses stop payload clientId for detached deduplication and native ack while keeping derived fallback', async () => {
    const rev5Session = makeSession({
      id: 'detached-stop-client-id',
      revision: 5,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev5Session);
    mockUpdateWorkout.mockResolvedValue({
      ...rev5Session,
      revision: 6,
      finished_at: '2026-12-08T19:35:00.000Z',
    });

    renderHook(() => useWatchWorkoutBridge(true));

    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'stop-retry-cid-1',
        sessionId: 'detached-stop-client-id',
        finishedAt: '2026-12-08T19:35:00.000Z',
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'stop-retry-cid-1'
      );
    });

    // Older stop payload without clientId retains derived `stop:<sid>:<finishedAt>`.
    const rev7Session = makeSession({
      id: 'detached-stop-legacy-id',
      revision: 7,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev7Session);
    mockUpdateWorkout.mockResolvedValue({
      ...rev7Session,
      revision: 8,
      finished_at: '2026-12-08T19:36:00.000Z',
    });

    await act(async () => {
      fire('onWorkoutStop', {
        sessionId: 'detached-stop-legacy-id',
        finishedAt: '2026-12-08T19:36:00.000Z',
        expectedRevision: 7,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'stop:detached-stop-legacy-id:2026-12-08T19:36:00.000Z'
      );
    });
  });

  it('withholds confirmed stop PUT until pinnedStopRevision is durably persisted', async () => {
    const sessionId = 'detached-stop-pin-persist-fail';
    const opsKey = `sparky.watchDetachedWorkoutOps.${OWNER}`;
    const rev11Session = makeSession({
      id: sessionId,
      revision: 11,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev11Session);
    mockUpdateWorkout.mockResolvedValue({
      ...rev11Session,
      revision: 12,
      finished_at: '2026-12-08T19:40:00.000Z',
    });

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failPinWritesRemaining = 2;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        key === opsKey &&
        value.includes('"pinnedStopRevision":11') &&
        failPinWritesRemaining > 0
      ) {
        failPinWritesRemaining -= 1;
        throw new Error('storage full during pin write');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const { rerender } = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      // Attempt 1: initial enqueue persists unpinned stop, then pin write fails
      // before PUT -> must withhold PUT and keep stop queued for retry.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'pin-fail-stop-1',
          sessionId,
          finishedAt: '2026-12-08T19:40:00.000Z',
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(failPinWritesRemaining).toBe(1);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Attempt 2: disk still fails on pin write -> must STILL withhold PUT.
      rerender({ connected: true });
      await waitFor(() => {
        expect(failPinWritesRemaining).toBe(0);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Attempt 3: storage recovers -> pin persists and PUT proceeds at rev 11.
      rerender({ connected: false });
      rerender({ connected: true });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      expect(mockUpdateWorkout.mock.calls[0][1]).toEqual({
        finished_at: '2026-12-08T19:40:00.000Z',
        revision: 11,
      });
    } finally {
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('acks native allowDetachedSync live set events only after live save commits and suppresses post-restart replays', async () => {
    const sessionId = 'live-detached-ack-session';
    const baseSession = makeSession({
      id: sessionId,
      revision: 4,
      finished_at: null,
    });
    const savedAfterUndo = {
      ...baseSession,
      revision: 5,
      exercises: [
        {
          ...baseSession.exercises[0],
          sets: [
            {
              ...baseSession.exercises[0].sets[0],
              completed_at: null,
            },
          ],
        },
      ],
    };

    act(() => {
      getStore().startWorkout(baseSession);
      getStore().completeSet('101', '2026-12-08T19:45:00.000Z');
    });

    // First live save fails -> native row must stay unacked in pending.json
    // and must NOT be recorded as durably settled yet.
    mockUpdateWorkout
      .mockRejectedValueOnce(new Error('offline during live undo'))
      .mockResolvedValueOnce(savedAfterUndo);

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-allow-detached-u1',
        sessionId,
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(getStore().completedSetIds['101']).toBeUndefined();
    expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();
    expect(
      await AsyncStorage.getItem(`sparky.watchDetachedRevChain.${OWNER}`)
    ).toBeNull();

    // Once connection returns, retry saves the live store, persists durable
    // settlement, and releases the native row via ackDetachedWorkoutEvent.
    view.rerender({ connected: true });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-allow-detached-u1'
      );
    });
    expect(
      await AsyncStorage.getItem(`sparky.watchDetachedRevChain.${OWNER}`)
    ).toContain('live-allow-detached-u1');

    // Simulate app restart where the user resumed the workout and completed
    // set 101 again on the phone: a redelivered old undo must NOT uncomplete it.
    view.unmount();
    mockUpdateWorkout.mockClear();
    mockAckDetachedWorkoutEvent.mockClear();
    act(() => {
      getStore().completeSet('101', '2026-12-08T19:50:00.000Z');
    });
    renderHook(() => useWatchWorkoutBridge(true, true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-allow-detached-u1',
        sessionId,
        setId: '101',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-allow-detached-u1'
      );
    });
    expect(getStore().completedSetIds['101']).toBeDefined();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
  });

  it('acks native allowDetachedSync live workoutStop only after the live finish settles', async () => {
    const sessionId = 'live-detached-stop-ack';
    const liveSession = makeSession({
      id: sessionId,
      revision: 3,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(liveSession);
      getStore().completeSet('101', '2026-12-08T19:52:00.000Z');
    });

    mockCheckServerConnection.mockResolvedValue(true);
    mockUpdateWorkout
      .mockRejectedValueOnce(new Error('save failed online'))
      .mockResolvedValueOnce({ ...liveSession, revision: 4 })
      .mockResolvedValueOnce({
        ...liveSession,
        revision: 5,
        finished_at: '2026-12-08T19:55:00.000Z',
      });

    renderHook(() => useWatchWorkoutBridge(true, true));

    // Failed live finish keeps native row pending (unacked).
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-cid-1',
        sessionId,
        finishedAt: '2026-12-08T19:55:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(getStore().sessionId).toBe(sessionId);
    expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

    // Retry succeeds -> clears live store and acks native workoutStop row.
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-cid-1',
        sessionId,
        finishedAt: '2026-12-08T19:55:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'live-stop-cid-1'
      );
    });
  });

  it('enforces reviewed expectedRevision on conflictRetryConfirmed stops instead of adopting a newer revision', async () => {
    const sessionId = 'detached-reviewed-stop-rev';
    const rev12Session = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });
    const rev11Session = makeSession({
      id: sessionId,
      revision: 11,
      finished_at: null,
    });

    mockGetWorkout.mockResolvedValueOnce(rev12Session);

    renderHook(() => useWatchWorkoutBridge(true));

    // Wearer reviewed rev 11, but server moved to unproven rev 12 -> no PUT.
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'reviewed-stop-mismatch',
        sessionId,
        finishedAt: '2026-12-08T20:00:00.000Z',
        expectedRevision: 11,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(
        await AsyncStorage.getItem(`sparky.watchDetachedWorkoutOps.${OWNER}`)
      ).toBeNull();
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // When server is still at the reviewed revision 11 -> finishes normally.
    mockGetWorkout.mockResolvedValueOnce(rev11Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev11Session,
      revision: 12,
      finished_at: '2026-12-08T20:01:00.000Z',
    });

    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'reviewed-stop-match',
        sessionId,
        finishedAt: '2026-12-08T20:01:00.000Z',
        expectedRevision: 11,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout.mock.calls[0][1]).toEqual({
      finished_at: '2026-12-08T20:01:00.000Z',
      revision: 11,
    });
  });

  it('persists a confirmedProofOnly fallback when live settlement proof save fails so restart still blocks replayed undos', async () => {
    const sessionId = 'live-proof-fallback-restart';
    const revChainKey = `sparky.watchDetachedRevChain.${OWNER}`;
    const opsKey = `sparky.watchDetachedWorkoutOps.${OWNER}`;
    const baseSession = makeSession({
      id: sessionId,
      revision: 4,
      finished_at: null,
    });
    const savedAfterUndo = {
      ...baseSession,
      revision: 5,
      exercises: [
        {
          ...baseSession.exercises[0],
          sets: [
            {
              ...baseSession.exercises[0].sets[0],
              completed_at: null,
            },
          ],
        },
      ],
    };

    act(() => {
      getStore().startWorkout(baseSession);
      getStore().completeSet('101', '2026-12-08T20:05:00.000Z');
    });
    mockUpdateWorkout.mockResolvedValueOnce(savedAfterUndo);

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failRevChainWrites = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failRevChainWrites && key === revChainKey) {
        throw new Error('rev chain write failed');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const firstMount = renderHook(() => useWatchWorkoutBridge(true, true));

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'live-proof-fallback-u1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        const savedFallback = await AsyncStorage.getItem(opsKey);
        expect(savedFallback).toContain('live-proof-fallback-u1');
        expect(savedFallback).toContain('"confirmedProofOnly":true');
      });
      expect(await AsyncStorage.getItem(revChainKey)).toBeNull();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Simulate restart while rev-chain storage is still failing and user
      // re-completes set 101 on the resumed live workout: restored
      // confirmedProofOnly marker must suppress the replayed undo.
      firstMount.unmount();
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockClear();
      act(() => {
        getStore().completeSet('101', '2026-12-08T20:06:00.000Z');
      });

      const secondMount = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'live-proof-fallback-u1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBeDefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Once rev-chain storage recovers, reconnect persists the durable proof,
      // clears the fallback ops entry, and acknowledges a redelivered undo.
      failRevChainWrites = false;
      secondMount.rerender({ connected: true });
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(revChainKey)).toContain(
          'live-proof-fallback-u1'
        );
        expect(await AsyncStorage.getItem(opsKey)).toBeNull();
      });
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'live-proof-fallback-u1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'live-proof-fallback-u1'
        );
      });
      expect(getStore().completedSetIds['101']).toBeDefined();
    } finally {
      failRevChainWrites = false;
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('keeps the retry timer alive for a pending live set save when detached work for another workout drains', async () => {
    const liveSessionId = 'live-timer-keep-session';
    const otherSessionId = 'detached-other-drain-session';
    const liveSession = makeSession({
      id: liveSessionId,
      revision: 3,
      finished_at: null,
    });
    const otherSession = makeSession({
      id: otherSessionId,
      revision: 2,
      finished_at: null,
    });
    const savedLiveAfterUndo = {
      ...liveSession,
      revision: 4,
      exercises: [
        {
          ...liveSession.exercises[0],
          sets: [
            {
              ...liveSession.exercises[0].sets[0],
              completed_at: null,
            },
          ],
        },
      ],
    };

    act(() => {
      getStore().startWorkout(liveSession);
      getStore().completeSet('101', '2026-12-08T20:10:00.000Z');
    });

    mockGetWorkout.mockResolvedValue(otherSession);
    let failLiveOnce = true;
    mockUpdateWorkout.mockImplementation(async (id: string) => {
      if (id === liveSessionId) {
        if (failLiveOnce) {
          failLiveOnce = false;
          throw new Error('temporary live save failure');
        }
        return savedLiveAfterUndo;
      }
      return { ...otherSession, revision: 3 };
    });

    jest.useFakeTimers();
    try {
      renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Live undo save fails -> schedules detached retry timer.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'live-timer-u1',
          sessionId: liveSessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-timer-u1'
      );

      // Detached op for another workout completes and empties pendingDetachedOpsRef.
      // removeDetachedOps must NOT clear the retry timer while live save is pending.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'other-detached-c1',
          sessionId: otherSessionId,
          setId: '101',
          weightKg: 70,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Advancing the backoff timer must retry and commit the live undo + ack native.
      await act(async () => {
        jest.advanceTimersByTime(6_000);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-timer-u1'
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('preserves and surfaces a recoverable conflict for confirmed detached finish mismatch and re-enqueues bound to latest revision', async () => {
    const sessionId = 'detached-recoverable-stop-conflict';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const opsKey = `sparky.watchDetachedWorkoutOps.${OWNER}`;
    const rev12Session = makeSession({
      id: sessionId,
      name: 'Upper Body',
      revision: 12,
      finished_at: null,
    });
    rev12Session.exercises[0].sets[0].completed_at = '2026-12-08T20:12:00.000Z';

    mockGetWorkout.mockResolvedValue(rev12Session);
    mockUpdateWorkout.mockResolvedValue({
      ...rev12Session,
      revision: 13,
      finished_at: '2026-12-08T20:15:00.000Z',
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItemImpl = setItemMock.getMockImplementation();
    let failConflictSaveOnce = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failConflictSaveOnce && key === conflictsKey) {
        failConflictSaveOnce = false;
        throw new Error('conflict storage full');
      }
      return origSetItemImpl?.(key, value);
    });

    try {
      const { rerender } = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      // First attempt fails conflict storage -> stop stays queued and native unacked.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'confirmed-stop-cid-11',
          sessionId,
          finishedAt: '2026-12-08T20:15:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(failConflictSaveOnce).toBe(false);
        expect(await AsyncStorage.getItem(opsKey)).toContain(
          'confirmed-stop-cid-11'
        );
      });
      expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Storage recovers on reconnect -> conflict persists, queued stop clears,
      // native event is acknowledged only after durable conflict persistence,
      // and Alert.alert surfaces the latest revision (12) with Finish Workout.
      rerender({ connected: true });
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":12'
        );
        expect(await AsyncStorage.getItem(opsKey)).toBeNull();
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'confirmed-stop-cid-11'
        );
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).toHaveBeenCalledTimes(1);
      const alertButtons = alertSpy.mock.calls[0][2] ?? [];
      const finishBtn = alertButtons.find((b) => b.text === 'Finish Workout');
      expect(finishBtn).toBeDefined();

      // Tapping Finish Workout re-enqueues strictly bound to revision 12 and finishes.
      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(async () => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      });
      expect(mockUpdateWorkout.mock.calls[0][1]).toEqual({
        finished_at: '2026-12-08T20:15:00.000Z',
        revision: 12,
      });
    } finally {
      alertSpy.mockRestore();
      setItemMock.mockImplementation(origSetItemImpl);
    }
  });

  it('reconciles uncertain undo replays against receipts and revisions before mutating a live workout', async () => {
    const sessionId = 'live-uncertain-undo-reconcile';
    const rev7WithReceipt = makeSession({
      id: sessionId,
      revision: 7,
      finished_at: null,
    });
    rev7WithReceipt.activity_details = [
      {
        id: 'rcpt-1',
        provider_name: 'SparkyWearOS',
        detail_type: 'watch_sync_receipt_raw_data',
        detail_data: {
          receipts: [
            {
              client_id: 'live-receipt-undo-5',
              set_id: '101',
              action: 'uncomplete',
              base_revision: 5,
            },
          ],
        },
      },
    ];

    // Case 1: local live session already carries receipt at base_revision 5 ->
    // suppress replay without clearing the newer phone completion.
    act(() => {
      getStore().startWorkout(rev7WithReceipt);
      getStore().completeSet('101', '2026-12-08T20:20:00.000Z');
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-receipt-undo-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-receipt-undo-5'
      );
    });
    expect(getStore().completedSetIds['101']).toBeDefined();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // Case 2: local live session is at rev 5, but server moved to rev 6 ->
    // suppress uncertain replay without clearing the newer completion.
    const rev5Local = makeSession({
      id: sessionId,
      revision: 5,
      finished_at: null,
    });
    const rev6Server = makeSession({
      id: sessionId,
      revision: 6,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev5Local);
      getStore().completeSet('101', '2026-12-08T20:21:00.000Z');
    });
    mockGetWorkout.mockResolvedValueOnce(rev6Server);

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-moved-rev-undo-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-moved-rev-undo-5'
      );
    });
    expect(getStore().completedSetIds['101']).toBeDefined();
    expect(mockUpdateWorkout).not.toHaveBeenCalled();

    // Case 3: server is still at putBaseRevision 5 with no receipt -> undo did
    // NOT commit yet, so it applies to the live workout and saves normally.
    mockGetWorkout.mockResolvedValueOnce(rev5Local);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev5Local,
      revision: 6,
      exercises: [
        {
          ...rev5Local.exercises[0],
          sets: [{ ...rev5Local.exercises[0].sets[0], completed_at: null }],
        },
      ],
    });

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-uncommitted-undo-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-uncommitted-undo-5'
      );
    });
    expect(getStore().completedSetIds['101']).toBeUndefined();
    view.unmount();
  });

  it('enforces reviewed expectedRevision on live conflictRetryConfirmed stops and never adopts a newer revision after 409', async () => {
    const sessionId = 'live-confirmed-stop-rev-guard';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);

    try {
      // Case 1: phone resumed live workout at rev 12 while retry reviewed rev 11 ->
      // must NOT finish or clear live store; records recoverable conflict instead.
      const rev12Live = makeSession({
        id: sessionId,
        name: 'Leg Day',
        revision: 12,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(rev12Live);
      });

      const view = renderHook(() => useWatchWorkoutBridge(true, true));

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-confirmed-mismatch-11',
          sessionId,
          finishedAt: '2026-12-08T20:25:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":12'
        );
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).toHaveBeenCalledTimes(1);

      // Dismiss alert so Case 2 starts clean.
      const dismissBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Dismiss'
      );
      await act(async () => {
        dismissBtn?.onPress?.();
      });
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      });

      // Case 2: unchanged live session at rev 11 gets 409 on stamp because
      // server moved to rev 12 -> must NOT adopt rev 12; records conflict.
      const rev11Live = makeSession({
        id: sessionId,
        name: 'Leg Day',
        revision: 11,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(rev11Live);
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(rev12Live);

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-confirmed-409-11',
          sessionId,
          finishedAt: '2026-12-08T20:26:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":12'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);

      // Case 3: unchanged live session at rev 11 with server at rev 11 finishes normally.
      mockUpdateWorkout.mockResolvedValueOnce({
        ...rev11Live,
        revision: 12,
        finished_at: '2026-12-08T20:27:00.000Z',
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-confirmed-ok-11',
          sessionId,
          finishedAt: '2026-12-08T20:27:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'live-confirmed-ok-11'
        );
      });
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('retries retryable allowDetachedSync live stops on reconnect and skips if a different workout run started', async () => {
    const sessionId = 'live-stop-auto-retry';
    const liveSession = makeSession({
      id: sessionId,
      revision: 3,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(liveSession);
      getStore().completeSet('101', '2026-12-08T20:30:00.000Z');
    });

    mockCheckServerConnection.mockResolvedValue(true);
    mockUpdateWorkout
      .mockRejectedValueOnce(new Error('transient save failure'))
      .mockResolvedValueOnce({ ...liveSession, revision: 4 })
      .mockResolvedValueOnce({
        ...liveSession,
        revision: 5,
        finished_at: '2026-12-08T20:31:00.000Z',
      });

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-auto-retry-stop-1',
        sessionId,
        finishedAt: '2026-12-08T20:31:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(getStore().sessionId).toBe(sessionId);
    expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

    // Reconnect retries automatically without re-firing onWorkoutStop.
    view.rerender({ connected: true });
    await waitFor(() => {
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'live-auto-retry-stop-1'
      );
    });

    // Case 2: if a different workout run replaces the session before retry,
    // reconnect must NOT finish the newer run.
    const secondRunSessionId = 'live-stop-replaced-run';
    const firstRun = makeSession({
      id: secondRunSessionId,
      revision: 2,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(firstRun);
      getStore().completeSet('101', '2026-12-08T20:32:00.000Z');
    });
    mockUpdateWorkout.mockClear();
    mockAckDetachedWorkoutEvent.mockClear();
    mockUpdateWorkout.mockRejectedValueOnce(new Error('transient fail run 1'));

    view.rerender({ connected: false });
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-run-1',
        sessionId: secondRunSessionId,
        finishedAt: '2026-12-08T20:33:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    // Replace with a brand-new run of the same sessionId (different startedAt).
    act(() => {
      getStore().clearWorkout();
      getStore().startWorkout({ ...firstRun, revision: 3 });
      useActiveWorkoutStore.setState({ startedAt: Date.now() + 60_000 });
    });
    mockUpdateWorkout.mockClear();
    view.rerender({ connected: true });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getStore().sessionId).toBe(secondRunSessionId);
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    view.unmount();
  });

  it('pins a newly saved live settlement before pruning so 128 older pinned acks cannot drop it', async () => {
    const sessionId = 'live-pin-128-cap';
    const revChainKey = `sparky.watchDetachedRevChain.${OWNER}`;
    const serverOpen = makeSession({
      id: sessionId,
      revision: 2,
      finished_at: null,
    });
    serverOpen.exercises[0].sets[0].completed_at = null;
    mockGetWorkout.mockResolvedValue(serverOpen);

    // Seed 128 older settled IDs pinned by failing native acks on this session.
    const olderIds = Array.from({ length: 128 }, (_, i) => `old-pinned-u-${i}`);
    await AsyncStorage.setItem(
      revChainKey,
      JSON.stringify([
        [sessionId, { provenSteps: [1], settledOpIds: olderIds }],
      ])
    );
    mockAckDetachedWorkoutEvent.mockRejectedValue(
      new Error('native ack temporarily failing')
    );

    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));

      // Redeliver all 128 older settled undos so every one is pinned in
      // pendingNativeAcksRef (all 128 acks fail).
      await act(async () => {
        for (const id of olderIds) {
          fire('onSetUncompleted', {
            clientId: id,
            sessionId,
            setId: '101',
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        }
      });
      await waitFor(() => {
        expect(
          mockAckDetachedWorkoutEvent.mock.calls.length
        ).toBeGreaterThanOrEqual(128);
      });

      // Now open the workout live, complete set 101, and save a 129th live undo
      // whose native ack also fails: it must be pinned BEFORE recordSettledOpIds
      // prunes so its ID survives in watchDetachedRevChain.
      act(() => {
        getStore().startWorkout(
          makeSession({ id: sessionId, revision: 3, finished_at: null })
        );
        getStore().completeSet('101', '2026-12-08T20:40:00.000Z');
      });
      mockUpdateWorkout.mockResolvedValueOnce({
        ...serverOpen,
        revision: 4,
      });

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'live-129th-undo',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(await AsyncStorage.getItem(revChainKey)).toContain(
          'live-129th-undo'
        );
      });

      // Restart with user re-completing set 101: redelivered 129th undo must
      // still be suppressed by its persisted settlement record.
      view.unmount();
      mockUpdateWorkout.mockClear();
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
      act(() => {
        getStore().completeSet('101', '2026-12-08T20:41:00.000Z');
      });

      renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'live-129th-undo',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setUncompleted',
          OWNER,
          'live-129th-undo'
        );
      });
      expect(getStore().completedSetIds['101']).toBeDefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
    }
  });

  it('allows guarded live finish at reviewed server revision when live cache is stale and preserves fetched revision when local revision is missing', async () => {
    const sessionId = 'live-stale-cache-reviewed-rev';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);

    try {
      // Live store stays at rev 11 while server moved to rev 12.
      const rev11Local = makeSession({
        id: sessionId,
        name: 'Push Day',
        revision: 11,
        finished_at: null,
      });
      const rev12Server = makeSession({
        id: sessionId,
        name: 'Push Day',
        revision: 12,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(rev11Local);
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(rev12Server);

      const view = renderHook(() => useWatchWorkoutBridge(true, true));

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-stale-11',
          sessionId,
          finishedAt: '2026-12-08T21:00:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      expect(await AsyncStorage.getItem(conflictsKey)).toContain(
        '"latestServerRevision":12'
      );
      // Live store still caches rev 11.
      expect(getStore().session?.revision).toBe(11);

      // Tapping Finish Workout sends reviewed rev 12: pre-check verifies server
      // is still at rev 12 and stamps guarded finish with revision 12 instead
      // of looping back to rev 11.
      mockGetWorkout.mockResolvedValueOnce(rev12Server);
      mockUpdateWorkout.mockResolvedValueOnce({
        ...rev12Server,
        revision: 13,
        finished_at: '2026-12-08T21:00:00.000Z',
      });
      const finishBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(async () => {
        expect(getStore().sessionId).toBeNull();
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({
        revision: 12,
      });

      // Case 2: missing local revision must preserve the fetched server
      // snapshot's revision (12) rather than replacing it with the revisionless
      // live snapshot.
      const missingRevLocal = makeSession({
        id: 'live-missing-rev-session',
        name: 'Pull Day',
        finished_at: null,
      });
      delete missingRevLocal.revision;
      const rev12Fetched = makeSession({
        id: 'live-missing-rev-session',
        name: 'Pull Day',
        revision: 12,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(missingRevLocal);
      });
      mockGetWorkout.mockResolvedValueOnce(rev12Fetched);
      mockUpdateWorkout.mockClear();

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-missing-rev-stop',
          sessionId: 'live-missing-rev-session',
          finishedAt: '2026-12-08T21:05:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":12'
        );
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('withholds finish and records conflict when a numbered confirmed stop receives a session without revision', async () => {
    const sessionId = 'detached-numbered-missing-rev';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const revisionlessServer = makeSession({
      id: sessionId,
      name: 'Mobility',
      finished_at: null,
    });
    delete revisionlessServer.revision;
    mockGetWorkout.mockResolvedValue(revisionlessServer);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'numbered-stop-missing-server-rev',
          sessionId,
          finishedAt: '2026-12-08T21:10:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":null'
        );
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).toHaveBeenCalledTimes(1);
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('does not save, stamp, or clear a replacement run started while flushHeartRate is awaited during live retry', async () => {
    jest.useFakeTimers();
    try {
      const sessionId = 'live-stop-mid-hr-replacement';
      const run1Session = makeSession({
        id: sessionId,
        revision: 4,
        finished_at: null,
      });
      const run1StartedAt = Date.parse('2026-12-08T21:10:00.000Z');
      const run2StartedAt = Date.parse('2026-12-08T21:20:00.000Z');
      act(() => {
        getStore().startWorkout(run1Session);
        useActiveWorkoutStore.setState({ startedAt: run1StartedAt });
        getStore().completeSet('101', '2026-12-08T21:15:00.000Z');
      });

      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockRejectedValueOnce(new Error('transient save fail'));

      const view = renderHook(() => useWatchWorkoutBridge(true, false));

      // Let initial restore settle before firing stop.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-stop-run1-mid-hr',
          sessionId,
          finishedAt: '2026-12-08T21:16:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Gate attachTelemetry inside finishLiveWorkoutFromWatch's flushHeartRate
      // during the scheduled retry so we can swap to run 2 mid-await.
      mockUpdateWorkout.mockClear();
      let releaseTelemetry!: () => void;
      const telemetryGate = new Promise<void>((resolve) => {
        releaseTelemetry = resolve;
      });
      let attachStarted = false;
      mockAttachTelemetry.mockImplementation(async () => {
        attachStarted = true;
        await telemetryGate;
      });

      act(() => {
        fire('onHeartRateBatch', {
          clientId: 'hr-batch-mid-retry-2',
          sessionId,
          exerciseEntryId: 'ex-uuid-1',
          samples: [
            { t: '2026-12-08T21:15:00.000Z', bpm: 140 },
            { t: '2026-12-08T21:15:30.000Z', bpm: 145 },
          ],
        });
      });

      // Fire scheduled retry timer -> flushPendingLiveStops -> finishLiveWorkoutFromWatch -> flushHeartRate.
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(attachStarted).toBe(true);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Replace with a brand-new run of the same sessionId while flushHeartRate is awaiting.
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout({ ...run1Session, revision: 5 });
        useActiveWorkoutStore.setState({ startedAt: run2StartedAt });
        getStore().completeSet('101', '2026-12-08T21:20:00.000Z');
      });

      await act(async () => {
        releaseTelemetry();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().startedAt).toBe(run2StartedAt);
      view.unmount();
    } finally {
      mockAttachTelemetry.mockResolvedValue(undefined);
      jest.useRealTimers();
    }
  });

  it('does not block detached set sync on conflict-key read failure and gates conflict writes until conflict restore succeeds', async () => {
    const setSessionId = 'detached-set-during-conflict-read-fail';
    const stopSessionId = 'detached-stop-during-conflict-read-fail';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const existingConflict = {
      opId: 'existing-unread-stop',
      ownerId: OWNER,
      sessionId: 'other-unread-session',
      payload: {
        sessionId: 'other-unread-session',
        finishedAt: '2026-12-08T20:00:00.000Z',
        expectedRevision: 3,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      },
      latestServerName: 'Unread Workout',
      latestServerRevision: 4,
      latestCompletedSets: 1,
      latestTotalSets: 2,
      latestFinishedAt: null,
      detectedAt: 1000,
    };
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([existingConflict])
    );

    const setSession = makeSession({
      id: setSessionId,
      revision: 1,
      finished_at: null,
    });
    setSession.exercises[0].sets[0].completed_at = null;
    const stopSession = makeSession({
      id: stopSessionId,
      revision: 9,
      finished_at: null,
    });
    mockGetWorkout.mockImplementation(async (id: string) =>
      id === setSessionId ? setSession : stopSession
    );
    mockUpdateWorkout.mockResolvedValue({ ...setSession, revision: 2 });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const origGetItem = getItemMock.getMockImplementation();
    let failConflictRead = true;
    getItemMock.mockImplementation(async (key: string) => {
      if (failConflictRead && key === conflictsKey) {
        throw new Error('conflict key unreadable');
      }
      return origGetItem ? origGetItem(key) : null;
    });

    try {
      const view = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      // Unrelated detached set sync still restores and flushes despite conflict read failure.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-while-conflict-unreadable',
          sessionId: setSessionId,
          setId: '101',
          reps: 10,
          weightKg: 60,
          completedAt: '2026-12-08T21:25:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'setCompleted',
          OWNER,
          'set-while-conflict-unreadable'
        );
      });

      // A confirmed stop mismatch must NOT overwrite the unread conflict key
      // while conflict restore is still failing.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-while-conflict-unreadable',
          sessionId: stopSessionId,
          finishedAt: '2026-12-08T21:26:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(alertSpy).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'stop-while-conflict-unreadable'
      );

      // Conflict storage recovers on reconnect -> existing unread conflict is
      // preserved alongside the newly persisted conflict, then native acks.
      failConflictRead = false;
      view.rerender({ connected: true });

      await waitFor(async () => {
        const stored = await AsyncStorage.getItem(conflictsKey);
        expect(stored).toContain('other-unread-session');
        expect(stored).toContain(stopSessionId);
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-while-conflict-unreadable'
        );
      });
      view.unmount();
    } finally {
      alertSpy.mockRestore();
      getItemMock.mockImplementation(origGetItem);
    }
  });

  it('shows informational wording without Finish Workout for already-finished conflicts and keeps newer conflicts on stale dismiss', async () => {
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const finishedSessionId = 'conflict-already-finished';
    const supersededSessionId = 'conflict-superseded-dismiss';
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'finished-stop-1',
          ownerId: OWNER,
          sessionId: finishedSessionId,
          payload: {
            sessionId: finishedSessionId,
            finishedAt: '2026-12-08T21:30:00.000Z',
            expectedRevision: 8,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Core Circuit',
          latestServerRevision: 9,
          latestCompletedSets: 2,
          latestTotalSets: 2,
          latestFinishedAt: '2026-12-08T21:29:00.000Z',
          detectedAt: 1000,
        },
        {
          opId: 'stale-stop-12',
          ownerId: OWNER,
          sessionId: supersededSessionId,
          payload: {
            sessionId: supersededSessionId,
            finishedAt: '2026-12-08T21:31:00.000Z',
            expectedRevision: 11,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Full Body',
          latestServerRevision: 12,
          latestCompletedSets: 1,
          latestTotalSets: 2,
          latestFinishedAt: null,
          detectedAt: 1001,
        },
      ])
    );

    const rev13Server = makeSession({
      id: supersededSessionId,
      name: 'Full Body',
      revision: 13,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev13Server);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));

      // First alert: already-finished conflict uses informational copy, no Finish Workout.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishedMsg = alertSpy.mock.calls[0][1] ?? '';
      const finishedButtons = alertSpy.mock.calls[0][2] ?? [];
      expect(finishedMsg).toContain('was already finished on another device');
      expect(finishedMsg).not.toContain('Finish this workout anyway?');
      expect(
        finishedButtons.find((b) => b.text === 'Finish Workout')
      ).toBeUndefined();

      // Dismiss first alert -> second alert opens for rev 12.
      await act(async () => {
        finishedButtons.find((b) => b.text === 'Dismiss')?.onPress?.();
      });
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(alertSpy.mock.calls[1][1]).toContain('revision 12');

      // While rev-12 alert is still open, another stop persists a rev-13 conflict
      // for the same session.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'newer-stop-13',
          sessionId: supersededSessionId,
          finishedAt: '2026-12-08T21:32:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":13'
        );
      });

      // Tapping Dismiss on the stale rev-12 alert must NOT delete rev 13 and
      // must present rev 13 next.
      const staleButtons = alertSpy.mock.calls[1][2] ?? [];
      await act(async () => {
        staleButtons.find((b) => b.text === 'Dismiss')?.onPress?.();
      });
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(3);
      });
      expect(alertSpy.mock.calls[2][1]).toContain('revision 13');
      expect(await AsyncStorage.getItem(conflictsKey)).toContain(
        '"latestServerRevision":13'
      );
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('queues a run-bound retry reusing the same reviewed baseline when live conflict confirmation fails transiently', async () => {
    const sessionId = 'live-confirm-retryable-path';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const rev12Live = makeSession({
      id: sessionId,
      name: 'Back & Biceps',
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Live);
    });
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'live-confirm-op-12',
          ownerId: OWNER,
          sessionId,
          payload: {
            sessionId,
            finishedAt: '2026-12-08T21:40:00.000Z',
            expectedRevision: 11,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Back & Biceps',
          latestServerRevision: 12,
          latestCompletedSets: 1,
          latestTotalSets: 2,
          latestFinishedAt: null,
          detectedAt: 2000,
        },
      ])
    );

    mockCheckServerConnection.mockResolvedValue(true);
    mockUpdateWorkout
      .mockRejectedValueOnce(new Error('temporary stamp failure'))
      .mockResolvedValueOnce({
        ...rev12Live,
        revision: 13,
        finished_at: '2026-12-08T21:40:00.000Z',
      });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
      });

      // Transient stamp failure keeps workout open and preserves rev-12 review.
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(await AsyncStorage.getItem(conflictsKey)).toContain(
        '"latestServerRevision":12'
      );

      // Reconnecting retries bound to the same run and exact rev 12 baseline.
      view.rerender({ connected: true });
      await waitFor(async () => {
        expect(getStore().sessionId).toBeNull();
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({
        revision: 12,
      });
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('defers native ack on buffered restore for confirmed stops until conflict persists', async () => {
    const sessionId = 'buffered-confirmed-stop-ack-order';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const opsKey = `sparky.watchDetachedWorkoutOps.${OWNER}`;
    const rev12Server = makeSession({
      id: sessionId,
      name: 'Shoulders',
      revision: 12,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev12Server);

    let releaseRestore!: (v: string | null) => void;
    const restoreGate = new Promise<string | null>((resolve) => {
      releaseRestore = resolve;
    });
    deferTelemetryRead(restoreGate);

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const origSetItem = setItemMock.getMockImplementation();
    let failConflictOnce = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failConflictOnce && key === conflictsKey) {
        failConflictOnce = false;
        throw new Error('conflict disk full');
      }
      return origSetItem?.(key, value);
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      // Fire confirmed stop while restore is still gated -> buffered path.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'buffered-confirmed-stop-11',
          sessionId,
          finishedAt: '2026-12-08T21:45:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      // Release restore: queue persists, flush hits rev-12 conflict, conflict
      // save fails -> native event must NOT be acknowledged yet.
      await act(async () => {
        releaseRestore(null);
      });
      await waitFor(async () => {
        expect(failConflictOnce).toBe(false);
        expect(await AsyncStorage.getItem(opsKey)).toContain(
          'buffered-confirmed-stop-11'
        );
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Reconnect retries -> conflict persists -> native event is now acknowledged.
      view.rerender({ connected: true });
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          '"latestServerRevision":12'
        );
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'buffered-confirmed-stop-11'
        );
      });
      view.unmount();
    } finally {
      alertSpy.mockRestore();
      setItemMock.mockImplementation(origSetItem);
    }
  });

  it('persists revisionless 409 refusal before retaining a confirmed stop so restart never issues another unguarded finish PUT', async () => {
    const sessionId = 'detached-revisionless-confirmed-restart';
    const opsKey = `sparky.watchDetachedWorkoutOps.${OWNER}`;
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const revisionlessSession = makeSession({
      id: sessionId,
      name: 'Legacy Workout',
      finished_at: null,
    });
    delete revisionlessSession.revision;

    // Attempt 0 GET succeeds -> unguarded PUT returns 409 -> attempt 1 GET fails transiently.
    mockGetWorkout
      .mockResolvedValueOnce(revisionlessSession)
      .mockRejectedValueOnce(new Error('transient follow-up GET failure'))
      .mockResolvedValue(revisionlessSession);
    mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const firstView = renderHook(() => useWatchWorkoutBridge(true, false));

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'revless-confirmed-stop-1',
          sessionId,
          finishedAt: '2026-12-08T21:50:00.000Z',
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(async () => {
        const storedOps = await AsyncStorage.getItem(opsKey);
        expect(storedOps).toContain('revless-confirmed-stop-1');
        expect(storedOps).toContain('"revisionlessConflict":true');
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Simulate app restart: restored stop must NOT issue a second unguarded
      // finish PUT and must instead surface a fresh review conflict.
      firstView.unmount();
      mockUpdateWorkout.mockClear();

      const restartedView = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toContain(
          'revless-confirmed-stop-1'
        );
        expect(await AsyncStorage.getItem(opsKey)).toBeNull();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).toHaveBeenCalledTimes(1);
      restartedView.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('recovers detached review-to-retry transfer across restarts without re-offering a consumed review', async () => {
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const opsKey = `sparky.watchDetachedWorkoutOps.${OWNER}`;

    // Case A: process crashed after persisting the linked retry op but before
    // removing the old conflict record from conflictsKey.
    const crashSessionId = 'transfer-crash-between-writes';
    const rev12Crash = makeSession({
      id: crashSessionId,
      name: 'Arms',
      revision: 12,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev12Crash);
    mockUpdateWorkout.mockResolvedValue({
      ...rev12Crash,
      revision: 13,
      finished_at: '2026-12-08T22:00:00.000Z',
    });

    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'crash-stop-1',
          ownerId: OWNER,
          sessionId: crashSessionId,
          payload: {
            sessionId: crashSessionId,
            finishedAt: '2026-12-08T22:00:00.000Z',
            expectedRevision: 11,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Arms',
          latestServerRevision: 12,
          latestCompletedSets: 1,
          latestTotalSets: 1,
          latestFinishedAt: null,
          detectedAt: 5000,
        },
      ])
    );
    await AsyncStorage.setItem(
      opsKey,
      JSON.stringify([
        {
          kind: 'stop',
          opId: 'crash-stop-1:retry:12:5001',
          ownerId: OWNER,
          sessionId: crashSessionId,
          payload: {
            sessionId: crashSessionId,
            finishedAt: '2026-12-08T22:00:00.000Z',
            expectedRevision: 12,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          consumedConflictId: 'crash-stop-1@5000',
        },
      ])
    );

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    const origRemoveItem = removeItemMock.getMockImplementation();

    try {
      const viewA = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(async () => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
        expect(await AsyncStorage.getItem(opsKey)).toBeNull();
      });
      // Old consumed review was never offered again.
      expect(alertSpy).not.toHaveBeenCalled();
      viewA.unmount();

      // Case B: conflict removal write fails during Finish Workout tap, retry
      // finishes the workout, and app restarts -> rev-chain marker suppresses
      // the stale conflict record and cleans it up without re-offering.
      const failRemoveSessionId = 'transfer-remove-fails-then-restart';
      const rev15Server = makeSession({
        id: failRemoveSessionId,
        name: 'Legs',
        revision: 15,
        finished_at: null,
      });
      mockGetWorkout.mockResolvedValue(rev15Server);
      mockUpdateWorkout.mockClear();
      mockUpdateWorkout.mockResolvedValue({
        ...rev15Server,
        revision: 16,
        finished_at: '2026-12-08T22:10:00.000Z',
      });

      await AsyncStorage.setItem(
        conflictsKey,
        JSON.stringify([
          {
            opId: 'remove-fail-stop-1',
            ownerId: OWNER,
            sessionId: failRemoveSessionId,
            payload: {
              sessionId: failRemoveSessionId,
              finishedAt: '2026-12-08T22:10:00.000Z',
              expectedRevision: 14,
              conflictRetryConfirmed: true,
              ownerId: OWNER,
              allowDetachedSync: true,
            },
            latestServerName: 'Legs',
            latestServerRevision: 15,
            latestCompletedSets: 1,
            latestTotalSets: 1,
            latestFinishedAt: null,
            detectedAt: 6000,
          },
        ])
      );

      let failConflictRemoveOnce = true;
      removeItemMock.mockImplementation(async (key: string) => {
        if (failConflictRemoveOnce && key === conflictsKey) {
          failConflictRemoveOnce = false;
          throw new Error('conflict removal failed');
        }
        return origRemoveItem?.(key);
      });

      const viewB = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });

      const finishBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(async () => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(await AsyncStorage.getItem(opsKey)).toBeNull();
      });
      // Stale conflict record is still on disk because removeItem failed once.
      expect(await AsyncStorage.getItem(conflictsKey)).toContain(
        'remove-fail-stop-1'
      );

      // Restart: consumed marker suppresses the stale conflict and deletes it.
      viewB.unmount();
      alertSpy.mockClear();
      const viewBRestart = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(async () => {
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      });
      expect(alertSpy).not.toHaveBeenCalled();
      viewBRestart.unmount();
    } finally {
      alertSpy.mockRestore();
      removeItemMock.mockImplementation(origRemoveItem);
    }
  });

  it('requires fresh review when a revisionless alert hits a newly numbered revision and ignores malformed cached conflicts', async () => {
    const sessionId = 'revless-alert-newly-numbered';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        // Malformed record (`latestFinishedAt: false`) must be ignored on restore.
        {
          opId: 'bad-conflict-1',
          ownerId: OWNER,
          sessionId: 'bad-conflict-session',
          payload: { sessionId: 'bad-conflict-session' },
          latestServerName: 'Corrupt',
          latestServerRevision: 1,
          latestCompletedSets: 0,
          latestTotalSets: 1,
          latestFinishedAt: false,
          detectedAt: 1000,
        },
        // Valid revisionless unfinished conflict.
        {
          opId: 'revless-review-1',
          ownerId: OWNER,
          sessionId,
          payload: {
            sessionId,
            finishedAt: '2026-12-08T22:20:00.000Z',
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Core',
          latestServerRevision: null,
          latestCompletedSets: 1,
          latestTotalSets: 1,
          latestFinishedAt: null,
          detectedAt: 2000,
        },
      ])
    );

    const rev12Server = makeSession({
      id: sessionId,
      name: 'Core',
      revision: 12,
      finished_at: null,
    });
    mockGetWorkout.mockResolvedValue(rev12Server);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      // Malformed record was skipped; valid revisionless conflict was presented.
      expect(alertSpy.mock.calls[0][1]).toContain('Core');
      const finishBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn).toBeDefined();

      // Confirming a revisionless review when server now returns rev 12 must NOT
      // pin and finish rev 12; it must withhold PUT and show rev 12 for review.
      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy.mock.calls[1][1]).toContain('revision 12');
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('verifies stale-cache live undo replays against server and does not clear a replacement completion made during GET', async () => {
    const sessionId = 'live-undo-stale-cache-and-replacement';
    const rev4Local = makeSession({
      id: sessionId,
      revision: 4,
      finished_at: null,
    });
    const rev5Server = makeSession({
      id: sessionId,
      revision: 5,
      finished_at: null,
    });

    // Case 1: local cache is at rev 4 while replay has putBaseRevision 5 and
    // server is still at rev 5 with no receipt -> must verify server and apply.
    act(() => {
      getStore().startWorkout(rev4Local);
      getStore().completeSet('101', '2026-12-08T22:30:00.000Z');
    });
    mockGetWorkout.mockResolvedValueOnce(rev5Server);
    mockUpdateWorkout.mockResolvedValueOnce({ ...rev5Server, revision: 6 });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-stale-cache-undo-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledWith(sessionId, expect.anything());
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    expect(getStore().completedSetIds['101']).toBeUndefined();

    // Case 2: set is uncompleted and re-completed while GET is pending ->
    // replay must NOT clear the replacement completion.
    const initialCompletedAt = Date.parse('2026-12-08T22:31:00.000Z');
    const replacementCompletedAt = Date.parse('2026-12-08T22:32:00.000Z');
    act(() => {
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': initialCompletedAt },
      });
    });
    mockUpdateWorkout.mockClear();
    let releaseGet!: (s: PresetSessionResponse) => void;
    mockGetWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseGet = resolve;
        })
    );

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-replaced-completion-undo',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    // Replace completion while GET is still in flight.
    act(() => {
      getStore().uncompleteSet('101');
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': replacementCompletedAt },
      });
    });

    await act(async () => {
      releaseGet(rev5Server);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getStore().completedSetIds['101']).toBe(replacementCompletedAt);
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    view.unmount();
  });

  it('carries post-save revision from confirmed live dirty save into stamp retry and protects newer run retry from stale not_live cleanup', async () => {
    const sessionId = 'live-dirty-save-carries-rev-13';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const rev12Live = makeSession({
      id: sessionId,
      name: 'Chest',
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Live);
      getStore().completeSet('101', '2026-12-08T22:40:00.000Z');
    });
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'live-dirty-confirm-12',
          ownerId: OWNER,
          sessionId,
          payload: {
            sessionId,
            finishedAt: '2026-12-08T22:41:00.000Z',
            expectedRevision: 11,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Chest',
          latestServerRevision: 12,
          latestCompletedSets: 1,
          latestTotalSets: 1,
          latestFinishedAt: null,
          detectedAt: 3000,
        },
      ])
    );

    mockCheckServerConnection.mockResolvedValue(true);
    // Call 1: dirty save commits rev 12 -> 13.
    // Call 2: finish stamp at rev 13 fails transiently.
    // Call 3 (on reconnect): stamp retries with carried rev 13 (no false conflict) and succeeds.
    mockUpdateWorkout
      .mockResolvedValueOnce({ ...rev12Live, revision: 13 })
      .mockRejectedValueOnce(new Error('transient stamp outage'))
      .mockResolvedValueOnce({
        ...rev12Live,
        revision: 14,
        finished_at: '2026-12-08T22:41:00.000Z',
      });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(
        ({ connected }: { connected: boolean }) =>
          useWatchWorkoutBridge(true, connected),
        { initialProps: { connected: false } }
      );

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      });
      expect(getStore().session?.revision).toBe(13);

      // Reconnect must stamp at carried rev 13 without raising a false rev-13 conflict.
      view.rerender({ connected: true });
      await waitFor(async () => {
        expect(getStore().sessionId).toBeNull();
        expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({
        revision: 12,
      });
      expect(mockUpdateWorkout.mock.calls[2][1]).toMatchObject({
        revision: 13,
      });
      expect(alertSpy).toHaveBeenCalledTimes(1);
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('guards confirmed live dirty save with the reviewed revision even when offlineBaseRevision is null and uses neutral conflict copy', async () => {
    const sessionId = 'live-dirty-save-guarded-409';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const rev12Live = makeSession({
      id: sessionId,
      name: 'Shoulders',
      revision: 12,
      finished_at: null,
    });
    const rev13Server = makeSession({
      id: sessionId,
      name: 'Shoulders',
      revision: 13,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Live);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'live-dirty-409-op',
          ownerId: OWNER,
          sessionId,
          payload: {
            sessionId,
            finishedAt: '2026-12-08T22:50:00.000Z',
            expectedRevision: 11,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Shoulders',
          latestServerRevision: 12,
          latestCompletedSets: 1,
          latestTotalSets: 1,
          latestFinishedAt: null,
          detectedAt: 4000,
        },
      ])
    );

    mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));
    mockGetWorkout.mockResolvedValueOnce(rev13Server);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const initialMsg = alertSpy.mock.calls[0][1] ?? '';
      expect(initialMsg).toContain(
        'changed since the watch tried to finish it'
      );
      expect(initialMsg).not.toContain('another device');

      const finishBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({
        revision: 12,
      });
      expect(alertSpy.mock.calls[1][1]).toContain('revision 13');
      expect(getStore().sessionId).toBe(sessionId);
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('guards replayed live undo PUT with GET-verified revision, reconciles 409 without clearing newer completion, and retries after transient GET failure', async () => {
    const sessionId = 'live-undo-guarded-and-retry';
    const rev5Session = makeSession({
      id: sessionId,
      revision: 5,
      finished_at: null,
    });
    const rev6Session = makeSession({
      id: sessionId,
      revision: 6,
      finished_at: null,
    });

    // Case 1: transient GET failure schedules retry; reconnect applies guarded PUT with rev 5.
    act(() => {
      getStore().startWorkout(rev5Session);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    mockGetWorkout
      .mockRejectedValueOnce(new Error('transient GET outage'))
      .mockResolvedValueOnce(rev5Session);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev5Session,
      revision: 6,
      exercises: [
        {
          ...rev5Session.exercises[0],
          sets: [{ ...rev5Session.exercises[0].sets[0], completed_at: null }],
        },
      ],
    });

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-undo-get-retry-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(getStore().completedSetIds['101']).toBeDefined();
    expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

    // Reconnect retries automatically without a new watch event.
    view.rerender({ connected: true });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-undo-get-retry-5'
      );
    });
    expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({ revision: 5 });
    expect(getStore().completedSetIds['101']).toBeUndefined();

    // Case 2: GET verifies rev 5, another device saves rev 6 before PUT ->
    // guarded PUT returns 409, reconciles against rev 6 without clearing set 101.
    act(() => {
      getStore().startWorkout(rev5Session);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    mockGetWorkout.mockClear();
    mockUpdateWorkout.mockClear();
    mockAckDetachedWorkoutEvent.mockClear();
    mockGetWorkout
      .mockResolvedValueOnce(rev5Session)
      .mockResolvedValueOnce(rev6Session);
    mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-undo-put-409-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-undo-put-409-5'
      );
    });
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({ revision: 5 });
    expect(getStore().completedSetIds['101']).toBeDefined();
    view.unmount();
  });

  it('re-presents the restored review immediately when Dismiss persistence fails', async () => {
    const sessionId = 'dismiss-failure-reopen';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'dismiss-fail-op',
          ownerId: OWNER,
          sessionId,
          payload: {
            sessionId,
            finishedAt: '2026-12-08T22:55:00.000Z',
            expectedRevision: 6,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Full Body',
          latestServerRevision: 7,
          latestCompletedSets: 1,
          latestTotalSets: 1,
          latestFinishedAt: null,
          detectedAt: 7000,
        },
      ])
    );

    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    const origRemoveItem = removeItemMock.getMockImplementation();
    let failOnce = true;
    removeItemMock.mockImplementation(async (key: string) => {
      if (failOnce && key === conflictsKey) {
        failOnce = false;
        throw new Error('storage error on dismiss');
      }
      return origRemoveItem?.(key);
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });

      const dismissBtn = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Dismiss'
      );
      await act(async () => {
        dismissBtn?.onPress?.();
      });

      // Failed dismiss restores conflict and immediately re-presents it.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(alertSpy.mock.calls[1][1]).toContain('revision 7');
      view.unmount();
    } finally {
      alertSpy.mockRestore();
      removeItemMock.mockImplementation(origRemoveItem);
    }
  });

  it('fences in-flight stop-conflict writes for a deleted server config without affecting other configs', async () => {
    const sessionId = 'delete-config-fences-conflict-write';
    const conflictsKeyA = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const conflictsKeyB = 'sparky.watchDetachedStopConflicts.config-b';
    const rev12Server = makeSession({
      id: sessionId,
      name: 'Deleted Config Workout',
      revision: 12,
      finished_at: null,
    });

    let releaseGet!: (s: PresetSessionResponse) => void;
    let getStarted = false;
    mockGetWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          getStarted = true;
          releaseGet = resolve;
        })
    );

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-before-config-delete',
          sessionId,
          finishedAt: '2026-12-08T23:00:00.000Z',
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(getStarted).toBe(true);
      });

      // Delete OWNER config BEFORE notifyIdentityChanged runs while GET is in flight.
      await deleteWatchTelemetryForConfig(OWNER);

      // Config B remains unaffected by OWNER's deletion fence.
      const genB = getWatchDetachedStorageGeneration('config-b');
      expect(
        await writeWatchDetachedStorage(
          'stopConflicts',
          'config-b',
          genB,
          '[{"b":1}]'
        )
      ).toBe(true);
      expect(await AsyncStorage.getItem(conflictsKeyB)).toBe('[{"b":1}]');

      // Now the stale GET for deleted OWNER returns a conflict; fenced write
      // must NOT recreate OWNER's conflict key on disk.
      await act(async () => {
        releaseGet(rev12Server);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(await AsyncStorage.getItem(conflictsKeyA)).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('fails closed when live undo verification returns no revision and builds guarded undo body from server session without overwriting server fields', async () => {
    const sessionId = 'live-undo-server-body-and-no-rev';
    const localStale = makeSession({
      id: sessionId,
      name: 'Old Local Name',
      revision: 4,
      finished_at: null,
    });
    const serverNoRev = makeSession({
      id: sessionId,
      name: 'Server Renamed',
      finished_at: null,
    });
    delete serverNoRev.revision;

    // Case 1: verification GET returns no revision -> fails closed (no PUT, set stays completed).
    act(() => {
      getStore().startWorkout(localStale);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    mockGetWorkout.mockResolvedValueOnce(serverNoRev);

    const view = renderHook(() => useWatchWorkoutBridge(true, false));
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-undo-no-rev-fail-closed',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    expect(getStore().completedSetIds['101']).toBeDefined();
    expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();
    view.unmount();

    // Case 2: server has rev 5 with newer name & weight 75 while phone has
    // stale name + local unsaved weight 80 -> guarded undo body comes from
    // serverSession (omits phone's stale name and unsaved weight 80).
    const view2 = renderHook(() => useWatchWorkoutBridge(true, false));
    const serverRev5 = makeSession({
      id: sessionId,
      name: 'Server Renamed',
      revision: 5,
      finished_at: null,
    });
    serverRev5.exercises[0].sets[0].weight = 75;
    serverRev5.exercises[0].sets[0].completed_at = '2026-12-08T23:05:00.000Z';
    act(() => {
      getStore().updateSetField('101', { weight: 80 });
    });
    mockGetWorkout.mockResolvedValueOnce(serverRev5);
    mockUpdateWorkout.mockResolvedValueOnce({
      ...serverRev5,
      revision: 6,
      exercises: [
        {
          ...serverRev5.exercises[0],
          sets: [{ ...serverRev5.exercises[0].sets[0], completed_at: null }],
        },
      ],
    });

    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-undo-server-body-5',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'live-undo-server-body-5'
      );
    });
    const sentBody = mockUpdateWorkout.mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(sentBody.revision).toBe(5);
    expect(sentBody.name).toBeUndefined();
    expect(
      (sentBody.exercises as { sets: { weight: number }[] }[])[0].sets[0].weight
    ).toBe(75);
    expect(getStore().completedSetIds['101']).toBeUndefined();
    // Unsaved phone weight edit stays dirty for separate save.
    expect(getStore().hasUnsavedChanges).toBe(true);
    view2.unmount();
  });

  it('protects edits logged during a guarded dirty live save and refuses overwriting newer reviewed revision with older local edits', async () => {
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);

    try {
      // Case 1: wearer logs another edit while guarded dirty save (rev 12 -> 13)
      // is in flight -> must NOT stamp finished_at or clear the workout.
      const midEditSessionId = 'live-dirty-save-concurrent-edit';
      const rev12Live = makeSession({
        id: midEditSessionId,
        name: 'Upper',
        revision: 12,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(rev12Live);
        getStore().completeSet('101');
        useActiveWorkoutStore.setState({ offlineBaseRevision: null });
      });
      await AsyncStorage.setItem(
        conflictsKey,
        JSON.stringify([
          {
            opId: 'mid-edit-confirm-12',
            ownerId: OWNER,
            sessionId: midEditSessionId,
            payload: {
              sessionId: midEditSessionId,
              finishedAt: '2026-12-08T23:10:00.000Z',
              expectedRevision: 11,
              conflictRetryConfirmed: true,
              ownerId: OWNER,
              allowDetachedSync: true,
            },
            latestServerName: 'Upper',
            latestServerRevision: 12,
            latestCompletedSets: 1,
            latestTotalSets: 1,
            latestFinishedAt: null,
            detectedAt: 8000,
          },
        ])
      );

      let releaseSave!: (s: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            releaseSave = resolve;
          })
      );

      const view1 = renderHook(() => useWatchWorkoutBridge(true, false));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn1 = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn1?.onPress?.();
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });

      // Wearer edits weight while guarded save PUT is in flight.
      act(() => {
        getStore().updateSetField('101', { weight: 85 });
      });
      await act(async () => {
        releaseSave({ ...rev12Live, revision: 13 });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Only the save PUT ran; finish stamp did NOT run and workout stays open.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(midEditSessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
      view1.unmount();

      // Case 2: local unsaved edits are based on rev 11 while reviewed server
      // revision is 12 -> must NOT overwrite rev 12 with stale rev-11 local body.
      alertSpy.mockClear();
      mockUpdateWorkout.mockClear();
      const staleSessionId = 'live-dirty-older-base-refused';
      const rev11Local = makeSession({
        id: staleSessionId,
        name: 'Old Name',
        revision: 11,
        finished_at: null,
      });
      const rev12Server = makeSession({
        id: staleSessionId,
        name: 'Renamed On Server',
        revision: 12,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(rev11Local);
        getStore().completeSet('101');
        useActiveWorkoutStore.setState({ offlineBaseRevision: null });
      });
      await AsyncStorage.setItem(
        conflictsKey,
        JSON.stringify([
          {
            opId: 'older-base-confirm-12',
            ownerId: OWNER,
            sessionId: staleSessionId,
            payload: {
              sessionId: staleSessionId,
              finishedAt: '2026-12-08T23:12:00.000Z',
              expectedRevision: 11,
              conflictRetryConfirmed: true,
              ownerId: OWNER,
              allowDetachedSync: true,
            },
            latestServerName: 'Renamed On Server',
            latestServerRevision: 12,
            latestCompletedSets: 0,
            latestTotalSets: 1,
            latestFinishedAt: null,
            detectedAt: 8001,
          },
        ])
      );
      mockGetWorkout.mockResolvedValueOnce(rev12Server);

      const view2 = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn2 = (alertSpy.mock.calls[0][2] ?? []).find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn2?.onPress?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().sessionId).toBe(staleSessionId);
      expect(getStore().offlineBaseRevision).toBe(11);
      view2.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('does not reopen or act on a review alert after its config was deleted', async () => {
    const sessionId = 'deleted-config-alert-dismiss-blocked';
    const conflictsKey = `sparky.watchDetachedStopConflicts.${OWNER}`;
    await AsyncStorage.setItem(
      conflictsKey,
      JSON.stringify([
        {
          opId: 'deleted-alert-op',
          ownerId: OWNER,
          sessionId,
          payload: {
            sessionId,
            finishedAt: '2026-12-08T23:15:00.000Z',
            expectedRevision: 3,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          },
          latestServerName: 'Deleted Review',
          latestServerRevision: 4,
          latestCompletedSets: 1,
          latestTotalSets: 1,
          latestFinishedAt: null,
          detectedAt: 9000,
        },
      ])
    );

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });

      // Delete config before notifyIdentityChanged while alert is open.
      await deleteWatchTelemetryForConfig(OWNER);

      const buttons = alertSpy.mock.calls[0][2] ?? [];
      await act(async () => {
        buttons.find((b) => b.text === 'Dismiss')?.onPress?.();
        buttons.find((b) => b.text === 'Finish Workout')?.onPress?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Must NOT reopen alert, restore deleted conflict, or call updateWorkout.
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(await AsyncStorage.getItem(conflictsKey)).toBeNull();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('records proven revision step from guarded live undo so a follow-up stop at the pre-undo revision finishes without conflict', async () => {
    const sessionId = 'live-undo-proves-rev-step';
    const revChainKey = `sparky.watchDetachedRevChain.${OWNER}`;
    const rev5Session = makeSession({
      id: sessionId,
      revision: 5,
      finished_at: null,
    });
    rev5Session.exercises[0].sets[0].completed_at = '2026-12-08T23:20:00.000Z';
    const rev6Session = makeSession({
      id: sessionId,
      revision: 6,
      finished_at: null,
    });
    rev6Session.exercises[0].sets[0].completed_at = null;

    act(() => {
      getStore().startWorkout(rev5Session);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    mockGetWorkout.mockResolvedValueOnce(rev5Session);
    mockUpdateWorkout.mockResolvedValueOnce(rev6Session).mockResolvedValueOnce({
      ...rev6Session,
      revision: 7,
      finished_at: '2026-12-08T23:21:00.000Z',
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'live-undo-step-5-to-6',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(async () => {
      expect(await AsyncStorage.getItem(revChainKey)).toContain(
        '"provenSteps":[5]'
      );
      expect(getStore().session?.revision).toBe(6);
    });

    // Follow-up confirmed stop carrying pre-undo expectedRevision 5 resolves
    // through proven step 5 -> 6 and finishes cleanly at revision 6.
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'stop-after-proven-undo-5',
        sessionId,
        finishedAt: '2026-12-08T23:21:00.000Z',
        expectedRevision: 5,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().sessionId).toBeNull();
    });
    expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({ revision: 6 });
    view.unmount();
  });

  it('keeps the live workout open if an edit lands while the finish-stamp PUT is in flight', async () => {
    const sessionId = 'live-stamp-mid-flight-edit';
    const rev8Session = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp!: (s: PresetSessionResponse) => void;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-mid-stamp-edit',
        sessionId,
        finishedAt: '2026-12-08T23:25:00.000Z',
        expectedRevision: 8,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    // Wearer edits a set while the finish-stamp PUT is in flight.
    act(() => {
      getStore().completeSet('101');
    });

    await act(async () => {
      releaseStamp({
        ...rev8Session,
        revision: 9,
        finished_at: '2026-12-08T23:25:00.000Z',
      });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Live workout must stay open so the unsaved edit is not dropped.
    expect(getStore().sessionId).toBe(sessionId);
    expect(getStore().hasUnsavedChanges).toBe(true);
    expect(getStore().session?.finished_at).toBe('2026-12-08T23:25:00.000Z');
    view.unmount();
  });

  it('pins offlineBaseRevision before releasing saveQueue after a guarded dirty save 409 so queued autosave cannot overwrite a remote rename', async () => {
    const sessionId = 'live-dirty-409-pins-autosave';
    const rev12Local = makeSession({
      id: sessionId,
      name: 'Old Name',
      revision: 12,
      finished_at: null,
    });
    const rev13Renamed = makeSession({
      id: sessionId,
      name: 'Renamed Elsewhere',
      revision: 13,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Local);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    let releaseGuardedPut!: () => void;
    let guardedPutStarted = false;
    mockUpdateWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((_resolve, reject) => {
            guardedPutStarted = true;
            releaseGuardedPut = () =>
              reject(new ApiError('Conflict', 409, 'revision mismatch'));
          })
      )
      .mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );
    mockGetWorkout.mockResolvedValue(rev13Renamed);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-409-pin-test',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      // First conflict is raised for unreviewed local edits at rev 12.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      // User confirms Finish Workout -> guarded dirty save starts inside saveQueue.
      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(guardedPutStarted).toBe(true);
      });

      // Ordinary autosave queues behind the guarded save with offlineBaseRevision still null.
      const queuedAutosavePromise = saveActiveWorkoutSession(queryClient);

      // Guarded save receives 409 (another client renamed at rev 13).
      await act(async () => {
        releaseGuardedPut();
      });

      const autosaveOutcome = await queuedAutosavePromise;
      expect(autosaveOutcome).toBe('failed');
      // Both PUTs must have presented revision 12; neither may send an unguarded PUT.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({
        revision: 12,
      });
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({
        revision: 12,
      });
      expect(getStore().offlineBaseRevision).toBe(12);
      // Updated conflict alert reflects the remote rename at revision 13.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(alertSpy.mock.calls[1][1]).toContain('Renamed Elsewhere');
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('does not issue a third PUT over a remote RPE change after a guarded dirty save 409 when a prior autosave echo exists', async () => {
    const sessionId = 'live-dirty-409-remote-rpe-guard';
    const rev11Local = makeSession({
      id: sessionId,
      name: 'Push Day',
      revision: 11,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev11Local);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    const completedAtIso = new Date(
      getStore().completedSetIds['101']!
    ).toISOString();
    const rev12AfterEcho = makeSession({
      id: sessionId,
      name: 'Push Day',
      revision: 12,
      finished_at: null,
    });
    rev12AfterEcho.exercises[0].sets[0].completed_at = completedAtIso;

    // First establish a prior autosave echo at revision 12.
    mockUpdateWorkout.mockResolvedValueOnce(rev12AfterEcho);
    await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe('saved');

    // Make a local edit that keeps sets matching on fields checked by serverSessionMatchesSent.
    act(() => {
      getStore().updateSetField('101', { rpe: 7 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    // Another device updates only RPE at revision 13 (same name/reps/weight/completed_at).
    const rev13RemoteRpe = makeSession({
      id: sessionId,
      name: 'Push Day',
      revision: 13,
      finished_at: null,
    });
    rev13RemoteRpe.exercises[0].sets[0].completed_at = completedAtIso;
    rev13RemoteRpe.exercises[0].sets[0].rpe = 9;

    mockUpdateWorkout.mockClear();
    let releaseGuardedPut!: () => void;
    let guardedPutStarted = false;
    mockUpdateWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((_resolve, reject) => {
            guardedPutStarted = true;
            releaseGuardedPut = () =>
              reject(new ApiError('Conflict', 409, 'revision mismatch'));
          })
      )
      .mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );
    mockGetWorkout.mockResolvedValue(rev13RemoteRpe);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-409-remote-rpe-test',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(guardedPutStarted).toBe(true);
      });

      const queuedAutosavePromise = saveActiveWorkoutSession(queryClient);
      await act(async () => {
        releaseGuardedPut();
      });

      const autosaveOutcome = await queuedAutosavePromise;
      expect(autosaveOutcome).toBe('failed');
      // Only the guarded watch PUT + the queued revision-12 autosave PUT; no third PUT at rev 13.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({
        revision: 12,
      });
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({
        revision: 12,
      });
      expect(getStore().offlineBaseRevision).toBe(12);
      expect(getStore().hasUnsavedChanges).toBe(true);
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('recovers a prior timed-out ordinary autosave that committed rev 9 after a confirmed watch finish hits 409 at rev 8', async () => {
    const sessionId = 'live-timeout-recovery-after-watch-409';
    const rev8Local = makeSession({
      id: sessionId,
      name: 'Push Day',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    const completedAtIso = new Date(
      getStore().completedSetIds['101']!
    ).toISOString();

    // Ordinary autosave commits rev 9 on the server, but its response times out.
    mockUpdateWorkout.mockRejectedValueOnce(
      new TypeError('Network request failed')
    );
    await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe('failed');
    expect(getStore().offlineBaseRevision).toBe(8);
    const timedOutDuration =
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0]?.duration_minutes ?? 20;
    const timedOutEntryTime =
      mockUpdateWorkout.mock.calls[0][1].exercises?.[0]?.entry_time;

    const serverCommittedRev9 = makeSession({
      id: sessionId,
      name: 'Push Day',
      revision: 9,
      finished_at: null,
    });
    serverCommittedRev9.exercises[0].duration_minutes = timedOutDuration;
    if (timedOutEntryTime != null) {
      serverCommittedRev9.exercises[0].entry_time = `${timedOutEntryTime}:00`;
    }
    serverCommittedRev9.exercises[0].sets[0].completed_at = completedAtIso;

    const serverSavedRev10 = makeSession({
      id: sessionId,
      name: 'Push Day',
      revision: 10,
      finished_at: null,
    });
    serverSavedRev10.exercises[0].duration_minutes = timedOutDuration;
    if (timedOutEntryTime != null) {
      serverSavedRev10.exercises[0].entry_time = `${timedOutEntryTime}:00`;
    }
    serverSavedRev10.exercises[0].sets[0].completed_at = completedAtIso;

    mockUpdateWorkout.mockClear();
    mockUpdateWorkout
      // 1. Next ordinary autosave at rev 8 -> 409 -> fetches rev 9 -> recognizes own write.
      .mockRejectedValueOnce(new ApiError('Conflict', 409, 'revision mismatch'))
      // 2. Autosave retries at rev 9 -> succeeds with rev 10.
      .mockResolvedValueOnce(serverSavedRev10);
    mockGetWorkout.mockResolvedValue(serverCommittedRev9);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-after-timeout-rev8',
          sessionId,
          finishedAt: '2026-12-09T09:06:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      // Confirmed watch finish reconciles prior uncertain attempt via pre-PUT GET,
      // sees unreceipted rev 9, pins conflict state, and re-opens conflict review without sending a redundant PUT.
      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Next ordinary autosave still recovers its own committed rev-9 write and retries at rev 9.
      const outcome = await act(async () =>
        saveActiveWorkoutSession(queryClient)
      );
      expect(outcome).toBe('saved');
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({ revision: 8 });
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({ revision: 9 });
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().offlineBaseRevision).toBeNull();
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('preserves explicit manual 0 and untimed positive calorie overrides on watch set edits while still recomputing derived calories', async () => {
    const base = makeSession({
      id: 'detached-manual-calories-session',
      revision: 3,
      finished_at: null,
    });
    const serverSession: PresetSessionResponse = {
      ...base,
      exercises: [
        {
          ...base.exercises[0],
          id: 'ex-manual-zero',
          duration_minutes: 20,
          calories_burned: 0,
          active_calories: null,
          sets: [
            {
              ...base.exercises[0].sets[0],
              id: 201,
              reps: 8,
              weight: 80,
              completed_at: null,
            },
          ],
        },
        {
          ...base.exercises[0],
          id: 'ex-derived',
          duration_minutes: 20,
          calories_burned: 150,
          active_calories: null,
          sets: [
            {
              ...base.exercises[0].sets[0],
              id: 202,
              reps: 8,
              weight: 80,
              completed_at: null,
            },
          ],
        },
        {
          ...base.exercises[0],
          id: 'ex-manual-untimed',
          duration_minutes: 0,
          calories_burned: 225,
          active_calories: null,
          sets: [
            {
              ...base.exercises[0].sets[0],
              id: 203,
              reps: 8,
              weight: 80,
              completed_at: null,
            },
          ],
        },
      ],
    };
    mockGetWorkout.mockResolvedValue(serverSession);
    mockUpdateWorkout.mockResolvedValue({
      ...serverSession,
      revision: 4,
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    await act(async () => {
      fire('onSetCompleted', {
        clientId: 'cal-set-201',
        sessionId: serverSession.id,
        setId: '201',
        reps: 12,
        weightKg: 95,
        completedAt: '2026-12-09T09:10:00.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onSetCompleted', {
        clientId: 'cal-set-202',
        sessionId: serverSession.id,
        setId: '202',
        reps: 12,
        weightKg: 95,
        completedAt: '2026-12-09T09:10:01.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
      fire('onSetCompleted', {
        clientId: 'cal-set-203',
        sessionId: serverSession.id,
        setId: '203',
        reps: 12,
        weightKg: 95,
        completedAt: '2026-12-09T09:10:02.000Z',
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });
    const sentExercises = mockUpdateWorkout.mock.calls[0][1].exercises ?? [];
    // Manual 0 on a positive-duration exercise is carried through even when reps/weight changed.
    expect(sentExercises[0].calories_burned).toBe(0);
    // Derived calories on a positive-duration exercise omit calories_burned so server recomputes.
    expect(sentExercises[1].calories_burned).toBeUndefined();
    // Positive manual override on a 0-duration exercise is carried through.
    expect(sentExercises[2].calories_burned).toBe(225);
    view.unmount();
  });

  it('invalidates exercise caches after a successful guarded live fallback undo', async () => {
    const sessionId = 'live-undo-invalidates-cache';
    const rev5Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 5,
      finished_at: null,
    });
    rev5Session.exercises[0].sets[0].completed_at = '2026-12-09T09:15:00.000Z';
    const rev6AfterUndo = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 6,
      finished_at: null,
    });
    rev6AfterUndo.exercises[0].sets[0].completed_at = null;

    act(() => {
      getStore().startWorkout(rev5Session);
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': Date.parse('2026-12-09T09:15:00.000Z') },
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    mockGetWorkout.mockResolvedValue(rev5Session);
    mockUpdateWorkout.mockResolvedValue(rev6AfterUndo);
    const mockInvalidate = invalidateExerciseCache as jest.MockedFunction<
      typeof invalidateExerciseCache
    >;
    mockInvalidate.mockClear();

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    await act(async () => {
      fire('onSetUncompleted', {
        clientId: 'undo-cache-invalidate-1',
        sessionId,
        setId: '101',
        replay: true,
        putBaseRevision: 5,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockInvalidate).toHaveBeenCalledWith(queryClient, '2026-12-09');
    });
    view.unmount();
  });

  it('completes the phone finish and notifies onWatchFinishedWorkout once mid-stamp edits save without re-stamping finished_at', async () => {
    const sessionId = 'live-stamp-then-save-completes';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp!: (s: PresetSessionResponse) => void;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const onWatchFinished = jest.fn();
    const view = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-mid-stamp-complete',
        sessionId,
        finishedAt: '2026-12-09T09:25:00.000Z',
        expectedRevision: 8,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    // Mid-stamp edit keeps the workout live until the edit is saved.
    act(() => {
      getStore().completeSet('101');
    });
    await act(async () => {
      releaseStamp({
        ...rev8Session,
        revision: 9,
        finished_at: '2026-12-09T09:25:00.000Z',
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getStore().sessionId).toBe(sessionId);
    expect(onWatchFinished).not.toHaveBeenCalled();

    // Autosave persists the remaining edit; server keeps finished_at intact.
    const rev10WithEdit = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 10,
      finished_at: '2026-12-09T09:25:00.000Z',
    });
    rev10WithEdit.exercises[0].sets[0].completed_at =
      '2026-12-09T09:25:01.000Z';
    mockUpdateWorkout.mockResolvedValueOnce(rev10WithEdit);

    const outcome = await act(async () =>
      saveActiveWorkoutSession(queryClient)
    );
    expect(outcome).toBe('saved');

    // Phone clears the workout and notifies UI without sending another stamp PUT.
    expect(getStore().sessionId).toBeNull();
    expect(onWatchFinished).toHaveBeenCalledTimes(1);
    expect(onWatchFinished).toHaveBeenCalledWith(
      expect.objectContaining({
        completedSetIds: expect.objectContaining({ '101': expect.any(Number) }),
        session: expect.objectContaining({
          id: sessionId,
          revision: 10,
          finished_at: '2026-12-09T09:25:00.000Z',
        }),
      }),
      sessionId
    );
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
    expect(mockUpdateWorkout.mock.calls[1][1].finished_at).toBeUndefined();
    view.unmount();
  });

  it('does not auto-clear a mid-stamp workout if the server reopened it before the remaining edit saves', async () => {
    const sessionId = 'live-stamp-reopened-stays-open';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp!: (s: PresetSessionResponse) => void;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const onWatchFinished = jest.fn();
    const view = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-mid-stamp-reopened',
        sessionId,
        finishedAt: '2026-12-09T09:26:00.000Z',
        expectedRevision: 8,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    act(() => {
      getStore().completeSet('101');
    });
    await act(async () => {
      releaseStamp({
        ...rev8Session,
        revision: 9,
        finished_at: '2026-12-09T09:26:00.000Z',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Server returns finished_at: null (reopened elsewhere) when the edit saves.
    mockUpdateWorkout.mockResolvedValueOnce(
      makeSession({
        id: sessionId,
        entry_date: '2026-12-09',
        revision: 10,
        finished_at: null,
      })
    );
    const outcome = await act(async () =>
      saveActiveWorkoutSession(queryClient)
    );
    expect(outcome).toBe('saved');
    expect(getStore().sessionId).toBe(sessionId);
    expect(onWatchFinished).not.toHaveBeenCalled();
    view.unmount();
  });

  it('guards the queued post-stamp autosave with the confirmed stamp revision when offlineBaseRevision was null so a remote rename is not overwritten', async () => {
    const sessionId = 'live-stamp-guards-queued-autosave';
    const rev8Session = makeSession({
      id: sessionId,
      name: 'Old Name',
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const rev10Renamed = makeSession({
      id: sessionId,
      name: 'Renamed Remotely',
      entry_date: '2026-12-09',
      revision: 10,
      finished_at: '2026-12-09T09:25:00.000Z',
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let releaseStamp: ((s: PresetSessionResponse) => void) | undefined;
    mockUpdateWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            releaseStamp = resolve;
          })
      )
      // Remote renamed the workout to rev 10 before the queued autosave reaches the server.
      .mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );
    mockGetWorkout.mockResolvedValue(rev10Renamed);

    const onWatchFinished = jest.fn();
    const view = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    let queuedAutosavePromise: Promise<unknown> | undefined;
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-stop-post-stamp-guard',
          sessionId,
          finishedAt: '2026-12-09T09:25:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });

      // Mid-stamp edit lands and an ordinary autosave queues behind saveQueue while stamp is in flight.
      act(() => {
        getStore().completeSet('101');
      });
      queuedAutosavePromise = saveActiveWorkoutSession(queryClient);
      await Promise.resolve();
      // Serialized behind saveQueue: autosave must not fire while stamp PUT is still in flight.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      await act(async () => {
        releaseStamp?.({
          ...rev8Session,
          revision: 9,
          finished_at: '2026-12-09T09:25:00.000Z',
        });
        releaseStamp = undefined;
      });

      const autosaveOutcome = await queuedAutosavePromise;
      expect(autosaveOutcome).toBe('failed');
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      // Queued autosave was guarded with the confirmed stamp revision (9), not unguarded.
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({ revision: 9 });
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(getStore().pendingWatchPostStampFinish).toEqual({
        sessionId,
        runId: getStore().runId,
        startedAt: getStore().startedAt,
        finishedAt: '2026-12-09T09:25:00.000Z',
      });
      expect(onWatchFinished).not.toHaveBeenCalled();
    } finally {
      releaseStamp?.({
        ...rev8Session,
        revision: 9,
        finished_at: '2026-12-09T09:25:00.000Z',
      });
      await queuedAutosavePromise?.catch(() => undefined);
      view.unmount();
    }
  });

  it('does not treat a revisionless restored session as matching after a stamp-only write so mid-stamp edits cannot overwrite a remote rename', async () => {
    const sessionId = 'live-stamp-unknown-base-forces-conflict';
    const revisionlessLocal = makeSession({
      id: sessionId,
      name: 'Old Local Name',
      entry_date: '2026-12-09',
      revision: undefined,
      finished_at: null,
    });
    const rev9RemoteRenamed = makeSession({
      id: sessionId,
      name: 'Renamed Elsewhere',
      entry_date: '2026-12-09',
      revision: 9,
      finished_at: null,
    });
    const rev10Stamped = makeSession({
      id: sessionId,
      name: 'Renamed Elsewhere',
      entry_date: '2026-12-09',
      revision: 10,
      finished_at: '2026-12-09T09:25:00.000Z',
    });
    act(() => {
      getStore().startWorkout(revisionlessLocal);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    mockGetWorkout.mockResolvedValue(rev9RemoteRenamed);
    let releaseStamp: ((s: PresetSessionResponse) => void) | undefined;
    mockUpdateWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            releaseStamp = resolve;
          })
      )
      .mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );

    const onWatchFinished = jest.fn();
    const view = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    let queuedAutosavePromise: Promise<unknown> | undefined;
    try {
      await act(async () => {
        fire('onWorkoutStop', { sessionId });
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({ revision: 9 });

      act(() => {
        getStore().completeSet('101');
      });
      queuedAutosavePromise = saveActiveWorkoutSession(queryClient);
      await act(async () => {
        releaseStamp?.(rev10Stamped);
        releaseStamp = undefined;
      });

      const outcome = await queuedAutosavePromise;
      expect(outcome).toBe('failed');
      // Pinned behind rev 10 (at pre-stamp rev 9) so full-body autosave cannot overwrite the remote rename.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({ revision: 9 });
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(onWatchFinished).not.toHaveBeenCalled();
    } finally {
      releaseStamp?.(rev10Stamped);
      await queuedAutosavePromise?.catch(() => undefined);
      view.unmount();
    }
  });

  it('serializes watch stamp with phone autosave and never pins offlineBaseRevision backwards when the phone already adopted a newer revision', async () => {
    const sessionId = 'live-stamp-serialized-no-rev-downgrade';
    const rev8Session = makeSession({
      id: sessionId,
      name: 'Push Day',
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const rev9PhoneSaved = makeSession({
      id: sessionId,
      name: 'Push Day',
      entry_date: '2026-12-09',
      revision: 9,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });
    rev9PhoneSaved.exercises[0].sets[0].completed_at = new Date(
      getStore().completedSetIds['101']!
    ).toISOString();

    let releasePhoneAutosave: ((s: PresetSessionResponse) => void) | undefined;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releasePhoneAutosave = resolve;
        })
    );

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    let phoneAutosavePromise: Promise<unknown> | undefined;
    try {
      // Start an ordinary phone autosave that will advance the session 8 -> 9.
      phoneAutosavePromise = saveActiveWorkoutSession(queryClient);
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });

      // While that autosave is in flight, a confirmed watch stop targeting rev 8 arrives.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-stop-race-with-autosave',
          sessionId,
          finishedAt: '2026-12-09T09:20:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      // Confirm Finish Workout while the phone autosave is still holding saveQueue.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();
      act(() => {
        finishBtn?.onPress?.();
      });
      await Promise.resolve();
      await Promise.resolve();
      // Watch finish must wait behind saveQueue — still only the phone autosave PUT in flight.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Phone autosave finishes and adopts revision 9.
      await act(async () => {
        releasePhoneAutosave?.(rev9PhoneSaved);
        releasePhoneAutosave = undefined;
      });
      await expect(phoneAutosavePromise).resolves.toBe('saved');

      // Watch finish sees the phone already adopted rev 9: surfaces conflict without sending
      // a stale rev-8 stamp PUT and without pinning offlineBaseRevision backwards to 8.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().offlineBaseRevision).toBeNull();

      // Dismissing review and renaming the workout on the phone succeeds cleanly without rev 8.
      act(() => {
        getStore().renameSession('Upper Power');
      });
      const rev10Renamed = {
        ...rev9PhoneSaved,
        name: 'Upper Power',
        revision: 10,
      };
      mockUpdateWorkout.mockResolvedValueOnce(rev10Renamed);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({
        name: 'Upper Power',
      });
      expect(mockUpdateWorkout.mock.calls[1][1].revision).toBeUndefined();
      expect(getStore().session?.name).toBe('Upper Power');
    } finally {
      releasePhoneAutosave?.(rev9PhoneSaved);
      await phoneAutosavePromise?.catch(() => undefined);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('pins offlineBaseRevision on stamp 409 when a foreign client advanced the revision and the phone has not', async () => {
    const sessionId = 'live-stamp-409-foreign-still-pins';
    const rev8Session = makeSession({
      id: sessionId,
      name: 'Old Name',
      revision: 8,
      finished_at: null,
    });
    const rev9Foreign = makeSession({
      id: sessionId,
      name: 'Foreign Rename',
      revision: 9,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    mockUpdateWorkout.mockRejectedValueOnce(
      new ApiError('Conflict', 409, 'revision mismatch')
    );
    mockGetWorkout.mockResolvedValueOnce(rev9Foreign);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const view = renderHook(() => useWatchWorkoutBridge(true, true));
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'live-stop-foreign-409',
          sessionId,
          finishedAt: '2026-12-09T09:21:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      expect(getStore().session?.revision).toBe(8);
      expect(getStore().offlineBaseRevision).toBe(8);
      view.unmount();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('passes the recorded server finished_at timestamp to celebration for delayed post-stamp completion', async () => {
    const sessionId = 'live-stamp-recorded-finish-time';
    const stampIso = '2026-12-09T09:25:00.000Z';
    const laterSaveMs = Date.parse('2026-12-09T09:40:00.000Z');
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp!: (s: PresetSessionResponse) => void;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const onWatchFinished = jest.fn();
    const view = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-recorded-finish-time',
        sessionId,
        finishedAt: stampIso,
        expectedRevision: 8,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    act(() => {
      getStore().completeSet('101');
    });
    await act(async () => {
      releaseStamp({
        ...rev8Session,
        revision: 9,
        finished_at: stampIso,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Simulate the edit saving 15 minutes later at 09:40 while server keeps 09:25 finished_at.
    const dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(laterSaveMs);
    try {
      const rev10Saved = makeSession({
        id: sessionId,
        entry_date: '2026-12-09',
        revision: 10,
        finished_at: stampIso,
      });
      rev10Saved.exercises[0].sets[0].completed_at = '2026-12-09T09:25:01.000Z';
      mockUpdateWorkout.mockResolvedValueOnce(rev10Saved);

      const outcome = await act(async () =>
        saveActiveWorkoutSession(queryClient)
      );
      expect(outcome).toBe('saved');
      expect(onWatchFinished).toHaveBeenCalledTimes(1);
      expect(onWatchFinished.mock.calls[0][0]?.finishedAt).toBe(
        Date.parse(stampIso)
      );
      expect(onWatchFinished.mock.calls[0][0]?.finishedAt).not.toBe(
        laterSaveMs
      );
    } finally {
      dateNowSpy.mockRestore();
      view.unmount();
    }
  });

  it('restores persisted deferred post-stamp finish across hydration and clears once the restored edit saves', async () => {
    const sessionId = 'live-stamp-persisted-hydration-complete';
    const stampIso = '2026-12-09T09:25:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp!: (s: PresetSessionResponse) => void;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const firstOnWatchFinished = jest.fn();
    const firstView = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, firstOnWatchFinished)
    );
    await act(async () => {
      fire('onWorkoutStop', {
        clientId: 'live-stop-persist-hydrate',
        sessionId,
        finishedAt: stampIso,
        expectedRevision: 8,
        conflictRetryConfirmed: true,
        ownerId: OWNER,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    // Mid-stamp edit lands before stamp resolves; marker + offlineBaseRevision persist to AsyncStorage.
    act(() => {
      getStore().completeSet('101');
    });
    await act(async () => {
      releaseStamp({
        ...rev8Session,
        revision: 9,
        finished_at: stampIso,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    const originalStartedAt = getStore().startedAt;
    const originalRunId = getStore().runId;
    expect(getStore().pendingWatchPostStampFinish).toEqual({
      sessionId,
      runId: originalRunId,
      startedAt: originalStartedAt,
      finishedAt: stampIso,
    });
    await waitFor(async () => {
      const raw = await AsyncStorage.getItem('@SparkyFitness/active-workout');
      expect(raw).toContain('"pendingWatchPostStampFinish"');
      expect(raw).toContain(stampIso);
    });
    firstView.unmount();

    // Simulate cold app restart: clear in-memory Zustand state while keeping AsyncStorage intact.
    const persistedRaw = await AsyncStorage.getItem(
      '@SparkyFitness/active-workout'
    );
    expect(persistedRaw).not.toBeNull();
    act(() => {
      useActiveWorkoutStore.setState({
        sessionId: null,
        runId: null,
        session: null,
        startedAt: null,
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
        pendingWatchPostStampFinish: null,
      });
    });
    await AsyncStorage.setItem('@SparkyFitness/active-workout', persistedRaw!);

    // Remount bridge and rehydrate persisted workout state.
    const restartedOnWatchFinished = jest.fn();
    const restartedView = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, restartedOnWatchFinished)
    );
    await act(async () => {
      await useActiveWorkoutStore.persist.rehydrate();
    });
    expect(getStore().sessionId).toBe(sessionId);
    expect(getStore().hasUnsavedChanges).toBe(true);
    expect(getStore().offlineBaseRevision).toBe(9);
    expect(getStore().pendingWatchPostStampFinish).toEqual({
      sessionId,
      runId: originalRunId,
      startedAt: originalStartedAt,
      finishedAt: stampIso,
    });
    expect(restartedOnWatchFinished).not.toHaveBeenCalled();

    // Restored edit saves with guarded revision 9 and server keeps finished_at intact.
    const rev10WithEdit = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 10,
      finished_at: stampIso,
    });
    rev10WithEdit.exercises[0].sets[0].completed_at =
      '2026-12-09T09:25:01.000Z';
    mockUpdateWorkout.mockResolvedValueOnce(rev10WithEdit);

    const outcome = await act(async () =>
      saveActiveWorkoutSession(queryClient)
    );
    expect(outcome).toBe('saved');
    expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({ revision: 9 });
    expect(mockUpdateWorkout.mock.calls[1][1].finished_at).toBeUndefined();
    expect(getStore().sessionId).toBeNull();
    expect(getStore().pendingWatchPostStampFinish).toBeNull();
    expect(restartedOnWatchFinished).toHaveBeenCalledTimes(1);
    expect(restartedOnWatchFinished.mock.calls[0][0]?.finishedAt).toBe(
      Date.parse(stampIso)
    );
    restartedView.unmount();
  });

  it('preserves the reopened-workout guard after hydration when server returns finished_at null', async () => {
    const sessionId = 'live-stamp-persisted-hydration-reopened';
    const stampIso = '2026-12-09T09:26:00.000Z';
    const rev9Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 9,
      finished_at: stampIso,
    });
    const startedAt = Date.parse('2026-12-09T09:00:00.000Z');
    await AsyncStorage.setItem(
      '@SparkyFitness/active-workout',
      JSON.stringify({
        version: 5,
        state: {
          sessionId,
          session: rev9Session,
          startedAt,
          steps: [],
          completedSetIds: { '101': Date.parse('2026-12-09T09:26:01.000Z') },
          activeSetId: null,
          rest: {
            state: 'ready',
            durationSec: 0,
            endsAt: null,
            pausedRemainingMs: null,
            scheduledNotificationId: null,
            instanceToken: 0,
          },
          hasUnsavedChanges: true,
          createdByLiveStart: false,
          pendingCreate: null,
          createAttempted: false,
          offlineBaseRevision: 9,
          pendingWatchPostStampFinish: {
            sessionId,
            startedAt,
            finishedAt: stampIso,
          },
        },
      })
    );

    const onWatchFinished = jest.fn();
    const view = renderHook(() =>
      useWatchWorkoutBridge(true, true, undefined, onWatchFinished)
    );
    await act(async () => {
      await useActiveWorkoutStore.persist.rehydrate();
    });
    expect(typeof getStore().runId).toBe('string');
    expect(getStore().pendingWatchPostStampFinish).toEqual({
      sessionId,
      runId: getStore().runId,
      startedAt,
      finishedAt: stampIso,
    });

    // Server reopened the workout (finished_at: null) when the restored edit saves.
    mockUpdateWorkout.mockResolvedValueOnce(
      makeSession({
        id: sessionId,
        entry_date: '2026-12-09',
        revision: 10,
        finished_at: null,
      })
    );
    const outcome = await act(async () =>
      saveActiveWorkoutSession(queryClient)
    );
    expect(outcome).toBe('saved');
    expect(getStore().sessionId).toBe(sessionId);
    expect(getStore().pendingWatchPostStampFinish).toBeNull();
    expect(onWatchFinished).not.toHaveBeenCalled();
    view.unmount();
  });

  it('waits for durable storage before acknowledging a deferred watch stop and retries local handoff without re-stamping on failure', async () => {
    const sessionId = 'live-stamp-durable-handoff-retry';
    const stampIso = '2026-12-09T09:27:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp: ((s: PresetSessionResponse) => void) | undefined;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failNextWorkoutPersist = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout' && failNextWorkoutPersist) {
        failNextWorkoutPersist = false;
        throw new Error('storage write failed');
      }
      return previousSetItem?.(key, value);
    });

    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-durable-handoff-1',
          sessionId,
          finishedAt: stampIso,
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });

      // Mid-stamp edit lands; fail the AsyncStorage write for the deferred finish handoff.
      act(() => {
        getStore().completeSet('101');
      });
      failNextWorkoutPersist = true;
      await act(async () => {
        releaseStamp?.({
          ...rev8Session,
          revision: 9,
          finished_at: stampIso,
        });
        releaseStamp = undefined;
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });

      // Native stop row must NOT be acknowledged while durable persistence failed.
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Trigger reconnect flush: retries durable persistence locally without re-stamping, then acks native row.
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-durable-handoff-1'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const persisted = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persisted).toContain('"pendingWatchPostStampFinish"');
      expect(persisted).toContain('"offlineBaseRevision":9');
    } finally {
      releaseStamp?.({
        ...rev8Session,
        revision: 9,
        finished_at: stampIso,
      });
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('persists cleared successor workout state before acknowledging a post-stamp handoff stop', async () => {
    const sessionId = 'live-stamp-cleared-handoff-retry';
    const stampIso = '2026-12-09T09:28:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    let releaseStamp: ((s: PresetSessionResponse) => void) | undefined;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failWorkoutPersist = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout' && failWorkoutPersist) {
        throw new Error('storage unavailable');
      }
      return previousSetItem?.(key, value);
    });

    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-durable-cleared-1',
          sessionId,
          finishedAt: stampIso,
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });

      act(() => {
        getStore().completeSet('101');
      });
      failWorkoutPersist = true;
      await act(async () => {
        releaseStamp?.({
          ...rev8Session,
          revision: 9,
          finished_at: stampIso,
        });
        releaseStamp = undefined;
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Workout clears locally while AsyncStorage is still failing.
      act(() => {
        getStore().clearWorkout();
      });
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      // Must NOT ack while the cleared successor state has not been persisted.
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Once storage recovers, successor state persists and native row is acked without re-stamping.
      failWorkoutPersist = false;
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-durable-cleared-1'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const persisted = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persisted).toContain('"sessionId":null');
    } finally {
      releaseStamp?.({
        ...rev8Session,
        revision: 9,
        finished_at: stampIso,
      });
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('retains post-stamp handoff state for pre-hydration detached stops without triggering a false conflict on retry', async () => {
    const sessionId = 'prehydration-stamp-handoff-retry';
    const stampIso = new Date(Date.now() + 60_000).toISOString();
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const hasHydrated = jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(false);
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    let releaseStamp: ((s: PresetSessionResponse) => void) | undefined;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseStamp = resolve;
        })
    );

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failWorkoutPersist = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout' && failWorkoutPersist) {
        throw new Error('storage write failed');
      }
      return previousSetItem?.(key, value);
    });

    try {
      // Stop arrives before store hydration and queues as a pre-hydration detached op.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-prehydration-handoff-1',
          sessionId,
          finishedAt: stampIso,
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // Hydrate store with the matching live run and flush the detached stop.
      hasHydrated.mockReturnValue(true);
      act(() => {
        getStore().startWorkout(rev8Session);
        useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
      });
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });

      // Mid-stamp edit lands; stamp bumps live session revision to 9 while local persist fails.
      act(() => {
        getStore().completeSet('101');
      });
      failWorkoutPersist = true;
      await act(async () => {
        releaseStamp?.({
          ...rev8Session,
          revision: 9,
          finished_at: stampIso,
        });
        releaseStamp = undefined;
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      expect(getStore().session?.revision).toBe(9);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();

      // Storage recovers: retry must finish local handoff without re-stamping or raising a false conflict.
      failWorkoutPersist = false;
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-prehydration-handoff-1'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
      const persisted = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persisted).toContain('"pendingWatchPostStampFinish"');
      expect(persisted).toContain('"offlineBaseRevision":9');
    } finally {
      releaseStamp?.({
        ...rev8Session,
        revision: 9,
        finished_at: stampIso,
      });
      hasHydrated.mockRestore();
      alertSpy.mockRestore();
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('waits for durable persistence of clean clearWorkout before acknowledging a watch stop', async () => {
    const sessionId = 'clean-finish-clear-persist-retry';
    const stampIso = '2026-12-09T09:30:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    const onWatchFinished = jest.fn();
    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev8Session,
      revision: 9,
      finished_at: stampIso,
    });

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected, undefined, onWatchFinished),
      { initialProps: { connected: true } }
    );
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failWorkoutPersist = true;
    let holdRecoveryWrite = false;
    let recoveryWriteStarted = false;
    let resolveRecoveryWrite: (() => void) | undefined;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout') {
        if (failWorkoutPersist) {
          throw new Error('storage write failed');
        }
        if (holdRecoveryWrite) {
          holdRecoveryWrite = false;
          recoveryWriteStarted = true;
          await new Promise<void>((resolve) => {
            resolveRecoveryWrite = resolve;
          });
        }
      }
      return previousSetItem?.(key, value);
    });

    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-clean-clear-persist-1',
          sessionId,
          finishedAt: stampIso,
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });

      // Server stamped and local store cleared, but clear persistence failed: do not ack stop yet.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBeNull();
      expect(onWatchFinished).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Reconnect starts the recovery write; hold it open and verify the stop stays unacknowledged.
      failWorkoutPersist = false;
      holdRecoveryWrite = true;
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(recoveryWriteStarted).toBe(true);
      });
      await act(async () => {
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Resolve the recovery write -> stop is now acknowledged without another PUT.
      await act(async () => {
        resolveRecoveryWrite?.();
        resolveRecoveryWrite = undefined;
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-clean-clear-persist-1'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(onWatchFinished).toHaveBeenCalledTimes(1);
      const persisted = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persisted).toContain('"sessionId":null');
    } finally {
      resolveRecoveryWrite?.();
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('keeps the clear persistence barrier active when the same unacknowledged stop is redelivered', async () => {
    const sessionId = 'clean-finish-clear-redelivery-barrier';
    const stampIso = '2026-12-09T09:31:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    const stampedRev9 = {
      ...rev8Session,
      revision: 9,
      finished_at: stampIso,
    };
    mockUpdateWorkout.mockResolvedValueOnce(stampedRev9);
    mockGetWorkout.mockResolvedValue(stampedRev9);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failWorkoutPersist = true;
    let holdRecoveryWrite = false;
    let recoveryWriteStarted = false;
    let resolveRecoveryWrite: (() => void) | undefined;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout') {
        if (failWorkoutPersist) {
          throw new Error('storage write failed');
        }
        if (holdRecoveryWrite) {
          holdRecoveryWrite = false;
          recoveryWriteStarted = true;
          await new Promise<void>((resolve) => {
            resolveRecoveryWrite = resolve;
          });
        }
      }
      return previousSetItem?.(key, value);
    });

    const stopPayload = {
      clientId: 'stop-clean-redeliver-1',
      sessionId,
      finishedAt: stampIso,
      expectedRevision: 8,
      conflictRetryConfirmed: true,
      ownerId: OWNER,
      allowDetachedSync: true,
    };

    try {
      await act(async () => {
        fire('onWorkoutStop', stopPayload);
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Foreground redelivery of the same stop sees empty live store while storage still fails:
      // must join the clear barrier instead of settling via detached work and acking early.
      await act(async () => {
        fire('onWorkoutStop', stopPayload);
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Storage recovers with a controllable promise; redelivery retries persistence and waits for settlement before acking.
      failWorkoutPersist = false;
      holdRecoveryWrite = true;
      await act(async () => {
        fire('onWorkoutStop', stopPayload);
      });
      await waitFor(() => {
        expect(recoveryWriteStarted).toBe(true);
      });
      await act(async () => {
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      await act(async () => {
        resolveRecoveryWrite?.();
        resolveRecoveryWrite = undefined;
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-clean-redeliver-1'
        );
      });
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const persisted = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persisted).toContain('"sessionId":null');
    } finally {
      resolveRecoveryWrite?.();
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('waits for local clear persistence when the server has already finished the workout before acknowledging the watch stop', async () => {
    const sessionId = 'already-finished-clear-barrier';
    const stampIso = '2026-12-09T09:32:00.000Z';
    const rev10Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 10,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev10Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    // Confirmed retry reviewed at rev 11 against clean local rev 10; GET returns rev 12 already finished.
    mockGetWorkout.mockResolvedValueOnce({
      ...rev10Session,
      revision: 12,
      finished_at: stampIso,
    });

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failWorkoutPersist = true;
    let holdRecoveryWrite = false;
    let recoveryWriteStarted = false;
    let resolveRecoveryWrite: (() => void) | undefined;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout') {
        if (failWorkoutPersist) {
          throw new Error('storage write failed');
        }
        if (holdRecoveryWrite) {
          holdRecoveryWrite = false;
          recoveryWriteStarted = true;
          await new Promise<void>((resolve) => {
            resolveRecoveryWrite = resolve;
          });
        }
      }
      return previousSetItem?.(key, value);
    });

    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-already-finished-clear-1',
          sessionId,
          finishedAt: stampIso,
          expectedRevision: 11,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      failWorkoutPersist = false;
      holdRecoveryWrite = true;
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(recoveryWriteStarted).toBe(true);
      });
      await act(async () => {
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      await act(async () => {
        resolveRecoveryWrite?.();
        resolveRecoveryWrite = undefined;
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-already-finished-clear-1'
        );
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      const persisted = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persisted).toContain('"sessionId":null');
    } finally {
      resolveRecoveryWrite?.();
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('prevents a settled stop whose native acknowledgement failed from finishing a resumed workout while allowing a new stop', async () => {
    const sessionId = 'settled-stop-resumed-run-guard';
    const stampIso = '2026-12-09T09:33:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev8Session,
      revision: 9,
      finished_at: stampIso,
    });
    mockAckDetachedWorkoutEvent.mockRejectedValueOnce(new Error('ack failed'));

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      const originalStop = {
        clientId: 'stop-settled-ack-fail-1',
        sessionId,
        finishedAt: stampIso,
        expectedRevision: 8,
        ownerId: OWNER,
        allowDetachedSync: true,
      };
      await act(async () => {
        fire('onWorkoutStop', originalStop);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledTimes(1);

      // User resumes the same workout session (new runId, revision 10, finished_at null).
      const resumedSession = makeSession({
        id: sessionId,
        entry_date: '2026-12-09',
        revision: 10,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(resumedSession);
        useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
      });

      // Android redelivers the old unacked stop -> must ONLY retry native ack and leave resumed run open.
      await act(async () => {
        fire('onWorkoutStop', originalStop);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledTimes(2);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenLastCalledWith(
        'workoutStop',
        OWNER,
        'stop-settled-ack-fail-1'
      );

      // A newly issued stop for the resumed run still finishes it normally.
      const secondStampIso = '2026-12-09T09:45:00.000Z';
      mockUpdateWorkout.mockResolvedValueOnce({
        ...resumedSession,
        revision: 11,
        finished_at: secondStampIso,
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-resumed-new-2',
          sessionId,
          finishedAt: secondStampIso,
          expectedRevision: 10,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenLastCalledWith(
        'workoutStop',
        OWNER,
        'stop-resumed-new-2'
      );
    } finally {
      view.unmount();
    }
  });

  it('resolves watch set completions using retired temporary set IDs via adoptedTempSetIds and rejects unresolved stale IDs without saving', async () => {
    const sessionId = 'adopted-temp-set-alias-resolution';
    const session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });
    act(() => {
      getStore().startWorkout(session);
      getStore().addSetToExercise('ex-uuid-1');
    });
    const runKey = getStore().runId!;
    act(() => {
      getStore().adoptVerifiedServerSetIds(
        sessionId,
        runKey,
        new Map([['ex-uuid-1:-1', 301]]),
        { nextOfflineBaseRevision: 9 }
      );
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    expect(getStore().adoptedTempSetIds['-1']).toBe('301');

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Unresolvable stale set ID must be rejected without saving or acknowledging.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-stale-unresolved-1',
          sessionId,
          setId: '-99',
          weightKg: 90,
          reps: 5,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Retired temporary set ID "-1" resolves to adopted server set ID "301" and saves cleanly.
      mockUpdateWorkout.mockImplementationOnce(async (_id, body) => ({
        ...getStore().session!,
        revision: 10,
        exercises: getStore().session!.exercises.map((ex, i) => ({
          ...ex,
          sets: ex.sets.map((s, j) => {
            const sentSet = body.exercises?.[i]?.sets?.[j];
            return sentSet
              ? {
                  ...s,
                  weight: sentSet.weight ?? s.weight,
                  reps: sentSet.reps ?? s.reps,
                  completed_at: sentSet.completed_at ?? s.completed_at,
                }
              : s;
          }),
        })),
      }));
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-retired-temp-1',
          sessionId,
          setId: '-1',
          weightKg: 82.5,
          reps: 10,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const sentSet301 =
        mockUpdateWorkout.mock.calls[0][1].exercises![0]!.sets!.find(
          (s) => s.id === 301
        );
      expect(sentSet301?.weight).toBe(82.5);
      expect(sentSet301?.reps).toBe(10);
      expect(getStore().completedSetIds['301']).toBeDefined();
      const set301 = getStore().session!.exercises[0]!.sets.find(
        (s) => s.id === 301
      );
      expect(set301?.weight).toBe(82.5);
      expect(set301?.reps).toBe(10);
    } finally {
      view.unmount();
    }
  });

  it('retries failed settled-stop proof persistence before acknowledging native stop and keeps blocking re-finish on resumed run', async () => {
    const sessionId = 'settled-stop-proof-persist-retry';
    const stampIso = '2026-12-09T09:34:00.000Z';
    const rev8Session = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Session);
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });

    mockUpdateWorkout.mockResolvedValueOnce({
      ...rev8Session,
      revision: 9,
      finished_at: stampIso,
    });

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failRevChainWrite = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === revChainKey && failRevChainWrite) {
        throw new Error('rev-chain disk full');
      }
      return previousSetItem?.(key, value);
    });

    const stopPayload = {
      clientId: 'stop-proof-retry-1',
      sessionId,
      finishedAt: stampIso,
      expectedRevision: 8,
      ownerId: OWNER,
      allowDetachedSync: true,
    };

    try {
      await act(async () => {
        fire('onWorkoutStop', stopPayload);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });

      // Stamp succeeded and workout cleared, but settled-stop proof failed to persist -> must NOT ack yet.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Resume workout and redeliver stop while rev-chain still fails: must NOT re-finish OR ack.
      const resumedSession = makeSession({
        id: sessionId,
        entry_date: '2026-12-09',
        revision: 10,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(resumedSession);
        useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
      });
      await act(async () => {
        fire('onWorkoutStop', stopPayload);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Storage recovers: reconnect persists settled-stop proof and acks native row without touching resumed run.
      failRevChainWrite = false;
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          'stop-proof-retry-1'
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
      const revChainStored = await AsyncStorage.getItem(revChainKey);
      expect(revChainStored).toContain('stop-settled:stop-proof-retry-1');
    } finally {
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('uses refreshed server set ID for replay undo verification, mutation, and receipt when temp set is adopted mid-GET', async () => {
    const sessionId = 'replay-undo-refreshed-set-id';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().completeSet('-1');
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
    });
    const runKey = getStore().runId!;
    const completedAtMs = getStore().completedSetIds['-1']!;

    let releaseGet!: (s: PresetSessionResponse) => void;
    mockGetWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseGet = resolve;
        })
    );
    const serverWithSet301: PresetSessionResponse = {
      ...getStore().session!,
      revision: 9,
      exercises: getStore().session!.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === -1
            ? {
                ...s,
                id: 301,
                completed_at: new Date(completedAtMs).toISOString(),
              }
            : s
        ),
      })),
    };
    mockUpdateWorkout.mockResolvedValueOnce({
      ...serverWithSet301,
      revision: 10,
      exercises: serverWithSet301.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 301 ? { ...s, completed_at: null } : s
        ),
      })),
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-adopted-mid-get-1',
          sessionId,
          setId: '-1',
          replay: true,
          expectedRevision: 9,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      });

      // While verification GET is in flight, recovery adopts -1 -> 301.
      act(() => {
        getStore().adoptVerifiedServerSetIds(
          sessionId,
          runKey,
          new Map([['ex-uuid-1:-1', 301]])
        );
      });
      expect(getStore().completedSetIds['301']).toBe(completedAtMs);

      await act(async () => {
        releaseGet(serverWithSet301);
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      const undoBody = mockUpdateWorkout.mock.calls[0][1];
      const undoSet301 = undoBody.exercises![0]!.sets!.find(
        (s) => s.id === 301
      );
      expect(undoSet301?.completed_at).toBeNull();
      expect(JSON.stringify(undoBody.activity_details)).toContain(
        '"set_id":"301"'
      );
      expect(getStore().completedSetIds['301']).toBeUndefined();
    } finally {
      view.unmount();
    }
  });

  it('matches and cleans up a clamped watch timer start across temp-to-server set ID adoption when stop uses the server ID', () => {
    const sessionId = 'clamped-timer-remapped-set-id';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().addSetToExercise('ex-uuid-1');
    });
    const runKey = getStore().runId!;
    const futureWatchStart = Date.now() + 15_000;

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      act(() => {
        fire('onSetTimerStarted', {
          sessionId,
          setId: '-1',
          startedAt: futureWatchStart,
        });
      });
      const storedClampedStart = getStore().setTimerStartedAt['-1'];
      expect(storedClampedStart).toBeDefined();
      expect(storedClampedStart).toBeLessThan(futureWatchStart);

      // Remap -1 -> 301 while the watch timer is running (setRenderKeys['301'] = '-1').
      act(() => {
        getStore().adoptVerifiedServerSetIds(
          sessionId,
          runKey,
          new Map([['ex-uuid-1:-1', 301]])
        );
      });
      expect(getStore().setTimerStartedAt['301']).toBe(storedClampedStart);
      expect(getStore().setRenderKeys['301']).toBe('-1');

      // Watch stops using the newly adopted server set ID 301 and its original raw startedAt.
      act(() => {
        fire('onSetTimerStopped', {
          sessionId,
          setId: '301',
          startedAt: futureWatchStart,
          seconds: 42,
        });
      });
      expect(getStore().setTimerStartedAt['301']).toBeUndefined();
      const set301 = getStore().session!.exercises[0]!.sets.find(
        (s) => s.id === 301
      );
      expect(set301?.duration).toBe(42);
    } finally {
      view.unmount();
    }
  });

  it('recovers settled live watch stop across crash between clearWorkout persistence and rev-chain persistence without finishing a resumed run', async () => {
    const sessionId = 'crash-between-clear-and-rev-chain';
    const stopOpId = 'stop-crash-gap-1';
    const revKey = watchDetachedRevChainKey(OWNER);
    const finishedAt = '2026-12-09T12:15:00.000Z';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });

    // Simulate state persisted after clearWorkout({ settledWatchStop }) committed,
    // BEFORE persistDetachedRevChain could write to revKey (so revKey is empty on disk).
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().clearWorkout({
        settledWatchStop: {
          ownerId: OWNER,
          sessionId,
          stopOpId,
        },
      });
    });
    await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
    expect(await AsyncStorage.getItem(revKey)).toBeNull();

    // User restarts and hits Resume Workout on the same session before unacked stop redelivers.
    await act(async () => {
      await useActiveWorkoutStore.persist.rehydrate();
      getStore().startWorkout({
        ...baseSession,
        revision: 9,
        finished_at: null,
      });
    });
    expect(getStore().sessionId).toBe(sessionId);
    expect(getStore().pendingSettledWatchStops).toEqual([
      {
        ownerId: OWNER,
        sessionId,
        stopOpId,
      },
    ]);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Wait for restore to promote pendingSettledWatchStops or let redelivery finish it.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopOpId,
          sessionId,
          finishedAt,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      await waitFor(async () => {
        const persistedRev = await AsyncStorage.getItem(revKey);
        expect(persistedRev).toContain(`stop-settled:${stopOpId}`);
      });
      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          stopOpId
        );
      });
      // Resumed run must remain live and untouched; server must not be re-stamped.
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().pendingSettledWatchStops).toEqual([]);
    } finally {
      view.unmount();
    }
  });

  it('ignores pendingSettledWatchStops entries whose ownerId does not match the active owner', async () => {
    const sessionId = 'pending-settled-stop-owner-mismatch';
    const stopOpId = 'stop-owner-mismatch-1';
    const otherOwner = 'other-account-config';
    const finishedAt = '2026-12-09T12:20:00.000Z';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });

    await useActiveConfig(otherOwner);
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().clearWorkout({
        settledWatchStop: {
          ownerId: OWNER,
          sessionId,
          stopOpId,
        },
      });
      getStore().startWorkout(baseSession);
    });
    mockUpdateWorkout.mockResolvedValueOnce({
      ...baseSession,
      revision: 9,
      finished_at: finishedAt,
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopOpId,
          sessionId,
          finishedAt,
          expectedRevision: 8,
          ownerId: otherOwner,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      expect(getStore().sessionId).toBeNull();
      // Unrelated OWNER entry stays preserved for OWNER while otherOwner's own stop finished and cleared.
      expect(getStore().pendingSettledWatchStops).toEqual([
        { ownerId: OWNER, sessionId, stopOpId },
      ]);
    } finally {
      view.unmount();
    }
  });

  it('retries standalone pendingSettledWatchStops rev-chain persistence on subsequent flushAllDetachedOps after an initial restore write failure', async () => {
    const sessionId = 'pending-settled-stop-retry-after-restore-fail';
    const stopOpId = 'stop-standalone-retry-1';
    const revKey = watchDetachedRevChainKey(OWNER);

    act(() => {
      getStore().startWorkout(
        makeSession({
          id: sessionId,
          entry_date: '2026-12-09',
          revision: 8,
        })
      );
      getStore().clearWorkout({
        settledWatchStop: {
          ownerId: OWNER,
          sessionId,
          stopOpId,
        },
      });
    });
    await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failRevWrite = true;
    let revWriteAttempts = 0;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === revKey) {
        revWriteAttempts += 1;
        if (failRevWrite) {
          throw new Error('disk full');
        }
      }
      return previousSetItem?.(key, value);
    });

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    try {
      await waitFor(() => {
        expect(revWriteAttempts).toBeGreaterThanOrEqual(1);
      });
      // Initial restore write failed: pendingSettledWatchStops must keep the entry.
      expect(getStore().pendingSettledWatchStops).toEqual([
        {
          ownerId: OWNER,
          sessionId,
          stopOpId,
        },
      ]);
      expect(await AsyncStorage.getItem(revKey)).toBeNull();

      // Reconnect triggers flushAllDetachedOps while detachedRestoredRef is already true.
      failRevWrite = false;
      view.rerender({ connected: false });
      view.rerender({ connected: true });

      await waitFor(async () => {
        const persistedRev = await AsyncStorage.getItem(revKey);
        expect(persistedRev).toContain(`stop-settled:${stopOpId}`);
      });
      expect(getStore().pendingSettledWatchStops).toEqual([]);
    } finally {
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('waits for local clearWorkout persistence before promoting pendingSettledWatchStops or acknowledging a pre-hydration stop', async () => {
    const sessionId = 'wait-clear-before-promote';
    const stopOpId = 'stop-wait-clear-1';
    const revKey = watchDetachedRevChainKey(OWNER);
    const storeKey = '@SparkyFitness/active-workout';
    const finishedAt = new Date(Date.now() + 10_000).toISOString();
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });

    // Persist active workout to disk first, then simulate pre-hydration arrival of the stop.
    act(() => {
      getStore().startWorkout(baseSession);
    });
    await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
    const hasHydratedSpy = jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(false);

    mockUpdateWorkout.mockResolvedValueOnce({
      ...baseSession,
      revision: 9,
      finished_at: finishedAt,
    });

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failStoreClearWrite = true;
    const writeOrder: string[] = [];
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === storeKey && value.includes('"sessionId":null')) {
        if (failStoreClearWrite) {
          throw new Error('store clear write failed');
        }
        const res = await previousSetItem?.(key, value);
        writeOrder.push('store-clear');
        return res;
      }
      if (key === revKey && value.includes(`stop-settled:${stopOpId}`)) {
        const res = await previousSetItem?.(key, value);
        writeOrder.push('rev-chain');
        return res;
      }
      return previousSetItem?.(key, value);
    });
    mockAckDetachedWorkoutEvent.mockImplementation(
      async (_type: string, _owner: string, opId: string) => {
        if (opId === stopOpId) {
          writeOrder.push('ack');
        }
      }
    );

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    try {
      // Stop arrives before hydration while store appears empty; queued with preHydration: true.
      const savedWorkout = await AsyncStorage.getItem(storeKey);
      failStoreClearWrite = false;
      useActiveWorkoutStore.setState({ sessionId: null, session: null });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      failStoreClearWrite = true;
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopOpId,
          sessionId,
          finishedAt,
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });

      // Now hydration finishes restoring the active workout and reconnect flushes the pre-hydration stop.
      await AsyncStorage.setItem(storeKey, savedWorkout!);
      hasHydratedSpy.mockReturnValue(true);
      await act(async () => {
        await useActiveWorkoutStore.persist.rehydrate();
      });
      view.rerender({ connected: false });
      view.rerender({ connected: true });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      });
      for (let i = 0; i < 12; i += 1) {
        await act(async () => {
          await Promise.resolve();
        });
      }

      // While clearWorkout persistence keeps failing, a second flush must NOT promote
      // stop-settled proof to revKey, must NOT ack native, and must NOT send a 2nd PUT.
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      for (let i = 0; i < 12; i += 1) {
        await act(async () => {
          await Promise.resolve();
        });
      }
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(await AsyncStorage.getItem(revKey)).toBeNull();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Once local store persistence recovers, clear hits disk BEFORE rev-chain proof & native ack.
      writeOrder.length = 0;
      failStoreClearWrite = false;
      view.rerender({ connected: false });
      view.rerender({ connected: true });

      await waitFor(() => {
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          stopOpId
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const clearIdx = writeOrder.indexOf('store-clear');
      const revIdx = writeOrder.indexOf('rev-chain');
      const ackIdx = writeOrder.indexOf('ack');
      expect(clearIdx).toBeGreaterThanOrEqual(0);
      expect(revIdx).toBeGreaterThan(clearIdx);
      expect(ackIdx).toBeGreaterThan(revIdx);
      expect(getStore().pendingSettledWatchStops).toEqual([]);
    } finally {
      hasHydratedSpy.mockRestore();
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('retains stop A settlement in pendingSettledWatchStops when stop B clears another workout while rev-chain writes keep failing', async () => {
    const sessionAId = 'multi-stop-session-a';
    const sessionBId = 'multi-stop-session-b';
    const stopAOpId = 'stop-a-persist-fail';
    const stopBOpId = 'stop-b-persist-fail';
    const revKey = watchDetachedRevChainKey(OWNER);
    const finishedAt = '2026-12-09T12:40:00.000Z';

    const sessionA = makeSession({
      id: sessionAId,
      entry_date: '2026-12-09',
      revision: 8,
    });
    const sessionB = makeSession({
      id: sessionBId,
      entry_date: '2026-12-09',
      revision: 4,
    });

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failRevWrite = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === revKey && failRevWrite) {
        throw new Error('rev chain write failed');
      }
      return previousSetItem?.(key, value);
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Stop A finishes workout A while rev-chain persistence fails.
      act(() => {
        getStore().startWorkout(sessionA);
      });
      mockUpdateWorkout.mockResolvedValueOnce({
        ...sessionA,
        revision: 9,
        finished_at: finishedAt,
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopAOpId,
          sessionId: sessionAId,
          finishedAt,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });

      // Stop B finishes workout B while rev-chain persistence still fails.
      act(() => {
        getStore().startWorkout(sessionB);
      });
      mockUpdateWorkout.mockResolvedValueOnce({
        ...sessionB,
        revision: 5,
        finished_at: finishedAt,
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopBOpId,
          sessionId: sessionBId,
          finishedAt,
          expectedRevision: 4,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

      // BOTH stop A and stop B must still be retained on disk!
      expect(getStore().pendingSettledWatchStops).toEqual([
        { ownerId: OWNER, sessionId: sessionAId, stopOpId: stopAOpId },
        { ownerId: OWNER, sessionId: sessionBId, stopOpId: stopBOpId },
      ]);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Simulate restart + Resume Workout on session A while rev-chain now recovers.
      view.unmount();
      failRevWrite = false;
      const savedAfterBothStops = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      useActiveWorkoutStore.setState({ pendingSettledWatchStops: [] });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        savedAfterBothStops!
      );
      await act(async () => {
        await useActiveWorkoutStore.persist.rehydrate();
        getStore().startWorkout({
          ...sessionA,
          revision: 10,
          finished_at: null,
        });
      });

      const restarted = renderHook(() => useWatchWorkoutBridge(true, true));
      try {
        await act(async () => {
          fire('onWorkoutStop', {
            clientId: stopAOpId,
            sessionId: sessionAId,
            finishedAt,
            expectedRevision: 8,
            ownerId: OWNER,
            allowDetachedSync: true,
          });
          for (let i = 0; i < 12; i += 1) await Promise.resolve();
        });
        await waitFor(() => {
          expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
            'workoutStop',
            OWNER,
            stopAOpId
          );
        });
        // Resumed workout A must stay open (no 3rd PUT); both proofs persisted and cleared.
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
        expect(getStore().sessionId).toBe(sessionAId);
        const persistedRev = await AsyncStorage.getItem(revKey);
        expect(persistedRev).toContain(`stop-settled:${stopAOpId}`);
        expect(persistedRev).toContain(`stop-settled:${stopBOpId}`);
        expect(getStore().pendingSettledWatchStops).toEqual([]);
      } finally {
        restarted.unmount();
      }
    } finally {
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
    }
  });

  it('pins promoted pendingSettledWatchStops under the 16-session rev-chain cap until native acknowledgement succeeds', async () => {
    const revKey = watchDetachedRevChainKey(OWNER);
    const stopA = {
      ownerId: OWNER,
      sessionId: 'pinned-promoted-session-a',
      stopOpId: 'stop-pinned-a',
    };
    // Queue 16 distinct NEWER stops after stopA so stopA faces real 16-session LRU
    // eviction pressure once all 16 newer stops promote and ack without pending acks.
    const newerStops = Array.from({ length: 16 }, (_, i) => ({
      ownerId: OWNER,
      sessionId: `newer-evicting-session-${i + 1}`,
      stopOpId: `stop-newer-${i + 1}`,
    }));

    act(() => {
      useActiveWorkoutStore.setState({
        pendingSettledWatchStops: [stopA, ...newerStops],
      });
    });
    await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

    // Native ack rejects for stopA while succeeding for all 16 newer stops;
    // record only resolved acknowledgements in `ackedStops`.
    let failStopAAck = true;
    const ackedStops: string[] = [];
    mockAckDetachedWorkoutEvent.mockImplementation(
      async (_type: string, _owner: string, opId: string) => {
        if (opId === stopA.stopOpId && failStopAAck) {
          throw new Error('watch unreachable');
        }
        ackedStops.push(opId);
      }
    );

    const view = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    try {
      await waitFor(() => {
        expect(ackedStops).toContain('stop-newer-16');
      });
      expect(ackedStops).not.toContain(stopA.stopOpId);
      expect(getStore().pendingSettledWatchStops).toEqual([]);

      // Even after 16 distinct newer sessions persisted with no pending acks,
      // stopA's pinned proof must remain on disk in revKey.
      const storedUnderPressure = await AsyncStorage.getItem(revKey);
      expect(storedUnderPressure).toContain(`stop-settled:${stopA.stopOpId}`);
      expect(storedUnderPressure).toContain('stop-settled:stop-newer-16');

      // Reconnect retries stopA's pending native ack and resolves cleanly.
      failStopAAck = false;
      view.rerender({ connected: false });
      view.rerender({ connected: true });
      await waitFor(() => {
        expect(ackedStops).toContain(stopA.stopOpId);
      });
      const finalRev = await AsyncStorage.getItem(revKey);
      expect(finalRev).toContain(`stop-settled:${stopA.stopOpId}`);
    } finally {
      mockAckDetachedWorkoutEvent.mockReset();
      mockAckDetachedWorkoutEvent.mockResolvedValue(undefined);
      view.unmount();
    }
  });

  it('fences and drains in-flight detached ops and rev-chain writes when a config is deleted without affecting other configs', async () => {
    const opsKeyA = watchDetachedWorkoutOpsKey(OWNER);
    const revKeyA = watchDetachedRevChainKey(OWNER);
    const opsKeyB = watchDetachedWorkoutOpsKey('config-b');
    const revKeyB = watchDetachedRevChainKey('config-b');

    const genA = getWatchDetachedStorageGeneration(OWNER);
    const genB = getWatchDetachedStorageGeneration('config-b');

    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let releaseInFlightOpsWrite!: () => void;
    let opsWriteStarted = false;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === opsKeyA && !opsWriteStarted) {
        opsWriteStarted = true;
        await new Promise<void>((resolve) => {
          releaseInFlightOpsWrite = resolve;
        });
      }
      return previousSetItem?.(key, value);
    });

    try {
      const inFlightOpsWrite = writeWatchDetachedStorage(
        'ops',
        OWNER,
        genA,
        '[{"opId":"stale-op"}]'
      );
      await waitFor(() => {
        expect(opsWriteStarted).toBe(true);
      });

      const deletePromise = deleteWatchTelemetryForConfig(OWNER);

      // Config B writes succeed immediately and remain untouched by OWNER's deletion.
      expect(
        await writeWatchDetachedStorage(
          'ops',
          'config-b',
          genB,
          '[{"opId":"b-op"}]'
        )
      ).toBe(true);
      expect(
        await writeWatchDetachedStorage(
          'revChain',
          'config-b',
          genB,
          '[["s-b",{"provenSteps":[1]}]]'
        )
      ).toBe(true);

      // A stale revChain write queued for OWNER after deletion starts must be rejected.
      const staleRevWrite = writeWatchDetachedStorage(
        'revChain',
        OWNER,
        genA,
        '[["s-a",{"provenSteps":[2]}]]'
      );

      releaseInFlightOpsWrite();
      await deletePromise;
      expect(await inFlightOpsWrite).toBe(false);
      expect(await staleRevWrite).toBe(false);

      // Deleted OWNER keys stay absent; config-b keys remain intact.
      expect(await AsyncStorage.getItem(opsKeyA)).toBeNull();
      expect(await AsyncStorage.getItem(revKeyA)).toBeNull();
      expect(await AsyncStorage.getItem(opsKeyB)).toBe('[{"opId":"b-op"}]');
      expect(await AsyncStorage.getItem(revKeyB)).toBe(
        '[["s-b",{"provenSteps":[1]}]]'
      );
    } finally {
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
    }
  });

  it('keeps the detached retry timer armed for an unpromoted pendingSettledWatchStop after an unrelated detached op completes', async () => {
    jest.useFakeTimers();
    const revKey = watchDetachedRevChainKey(OWNER);
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    let failRevChainWrite = true;
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === revKey && failRevChainWrite) {
        throw new Error('storage full');
      }
      return previousSetItem?.(key, value);
    });

    const stopA = {
      ownerId: OWNER,
      sessionId: 'sess-settled-stop-a',
      stopOpId: 'stop-a-retry-timer',
    };
    act(() => {
      useActiveWorkoutStore.setState({ pendingSettledWatchStops: [stopA] });
    });

    const effortSessionB = makeSession({
      id: 'sess-unrelated-effort-b',
      revision: 3,
      finished_at: '2026-12-09T09:00:00.000Z',
    });
    mockGetWorkout.mockResolvedValue(effortSessionB);
    mockSetEffort.mockResolvedValue(undefined);
    mockCheckServerConnection.mockResolvedValue(true);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Let initial restore + failed stop-A promotion settle and arm the retry timer.
      await act(async () => {
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });
      expect(getStore().pendingSettledWatchStops).toEqual([stopA]);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        stopA.stopOpId
      );

      // Unrelated detached effort for session B succeeds and calls removeDetachedOps.
      await act(async () => {
        fire('onWorkoutEffort', {
          sessionId: effortSessionB.id,
          rating: 7,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });
      expect(mockSetEffort).toHaveBeenCalledTimes(1);
      expect(getStore().pendingSettledWatchStops).toEqual([stopA]);

      // Storage recovers: advance only the scheduled retry timer (no reconnect or new event).
      failRevChainWrite = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });

      expect(getStore().pendingSettledWatchStops).toEqual([]);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        stopA.stopOpId
      );
      const persistedRev = await AsyncStorage.getItem(revKey);
      expect(persistedRev).toContain(`stop-settled:${stopA.stopOpId}`);
    } finally {
      view.unmount();
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      jest.useRealTimers();
    }
  });

  it('does not recreate a watch temp-set alias when a double A -> B -> A swap occurs during a guarded watch save while preserving local render key', async () => {
    const sessionId = 'live-guarded-save-double-swap';
    const rev12Local = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const savedRev13WithSet301: PresetSessionResponse = {
      ...getStore().session!,
      revision: 13,
      exercises: getStore().session!.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    let releaseGuardedPut!: (value: PresetSessionResponse) => void;
    let guardedPutReleased = false;
    const guardedPutDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGuardedPut = (value) => {
        if (!guardedPutReleased) {
          guardedPutReleased = true;
          resolve(value);
        }
      };
    });
    let guardedPutStarted = false;
    mockUpdateWorkout.mockImplementationOnce(() => {
      guardedPutStarted = true;
      return guardedPutDeferred;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-double-swap-guard',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(guardedPutStarted).toBe(true);
      });

      // Double swap A -> B -> A mid-PUT leaves exercise_id equal to 'ex-1' while advancing generation.
      act(() => {
        getStore().replaceExercise('ex-uuid-1', {
          id: 'ex-replacement',
          name: 'Incline Press',
          category: 'strength',
        } as Exercise);
        getStore().replaceExercise('ex-uuid-1', {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'strength',
        } as Exercise);
      });

      await act(async () => {
        releaseGuardedPut(savedRev13WithSet301);
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      expect(getStore().session!.exercises[0]!.sets[1]!.id).toBe(301);
      expect(getStore().adoptedTempSetIds['-1']).toBeUndefined();
      expect(resolveLiveSetId(getStore(), '-1')).toBeNull();
      expect(getStore().setRenderKeys['301']).toBe('-1');
    } finally {
      releaseGuardedPut(savedRev13WithSet301);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('rechecks allowDirtyLiveSave inside saveQueue and opens conflict review when a confirmed clean stop turns dirty while waiting in the queue', async () => {
    const sessionId = 'live-clean-turns-dirty-in-queue';
    const rev12Clean = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Clean);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let releaseQueueGate!: () => void;
    let queueGateReleased = false;
    const queueGateDeferred = new Promise<void>((resolve) => {
      releaseQueueGate = () => {
        if (!queueGateReleased) {
          queueGateReleased = true;
          resolve();
        }
      };
    });
    let queueGateStarted = false;
    const queueBlocker = runSerializedActiveWorkoutSave(() => {
      queueGateStarted = true;
      return queueGateDeferred;
    });

    let queueSpy: jest.SpyInstance | null = null;
    let alertSpy: jest.SpyInstance | null = null;
    let view: ReturnType<typeof renderHook> | null = null;
    try {
      await waitFor(() => {
        expect(queueGateStarted).toBe(true);
      });

      let stopEnteredQueue = false;
      const realRunSerializedSave =
        activeWorkoutAutosave.runSerializedActiveWorkoutSave;
      queueSpy = jest
        .spyOn(activeWorkoutAutosave, 'runSerializedActiveWorkoutSave')
        .mockImplementation((work) => {
          stopEnteredQueue = true;
          return realRunSerializedSave(work);
        });

      alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      view = renderHook(() => useWatchWorkoutBridge(true, true));
      // Confirmed stop arrives while the workout is clean at rev 12 and queues behind saveQueue.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-clean-turns-dirty',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(stopEnteredQueue).toBe(true);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();

      // User edits a set ONLY AFTER the stop has passed the initial clean check and entered saveQueue.
      act(() => {
        getStore().updateSetField('101', { weight: 95 });
      });
      expect(getStore().hasUnsavedChanges).toBe(true);

      // Release saveQueue: queued stop must NOT send unreviewed dirty edits and must open conflict review.
      await act(async () => {
        releaseQueueGate();
        await queueBlocker;
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
    } finally {
      releaseQueueGate();
      await queueBlocker;
      queueSpy?.mockRestore();
      view?.unmount();
      alertSpy?.mockRestore();
    }
  });

  it('pins offlineBaseRevision to the confirmed revision before releasing saveQueue when a guarded watch save leaves pending edits', async () => {
    const sessionId = 'live-guarded-save-pins-dirty-rev';
    const rev12Local = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Local);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const savedRev13: PresetSessionResponse = {
      ...getStore().session!,
      revision: 13,
    };
    const rev14Renamed: PresetSessionResponse = {
      ...savedRev13,
      name: 'Renamed Remotely',
      revision: 14,
    };

    let releaseGuardedPut!: (value: PresetSessionResponse) => void;
    let guardedPutReleased = false;
    const guardedPutDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGuardedPut = (value) => {
        if (!guardedPutReleased) {
          guardedPutReleased = true;
          resolve(value);
        }
      };
    });
    let guardedPutStarted = false;
    mockUpdateWorkout
      .mockImplementationOnce(() => {
        guardedPutStarted = true;
        return guardedPutDeferred;
      })
      .mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );
    mockGetWorkout.mockResolvedValue(rev14Renamed);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-pins-dirty-rev',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(guardedPutStarted).toBe(true);
      });

      // User logs another edit mid-PUT and an ordinary autosave queues behind saveQueue.
      act(() => {
        getStore().updateSetField('101', { weight: 105 });
      });
      const queuedAutosave = saveActiveWorkoutSession(queryClient);

      // Guarded PUT commits rev 13 while store remains dirty; queued autosave must
      // present revision 13 and hit 409 instead of overwriting remote rev 14 unguarded.
      await act(async () => {
        releaseGuardedPut(savedRev13);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      await expect(queuedAutosave).resolves.toBe('failed');
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[0][1]).toMatchObject({
        revision: 12,
      });
      expect(mockUpdateWorkout.mock.calls[1][1]).toMatchObject({
        revision: 13,
      });
      expect(getStore().offlineBaseRevision).toBe(13);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(105);
    } finally {
      releaseGuardedPut(savedRev13);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('adopts verified returned set IDs alongside advancing offlineBaseRevision when a mid-PUT added set causes applyServerSession to skip grafting', async () => {
    const sessionId = 'live-guarded-save-adopts-ids-on-count-change';
    const rev12Local = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const savedRev13WithSet301: PresetSessionResponse = {
      ...getStore().session!,
      revision: 13,
      exercises: getStore().session!.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };
    const savedRev14WithSet302: PresetSessionResponse = {
      ...savedRev13WithSet301,
      revision: 14,
      exercises: savedRev13WithSet301.exercises.map((ex) => ({
        ...ex,
        sets: [
          ...ex.sets,
          {
            ...ex.sets[0]!,
            id: 302,
            set_number: 3,
            reps: 12,
            weight: 85,
          },
        ],
      })),
    };

    let releaseGuardedPut!: (value: PresetSessionResponse) => void;
    let guardedPutReleased = false;
    const guardedPutDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGuardedPut = (value) => {
        if (!guardedPutReleased) {
          guardedPutReleased = true;
          resolve(value);
        }
      };
    });
    let guardedPutStarted = false;
    mockUpdateWorkout
      .mockImplementationOnce(() => {
        guardedPutStarted = true;
        return guardedPutDeferred;
      })
      .mockResolvedValueOnce(savedRev14WithSet302);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    const writtenSnapshots: string[] = [];
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === '@SparkyFitness/active-workout') {
        writtenSnapshots.push(value);
      }
      return previousSetItem?.(key, value);
    });
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-adopts-ids-on-count-change',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(guardedPutStarted).toBe(true);
      });

      // Add another set mid-PUT so set count changes (2 -> 3) and applyServerSession skips grafting.
      act(() => {
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-2', { reps: 12, weight: 85 });
      });

      const queuedAutosave = saveActiveWorkoutSession(queryClient);

      await act(async () => {
        releaseGuardedPut(savedRev13WithSet301);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      await expect(queuedAutosave).resolves.toBe('saved');
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      // Verify the FIRST snapshot persisting set ID 301 is the SAME single atomic
      // snapshot that advances offlineBaseRevision to 13, advances session.revision
      // to 13, and clears pendingAutosaveAttempts while keeping -2 temporary and -1 gone.
      const parsedSnapshots = writtenSnapshots.map(
        (snap) =>
          JSON.parse(snap) as {
            state?: {
              offlineBaseRevision?: number | null;
              pendingAutosaveAttempts?: unknown[];
              session?: {
                revision?: number;
                exercises?: { sets?: { id: number }[] }[];
              };
            };
          }
      );
      const firstSet301Idx = parsedSnapshots.findIndex((snap) =>
        snap.state?.session?.exercises?.[0]?.sets?.some((s) => s.id === 301)
      );
      const firstGuard13Idx = parsedSnapshots.findIndex(
        (snap) => snap.state?.offlineBaseRevision === 13
      );
      const firstSessionRev13Idx = parsedSnapshots.findIndex(
        (snap) => snap.state?.session?.revision === 13
      );
      expect(firstSet301Idx).toBeGreaterThanOrEqual(0);
      expect(firstSet301Idx).toBe(firstGuard13Idx);
      expect(firstSet301Idx).toBe(firstSessionRev13Idx);
      const atomicState = parsedSnapshots[firstSet301Idx]!.state!;
      expect(
        atomicState.session?.exercises?.[0]?.sets?.map((s) => s.id)
      ).toEqual([101, 301, -2]);
      expect(atomicState.offlineBaseRevision).toBe(13);
      expect(atomicState.session?.revision).toBe(13);
      expect(atomicState.pendingAutosaveAttempts).toEqual([]);
      // Ensure no intermediate snapshot cleared pendingAutosaveAttempts after staging
      // before set 301 and rev 13 landed atomically.
      const stagedIdx = parsedSnapshots.findIndex(
        (snap) => (snap.state?.pendingAutosaveAttempts?.length ?? 0) > 0
      );
      expect(stagedIdx).toBeGreaterThanOrEqual(0);
      expect(stagedIdx).toBeLessThan(firstSet301Idx);
      for (let idx = stagedIdx; idx < firstSet301Idx; idx += 1) {
        expect(
          parsedSnapshots[idx]!.state?.pendingAutosaveAttempts?.length ?? 0
        ).toBeGreaterThan(0);
      }

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      const secondPutBody = mockUpdateWorkout.mock.calls[1]![1];
      expect(secondPutBody).toMatchObject({ revision: 13 });
      // Surviving set -1 must carry adopted server id 301 while newly added set -2 omits id.
      expect(secondPutBody.exercises![0]!.sets![0]!.id).toBe(101);
      expect(secondPutBody.exercises![0]!.sets![1]!.id).toBe(301);
      expect(secondPutBody.exercises![0]!.sets![2]!.id).toBeUndefined();
      expect(getStore().adoptedTempSetIds['-1']).toBe('301');
      expect(getStore().setRenderKeys['301']).toBe('-1');
    } finally {
      releaseGuardedPut(savedRev13WithSet301);
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('persists grafted set IDs, newer value-only edits, and advanced revision guard in one atomic snapshot when a mid-PUT value edit keeps set count unchanged', async () => {
    const sessionId = 'watch-finish-guarded-value-only-atomic';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 12,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 12 });
    });

    const prePutSession = getStore().session!;
    const savedRev13WithSet301: PresetSessionResponse = {
      ...prePutSession,
      revision: 13,
      exercises: prePutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };
    const savedRev14WithEditedWeight: PresetSessionResponse = {
      ...savedRev13WithSet301,
      revision: 14,
      exercises: savedRev13WithSet301.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === 301 ? { ...s, weight: 95 } : s)),
      })),
    };

    const writtenSnapshots: string[] = [];
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const previousSetItem = setItemMock.getMockImplementation();
    setItemMock.mockImplementation(async (key: string, value: string) => {
      writtenSnapshots.push(value);
      if (previousSetItem) {
        return previousSetItem(key, value);
      }
      return undefined;
    });

    let guardedPutStarted = false;
    let releaseGuardedPut!: (value: PresetSessionResponse) => void;
    let guardedPutReleased = false;
    const guardedPutDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGuardedPut = (value) => {
        if (!guardedPutReleased) {
          guardedPutReleased = true;
          resolve(value);
        }
      };
    });

    mockUpdateWorkout
      .mockImplementationOnce(() => {
        guardedPutStarted = true;
        return guardedPutDeferred;
      })
      .mockResolvedValueOnce(savedRev14WithEditedWeight);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-guarded-value-only-atomic',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(guardedPutStarted).toBe(true);
      });

      // Perform a mid-PUT value-only edit (same set count & order, weight 80 -> 95).
      act(() => {
        getStore().updateSetField('-1', { weight: 95 });
      });

      const queuedAutosave = saveActiveWorkoutSession(queryClient);

      await act(async () => {
        releaseGuardedPut(savedRev13WithSet301);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      await expect(queuedAutosave).resolves.toBe('saved');
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

      const parsedSnapshots = writtenSnapshots.map(
        (snap) =>
          JSON.parse(snap) as {
            state?: {
              offlineBaseRevision?: number | null;
              acknowledgedServerRevision?: number | null;
              pendingAutosaveAttempts?: unknown[];
              session?: {
                revision?: number;
                exercises?: {
                  sets?: { id: number; weight?: number | null }[];
                }[];
              };
            };
          }
      );
      const firstSet301Idx = parsedSnapshots.findIndex((snap) =>
        snap.state?.session?.exercises?.[0]?.sets?.some((s) => s.id === 301)
      );
      const firstGuard13Idx = parsedSnapshots.findIndex(
        (snap) => snap.state?.offlineBaseRevision === 13
      );
      const firstSessionRev13Idx = parsedSnapshots.findIndex(
        (snap) => snap.state?.session?.revision === 13
      );
      expect(firstSet301Idx).toBeGreaterThanOrEqual(0);
      expect(firstSet301Idx).toBe(firstGuard13Idx);
      expect(firstSet301Idx).toBe(firstSessionRev13Idx);

      const atomicState = parsedSnapshots[firstSet301Idx]!.state!;
      expect(
        atomicState.session?.exercises?.[0]?.sets?.map((s) => s.id)
      ).toEqual([101, 301]);
      expect(
        atomicState.session?.exercises?.[0]?.sets?.find((s) => s.id === 301)
          ?.weight
      ).toBe(95);
      expect(atomicState.offlineBaseRevision).toBe(13);
      expect(atomicState.acknowledgedServerRevision).toBe(13);
      expect(atomicState.session?.revision).toBe(13);
      expect(atomicState.pendingAutosaveAttempts).toEqual([]);

      const stagedIdx = parsedSnapshots.findIndex(
        (snap) => (snap.state?.pendingAutosaveAttempts?.length ?? 0) > 0
      );
      expect(stagedIdx).toBeGreaterThanOrEqual(0);
      expect(stagedIdx).toBeLessThan(firstSet301Idx);
      for (let idx = stagedIdx; idx < firstSet301Idx; idx += 1) {
        expect(
          parsedSnapshots[idx]!.state?.pendingAutosaveAttempts?.length ?? 0
        ).toBeGreaterThan(0);
      }

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 13,
      });
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![1]
      ).toMatchObject({
        id: 301,
        weight: 95,
      });
    } finally {
      releaseGuardedPut(savedRev13WithSet301);
      if (previousSetItem) {
        setItemMock.mockImplementation(previousSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('pins offlineBaseRevision on a timed-out guarded finish PUT so an intervening phone autosave stays revision-guarded', async () => {
    const sessionId = 'live-guarded-finish-timeout-pins-guard';
    const rev12Local = makeSession({
      id: sessionId,
      revision: 12,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev12Local);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const rev14Renamed: PresetSessionResponse = {
      ...getStore().session!,
      name: 'Renamed Elsewhere',
      revision: 14,
    };

    mockUpdateWorkout
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );
    mockGetWorkout.mockResolvedValue(rev14Renamed);
    mockCheckServerConnection.mockResolvedValue(true);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-timeout-pins-guard',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 12,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      await act(async () => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().offlineBaseRevision).toBe(12);
      });
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      expect(getStore().pendingAutosaveAttempts[0]!.baseRevision).toBe(12);

      // Next phone autosave MUST present revision 12 and hit 409 instead of overwriting rev 14 unguarded.
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 12,
      });
      expect(getStore().offlineBaseRevision).toBe(12);
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('recovers a timed-out guarded watch finish PUT via its persisted mutation receipt on retry and completes the workout', async () => {
    jest.useFakeTimers();
    const sessionId = 'live-guarded-finish-receipt-recovery';
    const rev8Local = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const preTimeoutSession = getStore().session!;
    let capturedReceiptDetails: PresetSessionResponse['activity_details'] = [];
    const buildCommittedRev9 = (): PresetSessionResponse => ({
      ...preTimeoutSession,
      revision: 9,
      activity_details: (capturedReceiptDetails ?? []).map((detail) =>
        detail.provider_name === 'SparkyFitnessMobile' &&
        detail.detail_type === 'autosave_mutation_receipt_raw_data' &&
        detail.detail_data != null &&
        typeof detail.detail_data === 'object'
          ? {
              ...detail,
              detail_data: {
                ...(detail.detail_data as Record<string, unknown>),
                committed_revision: 9,
              },
            }
          : detail
      ),
      exercises: preTimeoutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    });

    mockUpdateWorkout
      // 1st PUT: guarded watch finish at rev 8 commits rev 9 on server but times out in flight.
      .mockImplementationOnce(async (_id, body) => {
        capturedReceiptDetails =
          body.activity_details as PresetSessionResponse['activity_details'];
        throw new TypeError('Network request failed');
      })
      // 2nd PUT: after pre-PUT GET recovers rev 9 via the persisted receipt, stampFromWrist stamps finished_at at rev 9 -> rev 10.
      .mockImplementationOnce(async (_id, body) => ({
        ...buildCommittedRev9(),
        revision: 10,
        finished_at: body.finished_at ?? '2026-12-09T09:05:00.000Z',
      }));
    mockGetWorkout.mockImplementation(async () => buildCommittedRev9());
    mockCheckServerConnection.mockResolvedValue(true);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-receipt-recovery',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      expect(alertSpy).toHaveBeenCalledTimes(1);
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      // Tap Finish Workout -> 1st guarded PUT times out and pins rev 8 + receipt.
      await act(async () => {
        finishBtn?.onPress?.();
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().offlineBaseRevision).toBe(8);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);

      // Advance scheduled retry timer -> pre-PUT GET reconciles & recovers via receipt at rev 9
      // (without issuing a redundant rev-8 PUT), stamps finished_at at rev 9, and clears the live workout.
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });

      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 9,
        finished_at: expect.any(String),
      });
      expect(getStore().sessionId).toBeNull();
    } finally {
      view.unmount();
      alertSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('recovers a timed-out guarded watch finish PUT when the retry already carries confirmed revision 9 while localBaseRev is still 8', async () => {
    const sessionId = 'live-guarded-finish-confirmed-rev9-recovery';
    const rev8Local = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const preTimeoutSession = getStore().session!;
    const runKey = getStore().runId!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: {
        name: preTimeoutSession.name,
        location: null,
        exercises: [
          {
            id: 'ex-uuid-1',
            exercise_id: 'ex-1',
            sort_order: 0,
            duration_minutes: 20,
            notes: null,
            superset_group: null,
            sets: [
              {
                id: 101,
                set_number: 1,
                set_type: 'normal',
                reps: 10,
                weight: 60,
                duration: null,
                rest_time: 60,
                notes: null,
                rpe: null,
                rir: null,
                distance: null,
                completed_at: null,
                is_pr: false,
              },
              {
                set_number: 2,
                set_type: 'normal',
                reps: 10,
                weight: 80,
                duration: null,
                rest_time: 60,
                notes: null,
                rpe: null,
                rir: null,
                distance: null,
                completed_at: null,
                is_pr: false,
              },
            ],
          },
        ],
        activity_details: undefined,
      },
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101', '-1']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: preTimeoutSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    const committedRev9: PresetSessionResponse = {
      ...preTimeoutSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: staged!.attempt.mutationId!,
            base_revision: 8,
            committed_revision: 9,
          },
        },
      ],
      exercises: preTimeoutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    mockGetWorkout.mockResolvedValue(committedRev9);
    mockUpdateWorkout.mockImplementationOnce(async (_id, body) => ({
      ...committedRev9,
      revision: 10,
      finished_at: body.finished_at ?? '2026-12-09T09:05:00.000Z',
    }));

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Stop arrives referencing rev 9 -> opens conflict alert showing rev 9 -> user confirms Finish Workout.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-confirmed-rev9-recovery',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 9,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });

      // Must recover via the persisted rev-8 -> rev-9 receipt instead of refusing due to localBaseRev (8) !== 9,
      // stamp finished_at at rev 9, and clear the live workout cleanly.
      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
        finished_at: expect.any(String),
      });
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('persists offlineBaseRevision atomically with pendingAutosaveAttempts before sending a guarded watch finish PUT so cold restart stays guarded', async () => {
    const sessionId = 'live-guarded-finish-crash-mid-put';
    const rev8Local = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const rev9Committed: PresetSessionResponse = {
      ...getStore().session!,
      revision: 9,
      exercises: getStore().session!.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    let releasePut!: (value: PresetSessionResponse) => void;
    let putReleased = false;
    const putDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releasePut = (value) => {
        if (!putReleased) {
          putReleased = true;
          resolve(value);
        }
      };
    });
    let putStarted = false;
    mockUpdateWorkout.mockImplementationOnce(() => {
      putStarted = true;
      return putDeferred;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-crash-mid-put',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(putStarted).toBe(true);
      });

      // Before the PUT response or catch handler ever runs, AsyncStorage ALREADY
      // holds both pendingAutosaveAttempts AND offlineBaseRevision: 8.
      const crashSnapshot = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(crashSnapshot).not.toBeNull();
      const parsedCrash = JSON.parse(crashSnapshot!) as {
        state?: {
          offlineBaseRevision?: number | null;
          pendingAutosaveAttempts?: { baseRevision?: number }[];
        };
      };
      expect(parsedCrash.state?.offlineBaseRevision).toBe(8);
      expect(parsedCrash.state?.pendingAutosaveAttempts).toHaveLength(1);
      expect(
        parsedCrash.state?.pendingAutosaveAttempts?.[0]?.baseRevision
      ).toBe(8);

      // Release the blocked PUT so saveQueue drains cleanly before simulating restart.
      releasePut(rev9Committed);
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Cold restart from crashSnapshot: next phone autosave MUST send guarded revision 8.
      mockUpdateWorkout.mockClear();
      mockUpdateWorkout.mockRejectedValueOnce(
        new ApiError('Conflict', 409, 'revision mismatch')
      );
      mockGetWorkout.mockResolvedValueOnce({
        ...rev9Committed,
        name: 'Remote Rename',
        revision: 10,
      });
      await act(async () => {
        getStore().clearWorkout();
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          crashSnapshot!
        );
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().offlineBaseRevision).toBe(8);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 8,
      });
    } finally {
      releasePut(rev9Committed);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('requires single-step revision proof during confirmed watch finish recovery and keeps conflict review for an unguarded base + 2 commit', async () => {
    const sessionId = 'live-watch-finish-requires-single-step';
    const rev8Local = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    });

    const preTimeoutSession = getStore().session!;
    // Ordinary unguarded phone autosave at base 8 times out after committing at rev 10 (past a remote rev-9 edit).
    mockUpdateWorkout.mockRejectedValueOnce(
      new TypeError('Network request failed')
    );
    await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe('failed');
    const unguardedDetails = mockUpdateWorkout.mock.calls[0]![1]
      .activity_details as PresetSessionResponse['activity_details'];
    expect(getStore().pendingAutosaveAttempts[0]!.guardedPut).toBe(false);

    const serverRev10BasePlus2: PresetSessionResponse = {
      ...preTimeoutSession,
      revision: 10,
      activity_details: (unguardedDetails ?? []).map((detail) =>
        detail.provider_name === 'SparkyFitnessMobile' &&
        detail.detail_type === 'autosave_mutation_receipt_raw_data' &&
        detail.detail_data != null &&
        typeof detail.detail_data === 'object'
          ? {
              ...detail,
              detail_data: {
                ...(detail.detail_data as Record<string, unknown>),
                committed_revision: 10,
              },
            }
          : detail
      ),
      exercises: preTimeoutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    mockUpdateWorkout.mockClear();
    mockGetWorkout.mockResolvedValue(serverRev10BasePlus2);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-rejects-base-plus-2',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      expect(finishBtn?.onPress).toBeDefined();

      act(() => {
        finishBtn?.onPress?.();
      });

      // Must NOT auto-recover rev 10 for a confirmed watch finish; must open conflict review again.
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().sessionId).toBe(sessionId);
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('rejects a stale rev-9 recovery snapshot when the live run already advanced to rev 10 while recovery GET was in flight', async () => {
    const sessionId = 'live-watch-finish-stale-recovery-get';
    const rev8Local = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const preTimeoutSession = getStore().session!;
    const runKey = getStore().runId!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: {
        name: preTimeoutSession.name,
        location: null,
        exercises: [
          {
            id: 'ex-uuid-1',
            exercise_id: 'ex-1',
            sort_order: 0,
            duration_minutes: 20,
            notes: null,
            superset_group: null,
            sets: [
              {
                id: 101,
                set_number: 1,
                set_type: 'normal',
                reps: 10,
                weight: 60,
                duration: null,
                rest_time: 60,
                notes: null,
                rpe: null,
                rir: null,
                distance: null,
                completed_at: null,
                is_pr: false,
              },
              {
                set_number: 2,
                set_type: 'normal',
                reps: 10,
                weight: 80,
                duration: null,
                rest_time: 60,
                notes: null,
                rpe: null,
                rir: null,
                distance: null,
                completed_at: null,
                is_pr: false,
              },
            ],
          },
        ],
        activity_details: undefined,
      },
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101', '-1']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: preTimeoutSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    const staleRev9: PresetSessionResponse = {
      ...preTimeoutSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: staged!.attempt.mutationId!,
            base_revision: 8,
            committed_revision: 9,
          },
        },
      ],
      exercises: preTimeoutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    let releaseGet!: (value: PresetSessionResponse) => void;
    let getReleased = false;
    const getDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGet = (value) => {
        if (!getReleased) {
          getReleased = true;
          resolve(value);
        }
      };
    });
    let getStarted = false;
    mockGetWorkout.mockImplementationOnce(() => {
      getStarted = true;
      return getDeferred;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-stale-recovery-get',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(getStarted).toBe(true);
      });

      // Concurrent detail save advances live run to rev 10 while recovery GET for rev 9 is in flight.
      act(() => {
        useActiveWorkoutStore.setState({
          session: { ...getStore().session!, revision: 10 },
          acknowledgedServerRevision: 10,
          offlineBaseRevision: 10,
        });
      });

      await act(async () => {
        releaseGet(staleRev9);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Must NOT regress live run back from rev 10 to rev 9 and must NOT finish the workout.
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().session!.revision).toBe(10);
      expect(getStore().offlineBaseRevision).toBe(10);
      expect(getStore().acknowledgedServerRevision).toBe(10);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      releaseGet(staleRev9);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('does not mark a recovered workout clean or mis-map temp set -2 onto deleted -1 row 301 when -1 was deleted and an identical -2 was added before retry', async () => {
    const sessionId = 'live-watch-finish-deleted-temp-readded';
    const rev8Local = makeSession({
      id: sessionId,
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(rev8Local);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { reps: 10, weight: 80 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const preTimeoutSession = getStore().session!;
    const runKey = getStore().runId!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: {
        name: preTimeoutSession.name,
        location: null,
        exercises: [
          {
            id: 'ex-uuid-1',
            exercise_id: 'ex-1',
            sort_order: 0,
            duration_minutes: 20,
            notes: null,
            superset_group: null,
            sets: [
              {
                id: 101,
                set_number: 1,
                set_type: 'normal',
                reps: 10,
                weight: 60,
                duration: null,
                rest_time: 60,
                notes: null,
                rpe: null,
                rir: null,
                distance: null,
                completed_at: null,
                is_pr: false,
              },
              {
                set_number: 2,
                set_type: 'normal',
                reps: 10,
                weight: 80,
                duration: null,
                rest_time: 60,
                notes: null,
                rpe: null,
                rir: null,
                distance: null,
                completed_at: null,
                is_pr: false,
              },
            ],
          },
        ],
        activity_details: undefined,
      },
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101', '-1']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: preTimeoutSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    // User deletes temp set -1 and adds an identical new temp set -2 before retry.
    act(() => {
      getStore().deleteSet('-1');
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-2', { reps: 10, weight: 80 });
    });
    expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual([
      101, -2,
    ]);

    const committedRev9WithRow301: PresetSessionResponse = {
      ...preTimeoutSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: staged!.attempt.mutationId!,
            base_revision: 8,
            committed_revision: 9,
          },
        },
      ],
      exercises: preTimeoutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    mockGetWorkout.mockResolvedValue(committedRev9WithRow301);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-deleted-temp-readded',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      // Must advance baseline to rev 9 while keeping workout dirty and keeping -2 unmapped
      // (NEVER mapping -2 onto deleted -1's row 301 or finishing the workout cleanly).
      await waitFor(() => {
        expect(getStore().offlineBaseRevision).toBe(9);
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session!.revision).toBe(9);
      expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual([
        101, -2,
      ]);
      expect(getStore().adoptedTempSetIds['-2']).toBeUndefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('ignores a stale guarded watch finish PUT response when a newer save already advanced the live run', async () => {
    const sessionId = 'watch-finish-stale-put-response';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 100 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const staleRev9Response: PresetSessionResponse = {
      ...getStore().session!,
      revision: 9,
      exercises: getStore().session!.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === 101 ? { ...s, weight: 100 } : s)),
      })),
    };
    const newerRev10Session: PresetSessionResponse = {
      ...baseSession,
      revision: 10,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === 101 ? { ...s, weight: 140 } : s)),
      })),
    };

    let putStarted = false;
    let releasePut!: (value: PresetSessionResponse) => void;
    let putReleased = false;
    const putDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releasePut = (value) => {
        if (!putReleased) {
          putReleased = true;
          resolve(value);
        }
      };
    });
    mockUpdateWorkout.mockImplementationOnce(() => {
      putStarted = true;
      return putDeferred;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-stale-put-response',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });
      await waitFor(() => {
        expect(putStarted).toBe(true);
      });
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);

      // A concurrent screen save advances the live run to rev 10 while the rev-8 guarded PUT is in flight.
      (syncExerciseSessionInCache as jest.Mock).mockClear();
      act(() => {
        useActiveWorkoutStore.setState({
          session: newerRev10Session,
          offlineBaseRevision: 10,
          acknowledgedServerRevision: 10,
          hasUnsavedChanges: true,
        });
      });

      await act(async () => {
        releasePut(staleRev9Response);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Live run and cache must stay at rev 10 (weight 140), never regressing to rev 9,
      // and the completed stale attempt must be dropped from pendingAutosaveAttempts.
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().session?.revision).toBe(10);
      expect(getStore().offlineBaseRevision).toBe(10);
      expect(getStore().acknowledgedServerRevision).toBe(10);
      expect(getStore().session?.exercises[0]?.sets[0]?.weight).toBe(140);
      expect(getStore().pendingAutosaveAttempts).toEqual([]);
      expect(syncExerciseSessionInCache).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    } finally {
      releasePut(staleRev9Response);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('keeps the workout dirty instead of finishing clean when a WOD score edit lands while recovery GET is pending', async () => {
    const sessionId = 'watch-finish-recovery-mid-get-wod-edit';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        workoutFormat: 'amrap',
        startedAt: null,
        intervalRoundsCompleted: 4,
        intervalRepsCompleted: 30,
        intervalStatus: 'rx',
        intervalScalingNotes: '',
        offlineBaseRevision: 8,
        hasUnsavedChanges: true,
      });
    });

    const runKey = getStore().runId!;
    const preGetSession = getStore().session!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: {
        name: preGetSession.name,
        location: preGetSession.location ?? null,
        exercises: preGetSession.exercises.map((ex) => ({
          id: ex.id,
          exercise_id: ex.exercise_id,
          duration_minutes: ex.duration_minutes,
          calories_burned: ex.calories_burned,
          entry_date: ex.entry_date,
          notes: ex.notes,
          distance: ex.distance,
          avg_heart_rate: ex.avg_heart_rate,
          source: ex.source,
          superset_group: ex.superset_group,
          activity_details: ex.activity_details,
          sets: ex.sets.map((s) => ({
            id: s.id,
            set_number: s.set_number,
            set_type: s.set_type,
            weight: s.weight,
            reps: s.reps,
            duration: s.duration,
            distance: s.distance,
            rest_time: s.rest_time,
            rpe: s.rpe,
            rir: s.rir,
            notes: s.notes,
            is_pr: s.is_pr,
            completed_at: s.completed_at,
          })),
        })),
        activity_details: [
          {
            detail_type: 'wod_score',
            detail_data: {
              workout_format: 'amrap',
              format: 'amrap',
              rounds_completed: 4,
              reps_completed: 30,
              status: 'rx',
            },
          },
        ],
      },
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: preGetSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    const committedRev9OldScore: PresetSessionResponse = {
      ...preGetSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: staged!.attempt.mutationId!,
            base_revision: 8,
            committed_revision: 9,
          },
        },
        {
          detail_type: 'wod_score',
          detail_data: {
            workout_format: 'amrap',
            format: 'amrap',
            rounds_completed: 4,
            reps_completed: 30,
            status: 'rx',
          },
        },
      ],
    };

    let getStarted = false;
    let releaseGet!: (value: PresetSessionResponse) => void;
    let getReleased = false;
    const getDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGet = (value) => {
        if (!getReleased) {
          getReleased = true;
          resolve(value);
        }
      };
    });

    mockGetWorkout.mockImplementationOnce(() => {
      getStarted = true;
      return getDeferred;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-mid-get-wod-edit',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(getStarted).toBe(true);
      });

      // User edits WOD reps (30 -> 35) while recovery GET is pending; setIntervalReps does not bump sessionRevision.
      const revBeforeWodEdit = getStore().sessionRevision;
      act(() => {
        getStore().setIntervalReps(35);
      });
      expect(getStore().sessionRevision).toBe(revBeforeWodEdit);

      await act(async () => {
        releaseGet(committedRev9OldScore);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Must advance baseline to rev 9 while keeping the workout open & dirty with reps 35
      // (never marking clean or clearing the workout with old reps 30 on the server).
      await waitFor(() => {
        expect(getStore().offlineBaseRevision).toBe(9);
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().intervalRepsCompleted).toBe(35);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      releaseGet(committedRev9OldScore);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('reconciles prior uncertain guarded PUT proof via GET before sending another PUT, retaining all evidence on GET failure and recovering att-2 on retry', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-finish-reconcile-before-put';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 82 });
    });
    const runKey = getStore().runId!;
    const currentSession = getStore().session!;
    const makeAttempt = (id: string, weight: number) => ({
      attemptId: id,
      mutationId: id,
      guardedPut: true,
      sessionId,
      runKey,
      baseRevision: 8,
      body: {
        name: currentSession.name,
        location: currentSession.location ?? null,
        exercises: currentSession.exercises.map((ex) => ({
          id: ex.id,
          exercise_id: ex.exercise_id,
          sort_order: 0,
          duration_minutes: ex.duration_minutes,
          notes: ex.notes,
          superset_group: ex.superset_group ?? null,
          sets: ex.sets.map((s) => ({
            id: s.id,
            set_number: s.set_number,
            set_type: s.set_type,
            reps: s.reps,
            weight,
            duration: s.duration,
            distance: s.distance ?? null,
            rest_time: s.rest_time,
            notes: s.notes,
            rpe: s.rpe,
            rir: s.rir ?? null,
            completed_at: s.completed_at ?? null,
            is_pr: Boolean(s.is_pr),
          })),
        })),
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: { mutation_id: id, base_revision: 8 },
          },
        ],
      },
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: currentSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    useActiveWorkoutStore.setState({
      offlineBaseRevision: 8,
      pendingAutosaveAttempts: [
        makeAttempt('att-1', 81),
        makeAttempt('att-2', 82),
        makeAttempt('att-3', 83),
        makeAttempt('att-4', 84),
        makeAttempt('att-5', 85),
      ],
      hasUnsavedChanges: true,
    });

    const committedRev9Att2: PresetSessionResponse = {
      ...currentSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: 'att-2',
            base_revision: 8,
            committed_revision: 9,
          },
        },
      ],
    };

    mockGetWorkout
      // 1st attempt: GET fails offline -> must NOT send a PUT or evict att-2.
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      // 2nd attempt: GET succeeds and returns rev 9 committed by att-2 -> recovers cleanly.
      .mockResolvedValueOnce(committedRev9Att2);
    mockUpdateWorkout.mockImplementationOnce(async (_id, body) => ({
      ...committedRev9Att2,
      revision: 10,
      finished_at: body.finished_at ?? '2026-12-09T09:05:00.000Z',
    }));

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-reconcile-before-put',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      expect(alertSpy).toHaveBeenCalledTimes(1);
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });

      // GET failed: zero PUTs issued and all 5 attempts (including att-2) preserved intact.
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(
        getStore().pendingAutosaveAttempts.map((a) => a.attemptId)
      ).toEqual(['att-1', 'att-2', 'att-3', 'att-4', 'att-5']);

      // Retry timer runs -> GET recovers att-2 at rev 9, stamps finished_at at rev 9 -> 10, and clears workout.
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });

      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
        finished_at: expect.any(String),
      });
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBeNull();
    } finally {
      view.unmount();
      alertSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('proceeds with the guarded watch PUT when pre-PUT GET confirms the server is still at the original base revision', async () => {
    const sessionId = 'watch-finish-reconcile-still-base-rev';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 88 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });
    const runKey = getStore().runId!;
    const currentSession = getStore().session!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: {
        name: currentSession.name,
        location: null,
        exercises: currentSession.exercises.map((ex) => ({
          id: ex.id,
          exercise_id: ex.exercise_id,
          sort_order: 0,
          duration_minutes: ex.duration_minutes,
          notes: ex.notes,
          superset_group: null,
          sets: ex.sets.map((s) => ({
            id: s.id,
            set_number: s.set_number,
            set_type: s.set_type,
            reps: s.reps,
            weight: 88,
            duration: s.duration,
            distance: s.distance ?? null,
            rest_time: s.rest_time,
            notes: s.notes,
            rpe: s.rpe,
            rir: s.rir ?? null,
            completed_at: null,
            is_pr: false,
          })),
        })),
      },
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: currentSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    // Server is still at rev 8 (prior uncertain attempt never committed).
    mockGetWorkout.mockResolvedValueOnce(baseSession);
    const savedRev9: PresetSessionResponse = {
      ...currentSession,
      revision: 9,
    };
    mockUpdateWorkout
      .mockResolvedValueOnce(savedRev9)
      .mockImplementationOnce(async (_id, body) => ({
        ...savedRev9,
        revision: 10,
        finished_at: body.finished_at ?? '2026-12-09T09:05:00.000Z',
      }));

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-reconcile-still-base-rev',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 8,
      });
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 9,
        finished_at: expect.any(String),
      });
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('keeps a 0.001-km distance edit dirty on recovery while adopting verified set IDs, advancing revision, and invalidating entry-date caches immediately', async () => {
    const sessionId = 'watch-finish-recovery-distance-precision';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().addSetToExercise('ex-uuid-1');
      getStore().updateSetField('-1', { distance: 1.2, duration: 300 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const preTimeoutState = getStore();
    const preTimeoutSession = preTimeoutState.session!;
    const runKey = preTimeoutState.runId!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: buildActiveWorkoutUpdateBody({
        ...preTimeoutState,
        session: preTimeoutSession,
      }),
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101', '-1']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: preTimeoutSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    // User increments distance by 0.001 km (1.200 -> 1.201 km, inside sessionsEqual's 0.005 km tolerance).
    act(() => {
      getStore().updateSetField('-1', { distance: 1.201 });
    });

    const committedRev9WithRow301: PresetSessionResponse = {
      ...preTimeoutSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: staged!.attempt.mutationId!,
            base_revision: 8,
            committed_revision: 9,
          },
        },
      ],
      exercises: preTimeoutSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === -1 ? { ...s, id: 301, distance: 1.2 } : s
        ),
      })),
    };

    const mockInvalidate = invalidateExerciseCache as jest.MockedFunction<
      typeof invalidateExerciseCache
    >;
    mockInvalidate.mockClear();
    mockGetWorkout.mockResolvedValueOnce(committedRev9WithRow301);

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-distance-precision',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      // Must adopt server set ID 301 + rev 9 and invalidate caches immediately,
      // while keeping the workout open & dirty so 1.201 km is not lost.
      await waitFor(() => {
        expect(getStore().offlineBaseRevision).toBe(9);
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().session?.exercises[0]?.sets.map((s) => s.id)).toEqual([
        101, 301,
      ]);
      expect(
        getStore().session?.exercises[0]?.sets.find((s) => s.id === 301)
          ?.distance
      ).toBe(1.201);
      expect(mockInvalidate).toHaveBeenCalledWith(queryClient, '2026-12-09');
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('finishes a recovered WOD workout cleanly when only elapsed_seconds advances with no user edits', async () => {
    const sessionId = 'watch-finish-recovery-wod-elapsed-tick';
    const baseNow = Date.parse('2026-12-09T09:02:00.000Z');
    const startedAt = baseNow - 120_000;
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        workoutFormat: 'amrap',
        startedAt,
        intervalRoundsCompleted: 4,
        intervalRepsCompleted: 30,
        intervalStatus: 'rx',
        intervalScalingNotes: '',
        offlineBaseRevision: 8,
        hasUnsavedChanges: true,
      });
    });

    const preTimeoutState = getStore();
    const preTimeoutSession = preTimeoutState.session!;
    const runKey = preTimeoutState.runId!;
    // Original guarded PUT committed at elapsed_seconds = 120.
    const originalBody = buildActiveWorkoutUpdateBody(
      { ...preTimeoutState, session: preTimeoutSession },
      baseNow
    );
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: originalBody,
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: preTimeoutSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();

    const committedRev9At120s: PresetSessionResponse = {
      ...preTimeoutSession,
      revision: 9,
      activity_details: [
        {
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: staged!.attempt.mutationId!,
            base_revision: 8,
            committed_revision: 9,
          },
        },
        {
          detail_type: 'wod_score',
          detail_data: {
            workout_format: 'amrap',
            format: 'amrap',
            rounds_completed: 4,
            reps_completed: 30,
            elapsed_seconds: 120,
            status: 'rx',
          },
        },
      ],
    };

    // Advance wall clock by 5s (elapsed_seconds = 125) with zero user edits before recovery runs.
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(baseNow + 5_000);
    mockGetWorkout.mockResolvedValueOnce(committedRev9At120s);
    mockUpdateWorkout.mockImplementationOnce(async (_id, body) => ({
      ...committedRev9At120s,
      revision: 10,
      finished_at: body.finished_at ?? '2026-12-09T09:02:05.000Z',
    }));

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-wod-elapsed-tick',
          sessionId,
          finishedAt: '2026-12-09T09:02:05.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      // Must recover cleanly, stamp finished_at at rev 9 -> 10 (only 1 PUT: the finish stamp), and clear workout.
      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
        finished_at: expect.any(String),
      });
    } finally {
      nowSpy.mockRestore();
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('pins the reconciliation ServerConfig and aborts before staging or sending PUT if the active server changes during the reconciliation GET', async () => {
    const OTHER_CONFIG = {
      id: 'config-b',
      name: 'Other Server',
      url: 'https://other.example.com',
      apiKey: '',
    };
    await AsyncStorage.setItem(
      'serverConfigs',
      JSON.stringify([OWNER_CONFIG, OTHER_CONFIG])
    );
    await useActiveConfig(OWNER);

    const sessionId = 'watch-finish-server-switch-during-reconcile';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 88 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const preState = getStore();
    const runKey = preState.runId!;
    const staged = await activeWorkoutAutosave.stageGuardedPutAttempt({
      sessionId,
      runKey,
      baseRevision: 8,
      body: buildActiveWorkoutUpdateBody({
        ...preState,
        session: preState.session!,
      }),
      sentEntryIds: ['ex-uuid-1'],
      sentSetIds: [['101']],
      sentEntrySwapGenerations: {},
      priorMeta: {
        notes: null,
        description: null,
        entry_date: baseSession.entry_date,
        finished_at: null,
        activity_details: [],
      },
    });
    expect(staged).not.toBeNull();
    const initialAttemptIds = getStore().pendingAutosaveAttempts.map(
      (a) => a.attemptId
    );

    let getStarted = false;
    let releaseGet!: (value: PresetSessionResponse) => void;
    let getReleased = false;
    const getDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseGet = (value) => {
        if (!getReleased) {
          getReleased = true;
          resolve(value);
        }
      };
    });
    mockGetWorkout.mockImplementationOnce(() => {
      getStarted = true;
      return getDeferred;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-server-switch-during-reconcile',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(getStarted).toBe(true);
      });
      // Reconciliation GET must have received the pinned OWNER_CONFIG.
      expect(mockGetWorkout).toHaveBeenCalledWith(
        sessionId,
        expect.objectContaining({
          id: OWNER_CONFIG.id,
          url: OWNER_CONFIG.url,
        })
      );

      // Switch active server to OTHER_CONFIG while reconciliation GET is still pending.
      await useActiveConfig(OTHER_CONFIG.id);

      await act(async () => {
        releaseGet(baseSession);
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Must stop before staging a new attempt or sending any PUT to the new active server.
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(
        getStore().pendingAutosaveAttempts.map((a) => a.attemptId)
      ).toEqual(initialAttemptIds);
    } finally {
      releaseGet(baseSession);
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('invalidates entry-date and session caches after a clean guarded watch save even when the subsequent finish stamp fails', async () => {
    const sessionId = 'watch-finish-clean-guarded-cache-invalidate';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 92 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const savedRev9: PresetSessionResponse = {
      ...getStore().session!,
      revision: 9,
    };
    mockUpdateWorkout
      // 1st PUT: clean guarded save succeeds at rev 8 -> 9 (receives pinned OWNER_CONFIG).
      .mockResolvedValueOnce(savedRev9)
      // 2nd PUT: separate finish stamp fails.
      .mockRejectedValueOnce(new ApiError('Server Error', 500));

    const mockInvalidate = invalidateExerciseCache as jest.MockedFunction<
      typeof invalidateExerciseCache
    >;
    mockInvalidate.mockClear();

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-clean-guarded-cache-invalidate',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      act(() => {
        finishBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      });
      // Guarded PUT received pinned OWNER_CONFIG, and cache invalidation ran at the clean
      // guarded-save boundary even though the subsequent finish stamp failed.
      expect(mockUpdateWorkout.mock.calls[0]![2]).toEqual(
        expect.objectContaining({
          id: OWNER_CONFIG.id,
          url: OWNER_CONFIG.url,
        })
      );
      expect(mockInvalidate).toHaveBeenCalledWith(queryClient, '2026-12-09');
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().hasUnsavedChanges).toBe(false);
    } finally {
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('retries deferred live set completions and live stops once settlement storage restoration recovers, still honoring durable settlement checks', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-live-preflight-storage-recovery';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    // Fail detached settlement storage reads initially so ensureDetachedOpsRestored fails on first read.
    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const savedAfterSet: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? {
                ...s,
                weight: 95,
                reps: 8,
                completed_at: '2026-12-09T09:01:00.000Z',
              }
            : s
        ),
      })),
    };
    const stampedRev10: PresetSessionResponse = {
      ...savedAfterSet,
      revision: 10,
      finished_at: '2026-12-09T09:05:00.000Z',
    };
    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterSet)
      .mockResolvedValueOnce(stampedRev10);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Wait for initial mount restore attempt to hit the simulated storage failure.
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Fire a live set completion AND a live workout stop while settlement storage is unavailable.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-deferred-restore-1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onWorkoutStop', {
          clientId: 'stop-deferred-restore-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // While settlement storage is unavailable, neither event mutates the live workout or acks native.
      expect(getStore().completedSetIds['101']).toBeUndefined();
      expect(getStore().sessionId).toBe(sessionId);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Storage recovers: advancing the retry timer restores settlement state and replays
      // the deferred set completion followed by the deferred live stop automatically.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setCompleted',
        OWNER,
        'set-deferred-restore-1'
      );
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'stop-deferred-restore-1'
      );
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('aborts a guarded watch finish PUT if the live workout run ends while the post-stage ServerConfig recheck is pending', async () => {
    const sessionId = 'watch-finish-run-ends-during-post-stage-config';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 92 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    let clearedDuringPostStageCheck = false;
    let activeIdReads = 0;
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const prevSetItem = setItemMock.getMockImplementation();

    setItemMock.mockImplementation(async (key: string, value: string) => {
      const res = prevSetItem ? await prevSetItem(key, value) : undefined;
      if (
        value.includes('"pendingAutosaveAttempts"') &&
        value.includes('"baseRevision":8')
      ) {
        // Clear the ServerConfig cache once staging persists so the post-stage config check hits AsyncStorage.
        clearServerConfigCache();
      }
      return res;
    });
    getItemMock.mockImplementation(async (key: string) => {
      if (key === 'activeServerConfigId') {
        activeIdReads += 1;
        if (
          activeIdReads >= 2 &&
          !clearedDuringPostStageCheck &&
          getStore().pendingAutosaveAttempts.length > 0
        ) {
          clearedDuringPostStageCheck = true;
          act(() => {
            getStore().clearWorkout();
          });
        }
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-run-ends-post-stage',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });

      expect(clearedDuringPostStageCheck).toBe(true);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      if (prevSetItem) {
        setItemMock.mockImplementation(prevSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('does not apply a deferred live stop onto a resumed run of the same session after settlement storage recovers', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-stop-resumed-run';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    const run1Id = getStore().runId!;

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Fire live stop during run R1 while settlement storage is unavailable.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-deferred-run1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // User ends run R1 and resumes the SAME session as a new run R2 before storage recovers.
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout(baseSession);
      });
      const run2Id = getStore().runId!;
      expect(run2Id).not.toBe(run1Id);

      // Storage recovers and retry timer replays the deferred stop: R2 must remain untouched.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });

      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().runId).toBe(run2Id);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('does not clear a newer phone completion when a deferred live set undo replays after settlement storage recovers', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-undo-newer-completion';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const t1 = Date.parse('2026-12-09T09:01:00.000Z');
    const t2 = Date.parse('2026-12-09T09:02:00.000Z');
    const t3 = Date.parse('2026-12-09T09:03:00.000Z');
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().addSetToExercise('ex-uuid-1');
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': t1 },
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Fire two live undos while settlement storage is unavailable:
      // - set 101 is currently completed at t1
      // - set -1 is currently uncompleted (null)
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-deferred-101',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetUncompleted', {
          clientId: 'undo-deferred-temp',
          sessionId,
          setId: '-1',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Before storage recovers, the user re-completes set 101 at t2 and completes set -1 at t3 on the phone.
      act(() => {
        useActiveWorkoutStore.setState({
          completedSetIds: { '101': t2, '-1': t3 },
        });
      });

      // Storage recovers and retry timer replays both deferred undos: neither newer completion may be cleared.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(getStore().completedSetIds['-1']).toBe(t3);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('allows a deferred watch undo to clear a watch completion deferred during the same restore failure while serializing against a following deferred stop', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-complete-undo-stop-order';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const savedAfterComplete: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? {
                ...s,
                weight: 95,
                reps: 8,
                completed_at: '2026-12-09T09:01:00.000Z',
              }
            : s
        ),
      })),
    };
    const savedAfterUndo: PresetSessionResponse = {
      ...savedAfterComplete,
      revision: 10,
      exercises: savedAfterComplete.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const stampedRev11: PresetSessionResponse = {
      ...savedAfterUndo,
      revision: 11,
      finished_at: '2026-12-09T09:05:00.000Z',
    };

    let undoVerifyGetStarted = false;
    let releaseUndoVerifyGet!: (value: PresetSessionResponse) => void;
    let undoVerifyReleased = false;
    const undoVerifyDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseUndoVerifyGet = (value) => {
        if (!undoVerifyReleased) {
          undoVerifyReleased = true;
          resolve(value);
        }
      };
    });
    mockGetWorkout.mockImplementationOnce(() => {
      undoVerifyGetStarted = true;
      return undoVerifyDeferred;
    });

    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterComplete)
      .mockResolvedValueOnce(savedAfterUndo)
      .mockResolvedValueOnce(stampedRev11);

    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    const addEventListener = AppState.addEventListener as jest.Mock;
    const originalAddEventListener = addEventListener.getMockImplementation();
    addEventListener.mockImplementation(
      (_type: string, listener: (state: AppStateStatus) => void) => {
        appStateListeners.push(listener);
        return { remove: jest.fn() };
      }
    );

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Watch sends complete -> replay undo -> stop while settlement storage fails.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-pair-complete-1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetUncompleted', {
          clientId: 'set-pair-undo-1',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 9,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onWorkoutStop', {
          clientId: 'stop-after-pair-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Storage recovers: retry timer drains complete (PUT #1), then pauses on undo's verification GET.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(undoVerifyGetStarted).toBe(true);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);

      // A concurrent foreground flush must wait for the active drain instead of dispatching the deferred stop early.
      await act(async () => {
        for (const listener of appStateListeners) listener('active');
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);

      // Release undo verification GET: undo clears the paired watch completion (PUT #2),
      // THEN the deferred stop stamps finished_at (PUT #3) and finishes cleanly.
      await act(async () => {
        releaseUndoVerifyGet(savedAfterComplete);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(mockUpdateWorkout.mock.calls[2]![1]).toMatchObject({
        finished_at: expect.any(String),
      });
      expect(getStore().sessionId).toBeNull();
    } finally {
      releaseUndoVerifyGet(savedAfterComplete);
      if (originalAddEventListener) {
        addEventListener.mockImplementation(originalAddEventListener);
      } else {
        addEventListener.mockImplementation(() => ({ remove: jest.fn() }));
      }
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('does not route a run-bound deferred live completion to detached sync after its original run ends', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-complete-ended-run';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Live completion arrives while settlement storage fails -> deferred bound to run R1.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-deferred-ended-run1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // User ends run R1 before settlement storage recovers.
      act(() => {
        getStore().clearWorkout();
      });

      // Storage recovers and retry timer runs: deferred run-bound completion must NOT route to detached sync.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });

      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      // Stale run-bound completion is durably settled and acknowledged so native
      // redelivery cannot route into detached sync or mutate a resumed run.
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setCompleted',
        OWNER,
        'set-deferred-ended-run1'
      );

      // Resuming the same session and receiving a redelivery with no expectedRunKey
      // must still ignore the settled R1 completion.
      act(() => {
        getStore().startWorkout({ ...baseSession, revision: 9 });
      });
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-deferred-ended-run1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(getStore().completedSetIds['101']).toBeUndefined();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('keeps staged recovery proof and returns retryable when post-PUT ServerConfig verification is unavailable', async () => {
    const sessionId = 'watch-finish-post-put-config-unavailable';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().updateSetField('101', { weight: 92 });
      useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
    });

    const savedRev9: PresetSessionResponse = {
      ...getStore().session!,
      revision: 9,
    };
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let failServerConfigReads = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigReads &&
        (key === 'activeServerConfigId' || key === 'serverConfigs')
      ) {
        throw new Error('keychain unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });
    mockUpdateWorkout.mockImplementationOnce(async () => {
      // Simulate server config becoming unreadable right as the guarded PUT completes.
      failServerConfigReads = true;
      clearServerConfigCache();
      return savedRev9;
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-post-put-config-unavailable',
          sessionId,
          finishedAt: '2026-12-09T09:00:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn?.onPress?.();
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });

      // Must NOT adopt savedRev9, must NOT drop the staged receipt, and must NOT proceed to stampFromWrist.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().session?.revision).toBe(8);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
    } finally {
      failServerConfigReads = false;
      clearServerConfigCache();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      alertSpy.mockRestore();
    }
  });

  it('queues a fresh incoming live workoutStop behind an active deferred replay undo awaiting verification GET', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-fresh-stop-behind-deferred-undo';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const savedAfterComplete: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? {
                ...s,
                weight: 95,
                reps: 8,
                completed_at: '2026-12-09T09:01:00.000Z',
              }
            : s
        ),
      })),
    };
    const savedAfterUndo: PresetSessionResponse = {
      ...savedAfterComplete,
      revision: 10,
      exercises: savedAfterComplete.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const stampedRev11: PresetSessionResponse = {
      ...savedAfterUndo,
      revision: 11,
      finished_at: '2026-12-09T09:05:00.000Z',
    };

    let undoVerifyGetStarted = false;
    let releaseUndoVerifyGet!: (value: PresetSessionResponse) => void;
    let undoVerifyReleased = false;
    const undoVerifyDeferred = new Promise<PresetSessionResponse>((resolve) => {
      releaseUndoVerifyGet = (value) => {
        if (!undoVerifyReleased) {
          undoVerifyReleased = true;
          resolve(value);
        }
      };
    });
    mockGetWorkout.mockImplementationOnce(() => {
      undoVerifyGetStarted = true;
      return undoVerifyDeferred;
    });
    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterComplete)
      .mockResolvedValueOnce(savedAfterUndo)
      .mockResolvedValueOnce(stampedRev11);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Defer complete + replay undo while settlement storage is unavailable.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'fresh-stop-complete-1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetUncompleted', {
          clientId: 'fresh-stop-undo-1',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 9,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Storage recovers: drain saves complete (PUT #1) and pauses on undo verification GET.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });
      expect(undoVerifyGetStarted).toBe(true);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);

      // A fresh incoming live workoutStop arrives while the deferred undo is still awaiting GET.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'fresh-stop-after-restore-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });
      // Must wait behind the active deferred drain instead of finishing/clearing early.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);

      // Release undo verification GET: undo runs (PUT #2), then the queued fresh stop runs (PUT #3).
      await act(async () => {
        releaseUndoVerifyGet(savedAfterComplete);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(mockUpdateWorkout.mock.calls[2]![1]).toMatchObject({
        finished_at: expect.any(String),
        revision: 10,
      });
      expect(getStore().sessionId).toBeNull();
    } finally {
      releaseUndoVerifyGet(savedAfterComplete);
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('holds a following deferred workoutStop while a deferred replay undo awaits retry after a transient verification GET failure', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-stop-waits-on-undo-retry';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const savedAfterComplete: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? {
                ...s,
                weight: 95,
                reps: 8,
                completed_at: '2026-12-09T09:01:00.000Z',
              }
            : s
        ),
      })),
    };
    const savedAfterUndo: PresetSessionResponse = {
      ...savedAfterComplete,
      revision: 10,
      exercises: savedAfterComplete.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const stampedRev11: PresetSessionResponse = {
      ...savedAfterUndo,
      revision: 11,
      finished_at: '2026-12-09T09:05:00.000Z',
    };

    mockGetWorkout
      .mockRejectedValueOnce(new Error('transient verification timeout'))
      .mockResolvedValueOnce(savedAfterComplete);
    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterComplete)
      .mockResolvedValueOnce(savedAfterUndo)
      .mockResolvedValueOnce(stampedRev11);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'retry-gate-complete-1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetUncompleted', {
          clientId: 'retry-gate-undo-1',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 9,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onWorkoutStop', {
          clientId: 'retry-gate-stop-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Pass 1: storage recovers -> complete saves (PUT #1), undo verification GET fails transiently.
      // Deferred stop MUST remain queued instead of finishing the workout ahead of the retryable undo.
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().completedSetIds['101']).toBeDefined();

      // Pass 2: retry timer fires -> pending undo verification succeeds (PUT #2),
      // and the held deferred stop runs immediately after (PUT #3).
      await act(async () => {
        jest.advanceTimersByTime(5_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(mockUpdateWorkout.mock.calls[2]![1]).toMatchObject({
        finished_at: expect.any(String),
        revision: 10,
      });
      expect(getStore().sessionId).toBeNull();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('pairs a deferred watch undo with whichever earlier deferred completion actually applied when a replay completion follows it', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-complete-replay-then-undo';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const savedAfterComplete: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? {
                ...s,
                weight: 95,
                reps: 8,
                completed_at: '2026-12-09T09:01:00.000Z',
              }
            : s
        ),
      })),
    };
    const savedAfterUndo: PresetSessionResponse = {
      ...savedAfterComplete,
      revision: 10,
      exercises: savedAfterComplete.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };

    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterComplete)
      .mockResolvedValueOnce(savedAfterUndo);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Same restore outage queues [complete_1, complete_2(replay:true), uncomplete_1].
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'multi-pair-complete-1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetCompleted', {
          clientId: 'multi-pair-complete-2-replay',
          sessionId,
          setId: '101',
          weightKg: 90,
          reps: 6,
          replay: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetUncompleted', {
          clientId: 'multi-pair-undo-1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Storage recovers: complete_1 applies (PUT #1), complete_2(replay) is a no-op
      // on alreadyCompleted, and uncomplete_1 still resolves complete_1's timestamp and clears set 101 (PUT #2).
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(
        mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets![0]
      ).toMatchObject({ weight: 95, reps: 8 });
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(getStore().completedSetIds['101']).toBeUndefined();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('preserves FIFO ordering and completion pairing when watch complete, uncomplete, and stop arrive during a successful first settlement restore', async () => {
    const sessionId = 'watch-first-restore-complete-undo-stop';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let releaseRestoreRead!: () => void;
    let restoreReleased = false;
    const restoreGate = new Promise<string | null>((resolve) => {
      releaseRestoreRead = () => {
        if (!restoreReleased) {
          restoreReleased = true;
          resolve(null);
        }
      };
    });
    let heldFirstRead = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (key === opsKey && !heldFirstRead) {
        heldFirstRead = true;
        return restoreGate;
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const savedAfterComplete: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? {
                ...s,
                weight: 95,
                reps: 8,
                completed_at: '2026-12-09T09:01:00.000Z',
              }
            : s
        ),
      })),
    };
    const savedAfterUndo: PresetSessionResponse = {
      ...savedAfterComplete,
      revision: 10,
      exercises: savedAfterComplete.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const stampedRev11: PresetSessionResponse = {
      ...savedAfterUndo,
      revision: 11,
      finished_at: '2026-12-09T09:05:00.000Z',
    };
    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterComplete)
      .mockResolvedValueOnce(savedAfterUndo)
      .mockResolvedValueOnce(stampedRev11);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });

      // Fire complete -> uncomplete -> stop while the first restore read is still in flight.
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'first-restore-complete-1',
          sessionId,
          setId: '101',
          weightKg: 95,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetUncompleted', {
          clientId: 'first-restore-undo-1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onWorkoutStop', {
          clientId: 'first-restore-stop-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // First restore succeeds: events drain in strict FIFO with undo paired to complete_1.
      await act(async () => {
        releaseRestoreRead();
        for (let i = 0; i < 80; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(
        mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets![0]
      ).toMatchObject({ weight: 95, reps: 8 });
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(mockUpdateWorkout.mock.calls[2]![1]).toMatchObject({
        finished_at: expect.any(String),
        revision: 10,
      });
      expect(getStore().sessionId).toBeNull();
    } finally {
      releaseRestoreRead();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('queues a fresh incoming live set event behind a pending replay undo awaiting verification retry', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(Date.parse('2026-12-09T09:00:00.000Z'));
    const sessionId = 'watch-fresh-set-behind-pending-undo';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
      exercises: [
        {
          ...makeSession().exercises[0]!,
          sets: [
            { ...makeSession().exercises[0]!.sets[0]!, id: 101 },
            {
              ...makeSession().exercises[0]!.sets[0]!,
              id: 102,
              set_number: 2,
              weight: 70,
              reps: 8,
            },
          ],
        } as any,
      ],
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const serverRev8Completed101: PresetSessionResponse = {
      ...baseSession,
      revision: 8,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: '2026-12-09T09:01:00.000Z' } : s
        ),
      })),
    };
    const savedAfterUndoRev9: PresetSessionResponse = {
      ...serverRev8Completed101,
      revision: 9,
      exercises: serverRev8Completed101.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const savedAfterSet102Rev10: PresetSessionResponse = {
      ...savedAfterUndoRev9,
      revision: 10,
      exercises: savedAfterUndoRev9.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 102
            ? {
                ...s,
                weight: 75,
                reps: 8,
                completed_at: '2026-12-09T09:02:00.000Z',
              }
            : s
        ),
      })),
    };

    mockGetWorkout
      .mockRejectedValueOnce(new Error('transient verification error'))
      .mockResolvedValueOnce(serverRev8Completed101);
    mockUpdateWorkout
      .mockResolvedValueOnce(savedAfterUndoRev9)
      .mockResolvedValueOnce(savedAfterSet102Rev10);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Replay undo fails verification GET transiently and enters pendingLiveDetachedOpsRef.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'pending-undo-101',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().completedSetIds['101']).toBeDefined();

      // Fresh incoming live completion for set 102 must queue behind the pending undo.
      const set102CompletedAtIso = '2026-12-09T09:02:00.000Z';
      jest.setSystemTime(Date.parse(set102CompletedAtIso));
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'fresh-complete-102',
          sessionId,
          setId: '102',
          weightKg: 75,
          reps: 8,
          completedAt: set102CompletedAtIso,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().completedSetIds['102']).toBeUndefined();

      // Retry timer runs pending undo first (PUT #1), then immediately drains fresh set 102 (PUT #2).
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(
        mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![1]!
          .completed_at
      ).toBe(set102CompletedAtIso);
      expect(getStore().completedSetIds['101']).toBeUndefined();
      expect(getStore().completedSetIds['102']).toBeDefined();
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('drops and durably settles a pre-restore workoutStop if the original run ends and a new run resumes while resolving the active owner', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-stop-run-switch-during-owner-lookup';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    const run1Id = getStore().runId!;

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    clearServerConfigCache();
    let holdOwnerReads = true;
    let ownerGateHits = 0;
    let releaseOwnerRead!: () => void;
    let ownerReleased = false;
    const ownerGate = new Promise<string | null>((resolve) => {
      releaseOwnerRead = () => {
        if (!ownerReleased) {
          ownerReleased = true;
          resolve(OWNER);
        }
      };
    });
    getItemMock.mockImplementation(async (key: string) => {
      if (key === 'activeServerConfigId' && holdOwnerReads) {
        ownerGateHits += 1;
        return ownerGate;
      }
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    // Mount with owner lookup held so ownerRef.current is NOT yet cached when the stop fires.
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      const hitsAfterMount = ownerGateHits;
      expect(hitsAfterMount).toBeGreaterThanOrEqual(1);

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-during-owner-lookup-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      // Confirm handleWorkoutStop actually hit the uncached owner read gate.
      expect(ownerGateHits).toBeGreaterThan(hitsAfterMount);

      // While resolveActiveOwnerForDetached is pending, Run 1 ends and Run 2 resumes.
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout({ ...baseSession, revision: 9 });
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });
      const run2Id = getStore().runId!;
      expect(run2Id).not.toBe(run1Id);

      // Release owner lookup and recover storage: the old Run-1 stop must NOT bind to Run 2
      // and must be durably settled + acknowledged so redelivery cannot finish Run 2 either.
      holdOwnerReads = false;
      failDetachedReads = false;
      await act(async () => {
        releaseOwnerRead();
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 50; i += 1) await Promise.resolve();
      });

      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().runId).toBe(run2Id);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'stop-during-owner-lookup-1'
      );

      // Redelivering the same stale R1 stop without expectedRunKey still leaves Run 2 untouched.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-during-owner-lookup-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().runId).toBe(run2Id);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      holdOwnerReads = false;
      releaseOwnerRead();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('scopes a redelivered completion retry to its own pending entry without pulling an unrelated pending replay undo outside the serialized drain', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-redelivery-scoped-pending-op';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
      exercises: [
        {
          ...makeSession().exercises[0]!,
          sets: [
            { ...makeSession().exercises[0]!.sets[0]!, id: 101 },
            {
              ...makeSession().exercises[0]!.sets[0]!,
              id: 102,
              set_number: 2,
              weight: 70,
              reps: 8,
            },
          ],
        } as any,
      ],
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const savedAfter102Rev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101
            ? { ...s, completed_at: '2026-12-09T09:01:00.000Z' }
            : s.id === 102
              ? {
                  ...s,
                  weight: 75,
                  reps: 8,
                  completed_at: '2026-12-09T09:02:00.000Z',
                }
              : s
        ),
      })),
    };

    let rejectRetry102: ((err: Error) => void) | null = null;
    let retry102Started = false;
    let retry102Released = false;
    const releaseRetry102 = () => {
      if (retry102Released) return;
      retry102Released = true;
      const reject = rejectRetry102;
      rejectRetry102 = null;
      if (reject) {
        reject(new ApiError('Bad Gateway', 502));
      } else if (!retry102Started) {
        mockUpdateWorkout.mockReset();
      }
    };
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Step 1: set 102 completion fails save (offline) and enters pendingLiveDetachedOpsRef.
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'scoped-complete-102',
          sessionId,
          setId: '102',
          weightKg: 75,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Step 2: replay undo on set 101 (targeted against rev 9 after set 102) fails its verification GET transiently.
      mockGetWorkout.mockRejectedValueOnce(new Error('transient get failure'));
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'scoped-undo-101',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 9,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);

      // Step 3: redelivering scoped-complete-102 retries ONLY scoped-complete-102
      // inside the serialized drain (must NOT pull the unrelated scoped-undo-101
      // verification GET, and a fresh live stop arriving meanwhile must wait
      // behind the drain / pending undo instead of finishing early).
      mockUpdateWorkout.mockImplementationOnce(() => {
        retry102Started = true;
        return new Promise<PresetSessionResponse>((_resolve, reject) => {
          rejectRetry102 = reject;
        });
      });
      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'scoped-complete-102',
          sessionId,
          setId: '102',
          weightKg: 75,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);

      // Fresh stop arriving while scoped-complete-102 is in flight queues behind the drain.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'scoped-fresh-stop-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(getStore().sessionId).toBe(sessionId);

      // Even after the scoped redelivery fails again, scoped-undo-101 was NOT pulled
      // by scoped-complete-102 and the fresh stop remains held behind scoped-undo-101.
      await act(async () => {
        releaseRetry102();
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().sessionId).toBe(sessionId);

      // Step 4: retry pass runs scoped-complete-102 + scoped-undo-101 first,
      // then drains the held fresh stop cleanly.
      const savedAfterUndoRev10: PresetSessionResponse = {
        ...savedAfter102Rev9,
        revision: 10,
        exercises: savedAfter102Rev9.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) =>
            s.id === 101 ? { ...s, completed_at: null } : s
          ),
        })),
      };
      const stampedRev11: PresetSessionResponse = {
        ...savedAfterUndoRev10,
        revision: 11,
        finished_at: '2026-12-09T09:05:00.000Z',
      };
      mockGetWorkout.mockResolvedValueOnce(savedAfter102Rev9);
      mockUpdateWorkout
        .mockResolvedValueOnce(savedAfter102Rev9)
        .mockResolvedValueOnce(savedAfterUndoRev10)
        .mockResolvedValueOnce(stampedRev11);
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 80; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(5);
      expect(mockUpdateWorkout.mock.calls[3]![1]).toMatchObject({
        revision: 9,
      });
      expect(
        mockUpdateWorkout.mock.calls[3]![1].exercises![0]!.sets![0]!
          .completed_at
      ).toBeNull();
      expect(mockUpdateWorkout.mock.calls[4]![1]).toMatchObject({
        finished_at: expect.any(String),
        revision: 10,
      });
      expect(getStore().sessionId).toBeNull();
    } finally {
      releaseRetry102();
      await Promise.resolve();
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('does not immediately re-dispatch a newly failed deferred stop in the same flush pass when an earlier pending live stop existed for the same session', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-stop-entry-snapshot-backoff';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const serverRev8Completed101: PresetSessionResponse = {
      ...baseSession,
      revision: 8,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: '2026-12-09T09:01:00.000Z' } : s
        ),
      })),
    };
    const savedAfterUndoRev9: PresetSessionResponse = {
      ...serverRev8Completed101,
      revision: 9,
      exercises: serverRev8Completed101.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Step 1: stop S1 fails its finish stamp transiently (PUT #1) and enters pendingLiveStopsRef.
      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-s1-initial',
          sessionId,
          finishedAt: '2026-12-09T09:04:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Step 2: a replay undo fails GET transiently, and a newer stop S2 queues behind it.
      mockGetWorkout
        .mockRejectedValueOnce(new Error('transient get failure'))
        .mockResolvedValueOnce(serverRev8Completed101);
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-before-s2',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-s2-newer',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });

      // Step 3: retry pass verifies undo (PUT #2 -> rev 9), then drains S2 whose stamp PUT fails (PUT #3),
      // replacing S1 with S2 in pendingLiveStopsRef. flushPendingLiveStops must NOT immediately retry S2 (no PUT #4).
      mockUpdateWorkout
        .mockResolvedValueOnce(savedAfterUndoRev9)
        .mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 60; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(getStore().sessionId).toBe(sessionId);
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('deduplicates a redelivered workoutStop while its deferred finish PUT is already in flight inside the active drain', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-stop-inflight-drain-dedupe';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    let rejectStopPut: ((err: Error) => void) | null = null;
    let stopPutStarted = false;
    let stopPutReleased = false;
    const releaseStopPut = () => {
      if (stopPutReleased) return;
      stopPutReleased = true;
      const reject = rejectStopPut;
      rejectStopPut = null;
      if (reject) {
        reject(new ApiError('Bad Gateway', 502));
      } else if (!stopPutStarted) {
        mockUpdateWorkout.mockReset();
      }
    };
    mockCheckServerConnection.mockResolvedValue(true);
    mockUpdateWorkout.mockImplementationOnce(() => {
      stopPutStarted = true;
      return new Promise<PresetSessionResponse>((_resolve, reject) => {
        rejectStopPut = reject;
      });
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Defer stop during storage outage.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-inflight-dedupe-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Storage recovers: drain pops stop into activeEntry and starts PUT #1 (held).
      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Redeliver identical stop while PUT #1 is still in flight inside activeDrain.activeEntry.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-inflight-dedupe-1',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });

      // PUT #1 fails transiently: must NOT immediately re-dispatch a duplicate PUT #2 with zero backoff.
      await act(async () => {
        releaseStopPut();
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
    } finally {
      releaseStopPut();
      await Promise.resolve();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('durably settles and acks a superseded deferred live set undo on the same run so native redelivery cannot clear the newer completion', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-undo-superseded-settle';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const t1 = Date.parse('2026-12-09T09:01:00.000Z');
    const t2 = Date.parse('2026-12-09T09:02:00.000Z');
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': t1 },
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-superseded-same-run',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Phone replaces t1 with newer completion t2 before storage recovers.
      act(() => {
        useActiveWorkoutStore.setState({ completedSetIds: { '101': t2 } });
      });

      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'undo-superseded-same-run'
      );

      // Native redelivery without expectedCompletion must still not clear t2.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-superseded-same-run',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('durably settles and acks a deferred live set undo from an earlier run after a resumed run starts so native redelivery cannot clear the resumed set', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-undo-stale-run-settle';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const t1 = Date.parse('2026-12-09T09:01:00.000Z');
    const t2 = Date.parse('2026-12-09T09:05:00.000Z');
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': t1 },
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    const run1Id = getStore().runId!;

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-stale-run-r1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Run 1 ends and Run 2 resumes with set 101 completed at t2.
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout({ ...baseSession, revision: 9 });
        useActiveWorkoutStore.setState({
          completedSetIds: { '101': t2 },
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });
      expect(getStore().runId).not.toBe(run1Id);

      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'undo-stale-run-r1'
      );

      // Native redelivery without expectedRunKey must not clear Run 2's set.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-stale-run-r1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('reuses the resolved owner in handleWorkoutStop when an unrelated clear handoff is pending so a subsequent completion does not overtake a live stop', async () => {
    jest.useFakeTimers();
    const oldSessionId = 'watch-unrelated-clear-handoff-old';
    const newSessionId = 'watch-live-stop-ordering-new';
    const oldSession = makeSession({
      id: oldSessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const newSession = makeSession({
      id: newSessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });

    act(() => {
      getStore().startWorkout(oldSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failClearPersist = true;
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const prevSetItem = setItemMock.getMockImplementation();
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (
        failClearPersist &&
        key === '@SparkyFitness/active-workout' &&
        value.includes('"sessionId":null')
      ) {
        throw new Error('active workout clear persist unavailable');
      }
      if (prevSetItem) return prevSetItem(key, value);
      return undefined;
    });

    const oldFinishedRev9: PresetSessionResponse = {
      ...oldSession,
      revision: 9,
      finished_at: '2026-12-09T09:05:00.000Z',
    };
    const newServerRev8Completed101: PresetSessionResponse = {
      ...newSession,
      revision: 8,
      exercises: newSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: '2026-12-09T09:10:00.000Z' } : s
        ),
      })),
    };
    const newAfterUndoRev9: PresetSessionResponse = {
      ...newServerRev8Completed101,
      revision: 9,
      exercises: newServerRev8Completed101.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const newFinishedRev10: PresetSessionResponse = {
      ...newAfterUndoRev9,
      revision: 10,
      finished_at: '2026-12-09T09:12:00.000Z',
    };

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Step 1: Finish oldSession while clear-workout persistence fails so pendingClearHandoffsRef is non-empty.
      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockResolvedValueOnce(oldFinishedRev9);
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-old-pending-handoff',
          sessionId: oldSessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Step 2: Start newSession and create a pending replay undo awaiting verification retry.
      act(() => {
        getStore().startWorkout(newSession);
        getStore().completeSet('101');
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });
      mockGetWorkout
        .mockRejectedValueOnce(new Error('transient get failure'))
        .mockResolvedValueOnce(newServerRev8Completed101);
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-new-pending-verify',
          sessionId: newSessionId,
          setId: '101',
          replay: true,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });

      // Step 3: Fire live stop THEN a trailing completion for newSession while oldSession's handoff is still pending.
      // handleWorkoutStop must resolve the owner once so the completion cannot overtake the stop.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-new-before-complete',
          sessionId: newSessionId,
          finishedAt: '2026-12-09T09:12:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onSetCompleted', {
          clientId: 'late-complete-after-stop',
          sessionId: newSessionId,
          setId: '101',
          weightKg: 88,
          reps: 9,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });

      // Step 4: Drain on retry: undo (PUT #2) -> stop (PUT #3, set 101 still uncompleted) -> late complete settles stale (no PUT #4).
      failClearPersist = false;
      mockUpdateWorkout
        .mockResolvedValueOnce(newAfterUndoRev9)
        .mockResolvedValueOnce(newFinishedRev10);
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 80; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      const stopPutPayload = mockUpdateWorkout.mock.calls[2]?.[1] as {
        finished_at?: string | null;
        exercises?: {
          sets?: { id?: number; completed_at?: string | null }[];
        }[];
      };
      expect(stopPutPayload?.finished_at).toEqual(expect.any(String));
      expect(
        stopPutPayload?.exercises?.[0]?.sets?.find((s) => s.id === 101)
          ?.completed_at ?? null
      ).toBeNull();
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setCompleted',
        OWNER,
        'late-complete-after-stop'
      );
    } finally {
      failClearPersist = false;
      if (prevSetItem) {
        setItemMock.mockImplementation(prevSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('durably settles a live set event as stale without routing to detached sync when the active session switches from A to B while resolving the owner', async () => {
    jest.useFakeTimers();
    const sessionAId = 'watch-owner-switch-session-a';
    const sessionBId = 'watch-owner-switch-session-b';
    const sessionA = makeSession({
      id: sessionAId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const sessionB = makeSession({
      id: sessionBId,
      entry_date: '2026-12-09',
      revision: 3,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(sessionA);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    clearServerConfigCache();
    let holdOwnerReads = true;
    let ownerGateHits = 0;
    let releaseOwnerRead!: () => void;
    let ownerReleased = false;
    const ownerGate = new Promise<string | null>((resolve) => {
      releaseOwnerRead = () => {
        if (!ownerReleased) {
          ownerReleased = true;
          resolve(OWNER);
        }
      };
    });
    getItemMock.mockImplementation(async (key: string) => {
      if (key === 'activeServerConfigId' && holdOwnerReads) {
        ownerGateHits += 1;
        return ownerGate;
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      const hitsAfterMount = ownerGateHits;
      expect(hitsAfterMount).toBeGreaterThanOrEqual(1);

      await act(async () => {
        fire('onSetCompleted', {
          clientId: 'set-a-during-owner-switch',
          sessionId: sessionAId,
          setId: '101',
          weightKg: 90,
          reps: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(ownerGateHits).toBeGreaterThan(hitsAfterMount);

      // Switch from live session A to live session B while owner resolution is pending.
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout(sessionB);
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });

      holdOwnerReads = false;
      await act(async () => {
        releaseOwnerRead();
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(getStore().sessionId).toBe(sessionBId);
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setCompleted',
        OWNER,
        'set-a-during-owner-switch'
      );
    } finally {
      holdOwnerReads = false;
      releaseOwnerRead();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('does not deadlock the deferred preflight drain when a replay undo is redelivered while its verification GET is in flight and settlement-proof persistence fails', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-no-self-deadlock-replay-undo';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(baseSession);
      getStore().completeSet('101');
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const serverRev8Completed101: PresetSessionResponse = {
      ...baseSession,
      revision: 8,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: '2026-12-09T09:01:00.000Z' } : s
        ),
      })),
    };
    const savedAfterUndoRev9: PresetSessionResponse = {
      ...serverRev8Completed101,
      revision: 9,
      exercises: serverRev8Completed101.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) =>
          s.id === 101 ? { ...s, completed_at: null } : s
        ),
      })),
    };
    const savedFinishedRev10: PresetSessionResponse = {
      ...savedAfterUndoRev9,
      revision: 10,
      finished_at: '2026-12-09T09:05:00.000Z',
    };

    const revChainKey = watchDetachedRevChainKey(OWNER);
    let failSettlementWrite = false;
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const prevSetItem = setItemMock.getMockImplementation();
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failSettlementWrite && key === revChainKey) {
        throw new Error('settlement proof write temporarily unavailable');
      }
      if (prevSetItem) return prevSetItem(key, value);
      return undefined;
    });

    let resolveRetryGet!: (session: PresetSessionResponse) => void;
    const retryGetDeferred = new Promise<PresetSessionResponse>((resolve) => {
      resolveRetryGet = resolve;
    });
    mockCheckServerConnection.mockResolvedValue(true);
    mockGetWorkout
      .mockRejectedValueOnce(new Error('transient get failure'))
      .mockImplementationOnce(() => retryGetDeferred);

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Step 1: Initial replay undo fails GET transiently and enters pendingLiveDetachedOpsRef.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-no-deadlock-1',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);

      // Step 2: Retry pass enters drainDeferredLivePreflightEvents -> flushPendingLiveDetachedOps
      // and pauses on the held verification GET.
      failSettlementWrite = true;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(2);

      // Step 3: While verification GET is in flight inside the active drain, native redelivers
      // the same replay undo AND a following workoutStop arrives.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-no-deadlock-1',
          sessionId,
          setId: '101',
          replay: true,
          expectedRevision: 8,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        fire('onWorkoutStop', {
          clientId: 'stop-after-no-deadlock',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 24; i += 1) await Promise.resolve();
      });

      // Step 4: Verification GET resolves, undo PUT succeeds, settlement proof write fails
      // (leaving saveConfirmed=true in pendingLiveDetachedOpsRef). The drain must NOT deadlock
      // and must proceed to finish the following workoutStop cleanly.
      mockUpdateWorkout
        .mockResolvedValueOnce(savedAfterUndoRev9)
        .mockResolvedValueOnce(savedFinishedRev10);
      await act(async () => {
        resolveRetryGet(serverRev8Completed101);
        for (let i = 0; i < 80; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().sessionId).toBeNull();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'undo-no-deadlock-1'
      );

      // Step 5: Once settlement storage recovers, retry settles and acks the undo.
      failSettlementWrite = false;
      await act(async () => {
        jest.advanceTimersByTime(5_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'undo-no-deadlock-1'
      );
    } finally {
      failSettlementWrite = false;
      if (prevSetItem) {
        setItemMock.mockImplementation(prevSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('durably settles and acks a deferred live set undo for an initially incomplete set once superseded by a newer phone completion so redelivery cannot clear it', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-deferred-undo-null-superseded-settle';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const t2 = Date.parse('2026-12-09T09:02:00.000Z');
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        completedSetIds: {},
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    let failDetachedReads = true;
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    const revChainKey = watchDetachedRevChainKey(OWNER);
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    getItemMock.mockImplementation(async (key: string) => {
      if (failDetachedReads && (key === opsKey || key === revChainKey)) {
        throw new Error('storage temporarily unavailable');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Set 101 is incomplete when the deferred undo arrives (expectedCompletion.completedAt === null).
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-initially-incomplete-101',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Phone subsequently completes set 101 at t2 before storage recovers.
      act(() => {
        useActiveWorkoutStore.setState({ completedSetIds: { '101': t2 } });
      });

      failDetachedReads = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'undo-initially-incomplete-101'
      );

      // Native redelivery without expectedCompletion must still not clear t2.
      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-initially-incomplete-101',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('does not adopt a phone completion replacement made during uncached owner lookup as the deferred undo target', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-undo-arrival-completion-owner-gate';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const t1 = Date.parse('2026-12-09T09:01:00.000Z');
    const t2 = Date.parse('2026-12-09T09:02:00.000Z');
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': t1 },
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    clearServerConfigCache();
    let holdOwnerReads = true;
    let ownerGateHits = 0;
    let releaseOwnerRead!: () => void;
    let ownerReleased = false;
    const ownerGate = new Promise<string | null>((resolve) => {
      releaseOwnerRead = () => {
        if (!ownerReleased) {
          ownerReleased = true;
          resolve(OWNER);
        }
      };
    });
    getItemMock.mockImplementation(async (key: string) => {
      if (key === 'activeServerConfigId' && holdOwnerReads) {
        ownerGateHits += 1;
        return ownerGate;
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      const hitsAfterMount = ownerGateHits;
      expect(hitsAfterMount).toBeGreaterThanOrEqual(1);

      await act(async () => {
        fire('onSetUncompleted', {
          clientId: 'undo-during-owner-lookup-t1',
          sessionId,
          setId: '101',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(ownerGateHits).toBeGreaterThan(hitsAfterMount);

      // Phone replaces t1 with newer completion t2 while owner lookup is still pending.
      act(() => {
        useActiveWorkoutStore.setState({ completedSetIds: { '101': t2 } });
      });

      holdOwnerReads = false;
      await act(async () => {
        releaseOwnerRead();
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(getStore().completedSetIds['101']).toBe(t2);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'setUncompleted',
        OWNER,
        'undo-during-owner-lookup-t1'
      );
    } finally {
      holdOwnerReads = false;
      releaseOwnerRead();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('durably settles a live workoutStop as stale without routing to detached sync when the active session switches from A to B while resolving the owner', async () => {
    jest.useFakeTimers();
    const sessionAId = 'watch-stop-owner-switch-session-a';
    const sessionBId = 'watch-stop-owner-switch-session-b';
    const sessionA = makeSession({
      id: sessionAId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const sessionB = makeSession({
      id: sessionBId,
      entry_date: '2026-12-09',
      revision: 3,
      finished_at: null,
    });
    act(() => {
      getStore().startWorkout(sessionA);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    clearServerConfigCache();
    let holdOwnerReads = true;
    let ownerGateHits = 0;
    let releaseOwnerRead!: () => void;
    let ownerReleased = false;
    const ownerGate = new Promise<string | null>((resolve) => {
      releaseOwnerRead = () => {
        if (!ownerReleased) {
          ownerReleased = true;
          resolve(OWNER);
        }
      };
    });
    getItemMock.mockImplementation(async (key: string) => {
      if (key === 'activeServerConfigId' && holdOwnerReads) {
        ownerGateHits += 1;
        return ownerGate;
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      const hitsAfterMount = ownerGateHits;
      expect(hitsAfterMount).toBeGreaterThanOrEqual(1);

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-a-during-owner-switch',
          sessionId: sessionAId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(ownerGateHits).toBeGreaterThan(hitsAfterMount);

      // Switch from live session A to live session B while owner lookup is pending.
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout(sessionB);
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });

      holdOwnerReads = false;
      await act(async () => {
        releaseOwnerRead();
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(getStore().sessionId).toBe(sessionBId);
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        'stop-a-during-owner-switch'
      );
    } finally {
      holdOwnerReads = false;
      releaseOwnerRead();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('carries the pinned ServerConfig through the queued finish stamp and aborts if the active server changes before stamping', async () => {
    const OTHER_CONFIG = {
      id: 'config-b',
      name: 'Other Server',
      url: 'https://other.example.com',
      apiKey: '',
    };
    await AsyncStorage.setItem(
      'serverConfigs',
      JSON.stringify([OWNER_CONFIG, OTHER_CONFIG])
    );
    await useActiveConfig(OWNER);

    const sessionId = 'watch-finish-stamp-pinned-config';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const savedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      exercises: baseSession.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === 101 ? { ...s, weight: 88 } : s)),
      })),
    };
    const stampedRev10: PresetSessionResponse = {
      ...savedRev9,
      revision: 10,
      finished_at: '2026-12-09T09:05:00.000Z',
    };

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      // Part 1: unchanged server passes pinned OWNER_CONFIG to both the guarded save PUT and the stamp PUT.
      act(() => {
        getStore().startWorkout(baseSession);
        getStore().updateSetField('101', { weight: 88 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });
      mockUpdateWorkout
        .mockResolvedValueOnce(savedRev9)
        .mockResolvedValueOnce(stampedRev10);

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-stamp-pinned-ok',
          sessionId,
          finishedAt: '2026-12-09T09:05:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      const finishBtn1 = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Finish Workout'
      );
      await act(async () => {
        finishBtn1?.onPress?.();
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      });
      expect(mockUpdateWorkout.mock.calls[0]![2]).toEqual(
        expect.objectContaining({ id: OWNER_CONFIG.id, url: OWNER_CONFIG.url })
      );
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        finished_at: expect.any(String),
        revision: 9,
      });
      expect(mockUpdateWorkout.mock.calls[1]![2]).toEqual(
        expect.objectContaining({ id: OWNER_CONFIG.id, url: OWNER_CONFIG.url })
      );

      // Part 2: switching active server before the queued stamp reaches saveQueue aborts without stamping the new server.
      mockUpdateWorkout.mockClear();
      alertSpy.mockClear();
      const session2Id = 'watch-finish-stamp-server-switch';
      const baseSession2 = makeSession({
        id: session2Id,
        entry_date: '2026-12-09',
        revision: 8,
        finished_at: null,
      });
      const saved2Rev9: PresetSessionResponse = {
        ...baseSession2,
        revision: 9,
      };
      act(() => {
        getStore().startWorkout(baseSession2);
        getStore().updateSetField('101', { weight: 90 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });

      let resolveSavePut: ((value: PresetSessionResponse) => void) | null =
        null;
      let savePutStarted = false;
      let savePutReleased = false;
      const releaseSavePut = () => {
        if (savePutReleased) return;
        savePutReleased = true;
        const resolve = resolveSavePut;
        resolveSavePut = null;
        if (resolve) {
          resolve(saved2Rev9);
        } else if (!savePutStarted) {
          mockUpdateWorkout.mockReset();
        }
      };
      mockUpdateWorkout.mockImplementationOnce(() => {
        savePutStarted = true;
        return new Promise<PresetSessionResponse>((resolve) => {
          resolveSavePut = resolve;
        });
      });

      try {
        await act(async () => {
          fire('onWorkoutStop', {
            clientId: 'stop-stamp-server-switch',
            sessionId: session2Id,
            finishedAt: '2026-12-09T09:10:00.000Z',
            expectedRevision: 8,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        });
        await waitFor(() => {
          expect(alertSpy).toHaveBeenCalledTimes(1);
        });
        const finishBtn2 = alertSpy.mock.calls[0][2]?.find(
          (b) => b.text === 'Finish Workout'
        );
        act(() => {
          finishBtn2?.onPress?.();
        });
        await waitFor(() => {
          expect(savePutStarted).toBe(true);
        });

        // Queue a deterministic server switch strictly behind the guarded save on saveQueue
        // so the guarded save completes on OWNER_CONFIG, then stampFromWrist enters saveQueue
        // after switching to OTHER_CONFIG and aborts without sending PUT #2.
        let switchedBeforeStamp = false;
        const switchTurn = activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => {
            await useActiveConfig(OTHER_CONFIG.id);
            switchedBeforeStamp = true;
          }
        );
        await act(async () => {
          releaseSavePut();
          await switchTurn;
          await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
            async () => undefined
          );
        });

        expect(switchedBeforeStamp).toBe(true);
        // Guarded save was PUT #1; stamp PUT must NOT be dispatched to OTHER_CONFIG.
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      } finally {
        releaseSavePut();
        await Promise.resolve();
      }

      // Part 3: if stamp PUT hits 409 and active server switches to OTHER_CONFIG while
      // the 409 reconciliation GET (which reports finished_at) is pending, stampFromWrist
      // must NOT clear the live workout or invoke the completion callback.
      await useActiveConfig(OWNER);
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockClear();
      alertSpy.mockClear();
      const session3Id = 'watch-finish-stamp-409-server-switch';
      const baseSession3 = makeSession({
        id: session3Id,
        entry_date: '2026-12-09',
        revision: 8,
        finished_at: null,
      });
      const finished3Rev9: PresetSessionResponse = {
        ...baseSession3,
        revision: 9,
        finished_at: '2026-12-09T09:15:00.000Z',
      };
      act(() => {
        getStore().startWorkout(baseSession3);
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });

      let resolveReconcileGet: ((value: PresetSessionResponse) => void) | null =
        null;
      let reconcileGetStarted = false;
      let reconcileGetReleased = false;
      const releaseReconcileGet = () => {
        if (reconcileGetReleased) return;
        reconcileGetReleased = true;
        const resolve = resolveReconcileGet;
        resolveReconcileGet = null;
        if (resolve) {
          resolve(finished3Rev9);
        } else if (!reconcileGetStarted) {
          mockGetWorkout.mockReset();
        }
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));
      mockGetWorkout.mockImplementationOnce(() => {
        reconcileGetStarted = true;
        return new Promise<PresetSessionResponse>((resolve) => {
          resolveReconcileGet = resolve;
        });
      });

      try {
        await act(async () => {
          fire('onWorkoutStop', {
            clientId: 'stop-stamp-409-server-switch',
            sessionId: session3Id,
            finishedAt: '2026-12-09T09:15:00.000Z',
            expectedRevision: 8,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        });
        await waitFor(() => {
          expect(reconcileGetStarted).toBe(true);
        });

        await useActiveConfig(OTHER_CONFIG.id);
        await act(async () => {
          releaseReconcileGet();
          await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
            async () => undefined
          );
        });

        // Workout must remain live (not cleared) after server switch during 409 reconciliation GET.
        expect(getStore().sessionId).toBe(session3Id);
      } finally {
        releaseReconcileGet();
        await Promise.resolve();
      }

      // Part 4: unfinished rev-9 409 reconciliation GET must NOT present a conflict alert when
      // the active server switched during the GET, and MUST present one when the server did not switch.
      await useActiveConfig(OWNER);
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockClear();
      alertSpy.mockClear();
      const session4Id = 'watch-finish-stamp-409-unfinished-switch';
      const baseSession4 = makeSession({
        id: session4Id,
        entry_date: '2026-12-09',
        revision: 8,
        finished_at: null,
      });
      const unfinished4Rev9: PresetSessionResponse = {
        ...baseSession4,
        revision: 9,
        finished_at: null,
      };
      act(() => {
        getStore().startWorkout(baseSession4);
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });

      let resolveUnfinishedGet:
        ((value: PresetSessionResponse) => void) | null = null;
      let unfinishedGetStarted = false;
      let unfinishedGetReleased = false;
      const releaseUnfinishedGet = () => {
        if (unfinishedGetReleased) return;
        unfinishedGetReleased = true;
        const resolve = resolveUnfinishedGet;
        resolveUnfinishedGet = null;
        if (resolve) {
          resolve(unfinished4Rev9);
        } else if (!unfinishedGetStarted) {
          mockGetWorkout.mockReset();
        }
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));
      mockGetWorkout.mockImplementationOnce(() => {
        unfinishedGetStarted = true;
        return new Promise<PresetSessionResponse>((resolve) => {
          resolveUnfinishedGet = resolve;
        });
      });
      try {
        await act(async () => {
          fire('onWorkoutStop', {
            clientId: 'stop-stamp-409-unfinished-switched',
            sessionId: session4Id,
            finishedAt: '2026-12-09T09:18:00.000Z',
            expectedRevision: 8,
            conflictRetryConfirmed: true,
            ownerId: OWNER,
            allowDetachedSync: true,
          });
        });
        await waitFor(() => {
          expect(unfinishedGetStarted).toBe(true);
        });
        await useActiveConfig(OTHER_CONFIG.id);
        await act(async () => {
          releaseUnfinishedGet();
          await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
            async () => undefined
          );
        });
        expect(alertSpy).not.toHaveBeenCalled();
        expect(getStore().sessionId).toBe(session4Id);
      } finally {
        releaseUnfinishedGet();
        await Promise.resolve();
      }

      // Without a server switch, the same unfinished rev-9 409 reconciliation GET presents the conflict alert.
      await useActiveConfig(OWNER);
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockClear();
      alertSpy.mockClear();
      const session5Id = 'watch-finish-stamp-409-unfinished-same-server';
      const baseSession5 = makeSession({
        id: session5Id,
        entry_date: '2026-12-09',
        revision: 8,
        finished_at: null,
      });
      const unfinished5Rev9: PresetSessionResponse = {
        ...baseSession5,
        revision: 9,
        finished_at: null,
      };
      act(() => {
        getStore().startWorkout(baseSession5);
        useActiveWorkoutStore.setState({
          hasUnsavedChanges: false,
          offlineBaseRevision: null,
        });
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(unfinished5Rev9);
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-stamp-409-unfinished-same',
          sessionId: session5Id,
          finishedAt: '2026-12-09T09:20:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });
      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
      });
      expect(getStore().sessionId).toBe(session5Id);
    } finally {
      alertSpy.mockRestore();
      await useActiveConfig(OWNER);
      view.unmount();
    }
  });

  it('preserves the revision guard and completes local handoff without re-stamping when post-stamp config verification is transiently unavailable', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-stamp-post-config-unavailable';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:25:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let failServerConfigRead = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigRead &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        throw new Error('transient secure storage read error');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Stamp PUT succeeds (rev 8 -> 9), then post-stamp config verification fails transiently.
      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(async () => {
        clearServerConfigCache();
        failServerConfigRead = true;
        return stampedRev9;
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-post-config-unavailable',
          sessionId,
          finishedAt: '2026-12-09T09:25:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      // Workout remains live (not cleared while config is unverified) with revision guard pinned to rev 9.
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().session?.finished_at).toBe('2026-12-09T09:25:00.000Z');

      // Once config storage recovers, retry completes local handoff WITHOUT sending a second stamp PUT.
      failServerConfigRead = false;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBeNull();
    } finally {
      failServerConfigRead = false;
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('keeps confirmed post-stamp handoff across same-account enabled suspension without re-stamping or conflict alert', async () => {
    const sessionId = 'watch-stamp-post-config-enabled-toggle';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:27:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let failServerConfigRead = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigRead &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        throw new Error('transient secure storage read error');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view = renderHook(
      ({ isEnabled }: { isEnabled: boolean }) =>
        useWatchWorkoutBridge(isEnabled, true),
      { initialProps: { isEnabled: true } }
    );
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(async () => {
        clearServerConfigCache();
        failServerConfigRead = true;
        return stampedRev9;
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-post-config-enabled-toggle',
          sessionId,
          finishedAt: '2026-12-09T09:27:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(alertSpy).not.toHaveBeenCalled();

      // Suspend bridge on the same account (enabled: true -> false), recover config storage,
      // and re-enable (enabled: false -> true): local handoff finishes cleanly without re-stamping
      // or presenting a revision-mismatch conflict alert.
      act(() => {
        view.rerender({ isEnabled: false });
      });
      failServerConfigRead = false;
      act(() => {
        view.rerender({ isEnabled: true });
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
    } finally {
      failServerConfigRead = false;
      alertSpy.mockRestore();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('routes a concurrently queued confirmed stop redelivery into deferred handoff instead of a rev-mismatch conflict after post-stamp config unavailability', async () => {
    const sessionId = 'watch-stamp-concurrent-redelivery-unavailable';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:29:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let failNextServerConfigReads = 0;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failNextServerConfigReads > 0 &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        failNextServerConfigReads -= 1;
        throw new Error('transient secure storage read error');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    let resolveStampPut: ((value: PresetSessionResponse) => void) | null = null;
    let stampPutStarted = false;
    let stampPutReleased = false;
    const releaseStampPut = () => {
      if (stampPutReleased) return;
      stampPutReleased = true;
      const resolve = resolveStampPut;
      resolveStampPut = null;
      if (resolve) {
        clearServerConfigCache();
        // Fail only stop #1's post-stamp config verification so stop #1 records
        // `confirmedStampAwaitingConfigRef` and rev 9 before releasing saveQueue.
        failNextServerConfigReads = 1;
        resolve(stampedRev9);
      }
    };

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(() => {
        stampPutStarted = true;
        return new Promise<PresetSessionResponse>((resolve) => {
          resolveStampPut = resolve;
        });
      });

      // Stop #1 enters stampFromWrist and holds saveQueue while its stamp PUT is in flight.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-concurrent-1',
          sessionId,
          finishedAt: '2026-12-09T09:29:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(stampPutStarted).toBe(true);
      });

      // While stop #1 is in flight, watch redelivers stop #2 (rev 8), which passes
      // pre-lock checks before stop #1 records confirmedStampAwaitingConfigRef and
      // waits behind stop #1 on saveQueue.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-concurrent-2',
          sessionId,
          finishedAt: '2026-12-09T09:29:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      await act(async () => {
        releaseStampPut();
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
    } finally {
      releaseStampPut();
      failNextServerConfigReads = 0;
      alertSpy.mockRestore();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view.unmount();
    }
  });

  it('persists confirmed stamp handoff across cold restart and clears without re-stamping or opening conflict review while rejecting replacement runs', async () => {
    const sessionId = 'watch-stamp-cold-restart-handoff';
    const stopId = 'stop-cold-restart-handoff-1';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:31:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    const originalRunId = getStore().runId;

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let failServerConfigRead = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigRead &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        throw new Error('transient secure storage read error');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view1 = renderHook(() => useWatchWorkoutBridge(true, true));
    let view2: ReturnType<typeof renderHook> | null = null;
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(async () => {
        clearServerConfigCache();
        failServerConfigRead = true;
        return stampedRev9;
      });

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:31:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().session?.finished_at).toBe('2026-12-09T09:31:00.000Z');
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(getStore().confirmedWatchStampHandoff).toEqual({
        sessionId,
        runId: originalRunId,
        startedAt: getStore().startedAt,
        ownerId: OWNER,
        stopOpId: stopId,
        fromRevision: 8,
        stampedRevision: 9,
        finishedAt: '2026-12-09T09:31:00.000Z',
      });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const persistedRaw = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persistedRaw).toBeTruthy();

      // Simulate cold restart: unmount bridge (wiping in-memory refs) and
      // rehydrate the active-workout store from persisted AsyncStorage.
      view1.unmount();
      failServerConfigRead = false;
      clearServerConfigCache();
      act(() => {
        useActiveWorkoutStore.setState({
          sessionId: null,
          runId: null,
          session: null,
          offlineBaseRevision: null,
          confirmedWatchStampHandoff: null,
        });
      });
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        persistedRaw!
      );

      const restartedOnWatchFinished = jest.fn();
      view2 = renderHook(() =>
        useWatchWorkoutBridge(true, true, undefined, restartedOnWatchFinished)
      );
      await act(async () => {
        await useActiveWorkoutStore.persist.rehydrate();
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(getStore().runId).toBe(originalRunId);
      expect(getStore().confirmedWatchStampHandoff?.stopOpId).toBe(stopId);

      // Android redelivers the unacknowledged rev-8 stop after restart:
      // completes local clear with zero extra GET/PUTs and zero conflict alert.
      mockGetWorkout.mockClear();
      mockUpdateWorkout.mockClear();
      alertSpy.mockClear();
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:31:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
      });
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(restartedOnWatchFinished).toHaveBeenCalledTimes(1);

      // Replacement run check: starting a replacement run for the same session
      // clears confirmedWatchStampHandoff and never silently clears the new run.
      const replacementSession = makeSession({
        id: sessionId,
        entry_date: '2026-12-09',
        revision: 9,
        finished_at: null,
      });
      act(() => {
        getStore().startWorkout(replacementSession);
        useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
      });
      expect(getStore().runId).not.toBe(originalRunId);
      expect(getStore().confirmedWatchStampHandoff).toBeNull();
      restartedOnWatchFinished.mockClear();
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: 'stop-replacement-other',
          sessionId,
          finishedAt: '2026-12-09T09:31:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });
      expect(getStore().sessionId).toBe(sessionId);
      expect(restartedOnWatchFinished).not.toHaveBeenCalled();
    } finally {
      failServerConfigRead = false;
      alertSpy.mockRestore();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view1.unmount();
      view2?.unmount();
    }
  });

  it('does not delete a pending post-stamp handoff retry entry when a redelivered stop arrives before persistence succeeds', async () => {
    jest.useFakeTimers();
    const sessionId = 'watch-stamp-handoff-redelivery-preserves-retry';
    const stopId = 'stop-handoff-preserve-1';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:35:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const prevSetItem = setItemMock.getMockImplementation();
    let failServerConfigRead = false;
    let failWorkoutStorePersist = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigRead &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        throw new Error('transient secure storage read error');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (failWorkoutStorePersist && key === '@SparkyFitness/active-workout') {
        throw new Error('disk full during post-stamp handoff persist');
      }
      if (prevSetItem) return prevSetItem(key, value);
      return undefined;
    });

    const view = renderHook(() => useWatchWorkoutBridge(true, true));
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Step 1: Stamp commits rev 9, post-stamp config lookup fails transiently.
      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(async () => {
        clearServerConfigCache();
        failServerConfigRead = true;
        return stampedRev9;
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:35:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Step 2: User makes a dirty phone edit, config recovers, but persisting
      // pendingWatchPostStampFinish fails -> returns retryable_handoff and keeps
      // postStampHandoffOnly: true in pendingLiveStopsRef.
      act(() => {
        getStore().updateSetField('101', { weight: 99 });
      });
      failServerConfigRead = false;
      failWorkoutStorePersist = true;
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });
      expect(getStore().pendingWatchPostStampFinish?.sessionId).toBe(sessionId);
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        stopId
      );

      // Step 3: Redeliver the same stop while persistence is still failing —
      // it must NOT remove the pending postStampHandoffOnly retry entry.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:35:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        stopId
      );

      // Step 4: Persistence recovers — the scheduled retry completes durable
      // settlement and acknowledges the native stop with zero extra PUTs.
      failWorkoutStorePersist = false;
      await act(async () => {
        jest.advanceTimersByTime(5_000);
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutStop',
        OWNER,
        stopId
      );
    } finally {
      failServerConfigRead = false;
      failWorkoutStorePersist = false;
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      if (prevSetItem) {
        setItemMock.mockImplementation(prevSetItem);
      } else {
        setItemMock.mockReset();
      }
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('completes persisted confirmed stamp handoff when stop redelivers before workout-store hydration while still rejecting replacement runs', async () => {
    const sessionId = 'watch-stamp-prehydration-cold-restart';
    const stopId = 'stop-prehydration-cold-restart-1';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:38:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });
    const originalRunId = getStore().runId;

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    let failServerConfigRead = false;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigRead &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        throw new Error('transient secure storage read error');
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });

    const view1 = renderHook(() => useWatchWorkoutBridge(true, true));
    let view2: ReturnType<typeof renderHook> | null = null;
    let view3: ReturnType<typeof renderHook> | null = null;
    let hasHydratedSpy: jest.SpyInstance | null = null;
    let onFinishHydrationSpy: jest.SpyInstance | null = null;
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(async () => {
        clearServerConfigCache();
        failServerConfigRead = true;
        return stampedRev9;
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:38:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().confirmedWatchStampHandoff?.stopOpId).toBe(stopId);
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const persistedRaw = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persistedRaw).toBeTruthy();

      // Cold restart: unmount bridge, recover config storage, and hold
      // workout-store hydration while Android redelivers the rev-8 stop.
      view1.unmount();
      failServerConfigRead = false;
      clearServerConfigCache();
      act(() => {
        useActiveWorkoutStore.setState({
          sessionId: null,
          runId: null,
          session: null,
          offlineBaseRevision: null,
          confirmedWatchStampHandoff: null,
        });
      });

      let finishHydration: (() => void) | undefined;
      hasHydratedSpy = jest
        .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
        .mockReturnValue(false);
      onFinishHydrationSpy = jest
        .spyOn(useActiveWorkoutStore.persist, 'onFinishHydration')
        .mockImplementation((listener) => {
          finishHydration = () => listener(useActiveWorkoutStore.getState());
          return () => undefined;
        });

      const restartedOnWatchFinished = jest.fn();
      mockGetWorkout.mockClear();
      mockUpdateWorkout.mockClear();
      mockAckDetachedWorkoutEvent.mockClear();
      alertSpy.mockClear();

      view2 = renderHook(() =>
        useWatchWorkoutBridge(true, true, undefined, restartedOnWatchFinished)
      );
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      // Redeliver rev-8 stop BEFORE hydration completes -> queued with preHydration: true.
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:38:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      // Now rehydrate the persisted workout store (rev 9 + confirmedWatchStampHandoff)
      // and release hydration: must clear cleanly with 0 PUTs and 0 conflict alerts.
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        persistedRaw!
      );
      hasHydratedSpy.mockReturnValue(true);
      await act(async () => {
        await useActiveWorkoutStore.persist.rehydrate();
        finishHydration?.();
        for (let i = 0; i < 32; i += 1) await Promise.resolve();
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          stopId
        );
      });
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(restartedOnWatchFinished).toHaveBeenCalledTimes(1);

      // Replacement run check: a pre-hydration rev-8 stop must NOT clear a
      // replacement run (new runId, no matching confirmedWatchStampHandoff).
      view2.unmount();
      view2 = null;
      const replacementStopId = 'stop-prehydration-replacement-1';
      let finishReplacementHydration: (() => void) | undefined;
      hasHydratedSpy.mockReturnValue(false);
      onFinishHydrationSpy.mockImplementation((listener) => {
        finishReplacementHydration = () =>
          listener(useActiveWorkoutStore.getState());
        return () => undefined;
      });
      const replacementOnWatchFinished = jest.fn();
      mockUpdateWorkout.mockClear();
      mockAckDetachedWorkoutEvent.mockClear();
      alertSpy.mockClear();

      view3 = renderHook(() =>
        useWatchWorkoutBridge(true, true, undefined, replacementOnWatchFinished)
      );
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: replacementStopId,
          sessionId,
          finishedAt: '2026-12-09T09:38:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(mockAckDetachedWorkoutEvent).not.toHaveBeenCalled();

      hasHydratedSpy.mockReturnValue(true);
      await act(async () => {
        getStore().startWorkout(
          makeSession({
            id: sessionId,
            entry_date: '2026-12-09',
            revision: 9,
            finished_at: null,
          })
        );
        useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
        finishReplacementHydration?.();
        for (let i = 0; i < 32; i += 1) await Promise.resolve();
      });

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledTimes(1);
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          replacementStopId
        );
      });
      expect(getStore().runId).not.toBe(originalRunId);
      expect(getStore().sessionId).toBe(sessionId);
      expect(replacementOnWatchFinished).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    } finally {
      failServerConfigRead = false;
      hasHydratedSpy?.mockRestore();
      onFinishHydrationSpy?.mockRestore();
      alertSpy.mockRestore();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      view1.unmount();
      view2?.unmount();
      view3?.unmount();
    }
  });

  it('preserves preHydration flag when store hydration completes during the stop owner lookup', async () => {
    const sessionId = 'watch-stamp-hydration-during-owner-lookup';
    const stopId = 'stop-hydration-mid-owner-1';
    const baseSession = makeSession({
      id: sessionId,
      entry_date: '2026-12-09',
      revision: 8,
      finished_at: null,
    });
    const stampedRev9: PresetSessionResponse = {
      ...baseSession,
      revision: 9,
      finished_at: '2026-12-09T09:42:00.000Z',
    };
    act(() => {
      getStore().startWorkout(baseSession);
      useActiveWorkoutStore.setState({
        hasUnsavedChanges: false,
        offlineBaseRevision: null,
      });
    });

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const getItemMock = AsyncStorage.getItem as jest.Mock;
    const prevGetItem = getItemMock.getMockImplementation();
    const setItemMock = AsyncStorage.setItem as jest.Mock;
    const prevSetItem = setItemMock.getMockImplementation();
    const opsKey = watchDetachedWorkoutOpsKey(OWNER);
    let failServerConfigRead = false;
    let completeHydrationOnNextActiveIdRead: (() => Promise<void>) | null =
      null;
    let hydrationCompletedDuringOwnerLookup = false;
    let persistedPreHydrationOnStop: boolean | undefined;
    getItemMock.mockImplementation(async (key: string) => {
      if (
        failServerConfigRead &&
        (key === 'serverConfigs' || key === 'activeServerConfigId')
      ) {
        throw new Error('transient secure storage read error');
      }
      if (
        key === 'activeServerConfigId' &&
        completeHydrationOnNextActiveIdRead != null
      ) {
        const trigger = completeHydrationOnNextActiveIdRead;
        completeHydrationOnNextActiveIdRead = null;
        hydrationCompletedDuringOwnerLookup = true;
        await trigger();
      }
      if (prevGetItem) return prevGetItem(key);
      return null;
    });
    setItemMock.mockImplementation(async (key: string, value: string) => {
      if (key === opsKey) {
        try {
          const parsed = JSON.parse(value) as {
            kind?: string;
            opId?: string;
            preHydration?: boolean;
          }[];
          const stopEntry = Array.isArray(parsed)
            ? parsed.find((op) => op.kind === 'stop' && op.opId === stopId)
            : undefined;
          if (stopEntry != null) {
            persistedPreHydrationOnStop = stopEntry.preHydration === true;
          }
        } catch {
          // Ignore non-JSON writes.
        }
      }
      if (prevSetItem) return prevSetItem(key, value);
      return undefined;
    });

    const view1 = renderHook(() => useWatchWorkoutBridge(true, true));
    let view1Mounted = true;
    let view2: ReturnType<typeof renderHook> | null = null;
    let hasHydratedSpy: jest.SpyInstance | null = null;
    try {
      await act(async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      });

      mockCheckServerConnection.mockResolvedValue(true);
      mockUpdateWorkout.mockImplementationOnce(async () => {
        clearServerConfigCache();
        failServerConfigRead = true;
        return stampedRev9;
      });
      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:42:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        await activeWorkoutAutosave.runSerializedActiveWorkoutSave(
          async () => undefined
        );
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const persistedRaw = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persistedRaw).toBeTruthy();

      // Cold restart: unmount bridge, reset store to empty, mark not yet hydrated.
      view1.unmount();
      view1Mounted = false;
      failServerConfigRead = false;
      clearServerConfigCache();
      act(() => {
        useActiveWorkoutStore.setState({
          sessionId: null,
          runId: null,
          session: null,
          offlineBaseRevision: null,
          confirmedWatchStampHandoff: null,
        });
      });
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        persistedRaw!
      );

      hasHydratedSpy = jest
        .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
        .mockReturnValue(false);
      const restartedOnWatchFinished = jest.fn();
      mockGetWorkout.mockClear();
      mockUpdateWorkout.mockClear();
      mockAckDetachedWorkoutEvent.mockClear();
      alertSpy.mockClear();

      // Mount view2 WITHOUT flushing its restore microtasks so ownerRef.current
      // is still null when onWorkoutStop fires, forcing resolveActiveOwnerForDetached
      // to await getActiveServerConfigId() — and finish store hydration inside
      // that await (AFTER initialState was sampled pre-hydration, BEFORE queuing).
      clearServerConfigCache();
      view2 = renderHook(() =>
        useWatchWorkoutBridge(true, true, undefined, restartedOnWatchFinished)
      );
      completeHydrationOnNextActiveIdRead = async () => {
        hasHydratedSpy!.mockReturnValue(true);
        await useActiveWorkoutStore.persist.rehydrate();
      };

      await act(async () => {
        fire('onWorkoutStop', {
          clientId: stopId,
          sessionId,
          finishedAt: '2026-12-09T09:42:00.000Z',
          expectedRevision: 8,
          conflictRetryConfirmed: true,
          ownerId: OWNER,
          allowDetachedSync: true,
        });
        for (let i = 0; i < 40; i += 1) await Promise.resolve();
      });

      await waitFor(() => {
        expect(getStore().sessionId).toBeNull();
        expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
          'workoutStop',
          OWNER,
          stopId
        );
      });
      expect(hydrationCompletedDuringOwnerLookup).toBe(true);
      expect(persistedPreHydrationOnStop).toBe(true);
      expect(mockGetWorkout).not.toHaveBeenCalled();
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(restartedOnWatchFinished).toHaveBeenCalledTimes(1);
    } finally {
      failServerConfigRead = false;
      completeHydrationOnNextActiveIdRead = null;
      hasHydratedSpy?.mockRestore();
      alertSpy.mockRestore();
      if (prevGetItem) {
        getItemMock.mockImplementation(prevGetItem);
      } else {
        getItemMock.mockReset();
      }
      if (prevSetItem) {
        setItemMock.mockImplementation(prevSetItem);
      } else {
        setItemMock.mockReset();
      }
      if (view1Mounted) view1.unmount();
      view2?.unmount();
    }
  });
});

describe('useWatchWorkoutBridge detached direct-watch telemetry fallback', () => {
  const detachedSessionId = '0831e684-d126-4d2c-ad6b-42f130c5b4ad';
  const ownedEntry1 = '11111111-1111-4111-8111-111111111111';
  const ownedEntry2 = '22222222-2222-4222-8222-222222222222';
  const foreignEntry = '99999999-9999-4999-8999-999999999999';
  const DETACHED_OWNER_CONFIG = {
    id: OWNER,
    url: 'https://sparky.example.com',
    apiKey: '',
  };
  const detachedSamples = [
    { t: '2026-12-10T14:00:00.000Z', bpm: 102 },
    { t: '2026-12-10T14:00:30.000Z', bpm: 114 },
  ];

  const makeDetachedServerSession = (
    id: string = detachedSessionId
  ): PresetSessionResponse =>
    makeSession({
      id,
      entry_date: '2026-12-10',
      exercises: [
        {
          ...makeSession().exercises[0],
          id: ownedEntry1,
        },
        {
          ...makeSession().exercises[0],
          id: ownedEntry2,
        },
      ],
    });

  beforeEach(async () => {
    jest.clearAllMocks();
    mockListeners.clear();
    queuedHeartRateBatches.length = 0;
    await settleWatchTelemetryWrites();
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      'serverConfigs',
      JSON.stringify([DETACHED_OWNER_CONFIG])
    );
    clearServerConfigCache();
    await useActiveConfig(OWNER);
    mockPendingHeartRateBatches.mockImplementation(async () => [
      ...queuedHeartRateBatches,
    ]);
    __resetActiveWorkoutStoreForTests();
    useLiveHeartRateStore.setState({ reading: null });
    useLiveWorkoutEnergyStore.getState().reset();
    mockGetWorkout.mockReset();
    mockAttachTelemetry.mockReset();
    mockSetEffort.mockReset();
    mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
    mockAttachTelemetry.mockResolvedValue(undefined);
    mockSetEffort.mockResolvedValue(undefined);
  });

  it('verifies a detached direct-watch session via getWorkout and attaches HR, calories, and duration', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'detached-hr-1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 24.5,
        durationMinutes: 6.25,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 24.5,
          durationMinutes: 6.25,
        },
        DETACHED_OWNER_CONFIG
      );
    });
    expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    expect(mockGetWorkout).toHaveBeenCalledWith(
      detachedSessionId,
      DETACHED_OWNER_CONFIG
    );
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['detached-hr-1']);
    });
  });

  it('dedupes in-flight getWorkout verification across multiple exercises and filters unauthorized entry ids', async () => {
    let resolveWorkout!: (value: PresetSessionResponse) => void;
    mockGetWorkout.mockImplementation(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          resolveWorkout = resolve;
        })
    );

    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'detached-ex1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 12,
        durationMinutes: 5,
        allowDetachedSync: true,
      });
      fire('onHeartRateBatch', {
        clientId: 'detached-foreign',
        sessionId: detachedSessionId,
        exerciseEntryId: foreignEntry,
        samples: detachedSamples,
        activeEnergyKcal: 99,
        durationMinutes: 10,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();

    await act(async () => {
      resolveWorkout(makeDetachedServerSession());
    });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 12,
          durationMinutes: 5,
        },
        DETACHED_OWNER_CONFIG
      );
    });
    expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
    expect(
      mockAttachTelemetry.mock.calls.filter(([id]) => id === foreignEntry)
    ).toHaveLength(0);
  });

  it('drops and acks a detached batch when getWorkout returns 404', async () => {
    mockGetWorkout.mockRejectedValue(new ApiError('Not found', 404));
    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'detached-404',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 10,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['detached-404']);
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    expect(mockAddLog).toHaveBeenCalledWith(
      expect.stringContaining(`unknown session ${detachedSessionId}`),
      'WARNING',
      expect.any(Array)
    );
  });

  it('keeps a detached batch unacked on 503 and replays it once the server reconnects', async () => {
    mockGetWorkout
      .mockRejectedValueOnce(new ApiError('Unavailable', 503))
      .mockResolvedValueOnce(makeDetachedServerSession());
    const onPending = jest.fn();

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected, onPending),
      { initialProps: { connected: false } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'detached-offline',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 18,
        durationMinutes: 4.5,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    expect(onPending).toHaveBeenCalledWith(true);

    rerender({ connected: true });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 18,
          durationMinutes: 4.5,
        },
        DETACHED_OWNER_CONFIG
      );
    });
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
        'detached-offline',
      ]);
    });
  });

  it('ignores an in-flight detached resolution if the signed-in account switches', async () => {
    let resolveWorkout!: (value: PresetSessionResponse) => void;
    mockGetWorkout.mockImplementation(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          resolveWorkout = resolve;
        })
    );

    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'detached-switch',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 15,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      notifyWatchTelemetryAccountSwitch(async () => [OWNER]);
    });

    await act(async () => {
      resolveWorkout(makeDetachedServerSession());
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('waits for all chunks and sorts chronologically when a multi-sample tail chunk arrives before the head chunk', async () => {
    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    const tailSamples = [
      { t: '2026-12-10T14:01:00.000Z', bpm: 120 },
      { t: '2026-12-10T14:01:30.000Z', bpm: 126 },
    ];
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'chunked-op_chunk_1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: tailSamples,
        allowDetachedSync: true,
        chunkGroupId: 'chunked-op',
        chunkIndex: 1,
        chunkCount: 2,
      });
    });

    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
        'chunked-op_chunk_1',
      ]);
    });
    // Must hold attachment even though the tail chunk has >= 2 samples.
    expect(mockAttachTelemetry).not.toHaveBeenCalled();

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'chunked-op_chunk_0',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 42,
        durationMinutes: 12.5,
        allowDetachedSync: true,
        chunkGroupId: 'chunked-op',
        chunkIndex: 0,
        chunkCount: 2,
      });
    });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
    });
    expect(mockAttachTelemetry).toHaveBeenCalledWith(
      ownedEntry1,
      {
        hrSamples: [...detachedSamples, ...tailSamples],
        hrSource: 'watch',
        activeEnergyKcal: 42,
        durationMinutes: 12.5,
      },
      DETACHED_OWNER_CONFIG
    );
    // Let the head chunk's ack land here, not inside the next test.
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
        'chunked-op_chunk_0',
      ]);
    });
  });

  it('awaits persisting the dirty replay snapshot before starting ack or attachment', async () => {
    const order: string[] = [];
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let notifyWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      notifyWriteStarted = resolve;
    });

    const setItemSpy = jest.spyOn(AsyncStorage, 'setItem');
    const prevImpl = setItemSpy.getMockImplementation();
    let blockedOnce = false;
    setItemSpy.mockImplementation(async (key: string, value: string) => {
      if (key === BUFFER_KEY && !blockedOnce) {
        blockedOnce = true;
        order.push('write-start');
        notifyWriteStarted();
        await writeGate;
        order.push('write-resolved');
      }
      return prevImpl ? prevImpl(key, value) : undefined;
    });
    const prevAckImpl = mockAckHeartRateBatches.getMockImplementation();
    mockAckHeartRateBatches.mockImplementation(async (ids: string[]) => {
      order.push('ack');
      return prevAckImpl ? prevAckImpl(ids) : undefined;
    });
    mockAttachTelemetry.mockImplementation(async () => {
      order.push('attach');
    });

    try {
      renderHook(() => useWatchWorkoutBridge(true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      act(() => {
        fire('onHeartRateBatch', {
          clientId: 'detached-order',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 20,
          durationMinutes: 5,
          allowDetachedSync: true,
        });
      });

      await writeStarted;
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // Neither ack nor attachment may start while the dirty write is suspended.
      expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      await act(async () => {
        releaseWrite();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'detached-order',
        ]);
      });
      expect(order.indexOf('write-resolved')).toBeGreaterThan(
        order.indexOf('write-start')
      );
      expect(order.indexOf('write-resolved')).toBeLessThan(
        order.indexOf('ack')
      );
      expect(order.indexOf('write-resolved')).toBeLessThan(
        order.indexOf('attach')
      );
    } finally {
      releaseWrite();
      if (prevImpl) setItemSpy.mockImplementation(prevImpl);
      else setItemSpy.mockRestore();
      if (prevAckImpl) mockAckHeartRateBatches.mockImplementation(prevAckImpl);
    }
  });

  it('recovers when serverConnected flips true during an in-flight verification that fails with 503', async () => {
    let rejectFirst!: (err: unknown) => void;
    mockGetWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockResolvedValueOnce(makeDetachedServerSession());

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: false } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'detached-mid-reconnect',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 16,
        durationMinutes: 4,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    // Server reconnects while the first verification is still pending
    rerender({ connected: true });
    await waitFor(() => {
      expect(
        mockPendingHeartRateBatches.mock.calls.length
      ).toBeGreaterThanOrEqual(2);
    });

    // Now the stale in-flight verification rejects with 503
    await act(async () => {
      rejectFirst(new ApiError('Unavailable', 503));
    });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 16,
          durationMinutes: 4,
        },
        DETACHED_OWNER_CONFIG
      );
    });
  });

  it('does not let a stale A->B->A resolver clear the newer lookup state', async () => {
    let resolveFirst!: (value: PresetSessionResponse) => void;
    let resolveSecond!: (value: PresetSessionResponse) => void;
    mockGetWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolveSecond = resolve;
          })
      );

    renderHook(() => useWatchWorkoutBridge(true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'detached-r1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 10,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    // Switch account away and back while R1 is still pending
    await act(async () => {
      notifyWatchTelemetryAccountSwitch(async () => [OWNER]);
    });
    await waitFor(() => {
      expect(
        mockPendingHeartRateBatches.mock.calls.length
      ).toBeGreaterThanOrEqual(2);
    });

    // R2 starts for the same sessionId
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'detached-r2',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 25,
        durationMinutes: 6,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(2);
    });

    // Stale R1 resolves first — must NOT wipe R2's held batches or resolving marker
    await act(async () => {
      resolveFirst(makeDetachedServerSession());
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();

    // Now R2 resolves and attaches cleanly
    await act(async () => {
      resolveSecond(makeDetachedServerSession());
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 25,
          durationMinutes: 6,
        },
        DETACHED_OWNER_CONFIG
      );
    });
  });

  it('never evicts unposted detached sessions beyond cap and replays deferred overflow once capacity clears', async () => {
    const sids = [
      '10000000-1111-4111-8111-111111111111',
      '20000000-2222-4222-8222-222222222222',
      '30000000-3333-4333-8333-333333333333',
      '40000000-4444-4444-8444-444444444444',
    ];
    const entries = [
      '11111111-aaaa-4aaa-8aaa-111111111111',
      '22222222-bbbb-4bbb-8bbb-222222222222',
      '33333333-cccc-4ccc-8ccc-333333333333',
      '44444444-dddd-4ddd-8ddd-444444444444',
    ];
    mockGetWorkout.mockImplementation(async (sid: string) => {
      const idx = sids.indexOf(sid);
      return makeSession({
        id: sid,
        entry_date: '2026-12-10',
        exercises: [{ ...makeSession().exercises[0], id: entries[idx] }],
      });
    });
    // Fail attachment initially so all 3 tracked sessions stay unposted.
    mockAttachTelemetry.mockRejectedValue(new ApiError('Unavailable', 503));

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: `cap-s${i}`,
          sessionId: sids[i],
          exerciseEntryId: entries[i],
          samples: detachedSamples,
          activeEnergyKcal: 10 + i,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([`cap-s${i}`]);
      });
    }

    // 4th detached workout arrives while all 3 tracked sessions are unposted:
    // it must stay unacked in the native queue and must NOT evict any of the first 3.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'cap-s3',
        sessionId: sids[3],
        exerciseEntryId: entries[3],
        samples: detachedSamples,
        activeEnergyKcal: 13,
        allowDetachedSync: true,
      });
    });
    expect(mockGetWorkout).toHaveBeenCalledTimes(3);
    expect(mockAckHeartRateBatches).not.toHaveBeenCalledWith(['cap-s3']);

    // Server recovers: reconnect flushes all 3 unposted sessions (none lost!)
    // and then automatically replays, verifies, and attaches the 4th session.
    mockAttachTelemetry.mockClear();
    mockAttachTelemetry.mockResolvedValue(undefined);
    rerender({ connected: false });
    rerender({ connected: true });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(4);
    });
    for (let i = 0; i < 4; i += 1) {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        entries[i],
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 10 + i,
        },
        DETACHED_OWNER_CONFIG
      );
    }
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['cap-s3']);
    });
  });

  it('retries transient getWorkout failures via backoff timer while serverConnected stays true', async () => {
    jest.useFakeTimers();
    try {
      mockGetWorkout
        .mockRejectedValueOnce(new ApiError('Rate limited', 429))
        .mockResolvedValueOnce(makeDetachedServerSession());

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'detached-backoff',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 21,
          durationMinutes: 7,
          allowDetachedSync: true,
        });
      });

      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Advance past the first 5s backoff delay without flipping `serverConnected`.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });

      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry1,
          {
            hrSamples: detachedSamples,
            hrSource: 'watch',
            activeEnergyKcal: 21,
            durationMinutes: 7,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not clear a new retryDetachedSessions marker added while pendingHeartRateBatches is in flight', async () => {
    const onPending = jest.fn();
    let resolveSecondPending!: (batches: WatchHeartRateBatchPayload[]) => void;
    mockPendingHeartRateBatches
      .mockResolvedValueOnce([])
      .mockImplementationOnce(
        () =>
          new Promise<WatchHeartRateBatchPayload[]>((resolve) => {
            resolveSecondPending = resolve;
          })
      );
    mockGetWorkout.mockRejectedValueOnce(new ApiError('Unavailable', 503));

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected, onPending),
      { initialProps: { connected: false } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalledTimes(1);
    });

    // Start a replayPending call whose `pendingHeartRateBatches()` stays in flight.
    rerender({ connected: true });
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalledTimes(2);
    });

    // While pendingHeartRateBatches() is in flight, a new detached batch arrives and fails 503.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'detached-race',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 12,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(onPending).toHaveBeenLastCalledWith(true);

    // The earlier pendingHeartRateBatches() resolves with an empty stale snapshot:
    // it must NOT clear the newly added retry marker.
    await act(async () => {
      resolveSecondPending([]);
      await Promise.resolve();
    });
    expect(onPending).toHaveBeenLastCalledWith(true);
  });

  it('clears detached state and acks held batches on workoutDiscard without touching a live workout or calling deleteWorkout', async () => {
    const mockDelete = deleteWorkout as jest.MockedFunction<
      typeof deleteWorkout
    >;
    mockDelete.mockClear();
    const onPending = jest.fn();
    let resolveWorkout!: (value: PresetSessionResponse) => void;
    mockGetWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          resolveWorkout = resolve;
        })
    );

    renderHook(() => useWatchWorkoutBridge(true, true, onPending));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Phone has a separate live workout running.
    act(() => {
      getStore().startWorkout(makeSession({ id: 'live-phone-session' }), {
        createdByLiveStart: true,
      });
    });

    // Detached direct-watch batch begins resolving.
    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'detached-to-discard',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 14,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });
    expect(onPending).toHaveBeenLastCalledWith(true);

    // Watch discards the detached direct-watch session.
    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: detachedSessionId });
      await Promise.resolve();
    });

    // Live workout is untouched and deleteWorkout is NOT called.
    expect(getStore().sessionId).toBe('live-phone-session');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
      'detached-to-discard',
    ]);
    expect(onPending).toHaveBeenLastCalledWith(false);

    // Even if the in-flight getWorkout resolves later, nothing attaches.
    await act(async () => {
      resolveWorkout(makeDetachedServerSession());
      await Promise.resolve();
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalled();

    // A late detached batch for the discarded session is dropped and acked.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'detached-late-after-discard',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 8,
        allowDetachedSync: true,
      });
    });
    expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
      'detached-late-after-discard',
    ]);
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('protects in-flight flushing sessions from eviction during POST and replays deferred overflow after settle', async () => {
    const sids = [
      '10000001-1111-4111-8111-111111111111',
      '20000002-2222-4222-8222-222222222222',
      '30000003-3333-4333-8333-333333333333',
      '40000004-4444-4444-8444-444444444444',
    ];
    const entries = [
      '11111112-aaaa-4aaa-8aaa-111111111111',
      '22222223-bbbb-4bbb-8bbb-222222222222',
      '33333334-cccc-4ccc-8ccc-333333333333',
      '44444445-dddd-4ddd-8ddd-444444444444',
    ];
    mockGetWorkout.mockImplementation(async (sid: string) => {
      const idx = sids.indexOf(sid);
      return makeSession({
        id: sid,
        entry_date: '2026-12-10',
        exercises: [{ ...makeSession().exercises[0], id: entries[idx] }],
      });
    });

    const pendingPosts: {
      entryId: string;
      resolve: () => void;
      reject: (err: unknown) => void;
    }[] = [];
    mockAttachTelemetry.mockImplementation((entryId: string) => {
      if (pendingPosts.length < 3) {
        return new Promise<void>((resolve, reject) => {
          pendingPosts.push({ entryId, resolve, reject });
        });
      }
      return Promise.resolve();
    });

    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Kick off 3 detached workouts whose attach POSTs stay in-flight (`unposted` was cleared before await).
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: `inflight-s${i}`,
          sessionId: sids[i],
          exerciseEntryId: entries[i],
          samples: detachedSamples,
          activeEnergyKcal: 10 + i,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(pendingPosts.length).toBe(i + 1);
      });
    }

    // 4th detached workout arrives while all 3 POSTs are still in-flight:
    // none of the 3 may be evicted, and the 4th must stay unacked in the native queue.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'inflight-s3',
        sessionId: sids[3],
        exerciseEntryId: entries[3],
        samples: detachedSamples,
        activeEnergyKcal: 13,
        allowDetachedSync: true,
      });
    });
    expect(mockGetWorkout).toHaveBeenCalledTimes(3);
    expect(mockAckHeartRateBatches).not.toHaveBeenCalledWith(['inflight-s3']);

    // First in-flight POST rejects with 503 (must still be tracked and retried!),
    // while posts 2 and 3 succeed (freeing capacity so the 4th replays immediately).
    await act(async () => {
      pendingPosts[0].reject(new ApiError('Unavailable', 503));
      pendingPosts[1].resolve();
      pendingPosts[2].resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['inflight-s3']);
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        entries[3],
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 13,
        },
        DETACHED_OWNER_CONFIG
      );
    });

    // Reconnect retries the 1st session whose POST rejected with 503 — proving it was never evicted.
    rerender({ connected: false });
    rerender({ connected: true });
    await waitFor(() => {
      const s0Calls = mockAttachTelemetry.mock.calls.filter(
        ([entryId]) => entryId === entries[0]
      );
      expect(s0Calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('ignores a stale armed workoutDiscard after a re-armed session already finished', async () => {
    mockAttachTelemetry.mockRejectedValueOnce(new ApiError('Offline', 503));
    const { rerender } = renderHook(
      ({ connected }: { connected: boolean }) =>
        useWatchWorkoutBridge(true, connected),
      { initialProps: { connected: true } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Start and arm session-1 at armedAt=2_000_000, buffer HR, then end on phone (503 keeps it unposted).
    act(() => {
      getStore().startWorkout(makeSession({ id: 'session-rearmed' }));
      useActiveWorkoutStore.setState({ watchArmedAt: 2_000_000 });
    });
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'rearmed-hr-1',
        sessionId: 'session-rearmed',
        exerciseEntryId: 'ex-uuid-1',
        samples: detachedSamples,
        activeEnergyKcal: 19,
      });
    });
    await act(async () => {
      getStore().clearWorkout();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
    });

    // Stale discard from earlier arm (1_000_000) arrives after session-rearmed finished.
    await act(async () => {
      fire('onWorkoutDiscard', {
        sessionId: 'session-rearmed',
        armedAt: 1_000_000,
      });
      await Promise.resolve();
    });

    // Reconnect must STILL attach session-rearmed's telemetry (buffer was NOT wiped or marked discarded).
    mockAttachTelemetry.mockResolvedValueOnce(undefined);
    rerender({ connected: false });
    rerender({ connected: true });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(2);
    });
    expect(mockAttachTelemetry).toHaveBeenLastCalledWith(
      'ex-uuid-1',
      expect.objectContaining({
        hrSamples: detachedSamples,
        hrSource: 'watch',
        activeEnergyKcal: 19,
      }),
      DETACHED_OWNER_CONFIG
    );
  });

  it('triggers replay of deferred detached sessions when a non-live tracked session is discarded', async () => {
    const sids = [
      '10000010-1111-4111-8111-111111111111',
      '20000020-2222-4222-8222-222222222222',
      '30000030-3333-4333-8333-333333333333',
      '40000040-4444-4444-8444-444444444444',
    ];
    const entries = [
      '11111120-aaaa-4aaa-8aaa-111111111111',
      '22222230-bbbb-4bbb-8bbb-222222222222',
      '33333340-cccc-4ccc-8ccc-333333333333',
      '44444450-dddd-4ddd-8ddd-444444444444',
    ];
    mockGetWorkout.mockImplementation(async (sid: string) => {
      const idx = sids.indexOf(sid);
      return makeSession({
        id: sid,
        entry_date: '2026-12-10',
        exercises: [{ ...makeSession().exercises[0], id: entries[idx] }],
      });
    });
    mockAttachTelemetry.mockRejectedValue(new ApiError('Unavailable', 503));

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: `disc-cap-s${i}`,
          sessionId: sids[i],
          exerciseEntryId: entries[i],
          samples: detachedSamples,
          activeEnergyKcal: 10 + i,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          `disc-cap-s${i}`,
        ]);
      });
    }

    // 4th detached session is deferred because 3 unposted sessions hold capacity.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'disc-cap-s3',
        sessionId: sids[3],
        exerciseEntryId: entries[3],
        samples: detachedSamples,
        activeEnergyKcal: 13,
        allowDetachedSync: true,
      });
    });
    expect(mockGetWorkout).toHaveBeenCalledTimes(3);

    // Discarding non-live tracked session sids[0] frees capacity and immediately replays sids[3].
    mockAttachTelemetry.mockResolvedValue(undefined);
    await act(async () => {
      fire('onWorkoutDiscard', { sessionId: sids[0] });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledWith(
        sids[3],
        DETACHED_OWNER_CONFIG
      );
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        entries[3],
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 13,
        },
        DETACHED_OWNER_CONFIG
      );
    });
  });

  it('reschedules detached retry backoff when pendingHeartRateBatches rejects during a timer tick', async () => {
    jest.useFakeTimers();
    try {
      let pendingCalls = 0;
      mockPendingHeartRateBatches.mockImplementation(async () => {
        pendingCalls += 1;
        // 1st call: initial restore; 2nd call (5s timer tick): transient bridge read failure;
        // 3rd call (15s rescheduled timer tick): succeeds and returns queued batch.
        if (pendingCalls === 2) {
          throw new Error('Native queue temporarily locked');
        }
        return [...queuedHeartRateBatches];
      });
      mockGetWorkout
        .mockRejectedValueOnce(new ApiError('Unavailable', 503))
        .mockResolvedValueOnce(makeDetachedServerSession());

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalledTimes(1);
      });

      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'detached-replay-catch',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 17,
          durationMinutes: 5,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      });

      // First backoff tick (5s) hits `pendingHeartRateBatches` rejection -> must reschedule (15s).
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      expect(pendingCalls).toBe(2);
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Second backoff tick (15s) succeeds without `serverConnected` ever changing.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry1,
          {
            hrSamples: detachedSamples,
            hrSource: 'watch',
            activeEnergyKcal: 17,
            durationMinutes: 5,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('reconciles pre-restore armed discards against restored armedAt (dropping matches, preserving newer arms)', async () => {
    const savedMap = new Map<string, WatchTelemetrySessionState>([
      [
        'session-discarded-match',
        {
          samples: new Map([[ownedEntry1, detachedSamples]]),
          energy: new Map([[ownedEntry1, 15]]),
          durations: new Map(),
          durationFromTimeline: false,
          hrSources: new Map(),
          handledBatchClientIds: new Set(['pre-restore-1']),
          entryDate: '2026-12-10',
          unposted: true,
          endedAt: 1_000_500,
          attribution: null,
          armedAt: 1_000_000,
        },
      ],
      [
        'session-newer-arm',
        {
          samples: new Map([[ownedEntry2, detachedSamples]]),
          energy: new Map([[ownedEntry2, 22]]),
          durations: new Map(),
          durationFromTimeline: false,
          hrSources: new Map([[ownedEntry2, 'watch']]),
          handledBatchClientIds: new Set(['pre-restore-2']),
          entryDate: '2026-12-10',
          unposted: true,
          endedAt: 2_005_000,
          attribution: null,
          armedAt: 2_000_000,
        },
      ],
    ]);
    await AsyncStorage.setItem(BUFFER_KEY, serializeWatchTelemetry(savedMap));

    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let notifyReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      notifyReadStarted = resolve;
    });
    const getItemSpy = jest.spyOn(AsyncStorage, 'getItem');
    const prevGetItem = getItemSpy.getMockImplementation();
    let gatedOnce = false;
    getItemSpy.mockImplementation(async (key: string) => {
      if (key === BUFFER_KEY && !gatedOnce) {
        gatedOnce = true;
        notifyReadStarted();
        await readGate;
      }
      return prevGetItem ? prevGetItem(key) : null;
    });

    try {
      renderHook(() => useWatchWorkoutBridge(true, true));
      await readStarted;

      // Both armed discards arrive BEFORE `readWatchTelemetry` resolves.
      await act(async () => {
        fire('onWorkoutDiscard', {
          sessionId: 'session-discarded-match',
          armedAt: 1_000_500, // within 2000ms of saved armedAt=1_000_000 -> drop!
        });
        fire('onWorkoutDiscard', {
          sessionId: 'session-newer-arm',
          armedAt: 1_000_000, // >2000ms older than saved armedAt=2_000_000 -> preserve!
        });
        await Promise.resolve();
      });

      await act(async () => {
        releaseRead();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
      });
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry2,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 22,
        },
        DETACHED_OWNER_CONFIG
      );
      expect(
        mockAttachTelemetry.mock.calls.filter(([id]) => id === ownedEntry1)
      ).toHaveLength(0);
    } finally {
      if (prevGetItem) getItemSpy.mockImplementation(prevGetItem);
      else getItemSpy.mockRestore();
    }
  });

  it('does not let a settling POST from an earlier account epoch decrement the new epoch in-flight flush counter', async () => {
    const sids = [
      '50000001-1111-4111-8111-111111111111',
      '60000002-2222-4222-8222-222222222222',
      '70000003-3333-4333-8333-333333333333',
      '80000004-4444-4444-8444-444444444444',
    ];
    const entries = [
      '51111112-aaaa-4aaa-8aaa-111111111111',
      '62222223-bbbb-4bbb-8bbb-222222222222',
      '73333334-cccc-4ccc-8ccc-333333333333',
      '84444445-dddd-4ddd-8ddd-444444444444',
    ];
    mockGetWorkout.mockImplementation(async (sid: string) => {
      const idx = sids.indexOf(sid);
      return makeSession({
        id: sid,
        entry_date: '2026-12-10',
        exercises: [{ ...makeSession().exercises[0], id: entries[idx] }],
      });
    });

    const epoch1Resolvers: (() => void)[] = [];
    const epoch2Resolvers: (() => void)[] = [];
    let inEpoch2 = false;
    mockAttachTelemetry.mockImplementation(() => {
      if (!inEpoch2) {
        return new Promise<void>((resolve) => {
          epoch1Resolvers.push(resolve);
        });
      }
      if (epoch2Resolvers.length < 3) {
        return new Promise<void>((resolve) => {
          epoch2Resolvers.push(resolve);
        });
      }
      return Promise.resolve();
    });

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalledTimes(1);
    });

    // Epoch 1 starts an in-flight POST for sids[0].
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'ep1-s0',
        sessionId: sids[0],
        exerciseEntryId: entries[0],
        samples: detachedSamples,
        activeEnergyKcal: 10,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(epoch1Resolvers.length).toBe(1);
    });

    // Switch account epoch while Epoch 1's POST is still in flight.
    inEpoch2 = true;
    await act(async () => {
      notifyWatchTelemetryAccountSwitch(async () => [OWNER]);
    });
    await waitFor(() => {
      expect(
        mockPendingHeartRateBatches.mock.calls.length
      ).toBeGreaterThanOrEqual(2);
    });

    // Epoch 2 starts 3 in-flight POSTs (including reusing sids[0]).
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: `ep2-s${i}`,
          sessionId: sids[i],
          exerciseEntryId: entries[i],
          samples: detachedSamples,
          activeEnergyKcal: 20 + i,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(epoch2Resolvers.length).toBe(i + 1);
      });
    }

    // Epoch 1's stale POST for sids[0] settles now: must NOT decrement Epoch 2's
    // in-flight counter for sids[0] or let a 4th session evict it.
    await act(async () => {
      epoch1Resolvers[0]();
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'ep2-s3',
        sessionId: sids[3],
        exerciseEntryId: entries[3],
        samples: detachedSamples,
        activeEnergyKcal: 23,
        allowDetachedSync: true,
      });
    });
    expect(mockAckHeartRateBatches).not.toHaveBeenCalledWith(['ep2-s3']);

    // Once Epoch 2's POSTs settle, capacity clears and ep2-s3 replays and attaches.
    await act(async () => {
      for (const r of epoch2Resolvers) r();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['ep2-s3']);
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        entries[3],
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 23,
        },
        DETACHED_OWNER_CONFIG
      );
    });
  });

  it('does not attach telemetry when session is discarded while isSessionAwaitingServer is pending', async () => {
    let releaseAwaitingCheck: (value: boolean) => void = () => {};
    let notifyCheckStarted!: () => void;
    const checkStarted = new Promise<void>((resolve) => {
      notifyCheckStarted = resolve;
    });
    const awaitingSpy = jest
      .spyOn(sessionAwaitingServer, 'isSessionAwaitingServer')
      .mockImplementationOnce(async () => {
        notifyCheckStarted();
        return new Promise<boolean>((resolve) => {
          releaseAwaitingCheck = resolve;
        });
      });

    try {
      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      act(() => {
        fire('onHeartRateBatch', {
          clientId: 'discard-mid-await',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 18,
          durationMinutes: 4,
          allowDetachedSync: true,
        });
      });

      await checkStarted;
      await act(async () => {
        fire('onWorkoutDiscard', { sessionId: detachedSessionId });
        releaseAwaitingCheck(false);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockAttachTelemetry).not.toHaveBeenCalled();
    } finally {
      releaseAwaitingCheck(false);
      awaitingSpy.mockRestore();
    }
  });

  it('cancels in-flight detached verification when bridge is disabled and replays on re-enable', async () => {
    let resolveGet!: (session: PresetSessionResponse) => void;
    mockGetWorkout
      .mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolveGet = resolve;
          })
      )
      .mockResolvedValueOnce(makeDetachedServerSession());

    const { rerender } = renderHook(
      ({ isEnabled }: { isEnabled: boolean }) =>
        useWatchWorkoutBridge(isEnabled, true),
      { initialProps: { isEnabled: true } }
    );
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'disable-inflight-1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 16,
        durationMinutes: 3.5,
        allowDetachedSync: true,
      });
    });

    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    // Disable the bridge while getWorkout is still in flight.
    rerender({ isEnabled: false });

    await act(async () => {
      resolveGet(makeDetachedServerSession());
      await Promise.resolve();
      await Promise.resolve();
    });

    // Returning getWorkout must not attach or ack while disabled.
    expect(mockAttachTelemetry).not.toHaveBeenCalled();
    expect(mockAckHeartRateBatches).not.toHaveBeenCalled();
    expect(queuedHeartRateBatches).toHaveLength(1);

    // Re-enabling replays the unacked native batch and attaches cleanly.
    rerender({ isEnabled: true });

    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 16,
          durationMinutes: 3.5,
        },
        DETACHED_OWNER_CONFIG
      );
    });
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
        'disable-inflight-1',
      ]);
    });
  });

  it('routes non-live detached workoutEffort through the owner-checked detached queue even after telemetry already verified the session', async () => {
    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Telemetry verifies detachedSessionId and inserts it into sessionsRef first.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'effort-order-hr-1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 15,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 15,
        },
        DETACHED_OWNER_CONFIG
      );
    });

    // A detached effort with a mismatched owner must be ignored rather than falling through.
    await act(async () => {
      fire('onWorkoutEffort', {
        clientId: 'det-effort-wrong-owner',
        sessionId: detachedSessionId,
        rating: 9,
        ownerId: 'other-server',
        allowDetachedSync: true,
        exerciseEntryId: ownedEntry1,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockSetEffort).not.toHaveBeenCalled();

    // A matching detached effort goes through the durable detached queue and acks its native event.
    await act(async () => {
      fire('onWorkoutEffort', {
        clientId: 'det-effort-ok',
        sessionId: detachedSessionId,
        rating: 8,
        ownerId: OWNER,
        allowDetachedSync: true,
        exerciseEntryId: ownedEntry1,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(mockSetEffort).toHaveBeenCalledWith(
        ownedEntry1,
        8,
        DETACHED_OWNER_CONFIG
      );
    });
    await waitFor(() => {
      expect(mockAckDetachedWorkoutEvent).toHaveBeenCalledWith(
        'workoutEffort',
        OWNER,
        `effort:${detachedSessionId}:8`
      );
    });
  });

  it('persists unposted: true on disk when another whole-map write occurs while an attach POST is in flight', async () => {
    let releasePost!: () => void;
    let notifyPostStarted!: () => void;
    const postStarted = new Promise<void>((resolve) => {
      notifyPostStarted = resolve;
    });
    mockAttachTelemetry.mockImplementationOnce(() => {
      notifyPostStarted();
      return new Promise<void>((resolve) => {
        releasePost = resolve;
      });
    });

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'inflight-persist-s1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 20,
        allowDetachedSync: true,
      });
    });
    await postStarted;

    // Trigger a separate whole-map persistence write (a live workout batch) while s1's POST is in flight.
    act(() => {
      getStore().startWorkout(makeSession({ id: 'live-concurrent-write' }));
    });
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'live-concurrent-hr',
        sessionId: 'live-concurrent-write',
        exerciseEntryId: 'ex-uuid-1',
        samples: detachedSamples,
        activeEnergyKcal: 5,
      });
      await settleWatchTelemetryWrites();
    });

    const createBlank = (
      entryDate: string | null
    ): WatchTelemetrySessionState => ({
      samples: new Map(),
      energy: new Map(),
      durations: new Map(),
      durationFromTimeline: false,
      handledBatchClientIds: new Set(),
      entryDate,
      unposted: false,
      endedAt: null,
      attribution: null,
    });
    const midFlightRestored = await readWatchTelemetry(createBlank, OWNER);
    expect(midFlightRestored.get(detachedSessionId)?.unposted).toBe(true);

    // Once the POST finishes, persisted state updates to unposted: false.
    await act(async () => {
      releasePost();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(async () => {
      await settleWatchTelemetryWrites();
      const settledRestored = await readWatchTelemetry(createBlank, OWNER);
      expect(settledRestored.get(detachedSessionId)?.unposted).toBe(false);
    });
  });

  it('releases an incomplete chunk group after the bounded wait window so partial telemetry attaches and capacity frees', async () => {
    jest.useFakeTimers();
    try {
      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      const partialSamples = [
        { t: '2026-12-10T14:01:00.000Z', bpm: 120 },
        { t: '2026-12-10T14:01:30.000Z', bpm: 125 },
      ];
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'orphan-chunk-1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: partialSamples,
          activeEnergyKcal: 18,
          allowDetachedSync: true,
          chunkGroupId: 'orphan-group',
          chunkIndex: 1,
          chunkCount: 2,
        });
      });

      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'orphan-chunk-1',
        ]);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Still held before the 2-minute timeout expires.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(119_000);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Reaching 120s releases the incomplete group and attaches the received partial telemetry.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry1,
          {
            hrSamples: partialSamples,
            hrSource: 'watch',
            activeEnergyKcal: 18,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries failed telemetry attachments via backed-off timer while serverConnected stays true and cancels on discard', async () => {
    jest.useFakeTimers();
    try {
      mockAttachTelemetry
        .mockRejectedValueOnce(new ApiError('Unavailable', 503))
        .mockResolvedValueOnce(undefined);

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'flush-retry-1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 14,
          durationMinutes: 4,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
      });

      // Advance past the 5s backoff delay without flipping serverConnected.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(2);
      });
      expect(mockAttachTelemetry).toHaveBeenLastCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 14,
          durationMinutes: 4,
        },
        DETACHED_OWNER_CONFIG
      );

      // Verify discard cancels any scheduled flush retry timer for another session.
      const secondSid = '99999999-1111-4111-8111-111111111111';
      mockGetWorkout.mockResolvedValueOnce(
        makeSession({
          id: secondSid,
          entry_date: '2026-12-10',
          exercises: [{ ...makeSession().exercises[0], id: ownedEntry2 }],
        })
      );
      mockAttachTelemetry.mockRejectedValueOnce(
        new ApiError('Rate limited', 429)
      );
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'flush-retry-discard',
          sessionId: secondSid,
          exerciseEntryId: ownedEntry2,
          samples: detachedSamples,
          activeEnergyKcal: 9,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(3);
      });

      await act(async () => {
        fire('onWorkoutDiscard', { sessionId: secondSid });
        await jest.advanceTimersByTimeAsync(15_000);
      });
      expect(mockAttachTelemetry).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('aborts telemetry flush without posting if the active server config in storage switches before accountEpoch advances', async () => {
    const OTHER_CONFIG = {
      id: 'server-b',
      name: 'Other Server',
      url: 'https://other.example.com',
      apiKey: '',
    };
    let releaseGet!: (session: PresetSessionResponse) => void;
    mockGetWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          releaseGet = resolve;
        })
    );

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    act(() => {
      fire('onHeartRateBatch', {
        clientId: 'pin-mismatch-1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 19,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
    });

    // Switch active server in storage WITHOUT firing account-switch callback yet.
    await AsyncStorage.setItem(
      'serverConfigs',
      JSON.stringify([DETACHED_OWNER_CONFIG, OTHER_CONFIG])
    );
    await AsyncStorage.setItem('activeServerConfigId', OTHER_CONFIG.id);
    clearServerConfigCache();

    await act(async () => {
      releaseGet(makeDetachedServerSession());
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockAttachTelemetry).not.toHaveBeenCalled();
  });

  it('uses an absolute chunk-release deadline so slow sibling entry POSTs do not extend the 120s cap', async () => {
    jest.useFakeTimers();
    try {
      let releaseFirstEntry!: () => void;
      let notifyFirstStarted!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        notifyFirstStarted = resolve;
      });
      mockAttachTelemetry
        .mockImplementationOnce(() => {
          notifyFirstStarted();
          return new Promise<void>((resolve) => {
            releaseFirstEntry = resolve;
          });
        })
        .mockResolvedValue(undefined);

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      const partialSamples = [
        { t: '2026-12-10T14:02:00.000Z', bpm: 118 },
        { t: '2026-12-10T14:02:30.000Z', bpm: 124 },
      ];
      // First deliver an incomplete chunk group for ownedEntry2 (firstSeenAt = t0).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'abs-deadline-ex2-chunk1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: partialSamples,
          activeEnergyKcal: 11,
          allowDetachedSync: true,
          chunkGroupId: 'abs-group',
          chunkIndex: 1,
          chunkCount: 2,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'abs-deadline-ex2-chunk1',
        ]);
      });

      // Now deliver ownedEntry1, triggering a flush whose POST for ownedEntry1 takes 30s.
      act(() => {
        fire('onHeartRateBatch', {
          clientId: 'abs-deadline-ex1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 15,
          allowDetachedSync: true,
        });
      });
      await firstStarted;

      // 30s elapse while ownedEntry1's POST is in flight; then it finishes.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30_000);
        releaseFirstEntry();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Only 90s remain until t0 + 120s — advancing 90s must release ownedEntry2 right on time!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(90_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry2,
          {
            hrSamples: partialSamples,
            hrSource: 'watch',
            activeEnergyKcal: 11,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('captures detached chunk arrival time before slow getWorkout verification so verification latency does not extend the 120s cap', async () => {
    jest.useFakeTimers();
    try {
      let releaseGet!: (session: PresetSessionResponse) => void;
      mockGetWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            releaseGet = resolve;
          })
      );

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      const partialSamples = [
        { t: '2026-12-10T14:10:00.000Z', bpm: 121 },
        { t: '2026-12-10T14:10:30.000Z', bpm: 127 },
      ];
      // Arrive at t0 while getWorkout(detachedSessionId) is slow.
      act(() => {
        fire('onHeartRateBatch', {
          clientId: 'slow-verify-chunk-1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: partialSamples,
          activeEnergyKcal: 13,
          allowDetachedSync: true,
          chunkGroupId: 'slow-verify-group',
          chunkIndex: 1,
          chunkCount: 2,
        });
      });
      await waitFor(() => {
        expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      });

      // 40s elapse before getWorkout resolves.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(40_000);
        releaseGet(makeDetachedServerSession());
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'slow-verify-chunk-1',
        ]);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Only 80s remain until t0 + 120s — advancing 80s must release the incomplete chunk group!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(80_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry2,
          {
            hrSamples: partialSamples,
            hrSource: 'watch',
            activeEnergyKcal: 13,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('schedules the earlier incomplete-chunk release timer even when a sibling entry has a retryable failure on longer backoff', async () => {
    jest.useFakeTimers();
    try {
      let failOwnedEntry1 = true;
      mockAttachTelemetry.mockImplementation(async (entryId: string) => {
        if (entryId === ownedEntry1 && failOwnedEntry1) {
          throw new ApiError('temporary unavailable', 503);
        }
      });

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      const partialSamples = [
        { t: '2026-12-10T14:20:00.000Z', bpm: 123 },
        { t: '2026-12-10T14:20:30.000Z', bpm: 129 },
      ];
      // Deliver incomplete chunk group for ownedEntry2 (deadline = t0 + 120s) and failing ownedEntry1.
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'backoff-chunk-ex2-1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: partialSamples,
          activeEnergyKcal: 14,
          allowDetachedSync: true,
          chunkGroupId: 'backoff-group',
          chunkIndex: 1,
          chunkCount: 2,
        });
        fire('onHeartRateBatch', {
          clientId: 'backoff-fail-ex1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 16,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry1,
          expect.anything(),
          DETACHED_OWNER_CONFIG
        );
      });

      // Backoff sequence for detached telemetry is 2s -> 5s -> 15s -> 30s -> 60s.
      // Advance 112s (2+5+15+30+60 = 112s) so ownedEntry1 is now on 60s backoff, while
      // ownedEntry2's 120s chunk deadline is only 8s away (much sooner than 60s!).
      await act(async () => {
        await jest.advanceTimersByTimeAsync(112_000);
      });
      expect(
        mockAttachTelemetry.mock.calls.some(([id]) => id === ownedEntry2)
      ).toBe(false);

      // Advancing just 8s (to t0 + 120s, well before the 60s retry backoff) must release ownedEntry2!
      failOwnedEntry1 = false;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(8_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry2,
          {
            hrSamples: partialSamples,
            hrSource: 'watch',
            activeEnergyKcal: 14,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('retains earliest chunk arrival timestamp across MAX_TRACKED_SESSIONS overflow deferral', async () => {
    jest.useFakeTimers();
    try {
      const fillerIds = [
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      ];
      const fillerEntryIds = [
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
      ];
      const overflowSessionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const overflowEntryId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

      mockGetWorkout.mockImplementation(async (sessionId: string) => {
        const fillerIdx = fillerIds.indexOf(sessionId);
        if (fillerIdx >= 0) {
          return {
            ...makeDetachedServerSession(sessionId),
            exercises: [
              {
                id: fillerEntryIds[fillerIdx],
                exercise_id: 1,
                exercise_name: 'Bench',
                sets: [],
              },
            ],
          } as unknown as PresetSessionResponse;
        }
        return {
          ...makeDetachedServerSession(overflowSessionId),
          exercises: [
            {
              id: overflowEntryId,
              exercise_id: 2,
              exercise_name: 'Row',
              sets: [],
            },
          ],
        } as unknown as PresetSessionResponse;
      });

      let allowFillerAttach = false;
      mockAttachTelemetry.mockImplementation(async (entryId: string) => {
        if (fillerEntryIds.includes(entryId) && !allowFillerAttach) {
          throw new ApiError('temporary unavailable', 503);
        }
      });

      const overflowChunk = {
        clientId: 'overflow-chunk-1',
        sessionId: overflowSessionId,
        exerciseEntryId: overflowEntryId,
        samples: [
          { t: '2026-12-10T14:30:00.000Z', bpm: 122 },
          { t: '2026-12-10T14:30:30.000Z', bpm: 128 },
        ],
        hrSource: 'watch',
        activeEnergyKcal: 12,
        allowDetachedSync: true,
        chunkGroupId: 'overflow-group',
        chunkIndex: 1,
        chunkCount: 2,
        ownerId: OWNER,
      };
      let overflowQueuedInNative = false;
      mockPendingHeartRateBatches.mockImplementation(async () =>
        overflowQueuedInNative ? [overflowChunk] : []
      );

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Fill all 3 MAX_TRACKED_SESSIONS slots with unposted failing sessions.
      for (let i = 0; i < fillerIds.length; i += 1) {
        await act(async () => {
          fire('onHeartRateBatch', {
            clientId: `filler-${i}`,
            sessionId: fillerIds[i],
            exerciseEntryId: fillerEntryIds[i],
            samples: detachedSamples,
            activeEnergyKcal: 10,
            allowDetachedSync: true,
          });
        });
        await waitFor(() => {
          expect(mockAckHeartRateBatches).toHaveBeenCalledWith([`filler-${i}`]);
        });
      }

      // Now deliver the 4th session's incomplete chunk at t0: rejected by MAX_TRACKED_SESSIONS
      // capacity guard (stays unacked in native queue), yet earliest arrival t0 must be captured!
      overflowQueuedInNative = true;
      await act(async () => {
        fire('onHeartRateBatch', overflowChunk);
      });
      expect(mockGetWorkout).not.toHaveBeenCalledWith(
        overflowSessionId,
        expect.anything()
      );

      // 40s pass while slots remain full; then filler slots clear and native replays overflowChunk.
      allowFillerAttach = true;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(40_000);
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'overflow-chunk-1',
        ]);
      });
      overflowQueuedInNative = false;
      expect(
        mockAttachTelemetry.mock.calls.some(([id]) => id === overflowEntryId)
      ).toBe(false);

      // Only 80s remain until t0 + 120s — advancing 80s must release overflowEntryId!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(80_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          overflowEntryId,
          {
            hrSamples: overflowChunk.samples,
            hrSource: 'watch',
            activeEnergyKcal: 12,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('defers phone-started flush retryably when active ServerConfig is transiently missing instead of posting unpinned', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-10T16:00:00.000Z'));
      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      act(() => {
        getStore().startWorkout(makeSession());
      });
      act(() => {
        fire('onHeartRateBatch', {
          clientId: 'phone-missing-cfg-1',
          sessionId: 'session-1',
          exerciseEntryId: 'ex-uuid-1',
          samples: detachedSamples,
          activeEnergyKcal: 18,
        });
      });

      // Remove serverConfigs before finishing so getActiveServerConfig() resolves null.
      await AsyncStorage.removeItem('serverConfigs');
      clearServerConfigCache();

      await act(async () => {
        getStore().clearWorkout();
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });

      // Must NOT fall back to 2-arg unpinned attachExerciseEntryWatchTelemetry.
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Restore serverConfigs and let the scheduled retry fire.
      await AsyncStorage.setItem(
        'serverConfigs',
        JSON.stringify([DETACHED_OWNER_CONFIG])
      );
      clearServerConfigCache();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_500);
      });

      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          'ex-uuid-1',
          {
            hrSamples: detachedSamples,
            hrSource: 'watch',
            activeEnergyKcal: 18,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('expires each incomplete chunk group on its own 120s deadline so a newer group keeps its full wait window', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-10T16:10:00.000Z'));
      mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Group A chunk 0/2 arrives at t0.
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'stagger-a-0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: [
            { t: '2026-12-10T16:00:00.000Z', bpm: 118 },
            { t: '2026-12-10T16:00:10.000Z', bpm: 122 },
          ],
          hrSource: 'watch',
          activeEnergyKcal: 10,
          allowDetachedSync: true,
          chunkGroupId: 'grp-stagger-a',
          chunkIndex: 0,
          chunkCount: 2,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['stagger-a-0']);
      });

      // 110s pass; Group B chunk 0/2 arrives on the SAME exercise at t0 + 110s.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(110_000);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'stagger-b-0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: [{ t: '2026-12-10T16:02:00.000Z', bpm: 130 }],
          activeEnergyKcal: 7,
          allowDetachedSync: true,
          chunkGroupId: 'grp-stagger-b',
          chunkIndex: 0,
          chunkCount: 2,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['stagger-b-0']);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // At t0 + 120s, Group A expires independently, while Group B still keeps
      // its own full 120s wait window (110s remaining).
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Advancing 110s more (to t0 + 230s) expires Group B on its own deadline
      // and attaches all accumulated samples and calories for ownedEntry1.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(110_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry1,
          {
            hrSamples: [
              { t: '2026-12-10T16:00:00.000Z', bpm: 118 },
              { t: '2026-12-10T16:00:10.000Z', bpm: 122 },
              { t: '2026-12-10T16:02:00.000Z', bpm: 130 },
            ],
            hrSource: 'watch',
            activeEnergyKcal: 17,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('honors native receivedAtMs on replayed detached incomplete chunk batches across phone restart', async () => {
    jest.useFakeTimers();
    try {
      const restartNow = Date.parse('2026-12-10T16:20:00.000Z');
      jest.setSystemTime(restartNow);
      mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
      mockPendingHeartRateBatches.mockResolvedValue([
        stamp({
          clientId: 'native-replay-chunk-0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 14,
          allowDetachedSync: true,
          chunkGroupId: 'grp-native-restart',
          chunkIndex: 0,
          chunkCount: 2,
          receivedAtMs: restartNow - 50_000,
        }),
      ]);

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'native-replay-chunk-0',
        ]);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Only 70s remain of the original 120s window from receivedAtMs!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(70_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry1,
          {
            hrSamples: detachedSamples,
            hrSource: 'watch',
            activeEnergyKcal: 14,
          },
          DETACHED_OWNER_CONFIG
        );
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('falls back to a surviving server exercise entry when detached workoutEffort references a deleted watch exerciseEntryId', async () => {
    const survivingOnly = makeSession({
      id: detachedSessionId,
      entry_date: '2026-12-10',
      exercises: [
        {
          ...makeSession().exercises[0],
          id: ownedEntry2,
        },
      ],
    });
    mockGetWorkout.mockResolvedValue(survivingOnly);
    mockSetEffort.mockResolvedValue(undefined);

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    await act(async () => {
      fire('onWorkoutEffort', {
        clientId: 'det-effort-deleted-entry',
        sessionId: detachedSessionId,
        rating: 8,
        ownerId: OWNER,
        allowDetachedSync: true,
        exerciseEntryId: ownedEntry1,
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockSetEffort).toHaveBeenCalledWith(
        ownedEntry2,
        8,
        DETACHED_OWNER_CONFIG
      );
    });
  });

  it('preserves earlier chunk-deadline wake-ups across another exercise failure backoff and skips the backed-off exercise until due', async () => {
    jest.useFakeTimers();
    try {
      const t0 = Date.parse('2026-12-10T17:00:00.000Z');
      jest.setSystemTime(t0);
      mockGetWorkout.mockResolvedValue(makeDetachedServerSession());

      let entry1FailCount = 0;
      let entry1Calls = 0;
      mockAttachTelemetry.mockImplementation(async (entryId: string) => {
        if (entryId === ownedEntry1) {
          entry1Calls += 1;
          if (entry1FailCount < 2) {
            entry1FailCount += 1;
            throw new ApiError('Server error: 503', 503);
          }
        }
      });

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Exercise 1 fails at t0 -> 5s backoff (retryAt = t0 + 5s).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'backoff-ex1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 11,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(entry1Calls).toBe(1);
      });

      // Exercise 2 gets an incomplete chunk 1/3 at t0, then chunk 0/3 with an EARLIER
      // native receivedAtMs (t0 - 110s) which pulls its 120s release deadline earlier to t0 + 10s.
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'backoff-ex2-c1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: [{ t: '2026-12-10T16:59:10.000Z', bpm: 132 }],
          activeEnergyKcal: 6,
          allowDetachedSync: true,
          chunkGroupId: 'grp-pull-earlier',
          chunkIndex: 1,
          chunkCount: 3,
        });
      });
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'backoff-ex2-c0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: [{ t: '2026-12-10T16:59:00.000Z', bpm: 126 }],
          activeEnergyKcal: 4,
          allowDetachedSync: true,
          chunkGroupId: 'grp-pull-earlier',
          chunkIndex: 0,
          chunkCount: 3,
          receivedAtMs: t0 - 110_000,
        });
      });
      // Exercise 1 is still in backoff at t0 so chunk arrival must NOT retry it early.
      expect(entry1Calls).toBe(1);

      // At t0 + 5s, Exercise 1 retries and fails a 2nd time -> 15s backoff (retryAt = t0 + 20s).
      // Exercise 2's earlier chunk deadline at t0 + 10s must NOT be pushed back to t0 + 20s!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => {
        expect(entry1Calls).toBe(2);
      });
      expect(
        mockAttachTelemetry.mock.calls.filter(([id]) => id === ownedEntry2)
      ).toHaveLength(0);

      // At t0 + 10s (5s later), Exercise 2 releases and attaches ON TIME while Exercise 1 stays skipped.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledWith(
          ownedEntry2,
          {
            hrSamples: [
              { t: '2026-12-10T16:59:00.000Z', bpm: 126 },
              { t: '2026-12-10T16:59:10.000Z', bpm: 132 },
            ],
            hrSource: 'watch',
            activeEnergyKcal: 10,
          },
          DETACHED_OWNER_CONFIG
        );
      });
      expect(entry1Calls).toBe(2);

      // At t0 + 20s (10s later), Exercise 1's remaining backoff expires and succeeds.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      await waitFor(() => {
        expect(entry1Calls).toBe(3);
      });
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 11,
        },
        DETACHED_OWNER_CONFIG
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('releases an expired incomplete chunk exercise while another exercise POST is still in flight without duplicating the in-flight POST', async () => {
    jest.useFakeTimers();
    try {
      const t0 = Date.parse('2026-12-10T17:15:00.000Z');
      jest.setSystemTime(t0);
      mockGetWorkout.mockResolvedValue(makeDetachedServerSession());

      let resolveEntry1Post!: () => void;
      let entry1PostCount = 0;
      let entry2PostCount = 0;
      mockAttachTelemetry.mockImplementation(async (entryId: string) => {
        if (entryId === ownedEntry1) {
          entry1PostCount += 1;
          await new Promise<void>((resolve) => {
            resolveEntry1Post = resolve;
          });
        } else if (entryId === ownedEntry2) {
          entry2PostCount += 1;
        }
      });

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Deliver Exercise 2 incomplete chunk first (with receivedAtMs = t0 - 115s -> due at t0 + 5s).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'inflight-ex2-c0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: [
            { t: '2026-12-10T17:12:00.000Z', bpm: 124 },
            { t: '2026-12-10T17:12:10.000Z', bpm: 129 },
          ],
          hrSource: 'watch',
          activeEnergyKcal: 9,
          allowDetachedSync: true,
          chunkGroupId: 'grp-while-inflight',
          chunkIndex: 0,
          chunkCount: 2,
          receivedAtMs: t0 - 115_000,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'inflight-ex2-c0',
        ]);
      });

      // Now deliver Exercise 1 -> starts an in-flight POST (clears session.unposted = false while pending).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'inflight-ex1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 13,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(entry1PostCount).toBe(1);
      });
      expect(entry2PostCount).toBe(0);

      // Advance 5s while Exercise 1's POST is STILL in flight: Exercise 2 must release & POST
      // immediately WITHOUT starting a second concurrent POST for Exercise 1!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => {
        expect(entry2PostCount).toBe(1);
      });
      expect(entry1PostCount).toBe(1);

      // Complete Exercise 1's in-flight POST cleanly.
      await act(async () => {
        resolveEntry1Post();
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(entry1PostCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('triggers a follow-up flush with live combined telemetry when a batch arrives mid-POST without resending unchanged sibling exercises', async () => {
    mockGetWorkout.mockResolvedValue(makeDetachedServerSession());

    let resolveFirstPost!: () => void;
    const postedPayloads: Record<string, unknown>[] = [];
    let entry2PostCount = 0;
    mockAttachTelemetry.mockImplementation(
      async (entryId: string, body: Record<string, unknown>) => {
        if (entryId === ownedEntry2) {
          entry2PostCount += 1;
          return;
        }
        if (entryId !== ownedEntry1) return;
        postedPayloads.push(body);
        if (postedPayloads.length === 1) {
          await new Promise<void>((resolve) => {
            resolveFirstPost = resolve;
          });
        }
      }
    );

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Attach Exercise 2 first so its version is already acknowledged.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'midpost-ex2-1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry2,
        samples: [
          { t: '2026-12-10T17:10:00.000Z', bpm: 120 },
          { t: '2026-12-10T17:10:10.000Z', bpm: 125 },
        ],
        hrSource: 'watch',
        activeEnergyKcal: 6,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(entry2PostCount).toBe(1);
    });

    // Deliver initial batch for Exercise 1 -> starts first in-flight POST.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'midpost-batch-1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 10,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(postedPayloads).toHaveLength(1);
    });
    expect(postedPayloads[0]).toEqual({
      hrSamples: detachedSamples,
      hrSource: 'watch',
      activeEnergyKcal: 10,
    });
    expect(entry2PostCount).toBe(1);

    // While the first POST is still in flight, deliver a second batch for Exercise 1.
    // It must NOT start a concurrent duplicate POST.
    const extraSample = { t: '2026-12-10T17:13:00.000Z', bpm: 142 };
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'midpost-batch-2',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: [extraSample],
        activeEnergyKcal: 7,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['midpost-batch-2']);
    });
    expect(postedPayloads).toHaveLength(1);

    // Resolve the first POST -> follow-up flush must automatically POST the combined live payload
    // for Exercise 1, skip already-acknowledged Exercise 2, and settle with no third POST.
    await act(async () => {
      resolveFirstPost();
    });
    await waitFor(() => {
      expect(postedPayloads).toHaveLength(2);
    });
    expect(postedPayloads[1]).toEqual({
      hrSamples: [...detachedSamples, extraSample],
      hrSource: 'watch',
      activeEnergyKcal: 17,
    });
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
    expect(postedPayloads).toHaveLength(2);
    expect(entry2PostCount).toBe(1);
  });

  it('uploads a late chunk immediately without restarting a 120s wait after its chunk group already expired', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-10T18:00:00.000Z'));
      mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      const chunk0Samples = [
        { t: '2026-12-10T17:55:00.000Z', bpm: 120 },
        { t: '2026-12-10T17:55:15.000Z', bpm: 125 },
      ];
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'exp-late-c0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: chunk0Samples,
          activeEnergyKcal: 10,
          allowDetachedSync: true,
          chunkGroupId: 'grp-expired-once',
          chunkIndex: 0,
          chunkCount: 2,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith(['exp-late-c0']);
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Expire at 120s -> posts chunk 0 and records grp-expired-once as released.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(120_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
      });

      // Late chunk 1 arrives 1s later -> must upload immediately without another 120s wait!
      const chunk1Sample = { t: '2026-12-10T17:55:30.000Z', bpm: 132 };
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
        fire('onHeartRateBatch', {
          clientId: 'exp-late-c1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: [chunk1Sample],
          activeEnergyKcal: 5,
          allowDetachedSync: true,
          chunkGroupId: 'grp-expired-once',
          chunkIndex: 1,
          chunkCount: 2,
        });
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(2);
      });
      expect(mockAttachTelemetry).toHaveBeenLastCalledWith(
        ownedEntry1,
        {
          hrSamples: [...chunk0Samples, chunk1Sample],
          hrSource: 'watch',
          activeEnergyKcal: 15,
        },
        DETACHED_OWNER_CONFIG
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('scopes a deadline timer flush to its own session without awaiting another session slow POST', async () => {
    jest.useFakeTimers();
    try {
      const t0 = Date.parse('2026-12-10T18:10:00.000Z');
      jest.setSystemTime(t0);
      const otherSessionId = '99999999-9999-4999-8999-999999999999';
      const otherEntryId = '88888888-8888-4888-8888-888888888888';
      mockGetWorkout.mockImplementation(async (sid: string) => {
        if (sid === otherSessionId) {
          return {
            ...makeDetachedServerSession(),
            id: otherSessionId,
            exercises: [
              {
                ...makeDetachedServerSession().exercises[0],
                id: otherEntryId,
              },
            ],
          };
        }
        return makeDetachedServerSession();
      });

      let resolveOtherPost!: () => void;
      let otherPostStarted = false;
      let targetPosted = false;
      mockAttachTelemetry.mockImplementation(async (entryId: string) => {
        if (entryId === otherEntryId) {
          otherPostStarted = true;
          await new Promise<void>((resolve) => {
            resolveOtherPost = resolve;
          });
        } else if (entryId === ownedEntry1) {
          targetPosted = true;
        }
      });

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Start an incomplete chunk on target detachedSessionId due in 5s (receivedAtMs = t0 - 115s).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'scoped-target-c0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 8,
          allowDetachedSync: true,
          chunkGroupId: 'grp-scoped-deadline',
          chunkIndex: 0,
          chunkCount: 2,
          receivedAtMs: t0 - 115_000,
        });
      });
      await waitFor(() => {
        expect(mockAckHeartRateBatches).toHaveBeenCalledWith([
          'scoped-target-c0',
        ]);
      });

      // Deliver a batch for otherSessionId whose POST hangs indefinitely.
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'scoped-other-1',
          sessionId: otherSessionId,
          exerciseEntryId: otherEntryId,
          samples: detachedSamples,
          activeEnergyKcal: 12,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(otherPostStarted).toBe(true);
      });
      expect(targetPosted).toBe(false);

      // Advance 5s so detachedSessionId's deadline fires while otherSessionId is still hanging.
      // Because the timer flush is scoped to detachedSessionId, ownedEntry1 must upload immediately!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => {
        expect(targetPosted).toBe(true);
      });

      await act(async () => {
        resolveOtherPost();
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('reposts authoritative Apple workout zones after a sibling HR entry recovers from a retryable 503', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-10T18:20:00.000Z'));
      mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
      const wireAppleZones = [
        { index: 1, minimumBpm: 90, maximumBpm: 110, seconds: 60 },
        { index: 2, minimumBpm: 110, maximumBpm: 130, seconds: 120 },
        { index: 3, minimumBpm: 130, maximumBpm: 150, seconds: 90 },
        { index: 4, minimumBpm: 150, maximumBpm: 170, seconds: 30 },
        { index: 5, minimumBpm: 170, maximumBpm: 190, seconds: 0 },
      ];

      let entry1Attempts = 0;
      const callOrder: string[] = [];
      mockAttachTelemetry.mockImplementation(
        async (entryId: string, body: Record<string, unknown>) => {
          callOrder.push(`${entryId}:${body.appleZones ? 'zones' : 'hr'}`);
          if (entryId === ownedEntry1) {
            entry1Attempts += 1;
            if (entry1Attempts === 1) {
              throw new ApiError(503, 'Service Unavailable');
            }
          }
        }
      );

      renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Deliver Entry 1 HR (fails first attempt with 503) and Entry 2 appleZones (succeeds first attempt).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'apple-ex1-hr',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          activeEnergyKcal: 11,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(entry1Attempts).toBe(1);
      });

      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'apple-ex2-zones',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: [],
          appleZones: wireAppleZones,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(callOrder).toContain(`${ownedEntry2}:zones`);
      });

      // Advance 5s so Entry 1 retries and succeeds -> Entry 2 MUST repost its authoritative
      // appleZones right after Entry 1 so computed zones from Entry 1 are cleared!
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => {
        expect(callOrder).toEqual([
          `${ownedEntry1}:hr`,
          `${ownedEntry2}:zones`,
          `${ownedEntry1}:hr`,
          `${ownedEntry2}:zones`,
        ]);
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('applies a delayed-pause negative calorie trim delta to a live phone-started workout without going negative', async () => {
    const baseSession = makeDetachedServerSession();
    const liveSession = {
      ...baseSession,
      exercises: [baseSession.exercises[0]],
    };
    useActiveWorkoutStore.getState().startWorkout(liveSession);
    const liveStartedAt = useActiveWorkoutStore.getState().startedAt!;

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Initial live workout batch adds 12 kcal.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'pause-trim-initial',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 12,
      });
    });
    expect(useLiveWorkoutEnergyStore.getState().energy).toEqual({
      sessionId: detachedSessionId,
      startedAt: liveStartedAt,
      kcal: 12,
    });

    // Delayed phone pause triggers a negative energy trim batch (-4.5 kcal, empty samples).
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'pause-trim-delta',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: [],
        activeEnergyKcal: -4.5,
      });
    });
    expect(useLiveWorkoutEnergyStore.getState().energy).toEqual({
      sessionId: detachedSessionId,
      startedAt: liveStartedAt,
      kcal: 7.5,
    });

    // Finishing the workout attaches the trimmed total (7.5 kcal), not the pre-trim 12 kcal.
    await act(async () => {
      useActiveWorkoutStore.getState().clearWorkout();
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 7.5,
        },
        DETACHED_OWNER_CONFIG
      );
    });

    // A full trim down to 0 stores explicit 0 (instead of deleting) and reposts activeEnergyKcal: 0.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'pause-trim-to-zero',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: [],
        activeEnergyKcal: -10,
      });
    });
    await waitFor(() => {
      expect(mockAttachTelemetry).toHaveBeenLastCalledWith(
        ownedEntry1,
        {
          hrSamples: detachedSamples,
          hrSource: 'watch',
          activeEnergyKcal: 0,
        },
        DETACHED_OWNER_CONFIG
      );
    });
  });

  it('triggers a follow-up flush for Apple workout zones that arrive while a sibling HR upload is in flight', async () => {
    mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
    const wireAppleZones = [
      { index: 1, minimumBpm: 90, maximumBpm: 110, seconds: 60 },
      { index: 2, minimumBpm: 110, maximumBpm: 130, seconds: 120 },
      { index: 3, minimumBpm: 130, maximumBpm: 150, seconds: 90 },
      { index: 4, minimumBpm: 150, maximumBpm: 170, seconds: 30 },
      { index: 5, minimumBpm: 170, maximumBpm: 190, seconds: 0 },
    ];

    let resolveEntry1!: () => void;
    const callOrder: string[] = [];
    mockAttachTelemetry.mockImplementation(
      async (entryId: string, body: Record<string, unknown>) => {
        callOrder.push(`${entryId}:${body.appleZones ? 'zones' : 'hr'}`);
        if (entryId === ownedEntry1) {
          await new Promise<void>((resolve) => {
            resolveEntry1 = resolve;
          });
        }
      }
    );

    renderHook(() => useWatchWorkoutBridge(true, true));
    await waitFor(() => {
      expect(mockPendingHeartRateBatches).toHaveBeenCalled();
    });

    // Start Entry 1 HR POST (Entry 2 is not in Entry 1 pass's `ordered` list yet).
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'apple-midpost-ex1',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry1,
        samples: detachedSamples,
        activeEnergyKcal: 10,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(callOrder).toEqual([`${ownedEntry1}:hr`]);
    });

    // While Entry 1 is in flight, Entry 2 zones arrive and complete first.
    await act(async () => {
      fire('onHeartRateBatch', {
        clientId: 'apple-midpost-ex2',
        sessionId: detachedSessionId,
        exerciseEntryId: ownedEntry2,
        samples: [],
        appleZones: wireAppleZones,
        allowDetachedSync: true,
      });
    });
    await waitFor(() => {
      expect(callOrder).toEqual([`${ownedEntry1}:hr`, `${ownedEntry2}:zones`]);
    });

    // Now Entry 1 finishes -> follow-up flush MUST repost Entry 2 zones last!
    await act(async () => {
      resolveEntry1();
    });
    await waitFor(() => {
      expect(callOrder).toEqual([
        `${ownedEntry1}:hr`,
        `${ownedEntry2}:zones`,
        `${ownedEntry2}:zones`,
      ]);
    });
  });

  it('sends a zones-only repair omitting unchanged HR samples when the zones entry also has HR samples', async () => {
    mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
    const wireAppleZones = [
      { index: 1, minimumBpm: 90, maximumBpm: 110, seconds: 60 },
      { index: 2, minimumBpm: 110, maximumBpm: 130, seconds: 120 },
      { index: 3, minimumBpm: 130, maximumBpm: 150, seconds: 90 },
      { index: 4, minimumBpm: 150, maximumBpm: 170, seconds: 30 },
      { index: 5, minimumBpm: 170, maximumBpm: 190, seconds: 0 },
    ];
    const ex2Samples = [
      { t: '2026-04-20T09:05:00Z', bpm: 138 },
      { t: '2026-04-20T09:05:30Z', bpm: 142 },
    ];

    let entry1Attempts = 0;
    const recordedCalls: {
      entryId: string;
      body: Record<string, unknown>;
    }[] = [];
    mockAttachTelemetry.mockImplementation(
      async (entryId: string, body: Record<string, unknown>) => {
        recordedCalls.push({ entryId, body: { ...body } });
        if (entryId === ownedEntry1 && entry1Attempts === 0) {
          entry1Attempts += 1;
          throw new ApiError('temporary failure', 503);
        }
      }
    );

    jest.useFakeTimers();
    let unmountHook: (() => void) | undefined;
    try {
      const rendered = renderHook(() => useWatchWorkoutBridge(true, true));
      unmountHook = rendered.unmount;
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Entry 2 posts its own HR samples + calories + Apple zones first (succeeds).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'apple-zones-with-hr-ex2',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: ex2Samples,
          activeEnergyKcal: 25,
          appleZones: wireAppleZones,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(recordedCalls).toHaveLength(1);
      });
      expect(recordedCalls[0].entryId).toBe(ownedEntry2);
      expect(recordedCalls[0].body.hrSamples).toHaveLength(2);
      expect(recordedCalls[0].body.activeEnergyKcal).toBe(25);
      expect(recordedCalls[0].body.appleZones).toBeDefined();

      // Entry 1 HR fails with 503 first, then succeeds on retry.
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'apple-zones-with-hr-ex1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(recordedCalls).toHaveLength(2);
      });

      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      await waitFor(() => {
        expect(recordedCalls.length).toBeGreaterThanOrEqual(4);
      });
    } finally {
      unmountHook?.();
      jest.clearAllTimers();
      jest.useRealTimers();
    }

    const repairCall = recordedCalls[recordedCalls.length - 1];
    expect(repairCall.entryId).toBe(ownedEntry2);
    expect(repairCall.body.appleZones).toBeDefined();
    expect(repairCall.body.hrSamples).toBeUndefined();
    expect(repairCall.body.activeEnergyKcal).toBeUndefined();
    expect(repairCall.body.durationMinutes).toBeUndefined();
  });

  it('persists releasedChunkGroups across phone restarts so late sibling chunks upload immediately', async () => {
    mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
    jest.useFakeTimers();
    const baseNow = new Date('2026-04-20T12:00:00Z').getTime();
    jest.setSystemTime(baseNow);
    try {
      const firstMount = renderHook(() => useWatchWorkoutBridge(true, true));
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Chunk 0 of 2 arrives and waits for the 120s incomplete-group deadline.
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'chunk-restart-0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          chunkGroupId: 'grp-restart',
          chunkIndex: 0,
          chunkCount: 2,
          receivedAtMs: baseNow,
          allowDetachedSync: true,
        });
      });
      expect(mockAttachTelemetry).not.toHaveBeenCalled();

      // Advance past the 120s deadline -> chunk 0 releases, posts, and persists releasedChunkGroups.
      await act(async () => {
        jest.advanceTimersByTime(121_000);
      });
      await waitFor(() => {
        expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        await settleWatchTelemetryWrites();
      });
      firstMount.unmount();

      // Simulate phone restart (fresh hook mount restores persisted releasedChunkGroups).
      mockAttachTelemetry.mockClear();
      const secondMount = renderHook(() => useWatchWorkoutBridge(true, true));
      try {
        await waitFor(() => {
          expect(
            mockPendingHeartRateBatches.mock.calls.length
          ).toBeGreaterThanOrEqual(2);
        });

        // Late chunk 1 arrives after restart -> uploads immediately without waiting 120s!
        await act(async () => {
          fire('onHeartRateBatch', {
            clientId: 'chunk-restart-1',
            sessionId: detachedSessionId,
            exerciseEntryId: ownedEntry1,
            samples: [
              { t: '2026-04-20T09:02:00Z', bpm: 146 },
              { t: '2026-04-20T09:02:30Z', bpm: 148 },
            ],
            chunkGroupId: 'grp-restart',
            chunkIndex: 1,
            chunkCount: 2,
            receivedAtMs: baseNow + 130_000,
            allowDetachedSync: true,
          });
        });
        await waitFor(() => {
          expect(mockAttachTelemetry).toHaveBeenCalledTimes(1);
        });
        expect(mockAttachTelemetry.mock.calls[0][1].hrSamples).toHaveLength(4);
      } finally {
        secondMount.unmount();
      }
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('marks session unposted and flushes expired chunk entry during sweep even while an earlier entry POST is in flight', async () => {
    const otherSessionId = '33333333-3333-4333-8333-333333333333';
    const otherEntryId = '44444444-4444-4444-8444-444444444444';
    mockGetWorkout.mockImplementation(async (sessionId: string) => {
      if (sessionId === otherSessionId) {
        return {
          ...makeDetachedServerSession(),
          id: otherSessionId,
          exercises: [
            {
              id: otherEntryId,
              exercise_id: 'ex-other',
              sets: [{ id: 201 }],
            },
          ],
        } as unknown as PresetSessionResponse;
      }
      return makeDetachedServerSession();
    });

    let resolveEntry1!: () => void;
    const startedEntries: string[] = [];
    mockAttachTelemetry.mockImplementation(async (entryId: string) => {
      startedEntries.push(entryId);
      if (entryId === ownedEntry1) {
        await new Promise<void>((resolve) => {
          resolveEntry1 = resolve;
        });
      }
    });

    jest.useFakeTimers();
    const baseNow = new Date('2026-04-20T13:00:00Z').getTime();
    jest.setSystemTime(baseNow);
    let unmountHook: (() => void) | undefined;
    try {
      const rendered = renderHook(() => useWatchWorkoutBridge(true, true));
      unmountHook = rendered.unmount;
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Entry 2 has an incomplete chunk group; Entry 1 starts an in-flight POST (clearing session.unposted).
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'sweep-ex2-chunk0',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry2,
          samples: [
            { t: '2026-04-20T09:05:00Z', bpm: 136 },
            { t: '2026-04-20T09:05:30Z', bpm: 139 },
          ],
          chunkGroupId: 'grp-sweep',
          chunkIndex: 0,
          chunkCount: 2,
          receivedAtMs: baseNow,
          allowDetachedSync: true,
        });
        fire('onHeartRateBatch', {
          clientId: 'sweep-ex1-inflight',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: detachedSamples,
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(startedEntries).toEqual([ownedEntry1]);
      });

      // Jump clock past Entry 2's 120s deadline WITHOUT firing timers yet, then admit another session
      // whose `pruneSessions()` sweep releases Entry 2's expired chunk group while Entry 1 is still in flight.
      jest.setSystemTime(baseNow + 121_000);
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'sweep-other-session',
          sessionId: otherSessionId,
          exerciseEntryId: otherEntryId,
          samples: detachedSamples,
          allowDetachedSync: true,
        });
      });

      // Entry 2 MUST upload immediately while Entry 1 is still in flight, with ZERO duplicate POST for Entry 1!
      await waitFor(() => {
        expect(startedEntries).toContain(ownedEntry2);
      });
      expect(startedEntries.filter((id) => id === ownedEntry1)).toHaveLength(1);

      await act(async () => {
        resolveEntry1();
      });
    } finally {
      unmountHook?.();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('does not let an in-flight POST acknowledge samples merged by a restore after disabling and re-enabling the hook', async () => {
    mockGetWorkout.mockResolvedValue(makeDetachedServerSession());
    const t1 = { t: '2026-04-20T09:00:00Z', bpm: 130 };
    const t2 = { t: '2026-04-20T09:00:30Z', bpm: 135 };
    const t3 = { t: '2026-04-20T09:01:00Z', bpm: 142 };

    let resolveFirstPost!: () => void;
    const uploadedSampleCounts: number[] = [];
    const uploadedTimestamps: string[][] = [];
    mockAttachTelemetry.mockImplementation(
      async (_entryId: string, body: { hrSamples?: { t: string }[] }) => {
        const samples = body.hrSamples ?? [];
        uploadedSampleCounts.push(samples.length);
        uploadedTimestamps.push(samples.map((s) => s.t));
        if (uploadedSampleCounts.length === 1) {
          await new Promise<void>((resolve) => {
            resolveFirstPost = resolve;
          });
        }
      }
    );

    const { rerender, unmount } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useWatchWorkoutBridge(enabled, true),
      { initialProps: { enabled: true } }
    );
    try {
      await waitFor(() => {
        expect(mockPendingHeartRateBatches).toHaveBeenCalled();
      });

      // Start a deferred POST for [t1, t2].
      await act(async () => {
        fire('onHeartRateBatch', {
          clientId: 'restore-race-1',
          sessionId: detachedSessionId,
          exerciseEntryId: ownedEntry1,
          samples: [t1, t2],
          allowDetachedSync: true,
        });
      });
      await waitFor(() => {
        expect(uploadedSampleCounts).toEqual([2]);
      });

      // Persist t3 into storage while the first POST for [t1, t2] is still in flight.
      await settleWatchTelemetryWrites();
      const persistedWithT3: WatchTelemetrySessionState = {
        samples: new Map([[ownedEntry1, [t1, t2, t3]]]),
        energy: new Map(),
        durations: new Map(),
        durationFromTimeline: false,
        hrSources: new Map(),
        handledBatchClientIds: new Set(['restore-race-1', 'restore-race-2']),
        entryDate: '2026-04-20',
        unposted: true,
        endedAt: Date.now(),
        attribution: null,
        verifiedEntryIds: new Set([ownedEntry1, ownedEntry2]),
        ownerId: OWNER,
      };
      await writeWatchTelemetry(
        new Map([[detachedSessionId, persistedWithT3]]),
        OWNER
      );

      // Disable and re-enable the hook so restore merges t3 and resets version state
      // while the first POST is still in flight.
      rerender({ enabled: false });
      rerender({ enabled: true });
      await waitFor(() => {
        expect(
          mockPendingHeartRateBatches.mock.calls.length
        ).toBeGreaterThanOrEqual(2);
      });

      // Now resolve the pre-restore POST; it MUST NOT ack t3, and t3 MUST upload!
      await act(async () => {
        resolveFirstPost();
      });
      await waitFor(() => {
        expect(uploadedTimestamps.some((ts) => ts.includes(t3.t))).toBe(true);
      });
    } finally {
      unmount();
    }
  });
});
