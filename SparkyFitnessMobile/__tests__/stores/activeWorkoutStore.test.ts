import { sendWorkoutEvent } from '../../src/services/api/workoutEventsApi';
jest.mock('../../src/services/api/workoutEventsApi', () => ({
  sendWorkoutEvent: jest.fn(),
}));
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import type { PresetSessionResponse } from '@workspace/shared';
import {
  __resetActiveWorkoutStoreForTests,
  initWorkoutNotificationActions,
  persistActiveWorkoutStoreNow,
  resolveLiveSetId,
  restSecAfterLoggingSet,
  upcomingRestForSet,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  addNotificationResponseListener,
  cancelScheduledNotification,
  dismissDeliveredNotification,
  fireRestCompleteCue,
  scheduleRestNotification,
} from '../../src/services/notifications';
import {
  fireSelectionHaptic,
  fireSuccessHaptic,
} from '../../src/services/haptics';
import { newUuid } from '../../src/utils/ids';
import { exerciseWeightUnit } from '../../src/utils/exerciseUnits';
import {
  buildSessionExercisesPayload,
  exerciseOffersSides,
  sessionStoresSetStart,
  storesSetStart,
} from '../../src/utils/workoutSession';
import { transformExerciseRow } from '../../src/services/api/exerciseApi';
import { buildActiveWorkoutUpdateBody } from '../../src/utils/activeWorkoutPayload';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type { Exercise } from '../../src/types/exercise';

jest.mock('../../src/services/notifications', () => ({
  scheduleRestNotification: jest.fn(async () => 'notif-abc'),
  cancelScheduledNotification: jest.fn(async () => undefined),
  fireRestCompleteCue: jest.fn(),
  COMPLETE_SET_ACTION: 'complete-set',
  addNotificationResponseListener: jest.fn(() => ({ remove: jest.fn() })),
  dismissDeliveredNotification: jest.fn(async () => undefined),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(async () => undefined),
}));

jest.mock('../../src/services/haptics', () => ({
  fireSuccessHaptic: jest.fn(),
  fireSelectionHaptic: jest.fn(),
}));

// Client-added exercise entries mint a uuid; mock it to deterministic
// `uuid-N` values (reset per test in the top-level beforeEach) so tests can
// assert stable ids instead of a random uuid.
jest.mock('../../src/utils/ids', () => ({ newUuid: jest.fn() }));
const mockNewUuid = newUuid as jest.MockedFunction<typeof newUuid>;
let uuidSeq = 0;

const mockSchedule = scheduleRestNotification as jest.MockedFunction<
  typeof scheduleRestNotification
>;
const mockCancel = cancelScheduledNotification as jest.MockedFunction<
  typeof cancelScheduledNotification
>;
const mockHaptic = fireRestCompleteCue as jest.MockedFunction<
  typeof fireRestCompleteCue
>;
const mockSuccessHaptic = fireSuccessHaptic as jest.MockedFunction<
  typeof fireSuccessHaptic
>;
const mockSelectionHaptic = fireSelectionHaptic as jest.MockedFunction<
  typeof fireSelectionHaptic
>;

const FIXED_NOW = 1_700_000_000_000;

function setAppState(state: string): void {
  Object.defineProperty(AppState, 'currentState', {
    get: () => state,
    configurable: true,
  });
}

function makeSession(
  overrides?: Partial<PresetSessionResponse>
): PresetSessionResponse {
  return {
    type: 'preset',
    id: 'session-1',
    entry_date: '2026-03-20',
    workout_preset_id: null,
    name: 'Push Day',
    description: null,
    notes: null,
    source: 'sparky',
    total_duration_minutes: 60,
    activity_details: [],
    exercises: [
      {
        id: 'ex-uuid-1',
        exercise_id: 'ex-1',
        duration_minutes: 20,
        calories_burned: 150,
        entry_date: '2026-03-20',
        notes: null,
        distance: null,
        avg_heart_rate: null,
        source: null,
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          calories_per_hour: 400,
          source: 'system',
          images: ['bench.jpg'],
        } as any,
        activity_details: [],
        sets: [
          {
            id: 101,
            set_number: 1,
            set_type: 'working',
            reps: 10,
            weight: 60,
            duration: null,
            rest_time: 60,
            notes: null,
            rpe: null,
            completed_at: null,
          },
          {
            id: 102,
            set_number: 2,
            set_type: 'working',
            reps: 8,
            weight: 70,
            duration: null,
            rest_time: 60,
            notes: null,
            rpe: null,
            completed_at: null,
          },
        ],
      } as any,
      {
        id: 'ex-uuid-2',
        exercise_id: 'ex-2',
        duration_minutes: 15,
        calories_burned: 120,
        entry_date: '2026-03-20',
        notes: null,
        distance: null,
        avg_heart_rate: null,
        source: null,
        exercise_snapshot: {
          id: 'ex-2',
          name: 'Squat',
          category: 'Strength',
          calories_per_hour: 500,
          source: 'system',
          images: ['squat.jpg'],
        } as any,
        activity_details: [],
        sets: [
          {
            id: 201,
            set_number: 1,
            set_type: 'working',
            reps: 5,
            weight: 100,
            duration: null,
            rest_time: 120,
            notes: null,
            rpe: null,
            completed_at: null,
          },
        ],
      } as any,
    ],
    ...overrides,
  };
}

/**
 * A superset of two exercises (X ids 301+, Y ids 401+) sharing one group, each
 * with `rounds` sets at a 90s group rest. Steps interleave rounds — X0, Y0, X1,
 * Y1, … — so the interior partner (Y) carries a step-baked 0 rest.
 */
function makeSupersetSession(rounds = 2): PresetSessionResponse {
  const makeSets = (base: number) =>
    Array.from({ length: rounds }, (_, i) => ({
      id: base + i,
      set_number: i + 1,
      set_type: 'working',
      reps: 8,
      weight: 50,
      duration: null,
      rest_time: 90,
      notes: null,
      rpe: null,
      completed_at: null,
    }));
  const makeMember = (
    entryId: string,
    exId: string,
    name: string,
    base: number
  ) =>
    ({
      id: entryId,
      exercise_id: exId,
      duration_minutes: 0,
      calories_burned: 0,
      entry_date: '2026-03-20',
      notes: null,
      distance: null,
      avg_heart_rate: null,
      source: null,
      superset_group: 1,
      exercise_snapshot: { id: exId, name, images: [`${exId}.jpg`] } as any,
      activity_details: [],
      sets: makeSets(base),
    }) as any;
  return makeSession({
    exercises: [
      makeMember('ex-x', 'x', 'Curl', 301),
      makeMember('ex-y', 'y', 'Pushdown', 401),
    ],
  });
}

/** Flush all pending microtasks (resolved promises). */
async function flushPromises(): Promise<void> {
  await jest.advanceTimersByTimeAsync(0);
}

describe('activeWorkoutStore', () => {
  beforeEach(async () => {
    __resetActiveWorkoutStoreForTests();
    mockSchedule.mockClear();
    mockCancel.mockClear();
    mockHaptic.mockClear();
    mockSuccessHaptic.mockClear();
    mockSelectionHaptic.mockClear();
    mockSchedule.mockImplementation(async () => 'notif-abc');
    uuidSeq = 0;
    mockNewUuid.mockImplementation(() => `uuid-${++uuidSeq}`);
    jest.useFakeTimers();
    jest.setSystemTime(new Date(FIXED_NOW));
    setAppState('active');
    await AsyncStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('emits live transitions once and distinguishes elapsed rest from a skip', () => {
    const store = useActiveWorkoutStore.getState();
    jest.mocked(sendWorkoutEvent).mockClear();
    store.startWorkout(makeSession());
    store.startSet('101');
    store.startSet('101');
    store.completeSet('101');
    store.completeSet('101');
    jest.advanceTimersByTime(60000);
    store.markRestReady();
    store.completeSet('102');
    store.dismissRest();
    jest.advanceTimersByTime(120000);
    expect(
      jest.mocked(sendWorkoutEvent).mock.calls.map(([, event]) => event)
    ).toEqual([
      'workout.started',
      'workout.set.started',
      'workout.set.completed',
      'workout.rest.started',
      'workout.rest.completed',
      'workout.set.completed',
      'workout.rest.started',
    ]);
  });

  describe('startWorkout', () => {
    it('builds steps in order across all exercises', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      const { steps, sessionId } = useActiveWorkoutStore.getState();
      expect(sessionId).toBe('session-1');
      expect(steps).toHaveLength(3);
      expect(steps.map((s) => s.setId)).toEqual(['101', '102', '201']);
      expect(steps[0].exerciseId).toBe('ex-uuid-1');
      expect(steps[2].exerciseId).toBe('ex-uuid-2');
    });

    it('sets activeSetId to the first step and rest to ready', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('101');
      expect(state.rest.state).toBe('ready');
      expect(state.rest.endsAt).toBeNull();
      expect(state.completedSetIds).toEqual({});
    });

    it('seeds completion from server completed_at and lands on the first uncompleted step', () => {
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = '2026-03-20T10:00:00.000Z';
      useActiveWorkoutStore.getState().startWorkout(session);
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({
        '101': Date.parse('2026-03-20T10:00:00.000Z'),
      });
      expect(state.activeSetId).toBe('102');
      // Server already knows these completions — nothing to save.
      expect(state.hasUnsavedChanges).toBe(false);
    });

    it('lands the cursor on the first hole in a non-contiguous completion map', () => {
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = '2026-03-20T10:00:00.000Z';
      session.exercises[1].sets[0].completed_at = '2026-03-20T10:05:00.000Z';
      useActiveWorkoutStore.getState().startWorkout(session);
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');
    });

    it('starts finished (activeSetId null) when every set is completed', () => {
      const session = makeSession();
      for (const exercise of session.exercises) {
        for (const s of exercise.sets)
          s.completed_at = '2026-03-20T10:00:00.000Z';
      }
      useActiveWorkoutStore.getState().startWorkout(session);
      expect(useActiveWorkoutStore.getState().activeSetId).toBeNull();
    });

    it('ignores unparseable completed_at values', () => {
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = 'not-a-date';
      useActiveWorkoutStore.getState().startWorkout(session);
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({});
      expect(state.activeSetId).toBe('101');
    });

    it('derives restSec from each set individually, not just the first', () => {
      const session = makeSession();
      session.exercises[0].sets[0].rest_time = 45;
      session.exercises[0].sets[1].rest_time = 75;
      useActiveWorkoutStore.getState().startWorkout(session);
      const { steps } = useActiveWorkoutStore.getState();
      expect(steps[0].restSec).toBe(45);
      expect(steps[1].restSec).toBe(75);
      expect(steps[2].restSec).toBe(120);
    });

    it('falls back to 90s only for the set whose rest_time is null', () => {
      const session = makeSession();
      session.exercises[0].sets[0].rest_time = null;
      useActiveWorkoutStore.getState().startWorkout(session);
      const { steps } = useActiveWorkoutStore.getState();
      expect(steps[0].restSec).toBe(90);
      // Unaffected — each set uses its own rest_time, not the first set's.
      expect(steps[1].restSec).toBe(60);
    });

    it('snapshots exerciseName and exerciseImage per step', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      const { steps } = useActiveWorkoutStore.getState();
      expect(steps[0].exerciseName).toBe('Bench Press');
      expect(steps[0].exerciseImage).toBe('bench.jpg');
      expect(steps[2].exerciseName).toBe('Squat');
      expect(steps[2].exerciseImage).toBe('squat.jpg');
    });

    it('cancels an existing rest notification before replacing state', () => {
      useActiveWorkoutStore.setState({
        rest: {
          state: 'resting',
          durationSec: 60,
          endsAt: FIXED_NOW + 60000,
          pausedRemainingMs: null,
          scheduledNotificationId: 'leaked-id',
          instanceToken: 1,
        },
      });
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(mockCancel).toHaveBeenCalledWith('leaked-id');
    });

    it('defaults createdByLiveStart to false', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(useActiveWorkoutStore.getState().createdByLiveStart).toBe(false);
    });

    it('sets createdByLiveStart when the live-start option is passed', () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(makeSession(), { createdByLiveStart: true });
      expect(useActiveWorkoutStore.getState().createdByLiveStart).toBe(true);
    });

    it('clearWorkout resets createdByLiveStart', () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(makeSession(), { createdByLiveStart: true });
      useActiveWorkoutStore.getState().clearWorkout();
      expect(useActiveWorkoutStore.getState().createdByLiveStart).toBe(false);
    });

    it('startWorkoutAtSet always marks the session as not live-start-created', () => {
      useActiveWorkoutStore.setState({ createdByLiveStart: true });
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '102');
      expect(useActiveWorkoutStore.getState().createdByLiveStart).toBe(false);
    });

    it('records the source preset link when passed', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        createdByLiveStart: true,
        sourcePresetId: 42,
        sourceServerConfigId: 'config-1',
      });
      const state = useActiveWorkoutStore.getState();
      expect(state.sourcePresetId).toBe(42);
      expect(state.sourceServerConfigId).toBe('config-1');
    });

    it('defaults the source preset link to null', () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(makeSession(), { createdByLiveStart: true });
      const state = useActiveWorkoutStore.getState();
      expect(state.sourcePresetId).toBeNull();
      expect(state.sourceServerConfigId).toBeNull();
    });

    it('clearWorkout resets the source preset link', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        sourcePresetId: 42,
        sourceServerConfigId: 'config-1',
      });
      useActiveWorkoutStore.getState().clearWorkout();
      const state = useActiveWorkoutStore.getState();
      expect(state.sourcePresetId).toBeNull();
      expect(state.sourceServerConfigId).toBeNull();
    });

    it('startWorkoutAtSet clears any source preset link', () => {
      useActiveWorkoutStore.setState({
        sourcePresetId: 42,
        sourceServerConfigId: 'config-1',
      });
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '102');
      const state = useActiveWorkoutStore.getState();
      expect(state.sourcePresetId).toBeNull();
      expect(state.sourceServerConfigId).toBeNull();
    });

    it('persists the source preset link via partialize', () => {
      const sessionChanges = [{ position: 1, replacementExerciseId: null }];
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        sourcePresetId: 42,
        sourceServerConfigId: 'config-1',
        sessionChanges,
      });
      const persisted = useActiveWorkoutStore.persist.getOptions().partialize!(
        useActiveWorkoutStore.getState()
      ) as Record<string, unknown>;
      expect(persisted.sourcePresetId).toBe(42);
      expect(persisted.sourceServerConfigId).toBe('config-1');
      expect(persisted.sessionChanges).toEqual(sessionChanges);
      useActiveWorkoutStore.getState().clearWorkout();
      expect(useActiveWorkoutStore.getState().sessionChanges).toEqual([]);
    });
  });

  describe('startWorkoutAtSet', () => {
    it('seeds all strictly-prior set IDs as completed and sets activeSetId to target', () => {
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '102');
      const state = useActiveWorkoutStore.getState();
      expect(state.sessionId).toBe('session-1');
      expect(state.completedSetIds).toEqual({ '101': FIXED_NOW });
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('ready');
      // The newly stamped prior needs to reach the server.
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('seeds no completions when target is the first set', () => {
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '101');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({});
      expect(state.activeSetId).toBe('101');
      expect(state.rest.state).toBe('ready');
      expect(state.hasUnsavedChanges).toBe(false);
    });

    it('preserves later server completions when restarting at an earlier set', () => {
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = '2026-03-20T10:00:00.000Z';
      session.exercises[1].sets[0].completed_at = '2026-03-20T10:10:00.000Z';
      useActiveWorkoutStore.getState().startWorkoutAtSet(session, '102');
      const state = useActiveWorkoutStore.getState();
      // Resume-with-holes: the later set stays checked, nothing is cleared.
      expect(state.completedSetIds).toEqual({
        '101': Date.parse('2026-03-20T10:00:00.000Z'),
        '201': Date.parse('2026-03-20T10:10:00.000Z'),
      });
      expect(state.activeSetId).toBe('102');
      // No priors were newly stamped — nothing to save.
      expect(state.hasUnsavedChanges).toBe(false);
    });

    it('captures the stored duration of entries that already have completions', () => {
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = new Date(
        FIXED_NOW - 10 * 60_000
      ).toISOString();
      useActiveWorkoutStore.getState().startWorkoutAtSet(session, '102');
      // Only the first entry was worked on before this run.
      expect(useActiveWorkoutStore.getState().resumedDurationMinutes).toEqual({
        'ex-uuid-1': 20,
      });
    });

    it('does not treat backfilled priors as resumed', () => {
      // No set was completed before; 101 and 102 are backfilled at start.
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '201');
      expect(useActiveWorkoutStore.getState().resumedDurationMinutes).toEqual(
        {}
      );
    });

    it('keeps server timestamps on already-completed priors and stamps only new ones', () => {
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = '2026-03-20T10:00:00.000Z';
      useActiveWorkoutStore.getState().startWorkoutAtSet(session, '201');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({
        '101': Date.parse('2026-03-20T10:00:00.000Z'),
        '102': FIXED_NOW,
      });
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('seeds all prior sets across exercises when target is the last set', () => {
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '201');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({
        '101': FIXED_NOW,
        '102': FIXED_NOW,
      });
      expect(state.activeSetId).toBe('201');
    });

    it('cancels a pre-existing rest notification before replacing state', () => {
      useActiveWorkoutStore.setState({
        rest: {
          state: 'resting',
          durationSec: 60,
          endsAt: FIXED_NOW + 60000,
          pausedRemainingMs: null,
          scheduledNotificationId: 'prior-notif',
          instanceToken: 1,
        },
      });
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '102');
      expect(mockCancel).toHaveBeenCalledWith('prior-notif');
    });

    it('is a no-op when setId does not exist in the session', () => {
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), 'nope');
      const state = useActiveWorkoutStore.getState();
      expect(state.sessionId).toBeNull();
      expect(state.steps).toEqual([]);
      expect(state.activeSetId).toBeNull();
    });
  });

  describe('completeActiveSetIfReady', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('completes the cursor set and returns true when no rest is running', async () => {
      expect(useActiveWorkoutStore.getState().completeActiveSetIfReady()).toBe(
        true
      );
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['101']).toBe(FIXED_NOW);
      expect(state.activeSetId).toBe('102');
      await flushPromises();
    });

    it('rejects a press while a rest is running', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, rest running
      expect(useActiveWorkoutStore.getState().completeActiveSetIfReady()).toBe(
        false
      );
      expect(
        useActiveWorkoutStore.getState().completedSetIds['102']
      ).toBeUndefined();
      await flushPromises();
    });

    it('rejects a press while the rest is paused', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      useActiveWorkoutStore.getState().pauseRest();
      expect(useActiveWorkoutStore.getState().completeActiveSetIfReady()).toBe(
        false
      );
      await flushPromises();
    });

    it('completes when the rest deadline passed while JS timers were paused', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, rest 60s
      // Advance the clock past the deadline WITHOUT running timers — the
      // backgrounded-app state where the ready flip is still pending.
      jest.setSystemTime(new Date(FIXED_NOW + 61_000));
      expect(useActiveWorkoutStore.getState().completeActiveSetIfReady()).toBe(
        true
      );
      expect(sendWorkoutEvent).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'session-1' }),
        'workout.rest.completed',
        FIXED_NOW + 60_000,
        '102'
      );
      expect(useActiveWorkoutStore.getState().completedSetIds['102']).toBe(
        FIXED_NOW + 61_000
      );
      await flushPromises();
    });

    it('rejects a press once the workout is finished', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101
      useActiveWorkoutStore.getState().completeActiveSet(); // 102 — workout done
      expect(useActiveWorkoutStore.getState().completeActiveSetIfReady()).toBe(
        false
      );
      await flushPromises();
    });
  });

  describe('initWorkoutNotificationActions', () => {
    const mockAddResponseListener =
      addNotificationResponseListener as jest.MockedFunction<
        typeof addNotificationResponseListener
      >;
    const mockDismissDelivered =
      dismissDeliveredNotification as jest.MockedFunction<
        typeof dismissDeliveredNotification
      >;

    beforeEach(() => {
      mockAddResponseListener.mockClear();
      mockDismissDelivered.mockClear();
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      initWorkoutNotificationActions();
    });

    function fireResponse(
      actionIdentifier: string,
      notificationId = 'delivered-1'
    ): void {
      const listener = mockAddResponseListener.mock.calls.at(-1)?.[0];
      if (!listener) throw new Error('response listener not registered');
      listener({
        actionIdentifier,
        notification: { request: { identifier: notificationId } },
      } as any);
    }

    it('completes the active set and dismisses the pressed notification', async () => {
      fireResponse('complete-set', 'delivered-9');
      expect(useActiveWorkoutStore.getState().completedSetIds['101']).toBe(
        FIXED_NOW
      );
      expect(mockDismissDelivered).toHaveBeenCalledWith('delivered-9');
      await flushPromises();
    });

    it('does not complete the next set while a rest is running', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, resting
      fireResponse('complete-set');
      expect(
        useActiveWorkoutStore.getState().completedSetIds['102']
      ).toBeUndefined();
      await flushPromises();
    });

    it('completes via a press arriving after the rest expired on a locked phone', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, resting
      jest.setSystemTime(new Date(FIXED_NOW + 61_000));
      fireResponse('complete-set');
      expect(useActiveWorkoutStore.getState().completedSetIds['102']).toBe(
        FIXED_NOW + 61_000
      );
      await flushPromises();
    });

    it('ignores plain notification taps', () => {
      fireResponse('expo.modules.notifications.actions.DEFAULT');
      expect(
        useActiveWorkoutStore.getState().completedSetIds['101']
      ).toBeUndefined();
      expect(mockDismissDelivered).not.toHaveBeenCalled();
    });

    it('registers a single listener across repeated init calls', () => {
      initWorkoutNotificationActions();
      initWorkoutNotificationActions();
      expect(mockAddResponseListener).toHaveBeenCalledTimes(1);
    });
  });

  describe('rest between the two sides of a set', () => {
    const sidedSession = (sides: ('left' | 'right' | null)[]) => {
      const session = makeSession();
      const exercise = session.exercises[0] as any;
      exercise.sets = sides.map((side, index) => ({
        ...exercise.sets[0],
        id: 301 + index,
        set_number: index + 1,
        side,
        rest_time: 90,
        completed_at: null,
      }));
      return session;
    };

    it('goes straight to the other side with no rest', async () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(sidedSession(['left', 'right']));
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('302');
      expect(state.rest.state).toBe('ready');
      await flushPromises();
    });

    it('rests the full time after the second side', async () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(sidedSession(['left', 'right', 'left', 'right']));
      useActiveWorkoutStore.getState().completeActiveSet();
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('303');
      expect(state.rest.state).toBe('resting');
      expect(state.rest.durationSec).toBe(90);
      await flushPromises();
    });

    it('still rests between sets with no side', async () => {
      useActiveWorkoutStore.getState().startWorkout(sidedSession([null, null]));
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.rest.state).toBe('resting');
      expect(state.rest.durationSec).toBe(90);
      await flushPromises();
    });

    it('plans no rest before the second side of a pair', () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(sidedSession(['left', 'right', 'left', 'right']));
      expect(
        useActiveWorkoutStore
          .getState()
          .steps.filter((s) => s.exerciseId === 'ex-uuid-1')
          .map((s) => s.restSec)
      ).toEqual([90, 0, 90, 0]);
    });
  });

  describe('completeActiveSet', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('marks the active set complete and advances activeSetId to the next step', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['101']).toBe(FIXED_NOW);
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('resting');
      expect(state.rest.endsAt).toBe(FIXED_NOW + 60000);
      expect(state.rest.instanceToken).toBeGreaterThan(0);
      await flushPromises();
    });

    it('stamps completion with now and marks the session dirty', async () => {
      const revBefore = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['101']).toBe(FIXED_NOW);
      expect(state.sessionRevision).toBe(revBefore + 1);
      expect(state.hasUnsavedChanges).toBe(true);
      await flushPromises();
    });

    it('skips already-completed steps when advancing', async () => {
      // Ahead-hole (as a server resume would leave it): 102 done while the
      // cursor still sits on 101 before it.
      useActiveWorkoutStore.setState({ completedSetIds: { '102': FIXED_NOW } });
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done → skips 102
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('201');
      // Rest recovers from the set just logged (Bench's 60s), not the step
      // landed on (Squat's 120s).
      expect(state.rest.durationSec).toBe(60);
      await flushPromises();
    });

    it("uses the finished exercise's rest after its final set", async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet(); // 102 → cursor lands on Squat
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('201');
      expect(state.rest.state).toBe('resting');
      // Bench's 60s, not Squat's 120s — rest belongs to the work just done.
      expect(state.rest.durationSec).toBe(60);
      await flushPromises();
    });

    it('finishes when only completed steps remain ahead', async () => {
      useActiveWorkoutStore.setState({
        completedSetIds: { '102': FIXED_NOW, '201': FIXED_NOW },
      });
      mockSchedule.mockClear();
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBeNull();
      expect(state.rest.state).toBe('ready');
      expect(mockSchedule).not.toHaveBeenCalled();
      await flushPromises();
    });

    it('writes scheduled notification ID back into rest after async resolves', async () => {
      mockSchedule.mockResolvedValueOnce('notif-1');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBe('notif-1');
    });

    it('cancels the prior rest notification when completing a second set', async () => {
      mockSchedule.mockResolvedValueOnce('notif-1');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      mockSchedule.mockResolvedValueOnce('notif-2');
      useActiveWorkoutStore.getState().completeActiveSet();
      expect(mockCancel).toHaveBeenCalledWith('notif-1');
      await flushPromises();
    });

    it('advances through every set in order', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('201');
    });

    it('completing the last set finishes the workout without starting a rest', async () => {
      // Advance to the final set.
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('201');

      mockSchedule.mockClear();
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();

      expect(state.completedSetIds).toEqual({
        '101': FIXED_NOW,
        '102': FIXED_NOW,
        '201': FIXED_NOW,
      });
      expect(state.activeSetId).toBeNull();
      expect(state.rest.state).toBe('ready');
      // Session snapshot + steps stay put — the user still has to hit X.
      expect(state.sessionId).toBe('session-1');
      expect(state.steps.length).toBeGreaterThan(0);
      // Critically, no final rest timer is scheduled.
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('cancels a still-pending rest when completing the last set', async () => {
      // Complete sets 1 and 2 so the cursor sits on 201 with a running rest.
      mockSchedule.mockResolvedValueOnce('notif-1');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      mockSchedule.mockResolvedValueOnce('notif-2');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      mockCancel.mockClear();
      useActiveWorkoutStore.getState().completeActiveSet();
      expect(mockCancel).toHaveBeenCalledWith('notif-2');
    });

    it('late-schedule-after-pause cancels the late-arriving ID', async () => {
      let resolveSchedule: (id: string) => void = () => {};
      mockSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSchedule = resolve;
          })
      );

      useActiveWorkoutStore.getState().completeActiveSet();
      useActiveWorkoutStore.getState().pauseRest();
      resolveSchedule('late-notif');
      await flushPromises();

      expect(mockCancel).toHaveBeenCalledWith('late-notif');
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBeNull();
    });

    it('late-schedule-after-clear cancels the late-arriving ID', async () => {
      let resolveSchedule: (id: string) => void = () => {};
      mockSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSchedule = resolve;
          })
      );

      useActiveWorkoutStore.getState().completeActiveSet();
      useActiveWorkoutStore.getState().clearWorkout();
      resolveSchedule('late-notif');
      await flushPromises();

      expect(mockCancel).toHaveBeenCalledWith('late-notif');
    });

    it('late-schedule-after-dismiss cancels the late-arriving ID', async () => {
      let resolveSchedule: (id: string) => void = () => {};
      mockSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSchedule = resolve;
          })
      );

      useActiveWorkoutStore.getState().completeActiveSet();
      useActiveWorkoutStore.getState().dismissRest();
      resolveSchedule('late-notif');
      await flushPromises();

      expect(mockCancel).toHaveBeenCalledWith('late-notif');
    });

    it('late-schedule-after-new-rest cancels the stale ID without overwriting the new rest', async () => {
      let resolveA: (id: string) => void = () => {};
      mockSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveA = resolve;
          })
      );

      useActiveWorkoutStore.getState().completeActiveSet();

      mockSchedule.mockResolvedValueOnce('notif-B');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      resolveA('notif-A-late');
      await flushPromises();

      expect(mockCancel).toHaveBeenCalledWith('notif-A-late');
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBe('notif-B');
    });

    it('is a no-op when there is no active set', () => {
      useActiveWorkoutStore.setState({ activeSetId: null });
      useActiveWorkoutStore.getState().completeActiveSet();
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('uncompleteSet', () => {
    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
    });

    it('keeps the cursor and its rest when un-checking a set behind it', () => {
      const before = useActiveWorkoutStore.getState();
      expect(before.completedSetIds['101']).toBe(FIXED_NOW);
      expect(before.activeSetId).toBe('102');
      expect(before.rest.state).toBe('resting');

      useActiveWorkoutStore.getState().uncompleteSet('101');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['101']).toBeUndefined();
      // The cursor stays on 102 — 101 is now a re-loggable hole reachable from
      // its own row control, so there's no need to rewind. The rest belongs to
      // 102, which didn't move, so it keeps running.
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('resting');
    });

    it('leaves the cursor when the un-checked set is ahead of an earlier hole', () => {
      // Cursor is on 102 (101 done). Inject an ahead completion on 201, then
      // uncheck it: 102 is still the earliest hole, so the cursor stays put.
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': FIXED_NOW, '201': FIXED_NOW },
      });
      useActiveWorkoutStore.getState().uncompleteSet('201');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['201']).toBeUndefined();
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('resting'); // untouched — cursor didn't move
    });

    it('is a no-op when the set is not completed', () => {
      const before = useActiveWorkoutStore.getState();
      useActiveWorkoutStore.getState().uncompleteSet('201');
      expect(useActiveWorkoutStore.getState()).toEqual(before);
    });

    it('bumps the revision and marks the session dirty so the clear propagates', () => {
      const revBefore = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore.getState().uncompleteSet('101');
      const state = useActiveWorkoutStore.getState();
      expect(state.sessionRevision).toBe(revBefore + 1);
      expect(state.hasUnsavedChanges).toBe(true);
    });
  });

  describe('uncompleteSet after a finished workout', () => {
    it('re-anchors the cursor onto the un-checked last set so it can be re-logged', async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      // Complete everything through to the end (cursor → null).
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBeNull();

      // Un-checking the last set un-finishes the workout and lands the cursor
      // on it — otherwise there would be no next-up to resume from.
      useActiveWorkoutStore.getState().uncompleteSet('201');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['201']).toBeUndefined();
      expect(state.activeSetId).toBe('201');
    });
  });

  describe('completeSet (out of order)', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('logs a later set without completing the ones before it', async () => {
      // Cursor starts on 101; log 102 directly, skipping 101.
      useActiveWorkoutStore.getState().completeSet('102');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['102']).toBe(FIXED_NOW);
      expect(state.completedSetIds['101']).toBeUndefined(); // left as a hole
      // Next-up follows the logged set: the step after 102 is Squat's 201.
      expect(state.activeSetId).toBe('201');
      expect(state.rest.state).toBe('resting');
      expect(state.rest.durationSec).toBe(60); // Bench's rest — the exercise just logged
      await flushPromises();
    });

    it('advances to the next set in the same exercise', async () => {
      useActiveWorkoutStore.getState().completeSet('101');
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');
      await flushPromises();
    });

    it('falls back to the earliest hole when the logged set was last', async () => {
      // Skip straight to the final set, leaving 101 and 102 unchecked.
      useActiveWorkoutStore.getState().completeSet('201');
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds['201']).toBe(FIXED_NOW);
      // Nothing after 201, so next-up circles back to the earliest hole.
      expect(state.activeSetId).toBe('101');
      await flushPromises();
    });

    it('finishes (activeSetId null) only once every set is logged', async () => {
      useActiveWorkoutStore.getState().completeSet('201');
      await flushPromises();
      useActiveWorkoutStore.getState().completeSet('102');
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('101'); // last hole
      useActiveWorkoutStore.getState().completeSet('101');
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBeNull();
      expect(state.rest.state).toBe('ready');
    });

    it('is a no-op on an already-completed set', () => {
      useActiveWorkoutStore.getState().completeSet('101'); // 101 done, cursor → 102
      const { completedSetIds, activeSetId } = useActiveWorkoutStore.getState();
      useActiveWorkoutStore.getState().completeSet('101');
      expect(useActiveWorkoutStore.getState().completedSetIds).toEqual(
        completedSetIds
      );
      expect(useActiveWorkoutStore.getState().activeSetId).toBe(activeSetId);
    });

    it('is a no-op when the set id does not exist', () => {
      const before = useActiveWorkoutStore.getState();
      useActiveWorkoutStore.getState().completeSet('nope');
      expect(useActiveWorkoutStore.getState()).toEqual(before);
    });
  });

  describe('assumed-value adoption (placeholders)', () => {
    /** The base session with every set's weight/reps emptied — a Hevy-style live start. */
    function makeEmptySession(): PresetSessionResponse {
      const session = makeSession();
      return {
        ...session,
        exercises: session.exercises.map((e) => ({
          ...e,
          sets: e.sets.map((s) => ({ ...s, weight: null, reps: null })),
        })),
      };
    }

    const PREVIOUS_EX1 = [
      { setNumber: 1, setType: 'working', weight: 100, reps: 8 },
      { setNumber: 2, setType: 'working', weight: 95, reps: 6 },
    ];

    describe('startWorkout plan mapping', () => {
      it('keys planned values to the created session set ids positionally, skipping empty entries', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [
              { weight: 80, reps: 5 },
              { weight: null, reps: null },
            ],
            [{ weight: 120, reps: 3 }],
          ],
        });
        expect(useActiveWorkoutStore.getState().plannedSetValues).toEqual({
          '101': { weight: 80, reps: 5 },
          '201': { weight: 120, reps: 3 },
        });
      });

      it('builds interval phases from the planned work durations when the created session has none', () => {
        // A live start strips set durations from the created session; the
        // configured values only survive in plannedSetValues.
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          workoutFormat: 'interval',
          plannedSetValues: [
            [
              { weight: null, reps: null, duration: 45 },
              { weight: null, reps: null, duration: 20 },
            ],
            [{ weight: null, reps: null, duration: 30 }],
          ],
        });
        const workPhases = useActiveWorkoutStore
          .getState()
          .intervalPhases.filter((phase) => phase.kind === 'work');
        expect(workPhases.map((phase) => phase.durationSec)).toEqual([
          45, 20, 30,
        ]);
      });

      it('reads legacy duration-modality seconds stored in reps when building interval phases', () => {
        const base = makeEmptySession();
        const session: PresetSessionResponse = {
          ...base,
          exercises: base.exercises.map((e) => ({
            ...e,
            exercise_snapshot: {
              ...e.exercise_snapshot,
              modality: 'duration',
            } as any,
          })),
        };
        useActiveWorkoutStore.getState().startWorkout(session, {
          createdByLiveStart: true,
          workoutFormat: 'interval',
          plannedSetValues: [
            [
              { weight: null, reps: 45, duration: null },
              { weight: null, reps: 20, duration: null },
            ],
            [{ weight: null, reps: 30, duration: null }],
          ],
        });
        const workPhases = useActiveWorkoutStore
          .getState()
          .intervalPhases.filter((phase) => phase.kind === 'work');
        expect(workPhases.map((phase) => phase.durationSec)).toEqual([
          45, 20, 30,
        ]);
      });

      it('builds EMOM work phases from the first set planned durations when the session has none', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          workoutFormat: 'emom',
          timeCapSeconds: 120,
          plannedSetValues: [
            [
              { weight: null, reps: null, duration: 40 },
              { weight: null, reps: null, duration: 99 },
            ],
            [{ weight: null, reps: null, duration: 25 }],
          ],
        });
        const workPhases = useActiveWorkoutStore
          .getState()
          .intervalPhases.filter((phase) => phase.kind === 'work');
        // Two one-minute rounds alternate through the exercises' first sets;
        // without the planned fallback each would fill the full 60 s.
        expect(workPhases.map((phase) => phase.durationSec)).toEqual([40, 25]);
      });

      it('clears the plan and captured history when a workout starts without them', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [[{ weight: 80, reps: 5 }]],
        });
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);

        useActiveWorkoutStore.getState().startWorkout(makeSession());
        expect(useActiveWorkoutStore.getState().plannedSetValues).toEqual({});
        expect(useActiveWorkoutStore.getState().previousSessionSets).toEqual(
          {}
        );
      });
    });

    describe('capturePreviousSessionSets', () => {
      it('captures once per exercise and only while a workout is live', () => {
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);
        expect(useActiveWorkoutStore.getState().previousSessionSets).toEqual(
          {}
        );

        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', []);
        expect(useActiveWorkoutStore.getState().previousSessionSets).toEqual({
          'ex-1': PREVIOUS_EX1,
        });
      });
    });

    describe('completeSet adoption', () => {
      it('adopts the previous-session values into an empty set on completion', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(100);
        expect(set0.reps).toBe(8);
        expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(true);
      });

      it('adopts per field — a typed value is never overwritten', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);
        useActiveWorkoutStore.getState().updateSetField('101', { weight: 105 });

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(105);
        expect(set0.reps).toBe(8);
      });

      it('keeps a set with history pinned to its own previous values, whatever was typed above', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { weight: 105, reps: 5 });

        useActiveWorkoutStore.getState().completeSet('102');

        const set1 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[1];
        expect(set1.weight).toBe(95);
        expect(set1.reps).toBe(6);
      });

      it("adopts the row above's entered values for a set with no history of its own", () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', []);
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { weight: 105, reps: 5 });

        useActiveWorkoutStore.getState().completeSet('102');

        const set1 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[1];
        expect(set1.weight).toBe(105);
        expect(set1.reps).toBe(5);
      });

      it('falls back to the live-start plan when the exercise has no history', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [
              { weight: 80, reps: 5 },
              { weight: 80, reps: 5 },
            ],
            [{ weight: 120, reps: 3 }],
          ],
        });
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', []);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(80);
        expect(set0.reps).toBe(5);
      });

      it('adopts the plan over the history when it was started plan-first (#3417)', () => {
        // The plan was raised to 110 x 5 after the last session (100 x 8):
        // logging without typing records what the row showed, the plan.
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [
              { weight: 110, reps: 5, preferOverHistory: true },
              { weight: 110, reps: 5, preferOverHistory: true },
            ],
            [{ weight: 120, reps: 3, preferOverHistory: true }],
          ],
        });
        expect(
          useActiveWorkoutStore.getState().plannedSetValues['101']
        ).toEqual({ weight: 110, reps: 5, preferOverHistory: true });
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(110);
        expect(set0.reps).toBe(5);
      });

      it('adopts the history over an unmarked plan, as before', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [
              { weight: 110, reps: 5 },
              { weight: 110, reps: 5 },
            ],
            [{ weight: 120, reps: 3 }],
          ],
        });
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(100);
        expect(set0.reps).toBe(8);
      });

      it('adopts the history when a session resumes without its plan', () => {
        // A resumed diary workout has no live-start plan to prefer.
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [{ weight: 110, reps: 5, preferOverHistory: true }],
          ],
        });
        useActiveWorkoutStore
          .getState()
          .startWorkoutAtSet(makeEmptySession(), '101');
        expect(useActiveWorkoutStore.getState().plannedSetValues).toEqual({});
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(100);
        expect(set0.reps).toBe(8);
      });

      it('adopts the ramped weight from the live-start preset config', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [
              { weight: 80, reps: 5 },
              { weight: 80, reps: 5 },
            ],
            [{ weight: 120, reps: 3 }],
          ],
          exerciseConfigs: [{ ramp_increment: 5 }, {}],
        });
        expect(useActiveWorkoutStore.getState().exerciseConfigs).toEqual({
          'ex-uuid-1': { ramp_increment: 5 },
          'ex-uuid-2': {},
        });
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', []);

        useActiveWorkoutStore.getState().completeSet('102');

        const set1 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[1];
        expect(set1.weight).toBe(85);
      });

      it('rounds an adopted ramp in the unit the live card synced', () => {
        useActiveWorkoutStore.getState().setWeightUnit('lbs');
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession(), {
          createdByLiveStart: true,
          // 185 lb, +10 lb (4.54 kg as stored).
          plannedSetValues: [
            [
              { weight: 83.91, reps: 5 },
              { weight: 83.91, reps: 5 },
            ],
          ],
          exerciseConfigs: [{ ramp_increment: 4.54 }],
        });
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', []);

        useActiveWorkoutStore.getState().completeSet('102');

        const set1 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[1];
        expect(set1.weight! / 0.45359237).toBeCloseTo(195, 2);
        useActiveWorkoutStore.getState().setWeightUnit('kg');
      });

      it('completes with nothing to adopt when no source resolves', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBeNull();
        expect(set0.reps).toBeNull();
        expect(useActiveWorkoutStore.getState().completedSetIds['101']).toBe(
          FIXED_NOW
        );
      });

      it('keeps adopted values when the set is un-completed', () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);
        useActiveWorkoutStore.getState().completeSet('101');

        useActiveWorkoutStore.getState().uncompleteSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.weight).toBe(100);
        expect(set0.reps).toBe(8);
      });

      it("announces the next set's assumed rep target in the rest notification", () => {
        useActiveWorkoutStore.getState().startWorkout(makeEmptySession());
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', PREVIOUS_EX1);

        useActiveWorkoutStore.getState().completeSet('101');

        expect(mockSchedule).toHaveBeenCalledWith(
          'Bench Press',
          60,
          expect.objectContaining({
            body: expect.stringContaining('6 reps target'),
          })
        );
      });
    });

    describe('cardio-modality adoption', () => {
      /** The base empty session with ex-1 flipped to a cardio exercise. */
      function makeCardioSession(): PresetSessionResponse {
        const session = makeEmptySession();
        return {
          ...session,
          exercises: session.exercises.map((e, i) =>
            i === 0
              ? {
                  ...e,
                  exercise_snapshot: {
                    ...e.exercise_snapshot,
                    modality: 'duration_distance',
                  } as never,
                  sets: e.sets.map((s) => ({
                    ...s,
                    duration: null,
                    distance: null,
                  })),
                }
              : e
          ),
        };
      }

      it('adopts planned duration AND distance into an untouched cardio set on completion', () => {
        useActiveWorkoutStore.getState().startWorkout(makeCardioSession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [
              { weight: null, reps: null, duration: 1500, distance: 5 },
              { weight: null, reps: null, duration: 1500, distance: 5 },
            ],
          ],
        });

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.duration).toBe(1500);
        expect(set0.distance).toBe(5);
      });

      it('fills only the empty cardio cell — a typed duration is kept, distance still adopts', () => {
        useActiveWorkoutStore.getState().startWorkout(makeCardioSession(), {
          createdByLiveStart: true,
          plannedSetValues: [
            [{ weight: null, reps: null, duration: 1500, distance: 5 }],
          ],
        });
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { duration: 1800 });

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.duration).toBe(1800);
        expect(set0.distance).toBe(5);
      });
    });

    describe('duration-modality adoption', () => {
      /** The base empty session with ex-1 flipped to a duration exercise. */
      function makeDurationSession(): PresetSessionResponse {
        const session = makeEmptySession();
        return {
          ...session,
          exercises: session.exercises.map((e, i) =>
            i === 0
              ? {
                  ...e,
                  exercise_snapshot: {
                    ...e.exercise_snapshot,
                    modality: 'duration',
                  } as never,
                  sets: e.sets.map((s) => ({ ...s, duration: null })),
                }
              : e
          ),
        };
      }

      it('adopts the previous-session duration into an empty set on completion', () => {
        useActiveWorkoutStore.getState().startWorkout(makeDurationSession());
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', [
          {
            setNumber: 1,
            setType: 'working',
            weight: null,
            reps: null,
            duration: 45,
          },
          {
            setNumber: 2,
            setType: 'working',
            weight: null,
            reps: null,
            duration: 45,
          },
        ]);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.duration).toBe(45);
        expect(set0.weight).toBeNull();
        expect(set0.reps).toBeNull();
      });

      it('never stamps legacy isometric reps onto a duration set at completion', () => {
        useActiveWorkoutStore.getState().startWorkout(makeDurationSession());
        // Legacy history: seconds recorded in reps, no duration column.
        useActiveWorkoutStore
          .getState()
          .capturePreviousSessionSets('ex-1', [
            { setNumber: 1, setType: 'working', weight: null, reps: 45 },
          ]);

        useActiveWorkoutStore.getState().completeSet('101');

        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.reps).toBeNull();
        expect(set0.weight).toBeNull();
        expect(set0.duration).toBeNull();
        expect(useActiveWorkoutStore.getState().completedSetIds['101']).toBe(
          FIXED_NOW
        );
      });

      it('leaves a typed duration alone on completion', () => {
        useActiveWorkoutStore.getState().startWorkout(makeDurationSession());
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', [
          {
            setNumber: 1,
            setType: 'working',
            weight: null,
            reps: null,
            duration: 45,
          },
        ]);
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { duration: 75 });

        useActiveWorkoutStore.getState().completeSet('101');

        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0]
            .duration
        ).toBe(75);
      });

      it("announces the next set's assumed duration target in the rest notification", () => {
        useActiveWorkoutStore.getState().startWorkout(makeDurationSession());
        useActiveWorkoutStore.getState().capturePreviousSessionSets('ex-1', [
          {
            setNumber: 1,
            setType: 'working',
            weight: null,
            reps: null,
            duration: 45,
          },
          {
            setNumber: 2,
            setType: 'working',
            weight: null,
            reps: null,
            duration: 45,
          },
        ]);

        useActiveWorkoutStore.getState().completeSet('101');

        expect(mockSchedule).toHaveBeenCalledWith(
          'Bench Press',
          60,
          expect.objectContaining({
            body: expect.stringContaining('45s target'),
          })
        );
      });
    });
  });

  describe("completeSet rest respects each set's own rest_time", () => {
    it("uses the just-completed set's own rest_time, not the exercise's first set (regression)", async () => {
      const session = makeSession();
      session.exercises[0].sets[0].rest_time = 45;
      session.exercises[0].sets[1].rest_time = 75;
      useActiveWorkoutStore.getState().startWorkout(session);

      useActiveWorkoutStore.getState().completeSet('101');
      expect(useActiveWorkoutStore.getState().rest.durationSec).toBe(45);
      await flushPromises();

      useActiveWorkoutStore.getState().completeSet('102');
      expect(useActiveWorkoutStore.getState().rest.durationSec).toBe(75);
      await flushPromises();
    });
  });

  describe('completeSet rest for a set the watch logged earlier', () => {
    it('counts the rest from when the set was ticked, so it ends with the watch rest', async () => {
      const session = makeSession();
      session.exercises[0].sets[0].rest_time = 90;
      useActiveWorkoutStore.getState().startWorkout(session);

      // The wearer ticked the set 20 s ago and has only now saved its effort.
      useActiveWorkoutStore.getState().completeSet('101', FIXED_NOW - 20_000);

      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('resting');
      expect(rest.durationSec).toBe(90);
      expect(rest.endsAt).toBe(FIXED_NOW - 20_000 + 90_000);
      await flushPromises();
    });

    it('is ready when the break ran out while the effort was being picked', async () => {
      const session = makeSession();
      session.exercises[0].sets[0].rest_time = 30;
      useActiveWorkoutStore.getState().startWorkout(session);

      useActiveWorkoutStore.getState().completeSet('101', FIXED_NOW - 45_000);

      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      await flushPromises();
    });

    it('starts the rest now when the set was logged on the phone', async () => {
      const session = makeSession();
      session.exercises[0].sets[0].rest_time = 60;
      useActiveWorkoutStore.getState().startWorkout(session);

      useActiveWorkoutStore.getState().completeSet('101');

      expect(useActiveWorkoutStore.getState().rest.endsAt).toBe(
        FIXED_NOW + 60_000
      );
      await flushPromises();
    });
  });

  describe('completeSet rest (supersets)', () => {
    // Steps: 301(90), 401(0), 302(90), 402(0).
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSupersetSession(2));
    });

    it("uses the round-specific rest, not always round 0's (regression)", async () => {
      const session = makeSupersetSession(3);
      // Round 1 (index 1) has a shorter rest than round 0 and round 2.
      session.exercises[0].sets[1].rest_time = 60;
      session.exercises[1].sets[1].rest_time = 60;
      useActiveWorkoutStore.getState().startWorkout(session);

      useActiveWorkoutStore.getState().completeSet('301');
      useActiveWorkoutStore.getState().completeSet('401'); // finishes round 0
      expect(useActiveWorkoutStore.getState().rest.durationSec).toBe(90);
      await flushPromises();

      useActiveWorkoutStore.getState().completeSet('302');
      useActiveWorkoutStore.getState().completeSet('402'); // finishes round 1
      expect(useActiveWorkoutStore.getState().rest.durationSec).toBe(60);
      await flushPromises();
    });

    it('previews the rest completion will start (restSecAfterLoggingSet)', () => {
      const { session, steps, completedSetIds } =
        useActiveWorkoutStore.getState();
      const rest = (id: string, done = completedSetIds) =>
        restSecAfterLoggingSet(session!, steps, done, id);
      // Partner in the same round: none. End of the round: the group rest.
      expect(rest('301')).toBe(0);
      expect(rest('401')).toBe(90);
      // The very last set has no rest after it.
      expect(rest('402', { 301: 1, 401: 1, 302: 1 })).toBeNull();
    });

    it('rests between rounds but not between partners when logged in order', async () => {
      // Partner within the round → no rest.
      useActiveWorkoutStore.getState().completeSet('301');
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      // Finishing the round → rest before the next round.
      useActiveWorkoutStore.getState().completeSet('401');
      const afterRound = useActiveWorkoutStore.getState();
      expect(afterRound.activeSetId).toBe('302');
      expect(afterRound.rest.state).toBe('resting');
      expect(afterRound.rest.durationSec).toBe(90);
      await flushPromises();
    });

    it('rests after a round finished out of order (regression)', async () => {
      // Log both X sets first, skipping the Y partners. Each lands on its own
      // round's Y partner (back-to-back) → no rest.
      useActiveWorkoutStore.getState().completeSet('301');
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      useActiveWorkoutStore.getState().completeSet('302');
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      // Fill round 0's Y partner: round 0 is now complete and the cursor lands
      // on round 1's Y (402), a between-rounds move — a rest must start even
      // though 402's step-baked restSec is 0.
      useActiveWorkoutStore.getState().completeSet('401');
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('402');
      expect(state.rest.state).toBe('resting');
      expect(state.rest.durationSec).toBe(90);
      await flushPromises();
    });

    it('stays back-to-back when the cursor lands on the same-round partner', () => {
      // Logging X of round 1 out of order lands on its own partner (402),
      // which is still a within-round transition → no rest.
      useActiveWorkoutStore.getState().completeSet('302');
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('402');
      expect(state.rest.state).toBe('ready');
    });
  });

  describe('completeSet rest (cardio zero-rest sets)', () => {
    /** makeSession with the first exercise as cardio: zero-rest duration sets. */
    function makeCardioSession(): PresetSessionResponse {
      const session = makeSession();
      const cardio = session.exercises[0];
      (cardio.exercise_snapshot as { modality?: string }).modality =
        'duration_distance';
      for (const set of cardio.sets) {
        set.rest_time = 0;
        set.reps = null;
        set.weight = null;
        set.duration = 1800;
      }
      return session;
    }

    it('schedules no rest after a zero-rest cardio set', () => {
      useActiveWorkoutStore.getState().startWorkout(makeCardioSession());
      useActiveWorkoutStore.getState().completeSet('101');
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('ready');
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('completeSet rest (drop sets)', () => {
    /** makeSession with set 102 marked as a drop of 101. */
    function makeDropSession(): PresetSessionResponse {
      const session = makeSession();
      session.exercises[0].sets[1].set_type = 'drop';
      return session;
    }

    it('bakes 0 rest into drop-set steps and skips the timer going into one', () => {
      useActiveWorkoutStore.getState().startWorkout(makeDropSession());
      expect(
        useActiveWorkoutStore.getState().steps.map((s) => s.restSec)
      ).toEqual([60, 0, 120]);

      useActiveWorkoutStore.getState().completeSet('101');
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('ready');
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('rests normally after the drop set completes', async () => {
      useActiveWorkoutStore.getState().startWorkout(makeDropSession());
      useActiveWorkoutStore.getState().completeSet('101');
      useActiveWorkoutStore.getState().completeSet('102');
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('201');
      expect(state.rest.state).toBe('resting');
      expect(state.rest.durationSec).toBe(60); // Bench's rest — the exercise just logged
      await flushPromises();
    });

    it('honors a mid-workout type change to drop (steps rebuild)', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore
        .getState()
        .updateSetField('102', { set_type: 'drop' });
      useActiveWorkoutStore.getState().completeActiveSet();
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102');
      expect(state.rest.state).toBe('ready');
    });
  });

  describe('startedAt', () => {
    it('startWorkout stamps startedAt with now', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(useActiveWorkoutStore.getState().startedAt).toBe(FIXED_NOW);
    });

    it('startWorkoutAtSet stamps startedAt with now', () => {
      useActiveWorkoutStore.getState().startWorkoutAtSet(makeSession(), '102');
      expect(useActiveWorkoutStore.getState().startedAt).toBe(FIXED_NOW);
    });

    it('clearWorkout resets startedAt to null', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().clearWorkout();
      expect(useActiveWorkoutStore.getState().startedAt).toBeNull();
    });
  });

  describe('setWorkoutDurationMinutes', () => {
    it('rebases startedAt so the span to the last completion equals the given minutes', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      jest.setSystemTime(new Date(FIXED_NOW + 5 * 60_000));
      useActiveWorkoutStore.getState().completeSet('101');
      const lastCompletedAt = FIXED_NOW + 12 * 60 * 60_000;
      jest.setSystemTime(new Date(lastCompletedAt));
      useActiveWorkoutStore.getState().completeSet('102');
      const revisionBefore = useActiveWorkoutStore.getState().sessionRevision;

      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(10);

      const state = useActiveWorkoutStore.getState();
      expect(state.startedAt).toBe(lastCompletedAt - 10 * 60_000);
      expect(state.sessionRevision).toBe(revisionBefore + 1);
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('is a no-op without a completed set', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      const revisionBefore = useActiveWorkoutStore.getState().sessionRevision;

      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(10);

      const state = useActiveWorkoutStore.getState();
      expect(state.startedAt).toBe(FIXED_NOW);
      expect(state.sessionRevision).toBe(revisionBefore);
    });

    it('is a no-op without a live session', () => {
      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(10);
      expect(useActiveWorkoutStore.getState().startedAt).toBeNull();
    });

    it('never rebases to less than one minute', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      jest.setSystemTime(new Date(FIXED_NOW + 60 * 60_000));
      useActiveWorkoutStore.getState().completeSet('101');

      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(0);

      expect(useActiveWorkoutStore.getState().startedAt).toBe(
        FIXED_NOW + 60 * 60_000 - 60_000
      );
    });
  });

  describe('rest-chime setting changed mid-rest', () => {
    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      mockSchedule.mockResolvedValueOnce('notif-initial');
      useActiveWorkoutStore.getState().completeActiveSet(); // rest 60s before set 102
      await flushPromises();
    });

    it('reschedules the running rest notification for the time left', async () => {
      jest.setSystemTime(new Date(FIXED_NOW + 20_000)); // 40s remaining
      mockCancel.mockClear();
      mockSchedule.mockClear();
      mockSchedule.mockResolvedValueOnce('notif-rescheduled');

      useAppPreferencesStore.getState().setRestChimeThroughSilent(true);

      expect(mockCancel).toHaveBeenCalledWith('notif-initial');
      expect(mockSchedule).toHaveBeenLastCalledWith(
        'Bench Press',
        40,
        expect.anything()
      );
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('resting');
      expect(rest.endsAt).toBe(FIXED_NOW + 60_000);
      await flushPromises();
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBe('notif-rescheduled');
    });

    it('leaves a finished rest alone', () => {
      useActiveWorkoutStore.getState().dismissRest();
      mockSchedule.mockClear();
      useAppPreferencesStore.getState().setRestChimeThroughSilent(true);
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('adjustRest', () => {
    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      mockSchedule.mockResolvedValueOnce('notif-initial');
      useActiveWorkoutStore.getState().completeActiveSet(); // rest 60s before set 102
      await flushPromises();
    });

    it('is a no-op when rest is ready', () => {
      useActiveWorkoutStore.getState().dismissRest();
      const before = useActiveWorkoutStore.getState().rest;
      mockSchedule.mockClear();
      useActiveWorkoutStore.getState().adjustRest(15);
      expect(useActiveWorkoutStore.getState().rest).toBe(before);
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('resting +15 extends endsAt and durationSec and reschedules the notification', async () => {
      jest.setSystemTime(new Date(FIXED_NOW + 10_000)); // 50s remaining
      mockCancel.mockClear();
      mockSchedule.mockResolvedValueOnce('notif-extended');

      useActiveWorkoutStore.getState().adjustRest(15);
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('resting');
      expect(rest.endsAt).toBe(FIXED_NOW + 75_000); // 60s + 15s
      expect(rest.durationSec).toBe(75);
      expect(mockCancel).toHaveBeenCalledWith('notif-initial');
      // Rescheduled for the remaining 65s, labeled with the active step's exercise.
      expect(mockSchedule).toHaveBeenLastCalledWith(
        'Bench Press',
        65,
        expect.anything()
      );
      await flushPromises();
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBe('notif-extended');
    });

    it('resting −15 shortens the deadline', async () => {
      mockSchedule.mockResolvedValueOnce('notif-shortened');
      useActiveWorkoutStore.getState().adjustRest(-15);
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.endsAt).toBe(FIXED_NOW + 45_000);
      expect(rest.durationSec).toBe(45);
      await flushPromises();
    });

    it('resting −delta crossing zero behaves like markRestReady (haptic, ready)', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 50_000)); // 10s remaining
      mockHaptic.mockClear();
      mockCancel.mockClear();
      mockSchedule.mockClear();

      useActiveWorkoutStore.getState().adjustRest(-15);
      const { rest, activeSetId } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('ready');
      expect(rest.endsAt).toBeNull();
      expect(mockHaptic).toHaveBeenCalledTimes(1);
      expect(mockCancel).toHaveBeenCalledWith('notif-initial');
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(activeSetId).toBe('102'); // cursor untouched
    });

    it('late-resolving reschedule from adjustRest is cancelled if the rest was replaced', async () => {
      let resolveSchedule: (id: string) => void = () => {};
      mockSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSchedule = resolve;
          })
      );

      useActiveWorkoutStore.getState().adjustRest(15);
      useActiveWorkoutStore.getState().dismissRest();
      resolveSchedule('late-adjust-notif');
      await flushPromises();

      expect(mockCancel).toHaveBeenCalledWith('late-adjust-notif');
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBeNull();
    });

    it('paused +15 adjusts pausedRemainingMs without scheduling', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 10_000));
      useActiveWorkoutStore.getState().pauseRest(); // 50s remaining
      mockSchedule.mockClear();

      useActiveWorkoutStore.getState().adjustRest(15);
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('paused');
      expect(rest.pausedRemainingMs).toBe(65_000);
      expect(rest.durationSec).toBe(75);
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('paused −delta crossing zero snaps to ready with haptic', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 50_000));
      useActiveWorkoutStore.getState().pauseRest(); // 10s remaining
      mockHaptic.mockClear();

      useActiveWorkoutStore.getState().adjustRest(-15);
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('ready');
      expect(mockHaptic).toHaveBeenCalledTimes(1);
    });
  });

  describe('pauseRest / resumeRest', () => {
    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      mockSchedule.mockResolvedValueOnce('notif-resting');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
    });

    it('pauseRest captures remaining ms and cancels notification', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 10_000));
      useActiveWorkoutStore.getState().pauseRest();
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('paused');
      expect(rest.endsAt).toBeNull();
      expect(rest.pausedRemainingMs).toBe(50_000);
      expect(rest.scheduledNotificationId).toBeNull();
      expect(mockCancel).toHaveBeenCalledWith('notif-resting');
    });

    it('pauseRest is a no-op when not resting', () => {
      useActiveWorkoutStore.getState().pauseRest();
      const first = useActiveWorkoutStore.getState().rest;
      useActiveWorkoutStore.getState().pauseRest();
      expect(useActiveWorkoutStore.getState().rest).toBe(first);
    });

    it('resumeRest computes endsAt from pausedRemainingMs and reschedules', async () => {
      jest.setSystemTime(new Date(FIXED_NOW + 10_000));
      useActiveWorkoutStore.getState().pauseRest();

      jest.setSystemTime(new Date(FIXED_NOW + 30_000));
      mockSchedule.mockResolvedValueOnce('notif-resumed');
      useActiveWorkoutStore.getState().resumeRest();
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('resting');
      expect(rest.endsAt).toBe(FIXED_NOW + 80_000);
      expect(rest.pausedRemainingMs).toBeNull();
      // Rest is before the active set, which is now set 102 (Bench Press).
      expect(mockSchedule).toHaveBeenLastCalledWith(
        'Bench Press',
        50,
        expect.anything()
      );
      await flushPromises();
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBe('notif-resumed');
    });

    it('resumeRest is a no-op when not paused', () => {
      const before = useActiveWorkoutStore.getState().rest;
      useActiveWorkoutStore.getState().resumeRest();
      expect(useActiveWorkoutStore.getState().rest).toBe(before);
    });

    it('pause → advance clock → resume preserves remaining time', async () => {
      jest.setSystemTime(new Date(FIXED_NOW + 20_000));
      useActiveWorkoutStore.getState().pauseRest();
      const remaining = useActiveWorkoutStore.getState().rest.pausedRemainingMs;
      expect(remaining).toBe(40_000);

      jest.setSystemTime(new Date(FIXED_NOW + 1_000_000));
      mockSchedule.mockResolvedValueOnce('notif-resumed');
      useActiveWorkoutStore.getState().resumeRest();
      expect(useActiveWorkoutStore.getState().rest.endsAt).toBe(
        FIXED_NOW + 1_040_000
      );
      await flushPromises();
    });
  });

  describe('markRestReady', () => {
    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      mockSchedule.mockResolvedValueOnce('notif-abc');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
    });

    it('is a no-op when not resting', () => {
      useActiveWorkoutStore.getState().pauseRest();
      mockHaptic.mockClear();
      useActiveWorkoutStore.getState().markRestReady();
      expect(useActiveWorkoutStore.getState().rest.state).toBe('paused');
      expect(mockHaptic).not.toHaveBeenCalled();
    });

    it('is a no-op when Date.now() < endsAt (pause-right-before-zero guard)', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 59_950));
      const before = useActiveWorkoutStore.getState().rest;
      mockHaptic.mockClear();
      useActiveWorkoutStore.getState().markRestReady();
      expect(useActiveWorkoutStore.getState().rest).toEqual(before);
      expect(mockHaptic).not.toHaveBeenCalled();
    });

    it('transitions to ready and fires haptic when past endsAt', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 60_001));
      mockHaptic.mockClear();
      useActiveWorkoutStore.getState().markRestReady();
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('ready');
      expect(rest.endsAt).toBeNull();
      expect(rest.scheduledNotificationId).toBeNull();
      expect(mockCancel).toHaveBeenCalledWith('notif-abc');
      expect(mockHaptic).toHaveBeenCalledTimes(1);
    });

    it('keeps the due ping scheduled when the app is not active', () => {
      // Off screen the ping is the only cue: cancelling it races its delivery.
      setAppState('background');
      jest.setSystemTime(new Date(FIXED_NOW + 60_001));
      useActiveWorkoutStore.getState().markRestReady();
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('leaves activeSetId untouched (cursor stays until user completes the set)', () => {
      jest.setSystemTime(new Date(FIXED_NOW + 60_001));
      const before = useActiveWorkoutStore.getState().activeSetId;
      useActiveWorkoutStore.getState().markRestReady();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe(before);
    });
  });

  describe('rest deadline timer', () => {
    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      mockSchedule.mockResolvedValueOnce('notif-deadline');
      useActiveWorkoutStore.getState().completeActiveSet(); // rest 60s before set 102
      await flushPromises();
    });

    it('flips resting → ready by itself when the deadline passes', () => {
      mockHaptic.mockClear();
      jest.advanceTimersByTime(59_999);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');

      jest.advanceTimersByTime(1);
      const { rest } = useActiveWorkoutStore.getState();
      expect(rest.state).toBe('ready');
      expect(rest.endsAt).toBeNull();
      expect(mockCancel).toHaveBeenCalledWith('notif-deadline');
      expect(mockHaptic).toHaveBeenCalledTimes(1);
    });

    it('does not fire while paused', () => {
      useActiveWorkoutStore.getState().pauseRest();
      mockHaptic.mockClear();
      jest.advanceTimersByTime(120_000);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('paused');
      expect(mockHaptic).not.toHaveBeenCalled();
    });

    it('follows an adjustRest extension to the new deadline', async () => {
      mockSchedule.mockResolvedValueOnce('notif-extended');
      useActiveWorkoutStore.getState().adjustRest(15); // deadline now +75s
      await flushPromises();

      jest.advanceTimersByTime(60_000);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');

      jest.advanceTimersByTime(15_000);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
    });

    it('reschedules from the resumed deadline after pause → resume', async () => {
      jest.advanceTimersByTime(10_000); // 50s remaining
      useActiveWorkoutStore.getState().pauseRest();
      jest.advanceTimersByTime(30_000);
      mockSchedule.mockResolvedValueOnce('notif-resumed');
      useActiveWorkoutStore.getState().resumeRest();
      await flushPromises();

      jest.advanceTimersByTime(49_999);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      jest.advanceTimersByTime(1);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
    });

    it('is cancelled when the workout is cleared', () => {
      useActiveWorkoutStore.getState().clearWorkout();
      mockHaptic.mockClear();
      jest.advanceTimersByTime(120_000);
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      expect(mockHaptic).not.toHaveBeenCalled();
    });
  });

  describe('dismissRest', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('cancels scheduled notification and clears rest to ready', async () => {
      mockSchedule.mockResolvedValueOnce('notif-dismiss');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      useActiveWorkoutStore.getState().dismissRest();
      const state = useActiveWorkoutStore.getState();
      expect(state.rest.state).toBe('ready');
      expect(state.rest.endsAt).toBeNull();
      expect(mockCancel).toHaveBeenCalledWith('notif-dismiss');
      // activeSetId is unchanged — dismiss doesn't advance the cursor.
      expect(state.activeSetId).toBe('102');
    });

    it('is a no-op when rest is already ready', () => {
      const before = useActiveWorkoutStore.getState().rest;
      useActiveWorkoutStore.getState().dismissRest();
      expect(useActiveWorkoutStore.getState().rest).toBe(before);
    });

    it('does not reset the workout when all sets become complete', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      // Final-set completion already puts rest back in 'ready', but dismiss
      // must still not wipe session state.
      useActiveWorkoutStore.getState().dismissRest();
      const state = useActiveWorkoutStore.getState();
      expect(state.sessionId).toBe('session-1');
      expect(state.activeSetId).toBeNull();
    });
  });

  describe('clearWorkout', () => {
    it('cancels pending notification and resets state', async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      mockSchedule.mockResolvedValueOnce('notif-clear');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      useActiveWorkoutStore.getState().clearWorkout();
      expect(mockCancel).toHaveBeenCalledWith('notif-clear');
      const state = useActiveWorkoutStore.getState();
      expect(state.sessionId).toBeNull();
      expect(state.steps).toEqual([]);
      expect(state.completedSetIds).toEqual({});
      expect(state.activeSetId).toBeNull();
      expect(state.rest.state).toBe('ready');
    });
  });

  describe('reconcileWithSession', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('is a no-op when session.id !== state.sessionId', () => {
      const foreign = makeSession({ id: 'session-2', exercises: [] });
      useActiveWorkoutStore.getState().reconcileWithSession(foreign);
      expect(useActiveWorkoutStore.getState().steps).toHaveLength(3);
    });

    it('preserves completion when IDs match but weight changes', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      const updated = makeSession();
      updated.exercises[0].sets[0].weight = 65; // editing weight
      useActiveWorkoutStore.getState().reconcileWithSession(updated);

      expect(useActiveWorkoutStore.getState().completedSetIds['101']).toBe(
        FIXED_NOW
      );
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');
    });

    it('drops completedSetIds entries whose IDs no longer exist', async () => {
      // Advance past 101 and 102 so both are complete.
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      const updated = makeSession();
      updated.exercises[0].sets = [updated.exercises[0].sets[0]]; // drop set 102
      useActiveWorkoutStore.getState().reconcileWithSession(updated);

      expect(
        useActiveWorkoutStore.getState().completedSetIds['102']
      ).toBeUndefined();
    });

    it('falls back to first uncompleted step when active set is removed', async () => {
      // Complete set 101 so cursor is on 102, rest running.
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');

      // Remove set 102.
      const updated = makeSession();
      updated.exercises[0].sets = [updated.exercises[0].sets[0]];

      useActiveWorkoutStore.getState().reconcileWithSession(updated);
      const state = useActiveWorkoutStore.getState();

      expect(state.activeSetId).toBe('201'); // first remaining uncompleted
      expect(state.rest.state).toBe('ready'); // rest cleared since cursor moved
      expect(state.sessionId).toBe('session-1');
      expect(state.steps.length).toBeGreaterThan(0);
    });

    it('sets activeSetId to null when every remaining step is already complete', async () => {
      // Complete all three sets.
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      expect(useActiveWorkoutStore.getState().activeSetId).toBeNull();

      // Reconcile with an identical session.
      useActiveWorkoutStore.getState().reconcileWithSession(makeSession());
      expect(useActiveWorkoutStore.getState().activeSetId).toBeNull();
    });

    it('leaves rest intact when the active set still exists', async () => {
      mockSchedule.mockResolvedValueOnce('notif-keep');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      const updated = makeSession();
      updated.exercises[1].sets[0].weight = 105;
      useActiveWorkoutStore.getState().reconcileWithSession(updated);

      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      expect(
        useActiveWorkoutStore.getState().rest.scheduledNotificationId
      ).toBe('notif-keep');
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');
    });

    it('adds new steps for newly-added sets without touching existing completion', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();

      const updated = makeSession();
      updated.exercises[0].sets.push({
        id: 103,
        set_number: 3,
        set_type: 'working',
        reps: 6,
        weight: 80,
        duration: null,
        rest_time: 60,
        notes: null,
        rpe: null,
        completed_at: null,
      } as any);

      useActiveWorkoutStore.getState().reconcileWithSession(updated);
      const { steps, completedSetIds } = useActiveWorkoutStore.getState();
      expect(steps.find((s) => s.setId === '103')).toBeDefined();
      expect(completedSetIds['101']).toBe(FIXED_NOW);
    });

    it('keeps each set restSec tied to that set when one set rest_time changes', () => {
      const updated = makeSession();
      updated.exercises[0].sets[0].rest_time = 180;
      updated.exercises[0].sets[1].rest_time = 60;

      useActiveWorkoutStore.getState().reconcileWithSession(updated);
      const { steps } = useActiveWorkoutStore.getState();
      expect(steps[0].restSec).toBe(180);
      expect(steps[1].restSec).toBe(60);
    });

    it('reorders steps to match new session order', () => {
      const updated = makeSession();
      updated.exercises = [updated.exercises[1], updated.exercises[0]];
      useActiveWorkoutStore.getState().reconcileWithSession(updated);
      const { steps } = useActiveWorkoutStore.getState();
      expect(steps.map((s) => s.setId)).toEqual(['201', '101', '102']);
    });
  });

  describe('session edit actions', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    describe('updateSetField', () => {
      it('patches the set, bumps sessionRevision, and marks unsaved changes', () => {
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { weight: 65, rpe: 8 });
        const state = useActiveWorkoutStore.getState();
        const set0 = state.session!.exercises[0].sets[0];
        expect(set0.weight).toBe(65);
        expect(set0.rpe).toBe(8);
        expect(set0.reps).toBe(10); // untouched fields preserved
        expect(state.sessionRevision).toBe(1);
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('does not disturb completion, cursor, or a running rest', async () => {
        mockSchedule.mockResolvedValueOnce('notif-live');
        useActiveWorkoutStore.getState().completeActiveSet(); // cursor → 102, rest running
        await flushPromises();
        const restBefore = useActiveWorkoutStore.getState().rest;

        useActiveWorkoutStore
          .getState()
          .updateSetField('102', { weight: 72.5 });
        const state = useActiveWorkoutStore.getState();
        expect(state.completedSetIds['101']).toBe(FIXED_NOW);
        expect(state.activeSetId).toBe('102');
        expect(state.rest).toBe(restBefore);
      });

      it('is a no-op for an unknown set id', () => {
        useActiveWorkoutStore.getState().updateSetField('nope', { weight: 1 });
        const state = useActiveWorkoutStore.getState();
        expect(state.sessionRevision).toBe(0);
        expect(state.hasUnsavedChanges).toBe(false);
      });

      it('patches per-set notes (the row-expand field)', () => {
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { notes: 'felt heavy' });
        const set0 =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
        expect(set0.notes).toBe('felt heavy');
        expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(true);
      });

      it('patches per-set duration, including clearing to null', () => {
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { duration: 45 });
        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0]
            .duration
        ).toBe(45);

        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { duration: null });
        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].sets[0]
            .duration
        ).toBeNull();
      });
    });

    describe('addOtherSideSet', () => {
      it('inserts an opposite-side copy right after the set, leaving the source on its side', () => {
        useActiveWorkoutStore
          .getState()
          .updateSetField('101', { weight: 20, reps: 10, rpe: 8 });
        useActiveWorkoutStore.getState().addOtherSideSet('101');
        const state = useActiveWorkoutStore.getState();
        const sets = state.session!.exercises[0].sets;
        expect(sets.map((s) => s.set_number)).toEqual([1, 2, 3]);
        expect(sets[0]).toMatchObject({ id: 101, side: 'left' });
        expect(sets[1]).toMatchObject({
          id: -1,
          side: 'right',
          weight: 20,
          reps: 10,
          rpe: null,
          completed_at: null,
          is_pr: false,
        });
        expect(sets[2].id).toBe(102);
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('copies a right-side set to the left', () => {
        useActiveWorkoutStore.getState().updateSetField('101', {
          side: 'right',
        });
        useActiveWorkoutStore.getState().addOtherSideSet('101');
        const sets =
          useActiveWorkoutStore.getState().session!.exercises[0].sets;
        expect(sets[0].side).toBe('right');
        expect(sets[1].side).toBe('left');
      });

      it('is a no-op for an unknown set', () => {
        useActiveWorkoutStore.getState().addOtherSideSet('999');
        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].sets
        ).toHaveLength(2);
      });
    });

    describe('addSetToExercise', () => {
      it('appends an empty set with a negative temp id, cloning structure but not values or outcomes', () => {
        useActiveWorkoutStore.getState().updateSetField('102', { rpe: 9 });
        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
        const state = useActiveWorkoutStore.getState();
        const sets = state.session!.exercises[0].sets;
        expect(sets).toHaveLength(3);
        expect(sets[2].id).toBe(-1);
        expect(sets[2].set_number).toBe(3);
        expect(sets[2].rest_time).toBe(sets[1].rest_time); // structure cloned from set 102
        expect(sets[2].weight).toBeNull(); // values start empty (placeholder shows the row above)
        expect(sets[2].reps).toBeNull();
        expect(sets[2].rpe).toBeNull(); // outcomes not cloned
        expect(sets[2].notes).toBeNull();
        expect(state.steps.map((s) => s.setId)).toEqual([
          '101',
          '102',
          '-1',
          '201',
        ]);
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('derives successive negative temp ids from the session (restart-safe)', () => {
        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2');
        const state = useActiveWorkoutStore.getState();
        expect(state.session!.exercises[0].sets[2].id).toBe(-1);
        expect(state.session!.exercises[1].sets[1].id).toBe(-2);
      });

      it('re-activates a finished workout when a set is added', async () => {
        useActiveWorkoutStore.getState().completeActiveSet();
        await flushPromises();
        useActiveWorkoutStore.getState().completeActiveSet();
        await flushPromises();
        useActiveWorkoutStore.getState().completeActiveSet();
        await flushPromises();
        expect(useActiveWorkoutStore.getState().activeSetId).toBeNull();

        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2');
        expect(useActiveWorkoutStore.getState().activeSetId).toBe('-1');
      });

      it('is a no-op for an unknown exercise entry id', () => {
        useActiveWorkoutStore.getState().addSetToExercise('nope');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });

      it('clones a stored duration on non-duration exercises', () => {
        useActiveWorkoutStore
          .getState()
          .updateSetField('102', { duration: 90 });
        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].sets[2]
            .duration
        ).toBe(90);
      });

      it('empties the cloned duration on duration-modality exercises', () => {
        const session = makeSession();
        const durationSession = {
          ...session,
          exercises: session.exercises.map((e, i) =>
            i === 0
              ? {
                  ...e,
                  exercise_snapshot: {
                    ...e.exercise_snapshot,
                    modality: 'duration',
                  } as never,
                }
              : e
          ),
        };
        useActiveWorkoutStore.getState().startWorkout(durationSession);
        useActiveWorkoutStore
          .getState()
          .updateSetField('102', { duration: 90 });
        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].sets[2]
            .duration
        ).toBeNull();
      });

      it('empties the cloned distance and duration on cardio exercises', () => {
        const session = makeSession();
        const cardioSession = {
          ...session,
          exercises: session.exercises.map((e, i) =>
            i === 0
              ? {
                  ...e,
                  exercise_snapshot: {
                    ...e.exercise_snapshot,
                    modality: 'duration_distance',
                  } as never,
                }
              : e
          ),
        };
        useActiveWorkoutStore.getState().startWorkout(cardioSession);
        useActiveWorkoutStore
          .getState()
          .updateSetField('102', { duration: 1800, distance: 5.2 });
        useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
        const added =
          useActiveWorkoutStore.getState().session!.exercises[0].sets[2];
        expect(added.duration).toBeNull();
        expect(added.distance).toBeNull();
      });
    });

    describe('addExercise', () => {
      const rowExercise: Exercise = {
        id: 'ex-3',
        name: 'Row',
        category: 'strength',
        equipment: [],
        primary_muscles: [],
        secondary_muscles: [],
        calories_per_hour: 0,
        source: 'custom',
        images: [],
        tags: [],
      };

      it('seeds the new entry with one empty set using the configured default rest', () => {
        useAppPreferencesStore.getState().setDefaultRestSec(150);
        try {
          useActiveWorkoutStore.getState().addExercise(rowExercise);
          const entries = useActiveWorkoutStore.getState().session!.exercises;
          const added = entries[entries.length - 1];
          expect(added.exercise_id).toBe('ex-3');
          expect(added.sets).toHaveLength(1);
          expect(added.sets[0].rest_time).toBe(150);
          expect(added.sets[0].weight).toBeNull();
          expect(added.sets[0].reps).toBeNull();
          expect(added.sets[0].distance).toBeNull();
        } finally {
          __resetAppPreferencesStoreForTests();
        }
      });

      it('carries a per-side exercise from the server row to the set menu', () => {
        // The path that lets a person mark a set Left or Right: the server's
        // exercise row -> the app's exercise -> the workout's snapshot -> the menu.
        const fromServer = transformExerciseRow({
          id: 'ex-arm',
          name: 'Single-arm Row',
          category: 'strength',
          load_convention: 'per_side',
        });
        useActiveWorkoutStore.getState().addExercise(fromServer);
        const entries = useActiveWorkoutStore.getState().session!.exercises;
        const added = entries[entries.length - 1];
        expect(added.exercise_snapshot?.load_convention).toBe('per_side');
        expect(exerciseOffersSides(added)).toBe(true);

        const plain = transformExerciseRow({
          id: 'ex-bar',
          name: 'Bench Press',
          category: 'strength',
          load_convention: 'total',
        });
        useActiveWorkoutStore.getState().addExercise(plain);
        const after = useActiveWorkoutStore.getState().session!.exercises;
        expect(exerciseOffersSides(after[after.length - 1])).toBe(false);
      });

      it('seeds a cardio exercise with zero rest instead of the default', () => {
        useAppPreferencesStore.getState().setDefaultRestSec(150);
        try {
          useActiveWorkoutStore.getState().addExercise({
            ...rowExercise,
            id: 'ex-run',
            name: 'Run',
            modality: 'duration_distance',
          });
          const entries = useActiveWorkoutStore.getState().session!.exercises;
          const added = entries[entries.length - 1];
          expect(added.sets[0].rest_time).toBe(0);
          expect(added.sets[0].distance).toBeNull();
        } finally {
          __resetAppPreferencesStoreForTests();
        }
      });
    });

    describe('deleteSet', () => {
      it('removes the set and renumbers the remaining ones', () => {
        useActiveWorkoutStore.getState().deleteSet('101');
        const state = useActiveWorkoutStore.getState();
        const sets = state.session!.exercises[0].sets;
        expect(sets).toHaveLength(1);
        expect(sets[0].id).toBe(102);
        expect(sets[0].set_number).toBe(1);
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('prunes completion for the deleted set', async () => {
        useActiveWorkoutStore.getState().completeActiveSet();
        await flushPromises();
        expect(useActiveWorkoutStore.getState().completedSetIds['101']).toBe(
          FIXED_NOW
        );

        useActiveWorkoutStore.getState().deleteSet('101');
        expect(
          useActiveWorkoutStore.getState().completedSetIds['101']
        ).toBeUndefined();
      });

      it('moves the cursor forward and clears rest when the active set is deleted', async () => {
        mockSchedule.mockResolvedValueOnce('notif-doomed');
        useActiveWorkoutStore.getState().completeActiveSet(); // cursor → 102, resting
        await flushPromises();

        useActiveWorkoutStore.getState().deleteSet('102');
        const state = useActiveWorkoutStore.getState();
        expect(state.activeSetId).toBe('201');
        expect(state.rest.state).toBe('ready');
        expect(mockCancel).toHaveBeenCalledWith('notif-doomed');
      });

      it("deleting an exercise's only set removes the exercise from the session", () => {
        useActiveWorkoutStore.getState().deleteSet('201');
        const state = useActiveWorkoutStore.getState();
        expect(state.session!.exercises).toHaveLength(1);
        expect(state.session!.exercises[0].id).toBe('ex-uuid-1');
        expect(state.steps.map((s) => s.setId)).toEqual(['101', '102']);
      });

      it('is a no-op for an unknown set id', () => {
        useActiveWorkoutStore.getState().deleteSet('nope');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });
    });

    describe('setExerciseRest', () => {
      it('sets rest_time on every set of the exercise and refreshes step restSec', () => {
        useActiveWorkoutStore.getState().setExerciseRest('ex-uuid-1', 150);
        const state = useActiveWorkoutStore.getState();
        expect(
          state.session!.exercises[0].sets.map((s) => s.rest_time)
        ).toEqual([150, 150]);
        expect(state.session!.exercises[1].sets[0].rest_time).toBe(120); // other exercise untouched
        expect(state.steps[0].restSec).toBe(150);
        expect(state.steps[1].restSec).toBe(150);
        expect(state.steps[2].restSec).toBe(120);
        expect(state.hasUnsavedChanges).toBe(true);
      });
    });

    describe('renameSession', () => {
      it('updates the session name, trims it, and marks unsaved', () => {
        useActiveWorkoutStore.getState().renameSession('  Leg Day  ');
        const state = useActiveWorkoutStore.getState();
        expect(state.session!.name).toBe('Leg Day');
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('is a no-op for an empty or unchanged name', () => {
        useActiveWorkoutStore.getState().renameSession('   ');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
        useActiveWorkoutStore.getState().renameSession('Push Day');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
        expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
      });
    });

    describe('setExerciseNotes', () => {
      it('sets the note, trims it, and marks unsaved', () => {
        useActiveWorkoutStore
          .getState()
          .setExerciseNotes('ex-uuid-1', '  go slow  ');
        const state = useActiveWorkoutStore.getState();
        expect(state.session!.exercises[0].notes).toBe('go slow');
        expect(state.sessionRevision).toBe(1);
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('clears the note to null on an empty (or whitespace) value', () => {
        useActiveWorkoutStore.getState().setExerciseNotes('ex-uuid-1', 'temp');
        useActiveWorkoutStore.getState().setExerciseNotes('ex-uuid-1', '   ');
        expect(
          useActiveWorkoutStore.getState().session!.exercises[0].notes
        ).toBeNull();
      });

      it('is a no-op when the trimmed note is unchanged', () => {
        useActiveWorkoutStore.getState().setExerciseNotes('ex-uuid-1', 'keep');
        const rev = useActiveWorkoutStore.getState().sessionRevision;
        useActiveWorkoutStore
          .getState()
          .setExerciseNotes('ex-uuid-1', '  keep  ');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(rev);
      });

      it('is a no-op for an unknown entry id', () => {
        useActiveWorkoutStore.getState().setExerciseNotes('nope', 'x');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
        expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
      });
    });

    describe('refreshExerciseSettings', () => {
      const snapshotId = () =>
        useActiveWorkoutStore.getState().session!.exercises[0]
          .exercise_snapshot!.id;

      it('hands a running workout an exercise edited in the library', () => {
        useActiveWorkoutStore.getState().refreshExerciseSettings({
          id: snapshotId() as string,
          load_convention: 'per_side',
        });
        const state = useActiveWorkoutStore.getState();
        expect(
          state.session!.exercises[0].exercise_snapshot!.load_convention
        ).toBe('per_side');
        expect(state.sessionRevision).toBe(1);
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('leaves other exercises alone', () => {
        useActiveWorkoutStore.getState().refreshExerciseSettings({
          id: 'not-in-this-workout',
          load_convention: 'per_side',
        });
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
        expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
      });

      it('is a no-op when the setting is unchanged', () => {
        const id = snapshotId() as string;
        useActiveWorkoutStore
          .getState()
          .refreshExerciseSettings({ id, load_convention: 'per_side' });
        const rev = useActiveWorkoutStore.getState().sessionRevision;
        useActiveWorkoutStore
          .getState()
          .refreshExerciseSettings({ id, load_convention: 'per_side' });
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(rev);
      });

      it('ignores a server that does not send the setting', () => {
        useActiveWorkoutStore
          .getState()
          .refreshExerciseSettings({ id: snapshotId() as string });
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });
    });

    describe('addExercise', () => {
      const newExercise = {
        id: 'ex-3',
        name: 'Deadlift',
        category: 'Strength',
        equipment: ['barbell'],
        primary_muscles: ['back'],
        secondary_muscles: [],
        calories_per_hour: 450,
        source: 'system',
        images: ['deadlift.jpg'],
        tags: [],
      };

      it('appends a client-uuid entry with a snapshot and one default set', () => {
        useActiveWorkoutStore.getState().addExercise(newExercise);
        const state = useActiveWorkoutStore.getState();
        const entry = state.session!.exercises[2];
        // A client-minted uuid gives the entry a stable identity from birth.
        expect(entry.id).toBe('uuid-1');
        expect(entry.exercise_id).toBe('ex-3');
        expect(entry.exercise_snapshot?.name).toBe('Deadlift');
        expect(entry.exercise_snapshot?.images).toEqual(['deadlift.jpg']);
        expect(entry.sets).toHaveLength(1);
        expect(entry.sets[0].id).toBe(-1);
        expect(entry.sets[0].set_type).toBe('normal');
        expect(entry.sets[0].rest_time).toBe(90);
        expect(state.steps).toHaveLength(4);
        expect(state.steps[3].exerciseName).toBe('Deadlift');
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('assigns a fresh uuid and unique temp set id for successive adds', () => {
        useActiveWorkoutStore.getState().addExercise(newExercise);
        useActiveWorkoutStore
          .getState()
          .addExercise({ ...newExercise, id: 'ex-4', name: 'Row' });
        const exercises = useActiveWorkoutStore.getState().session!.exercises;
        expect(exercises[2].id).toBe('uuid-1');
        expect(exercises[3].id).toBe('uuid-2');
        expect(exercises[2].sets[0].id).toBe(-1);
        expect(exercises[3].sets[0].id).toBe(-2);
      });
    });

    describe('removeExercise', () => {
      it('removes the entry and rebuilds steps and cursor', () => {
        useActiveWorkoutStore.getState().removeExercise('ex-uuid-1');
        const state = useActiveWorkoutStore.getState();
        expect(state.session!.exercises).toHaveLength(1);
        expect(state.session!.exercises[0].id).toBe('ex-uuid-2');
        expect(state.steps.map((s) => s.setId)).toEqual(['201']);
        expect(state.activeSetId).toBe('201');
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('prunes completion for the removed exercise sets', async () => {
        useActiveWorkoutStore.getState().completeActiveSet(); // 101 done
        await flushPromises();
        useActiveWorkoutStore.getState().removeExercise('ex-uuid-1');
        const state = useActiveWorkoutStore.getState();
        expect(state.completedSetIds['101']).toBeUndefined();
        expect(state.completedSetIds['102']).toBeUndefined();
      });

      it('clears a running rest when the cursor moves off the removed exercise', async () => {
        mockSchedule.mockResolvedValueOnce('notif-doomed');
        useActiveWorkoutStore.getState().completeActiveSet(); // cursor → 102, resting
        await flushPromises();
        useActiveWorkoutStore.getState().removeExercise('ex-uuid-1');
        const state = useActiveWorkoutStore.getState();
        expect(state.activeSetId).toBe('201');
        expect(state.rest.state).toBe('ready');
        expect(mockCancel).toHaveBeenCalledWith('notif-doomed');
      });

      it('is a no-op for an unknown entry id', () => {
        useActiveWorkoutStore.getState().removeExercise('nope');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });
    });

    describe('replaceExercise', () => {
      const replacement = {
        id: 'ex-9',
        name: 'Overhead Press',
        category: 'Strength',
        equipment: ['barbell'],
        primary_muscles: ['shoulders'],
        secondary_muscles: [],
        calories_per_hour: 300,
        source: 'system',
        images: ['ohp.jpg'],
        tags: [],
      };

      it('swaps the exercise in place and keeps the sets when the modality matches', () => {
        useActiveWorkoutStore
          .getState()
          .replaceExercise('ex-uuid-1', replacement);
        const state = useActiveWorkoutStore.getState();
        const entry = state.session!.exercises[0];
        expect(entry.id).toBe('ex-uuid-1'); // entry id (position) preserved
        expect(entry.exercise_id).toBe('ex-9');
        expect(entry.exercise_snapshot?.name).toBe('Overhead Press');
        expect(
          entry.sets.map((s) => [s.id, s.weight, s.reps, s.set_type])
        ).toEqual([
          [101, 60, 10, 'working'],
          [102, 70, 8, 'working'],
        ]);
        expect(state.session!.exercises[1].id).toBe('ex-uuid-2'); // sibling untouched
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('resets to one default set when the modality changes', () => {
        useActiveWorkoutStore
          .getState()
          .replaceExercise('ex-uuid-1', { ...replacement, category: 'Cardio' });
        const entry = useActiveWorkoutStore.getState().session!.exercises[0];
        expect(entry.sets).toHaveLength(1);
        expect(entry.sets[0].id).toBe(-1);
        expect(entry.sets[0].set_type).toBe('normal');
      });

      it('forgets a declined adaptive suggestion for the replaced entry', () => {
        useActiveWorkoutStore.setState({
          declinedAdaptive: { 'ex-uuid-1': true, 'ex-uuid-2': true },
        });
        useActiveWorkoutStore
          .getState()
          .replaceExercise('ex-uuid-1', replacement);
        expect(useActiveWorkoutStore.getState().declinedAdaptive).toEqual({
          'ex-uuid-2': true,
        });
      });

      it("drops the replaced exercise's preset progression/ramp settings", () => {
        useActiveWorkoutStore.setState({
          exerciseConfigs: {
            'ex-uuid-1': { ramp_increment: 5 },
            'ex-uuid-2': { ramp_increment: 2.5 },
          },
        });
        useActiveWorkoutStore
          .getState()
          .replaceExercise('ex-uuid-1', replacement);
        expect(useActiveWorkoutStore.getState().exerciseConfigs).toEqual({
          'ex-uuid-2': { ramp_increment: 2.5 },
        });
      });

      it('clears completions on the kept sets and repoints the cursor', async () => {
        useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, cursor 102
        await flushPromises();
        useActiveWorkoutStore
          .getState()
          .replaceExercise('ex-uuid-1', replacement);
        const state = useActiveWorkoutStore.getState();
        expect(state.completedSetIds['101']).toBeUndefined();
        expect(state.activeSetId).toBe('101');
        expect(state.steps.map((s) => s.setId)).toEqual(['101', '102', '201']);
      });

      it('is a no-op for an unknown entry id', () => {
        useActiveWorkoutStore.getState().replaceExercise('nope', replacement);
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });
    });

    describe('workout-wide unit switch (#4049)', () => {
      const state = () => useActiveWorkoutStore.getState();
      const W = '__workout__';
      const unitOf = (id: string) =>
        exerciseWeightUnit(state().exerciseUnits, id, state().weightUnit);

      it('switches every exercise from one tap and keeps the preference', () => {
        state().switchExerciseUnit('ex-uuid-1', 'weight', 'km');
        expect(state().exerciseUnits).toEqual({ [W]: { weight: 'lbs' } });
        expect(unitOf('ex-uuid-1')).toBe('lbs');
        expect(unitOf('ex-uuid-2')).toBe('lbs');
        expect(state().weightUnit).toBe('kg');
      });

      it('tapping on another exercise switches everything back', () => {
        state().switchExerciseUnit('ex-uuid-1', 'weight', 'km');
        state().switchExerciseUnit('ex-uuid-2', 'weight', 'km');
        expect(state().exerciseUnits).toEqual({});
        expect(unitOf('ex-uuid-1')).toBe('kg');
      });

      it('a replaced and a newly added exercise follow the workout', () => {
        state().switchExerciseUnit('ex-uuid-1', 'weight', 'km');
        state().replaceExercise('ex-uuid-1', {
          id: 'ex-9',
          name: 'Overhead Press',
          category: 'Strength',
          equipment: ['barbell'],
          primary_muscles: ['shoulders'],
          secondary_muscles: [],
          calories_per_hour: 300,
          source: 'system',
          images: [],
          tags: [],
        });
        expect(state().exerciseUnits).toEqual({ [W]: { weight: 'lbs' } });
        // An entry id that did not exist when the switch was made.
        expect(unitOf('added-later')).toBe('lbs');
        state().removeExercise('ex-uuid-2');
        expect(state().exerciseUnits).toEqual({ [W]: { weight: 'lbs' } });
      });

      it('flips both kinds for a carry', () => {
        const session = makeSession();
        session.exercises[0] = {
          ...session.exercises[0],
          exercise_snapshot: {
            ...session.exercises[0].exercise_snapshot,
            modality: 'weight_distance',
          } as never,
        };
        state().startWorkout(session);
        state().switchExerciseUnit('ex-uuid-1', 'weight', 'km');
        expect(state().exerciseUnits).toEqual({
          [W]: { weight: 'lbs', distance: 'miles' },
        });
      });

      it('ignores an unknown exercise', () => {
        state().switchExerciseUnit('nope', 'weight', 'km');
        expect(state().exerciseUnits).toEqual({});
      });

      it('is written to storage so a restart keeps it', async () => {
        state().switchExerciseUnit('ex-uuid-1', 'weight', 'km');
        await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
        const raw = await AsyncStorage.getItem('@SparkyFitness/active-workout');
        expect(JSON.parse(raw ?? '{}').state.exerciseUnits).toEqual({
          [W]: { weight: 'lbs' },
        });
      });

      it.each([
        ['finished', undefined],
        ['discarded', { discarded: true }],
      ] as const)(
        'is cleared when the workout is %s and the preference stays',
        (_label, options) => {
          state().setWeightUnit('lbs');
          state().switchExerciseUnit('ex-uuid-1', 'weight', 'km');
          expect(state().exerciseUnits).toEqual({ [W]: { weight: 'kg' } });
          state().clearWorkout(options);
          expect(state().exerciseUnits).toEqual({});
          expect(state().weightUnit).toBe('lbs');
        }
      );
    });

    describe('clearExerciseCompletions', () => {
      it("un-checks only the target exercise's sets and rewinds the cursor", async () => {
        useActiveWorkoutStore.getState().completeActiveSet(); // 101
        await flushPromises();
        useActiveWorkoutStore.getState().completeActiveSet(); // 102
        await flushPromises();
        useActiveWorkoutStore.getState().completeActiveSet(); // 201
        await flushPromises();
        expect(
          Object.keys(useActiveWorkoutStore.getState().completedSetIds).sort()
        ).toEqual(['101', '102', '201']);

        useActiveWorkoutStore.getState().clearExerciseCompletions('ex-uuid-1');
        const state = useActiveWorkoutStore.getState();
        expect(state.completedSetIds['101']).toBeUndefined();
        expect(state.completedSetIds['102']).toBeUndefined();
        expect(state.completedSetIds['201']).toBe(FIXED_NOW); // sibling kept
        expect(state.activeSetId).toBe('101'); // earliest uncompleted
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('is a no-op when the exercise has no completed sets', () => {
        useActiveWorkoutStore.getState().clearExerciseCompletions('ex-uuid-1');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });

      it('is a no-op for an unknown entry id', () => {
        useActiveWorkoutStore.getState().clearExerciseCompletions('nope');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });
    });

    describe('clearAllCompletions', () => {
      it('un-checks every set and rewinds the cursor to the first step', async () => {
        useActiveWorkoutStore.getState().completeActiveSet(); // 101
        await flushPromises();
        useActiveWorkoutStore.getState().completeActiveSet(); // 102
        await flushPromises();

        useActiveWorkoutStore.getState().clearAllCompletions();
        const state = useActiveWorkoutStore.getState();
        expect(state.completedSetIds).toEqual({});
        expect(state.prSetIds).toEqual({});
        expect(state.activeSetId).toBe('101');
        expect(state.rest.state).toBe('ready');
        expect(state.hasUnsavedChanges).toBe(true);
      });

      it('cancels a running rest notification', async () => {
        mockSchedule.mockResolvedValueOnce('notif-live');
        useActiveWorkoutStore.getState().completeActiveSet(); // cursor 102, resting
        await flushPromises();
        useActiveWorkoutStore.getState().clearAllCompletions();
        expect(mockCancel).toHaveBeenCalledWith('notif-live');
        expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      });

      it('is a no-op when nothing is completed', () => {
        useActiveWorkoutStore.getState().clearAllCompletions();
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      });
    });
  });

  describe('autosave against a server that reorders its reply (#3295)', () => {
    type PayloadExercise = ReturnType<
      typeof buildSessionExercisesPayload
    >[number];

    /**
     * Stand-in for the server before it ordered a session by sort_order only:
     * the reply lists exercises by entry_time first, and a set id that is not
     * one of the entry's own sets is rejected, as in
     * `_reconcileExerciseEntrySetsWithClient`.
     */
    function makeFakeServer(initial: PresetSessionResponse) {
      const entries = new Map<
        string,
        { setIds: number[]; entryTime: string | null }
      >(
        initial.exercises.map((e) => [
          e.id,
          { setIds: e.sets.map((s) => s.id), entryTime: null },
        ])
      );
      let nextSetId = 900;
      return {
        update(payload: PayloadExercise[]): PresetSessionResponse {
          const rows = payload.map((ex) => {
            const existing = entries.get(ex.id as string);
            const setIds = ex.sets.map((set) => {
              if (set.id === undefined) return nextSetId++;
              if (!existing?.setIds.includes(set.id)) {
                throw new Error(
                  `Set does not belong to this exercise entry (set ${set.id} on ${ex.id})`
                );
              }
              return set.id;
            });
            const entryTime = ex.entry_time ?? existing?.entryTime ?? null;
            entries.set(ex.id as string, { setIds, entryTime });
            return { ex, setIds, entryTime };
          });
          rows.sort(
            (a, b) =>
              (a.entryTime ?? '99:99').localeCompare(b.entryTime ?? '99:99') ||
              (a.ex.sort_order ?? 0) - (b.ex.sort_order ?? 0)
          );
          const base = makeSession();
          return {
            ...base,
            exercises: rows.map(({ ex, setIds }) => ({
              ...base.exercises.find((e) => e.id === ex.id)!,
              id: ex.id as string,
              sets: ex.sets.map((set, i) => ({
                ...(set as any),
                id: setIds[i],
              })),
            })),
          };
        },
      };
    }

    it('keeps saving after an exercise is logged out of turn and a set is added mid-save', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      const server = makeFakeServer(makeSession());
      const store = useActiveWorkoutStore;

      // The squat (second exercise) is logged first, so only it gets an
      // entry_time and the server lists it first from now on.
      store.setState({
        completedSetIds: { '201': FIXED_NOW + 60_000 },
        hasUnsavedChanges: true,
      });

      const send = () => {
        const state = store.getState();
        return {
          sentRevision: state.sessionRevision,
          sentEntryIds: state.session!.exercises.map((e) => e.id),
          sentSetIds: state.session!.exercises.map((e) =>
            e.sets.map((s) => String(s.id))
          ),
          reply: server.update(
            buildSessionExercisesPayload(
              state.session!,
              state.completedSetIds,
              state.prSetIds,
              state.startedAt
            )
          ),
        };
      };

      const first = send();
      expect(first.reply.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);

      // An edit lands while the save is in flight, so the reply is grafted
      // onto the local session instead of adopted whole.
      store.getState().updateSetField('101', { weight: 65 });
      store
        .getState()
        .applyServerSession(
          first.reply,
          first.sentRevision,
          first.sentEntryIds,
          first.sentSetIds
        );

      // The next autosave must be accepted: no set id may sit under an
      // exercise that does not own it.
      expect(() => send()).not.toThrow();
    });
  });

  describe('applyServerSession', () => {
    /** Entry-id order of makeSession() at autosave send time. */
    const SENT_ENTRY_IDS = ['ex-uuid-1', 'ex-uuid-2'];

    /** Same shape as makeSession() but with server-recreated ids. */
    function makeRecreatedSession(): PresetSessionResponse {
      const session = makeSession();
      session.exercises[0].id = 'ex-uuid-1-new';
      session.exercises[0].sets[0].id = 501;
      session.exercises[0].sets[1].id = 502;
      session.exercises[1].id = 'ex-uuid-2-new';
      session.exercises[1].sets[0].id = 601;
      return session;
    }

    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('adopts the server session wholesale when no edits landed mid-flight', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      const response = makeRecreatedSession();
      response.exercises[0].sets[0].weight = 65;
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, SENT_ENTRY_IDS);

      const state = useActiveWorkoutStore.getState();
      expect(state.session).toBe(response);
      expect(state.steps.map((s) => s.setId)).toEqual(['501', '502', '601']);
      expect(state.hasUnsavedChanges).toBe(false);
      expect(state.sessionRevision).toBe(sentRevision);
    });

    it('remaps completion and cursor positionally across a recreate save', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, cursor → 102
      await flushPromises();
      useActiveWorkoutStore.getState().updateSetField('102', { weight: 72.5 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({ '501': FIXED_NOW });
      expect(state.activeSetId).toBe('502');
    });

    it('pairs exercises by entry id when the reply comes back in another order (#3295)', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done
      await flushPromises();
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // Same exercises and ids as sent, but the server lists them swapped.
      const response = makeSession();
      response.exercises.reverse();
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, SENT_ENTRY_IDS);

      const state = useActiveWorkoutStore.getState();
      // Exercise 1's sets keep their own ids rather than taking exercise 2's.
      expect(state.completedSetIds).toEqual({ '101': FIXED_NOW });
      expect(
        state.session?.exercises
          .find((e) => e.id === 'ex-uuid-1')
          ?.sets.map((s) => s.id)
      ).toEqual([101, 102]);
      expect(
        state.session?.exercises
          .find((e) => e.id === 'ex-uuid-2')
          ?.sets.map((s) => s.id)
      ).toEqual([201]);
      expect(state.steps.map((s) => s.setId).sort()).toEqual([
        '101',
        '102',
        '201',
      ]);
    });

    it('does not carry completion onto another exercise when the reply is reordered (#3295)', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done
      await flushPromises();
      useActiveWorkoutStore.getState().updateSetField('102', { weight: 72.5 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      // Edit lands mid-flight, so the graft branch runs.
      useActiveWorkoutStore.getState().updateSetField('201', { weight: 40 });

      const response = makeSession();
      response.exercises.reverse();
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, SENT_ENTRY_IDS);

      const state = useActiveWorkoutStore.getState();
      expect(Object.keys(state.completedSetIds)).toEqual(['101']);
      expect(state.session?.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-1',
        'ex-uuid-2',
      ]);
    });

    it('logs a warning when the reply does not hold the sent exercises in the sent order', () => {
      const { addLog } = jest.requireMock('../../src/services/LogService');
      addLog.mockClear();
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      const response = makeSession();
      response.exercises.reverse();
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, SENT_ENTRY_IDS);

      expect(addLog).toHaveBeenCalledWith(
        expect.stringContaining('does not match what was sent'),
        'WARNING'
      );
    });

    it('does not log when the reply matches what was sent', () => {
      const { addLog } = jest.requireMock('../../src/services/LogService');
      addLog.mockClear();
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      useActiveWorkoutStore
        .getState()
        .applyServerSession(makeSession(), sentRevision, SENT_ENTRY_IDS);

      expect(addLog).not.toHaveBeenCalledWith(
        expect.stringContaining('does not match what was sent'),
        'WARNING'
      );
    });

    it('preserves a running rest when the cursor id changes but the logical set survives', async () => {
      mockSchedule.mockResolvedValueOnce('notif-keep-across-recreate');
      useActiveWorkoutStore.getState().completeActiveSet(); // cursor → 102, resting
      await flushPromises();
      useActiveWorkoutStore.getState().updateSetField('102', { weight: 72.5 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      const restBefore = useActiveWorkoutStore.getState().rest;
      mockCancel.mockClear();

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );
      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('502');
      expect(state.rest).toBe(restBefore); // untouched — no cancel, no reset
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('falls back and clears rest only when the logical target set is gone', async () => {
      mockSchedule.mockResolvedValueOnce('notif-clear-me');
      useActiveWorkoutStore.getState().completeActiveSet(); // cursor → 102, resting
      await flushPromises();
      useActiveWorkoutStore.getState().updateSetField('102', { weight: 72.5 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // Server response lost exercise 1's second set (position gone).
      const response = makeRecreatedSession();
      response.exercises[0].sets = [response.exercises[0].sets[0]];
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, SENT_ENTRY_IDS);

      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('601'); // first uncompleted remaining
      expect(state.rest.state).toBe('ready');
      expect(mockCancel).toHaveBeenCalledWith('notif-clear-me');
    });

    it('add-mid-flight: grafts ids positionally, keeps the temp set, and stays dirty', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // A set is added while the save is in flight.
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      useActiveWorkoutStore.getState().updateSetField('-1', { weight: 80 });

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );
      const state = useActiveWorkoutStore.getState();
      const ex1Sets = state.session!.exercises[0].sets;
      expect(ex1Sets.map((s) => s.id)).toEqual([501, 502, -1]); // temp id survives
      expect(ex1Sets[0].weight).toBe(65); // local values kept
      expect(ex1Sets[2].weight).toBe(80);
      expect(state.session!.exercises[0].id).toBe('ex-uuid-1-new');
      expect(state.hasUnsavedChanges).toBe(true);
      expect(state.steps.map((s) => s.setId)).toEqual([
        '501',
        '502',
        '-1',
        '601',
      ]);
    });

    it('delete-mid-flight: index-clamped graft keeps local shape and stays dirty', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // Set 102 is deleted while the save is in flight.
      useActiveWorkoutStore.getState().deleteSet('102');

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );
      const state = useActiveWorkoutStore.getState();
      const ex1Sets = state.session!.exercises[0].sets;
      expect(ex1Sets).toHaveLength(1); // local delete preserved
      expect(ex1Sets[0].id).toBe(501); // grafted from same position
      expect(ex1Sets[0].weight).toBe(65);
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('graft branch remaps completion and cursor through the id map', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, cursor → 102
      await flushPromises();
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2'); // mid-flight edit
      const restBefore = useActiveWorkoutStore.getState().rest;

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );
      const state = useActiveWorkoutStore.getState();
      expect(state.completedSetIds).toEqual({ '501': FIXED_NOW });
      expect(state.activeSetId).toBe('502');
      expect(state.rest).toBe(restBefore); // graft never touches rest
    });

    it('keeps reconciled values when a WorkoutDetail save landed mid-flight', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // WorkoutDetail edit-save reconciles a newer session (weight 70).
      const reconciled = makeSession();
      reconciled.exercises[0].sets[0].weight = 70;
      useActiveWorkoutStore.getState().reconcileWithSession(reconciled);

      // The stale autosave response (weight 65) lands afterwards.
      const response = makeSession();
      response.exercises[0].sets[0].weight = 65;
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, SENT_ENTRY_IDS);

      const state = useActiveWorkoutStore.getState();
      expect(state.session!.exercises[0].sets[0].weight).toBe(70);
    });

    it('is a no-op for a foreign session id', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const before = useActiveWorkoutStore.getState();
      const foreign = makeRecreatedSession();
      foreign.id = 'session-other';
      useActiveWorkoutStore
        .getState()
        .applyServerSession(foreign, before.sessionRevision, SENT_ENTRY_IDS);
      expect(useActiveWorkoutStore.getState().session).toBe(before.session);
    });

    it('is a no-op after the workout was cleared', () => {
      useActiveWorkoutStore.getState().clearWorkout();
      useActiveWorkoutStore
        .getState()
        .applyServerSession(makeRecreatedSession(), 0, SENT_ENTRY_IDS);
      expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
      expect(useActiveWorkoutStore.getState().session).toBeNull();
    });

    it('reorder-mid-flight: skips the graft and stays dirty when entry order diverged', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // Grouping reorders exercises while the save is in flight.
      useActiveWorkoutStore.getState().supersetWith('ex-uuid-2', 'ex-uuid-1');
      const reordered = useActiveWorkoutStore.getState().session;
      expect(reordered!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );

      const state = useActiveWorkoutStore.getState();
      expect(state.session).toBe(reordered); // untouched — no positional graft
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('exercise-delete-mid-flight: skips the graft when the local list is shorter than sent', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // Deleting ex-uuid-2's only set removes the exercise mid-flight.
      useActiveWorkoutStore.getState().deleteSet('201');
      const shortened = useActiveWorkoutStore.getState().session;
      expect(shortened!.exercises.map((e) => e.id)).toEqual(['ex-uuid-1']);

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );

      const state = useActiveWorkoutStore.getState();
      expect(state.session).toBe(shortened);
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('drag-reorder-mid-flight: skips the graft and stays dirty when reorderExercises diverged the order', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // A drag reorder swaps the two exercises while the save is in flight.
      useActiveWorkoutStore.getState().reorderExercises(0, 1);
      const reordered = useActiveWorkoutStore.getState().session;
      expect(reordered!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);

      // The response still carries the pre-reorder order, so the positional
      // graft must be skipped rather than pairing ids to the wrong entries.
      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS
        );

      const state = useActiveWorkoutStore.getState();
      expect(state.session).toBe(reordered); // untouched — no positional graft
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('grafts when the sent set ids still match a value-only edit', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 70 });

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS,
          [['101', '102'], ['201']]
        );

      const sets = useActiveWorkoutStore.getState().session!.exercises[0].sets;
      expect(sets.map((s) => s.id)).toEqual([501, 502]);
      expect(sets[0].weight).toBe(70);
      expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(true);
    });

    it('skips the graft when warm-ups were prepended after the sent set ids', () => {
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      const sentSetIds = useActiveWorkoutStore
        .getState()
        .session!.exercises.map((e) => e.sets.map((s) => String(s.id)));

      useActiveWorkoutStore
        .getState()
        .addWarmupSetsToExercise('ex-uuid-1', 100, 'kg');
      const withWarmups = useActiveWorkoutStore.getState().session;

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          makeRecreatedSession(),
          sentRevision,
          SENT_ENTRY_IDS,
          sentSetIds
        );

      const state = useActiveWorkoutStore.getState();
      expect(state.session).toBe(withWarmups);
      expect(state.hasUnsavedChanges).toBe(true);
      const ids = state.session!.exercises[0].sets.map((s) => s.id);
      expect(ids).toContain(101);
      expect(ids).toContain(102);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  describe('per-set map identity across session rebuilds', () => {
    const SENT_ENTRY_IDS = ['ex-uuid-1', 'ex-uuid-2'];

    beforeEach(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done
      await flushPromises();
      useActiveWorkoutStore.setState({ prSetIds: { '101': true } });
    });

    it('keeps completedSetIds and prSetIds across a value-only set edit', () => {
      const before = useActiveWorkoutStore.getState();
      before.updateSetField('102', { weight: 72.5 });

      const after = useActiveWorkoutStore.getState();
      expect(after.session).not.toBe(before.session);
      expect(after.completedSetIds).toBe(before.completedSetIds);
      expect(after.prSetIds).toBe(before.prSetIds);
    });

    it('replaces them when an edit removes a logged set', () => {
      const before = useActiveWorkoutStore.getState();
      before.deleteSet('101');

      const after = useActiveWorkoutStore.getState();
      expect(after.completedSetIds).not.toBe(before.completedSetIds);
      expect(after.completedSetIds).toEqual({});
      expect(after.prSetIds).toEqual({});
    });

    it('keeps them and the render keys when a save echoes the same ids', () => {
      const before = useActiveWorkoutStore.getState();
      before.applyServerSession(
        makeSession(),
        before.sessionRevision,
        SENT_ENTRY_IDS
      );

      const after = useActiveWorkoutStore.getState();
      expect(after.hasUnsavedChanges).toBe(false);
      expect(after.completedSetIds).toBe(before.completedSetIds);
      expect(after.prSetIds).toBe(before.prSetIds);
      expect(after.setRenderKeys).toBe(before.setRenderKeys);
    });

    it('keeps them when a response is grafted under newer edits', () => {
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore.getState().updateSetField('102', { reps: 6 });
      const before = useActiveWorkoutStore.getState();

      before.applyServerSession(makeSession(), sentRevision, SENT_ENTRY_IDS);

      const after = useActiveWorkoutStore.getState();
      expect(after.hasUnsavedChanges).toBe(true);
      expect(after.session?.exercises[0].sets[1].reps).toBe(6);
      expect(after.completedSetIds).toBe(before.completedSetIds);
      expect(after.prSetIds).toBe(before.prSetIds);
      expect(after.setRenderKeys).toBe(before.setRenderKeys);
    });

    it('re-keys them when the server assigns new ids', () => {
      const before = useActiveWorkoutStore.getState();
      const response = makeSession();
      response.exercises[0].sets[0].id = 501;
      before.applyServerSession(
        response,
        before.sessionRevision,
        SENT_ENTRY_IDS
      );

      const after = useActiveWorkoutStore.getState();
      expect(after.completedSetIds).toEqual({ '501': FIXED_NOW });
      expect(after.prSetIds).toEqual({ '501': true });
    });

    it('keeps them across a reconcile that leaves the set ids alone', () => {
      const before = useActiveWorkoutStore.getState();
      before.reconcileWithSession(makeSession());

      const after = useActiveWorkoutStore.getState();
      expect(after.completedSetIds).toBe(before.completedSetIds);
      expect(after.prSetIds).toBe(before.prSetIds);
      expect(after.setRenderKeys).toBe(before.setRenderKeys);
    });
  });

  describe('setRenderKeys (stable render keys across id churn)', () => {
    const ENTRY_IDS = ['ex-uuid-1', 'ex-uuid-2'];

    /**
     * A server response that PRESERVES the existing set ids (the Slice A norm —
     * client ids round-trip) and assigns the just-added temp set a real id.
     */
    function responseWithAddedSetId(addedId: number): PresetSessionResponse {
      const response = makeSession();
      response.exercises[0].sets.push({
        ...makeSession().exercises[0].sets[0],
        id: addedId,
        set_number: 3,
      });
      return response;
    }

    it('adopt branch: a churned temp set keeps its birth id as the render key; unchanged ids stay keyless', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1'); // ex1 → [101, 102, -1]
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;

      // No mid-flight edit → sentRevision === current → adopt branch.
      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          responseWithAddedSetId(777),
          sentRevision,
          ENTRY_IDS
        );

      // Only the churned set (-1 → 777) carries a key (its birth id); the
      // untouched 101/102/201 have none.
      expect(useActiveWorkoutStore.getState().setRenderKeys).toEqual({
        '777': '-1',
      });
    });

    it('graft branch: carries the churned set birth key while a mid-flight edit stays dirty', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1'); // ex1 → [101, 102, -1]
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      // A mid-flight edit bumps the revision → graft branch.
      useActiveWorkoutStore.getState().updateSetField('101', { weight: 65 });

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          responseWithAddedSetId(777),
          sentRevision,
          ENTRY_IDS
        );

      const state = useActiveWorkoutStore.getState();
      expect(state.setRenderKeys).toEqual({ '777': '-1' });
      expect(state.hasUnsavedChanges).toBe(true); // still dirty
    });

    it('resets the render-key map on startWorkout and clearWorkout', () => {
      useActiveWorkoutStore.setState({ setRenderKeys: { '777': '-1' } });
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(useActiveWorkoutStore.getState().setRenderKeys).toEqual({});

      useActiveWorkoutStore.setState({ setRenderKeys: { '888': '-2' } });
      useActiveWorkoutStore.getState().clearWorkout();
      expect(useActiveWorkoutStore.getState().setRenderKeys).toEqual({});
    });

    it('prunes the render-key map to surviving set ids on reconcileWithSession', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      // 101 is still live; 999 is a stale entry for a set that no longer exists.
      useActiveWorkoutStore.setState({
        setRenderKeys: { '101': 'x', '999': 'gone' },
      });
      useActiveWorkoutStore.getState().reconcileWithSession(makeSession());
      expect(useActiveWorkoutStore.getState().setRenderKeys).toEqual({
        '101': 'x',
      });
    });

    it('collision guard: a temp set minted after a churn does not reuse the freed negative id', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1'); // -1
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      // Save churns -1 → 777, freeing the negative id but keeping "-1" as a key.
      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          responseWithAddedSetId(777),
          sentRevision,
          ENTRY_IDS
        );
      expect(useActiveWorkoutStore.getState().setRenderKeys).toEqual({
        '777': '-1',
      });

      // The next add must NOT re-mint -1 (whose render key "-1" still names the
      // churned row) — it sits below every numeric render key.
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      const state = useActiveWorkoutStore.getState();
      const ex1Sets = state.session!.exercises[0].sets;
      expect(ex1Sets[ex1Sets.length - 1].id).toBe(-2); // NOT -1

      // No two rendered rows share a render key.
      const keys = ex1Sets.map(
        (s) => state.setRenderKeys[String(s.id)] ?? String(s.id)
      );
      expect(new Set(keys).size).toBe(keys.length);
    });
  });

  describe('doExerciseNow', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('moves an upcoming exercise before the current one and starts it', () => {
      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-2');
      const state = useActiveWorkoutStore.getState();
      expect(state.session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);
      expect(state.activeSetId).toBe('201');
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('keeps a running rest going and comes back to the skipped exercise after (#3989)', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, cursor → 102, resting
      await flushPromises();
      const before = useActiveWorkoutStore.getState().rest;
      expect(before.state).toBe('resting');
      mockCancel.mockClear();
      mockSchedule.mockClear();

      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-2');

      let state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('201');
      // The countdown from the last set carries on to the same deadline.
      expect(state.rest.state).toBe('resting');
      expect(state.rest.endsAt).toBe(before.endsAt);
      expect(state.rest.instanceToken).not.toBe(before.instanceToken);
      // Its alert is replaced, so it names the exercise now up next.
      expect(mockCancel).toHaveBeenCalled();
      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(state.completedSetIds).toEqual({ '101': FIXED_NOW });

      useActiveWorkoutStore.getState().completeActiveSet();
      state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102');
    });

    it('keeps a paused rest paused when another exercise is pulled forward', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().pauseRest();
      const paused = useActiveWorkoutStore.getState().rest;
      expect(paused.state).toBe('paused');
      mockSchedule.mockClear();

      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-2');

      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('201');
      expect(state.rest.state).toBe('paused');
      expect(state.rest.pausedRemainingMs).toBe(paused.pausedRemainingMs);
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('starts the picked exercise fresh when there is no rest running', () => {
      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-2');

      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('201');
      expect(state.rest.state).toBe('ready');
    });

    it('moves in front of the anchor the watch sends, not the phone cursor', () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101
      useActiveWorkoutStore.getState().completeActiveSet(); // 102, cursor → 201
      // The phone's cursor is already on ex-uuid-2, so without an anchor this
      // would be a no-op. The watch is still on ex-uuid-1, and the move is
      // relative to it.
      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-2', 'ex-uuid-1');
      const state = useActiveWorkoutStore.getState();
      expect(state.session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);
      expect(state.activeSetId).toBe('201');
    });

    it('ignores the current exercise and finished earlier ones', () => {
      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-1');
      expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);

      useActiveWorkoutStore.getState().completeActiveSet(); // 101
      useActiveWorkoutStore.getState().completeActiveSet(); // 102, cursor → 201
      const revision = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-1');
      expect(useActiveWorkoutStore.getState().sessionRevision).toBe(revision);
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('201');
    });

    it('puts the cursor on an unfinished exercise that sits before the current one', () => {
      // The cursor was moved on to ex-uuid-2 while ex-uuid-1 still has sets:
      // Do it now on ex-uuid-1 used to do nothing (it was not "after" the cursor).
      useActiveWorkoutStore.setState({ activeSetId: '201' });
      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-1');
      const state = useActiveWorkoutStore.getState();
      expect(state.session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-1',
        'ex-uuid-2',
      ]);
      expect(state.activeSetId).toBe('101');
    });
  });

  describe('reorderExercises', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('reorders exercises and rebuilds steps in the new order', () => {
      // items: [ex-uuid-1 (101,102)], [ex-uuid-2 (201)]. Move item 0 after 1.
      useActiveWorkoutStore.getState().reorderExercises(0, 1);
      const state = useActiveWorkoutStore.getState();
      expect(state.session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);
      expect(state.steps.map((s) => s.setId)).toEqual(['201', '101', '102']);
    });

    it('bumps the revision and marks unsaved changes', () => {
      expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      useActiveWorkoutStore.getState().reorderExercises(0, 1);
      const state = useActiveWorkoutStore.getState();
      expect(state.sessionRevision).toBe(1);
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('leaves the cursor and a running rest untouched when the active set survives', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, cursor → 102, resting
      await flushPromises();
      const restBefore = useActiveWorkoutStore.getState().rest;
      expect(restBefore.state).toBe('resting');
      mockCancel.mockClear();

      useActiveWorkoutStore.getState().reorderExercises(0, 1);

      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102'); // still present, cursor unmoved
      expect(state.rest).toBe(restBefore); // rest object untouched
      expect(mockCancel).not.toHaveBeenCalled();
      expect(state.completedSetIds).toEqual({ '101': FIXED_NOW }); // completion intact
    });

    it('leaves a paused rest paused when the exercises are reordered', async () => {
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      useActiveWorkoutStore.getState().pauseRest();
      const paused = useActiveWorkoutStore.getState().rest;
      expect(paused.state).toBe('paused');

      useActiveWorkoutStore.getState().reorderExercises(0, 1);

      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102');
      expect(state.rest).toBe(paused);
    });

    it('preserves PR stamps for surviving sets across a reorder', () => {
      useActiveWorkoutStore.setState({ prSetIds: { '201': true } });
      useActiveWorkoutStore.getState().reorderExercises(0, 1);
      expect(useActiveWorkoutStore.getState().prSetIds).toEqual({
        '201': true,
      });
    });

    it('leaves an uncompleted set moved before the forward-only cursor behind (hole semantics)', () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // 101 done, cursor → 102
      // Move ex-uuid-2 (uncompleted 201) to sit before ex-uuid-1. The cursor
      // stays on 102 (still present) even though 201 is now an uncompleted step
      // before it — a hole, matching uncompleteSet's forward-only semantics.
      useActiveWorkoutStore.getState().reorderExercises(1, 0);
      const state = useActiveWorkoutStore.getState();
      expect(state.steps.map((s) => s.setId)).toEqual(['201', '101', '102']);
      expect(state.activeSetId).toBe('102');
      expect(state.completedSetIds['201']).toBeUndefined();
    });

    it('no-ops on an out-of-range index (no revision bump)', () => {
      useActiveWorkoutStore.getState().reorderExercises(0, 5);
      expect(useActiveWorkoutStore.getState().sessionRevision).toBe(0);
      expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
    });

    it('no-ops when there is no active session', () => {
      useActiveWorkoutStore.getState().clearWorkout();
      useActiveWorkoutStore.getState().reorderExercises(0, 1);
      const state = useActiveWorkoutStore.getState();
      expect(state.session).toBeNull();
      expect(state.sessionRevision).toBe(0);
    });
  });

  describe('supersets', () => {
    /** Solo Row exercise (one set, rest 45) appended as a grouping candidate. */
    function makeRowExercise() {
      return {
        id: 'ex-uuid-3',
        exercise_id: 'ex-3',
        duration_minutes: 10,
        calories_burned: 80,
        entry_date: '2026-03-20',
        notes: null,
        distance: null,
        avg_heart_rate: null,
        source: null,
        superset_group: null,
        exercise_snapshot: {
          id: 'ex-3',
          name: 'Row',
          category: 'Strength',
          calories_per_hour: 300,
          source: 'system',
          images: ['row.jpg'],
        },
        activity_details: [],
        sets: [
          {
            id: 301,
            set_number: 1,
            set_type: 'working',
            reps: 12,
            weight: 40,
            duration: null,
            rest_time: 45,
            notes: null,
            rpe: null,
            completed_at: null,
          },
        ],
      } as any;
    }

    /** Bench(101,102), Squat(201), Row(301) — all solo. */
    function makeThreeExerciseSession(): PresetSessionResponse {
      const session = makeSession();
      session.exercises.push(makeRowExercise());
      return session;
    }

    /** Bench(101,102) + Squat(201,202) grouped as 1 with harmonized rest 60; Row solo. */
    function makeGroupedSession(): PresetSessionResponse {
      const session = makeThreeExerciseSession();
      const [bench, squat] = session.exercises;
      (bench as any).superset_group = 1;
      (squat as any).superset_group = 1;
      squat.sets = [
        { ...squat.sets[0], rest_time: 60 },
        { ...squat.sets[0], id: 202, set_number: 2, rest_time: 60 },
      ];
      return session;
    }

    /** Bench + Squat + Row all in group 1 (tri-set), harmonized rest 60. */
    function makeTriGroupSession(): PresetSessionResponse {
      const session = makeGroupedSession();
      const row = session.exercises[2];
      (row as any).superset_group = 1;
      row.sets = [{ ...row.sets[0], rest_time: 60 }];
      return session;
    }

    describe('step interleaving', () => {
      it('interleaves grouped exercises into rounds with rest only on round openers', () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        const { steps } = useActiveWorkoutStore.getState();
        expect(steps.map((s) => s.setId)).toEqual([
          '101',
          '201',
          '102',
          '202',
          '301',
        ]);
        expect(steps.map((s) => s.restSec)).toEqual([60, 0, 60, 0, 45]);
        expect(steps.map((s) => s.exerciseName)).toEqual([
          'Bench Press',
          'Squat',
          'Bench Press',
          'Squat',
          'Row',
        ]);
      });

      it('drops exhausted members from later rounds; survivor tail sets each open a round', () => {
        const session = makeGroupedSession();
        // Bench gets a 3rd set; Squat is trimmed to one.
        session.exercises[0].sets.push({
          ...session.exercises[0].sets[0],
          id: 103,
          set_number: 3,
        });
        session.exercises[1].sets = [session.exercises[1].sets[0]];
        useActiveWorkoutStore.getState().startWorkout(session);

        const { steps } = useActiveWorkoutStore.getState();
        expect(steps.map((s) => s.setId)).toEqual([
          '101',
          '201',
          '102',
          '103',
          '301',
        ]);
        expect(steps.map((s) => s.restSec)).toEqual([60, 0, 60, 60, 45]);
      });

      it('produces unchanged sequential steps for ungrouped sessions (incl. pre-upgrade shape)', () => {
        // makeSession() exercises lack superset_group entirely — the
        // pre-upgrade persisted shape.
        useActiveWorkoutStore.getState().startWorkout(makeSession());
        const { steps } = useActiveWorkoutStore.getState();
        expect(steps.map((s) => s.setId)).toEqual(['101', '102', '201']);
        expect(steps.map((s) => s.restSec)).toEqual([60, 60, 120]);
      });
    });

    describe('round advancement', () => {
      it('advances without rest inside a round (no timer, no notification)', () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        useActiveWorkoutStore.getState().completeActiveSet(); // 101 → 201

        const state = useActiveWorkoutStore.getState();
        expect(state.activeSetId).toBe('201');
        expect(state.rest.state).toBe('ready');
        expect(mockSchedule).not.toHaveBeenCalled();
      });

      it('starts the group rest after the round-final set', () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        useActiveWorkoutStore.getState().completeActiveSet(); // 101 → 201, no rest
        useActiveWorkoutStore.getState().completeActiveSet(); // 201 → 102, round done

        const state = useActiveWorkoutStore.getState();
        expect(state.activeSetId).toBe('102');
        expect(state.rest.state).toBe('resting');
        expect(state.rest.durationSec).toBe(60);
        expect(mockSchedule).toHaveBeenCalledTimes(1);
        // The rest-complete notification describes the upcoming set (#1).
        expect(mockSchedule).toHaveBeenCalledWith(
          'Bench Press',
          60,
          expect.objectContaining({
            title: expect.stringContaining('Rest complete'),
            body: expect.stringContaining('Set'),
          })
        );
      });
    });

    it('doExerciseNow moves a picked superset member together with its whole superset', () => {
      useActiveWorkoutStore.getState().startWorkout(makeThreeExerciseSession());
      // ex-uuid-2 and ex-uuid-3 form a superset after ex-uuid-1.
      useActiveWorkoutStore.getState().supersetWith('ex-uuid-2', 'ex-uuid-3');

      useActiveWorkoutStore.getState().doExerciseNow('ex-uuid-3');

      const state = useActiveWorkoutStore.getState();
      expect(state.session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-3',
        'ex-uuid-1',
      ]);
      expect(state.session!.exercises[0].superset_group).toBe(
        state.session!.exercises[1].superset_group
      );
      expect(state.activeSetId).toBe('301');
    });

    describe('supersetWith', () => {
      it('groups two non-adjacent solos: reorders adjacent, harmonizes rest, bumps revision', () => {
        useActiveWorkoutStore
          .getState()
          .startWorkout(makeThreeExerciseSession());
        const revBefore = useActiveWorkoutStore.getState().sessionRevision;

        useActiveWorkoutStore.getState().supersetWith('ex-uuid-1', 'ex-uuid-3');

        const state = useActiveWorkoutStore.getState();
        const exercises = state.session!.exercises;
        expect(exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-3',
          'ex-uuid-2',
        ]);
        expect(exercises[0].superset_group).toBe(1);
        expect(exercises[1].superset_group).toBe(1);
        expect(exercises[2].superset_group ?? null).toBeNull();
        // Row's per-set rest (45) is overwritten by the anchor's 60.
        expect(exercises[1].sets.map((s) => s.rest_time)).toEqual([60]);
        expect(state.sessionRevision).toBe(revBefore + 1);
        expect(state.hasUnsavedChanges).toBe(true);
        expect(state.activeSetId).toBe('101'); // cursor preserved
        expect(state.steps.map((s) => s.setId)).toEqual([
          '101',
          '301',
          '102',
          '201',
        ]);
        expect(state.steps.map((s) => s.restSec)).toEqual([60, 0, 60, 120]);
      });

      it("adds a member to the current run's tail via a grouped card", () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        useActiveWorkoutStore.getState().supersetWith('ex-uuid-1', 'ex-uuid-3');

        const state = useActiveWorkoutStore.getState();
        const exercises = state.session!.exercises;
        expect(exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-2',
          'ex-uuid-3',
        ]);
        expect(exercises.map((e) => e.superset_group)).toEqual([1, 1, 1]);
        expect(exercises[2].sets.map((s) => s.rest_time)).toEqual([60]);
        expect(state.steps.map((s) => s.setId)).toEqual([
          '101',
          '201',
          '301',
          '102',
          '202',
        ]);
        expect(state.steps.map((s) => s.restSec)).toEqual([60, 0, 0, 60, 0]);
      });

      it('generates a fresh group id past stale (singleton) values', () => {
        const session = makeThreeExerciseSession();
        (session.exercises[2] as any).superset_group = 5; // stale singleton
        useActiveWorkoutStore.getState().startWorkout(session);

        useActiveWorkoutStore.getState().supersetWith('ex-uuid-1', 'ex-uuid-2');

        const exercises = useActiveWorkoutStore.getState().session!.exercises;
        expect(exercises[0].superset_group).toBe(6);
        expect(exercises[1].superset_group).toBe(6);
        // Normalization scrubs the stale value in the same edit.
        expect(exercises[2].superset_group).toBeNull();
      });

      it('rejects grouping with an already-grouped pick', () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        const revBefore = useActiveWorkoutStore.getState().sessionRevision;
        useActiveWorkoutStore.getState().supersetWith('ex-uuid-3', 'ex-uuid-1');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(
          revBefore
        );
      });

      it('preserves cursor, completion, and running rest across grouping', async () => {
        useActiveWorkoutStore
          .getState()
          .startWorkout(makeThreeExerciseSession());
        useActiveWorkoutStore.getState().completeActiveSet(); // 101 done → 102 resting
        await flushPromises();
        const restBefore = useActiveWorkoutStore.getState().rest;
        expect(restBefore.state).toBe('resting');

        useActiveWorkoutStore.getState().supersetWith('ex-uuid-1', 'ex-uuid-3');

        const state = useActiveWorkoutStore.getState();
        expect(state.completedSetIds).toEqual({ '101': FIXED_NOW });
        expect(state.activeSetId).toBe('102');
        expect(state.rest).toBe(restBefore); // untouched — cursor didn't move
      });
    });

    describe('ungroupExercise', () => {
      it('ungrouping either member of a 2-group dissolves it entirely', () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        useActiveWorkoutStore.getState().ungroupExercise('ex-uuid-1');

        const exercises = useActiveWorkoutStore.getState().session!.exercises;
        expect(exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-2',
          'ex-uuid-3',
        ]);
        expect(exercises.map((e) => e.superset_group ?? null)).toEqual([
          null,
          null,
          null,
        ]);
        // Steps revert to sequential.
        expect(
          useActiveWorkoutStore.getState().steps.map((s) => s.setId)
        ).toEqual(['101', '102', '201', '202', '301']);
      });

      it('ungrouping the first member of a tri-set keeps the other two grouped', () => {
        useActiveWorkoutStore.getState().startWorkout(makeTriGroupSession());
        useActiveWorkoutStore.getState().ungroupExercise('ex-uuid-1');

        const exercises = useActiveWorkoutStore.getState().session!.exercises;
        expect(exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-2',
          'ex-uuid-3',
        ]);
        expect(exercises.map((e) => e.superset_group)).toEqual([null, 1, 1]);
      });

      it('ungrouping a middle member moves it after the run so the rest stay adjacent', () => {
        useActiveWorkoutStore.getState().startWorkout(makeTriGroupSession());
        useActiveWorkoutStore.getState().ungroupExercise('ex-uuid-2');

        const exercises = useActiveWorkoutStore.getState().session!.exercises;
        expect(exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-3',
          'ex-uuid-2',
        ]);
        expect(exercises.map((e) => e.superset_group)).toEqual([1, 1, null]);
      });

      it('ungrouping the last member of a tri-set keeps the other two grouped', () => {
        useActiveWorkoutStore.getState().startWorkout(makeTriGroupSession());
        useActiveWorkoutStore.getState().ungroupExercise('ex-uuid-3');

        const exercises = useActiveWorkoutStore.getState().session!.exercises;
        expect(exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-2',
          'ex-uuid-3',
        ]);
        expect(exercises.map((e) => e.superset_group)).toEqual([1, 1, null]);
      });

      it('is a no-op for an ungrouped exercise', () => {
        useActiveWorkoutStore
          .getState()
          .startWorkout(makeThreeExerciseSession());
        const revBefore = useActiveWorkoutStore.getState().sessionRevision;
        useActiveWorkoutStore.getState().ungroupExercise('ex-uuid-1');
        expect(useActiveWorkoutStore.getState().sessionRevision).toBe(
          revBefore
        );
      });
    });

    describe('normalization', () => {
      it("deleting a member's last set dissolves the 1-member remainder", () => {
        const session = makeGroupedSession();
        session.exercises[1].sets = [session.exercises[1].sets[0]]; // Squat: one set
        useActiveWorkoutStore.getState().startWorkout(session);

        useActiveWorkoutStore.getState().deleteSet('201'); // removes Squat entirely

        const state = useActiveWorkoutStore.getState();
        expect(state.session!.exercises.map((e) => e.id)).toEqual([
          'ex-uuid-1',
          'ex-uuid-3',
        ]);
        expect(state.session!.exercises[0].superset_group).toBeNull();
        expect(state.steps.map((s) => s.setId)).toEqual(['101', '102', '301']);
        expect(state.steps.map((s) => s.restSec)).toEqual([60, 60, 45]);
      });
    });

    describe('the rest shown on the set being done', () => {
      const store = () => useActiveWorkoutStore.getState();
      const rests = (i: number) =>
        store().session!.exercises[i].sets.map((s) => s.rest_time);

      it('is the round rest on every member, and none after the last set', () => {
        store().startWorkout(makeSupersetSession(2));
        const round = { seconds: 90, perRound: true };
        expect(upcomingRestForSet(store(), '301')).toEqual(round);
        expect(upcomingRestForSet(store(), '401')).toEqual(round);
        const last = { ...store(), completedSetIds: { 301: 1, 401: 1 } };
        expect(upcomingRestForSet(last, '302')).toBeNull();
        expect(upcomingRestForSet(last, '402')).toBeNull();
      });

      it('is left out before a drop set, once logged and in a timed format', () => {
        const session = makeSession();
        session.exercises[0].sets[1].set_type = 'drop';
        store().startWorkout(session);
        expect(upcomingRestForSet(store(), '101')).toBeNull();
        store().startWorkout(makeSession());
        expect(upcomingRestForSet(store(), '101')?.perRound).toBe(false);
        expect(
          upcomingRestForSet({ ...store(), workoutFormat: 'emom' }, '101')
        ).toBeNull();
        expect(
          upcomingRestForSet({ ...store(), completedSetIds: { 101: 1 } }, '101')
        ).toBeNull();
      });

      it('stays on screen at 0 so it can be turned back on', () => {
        store().startWorkout(makeSession());
        store().setUpcomingRest('101', -15);
        expect(upcomingRestForSet(store(), '101')).toEqual({
          seconds: 0,
          perRound: false,
        });
      });

      it('carries a change to later rounds with the same rest only', () => {
        const session = makeSupersetSession(3);
        for (const e of session.exercises.slice(0, 2)) e.sets[2].rest_time = 60;
        store().startWorkout(session);
        store().setUpcomingRest('401', 105);
        expect(rests(0)).toEqual([105, 105, 60]);
        expect(rests(1)).toEqual([105, 105, 60]);
      });

      it('leaves finished sets, and a warm-up change off the working sets', () => {
        const session = makeSupersetSession(3);
        for (const e of session.exercises.slice(0, 2)) {
          e.sets[0].set_type = 'warmup';
        }
        store().startWorkout(session);
        store().setUpcomingRest('301', 30);
        expect(rests(0)).toEqual([30, 90, 90]);
        store().setUpcomingRest('302', 120);
        expect(rests(0)).toEqual([30, 120, 120]);
      });
    });

    describe('group-aware rest', () => {
      it("a member's rest edit writes every member's sets and the round-opener steps", () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        useActiveWorkoutStore.getState().setExerciseRest('ex-uuid-2', 150);

        const state = useActiveWorkoutStore.getState();
        const [bench, squat, row] = state.session!.exercises;
        expect(bench.sets.map((s) => s.rest_time)).toEqual([150, 150]);
        expect(squat.sets.map((s) => s.rest_time)).toEqual([150, 150]);
        expect(row.sets.map((s) => s.rest_time)).toEqual([45]); // untouched
        expect(state.steps.map((s) => s.restSec)).toEqual([150, 0, 150, 0, 45]);
      });

      it('solo exercises keep the single-exercise behavior', () => {
        useActiveWorkoutStore.getState().startWorkout(makeGroupedSession());
        useActiveWorkoutStore.getState().setExerciseRest('ex-uuid-3', 30);

        const state = useActiveWorkoutStore.getState();
        expect(
          state.session!.exercises[0].sets.map((s) => s.rest_time)
        ).toEqual([60, 60]);
        expect(
          state.session!.exercises[2].sets.map((s) => s.rest_time)
        ).toEqual([30]);
      });
    });
  });

  describe('persistence + rehydration', () => {
    it('rehydration with resting + expired endsAt snaps to ready (no phantom haptic)', async () => {
      jest.useRealTimers();
      const now = Date.now();
      const persisted = {
        state: {
          sessionId: 'session-1',
          steps: [
            {
              exerciseId: 'ex-uuid-1',
              setId: '101',
              exerciseName: 'Bench Press',
              exerciseImage: null,
              restSec: 60,
            },
          ],
          completedSetIds: { '101': now - 120_000 },
          activeSetId: '102',
          rest: {
            state: 'resting',
            durationSec: 60,
            endsAt: now - 60_000,
            pausedRemainingMs: null,
            scheduledNotificationId: 'notif-old',
            instanceToken: 1,
          },
        },
        version: 5,
      };
      mockHaptic.mockClear();
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify(persisted)
      );
      await useActiveWorkoutStore.persist.rehydrate();
      const rest = useActiveWorkoutStore.getState().rest;
      expect(rest.state).toBe('ready');
      expect(rest.endsAt).toBeNull();
      expect(rest.scheduledNotificationId).toBeNull();
      expect(mockHaptic).not.toHaveBeenCalled();
    });

    it('rehydration with future endsAt is left alone', async () => {
      jest.useRealTimers();
      const now = Date.now();
      const persisted = {
        state: {
          sessionId: 'session-1',
          steps: [],
          completedSetIds: {},
          activeSetId: '101',
          rest: {
            state: 'resting',
            durationSec: 60,
            endsAt: now + 60_000,
            pausedRemainingMs: null,
            scheduledNotificationId: 'notif-future',
            instanceToken: 1,
          },
        },
        version: 5,
      };
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify(persisted)
      );
      await useActiveWorkoutStore.persist.rehydrate();
      const rest = useActiveWorkoutStore.getState().rest;
      expect(rest.state).toBe('resting');
      expect(rest.endsAt).toBe(now + 60_000);
    });

    describe('pre-v5 migration discard', () => {
      /** Legacy shape (pre-v5): a client-added entry could still hold a temp id. */
      function buildLegacyPayload(version: number) {
        return {
          state: {
            sessionId: 'session-1',
            session: null,
            startedAt: Date.now(),
            steps: [
              {
                exerciseId: 'ex-uuid-1',
                setId: '101',
                exerciseName: 'Bench Press',
                exerciseImage: null,
                restSec: 60,
              },
            ],
            completedSetIds: { '101': true },
            activeSetId: '102',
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
          },
          version,
        };
      }

      it.each([1, 2, 3, 4])(
        'discards persisted version %i wholesale',
        async (version) => {
          jest.useRealTimers();
          await AsyncStorage.setItem(
            '@SparkyFitness/active-workout',
            JSON.stringify(buildLegacyPayload(version))
          );
          await useActiveWorkoutStore.persist.rehydrate();
          const state = useActiveWorkoutStore.getState();
          expect(state.sessionId).toBeNull();
          expect(state.session).toBeNull();
          expect(state.steps).toEqual([]);
          expect(state.completedSetIds).toEqual({});
          expect(state.activeSetId).toBeNull();
          expect(state.hasUnsavedChanges).toBe(false);
        }
      );

      it('keeps version-5 state intact', async () => {
        jest.useRealTimers();
        const persisted = {
          state: {
            ...buildLegacyPayload(5).state,
            completedSetIds: { '101': 1_699_999_000_000 },
          },
          version: 5,
        };
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          JSON.stringify(persisted)
        );
        await useActiveWorkoutStore.persist.rehydrate();
        const state = useActiveWorkoutStore.getState();
        expect(state.sessionId).toBe('session-1');
        expect(state.completedSetIds).toEqual({ '101': 1_699_999_000_000 });
        expect(state.activeSetId).toBe('102');
      });

      it('keeps a pre-modality v5 payload (no duration keys) without discard', async () => {
        // The modality upgrade deliberately did NOT bump the persist version:
        // every added field is optional-tolerant, so an in-flight workout
        // persisted before the upgrade must survive rehydration intact.
        jest.useRealTimers();
        const persisted = {
          state: {
            ...buildLegacyPayload(5).state,
            completedSetIds: { '101': 1_699_999_000_000 },
            plannedSetValues: { '102': { weight: 80, reps: 5 } },
            previousSessionSets: {
              'ex-1': [
                { setNumber: 1, setType: 'working', weight: 100, reps: 8 },
              ],
            },
          },
          version: 5,
        };
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          JSON.stringify(persisted)
        );
        await useActiveWorkoutStore.persist.rehydrate();
        const state = useActiveWorkoutStore.getState();
        expect(state.sessionId).toBe('session-1');
        expect(state.plannedSetValues).toEqual({
          '102': { weight: 80, reps: 5 },
        });
        expect(state.previousSessionSets['ex-1']).toHaveLength(1);
      });
    });

    it('rehydration with paused state is left alone', async () => {
      jest.useRealTimers();
      const persisted = {
        state: {
          sessionId: 'session-1',
          steps: [],
          completedSetIds: {},
          activeSetId: '101',
          rest: {
            state: 'paused',
            durationSec: 60,
            endsAt: null,
            pausedRemainingMs: 30_000,
            scheduledNotificationId: null,
            instanceToken: 1,
          },
        },
        version: 5,
      };
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify(persisted)
      );
      await useActiveWorkoutStore.persist.rehydrate();
      const rest = useActiveWorkoutStore.getState().rest;
      expect(rest.state).toBe('paused');
      expect(rest.pausedRemainingMs).toBe(30_000);
    });
  });

  describe('PR detection', () => {
    /** A working set with sane defaults; set_number is assigned by benchSession. */
    function set(
      id: number,
      weight: number | null,
      reps: number | null,
      overrides?: Record<string, unknown>
    ) {
      return {
        id,
        set_number: 1,
        set_type: 'working',
        reps,
        weight,
        duration: null,
        rest_time: 60,
        notes: null,
        rpe: null,
        completed_at: null,
        is_pr: false,
        ...overrides,
      };
    }

    /** A single-exercise (Bench Press, exercise_id 'ex-1') session. */
    function benchSession(
      ...sets: ReturnType<typeof set>[]
    ): PresetSessionResponse {
      const session = makeSession();
      session.exercises = [
        {
          ...session.exercises[0],
          sets: sets.map((s, i) => ({ ...s, set_number: i + 1 })),
        },
      ] as any;
      return session;
    }

    const store = () => useActiveWorkoutStore.getState();

    it('stamps a heavier working set as a PR and fires the success haptic', () => {
      store().startWorkout(benchSession(set(101, 60, 10), set(102, 70, 8)));
      store().capturePrBaseline('ex-1', { weight: 65, reps: 10 });

      store().completeActiveSet(); // 101 @ 60kg — below baseline, no PR
      expect(store().prSetIds).toEqual({});
      expect(mockSuccessHaptic).not.toHaveBeenCalled();
      // A regular log fires the light selection tick, not the success buzz.
      expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);

      store().completeActiveSet(); // 102 @ 70kg — beats 65, PR
      const st = store();
      expect(st.prSetIds).toEqual({ '102': true });
      expect(mockSuccessHaptic).toHaveBeenCalledTimes(1);
      // The PR fires only the success buzz — the two stay mutually exclusive.
      expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
    });

    it('stamps a rep-PR at the same top weight', () => {
      store().startWorkout(benchSession(set(101, 60, 10), set(102, 70, 8)));
      store().capturePrBaseline('ex-1', { weight: 70, reps: 5 });

      store().completeActiveSet(); // 101 @ 60kg — no PR
      store().completeActiveSet(); // 102 @ 70kg × 8 reps > baseline 70 × 5 → PR
      expect(store().prSetIds).toEqual({ '102': true });
    });

    it('does not award a second PR for repeating the session top set', () => {
      store().startWorkout(benchSession(set(101, 80, 8), set(102, 80, 8)));
      store().capturePrBaseline('ex-1', { weight: 75, reps: 8 });

      store().completeActiveSet(); // 101 @ 80kg > 75 → PR
      expect(store().prSetIds).toEqual({ '101': true });
      store().completeActiveSet(); // 102 identical — running best is now 80, no PR
      expect(store().prSetIds).toEqual({ '101': true });
      expect(mockSuccessHaptic).toHaveBeenCalledTimes(1);
    });

    it('never awards a PR to a warmup set', () => {
      store().startWorkout(
        benchSession(set(101, 999, 1, { set_type: 'warmup' }))
      );
      store().capturePrBaseline('ex-1', { weight: 60, reps: 10 });
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({});
      expect(mockSuccessHaptic).not.toHaveBeenCalled();
    });

    it('never awards a PR when the baseline was not captured', () => {
      store().startWorkout(benchSession(set(101, 100, 5)));
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({});
    });

    it('never awards a PR when the baseline is null (first-ever exercise)', () => {
      store().startWorkout(benchSession(set(101, 100, 5)));
      store().capturePrBaseline('ex-1', null);
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({});
    });

    it('treats a sub-cent difference as no PR (hundredths compare)', () => {
      store().startWorkout(benchSession(set(101, 100.004, 5)));
      store().capturePrBaseline('ex-1', { weight: 100, reps: 5 });
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({});
    });

    it('clears the stamp when the PR set is unchecked', () => {
      store().startWorkout(benchSession(set(101, 100, 5)));
      store().capturePrBaseline('ex-1', { weight: 90, reps: 5 });
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({ '101': true });

      store().uncompleteSet('101');
      expect(store().prSetIds).toEqual({});
    });

    it('re-stamps the PR when the un-checked set is re-logged', () => {
      store().startWorkout(benchSession(set(101, 100, 5)));
      store().capturePrBaseline('ex-1', { weight: 90, reps: 5 });
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({ '101': true });

      // Un-checking clears the stamp and rewinds the cursor onto the set.
      store().uncompleteSet('101');
      expect(store().prSetIds).toEqual({});
      expect(store().activeSetId).toBe('101');
      mockSuccessHaptic.mockClear();

      // Re-logging it is a genuine completion, so the PR re-stamps and buzzes.
      store().completeActiveSet();
      expect(store().prSetIds).toEqual({ '101': true });
      expect(mockSuccessHaptic).toHaveBeenCalledTimes(1);
    });

    it('seeds stamps from the server is_pr flags on startWorkout', () => {
      store().startWorkout(
        benchSession(set(101, 100, 5, { is_pr: true }), set(102, 60, 8))
      );
      expect(store().prSetIds).toEqual({ '101': true });
    });

    it('remaps stamps positionally across a recreate save', () => {
      store().startWorkout(makeSession());
      useActiveWorkoutStore.setState({ prSetIds: { '102': true } });
      const sentRevision = store().sessionRevision;

      const recreated = makeSession();
      recreated.exercises[0].sets[0].id = 501; // 101 → 501
      recreated.exercises[0].sets[1].id = 502; // 102 → 502
      recreated.exercises[1].sets[0].id = 601; // 201 → 601
      store().applyServerSession(recreated, sentRevision, [
        'ex-uuid-1',
        'ex-uuid-2',
      ]);

      expect(store().prSetIds).toEqual({ '502': true });
    });

    it('does not stamp priors backfilled by startWorkoutAtSet', () => {
      store().startWorkoutAtSet(makeSession(), '201');
      expect(store().prSetIds).toEqual({});
    });

    it('does not stamp skipped-over sets — only the logged set is PR-checked', () => {
      store().startWorkout(makeSession());
      // A low baseline the skipped bench sets would "beat" if they were stamped.
      store().capturePrBaseline('ex-1', { weight: 50, reps: 5 });
      // Skip straight to Squat's set, leaving the bench sets unchecked.
      store().completeSet('201');
      expect(store().prSetIds['101']).toBeUndefined();
      expect(store().prSetIds['102']).toBeUndefined();
    });

    it('does not resurrect a stale stamp when a temp set id is deleted and replaced', () => {
      store().startWorkout(benchSession(set(101, 60, 10), set(-1, 80, 8)));
      // The temp set earned a PR earlier this session.
      useActiveWorkoutStore.setState({ prSetIds: { '-1': true } });

      store().deleteSet('-1'); // pruned by buildSessionEditState
      expect(store().prSetIds).toEqual({});

      store().addSetToExercise('ex-uuid-1'); // clones set 101, mints monotonic id -2
      const sets = store().session!.exercises[0].sets;
      const newSet = sets[sets.length - 1];
      expect(newSet.id).toBe(-2);
      expect(store().prSetIds['-1']).toBeUndefined();
      expect(store().prSetIds['-2']).toBeUndefined();
    });

    it('hydrates safely from v4 state lacking prBaseline/prSetIds', async () => {
      jest.useRealTimers();
      const persisted = {
        state: {
          sessionId: 'session-1',
          session: makeSession(),
          startedAt: FIXED_NOW,
          steps: [],
          completedSetIds: {},
          activeSetId: '101',
          rest: {
            state: 'ready',
            durationSec: 0,
            endsAt: null,
            pausedRemainingMs: null,
            scheduledNotificationId: null,
            instanceToken: 0,
          },
          hasUnsavedChanges: false,
          createdByLiveStart: false,
          // No prBaseline / prSetIds — the pre-PR persisted shape.
        },
        version: 5,
      };
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify(persisted)
      );
      await useActiveWorkoutStore.persist.rehydrate();
      const st = useActiveWorkoutStore.getState();
      expect(st.prSetIds).toEqual({});
      expect(st.prBaseline).toEqual({});
      expect(st.pendingWatchPostStampFinish).toBeNull();
    });

    it('persists and rehydrates pendingWatchPostStampFinish for matching runs and clears it on clear/start or mismatched hydration', async () => {
      jest.useRealTimers();
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      const startedAt = useActiveWorkoutStore.getState().startedAt;
      const runId = useActiveWorkoutStore.getState().runId;
      expect(typeof runId).toBe('string');
      const marker = {
        sessionId: session.id,
        runId,
        startedAt,
        finishedAt: '2026-12-09T09:25:00.000Z',
      };
      useActiveWorkoutStore.setState({
        pendingWatchPostStampFinish: marker,
        offlineBaseRevision: 9,
        hasUnsavedChanges: true,
      });

      const persistedSlice = useActiveWorkoutStore.persist.getOptions()
        .partialize!(useActiveWorkoutStore.getState());
      expect(persistedSlice.pendingWatchPostStampFinish).toEqual(marker);

      // Rehydrate matching run preserves marker.
      useActiveWorkoutStore.setState({
        sessionId: null,
        session: null,
        startedAt: null,
        pendingWatchPostStampFinish: null,
        offlineBaseRevision: null,
        hasUnsavedChanges: false,
      });
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify({ state: persistedSlice, version: 5 })
      );
      await useActiveWorkoutStore.persist.rehydrate();
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toEqual(marker);

      // Mismatched runId drops marker on hydration.
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify({
          state: {
            ...persistedSlice,
            pendingWatchPostStampFinish: {
              ...marker,
              runId: 'different-run-id',
            },
          },
          version: 5,
        })
      );
      await useActiveWorkoutStore.persist.rehydrate();
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toBeNull();

      // Cleared on clearWorkout, startWorkout, and startWorkoutAtSet.
      useActiveWorkoutStore.setState({ pendingWatchPostStampFinish: marker });
      useActiveWorkoutStore.getState().clearWorkout();
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toBeNull();

      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.setState({ pendingWatchPostStampFinish: marker });
      useActiveWorkoutStore.getState().startWorkout(session);
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toBeNull();

      useActiveWorkoutStore.setState({ pendingWatchPostStampFinish: marker });
      useActiveWorkoutStore.getState().startWorkoutAtSet(session, '101');
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toBeNull();

      // Re-basing startedAt via setWorkoutDurationMinutes preserves runId and keeps matching marker in sync.
      useActiveWorkoutStore.getState().startWorkout(session);
      const runStartedAt = useActiveWorkoutStore.getState().startedAt!;
      const stableRunId = useActiveWorkoutStore.getState().runId;
      useActiveWorkoutStore.setState({
        completedSetIds: { '101': runStartedAt + 45 * 60_000 },
        pendingWatchPostStampFinish: {
          sessionId: session.id,
          runId: stableRunId,
          startedAt: runStartedAt,
          finishedAt: '2026-12-09T09:25:00.000Z',
        },
      });
      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(30);
      const rebasedStartedAt = useActiveWorkoutStore.getState().startedAt;
      expect(rebasedStartedAt).toBe(runStartedAt + 15 * 60_000);
      expect(useActiveWorkoutStore.getState().runId).toBe(stableRunId);
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toEqual({
        sessionId: session.id,
        runId: stableRunId,
        startedAt: rebasedStartedAt,
        finishedAt: '2026-12-09T09:25:00.000Z',
      });

      // Drain earlier persisted writes, then verify persistActiveWorkoutStoreNow reports write failure and succeeds on retry.
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();
      let failOnce = true;
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout' && failOnce) {
          failOnce = false;
          throw new Error('disk full');
        }
        return previousSetItem?.(key, value);
      });
      try {
        useActiveWorkoutStore.setState({ offlineBaseRevision: 9 });
        await expect(
          persistActiveWorkoutStoreNow({ retryIfDirty: false })
        ).resolves.toBe(false);
        await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      } finally {
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }
    });

    it('assigns a stable runId when hydrating legacy snapshots lacking one and upgrades matching legacy finish markers', async () => {
      jest.useRealTimers();
      const session = makeSession();
      const legacyStartedAt = FIXED_NOW;
      const legacySnapshot = {
        sessionId: session.id,
        session,
        startedAt: legacyStartedAt,
        steps: [],
        completedSetIds: { '101': legacyStartedAt + 45 * 60_000 },
        activeSetId: '102',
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
        offlineBaseRevision: 9,
        pendingWatchPostStampFinish: {
          sessionId: session.id,
          startedAt: legacyStartedAt,
          finishedAt: '2026-12-09T09:25:00.000Z',
        },
      };
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify({ state: legacySnapshot, version: 5 })
      );
      await useActiveWorkoutStore.persist.rehydrate();
      const hydrated = useActiveWorkoutStore.getState();
      expect(typeof hydrated.runId).toBe('string');
      expect(hydrated.runId!.length).toBeGreaterThan(0);
      expect(hydrated.pendingWatchPostStampFinish).toEqual({
        sessionId: session.id,
        runId: hydrated.runId,
        startedAt: legacyStartedAt,
        finishedAt: '2026-12-09T09:25:00.000Z',
      });

      // Adjusting duration keeps the hydrated runId and matching marker bound.
      const assignedRunId = hydrated.runId;
      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(30);
      expect(useActiveWorkoutStore.getState().runId).toBe(assignedRunId);
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish?.runId
      ).toBe(assignedRunId);

      // Legacy snapshot with a mismatched marker still gets a runId but drops the marker.
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        JSON.stringify({
          state: {
            ...legacySnapshot,
            pendingWatchPostStampFinish: {
              sessionId: session.id,
              startedAt: legacyStartedAt + 5_000,
              finishedAt: '2026-12-09T09:25:00.000Z',
            },
          },
          version: 5,
        })
      );
      await useActiveWorkoutStore.persist.rehydrate();
      expect(typeof useActiveWorkoutStore.getState().runId).toBe('string');
      expect(
        useActiveWorkoutStore.getState().pendingWatchPostStampFinish
      ).toBeNull();
    });

    it('issues monotonic temporary set IDs within a run even after deleting an added temp set', () => {
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      const addedIds = useActiveWorkoutStore
        .getState()
        .session!.exercises[0]!.sets.map((s) => s.id);
      expect(addedIds).toEqual([101, 102, -1]);

      useActiveWorkoutStore.getState().deleteSet('-1');
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      const replacementIds = useActiveWorkoutStore
        .getState()
        .session!.exercises[0]!.sets.map((s) => s.id);
      expect(replacementIds).toEqual([101, 102, -2]);
      expect(useActiveWorkoutStore.getState().lastIssuedTempSetId).toBe(-2);
    });

    it('seeds lastIssuedTempSetId from incoming offline preset temp sets so deleting a temp set never reuses its ID or planned values', () => {
      // Server-only session keeps floor at 0.
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(useActiveWorkoutStore.getState().lastIssuedTempSetId).toBe(0);

      // Offline preset arriving with temp sets -1 and -2 seeds floor to -2.
      const offlinePreset = benchSession(set(-1, 60, 10), set(-2, 70, 8));
      useActiveWorkoutStore.getState().startWorkout(offlinePreset, {
        plannedSetValues: [
          [
            { weight: 60, reps: 10 },
            { weight: 70, reps: 8 },
          ],
        ],
      });
      expect(useActiveWorkoutStore.getState().lastIssuedTempSetId).toBe(-2);
      expect(useActiveWorkoutStore.getState().plannedSetValues['-2']).toEqual({
        weight: 70,
        reps: 8,
      });

      useActiveWorkoutStore.getState().deleteSet('-2');
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      const sets = useActiveWorkoutStore.getState().session!.exercises[0]!.sets;
      expect(sets.map((s) => s.id)).toEqual([-1, -3]);
      expect(useActiveWorkoutStore.getState().lastIssuedTempSetId).toBe(-3);
      expect(
        useActiveWorkoutStore.getState().plannedSetValues['-3']
      ).toBeUndefined();
    });

    it('invalidates adoptedTempSetIds and setRenderKeys for replaced exercise sets while keeping untouched aliases', () => {
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2');
      const runKey = useActiveWorkoutStore.getState().runId!;
      useActiveWorkoutStore.getState().adoptVerifiedServerSetIds(
        session.id,
        runKey,
        new Map([
          ['ex-uuid-1:-1', 301],
          ['ex-uuid-2:-2', 402],
        ])
      );
      expect(resolveLiveSetId(useActiveWorkoutStore.getState(), '-1')).toBe(
        '301'
      );
      expect(resolveLiveSetId(useActiveWorkoutStore.getState(), '-2')).toBe(
        '402'
      );

      // Same-modality swap on ex-uuid-1 keeps set 301's structure for the new movement,
      // but must invalidate the old -1 -> 301 alias and render key while keeping -2 -> 402.
      useActiveWorkoutStore.getState().replaceExercise('ex-uuid-1', {
        id: 'ex-replacement',
        name: 'Incline Press',
        category: 'strength',
      } as Exercise);

      const afterSwap = useActiveWorkoutStore.getState();
      expect(afterSwap.adoptedTempSetIds['-1']).toBeUndefined();
      expect(afterSwap.setRenderKeys['301']).toBeUndefined();
      expect(resolveLiveSetId(afterSwap, '-1')).toBeNull();
      expect(afterSwap.adoptedTempSetIds['-2']).toBe('402');
      expect(resolveLiveSetId(afterSwap, '-2')).toBe('402');
    });

    it('never lowers session.revision, offlineBaseRevision, or acknowledgedServerRevision when adoptVerifiedServerSetIds receives an older revision', () => {
      const session = { ...makeSession(), revision: 10 };
      useActiveWorkoutStore.getState().startWorkout(session);
      const runKey = useActiveWorkoutStore.getState().runId!;
      useActiveWorkoutStore.setState({
        offlineBaseRevision: 10,
        acknowledgedServerRevision: 10,
        hasUnsavedChanges: true,
      });

      useActiveWorkoutStore
        .getState()
        .adoptVerifiedServerSetIds(session.id, runKey, new Map(), {
          nextSessionRevision: 9,
          nextOfflineBaseRevision: 9,
          nextAcknowledgedServerRevision: 9,
        });

      const afterPinned = useActiveWorkoutStore.getState();
      expect(afterPinned.session?.revision).toBe(10);
      expect(afterPinned.offlineBaseRevision).toBe(10);
      expect(afterPinned.acknowledgedServerRevision).toBe(10);

      // Even when offlineBaseRevision is null, an older nextOfflineBaseRevision must not pin below the live revision,
      // while explicit null still clears offlineBaseRevision.
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
      useActiveWorkoutStore
        .getState()
        .adoptVerifiedServerSetIds(session.id, runKey, new Map(), {
          nextSessionRevision: 9,
          nextOfflineBaseRevision: 9,
        });
      expect(useActiveWorkoutStore.getState().session?.revision).toBe(10);
      expect(useActiveWorkoutStore.getState().offlineBaseRevision).toBe(10);

      useActiveWorkoutStore
        .getState()
        .adoptVerifiedServerSetIds(session.id, runKey, new Map(), {
          nextOfflineBaseRevision: null,
        });
      expect(useActiveWorkoutStore.getState().offlineBaseRevision).toBeNull();
    });

    it('does not recreate adoptedTempSetIds or setRenderKeys aliases when applyServerSession grafts after a mid-PUT exercise swap', () => {
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      const preSwapState = useActiveWorkoutStore.getState();
      const sentRevision = preSwapState.sessionRevision;
      const sentEntryIds = preSwapState.session!.exercises.map((e) => e.id);
      const sentSetIds = preSwapState.session!.exercises.map((e) =>
        e.sets.map((s) => String(s.id))
      );
      const stalePreSwapServerReply: PresetSessionResponse = {
        ...preSwapState.session!,
        revision: 9,
        exercises: preSwapState.session!.exercises.map((ex) =>
          ex.id === 'ex-uuid-1'
            ? {
                ...ex,
                sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
              }
            : ex
        ),
      };

      // Mid-PUT same-modality replaceExercise changes exercise_id while keeping entry UUID and set -1.
      useActiveWorkoutStore.getState().replaceExercise('ex-uuid-1', {
        id: 'ex-replacement',
        name: 'Incline Press',
        category: 'strength',
      } as Exercise);

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          stalePreSwapServerReply,
          sentRevision,
          sentEntryIds,
          sentSetIds
        );

      const afterApply = useActiveWorkoutStore.getState();
      expect(afterApply.session!.exercises[0]!.exercise_id).toBe(
        'ex-replacement'
      );
      expect(afterApply.session!.exercises[0]!.sets[2]!.id).toBe(301);
      expect(afterApply.adoptedTempSetIds['-1']).toBeUndefined();
      // Local render key stays intact for replacement-exercise focus holds / inputs,
      // while the replaced exercise's watch alias remains invalid.
      expect(afterApply.setRenderKeys['301']).toBe('-1');
      expect(resolveLiveSetId(afterApply, '-1')).toBeNull();
    });

    it('retains multiple pendingSettledWatchStops across clearWorkout, rehydrate, legacy migration, and startWorkout until each matching stop clears', async () => {
      const sessionA = makeSession({ id: 'session-a' });
      const sessionB = makeSession({ id: 'session-b' });
      useActiveWorkoutStore.getState().startWorkout(sessionA);
      useActiveWorkoutStore.getState().clearWorkout({
        settledWatchStop: {
          ownerId: 'owner-a',
          sessionId: sessionA.id,
          stopOpId: 'stop-a-1',
        },
      });
      // Second stop settles another workout while stop A's proof is still pending: both must survive.
      useActiveWorkoutStore.getState().startWorkout(sessionB);
      useActiveWorkoutStore.getState().clearWorkout({
        settledWatchStop: {
          ownerId: 'owner-a',
          sessionId: sessionB.id,
          stopOpId: 'stop-b-1',
        },
      });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const saved = await AsyncStorage.getItem('@SparkyFitness/active-workout');
      expect(saved).toContain('"stopOpId":"stop-a-1"');
      expect(saved).toContain('"stopOpId":"stop-b-1"');

      // Rehydrate and resume session A: both pending settlements survive startWorkout.
      useActiveWorkoutStore.setState({ pendingSettledWatchStops: [] });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      await AsyncStorage.setItem('@SparkyFitness/active-workout', saved!);
      await useActiveWorkoutStore.persist.rehydrate();
      expect(useActiveWorkoutStore.getState().pendingSettledWatchStops).toEqual(
        [
          { ownerId: 'owner-a', sessionId: sessionA.id, stopOpId: 'stop-a-1' },
          { ownerId: 'owner-a', sessionId: sessionB.id, stopOpId: 'stop-b-1' },
        ]
      );
      useActiveWorkoutStore.getState().startWorkout(sessionA);
      expect(
        useActiveWorkoutStore.getState().pendingSettledWatchStops
      ).toHaveLength(2);

      // Mismatched owner clears nothing; clearing stop A leaves stop B intact.
      useActiveWorkoutStore
        .getState()
        .clearPendingSettledWatchStop('owner-b', sessionA.id, 'stop-a-1');
      expect(
        useActiveWorkoutStore.getState().pendingSettledWatchStops
      ).toHaveLength(2);
      useActiveWorkoutStore
        .getState()
        .clearPendingSettledWatchStop('owner-a', sessionA.id, 'stop-a-1');
      expect(useActiveWorkoutStore.getState().pendingSettledWatchStops).toEqual(
        [{ ownerId: 'owner-a', sessionId: sessionB.id, stopOpId: 'stop-b-1' }]
      );

      // Legacy singular `pendingSettledWatchStop` snapshot migrates into the array on rehydrate.
      const legacyPayload = JSON.stringify({
        state: {
          ...JSON.parse(saved!).state,
          pendingSettledWatchStops: undefined,
          pendingSettledWatchStop: {
            ownerId: 'owner-legacy',
            sessionId: 'session-legacy',
            stopOpId: 'stop-legacy-1',
          },
        },
        version: 5,
      });
      await AsyncStorage.setItem(
        '@SparkyFitness/active-workout',
        legacyPayload
      );
      await useActiveWorkoutStore.persist.rehydrate();
      expect(useActiveWorkoutStore.getState().pendingSettledWatchStops).toEqual(
        [
          {
            ownerId: 'owner-legacy',
            sessionId: 'session-legacy',
            stopOpId: 'stop-legacy-1',
          },
        ]
      );
    });
  });

  describe('drop sets, location, set timer, rest expiry (#1692)', () => {
    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    it('appends drop sets typed "drop" with unique temp ids across the session', () => {
      // A pending temp set in another exercise must not collide.
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2');
      useActiveWorkoutStore
        .getState()
        .addDropSetsToExercise('ex-uuid-1', 70, 'kg');

      const session = useActiveWorkoutStore.getState().session!;
      const drops = session.exercises[0].sets.slice(2);
      expect(drops.map((d) => d.set_type)).toEqual(['drop', 'drop', 'drop']);
      expect(drops.map((d) => d.weight)).toEqual([56, 44.75, 35.75]);
      expect(drops.every((d) => d.rir == null && d.duration == null)).toBe(
        true
      );

      const allIds = session.exercises.flatMap((e) => e.sets.map((x) => x.id));
      expect(new Set(allIds).size).toBe(allIds.length);
      expect(drops.every((d) => d.id < 0)).toBe(true);
    });

    it('inserts a warm-up ramp ahead of the working sets, renumbered, with unique temp ids', () => {
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2');
      useActiveWorkoutStore
        .getState()
        .addWarmupSetsToExercise('ex-uuid-1', 100, 'kg');

      const session = useActiveWorkoutStore.getState().session!;
      const sets = session.exercises[0].sets;
      expect(sets.map((x) => x.set_type)).toEqual([
        'warmup',
        'warmup',
        'warmup',
        'working',
        'working',
      ]);
      expect(sets.slice(0, 3).map((x) => [x.weight, x.reps])).toEqual([
        [40, 5],
        [60, 5],
        [80, 3],
      ]);
      expect(sets.map((x) => x.set_number)).toEqual([1, 2, 3, 4, 5]);
      // The working sets are untouched.
      expect(sets.slice(3).map((x) => x.id)).toEqual([101, 102]);
      expect(sets.slice(3).map((x) => x.weight)).toEqual([60, 70]);

      const allIds = session.exercises.flatMap((e) => e.sets.map((x) => x.id));
      expect(new Set(allIds).size).toBe(allIds.length);
    });

    it('replaces warm-ups that were not logged instead of stacking them', () => {
      const store = useActiveWorkoutStore.getState();
      store.addWarmupSetsToExercise('ex-uuid-1', 100, 'kg');
      store.addWarmupSetsToExercise('ex-uuid-1', 80, 'kg');

      const sets = useActiveWorkoutStore.getState().session!.exercises[0].sets;
      expect(sets.filter((x) => x.set_type === 'warmup')).toHaveLength(3);
      expect(
        sets.filter((x) => x.set_type === 'warmup').map((x) => x.weight)
      ).toEqual([32.5, 47.5, 65]);
      expect(sets.map((x) => x.set_number)).toEqual([1, 2, 3, 4, 5]);
    });

    it('leaves the exercise alone once a warm-up has been logged', () => {
      const store = useActiveWorkoutStore.getState();
      store.addWarmupSetsToExercise('ex-uuid-1', 100, 'kg');
      const first =
        useActiveWorkoutStore.getState().session!.exercises[0].sets[0];
      useActiveWorkoutStore.getState().completeSet(String(first.id));
      const before =
        useActiveWorkoutStore.getState().session!.exercises[0].sets;

      useActiveWorkoutStore
        .getState()
        .addWarmupSetsToExercise('ex-uuid-1', 120, 'kg');

      expect(useActiveWorkoutStore.getState().session!.exercises[0].sets).toBe(
        before
      );
    });

    it('moves the cursor onto the first warm-up when it sat on the first working set, and clears rest', async () => {
      mockSchedule.mockResolvedValueOnce('notif-warmup-cursor');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      // Rest is running, but the cursor is back on the set the ramp leads.
      useActiveWorkoutStore.setState({ activeSetId: '101' });

      useActiveWorkoutStore
        .getState()
        .addWarmupSetsToExercise('ex-uuid-1', 100, 'kg');

      const state = useActiveWorkoutStore.getState();
      const first = state.session!.exercises[0].sets[0];
      expect(first.set_type).toBe('warmup');
      expect(state.activeSetId).toBe(String(first.id));
      expect(state.rest.state).toBe('ready');
      expect(mockCancel).toHaveBeenCalledWith('notif-warmup-cursor');
    });

    it('leaves the cursor and its rest alone when it is on a later working set', async () => {
      mockSchedule.mockResolvedValueOnce('notif-later-set');
      useActiveWorkoutStore.getState().completeActiveSet();
      await flushPromises();
      mockCancel.mockClear();
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('102');
      const restBefore = useActiveWorkoutStore.getState().rest;

      useActiveWorkoutStore
        .getState()
        .addWarmupSetsToExercise('ex-uuid-1', 100, 'kg');

      const state = useActiveWorkoutStore.getState();
      expect(state.activeSetId).toBe('102');
      expect(state.rest).toBe(restBefore);
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('adds nothing when no step would be a loadable weight under the working weight', () => {
      const before =
        useActiveWorkoutStore.getState().session!.exercises[0].sets;
      // 2 kg: every step rounds to 0 or up to 2.5, which is not under 2.
      useActiveWorkoutStore
        .getState()
        .addWarmupSetsToExercise('ex-uuid-1', 2, 'kg');
      expect(useActiveWorkoutStore.getState().session!.exercises[0].sets).toBe(
        before
      );
    });

    it('marks the session dirty when the location changes, so autosave runs', () => {
      useActiveWorkoutStore.setState({ hasUnsavedChanges: false });
      useActiveWorkoutStore.getState().setSessionLocation('Home Gym');
      const state = useActiveWorkoutStore.getState();
      expect(state.session!.location).toBe('Home Gym');
      expect(state.hasUnsavedChanges).toBe(true);
    });

    it('times a hold set in the store and writes whole seconds on stop', () => {
      const store = useActiveWorkoutStore.getState();
      store.startSetTimer('101');
      expect(useActiveWorkoutStore.getState().setTimerStartedAt['101']).toBe(
        FIXED_NOW
      );

      jest.setSystemTime(new Date(FIXED_NOW + 45_400));
      expect(useActiveWorkoutStore.getState().stopSetTimer('101')).toBe(45);

      const state = useActiveWorkoutStore.getState();
      expect(state.setTimerStartedAt['101']).toBeUndefined();
      expect(state.session!.exercises[0].sets[0].duration).toBe(45);
      expect(useActiveWorkoutStore.getState().stopSetTimer('101')).toBeNull();
    });

    it('stamps restExpiredAt only when a rest runs out, not on Skip', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // rest 60s
      useActiveWorkoutStore.getState().dismissRest();
      expect(useActiveWorkoutStore.getState().restExpiredAt).toBeNull();

      useActiveWorkoutStore.getState().completeActiveSet(); // next rest
      jest.setSystemTime(new Date(FIXED_NOW + 61_000));
      useActiveWorkoutStore.getState().markRestReady();
      expect(useActiveWorkoutStore.getState().restExpiredAt).toBe(
        FIXED_NOW + 61_000
      );
      await flushPromises();
    });
  });

  describe('set starts (#2840)', () => {
    /** makeSession() as a server that stores a set's start returns it. */
    function makeStoringSession(): PresetSessionResponse {
      const session = makeSession();
      for (const exercise of session.exercises) {
        for (const set of exercise.sets) set.started_at = null;
      }
      return session;
    }

    /** The sets of the body the autosave and the upload queue send. */
    function payloadSets() {
      const state = useActiveWorkoutStore.getState();
      return (
        buildActiveWorkoutUpdateBody({ ...state, session: state.session! })
          .exercises ?? []
      ).flatMap((e) => e.sets ?? []);
    }

    function applyReply(response: PresetSessionResponse) {
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, ['ex-uuid-1', 'ex-uuid-2']);
    }

    beforeEach(() => {
      useActiveWorkoutStore.getState().startWorkout(makeStoringSession());
    });

    it('records a start once and marks the session dirty', () => {
      useActiveWorkoutStore.getState().startSet('101');
      let state = useActiveWorkoutStore.getState();
      expect(state.setStartedAt).toEqual({ '101': FIXED_NOW });
      expect(state.hasUnsavedChanges).toBe(true);

      jest.setSystemTime(new Date(FIXED_NOW + 5_000));
      useActiveWorkoutStore.getState().startSet('101');
      state = useActiveWorkoutStore.getState();
      expect(state.setStartedAt).toEqual({ '101': FIXED_NOW });
    });

    it('ignores a set id that is not in the workout', () => {
      useActiveWorkoutStore.getState().startSet('999');
      expect(useActiveWorkoutStore.getState().setStartedAt).toEqual({});
    });

    it('ends the rest before the active set when that set is started', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // rest before 102
      await flushPromises();
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      mockCancel.mockClear();

      jest.setSystemTime(new Date(FIXED_NOW + 20_000));
      useActiveWorkoutStore.getState().startSet('102');

      const state = useActiveWorkoutStore.getState();
      expect(state.rest.state).toBe('ready');
      expect(mockCancel).toHaveBeenCalledWith('notif-abc');
      expect(state.setStartedAt['102']).toBe(FIXED_NOW + 20_000);
    });

    it('leaves the rest alone when another set is started', async () => {
      useActiveWorkoutStore.getState().completeActiveSet(); // rest before 102
      await flushPromises();
      const restBefore = useActiveWorkoutStore.getState().rest;

      useActiveWorkoutStore.getState().startSet('201');

      expect(useActiveWorkoutStore.getState().rest).toBe(restBefore);
    });

    it('takes the stopwatch start as the set start and keeps it after stop', () => {
      useActiveWorkoutStore.getState().startSetTimer('101');
      jest.setSystemTime(new Date(FIXED_NOW + 30_000));
      useActiveWorkoutStore.getState().shiftSetTimer('101', 10_000);
      useActiveWorkoutStore.getState().stopSetTimer('101');

      const state = useActiveWorkoutStore.getState();
      expect(state.setTimerStartedAt['101']).toBeUndefined();
      expect(state.setStartedAt['101']).toBe(FIXED_NOW);
    });

    it('takes a start time the watch passes to the stopwatch', () => {
      useActiveWorkoutStore.getState().startSetTimer('101', FIXED_NOW - 3_000);
      expect(useActiveWorkoutStore.getState().setStartedAt['101']).toBe(
        FIXED_NOW - 3_000
      );
    });

    it('seeds starts the server already stored', () => {
      const session = makeStoringSession();
      session.exercises[0].sets[0].started_at = '2023-11-14T22:12:00.000Z';
      useActiveWorkoutStore.getState().startWorkout(session);
      expect(useActiveWorkoutStore.getState().setStartedAt).toEqual({
        '101': Date.parse('2023-11-14T22:12:00.000Z'),
      });
    });

    it('sends the start of a started set and leaves the others out', () => {
      useActiveWorkoutStore.getState().startSet('101');
      const sets = payloadSets();
      expect(sets[0].started_at).toBe(new Date(FIXED_NOW).toISOString());
      expect(sets[1]).not.toHaveProperty('started_at');
      expect(sets[2]).not.toHaveProperty('started_at');
    });

    it('never sends a start to a server that does not store it', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().startSet('101');
      for (const set of payloadSets()) {
        expect(set).not.toHaveProperty('started_at');
      }
    });

    it('drops the start of a deleted set', () => {
      useActiveWorkoutStore.getState().startSet('102');
      useActiveWorkoutStore.getState().deleteSet('102');
      expect(useActiveWorkoutStore.getState().setStartedAt).toEqual({});
    });

    it('moves a start to the server id across a recreate save', () => {
      useActiveWorkoutStore.getState().startSet('101');
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      const response = makeStoringSession();
      response.exercises[0].id = 'ex-uuid-1-new';
      response.exercises[0].sets[0].id = 501;
      response.exercises[0].sets[0].started_at = new Date(
        FIXED_NOW
      ).toISOString();
      response.exercises[0].sets[1].id = 502;
      response.exercises[1].id = 'ex-uuid-2-new';
      response.exercises[1].sets[0].id = 601;

      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, ['ex-uuid-1', 'ex-uuid-2']);

      expect(useActiveWorkoutStore.getState().setStartedAt).toEqual({
        '501': FIXED_NOW,
      });
    });

    it('clears the start of a set kept by an exercise swap on the next save', () => {
      useActiveWorkoutStore.getState().startSet('101');
      useActiveWorkoutStore.getState().replaceExercise('ex-uuid-1', {
        id: 'ex-9',
        name: 'Overhead Press',
        category: 'Strength',
        equipment: ['barbell'],
        primary_muscles: ['shoulders'],
        secondary_muscles: [],
        calories_per_hour: 300,
        source: 'system',
        images: ['ohp.jpg'],
        tags: [],
      } as unknown as Exercise);

      expect(useActiveWorkoutStore.getState().setStartedAt).toEqual({
        '101': null,
      });
      expect(payloadSets()[0].started_at).toBeNull();

      // Once a save went out, the clear has done its job.
      const sentRevision = useActiveWorkoutStore.getState().sessionRevision;
      const response = makeStoringSession();
      response.exercises[0].exercise_id = 'ex-9';
      useActiveWorkoutStore
        .getState()
        .applyServerSession(response, sentRevision, ['ex-uuid-1', 'ex-uuid-2']);
      expect(useActiveWorkoutStore.getState().setStartedAt).toEqual({});
    });

    it('stays unsaved when the reply lacks a start that was never sent', () => {
      // A workout created offline carries no started_at keys until its
      // first save, so that save leaves the start out.
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().startSet('101');
      expect(payloadSets()[0]).not.toHaveProperty('started_at');

      applyReply(makeStoringSession());

      expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(true);
      expect(payloadSets()[0].started_at).toBe(
        new Date(FIXED_NOW).toISOString()
      );
    });

    it('is saved once the reply carries the start', () => {
      useActiveWorkoutStore.getState().startSet('101');
      const response = makeStoringSession();
      response.exercises[0].sets[0].started_at = new Date(
        FIXED_NOW
      ).toISOString();

      applyReply(response);

      expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
    });

    it('acknowledges a start the watch gave with a fraction of a millisecond', () => {
      useActiveWorkoutStore.getState().startSet('101', FIXED_NOW + 0.25);
      const response = makeStoringSession();
      response.exercises[0].sets[0].started_at = new Date(
        FIXED_NOW
      ).toISOString();

      applyReply(response);

      expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
    });

    it('is saved after a reply from a server that does not store starts', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().startSet('101');

      applyReply(makeSession());

      expect(useActiveWorkoutStore.getState().hasUnsavedChanges).toBe(false);
    });

    it('keeps sending starts after swaps replace every set the server returned', () => {
      const rowing = {
        id: 'ex-9',
        name: 'Rowing',
        category: 'Cardio',
        equipment: [],
        primary_muscles: [],
        secondary_muscles: [],
        calories_per_hour: 600,
        source: 'system',
        images: [],
        tags: [],
      } as unknown as Exercise;
      for (const entryId of ['ex-uuid-1', 'ex-uuid-2']) {
        useActiveWorkoutStore.getState().replaceExercise(entryId, rowing);
      }
      const setId = String(
        useActiveWorkoutStore.getState().session!.exercises[0].sets[0].id
      );
      useActiveWorkoutStore.getState().startSet(setId);
      expect(payloadSets()[0].started_at).toBe(
        new Date(FIXED_NOW).toISOString()
      );

      // Only default sets made on the phone are left; the support is kept.
      const state = useActiveWorkoutStore.getState();
      expect(sessionStoresSetStart(state.session)).toBe(false);
      expect(storesSetStart(state)).toBe(true);
    });

    it('forgets the support when the next workout starts', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(storesSetStart(useActiveWorkoutStore.getState())).toBe(false);
    });
  });

  describe('adaptive coaching state (#1560)', () => {
    const signal = {
      exercise_id: 'ex-1',
      last_performed_date: '2026-03-18',
      days_since_last_performed: 2,
      last_difficulty: 'too_hard' as const,
      last_pain: null,
      too_easy_streak: 0,
      too_hard_streak: 1,
      pain_streak: 0,
      avg_rpe: null,
      avg_rir: null,
      sessions_in_variation_window: 2,
    };

    it('captures signals once per exercise, recording "no history" as null', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore
        .getState()
        .captureCoachingSignals(['ex-1', 'ex-2'], [signal]);
      expect(useActiveWorkoutStore.getState().coachingSignals).toEqual({
        'ex-1': signal,
        'ex-2': null,
      });
      // A later answer never shifts a captured suggestion mid-workout.
      useActiveWorkoutStore
        .getState()
        .captureCoachingSignals(['ex-1'], [{ ...signal, too_hard_streak: 3 }]);
      expect(useActiveWorkoutStore.getState().coachingSignals['ex-1']).toBe(
        signal
      );
    });

    it('ignores signals outside a live workout and resets on a new one', () => {
      useActiveWorkoutStore
        .getState()
        .captureCoachingSignals(['ex-1'], [signal]);
      expect(useActiveWorkoutStore.getState().coachingSignals).toEqual({});
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore
        .getState()
        .captureCoachingSignals(['ex-1'], [signal]);
      useActiveWorkoutStore.getState().setAdaptiveDeclined('ex-uuid-1', true);
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      expect(useActiveWorkoutStore.getState().coachingSignals).toEqual({});
      expect(useActiveWorkoutStore.getState().declinedAdaptive).toEqual({});
    });

    it('declines and restores an adjustment per entry', () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().setAdaptiveDeclined('ex-uuid-1', true);
      expect(useActiveWorkoutStore.getState().declinedAdaptive).toEqual({
        'ex-uuid-1': true,
      });
      useActiveWorkoutStore.getState().setAdaptiveDeclined('ex-uuid-1', false);
      expect(useActiveWorkoutStore.getState().declinedAdaptive).toEqual({});
    });
  });

  describe('updateMachineInConfigs (#3990)', () => {
    const machine = (id: string, notes: string | null) => ({
      id,
      name: 'Chest press',
      label: 'R04',
      brand: null,
      notes,
    });

    it('updates the machine on every exercise that uses it', () => {
      useActiveWorkoutStore.setState({
        exerciseConfigs: {
          a: { machine: machine('m1', 'Seat 4') },
          b: { machine: machine('m1', 'Seat 4') },
          c: { machine: machine('m2', 'Pad 2') },
          d: { machine: null },
        },
      });
      useActiveWorkoutStore
        .getState()
        .updateMachineInConfigs('m1', { notes: 'Seat 5' });
      const configs = useActiveWorkoutStore.getState().exerciseConfigs;
      expect(configs.a.machine?.notes).toBe('Seat 5');
      expect(configs.b.machine?.notes).toBe('Seat 5');
      expect(configs.c.machine?.notes).toBe('Pad 2');
      expect(configs.d.machine).toBeNull();
    });

    it('can clear the settings and changes nothing for an unknown machine', () => {
      useActiveWorkoutStore.setState({
        exerciseConfigs: { a: { machine: machine('m1', 'Seat 4') } },
      });
      const before = useActiveWorkoutStore.getState().exerciseConfigs;
      useActiveWorkoutStore
        .getState()
        .updateMachineInConfigs('other', { notes: 'x' });
      expect(useActiveWorkoutStore.getState().exerciseConfigs).toBe(before);
      useActiveWorkoutStore
        .getState()
        .updateMachineInConfigs('m1', { notes: null });
      expect(
        useActiveWorkoutStore.getState().exerciseConfigs.a.machine?.notes
      ).toBeNull();
    });
  });

  describe('restStartedBySetId adoption/persistence and correlated watch addExercise', () => {
    it('remaps restStartedBySetId in adoptVerifiedServerSetIds and preserves unremapped IDs', () => {
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-1');
      useActiveWorkoutStore.setState({
        rest: {
          state: 'resting',
          durationSec: 60,
          endsAt: Date.now() + 60_000,
          notificationId: null,
        },
        restStartedBySetId: '-1',
      });
      const runKey = useActiveWorkoutStore.getState().runId!;
      useActiveWorkoutStore
        .getState()
        .adoptVerifiedServerSetIds(
          session.id,
          runKey,
          new Map([['ex-uuid-1:-1', 301]])
        );
      expect(useActiveWorkoutStore.getState().restStartedBySetId).toBe('301');

      // Unremapped restStartedBySetId stays unchanged.
      useActiveWorkoutStore.getState().addSetToExercise('ex-uuid-2');
      useActiveWorkoutStore
        .getState()
        .adoptVerifiedServerSetIds(
          session.id,
          runKey,
          new Map([['ex-uuid-2:-2', 402]])
        );
      expect(useActiveWorkoutStore.getState().restStartedBySetId).toBe('301');
    });

    it('persists restStartedBySetId with active rest, clears when expired or missing, and stays compatible with legacy snapshots', () => {
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      const futureEndsAt = Date.now() + 60_000;
      useActiveWorkoutStore.setState({
        rest: {
          state: 'resting',
          durationSec: 60,
          endsAt: futureEndsAt,
          notificationId: null,
        },
        restStartedBySetId: '101',
      });

      const opts = useActiveWorkoutStore.persist.getOptions();
      const persisted = opts.partialize!(
        useActiveWorkoutStore.getState()
      ) as Record<string, unknown>;
      expect(persisted.restStartedBySetId).toBe('101');

      const baseCurrent = useActiveWorkoutStore.getState();
      const restoredValid = opts.merge!(persisted, baseCurrent) as ReturnType<
        typeof useActiveWorkoutStore.getState
      >;
      expect(restoredValid.restStartedBySetId).toBe('101');

      // Expired rest clears restStartedBySetId.
      const restoredExpired = opts.merge!(
        {
          ...persisted,
          rest: {
            state: 'resting',
            durationSec: 60,
            endsAt: Date.now() - 5_000,
            notificationId: null,
          },
        },
        baseCurrent
      ) as ReturnType<typeof useActiveWorkoutStore.getState>;
      expect(restoredExpired.rest.state).toBe('ready');
      expect(restoredExpired.restStartedBySetId).toBeNull();

      // Missing triggering set clears restStartedBySetId.
      const restoredMissingSet = opts.merge!(
        {
          ...persisted,
          restStartedBySetId: '99999',
        },
        baseCurrent
      ) as ReturnType<typeof useActiveWorkoutStore.getState>;
      expect(restoredMissingSet.restStartedBySetId).toBeNull();

      // Legacy snapshot without restStartedBySetId remains valid with null origin.
      const legacySnapshot = { ...persisted };
      delete legacySnapshot.restStartedBySetId;
      const restoredLegacy = opts.merge!(legacySnapshot, {
        ...baseCurrent,
        restStartedBySetId: null,
      }) as ReturnType<typeof useActiveWorkoutStore.getState>;
      expect(restoredLegacy.rest.state).toBe('resting');
      expect(restoredLegacy.restStartedBySetId).toBeNull();
    });

    it('uses a valid unique preferredEntryId in addExercise and falls back on invalid or colliding IDs', () => {
      const session = makeSession();
      useActiveWorkoutStore.getState().startWorkout(session);
      const preferredId = '55555555-5555-4555-8555-555555555555';
      const exercise = {
        id: 'lib-row',
        name: 'Barbell Row',
        category: 'strength',
      } as Exercise;

      useActiveWorkoutStore.getState().addExercise(exercise, preferredId);
      let exercises = useActiveWorkoutStore.getState().session!.exercises;
      expect(exercises[exercises.length - 1].id).toBe(preferredId);

      // Duplicate preferred ID falls back to a freshly minted UUID.
      useActiveWorkoutStore.getState().addExercise(exercise, preferredId);
      exercises = useActiveWorkoutStore.getState().session!.exercises;
      expect(exercises[exercises.length - 1].id).not.toBe(preferredId);

      // Invalid preferred ID falls back to a freshly minted UUID.
      useActiveWorkoutStore.getState().addExercise(exercise, 'not-a-uuid');
      exercises = useActiveWorkoutStore.getState().session!.exercises;
      expect(exercises[exercises.length - 1].id).not.toBe('not-a-uuid');
    });
  });
});
