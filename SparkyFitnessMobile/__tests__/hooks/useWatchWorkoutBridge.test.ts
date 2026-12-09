import {
  useLiveHeartRateStore,
  useLiveWorkoutEnergyStore,
} from '../../src/stores/liveHeartRateStore';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { PresetSessionResponse } from '@workspace/shared';
import { useWatchWorkoutBridge } from '../../src/hooks/useWatchWorkoutBridge';
import {
  __resetActiveWorkoutStoreForTests,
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
  notifyWatchTelemetryAccountSwitch,
  readWatchTelemetry,
  serializeWatchTelemetry,
  settleWatchTelemetryWrites,
  writeWatchTelemetry,
  type WatchTelemetrySessionState,
} from '../../src/utils/watchTelemetryPersistence';
import { ApiError } from '../../src/services/api/errors';
import { clearServerConfigCache } from '../../src/services/storage';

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

// The active server config in these tests. The native module stamps every
// batch it receives with the config that was active then.
const OWNER = 'config-a';
const BUFFER_KEY = `sparky.watchTelemetryBuffer.${OWNER}`;

function stamp<T extends object>(batch: T): T & { ownerId: string } {
  return { ownerId: OWNER, ...batch };
}

async function useActiveConfig(ownerId: string | null): Promise<void> {
  clearServerConfigCache();
  if (ownerId) await AsyncStorage.setItem('activeServerConfigId', ownerId);
  else await AsyncStorage.removeItem('activeServerConfigId');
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
      expect.objectContaining({ hrSamples: expect.any(Array) })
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

    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
      ],
    });
    expect(getStore().sessionId).toBeNull();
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
    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
      ],
    });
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
        hrSamples: [
          { t: '2026-09-17T10:04:00.000Z', bpm: 140 },
          { t: '2026-09-17T10:05:00.000Z', bpm: 144 },
        ],
      })
    );
    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      durationMinutes: 3,
    });
    expect(mockAttachTelemetry).not.toHaveBeenCalledWith(
      'ex-uuid-1',
      expect.objectContaining({ durationMinutes: 20 })
    );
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
      expect.objectContaining({ durationMinutes: 3 })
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

    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        { t: '2026-09-17T10:01:00.000Z', bpm: 131 },
      ],
      activeEnergyKcal: 20,
    });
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

    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      durationMinutes: 4.5,
    });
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
    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      activeEnergyKcal: 9,
    });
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
    expect(mockAttachTelemetry).toHaveBeenLastCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        { t: '2026-09-17T10:00:20.000Z', bpm: 134 },
        { t: '2026-09-17T10:00:30.000Z', bpm: 141 },
      ],
      activeEnergyKcal: 47,
    });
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

    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 118 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 124 },
      ],
      activeEnergyKcal: 9,
    });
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

    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
      ],
      activeEnergyKcal: 12.5,
    });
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
    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        { t: '2026-09-17T10:00:20.000Z', bpm: 134 },
      ],
    });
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
    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: [
        { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
        { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
      ],
      activeEnergyKcal: 12.5,
    });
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

    expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
      hrSamples: twoSamples,
      activeEnergyKcal: 12,
    });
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
      expect(mockAttachTelemetry).toHaveBeenCalledWith('ex-uuid-1', {
        hrSamples: [
          { t: '2026-09-17T10:00:00.000Z', bpm: 120 },
          { t: '2026-09-17T10:00:10.000Z', bpm: 128 },
        ],
        activeEnergyKcal: 9,
      });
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
});
