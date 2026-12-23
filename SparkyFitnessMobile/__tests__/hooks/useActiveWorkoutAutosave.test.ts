import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook } from '@testing-library/react-native';
import { AppState, type NativeEventSubscription } from 'react-native';
import Toast from 'react-native-toast-message';
import {
  KeyboardController,
  KeyboardEvents,
} from 'react-native-keyboard-controller';
import type { PresetSessionResponse } from '@workspace/shared';
import type { Exercise } from '../../src/types/exercise';
import {
  AUTOSAVE_DEBOUNCE_MS,
  flushActiveWorkoutBeforeClear,
  matchUnacknowledgedAutosaveAttempt,
  recordWatchSaveConflict,
  runSerializedActiveWorkoutSave,
  samePinnedServerConfig,
  saveActiveWorkoutSession,
  serverSessionStrictlyMatchesPayload,
  stageGuardedPutAttempt,
  useActiveWorkoutAutosave,
} from '../../src/hooks/useActiveWorkoutAutosave';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import {
  __resetActiveWorkoutStoreForTests,
  persistActiveWorkoutStoreNow,
  resolveLiveSetId,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  createWorkout,
  getWorkout,
  updateWorkout,
} from '../../src/services/api/exerciseApi';
import { ApiError } from '../../src/services/api/errors';
import { invalidateExerciseCache } from '../../src/hooks/invalidateExerciseCache';
import { syncExerciseSessionInCache } from '../../src/hooks/syncExerciseSessionInCache';
import { addLog } from '../../src/services/LogService';
import * as storageService from '../../src/services/storage';
import {
  createQueryWrapper,
  createTestQueryClient,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/exerciseApi', () => ({
  updateWorkout: jest.fn(),
  createWorkout: jest.fn(),
  getWorkout: jest.fn(),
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

jest.mock('../../src/services/notifications', () => ({
  scheduleRestNotification: jest.fn(async () => 'notif-abc'),
  cancelScheduledNotification: jest.fn(async () => undefined),
  fireRestCompleteCue: jest.fn(),
}));

const mockCreateWorkout = createWorkout as jest.MockedFunction<
  typeof createWorkout
>;
const mockGetWorkout = getWorkout as jest.MockedFunction<typeof getWorkout>;
const mockUpdateWorkout = updateWorkout as jest.MockedFunction<
  typeof updateWorkout
>;
const mockInvalidate = invalidateExerciseCache as jest.MockedFunction<
  typeof invalidateExerciseCache
>;
const mockSyncCache = syncExerciseSessionInCache as jest.MockedFunction<
  typeof syncExerciseSessionInCache
>;
const mockAddLog = addLog as jest.MockedFunction<typeof addLog>;
const mockToastShow = Toast.show as jest.MockedFunction<typeof Toast.show>;
const mockKeyboardVisible = KeyboardController.isVisible as jest.MockedFunction<
  typeof KeyboardController.isVisible
>;
const mockAddKeyboardListener =
  KeyboardEvents.addListener as jest.MockedFunction<
    typeof KeyboardEvents.addListener
  >;

function makeSession(): PresetSessionResponse {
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
          {
            id: 102,
            set_number: 2,
            set_type: 'normal',
            reps: 8,
            weight: 70,
            duration: null,
            rest_time: 60,
            notes: null,
            rpe: null,
          },
        ],
      } as any,
    ],
  };
}

function getStore() {
  return useActiveWorkoutStore.getState();
}

/** Start a workout and make one dirtying edit. */
function startAndEdit(weight = 80) {
  act(() => {
    getStore().startWorkout(makeSession());
    getStore().updateSetField('101', { weight });
  });
}

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

const SET_START_MS = Date.UTC(2026, 2, 20, 9, 0, 0);

/**
 * The reply of a server that stores set starts (#2840): every set carries
 * started_at, holding what the save sent and null where it sent none.
 */
function storingEcho(
  body: Parameters<typeof updateWorkout>[1]
): PresetSessionResponse {
  const local = getStore().session!;
  return {
    ...local,
    exercises: local.exercises.map((exercise, e) => ({
      ...exercise,
      sets: exercise.sets.map((set, s) => ({
        ...set,
        started_at: body.exercises?.[e]?.sets?.[s]?.started_at ?? null,
      })),
    })),
  };
}

/** started_at of the first set in the body of the given save. */
function sentStart(call: number): string | null | undefined {
  return mockUpdateWorkout.mock.calls[call]![1].exercises![0]!.sets![0]!
    .started_at;
}

describe('useActiveWorkoutAutosave', () => {
  let queryClient: QueryClient;

  function renderAutosave() {
    return renderHook(() => useActiveWorkoutAutosave(), {
      wrapper: createQueryWrapper(queryClient),
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockGetWorkout.mockReset();
    __resetActiveWorkoutStoreForTests();
    queryClient = createTestQueryClient();
    // Echo the live session back, as a server whose state matches ours would.
    mockUpdateWorkout.mockImplementation(async () => getStore().session!);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('debounced background save', () => {
    it('does not save while the session is clean', async () => {
      renderAutosave();
      act(() => {
        getStore().startWorkout(makeSession());
      });
      await advance(AUTOSAVE_DEBOUNCE_MS * 3);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    });

    it('completing a set fires a debounced save carrying completed_at', async () => {
      renderAutosave();
      act(() => {
        getStore().startWorkout(makeSession());
      });

      let completedMs = 0;
      act(() => {
        completedMs = Date.now();
        getStore().completeActiveSet();
      });

      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const payload = mockUpdateWorkout.mock.calls[0][1] as {
        exercises: { sets: { completed_at: string | null }[] }[];
      };
      expect(payload.exercises[0].sets[0].completed_at).toBe(
        new Date(completedMs).toISOString()
      );
      expect(payload.exercises[0].sets[1].completed_at).toBeNull();
    });

    it('unchecking a set fires a debounced save clearing completed_at', async () => {
      renderAutosave();
      act(() => {
        getStore().startWorkout(makeSession());
        getStore().completeActiveSet();
      });
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      act(() => {
        getStore().uncompleteSet('101');
      });
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      const payload = mockUpdateWorkout.mock.calls[1][1] as {
        exercises: { sets: { completed_at: string | null }[] }[];
      };
      expect(payload.exercises[0].sets[0].completed_at).toBeNull();
    });

    it('saves once, AUTOSAVE_DEBOUNCE_MS after the last edit', async () => {
      renderAutosave();
      startAndEdit();

      await advance(AUTOSAVE_DEBOUNCE_MS - 1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      // A second edit restarts the debounce window.
      act(() => {
        getStore().updateSetField('102', { reps: 9 });
      });
      await advance(AUTOSAVE_DEBOUNCE_MS - 1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();

      await advance(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledWith('session-1', {
        name: 'Push Day',
        location: null,
        exercises: expect.any(Array),
      });
    });

    it('marks the store clean and syncs the history cache after a save', async () => {
      renderAutosave();
      startAndEdit();
      await advance(AUTOSAVE_DEBOUNCE_MS);

      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(mockSyncCache).toHaveBeenCalledWith(
        queryClient,
        expect.objectContaining({
          id: 'session-1',
        })
      );
      // Date-keyed caches are only invalidated at flush points.
      expect(mockInvalidate).not.toHaveBeenCalled();
    });

    it('keeps a single request in flight and queues one trailing save', async () => {
      renderAutosave();
      startAndEdit(80);

      let resolveFirst!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      );

      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const staleServerEcho = getStore().session!;

      // Two more edits land while the first request is in flight.
      act(() => {
        getStore().updateSetField('101', { weight: 90 });
      });
      await advance(AUTOSAVE_DEBOUNCE_MS);
      act(() => {
        getStore().updateSetField('102', { reps: 6 });
      });
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveFirst(staleServerEcho);
        await jest.advanceTimersByTimeAsync(0);
      });

      // Exactly one trailing save for both queued edits.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().hasUnsavedChanges).toBe(false);
      const set101 = getStore().session!.exercises[0].sets[0];
      expect(set101.weight).toBe(90);
    });

    it('keeps newer local edits when the response is stale (revision captured at send time)', async () => {
      renderAutosave();
      startAndEdit(80);

      let resolveFirst!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      );
      await advance(AUTOSAVE_DEBOUNCE_MS);
      const staleServerEcho = getStore().session!;

      // Mid-flight edit: the response must not clobber this newer value.
      act(() => {
        getStore().updateSetField('101', { weight: 95 });
      });

      let resolveTrailing!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTrailing = resolve;
          })
      );
      await advance(AUTOSAVE_DEBOUNCE_MS);
      await act(async () => {
        resolveFirst(staleServerEcho);
        await jest.advanceTimersByTimeAsync(0);
      });

      // The stale response only grafted ids; the newer edit survives and the
      // session stays dirty until the trailing save lands.
      const set101 = getStore().session!.exercises[0].sets[0];
      expect(set101.weight).toBe(95);
      expect(getStore().hasUnsavedChanges).toBe(true);

      await act(async () => {
        resolveTrailing(getStore().session!);
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(getStore().hasUnsavedChanges).toBe(false);
    });

    it('a reorder landing mid-flight skips the graft and the trailing save converges', async () => {
      renderAutosave();
      const session = makeSession();
      session.exercises.push({
        ...makeSession().exercises[0],
        id: 'ex-uuid-2',
        exercise_id: 'ex-2',
        sets: [{ ...makeSession().exercises[0].sets[0], id: 201 }],
      } as any);
      act(() => {
        getStore().startWorkout(session);
        getStore().updateSetField('101', { weight: 80 });
      });

      let resolveFirst!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      );
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const staleServerEcho = getStore().session!;

      // Grouping reorders the exercises while the save is in flight.
      act(() => {
        getStore().supersetWith('ex-uuid-2', 'ex-uuid-1');
      });
      expect(getStore().session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);

      await advance(AUTOSAVE_DEBOUNCE_MS); // queue the trailing save
      await act(async () => {
        resolveFirst(staleServerEcho);
        await jest.advanceTimersByTimeAsync(0);
      });

      // The stale (pre-reorder) response was not grafted positionally, and
      // the trailing save resent the reordered shape…
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      const trailingPayload = mockUpdateWorkout.mock.calls[1][1] as {
        exercises: { id?: string }[];
      };
      expect(trailingPayload.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);
      // …whose echo converged the store to clean in the reordered order.
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().session!.exercises.map((e) => e.id)).toEqual([
        'ex-uuid-2',
        'ex-uuid-1',
      ]);
    });
  });

  describe('while a set is being edited', () => {
    type ResolveSave = (session: PresetSessionResponse) => Promise<void>;

    function renderEditable(editing: boolean) {
      return renderHook(
        (props: { editing: boolean }) => useActiveWorkoutAutosave(props),
        {
          initialProps: { editing },
          wrapper: createQueryWrapper(queryClient),
        }
      );
    }

    /** The server's copy of the live session, with these set ids reassigned. */
    function serverCopy(ids: Record<string, number>): PresetSessionResponse {
      const local = getStore().session!;
      return {
        ...local,
        exercises: local.exercises.map((exercise) => ({
          ...exercise,
          sets: exercise.sets.map((set) => ({
            ...set,
            id: ids[String(set.id)] ?? set.id,
          })),
        })),
      };
    }

    /** Make the next save hang until the returned function resolves it. */
    function deferNextSave(): ResolveSave {
      let resolve!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          })
      );
      return async (session) => {
        await act(async () => {
          resolve(session);
          await jest.advanceTimersByTimeAsync(0);
        });
      };
    }

    function sentSetIds(call: number): (number | undefined)[] {
      const payload = mockUpdateWorkout.mock.calls[call]![1];
      return payload.exercises![0]!.sets!.map((set) => set.id);
    }

    // The jest preset mocks AppState.currentState as a function; a response
    // is only held while the app is in the foreground.
    const currentStateDescriptor = Object.getOwnPropertyDescriptor(
      AppState,
      'currentState'
    );

    function setAppState(state: string): void {
      Object.defineProperty(AppState, 'currentState', {
        get: () => state,
        configurable: true,
      });
    }

    beforeEach(() => {
      // Editing ends with the keyboard already gone unless a test says not.
      mockKeyboardVisible.mockReturnValue(false);
      setAppState('active');
    });

    afterEach(() => {
      mockKeyboardVisible.mockReturnValue(true);
      if (currentStateDescriptor != null) {
        Object.defineProperty(AppState, 'currentState', currentStateDescriptor);
      }
    });

    it('still sends the save on the usual debounce', async () => {
      renderEditable(true);
      startAndEdit();

      await advance(AUTOSAVE_DEBOUNCE_MS - 1);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      await advance(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    it('does not push back a pending save when a cell gains focus', async () => {
      const { rerender } = renderEditable(false);
      startAndEdit();

      await advance(AUTOSAVE_DEBOUNCE_MS - 500);
      rerender({ editing: true });
      await advance(500);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    it('holds a response that lands mid-edit and adopts it once editing ends', async () => {
      const { rerender } = renderEditable(false);
      startAndEdit(80);
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // The lifter taps a cell before the reply arrives.
      rerender({ editing: true });
      const localBefore = getStore().session;
      await resolveSave(serverCopy({ '101': 501, '102': 502 }));

      expect(getStore().session).toBe(localBefore);
      expect(getStore().hasUnsavedChanges).toBe(true);

      rerender({ editing: false });
      await advance(0);
      const sets = getStore().session!.exercises[0].sets;
      expect(sets.map((set) => set.id)).toEqual([501, 502]);
      expect(sets[0].weight).toBe(80);
      expect(getStore().hasUnsavedChanges).toBe(false);
      // Adopting a clean echo leaves nothing for another save.
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    it('keeps edits made while the response was held and sends them with the server ids', async () => {
      const { rerender } = renderEditable(false);
      act(() => {
        getStore().startWorkout(makeSession());
        getStore().addSetToExercise('ex-uuid-1');
      });
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(sentSetIds(0)).toEqual([101, 102, undefined]);

      rerender({ editing: true });
      await resolveSave(serverCopy({ '-1': 103 }));
      act(() => {
        getStore().updateSetField('-1', { reps: 12 });
      });

      rerender({ editing: false });
      await advance(0);
      const sets = getStore().session!.exercises[0].sets;
      expect(sets.map((set) => set.id)).toEqual([101, 102, 103]);
      expect(sets[2].reps).toBe(12);
      expect(getStore().hasUnsavedChanges).toBe(true);

      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(sentSetIds(1)).toEqual([101, 102, 103]);
      const resent = mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets!;
      expect(resent[2]!.reps).toBe(12);
    });

    it('adopts a held response before any other save builds its payload', async () => {
      const { rerender } = renderEditable(false);
      act(() => {
        getStore().startWorkout(makeSession());
        getStore().addSetToExercise('ex-uuid-1');
      });
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      rerender({ editing: true });
      await resolveSave(serverCopy({ '-1': 103 }));
      expect(getStore().session!.exercises[0].sets[2].id).toBe(-1);

      // e.g. the watch logs a set while the phone still has a cell focused.
      act(() => {
        getStore().completeSet('101');
      });
      await act(async () => {
        await saveActiveWorkoutSession(queryClient);
      });

      expect(sentSetIds(1)).toEqual([101, 102, 103]);
    });

    it('takes in a held response on flush, even mid-edit', async () => {
      const { result, rerender } = renderEditable(false);
      startAndEdit(80);
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      rerender({ editing: true });
      await resolveSave(serverCopy({ '101': 501, '102': 502 }));

      await act(async () => {
        await result.current.flush();
      });

      expect(
        getStore().session!.exercises[0].sets.map((set) => set.id)
      ).toEqual([501, 502]);
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    it('saves again on flush when a held reply leaves a set start unsent (#2840)', async () => {
      const { result } = renderEditable(true);
      act(() => {
        getStore().startWorkout(makeSession());
        getStore().startSet('101', SET_START_MS);
      });
      mockUpdateWorkout.mockImplementation(async (_id, body) =>
        storingEcho(body)
      );

      let ok = false;
      await act(async () => {
        ok = await result.current.flush();
      });

      expect(ok).toBe(true);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(sentStart(1)).toBe(new Date(SET_START_MS).toISOString());
      expect(getStore().hasUnsavedChanges).toBe(false);
    });

    it('sends a start a held reply left unsent once editing ends (#2840)', async () => {
      const { rerender } = renderEditable(false);
      act(() => {
        getStore().startWorkout(makeSession());
        getStore().startSet('101', SET_START_MS);
      });
      mockUpdateWorkout.mockImplementation(async (_id, body) =>
        storingEcho(body)
      );
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      rerender({ editing: true });
      await resolveSave(storingEcho(mockUpdateWorkout.mock.calls[0]![1]));
      expect(getStore().hasUnsavedChanges).toBe(true);

      rerender({ editing: false });
      await advance(0);
      await advance(0);

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(sentStart(1)).toBe(new Date(SET_START_MS).toISOString());
      expect(getStore().hasUnsavedChanges).toBe(false);
    });

    it('waits for the keyboard to finish closing before adopting', async () => {
      const { rerender } = renderEditable(false);
      startAndEdit(80);
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      rerender({ editing: true });
      await resolveSave(serverCopy({ '101': 501, '102': 502 }));

      // Log dismisses the keyboard as it ends editing: still closing.
      mockKeyboardVisible.mockReturnValue(true);
      mockAddKeyboardListener.mockClear();
      rerender({ editing: false });
      await advance(0);
      expect(getStore().session!.exercises[0].sets[0].id).toBe(101);

      const didHide = mockAddKeyboardListener.mock.calls.find(
        ([event]) => event === 'keyboardDidHide'
      );
      expect(didHide).toBeDefined();
      act(() => {
        didHide![1]({
          height: 0,
          duration: 0,
          timestamp: 0,
          target: -1,
          type: 'default',
          appearance: 'light',
        });
      });
      expect(getStore().session!.exercises[0].sets[0].id).toBe(501);
    });

    describe('when the app leaves the foreground', () => {
      let appStateListeners: ((state: string) => void)[];
      // The jest preset's AppState mock: a spy over it would restore it to
      // an empty implementation, so its own implementation is swapped back.
      const mockAddEventListener = AppState.addEventListener as jest.Mock;
      const defaultAddEventListener =
        mockAddEventListener.getMockImplementation();
      beforeEach(() => {
        appStateListeners = [];
        mockAddEventListener.mockImplementation(
          (_: string, handler: (state: string) => void) => {
            appStateListeners.push(handler);
            return { remove: jest.fn() } as unknown as NativeEventSubscription;
          }
        );
      });

      afterEach(() => {
        mockAddEventListener.mockImplementation(defaultAddEventListener);
      });

      // The held response lives only in memory; an app killed in the
      // background must come back with the server's ids in the store.
      it('takes in a held response mid-edit', async () => {
        const { rerender } = renderEditable(false);
        startAndEdit(80);
        const resolveSave = deferNextSave();
        await advance(AUTOSAVE_DEBOUNCE_MS);
        rerender({ editing: true });
        await resolveSave(serverCopy({ '101': 501, '102': 502 }));
        expect(getStore().session!.exercises[0].sets[0].id).toBe(101);

        act(() => {
          for (const listener of appStateListeners) listener('background');
        });

        expect(
          getStore().session!.exercises[0].sets.map((set) => set.id)
        ).toEqual([501, 502]);
        expect(getStore().hasUnsavedChanges).toBe(false);
      });

      // iOS reports inactive (app switcher, a call) before background, and a
      // swipe from the app switcher can kill the app without reaching it.
      it.each(['inactive', 'background'])(
        'does not hold a response that lands while the app is %s',
        async (appState) => {
          const { rerender } = renderEditable(false);
          startAndEdit(80);
          const resolveSave = deferNextSave();
          await advance(AUTOSAVE_DEBOUNCE_MS);
          rerender({ editing: true });
          setAppState(appState);
          await resolveSave(serverCopy({ '101': 501, '102': 502 }));

          expect(
            getStore().session!.exercises[0].sets.map((set) => set.id)
          ).toEqual([501, 502]);
          expect(getStore().hasUnsavedChanges).toBe(false);
        }
      );
    });

    it('drops a held response once its live run has been replaced', async () => {
      const { rerender } = renderEditable(false);
      startAndEdit(80);
      const resolveSave = deferNextSave();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      rerender({ editing: true });
      await resolveSave(serverCopy({ '101': 501, '102': 502 }));

      // Discarded and started again from the same diary session.
      await advance(1_000);
      act(() => {
        getStore().clearWorkout({ discarded: true });
        getStore().startWorkout(makeSession());
      });
      const restarted = getStore().session;

      rerender({ editing: false });
      await advance(0);
      expect(getStore().session).toBe(restarted);
      expect(getStore().session!.exercises[0].sets[0].id).toBe(101);
    });
  });

  describe('failures', () => {
    it('fails silently in the background: store stays dirty, no toast, error logged', async () => {
      renderAutosave();
      mockUpdateWorkout.mockRejectedValue(new Error('network down'));
      startAndEdit();
      await advance(AUTOSAVE_DEBOUNCE_MS);

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(mockToastShow).not.toHaveBeenCalled();
      expect(mockAddLog).toHaveBeenCalledWith(
        'Active workout autosave failed',
        'ERROR',
        [
          'sessionId: session-1',
          'session source: sparky',
          'status: unknown',
          'server response: network down',
        ]
      );
    });

    it('toasts once per failure streak at flush, and recovers on success', async () => {
      const { result } = renderAutosave();
      mockUpdateWorkout.mockRejectedValue(new Error('network down'));
      startAndEdit();

      let ok = true;
      await act(async () => {
        ok = await result.current.flush();
      });
      expect(ok).toBe(false);
      expect(mockToastShow).toHaveBeenCalledTimes(1);
      expect(mockInvalidate).not.toHaveBeenCalled();

      // Second failing flush in the same streak stays silent.
      await act(async () => {
        ok = await result.current.flush();
      });
      expect(ok).toBe(false);
      expect(mockToastShow).toHaveBeenCalledTimes(1);

      // Recovery: a successful flush saves, invalidates, and re-arms the toast.
      mockUpdateWorkout.mockImplementation(async () => getStore().session!);
      await act(async () => {
        ok = await result.current.flush();
      });
      expect(ok).toBe(true);
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(mockInvalidate).toHaveBeenCalledTimes(1);
      expect(mockToastShow).toHaveBeenCalledTimes(1);
    });

    it('says the workout is saved on the phone, not that it failed, when the server cannot be reached', async () => {
      const { result } = renderAutosave();
      mockUpdateWorkout.mockRejectedValue(
        new TypeError('Network request failed')
      );
      startAndEdit();

      await act(async () => {
        await result.current.flush();
      });

      expect(mockToastShow).toHaveBeenCalledTimes(1);
      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'info',
          text1: 'Saved on this phone',
        })
      );
    });

    it('treats an Android plain-Error network failure the same way', async () => {
      const { result } = renderAutosave();
      mockUpdateWorkout.mockRejectedValue(
        new Error('fetch failed: java.net.UnknownHostException')
      );
      startAndEdit();

      await act(async () => {
        await result.current.flush();
      });

      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'info' })
      );
    });

    it('logs ApiError status and exact body for workout plan conflicts', async () => {
      renderAutosave();
      const body = JSON.stringify({
        message:
          'Nested exercise editing is only supported for manual, sparky, or workout plan sessions.',
      });
      mockUpdateWorkout.mockRejectedValue(
        new ApiError('Request failed', 409, body)
      );
      startAndEdit();
      await advance(AUTOSAVE_DEBOUNCE_MS);

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(mockAddLog).toHaveBeenCalledWith(
        'Active workout autosave failed',
        'ERROR',
        [
          'sessionId: session-1',
          'session source: sparky',
          'status: 409',
          `server response: ${body}`,
        ]
      );
    });

    it('logs the session captured before the request when the store changes mid-flight', async () => {
      renderAutosave();
      const planSession = { ...makeSession(), source: 'Workout Plan' };
      act(() => {
        getStore().startWorkout(planSession);
        getStore().updateSetField('101', { weight: 80 });
      });

      let rejectRequest!: (error: Error) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectRequest = reject;
          })
      );
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // The user ends the workout while the save is in flight.
      act(() => {
        getStore().clearWorkout();
      });

      await act(async () => {
        rejectRequest(new Error('network down'));
      });

      expect(mockAddLog).toHaveBeenCalledWith(
        'Active workout autosave failed',
        'ERROR',
        [
          'sessionId: session-1',
          'session source: Workout Plan',
          'status: unknown',
          'server response: network down',
        ]
      );
    });
  });

  describe('flush', () => {
    it('invalidates date caches only after a background save actually landed', async () => {
      const { result } = renderAutosave();
      startAndEdit();
      await advance(AUTOSAVE_DEBOUNCE_MS);
      expect(mockInvalidate).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.flush();
      });
      expect(mockInvalidate).toHaveBeenCalledTimes(1);
      expect(mockInvalidate).toHaveBeenCalledWith(queryClient, '2026-03-20');

      // A second flush with nothing new saved does not invalidate again.
      await act(async () => {
        await result.current.flush();
      });
      expect(mockInvalidate).toHaveBeenCalledTimes(1);
    });

    it('cancels the pending debounce timer and saves immediately', async () => {
      const { result } = renderAutosave();
      startAndEdit();

      await act(async () => {
        await result.current.flush();
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().hasUnsavedChanges).toBe(false);

      // The debounce timer was cleared — no second save fires later.
      await advance(AUTOSAVE_DEBOUNCE_MS * 2);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    });

    it('resolves true without saving when the session is clean', async () => {
      const { result } = renderAutosave();
      act(() => {
        getStore().startWorkout(makeSession());
      });

      let ok = false;
      await act(async () => {
        ok = await result.current.flush();
      });
      expect(ok).toBe(true);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockInvalidate).not.toHaveBeenCalled();
    });

    it('flushes a Workout Plan session with a completed set and clears dirty state', async () => {
      const { result } = renderAutosave();
      const planSession = { ...makeSession(), source: 'Workout Plan' };
      act(() => {
        getStore().startWorkout(planSession);
        getStore().completeActiveSet();
      });

      // The beforeEach echo mock is the successful server response.
      let ok = false;
      await act(async () => {
        ok = await result.current.flush();
      });

      expect(ok).toBe(true);
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(mockUpdateWorkout).toHaveBeenCalledWith(
        'session-1',
        expect.objectContaining({
          exercises: [
            expect.objectContaining({
              sets: [
                expect.objectContaining({
                  reps: 10,
                  weight: 60,
                  completed_at: expect.any(String),
                }),
                expect.anything(),
              ],
            }),
          ],
        })
      );
    });

    it('sends a start the first reply left unsent before reporting success (#2840)', async () => {
      const { result } = renderAutosave();
      act(() => {
        getStore().startWorkout(makeSession());
        getStore().startSet('101', SET_START_MS);
      });
      mockUpdateWorkout.mockImplementation(async (_id, body) =>
        storingEcho(body)
      );

      let ok = false;
      await act(async () => {
        ok = await result.current.flush();
      });

      expect(ok).toBe(true);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(sentStart(0)).toBeUndefined();
      expect(sentStart(1)).toBe(new Date(SET_START_MS).toISOString());
      expect(getStore().hasUnsavedChanges).toBe(false);
    });
  });

  describe('saveActiveWorkoutSession', () => {
    it("returns 'clean' when there is nothing to save", async () => {
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'clean'
      );
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    });

    it("skips sessions with no exercises and reports 'clean'", async () => {
      act(() => {
        getStore().startWorkout(makeSession());
      });
      useActiveWorkoutStore.setState({
        session: { ...makeSession(), exercises: [] },
        hasUnsavedChanges: true,
      });

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'clean'
      );
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(mockAddLog).toHaveBeenCalledWith(
        'Active workout autosave skipped: session has no exercises',
        'WARNING'
      );
    });

    it('never overlaps two saves, even from different callers', async () => {
      startAndEdit(80);
      let resolveFirst!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      );

      // e.g. the autosave hook and the watch bridge's per-set flush.
      const first = saveActiveWorkoutSession(queryClient);
      const second = saveActiveWorkoutSession(queryClient);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const echo = getStore().session!;

      // An edit lands while the first request is in flight.
      act(() => {
        getStore().updateSetField('101', { weight: 90 });
      });

      await act(async () => {
        resolveFirst(echo);
        await jest.advanceTimersByTimeAsync(0);
      });
      await expect(first).resolves.toBe('saved');
      await expect(second).resolves.toBe('saved');

      // The queued save ran after the first response and sent the fresh state.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      const sent = mockUpdateWorkout.mock.calls[1]![1].exercises![0]!;
      expect(sent.sets![0]!.weight).toBe(90);
    });

    it('captures the revision and entry-id order at send time and hands them to applyServerSession', async () => {
      startAndEdit();
      const revisionAtSend = getStore().sessionRevision;
      const original = getStore().applyServerSession;
      const spy = jest.fn(original);
      useActiveWorkoutStore.setState({ applyServerSession: spy });
      try {
        await saveActiveWorkoutSession(queryClient);
        expect(spy).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'session-1' }),
          revisionAtSend,
          ['ex-uuid-1'],
          [['101', '102']]
        );
      } finally {
        useActiveWorkoutStore.setState({ applyServerSession: original });
      }
    });
  });

  describe('flushActiveWorkoutBeforeClear', () => {
    it('saves, invalidates the entry date, and resolves true', async () => {
      startAndEdit();
      await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
        true
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockInvalidate).toHaveBeenCalledWith(queryClient, '2026-03-20');
    });

    it('resolves false on failure without invalidating', async () => {
      mockUpdateWorkout.mockRejectedValue(new Error('network down'));
      startAndEdit();
      await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
        false
      );
      expect(mockInvalidate).not.toHaveBeenCalled();
      expect(getStore().hasUnsavedChanges).toBe(true);
    });
  });
  describe('a workout that exists only on this phone (#1983)', () => {
    const pending = {
      entryDate: '2026-11-16',
      workoutPresetId: 7,
      workoutPlanAssignmentId: null,
    };

    function startPending() {
      act(() => {
        getStore().startWorkout(makeSession(), { pendingCreate: pending });
      });
    }

    it('creates it with its own id, then sends the sets as they stand', async () => {
      mockCreateWorkout.mockResolvedValue(makeSession());
      startPending();

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );

      expect(mockCreateWorkout).toHaveBeenCalledWith(
        expect.objectContaining({
          id: makeSession().id,
          entry_date: '2026-11-16',
          source: 'sparky',
          workout_preset_id: 7,
        })
      );
      // The create's answer may be an older stored copy; an update follows.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().pendingCreate).toBeNull();
      expect(getStore().createAttempted).toBe(true);
      expect(getStore().hasUnsavedChanges).toBe(false);
    });

    it('stays waiting to be created while the server cannot be reached', async () => {
      mockCreateWorkout.mockRejectedValue(
        new TypeError('Network request failed')
      );
      startPending();

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      expect(getStore().pendingCreate).toEqual(pending);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
    });
  });

  describe('a workout the server had, changed while it was away', () => {
    it('remembers the revision last seen and presents it once back', async () => {
      startAndEdit();
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 4 },
      });
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );

      await saveActiveWorkoutSession(queryClient);
      expect(getStore().offlineBaseRevision).toBe(4);

      await saveActiveWorkoutSession(queryClient);
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 4,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
    });

    it("presents the revision just read when it resends the phone's own save", async () => {
      startAndEdit();
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 4 },
      });
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await saveActiveWorkoutSession(queryClient);
      expect(getStore().offlineBaseRevision).toBe(4);

      // The server saw that save with its answer lost: the copy it holds is
      // the phone's own, now at revision 9.
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValue({
        ...getStore().session!,
        revision: 9,
      });
      mockUpdateWorkout.mockImplementationOnce(async () => getStore().session!);

      await saveActiveWorkoutSession(queryClient);

      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 9,
      });
    });

    it('takes the server copy when a save after a restart finds its own lost save there (#4070)', async () => {
      startAndEdit();
      // After a restart there is no record of the earlier send whose answer
      // was lost; the server holds exactly what the phone is sending.
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 4 },
        offlineBaseRevision: 4,
        pendingAutosaveAttempts: [],
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValue({
        ...getStore().session!,
        revision: 5,
      });

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().session!.revision).toBe(5);
      expect(getStore().hasUnsavedChanges).toBe(false);

      // The next save builds on the adopted revision, so it is not refused again.
      act(() => {
        getStore().updateSetField('101', { weight: 90 });
      });
      mockUpdateWorkout.mockImplementationOnce(async () => ({
        ...getStore().session!,
        revision: 6,
      }));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        activity_details: [
          expect.objectContaining({
            detail_data: expect.objectContaining({ base_revision: 5 }),
          }),
        ],
      });
    });

    it('does not adopt the server copy after a restart when it differs from the save (#4070)', async () => {
      startAndEdit();
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 4 },
        offlineBaseRevision: 4,
        pendingAutosaveAttempts: [],
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValue({
        ...getStore().session!,
        revision: 5,
        exercises: [],
      });

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(4);
    });

    it('keeps the edits on the phone when the workout really changed elsewhere', async () => {
      startAndEdit();
      useActiveWorkoutStore.setState({ offlineBaseRevision: 4 });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValue({
        ...makeSession(),
        exercises: [],
      });

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(4);
    });

    it('preserves prior timed-out autosave recovery across runSerializedActiveWorkoutSave and a watch 409 when no other client edited', async () => {
      startAndEdit(85);
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 8 },
      });
      // First ordinary autosave commits revision 9 on the server but times out.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().offlineBaseRevision).toBe(8);

      // A serialized watch save runs and records a 409 conflict at base revision 8.
      await runSerializedActiveWorkoutSave(async () => {
        const live = getStore();
        recordWatchSaveConflict(
          live.sessionId!,
          live.runId ?? live.startedAt,
          8
        );
      });

      // Next ordinary autosave gets 409 at rev 8, reads back its own exact rev 9 write,
      // and retries at revision 9 without losing recovery proof.
      const committedRev9 = {
        ...getStore().session!,
        revision: 9,
      };
      const savedRev10 = {
        ...getStore().session!,
        revision: 10,
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev10);
      mockGetWorkout.mockResolvedValueOnce(committedRev9);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 8,
      });
      expect(mockUpdateWorkout.mock.calls[2]![1]).toMatchObject({
        revision: 9,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().hasUnsavedChanges).toBe(false);
    });

    it('rejects auto-rebase after a watch 409 when a remote RPE edit or extra revision landed', async () => {
      startAndEdit(85);
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 8 },
      });
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await saveActiveWorkoutSession(queryClient);
      expect(getStore().offlineBaseRevision).toBe(8);

      await runSerializedActiveWorkoutSave(async () => {
        const live = getStore();
        recordWatchSaveConflict(
          live.sessionId!,
          live.runId ?? live.startedAt,
          8
        );
      });

      // Case 1: remote RPE change at revision 9 (not compared by serverSessionMatchesSent).
      const remoteRpeRev9 = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === 101 ? { ...s, rpe: 9 } : s)),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(remoteRpeRev9);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(8);

      // Case 2: extra revision bump (rev 10 instead of single-step rev 9).
      const extraBumpRev10 = {
        ...getStore().session!,
        revision: 10,
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(extraBumpRev10);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(getStore().offlineBaseRevision).toBe(8);

      // Case 3: remote duration_minutes-only change at revision 9.
      const remoteDurationRev9 = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          duration_minutes: 35,
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(remoteDurationRev9);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(4);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('does not record a 409-rejected PUT when recovery getWorkout fails with a network error', async () => {
      startAndEdit(85);
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 8 },
      });
      // First timed-out save sends weight=85 from rev 8.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      // User makes a second edit (weight=95); guarded PUT gets 409 (definitively rejected)
      // and recovery getWorkout fails with a network error.
      act(() => {
        getStore().updateSetField('101', { weight: 95 });
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      // If another client wrote weight=95 at rev 9, the 409-rejected PUT must NOT have been
      // recorded as an unacknowledged commit of weight=95.
      const remoteWeight95Rev9 = {
        ...getStore().session!,
        revision: 9,
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(remoteWeight95Rev9);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(3);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('recovers cleanly when the watch-conflict retry PUT commits rev 10 and also times out', async () => {
      startAndEdit(85);
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 8 },
      });
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await saveActiveWorkoutSession(queryClient);

      await runSerializedActiveWorkoutSave(async () => {
        const live = getStore();
        recordWatchSaveConflict(
          live.sessionId!,
          live.runId ?? live.startedAt,
          8
        );
      });

      const committedRev9 = { ...getStore().session!, revision: 9 };
      // User adds a new edit (weight=90); recovery verifies rev 9, advances baseline to 9,
      // and retries at rev 9 -> commits rev 10 on server, then times out!
      act(() => {
        getStore().updateSetField('101', { weight: 90 });
      });
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockRejectedValueOnce(new TypeError('Network request failed'));
      mockGetWorkout.mockResolvedValueOnce(committedRev9);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().offlineBaseRevision).toBe(9);

      // Next autosave presents rev 9 -> 409 -> verifies rev 10 (9 + 1) matches retry body + mutation receipt -> retries at rev 10!
      const retryDetails = mockUpdateWorkout.mock.calls.at(-1)![1]
        .activity_details as PresetSessionResponse['activity_details'];
      const committedRev10 = {
        ...getStore().session!,
        revision: 10,
        activity_details: retryDetails,
      };
      const savedRev11 = { ...getStore().session!, revision: 11 };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev11);
      mockGetWorkout.mockResolvedValueOnce(committedRev10);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-2)![1]).toMatchObject({
        revision: 9,
      });
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 10,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().hasUnsavedChanges).toBe(false);
    });

    it('keeps offlineBaseRevision pinned at result.revision while deferred post-stamp edits remain dirty or held', async () => {
      startAndEdit(80);
      const startedAt = getStore().startedAt;
      useActiveWorkoutStore.setState({
        session: {
          ...getStore().session!,
          revision: 9,
          finished_at: '2026-12-09T09:25:00.000Z',
        },
        offlineBaseRevision: 9,
        pendingWatchPostStampFinish: {
          sessionId: 'session-1',
          startedAt,
          finishedAt: '2026-12-09T09:25:00.000Z',
        },
      });

      let resolveFirst!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolveFirst = resolve;
          })
      );
      const firstSave = saveActiveWorkoutSession(queryClient);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });

      // Second phone edit lands while the first post-stamp autosave (rev 9 -> 10) is in flight.
      act(() => {
        getStore().updateSetField('102', { reps: 12 });
      });
      const rev10Reply = {
        ...getStore().session!,
        revision: 10,
        finished_at: '2026-12-09T09:25:00.000Z',
      };
      await act(async () => {
        resolveFirst(rev10Reply);
        await jest.advanceTimersByTimeAsync(0);
      });
      await expect(firstSave).resolves.toBe('saved');

      // Store is still dirty -> offlineBaseRevision stays pinned at 10, not cleared to null.
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(10);

      // Remote rename at rev 11 causes the follow-up autosave to get 409 instead of overwriting.
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 10,
      });
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(10);
    });

    it('advances offlineBaseRevision when setWorkoutDurationMinutes changes startedAt mid-PUT while rejecting cleared/restarted runs', async () => {
      startAndEdit(80);
      const initialStartedAt = getStore().startedAt!;
      const initialRunId = getStore().runId;
      useActiveWorkoutStore.setState({
        session: {
          ...getStore().session!,
          revision: 9,
          finished_at: '2026-12-09T09:25:00.000Z',
        },
        completedSetIds: { '101': initialStartedAt + 45 * 60_000 },
        offlineBaseRevision: 9,
        pendingWatchPostStampFinish: {
          sessionId: 'session-1',
          runId: initialRunId,
          startedAt: initialStartedAt,
          finishedAt: '2026-12-09T09:25:00.000Z',
        },
      });

      let resolveFirst!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolveFirst = resolve;
          })
      );
      const firstSave = saveActiveWorkoutSession(queryClient);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });

      // User adjusts workout duration mid-PUT -> startedAt changes, runId stays immutable.
      act(() => {
        getStore().setWorkoutDurationMinutes(30);
      });
      expect(getStore().startedAt).not.toBe(initialStartedAt);
      expect(getStore().runId).toBe(initialRunId);

      const rev10Reply = {
        ...getStore().session!,
        revision: 10,
        finished_at: '2026-12-09T09:25:00.000Z',
      };
      await act(async () => {
        resolveFirst(rev10Reply);
        await jest.advanceTimersByTimeAsync(0);
      });
      await expect(firstSave).resolves.toBe('saved');

      // Same run advanced offlineBaseRevision to 10 so the duration edit saves cleanly at rev 10.
      expect(getStore().offlineBaseRevision).toBe(10);
      const rev11Reply = {
        ...getStore().session!,
        revision: 11,
        finished_at: '2026-12-09T09:25:00.000Z',
      };
      mockUpdateWorkout.mockResolvedValueOnce(rev11Reply);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 10,
      });

      // Now verify a cleared and restarted run (new runId) rejects a stale
      // in-flight response even when both runs are at sessionRevision === 1.
      startAndEdit(85);
      useActiveWorkoutStore.setState({
        session: { ...getStore().session!, revision: 12 },
        offlineBaseRevision: 12,
      });
      let resolveStale!: (session: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            resolveStale = resolve;
          })
      );
      const staleSave = saveActiveWorkoutSession(queryClient);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout({ ...makeSession(), revision: 20 });
        getStore().updateSetField('101', { weight: 99 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 20 });
      });
      expect(getStore().sessionRevision).toBe(1);
      await act(async () => {
        resolveStale({ ...makeSession(), revision: 13 });
        await jest.advanceTimersByTimeAsync(0);
      });
      await expect(staleSave).resolves.toBe('saved');
      expect(getStore().offlineBaseRevision).toBe(20);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(99);
    });

    it('reuses server-assigned set IDs proved by a recovered timed-out save before retrying while omitting IDs for newer sets', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 12, weight: 80 });
      });

      // Timed-out autosave creates set 301 on the server at revision 9.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().offlineBaseRevision).toBe(8);

      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      // User adds another set (-2) and edits set -1 after the timed-out save.
      act(() => {
        getStore().updateSetField('-1', { reps: 15 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-2', { reps: 10, weight: 75 });
      });

      const serverRev10Saved: PresetSessionResponse = {
        ...getStore().session!,
        revision: 10,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) =>
            s.id === -1
              ? { ...s, id: 301 }
              : s.id === -2
                ? { ...s, id: 302 }
                : s
          ),
        })),
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(serverRev10Saved);
      mockGetWorkout.mockResolvedValueOnce(serverRev9WithSet301);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      const retrySets =
        mockUpdateWorkout.mock.calls.at(-1)![1].exercises![0]!.sets!;
      expect(retrySets.map((s) => s.id)).toEqual([101, 102, 301, undefined]);
      expect(retrySets[2]!.reps).toBe(15);
      expect(retrySets[3]!.weight).toBe(75);
      expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual([
        101, 102, 301, 302,
      ]);
    });

    it('does not assign a deleted temp set server ID to a replacement set during recovery', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 12, weight: 80 });
      });

      // Timed-out autosave creates set 301 on the server for temp set -1 at rev 9.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      // User deletes temp set -1 and adds a replacement set (receives monotonic temp id -2).
      act(() => {
        getStore().deleteSet('-1');
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-2', { reps: 6, weight: 95 });
      });

      const serverRev10Replacement: PresetSessionResponse = {
        ...getStore().session!,
        revision: 10,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -2 ? { ...s, id: 305 } : s)),
        })),
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(serverRev10Replacement);
      mockGetWorkout.mockResolvedValueOnce(serverRev9WithSet301);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      const retrySets =
        mockUpdateWorkout.mock.calls.at(-1)![1].exercises![0]!.sets!;
      expect(retrySets.map((s) => s.id)).toEqual([101, 102, undefined]);
      expect(retrySets[2]!.weight).toBe(95);
      expect(retrySets[2]!.reps).toBe(6);
    });

    it('retains verified server set IDs for surviving sets after an immediate recovery retry fails', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 12, weight: 80 });
      });

      // Timed-out autosave creates set 301 on the server at revision 9.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      // Edit surviving temp set -1 and add a brand-new temp set -2.
      act(() => {
        getStore().updateSetField('-1', { reps: 14 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-2', { reps: 8, weight: 70 });
      });

      // Capture every AsyncStorage snapshot written during recovery so we prove
      // the very first snapshot carrying offlineBaseRevision: 9 already includes 301.
      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();
      const writtenSnapshots: string[] = [];
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          writtenSnapshots.push(value);
        }
        return previousSetItem?.(key, value);
      });

      // Recovery verifies rev 9, adopts verified set ID 301 atomically with
      // offlineBaseRevision=9, and the immediate retry fails without committing.
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockRejectedValueOnce(new TypeError('Network request failed'));
      mockGetWorkout.mockResolvedValueOnce(serverRev9WithSet301);

      try {
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(getStore().offlineBaseRevision).toBe(9);
        expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual(
          [101, 102, 301, -2]
        );

        await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
        const firstRev9Snapshot = writtenSnapshots.find((snap) =>
          snap.includes('"offlineBaseRevision":9')
        );
        expect(firstRev9Snapshot).toBeDefined();
        expect(firstRev9Snapshot).toContain('"id":301');
        expect(firstRev9Snapshot).toContain('"id":-2');
      } finally {
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }

      // Simulate an app restart from persisted AsyncStorage before the next autosave.
      const savedSnapshot = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(savedSnapshot).toContain('"offlineBaseRevision":9');
      expect(savedSnapshot).toContain('"id":301');
      expect(savedSnapshot).toContain('"id":-2');
      await act(async () => {
        useActiveWorkoutStore.setState({
          sessionId: null,
          runId: null,
          session: null,
          offlineBaseRevision: null,
          hasUnsavedChanges: false,
        });
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          savedSnapshot!
        );
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual([
        101, 102, 301, -2,
      ]);

      // Next autosave goes straight to PUT at rev 9 (no 409 recovery) and still reuses set ID 301 while keeping -2 unmapped.
      const serverRev10Saved: PresetSessionResponse = {
        ...getStore().session!,
        revision: 10,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -2 ? { ...s, id: 302 } : s)),
        })),
      };
      mockUpdateWorkout.mockResolvedValueOnce(serverRev10Saved);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      const finalPayload = mockUpdateWorkout.mock.calls.at(-1)![1];
      expect(finalPayload.revision).toBe(9);
      expect(finalPayload.exercises![0]!.sets!.map((s) => s.id)).toEqual([
        101,
        102,
        301,
        undefined,
      ]);
      expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual([
        101, 102, 301, 302,
      ]);
    });

    it('rejects recovery as a conflict when an explicitly sent set ID was replaced on the server', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 12, weight: 80 });
      });

      // Timed-out autosave creates set 301 on the server at revision 9.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      // Recovery adopts set 301 and sends a retry PUT explicitly carrying id: 301 at rev 9, which times out.
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockRejectedValueOnce(new TypeError('Network request failed'));
      mockGetWorkout.mockResolvedValueOnce(serverRev9WithSet301);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().offlineBaseRevision).toBe(9);

      // Another client deleted row 301 and inserted an identical set with ID 399 at rev 10.
      const remoteReplacedSetRev10: PresetSessionResponse = {
        ...serverRev9WithSet301,
        revision: 10,
        exercises: serverRev9WithSet301.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === 301 ? { ...s, id: 399 } : s)),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(remoteReplacedSetRev10);

      // Must reject recovery instead of sending stale set ID 301 against rev 10.
      const callsBefore = mockUpdateWorkout.mock.calls.length;
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(callsBefore + 1);
      expect(getStore().offlineBaseRevision).toBe(9);
    });

    it('persists guarded PUT write evidence before sending so deferred post-stamp edits recover after an app restart', async () => {
      const stampIso = '2026-12-09T09:25:00.000Z';
      act(() => {
        getStore().startWorkout({
          ...makeSession(),
          revision: 9,
          finished_at: stampIso,
        });
        getStore().updateSetField('101', { weight: 85 });
      });
      const liveRunId = getStore().runId;
      const liveStartedAt = getStore().startedAt;
      useActiveWorkoutStore.setState({
        offlineBaseRevision: 9,
        pendingWatchPostStampFinish: {
          sessionId: 'session-1',
          runId: liveRunId,
          startedAt: liveStartedAt,
          finishedAt: stampIso,
        },
      });

      // Guarded PUT commits rev 10 on the server, then loses its response.
      // Check that write evidence was persisted to AsyncStorage BEFORE updateWorkout even rejected.
      let persistedBeforePut: string | null = null;
      mockUpdateWorkout.mockImplementationOnce(async () => {
        persistedBeforePut = await AsyncStorage.getItem(
          '@SparkyFitness/active-workout'
        );
        throw new TypeError('Network request failed');
      });
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(persistedBeforePut).toContain('"pendingAutosaveAttempts"');
      expect(persistedBeforePut).toContain('"baseRevision":9');

      // Simulate a full app restart: wipe in-memory store & unacknowledgedAutosaves, then rehydrate from disk.
      const snapshotBeforeRestart = persistedBeforePut!;
      await act(async () => {
        getStore().clearWorkout();
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          snapshotBeforeRestart
        );
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().offlineBaseRevision).toBe(9);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);

      const firstGuardedDetails = mockUpdateWorkout.mock.calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      const committedRev10: PresetSessionResponse = {
        ...getStore().session!,
        revision: 10,
        finished_at: stampIso,
        activity_details: firstGuardedDetails,
      };
      const savedRev11: PresetSessionResponse = {
        ...committedRev10,
        revision: 11,
      };

      // After restart, next guarded PUT hits 409 on rev 9 -> recovers using persisted write evidence and retries at rev 10.
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev11);
      mockGetWorkout.mockResolvedValueOnce(committedRev10);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 10,
      });
      expect(getStore().pendingAutosaveAttempts).toEqual([]);
    });

    it('atomically persists returned server set IDs alongside advanced offlineBaseRevision while editor adoption is held', async () => {
      const stampIso = '2026-12-09T09:25:00.000Z';
      act(() => {
        getStore().startWorkout({
          ...makeSession(),
          revision: 9,
          finished_at: stampIso,
        });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 10, weight: 75 });
      });
      const liveRunId = getStore().runId;
      const liveStartedAt = getStore().startedAt;
      useActiveWorkoutStore.setState({
        offlineBaseRevision: 9,
        pendingWatchPostStampFinish: {
          sessionId: 'session-1',
          runId: liveRunId,
          startedAt: liveStartedAt,
          finishedAt: stampIso,
        },
      });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();
      const writtenSnapshots: string[] = [];
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          writtenSnapshots.push(value);
        }
        return previousSetItem?.(key, value);
      });

      // Server returns rev 10 with new set ID 302 AND a different server weight (999)
      // so we can confirm server value adoption stayed deferred while ID 302 was adopted atomically.
      const serverRev10WithSet302: PresetSessionResponse = {
        ...getStore().session!,
        revision: 10,
        finished_at: stampIso,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) =>
            s.id === -1 ? { ...s, id: 302, weight: 999 } : s
          ),
        })),
      };

      const currentStateDescriptor = Object.getOwnPropertyDescriptor(
        AppState,
        'currentState'
      );
      Object.defineProperty(AppState, 'currentState', {
        get: () => 'active',
        configurable: true,
      });
      mockKeyboardVisible.mockReturnValue(false);

      const { rerender, unmount } = renderHook(
        ({ editing }: { editing: boolean }) =>
          useActiveWorkoutAutosave({ editing }),
        {
          initialProps: { editing: false },
          wrapper: createQueryWrapper(queryClient),
        }
      );
      try {
        // Trigger debounced save, then focus an editor field before the PUT resolves so adoption is held.
        let resolvePut!: (session: PresetSessionResponse) => void;
        mockUpdateWorkout.mockImplementationOnce(
          () =>
            new Promise<PresetSessionResponse>((resolve) => {
              resolvePut = resolve;
            })
        );
        act(() => {
          getStore().updateSetField('-1', { reps: 11 });
        });
        await act(async () => {
          await jest.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS);
        });
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        rerender({ editing: true });
        await act(async () => {
          resolvePut(serverRev10WithSet302);
          await jest.advanceTimersByTimeAsync(0);
        });
        await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

        // First snapshot carrying offlineBaseRevision: 10 already contains server ID 302.
        const firstRev10Snapshot = writtenSnapshots.find((snap) =>
          snap.includes('"offlineBaseRevision":10')
        );
        expect(firstRev10Snapshot).toBeDefined();
        expect(firstRev10Snapshot).toContain('"id":302');
        expect(firstRev10Snapshot).not.toContain('"id":-1');

        // Focused editor values stay deferred (local weight 75 preserved, not overwritten with 999).
        const currentSet = getStore().session!.exercises[0]!.sets[2]!;
        expect(currentSet.id).toBe(302);
        expect(currentSet.weight).toBe(75);
        expect(getStore().adoptedTempSetIds['-1']).toBe('302');

        // Leaving edit mode adopts the held response cleanly.
        rerender({ editing: false });
        await act(async () => {
          await jest.advanceTimersByTimeAsync(0);
        });
        expect(getStore().session!.exercises[0]!.sets[2]!.weight).toBe(999);
      } finally {
        unmount();
        mockKeyboardVisible.mockReturnValue(true);
        if (currentStateDescriptor != null) {
          Object.defineProperty(
            AppState,
            'currentState',
            currentStateDescriptor
          );
        }
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }
    });

    it('aborts a guarded PUT without sending if recovery evidence persistence fails or workout ownership changes while waiting', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().updateSetField('101', { weight: 88 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();

      // Case 1: AsyncStorage write fails -> abort without calling updateWorkout, drop unpersisted attempt.
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          throw new Error('disk full');
        }
        return previousSetItem?.(key, value);
      });
      try {
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(mockUpdateWorkout).not.toHaveBeenCalled();
        expect(getStore().pendingAutosaveAttempts).toEqual([]);
        expect(getStore().hasUnsavedChanges).toBe(true);
      } finally {
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }

      // Case 2: Workout is cleared & reopened while persistence is in flight -> abort stale PUT.
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      let releasePersist: (() => void) | undefined;
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (
          key === '@SparkyFitness/active-workout' &&
          value.includes('"pendingAutosaveAttempts"') &&
          value.includes('"baseRevision":8') &&
          releasePersist == null
        ) {
          await new Promise<void>((resolve) => {
            releasePersist = resolve;
          });
        }
        return previousSetItem?.(key, value);
      });
      try {
        const pendingSave = saveActiveWorkoutSession(queryClient);
        await act(async () => {
          await jest.advanceTimersByTimeAsync(0);
        });
        expect(releasePersist).toBeDefined();
        act(() => {
          getStore().clearWorkout();
          getStore().startWorkout({ ...makeSession(), revision: 20 });
        });
        releasePersist?.();
        await expect(pendingSave).resolves.toBe('clean');
        expect(mockUpdateWorkout).not.toHaveBeenCalled();
      } finally {
        releasePersist?.();
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }
    });

    it('preserves the watch-conflict single-step recovery restriction across app restarts', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().updateSetField('101', { weight: 82 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });
      const runKey = getStore().runId!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstGuardedDetails = mockUpdateWorkout.mock.calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      recordWatchSaveConflict('session-1', runKey, 8);
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const snapshot = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(snapshot).toContain('"watchSaveConflictBaseRevision":8');

      // Simulate restart: wipe in-memory conflict state, then rehydrate from AsyncStorage.
      await act(async () => {
        getStore().clearWorkout();
        await AsyncStorage.setItem('@SparkyFitness/active-workout', snapshot!);
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().watchSaveConflictBaseRevision).toBe(8);

      // Server copy at rev 11 (not baseRev + 1) matches payload values + receipt, but must be rejected as conflict.
      const multiStepRev11: PresetSessionResponse = {
        ...getStore().session!,
        revision: 11,
        activity_details: firstGuardedDetails,
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(multiStepRev11);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('atomically persists returned server set IDs and advances offlineBaseRevision for ordinary guarded saves while editor adoption is held', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 10, weight: 75 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) =>
            s.id === -1 ? { ...s, id: 301, weight: 888 } : s
          ),
        })),
      };

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();
      const writtenSnapshots: string[] = [];
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          writtenSnapshots.push(value);
        }
        return previousSetItem?.(key, value);
      });

      try {
        mockUpdateWorkout.mockResolvedValueOnce(serverRev9WithSet301);
        await expect(
          saveActiveWorkoutSession(queryClient, { holdAdoption: () => true })
        ).resolves.toBe('saved');
        await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

        // Guard advances to rev 9 atomically WITH set ID 301 persisted (never advancing guard while -1 remains).
        const firstAdvancedGuardSnapshot = writtenSnapshots.find((snap) =>
          snap.includes('"offlineBaseRevision":9')
        );
        expect(firstAdvancedGuardSnapshot).toBeDefined();
        expect(firstAdvancedGuardSnapshot).toContain('"id":301');
        expect(firstAdvancedGuardSnapshot).not.toContain('"id":-1');
        expect(getStore().session!.exercises[0]!.sets[2]!.id).toBe(301);
        expect(getStore().session!.exercises[0]!.sets[2]!.weight).toBe(75);
        expect(getStore().offlineBaseRevision).toBe(9);
        expect(getStore().pendingAutosaveAttempts).toEqual([]);

        // Once the editor releases and adoption runs cleanly, offlineBaseRevision clears to null.
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'clean'
        );
        expect(getStore().offlineBaseRevision).toBeNull();
      } finally {
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }
    });

    it('adopts verified server IDs onto surviving temp sets atomically with advancing offlineBaseRevision when set-list shape changes mid-PUT', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 10, weight: 75 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      let resolvePutStarted!: () => void;
      const putStartedDeferred = new Promise<void>((resolve) => {
        resolvePutStarted = resolve;
      });
      let releasePut!: (s: PresetSessionResponse) => void;
      let putReleased = false;
      const putDeferred = new Promise<PresetSessionResponse>((resolve) => {
        releasePut = (s) => {
          if (!putReleased) {
            putReleased = true;
            resolve(s);
          }
        };
      });
      mockUpdateWorkout.mockImplementationOnce(() => {
        resolvePutStarted();
        return putDeferred;
      });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();
      const writtenSnapshots: string[] = [];
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          writtenSnapshots.push(value);
        }
        return previousSetItem?.(key, value);
      });

      let savePromise: Promise<unknown> | null = null;
      try {
        savePromise = saveActiveWorkoutSession(queryClient);
        const startOutcome = await Promise.race([
          putStartedDeferred.then(() => 'started' as const),
          savePromise.then((outcome) => ({ settledBeforePut: outcome })),
        ]);
        expect(startOutcome).toBe('started');
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

        // Delete set 101 mid-PUT so applyServerSession skips grafting due to set-list shape change,
        // while temp set -1 survives and must receive server ID 301 atomically with guard advance to rev 9.
        act(() => {
          getStore().deleteSet('101');
        });
        expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual(
          [102, -1]
        );

        releasePut(serverRev9WithSet301);
        await expect(savePromise).resolves.toBe('saved');
        await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);

        const firstAdvancedGuardSnapshot = writtenSnapshots.find((snap) =>
          snap.includes('"offlineBaseRevision":9')
        );
        expect(firstAdvancedGuardSnapshot).toBeDefined();
        expect(firstAdvancedGuardSnapshot).toContain('"id":301');
        expect(firstAdvancedGuardSnapshot).not.toContain('"id":-1');
        expect(getStore().session!.exercises[0]!.sets.map((s) => s.id)).toEqual(
          [102, 301]
        );
        expect(getStore().offlineBaseRevision).toBe(9);
        expect(getStore().pendingAutosaveAttempts).toEqual([]);
      } finally {
        releasePut(serverRev9WithSet301);
        await savePromise?.catch(() => undefined);
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        }
      }
    });

    it('does not restore a replaced exercise watch alias during 409 lost-response recovery', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 10, weight: 75 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });

      // Timed-out guarded PUT committed -1 -> 301 on the server under the old exercise_id.
      const preSwapSnapshot = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstGuardedDetails = mockUpdateWorkout.mock.calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      const preSwapServerRev9: PresetSessionResponse = {
        ...preSwapSnapshot,
        revision: 9,
        activity_details: firstGuardedDetails,
        exercises: preSwapSnapshot.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      // Before recovery runs, user swaps ex-uuid-1 to a different strength exercise (keeping -1).
      act(() => {
        getStore().replaceExercise('ex-uuid-1', {
          id: 'ex-replacement',
          name: 'Incline Press',
          category: 'strength',
        } as Exercise);
      });

      const swappedServerRev10: PresetSessionResponse = {
        ...getStore().session!,
        revision: 10,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(swappedServerRev10);
      mockGetWorkout.mockResolvedValueOnce(preSwapServerRev9);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(getStore().session!.exercises[0]!.exercise_id).toBe(
        'ex-replacement'
      );
      expect(getStore().session!.exercises[0]!.sets[2]!.id).toBe(301);
      expect(getStore().adoptedTempSetIds['-1']).toBeUndefined();
      // Local render key survives for any focus hold / input started on the replacement exercise,
      // while the old exercise's watch alias stays invalid.
      expect(getStore().setRenderKeys['301']).toBe('-1');
      expect(resolveLiveSetId(getStore(), '-1')).toBeNull();
    });

    it('rejects a restored staged attempt when the server lacks its mutation-ID receipt even if another client added an identical blank set', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });

      // Phone stages a guarded PUT adding blank set -1 at rev 8 -> receives 409 because
      // another client independently added an identical blank set at rev 9 (no phone receipt).
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const sentGuardedBody = mockUpdateWorkout.mock.calls[0]![1];
      const sentDetails = sentGuardedBody.activity_details as {
        provider_name?: string;
        detail_type?: string;
        detail_data?: { mutation_id?: string; base_revision?: number };
      }[];
      const mutationId = sentDetails?.find(
        (d) =>
          d.provider_name === 'SparkyFitnessMobile' &&
          d.detail_type === 'autosave_mutation_receipt_raw_data'
      )?.detail_data?.mutation_id;
      expect(mutationId).toBeDefined();

      // Simulate an app crash BEFORE the 409 removal reached AsyncStorage: restore the staged
      // attempt from disk on restart, then user deletes their local blank set -1.
      const runKey = getStore().runId!;
      const stagedAttempt = {
        attemptId: mutationId!,
        mutationId: mutationId!,
        sessionId: 'session-1',
        runKey,
        baseRevision: 8,
        body: sentGuardedBody,
        sentEntryIds: ['ex-uuid-1'],
        sentSetIds: [['101', '102', '-1']],
        priorMeta: {
          notes: null,
          description: null,
          entry_date: '2026-03-20',
          finished_at: null,
          activity_details: [],
        },
      };
      const otherClientRev9WithIdenticalBlankSet: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        activity_details: [],
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      act(() => {
        useActiveWorkoutStore.setState({
          pendingAutosaveAttempts: [stagedAttempt],
          offlineBaseRevision: 8,
        });
        getStore().deleteSet('-1');
      });

      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(
        otherClientRev9WithIdenticalBlankSet
      );

      // Must reject as conflict instead of deleting the other client's blank set on retry.
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('reports local recovery-evidence persistence failure as a storage failure rather than offline server save', async () => {
      const { result } = renderHook(() => useActiveWorkoutAutosave(), {
        wrapper: createQueryWrapper(queryClient),
      });
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().updateSetField('101', { weight: 85 });
      });

      // Prior background offline network failure latches lastFailureWasServerAway = true.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().offlineBaseRevision).toBe(8);
      (Toast.show as jest.Mock).mockClear();

      // Next guarded save fails local AsyncStorage persistence before HTTP send.
      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const previousSetItem = setItemMock.getMockImplementation();
      setItemMock.mockRejectedValue(new Error('disk full'));
      try {
        await expect(result.current.flush()).resolves.toBe(false);
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'error' })
        );
      } finally {
        if (previousSetItem) {
          setItemMock.mockImplementation(previousSetItem);
        } else {
          setItemMock.mockReset();
        }
      }
    });

    it('does not recreate watch alias after a double same-modality swap A -> B -> A mid-PUT while preserving local render key', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
      });
      const serverRev9WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      let releasePut!: (value: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            releasePut = resolve;
          })
      );

      const savePromise = saveActiveWorkoutSession(queryClient);
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

      // Double swap A -> B -> A mid-PUT leaves exercise_id equal to 'ex-1' again.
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

      releasePut(serverRev9WithSet301);
      await expect(savePromise).resolves.toBe('saved');

      expect(getStore().session!.exercises[0]!.sets[2]!.id).toBe(301);
      expect(getStore().adoptedTempSetIds['-1']).toBeUndefined();
      expect(resolveLiveSetId(getStore(), '-1')).toBeNull();
      expect(getStore().setRenderKeys['301']).toBe('-1');
    });

    it('recovers the first ordinary autosave PUT across a cold restart via its persisted mutation receipt and preserves swap generations across restart', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        // Prior swap before the first PUT advances generation to 1.
        getStore().replaceExercise('ex-uuid-1', {
          id: 'ex-replacement',
          name: 'Incline Press',
          category: 'strength',
        } as Exercise);
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 8, weight: 70 });
      });
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().exerciseSwapGenerations['ex-uuid-1']).toBe(1);

      // First unguarded PUT commits rev 9 on the server (with receipt) and loses its response.
      const preTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstPutDetails = mockUpdateWorkout.mock.calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      expect(JSON.stringify(firstPutDetails)).toContain(
        'autosave_mutation_receipt_raw_data'
      );
      expect(getStore().offlineBaseRevision).toBe(8);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const snapshot = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(snapshot).toContain('"exerciseSwapGenerations":{"ex-uuid-1":1}');

      // Cold restart: wipe in-memory state, rehydrate from AsyncStorage.
      await act(async () => {
        getStore().clearWorkout();
        await AsyncStorage.setItem('@SparkyFitness/active-workout', snapshot!);
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().exerciseSwapGenerations['ex-uuid-1']).toBe(1);
      expect(getStore().offlineBaseRevision).toBe(8);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);

      const serverRev9WithSet301: PresetSessionResponse = {
        ...preTimeoutSession,
        revision: 9,
        activity_details: firstPutDetails,
        exercises: preTimeoutSession.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };
      const savedRev10: PresetSessionResponse = {
        ...serverRev9WithSet301,
        revision: 10,
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev10);
      mockGetWorkout.mockResolvedValueOnce(serverRev9WithSet301);

      // Recovers across cold restart AND keeps valid -1 -> 301 alias since gen stayed 1 (no post-PUT swap).
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 9,
      });
      expect(getStore().adoptedTempSetIds['-1']).toBe('301');
      expect(resolveLiveSetId(getStore(), '-1')).toBe('301');
    });

    it('uses the last acknowledged server revision for the next receipt after a mid-flight ID graft keeps session.revision stale', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 10, weight: 75 });
      });

      const serverRev9: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };
      let releaseFirstPut!: (value: PresetSessionResponse) => void;
      mockUpdateWorkout.mockImplementationOnce(
        () =>
          new Promise<PresetSessionResponse>((resolve) => {
            releaseFirstPut = resolve;
          })
      );

      // Mid-flight edit forces applyServerSession onto the graft path (session.revision stays 8).
      const firstSave = saveActiveWorkoutSession(queryClient);
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      act(() => {
        getStore().updateSetField('-1', { weight: 80 });
      });
      releaseFirstPut(serverRev9);
      await expect(firstSave).resolves.toBe('saved');

      // Graft kept local session.revision = 8, yet acknowledgedServerRevision advanced to 9.
      expect(getStore().session!.revision).toBe(8);
      expect(getStore().acknowledgedServerRevision).toBe(9);
      expect(getStore().hasUnsavedChanges).toBe(true);

      // Next ordinary PUT must stamp base_revision: 9, commit rev 10, and recover across cold restart!
      const preTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const secondPutDetails = mockUpdateWorkout.mock.calls[1]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      expect(JSON.stringify(secondPutDetails)).toContain('"base_revision":9');
      expect(getStore().offlineBaseRevision).toBe(9);

      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const snapshot = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      await act(async () => {
        getStore().clearWorkout();
        await AsyncStorage.setItem('@SparkyFitness/active-workout', snapshot!);
        await useActiveWorkoutStore.persist.rehydrate();
      });

      const serverRev10: PresetSessionResponse = {
        ...preTimeoutSession,
        revision: 10,
        activity_details: secondPutDetails,
      };
      const savedRev11: PresetSessionResponse = {
        ...serverRev10,
        revision: 11,
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev11);
      mockGetWorkout.mockResolvedValueOnce(serverRev10);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 10,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
    });

    it('compares normalized entry_time on conflicted autosave recovery', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().completeSet('101', getStore().startedAt! + 60_000);
      });
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const sentExercise = mockUpdateWorkout.mock.calls[0]![1].exercises![0]!;
      const sentEntryTime = sentExercise.entry_time!;
      expect(sentEntryTime).toBeDefined();
      const completedAtIso = new Date(
        getStore().completedSetIds['101']!
      ).toISOString();

      // Case 1: remote client changed entry_time -> recovery must reject.
      const differentTime = sentEntryTime === '09:30' ? '10:15:00' : '09:30:00';
      const remoteEntryTimeRev9: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          duration_minutes:
            sentExercise.duration_minutes ?? ex.duration_minutes,
          entry_time: differentTime,
          sets: ex.sets.map((s) =>
            s.id === 101 ? { ...s, completed_at: completedAtIso } : s
          ),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(remoteEntryTimeRev9);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);

      // Case 2: equivalent HH:MM:00 format matches HH:MM -> recovery retries at rev 9.
      const matchingEntryTimeRev9: PresetSessionResponse = {
        ...remoteEntryTimeRev9,
        exercises: remoteEntryTimeRev9.exercises.map((ex) => ({
          ...ex,
          entry_time: `${sentEntryTime}:00`,
        })),
      };
      const savedRev10: PresetSessionResponse = {
        ...matchingEntryTimeRev9,
        revision: 10,
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev10);
      mockGetWorkout.mockResolvedValueOnce(matchingEntryTimeRev9);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 9,
      });
    });

    it('does not treat a prior acknowledged autosave as lost-response echo proof', async () => {
      startAndEdit(80);
      const rev12Echo = { ...getStore().session!, revision: 12 };
      mockUpdateWorkout.mockResolvedValueOnce(rev12Echo);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );

      // Make another edit and pin offlineBaseRevision=12 (as a watch conflict does).
      act(() => {
        getStore().updateSetField('101', { rpe: 7 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 12 });
      });
      const remoteRpeRev13 = {
        ...rev12Echo,
        revision: 13,
        exercises: rev12Echo.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === 101 ? { ...s, rpe: 9 } : s)),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(remoteRpeRev13);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      // Only the initial acknowledged save + the guarded 409 save — no retry PUT at rev 13.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(12);
    });

    it('recovers a receipt-backed unguarded first PUT that committed at base + 2 with matching committed_revision both in memory and across cold restart', async () => {
      const stampCommittedRevision = (
        details: PresetSessionResponse['activity_details'],
        committedRevision: number
      ): PresetSessionResponse['activity_details'] =>
        (details ?? []).map((detail) =>
          detail.provider_name === 'SparkyFitnessMobile' &&
          detail.detail_type === 'autosave_mutation_receipt_raw_data' &&
          detail.detail_data != null &&
          typeof detail.detail_data === 'object'
            ? {
                ...detail,
                detail_data: {
                  ...(detail.detail_data as Record<string, unknown>),
                  committed_revision: committedRevision,
                },
              }
            : detail
        );

      // Part 1: in-memory unguarded first PUT (base 8 -> remote bump 9 -> our unguarded PUT commits 10).
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 8, weight: 70 });
      });
      const preTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstPutDetails = mockUpdateWorkout.mock.calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      expect(getStore().offlineBaseRevision).toBe(8);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      expect(getStore().pendingAutosaveAttempts[0]!.guardedPut).toBe(false);

      const serverRev10WithSet301: PresetSessionResponse = {
        ...preTimeoutSession,
        revision: 10,
        activity_details: stampCommittedRevision(firstPutDetails, 10),
        exercises: preTimeoutSession.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };
      const savedRev11: PresetSessionResponse = {
        ...serverRev10WithSet301,
        revision: 11,
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(savedRev11);
      mockGetWorkout.mockResolvedValueOnce(serverRev10WithSet301);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 10,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().adoptedTempSetIds['-1']).toBe('301');

      // Part 2: cold restart after the same unguarded first PUT committed at base + 2.
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockClear();
      act(() => {
        getStore().clearWorkout();
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 10, weight: 75 });
      });
      const coldPreTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const coldFirstPutDetails = mockUpdateWorkout.mock.calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const snapshot = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );

      await act(async () => {
        getStore().clearWorkout();
        await AsyncStorage.setItem('@SparkyFitness/active-workout', snapshot!);
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().pendingAutosaveAttempts[0]!.guardedPut).toBe(false);

      const coldServerRev10: PresetSessionResponse = {
        ...coldPreTimeoutSession,
        revision: 10,
        activity_details: stampCommittedRevision(coldFirstPutDetails, 10),
        exercises: coldPreTimeoutSession.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 401 } : s)),
        })),
      };
      const coldSavedRev11: PresetSessionResponse = {
        ...coldServerRev10,
        revision: 11,
      };
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('conflict', 409))
        .mockResolvedValueOnce(coldSavedRev11);
      mockGetWorkout.mockResolvedValueOnce(coldServerRev10);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout.mock.calls.at(-1)![1]).toMatchObject({
        revision: 10,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().adoptedTempSetIds['-1']).toBe('401');
    });

    it('rejects recovery when an unguarded PUT committed at rev 9 and a second client replaced the set at rev 10 leaving the rev-9 receipt intact', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 8, weight: 70 });
      });
      const preTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstPutDetails = (
        (mockUpdateWorkout.mock.calls[0]![1].activity_details ??
          []) as NonNullable<PresetSessionResponse['activity_details']>
      ).map((detail) =>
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
      );

      // User deletes temp set -1 locally; meanwhile another client replaced 301 with
      // an identical set 302 at rev 10 without touching activity_details (rev-9 receipt remains).
      act(() => {
        getStore().deleteSet('-1');
      });
      const serverRev10WithStaleRev9Receipt: PresetSessionResponse = {
        ...preTimeoutSession,
        revision: 10,
        activity_details: firstPutDetails,
        exercises: preTimeoutSession.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 302 } : s)),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(serverRev10WithStaleRev9Receipt);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      // Must NOT issue a retry PUT at rev 10 that would delete the other client's set 302.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('fails closed at rev 10 when a legacy server omits committed_revision from the receipt', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 8, weight: 70 });
      });
      const preTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const legacyPutDetailsWithoutCommittedRev = mockUpdateWorkout.mock
        .calls[0]![1]
        .activity_details as PresetSessionResponse['activity_details'];

      const serverRev10Legacy: PresetSessionResponse = {
        ...preTimeoutSession,
        revision: 10,
        activity_details: legacyPutDetailsWithoutCommittedRev,
        exercises: preTimeoutSession.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(serverRev10Legacy);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('still rejects a guarded PUT whose server copy moved past baseRevision + 1 even with a matching committed_revision receipt', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 8 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 8, weight: 70 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });
      const preTimeoutSession = getStore().session!;
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const guardedPutDetails = (
        (mockUpdateWorkout.mock.calls[0]![1].activity_details ??
          []) as NonNullable<PresetSessionResponse['activity_details']>
      ).map((detail) =>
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
      );
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      expect(getStore().pendingAutosaveAttempts[0]!.guardedPut).toBe(true);

      const serverRev10WithReceipt: PresetSessionResponse = {
        ...preTimeoutSession,
        revision: 10,
        activity_details: guardedPutDetails,
        exercises: preTimeoutSession.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValueOnce(serverRev10WithReceipt);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      // Only the timed-out guarded PUT + the 409 guarded PUT — no retry PUT at rev 10.
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().offlineBaseRevision).toBe(8);
    });

    it('keeps offlineBaseRevision advancing on dirty guarded autosaves without a post-stamp marker and clears only when clean', async () => {
      act(() => {
        getStore().startWorkout({ ...makeSession(), revision: 13 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { reps: 8, weight: 70 });
        useActiveWorkoutStore.setState({
          offlineBaseRevision: 13,
          pendingWatchPostStampFinish: null,
        });
      });

      const savedRev14WithSet301: PresetSessionResponse = {
        ...getStore().session!,
        revision: 14,
        exercises: getStore().session!.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
        })),
      };

      let resolveFirstPutStarted!: () => void;
      const firstPutStartedDeferred = new Promise<void>((resolve) => {
        resolveFirstPutStarted = resolve;
      });
      let releaseFirstPut!: (value: PresetSessionResponse) => void;
      let firstPutReleased = false;
      const firstPutDeferred = new Promise<PresetSessionResponse>((resolve) => {
        releaseFirstPut = (value) => {
          if (!firstPutReleased) {
            firstPutReleased = true;
            resolve(value);
          }
        };
      });
      mockUpdateWorkout.mockImplementationOnce(() => {
        resolveFirstPutStarted();
        return firstPutDeferred;
      });

      let firstSavePromise: Promise<unknown> | null = null;
      try {
        firstSavePromise = saveActiveWorkoutSession(queryClient);
        const startOutcome = await Promise.race([
          firstPutStartedDeferred.then(() => 'started' as const),
          firstSavePromise.then((outcome) => ({ settledBeforePut: outcome })),
        ]);
        expect(startOutcome).toBe('started');
        expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
          revision: 13,
        });

        // User adds another set mid-PUT (forcing set-count change & leaving store dirty).
        act(() => {
          getStore().addSetToExercise('ex-uuid-1');
          getStore().updateSetField('-2', { reps: 10, weight: 75 });
        });

        releaseFirstPut(savedRev14WithSet301);
        await expect(firstSavePromise).resolves.toBe('saved');

        // Confirmed rev 14 stays pinned while dirty, and set -1 adopted 301 while -2 stayed temporary.
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().offlineBaseRevision).toBe(14);
        expect(getStore().acknowledgedServerRevision).toBe(14);
        expect(getStore().session!.exercises[0]!.sets[2]!.id).toBe(301);
        expect(getStore().session!.exercises[0]!.sets[3]!.id).toBe(-2);

        // If another client renamed the workout at rev 15, the next autosave stays guarded at rev 14.
        mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
          revision: 14,
        });
        expect(getStore().offlineBaseRevision).toBe(14);

        // Once a guarded save completes cleanly, offlineBaseRevision clears to null.
        const savedRev15Clean: PresetSessionResponse = {
          ...getStore().session!,
          revision: 15,
          exercises: getStore().session!.exercises.map((ex) => ({
            ...ex,
            sets: ex.sets.map((s) => (s.id === -2 ? { ...s, id: 302 } : s)),
          })),
        };
        mockUpdateWorkout.mockResolvedValueOnce(savedRev15Clean);
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'saved'
        );
        expect(mockUpdateWorkout.mock.calls[2]![1]).toMatchObject({
          revision: 14,
        });
        expect(getStore().hasUnsavedChanges).toBe(false);
        expect(getStore().offlineBaseRevision).toBeNull();
        expect(getStore().acknowledgedServerRevision).toBe(15);
      } finally {
        releaseFirstPut(savedRev14WithSet301);
        await firstSavePromise?.catch(() => undefined);
      }
    });

    it('preserves all five prior unresolved attempts when staging a sixth guarded PUT rolls back or hits 409, and bounds only on uncertain server-down failures', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      const makeAttempt = (id: string, weight: number) => ({
        attemptId: id,
        mutationId: id,
        guardedPut: true,
        sessionId: base.id,
        runKey,
        baseRevision: 8,
        body: {
          entry_date: base.entry_date,
          notes: null,
          description: null,
          exercises: base.exercises.map((ex, exIdx) => ({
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
            sets: ex.sets.map((s, setIdx) => ({
              id: s.id,
              set_number: s.set_number,
              set_type: s.set_type,
              weight: exIdx === 0 && setIdx === 0 ? weight : s.weight,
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
              provider_name: 'SparkyFitnessMobile',
              detail_type: 'autosave_mutation_receipt_raw_data',
              detail_data: { mutation_id: id, base_revision: 8 },
            },
          ],
        },
        sentEntryIds: base.exercises.map((e) => e.id),
        sentSetIds: base.exercises.map((e) => e.sets.map((s) => String(s.id))),
        sentEntrySwapGenerations: {},
        priorMeta: {
          notes: null,
          description: null,
          entry_date: base.entry_date,
          finished_at: null,
          activity_details: [],
        },
      });
      const fiveAttempts = [
        makeAttempt('att-1', 81),
        makeAttempt('att-2', 82),
        makeAttempt('att-3', 83),
        makeAttempt('att-4', 84),
        makeAttempt('att-5', 85),
      ];
      useActiveWorkoutStore.setState({
        offlineBaseRevision: 8,
        pendingAutosaveAttempts: fiveAttempts,
        hasUnsavedChanges: true,
      });

      // Step 1: persist failure during staging must roll back ONLY the 6th attempt, keeping att-2 intact.
      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      setItemMock.mockImplementation(async () => {
        throw new Error('disk full');
      });
      try {
        const failedStage = await stageGuardedPutAttempt({
          sessionId: base.id,
          runKey,
          baseRevision: 8,
          body: fiveAttempts[4]!.body,
          sentEntryIds: fiveAttempts[4]!.sentEntryIds,
          sentSetIds: fiveAttempts[4]!.sentSetIds,
          sentEntrySwapGenerations: {},
          priorMeta: fiveAttempts[4]!.priorMeta,
        });
        expect(failedStage).toBeNull();
        expect(
          getStore().pendingAutosaveAttempts.map((a) => a.attemptId)
        ).toEqual(['att-1', 'att-2', 'att-3', 'att-4', 'att-5']);
      } finally {
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
      }

      // Step 2a: when 5 attempts are already pending, pre-PUT GET fails (e.g. proxy 502) ->
      // must retain all 5 attempts (including att-2) without sending a PUT that could evict proof.
      act(() => {
        getStore().updateSetField('101', { weight: 90 });
      });
      const serverCommittedAtt2: PresetSessionResponse = {
        ...base,
        revision: 9,
        exercises: base.exercises.map((ex, exIdx) => ({
          ...ex,
          sets: ex.sets.map((s, setIdx) =>
            exIdx === 0 && setIdx === 0 ? { ...s, weight: 82 } : s
          ),
        })),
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
      const savedRev10: PresetSessionResponse = {
        ...base,
        revision: 10,
        exercises: base.exercises.map((ex, exIdx) => ({
          ...ex,
          sets: ex.sets.map((s, setIdx) =>
            exIdx === 0 && setIdx === 0 ? { ...s, weight: 90 } : s
          ),
        })),
      };
      mockGetWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(
        getStore().pendingAutosaveAttempts.map((a) => a.attemptId)
      ).toEqual(['att-1', 'att-2', 'att-3', 'att-4', 'att-5']);

      // Step 2b: next save's pre-PUT GET succeeds and sees att-2's committed rev 9 ->
      // recovers att-2 directly and sends only the rev-9 retry PUT (reaching rev 10).
      mockGetWorkout.mockResolvedValueOnce(serverCommittedAtt2);
      mockUpdateWorkout.mockResolvedValueOnce(savedRev10);

      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
      });
      expect(getStore().session?.revision).toBe(10);
      expect(getStore().pendingAutosaveAttempts).toEqual([]);

      // Step 2c: when 5 attempts are pending and pre-PUT GET confirms server is still at rev 8,
      // the guarded rev-8 PUT is allowed to proceed cleanly.
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: fiveAttempts,
        hasUnsavedChanges: true,
      });
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
      mockUpdateWorkout.mockResolvedValueOnce({ ...base, revision: 9 });
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 8,
      });
      expect(getStore().session?.revision).toBe(9);
      expect(getStore().pendingAutosaveAttempts).toEqual([]);

      // Step 3: uncertain proxy 502 failure after a rev-8 preflight GET must NOT evict att-2;
      // all 6 receipts remain intact, and once the hard retention cap (20) is reached,
      // further guarded PUTs are refused without evicting any existing receipt.
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: fiveAttempts,
        hasUnsavedChanges: true,
      });
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().pendingAutosaveAttempts).toHaveLength(6);
      expect(
        getStore()
          .pendingAutosaveAttempts.slice(0, 5)
          .map((a) => a.attemptId)
      ).toEqual(['att-1', 'att-2', 'att-3', 'att-4', 'att-5']);

      // att-2 is still recoverable on the very next save once GET observes rev 9.
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce(serverCommittedAtt2);
      mockUpdateWorkout.mockResolvedValueOnce(savedRev10);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
      });

      // At the hard cap (20), neither stageGuardedPutAttempt nor saveActiveWorkoutSession evicts
      // or sends a 21st PUT when the server still reports rev 8.
      const twentyAttempts = Array.from({ length: 20 }, (_, i) =>
        makeAttempt(`att-cap-${i + 1}`, 80 + i)
      );
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: twentyAttempts,
        hasUnsavedChanges: true,
      });
      const refusedStage = await stageGuardedPutAttempt({
        sessionId: base.id,
        runKey,
        baseRevision: 8,
        body: twentyAttempts[19]!.body,
        sentEntryIds: twentyAttempts[19]!.sentEntryIds,
        sentSetIds: twentyAttempts[19]!.sentSetIds,
        sentEntrySwapGenerations: {},
        priorMeta: twentyAttempts[19]!.priorMeta,
      });
      expect(refusedStage).toBeNull();
      expect(getStore().pendingAutosaveAttempts).toHaveLength(20);

      // At the hard cap (20) with a newer local edit (weight 105) while GET still reports rev 8:
      // saveActiveWorkoutSession sends a deterministic receipt-only revision-fence barrier PUT
      // (ONLY activity_details + revision, zero exercises/sets/superseded data, zero new slot):
      // - on 502, all 20 receipts remain strictly intact (no eviction, no 21st entry);
      // - on 200 (rev 8 -> 9), it clears the 20 rev-8 receipts, advances to rev 9 without
      //   rolling back weight 105, and immediately saves weight 105 at rev 9 -> 10.
      act(() => {
        getStore().updateSetField('101', { weight: 105 });
      });
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(Object.keys(mockUpdateWorkout.mock.calls[0]![1]).sort()).toEqual([
        'activity_details',
        'revision',
      ]);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 8,
      });
      expect(mockUpdateWorkout.mock.calls[0]![1].exercises).toBeUndefined();
      expect(getStore().pendingAutosaveAttempts).toHaveLength(20);
      expect(getStore().pendingAutosaveAttempts[0]!.attemptId).toBe(
        'att-cap-1'
      );
      expect(getStore().pendingAutosaveAttempts[19]!.attemptId).toBe(
        'att-cap-20'
      );
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(105);

      const barrierCommittedRev9: PresetSessionResponse = {
        ...base,
        revision: 9,
      };
      const followUpSavedRev10: PresetSessionResponse = {
        ...base,
        revision: 10,
        exercises: base.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === 101 ? { ...s, weight: 105 } : s)),
        })),
      };
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
      mockUpdateWorkout
        .mockResolvedValueOnce(barrierCommittedRev9)
        .mockResolvedValueOnce(followUpSavedRev10);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(Object.keys(mockUpdateWorkout.mock.calls[0]![1]).sort()).toEqual([
        'activity_details',
        'revision',
      ]);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 8,
      });
      expect(mockUpdateWorkout.mock.calls[0]![1].exercises).toBeUndefined();
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 9,
      });
      expect(
        mockUpdateWorkout.mock.calls[1]![1].exercises![0]!.sets![0]!.weight
      ).toBe(105);
      expect(getStore().pendingAutosaveAttempts).toEqual([]);
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().session?.revision).toBe(10);
      expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(105);
    });

    it('enforces requireSingleStep even when no mutation receipt is present on the server response', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      act(() => {
        getStore().updateSetField('101', { weight: 88 });
      });

      // Unguarded PUT times out, recording an in-memory unguarded attempt at baseRevision 8.
      mockUpdateWorkout.mockRejectedValueOnce(
        new TypeError('Network request failed')
      );
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      // Clear persisted attempts so matching exercises the in-memory unguarded attempt without a server receipt.
      useActiveWorkoutStore.setState({ pendingAutosaveAttempts: [] });

      const noReceiptPayloadMatch = (
        revision: number
      ): PresetSessionResponse => ({
        ...base,
        revision,
        activity_details: [],
        exercises: base.exercises.map((ex, exIdx) => ({
          ...ex,
          sets: ex.sets.map((s, setIdx) =>
            exIdx === 0 && setIdx === 0 ? { ...s, weight: 88 } : s
          ),
        })),
      });

      expect(
        matchUnacknowledgedAutosaveAttempt(
          noReceiptPayloadMatch(10),
          base.id,
          runKey,
          8,
          { requireSingleStep: true }
        )
      ).toBeNull();
      expect(
        matchUnacknowledgedAutosaveAttempt(
          noReceiptPayloadMatch(9),
          base.id,
          runKey,
          8,
          { requireSingleStep: true }
        )
      ).not.toBeNull();
    });

    it('keeps offlineBaseRevision pinned on staging persist failure so queued ordinary autosaves stay guarded while storage is down and retry guarded once storage recovers', async () => {
      const base = { ...makeSession(), revision: 12 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      act(() => {
        getStore().updateSetField('101', { weight: 92 });
      });
      expect(getStore().offlineBaseRevision).toBeNull();

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      setItemMock.mockImplementation(async () => {
        throw new Error('disk full');
      });
      try {
        const staged = await stageGuardedPutAttempt({
          sessionId: base.id,
          runKey,
          baseRevision: 12,
          body: {
            name: base.name,
            location: null,
            exercises: [],
          },
          sentEntryIds: ['ex-uuid-1'],
          sentSetIds: [['101', '102']],
          sentEntrySwapGenerations: {},
          priorMeta: {
            notes: null,
            description: null,
            entry_date: base.entry_date,
            finished_at: null,
            activity_details: [],
          },
        });
        expect(staged).toBeNull();
        expect(getStore().pendingAutosaveAttempts).toEqual([]);
        // Reviewed revision stays pinned instead of reverting to null.
        expect(getStore().offlineBaseRevision).toBe(12);

        // A queued ordinary autosave while storage is still unavailable must stop before PUT.
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(mockUpdateWorkout).not.toHaveBeenCalled();
        expect(getStore().offlineBaseRevision).toBe(12);
      } finally {
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
      }

      // Once storage recovers, the next save sends a guarded PUT at revision 12.
      const savedRev13: PresetSessionResponse = {
        ...getStore().session!,
        revision: 13,
      };
      mockUpdateWorkout.mockResolvedValueOnce(savedRev13);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 12,
      });
      expect(getStore().offlineBaseRevision).toBeNull();
    });

    it('pins ServerConfig on every guarded save and aborts if the active server or live workout run changes before dispatching PUT', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-a',
        url: 'https://server-a.example.com',
        apiKey: '',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-b',
        url: 'https://server-b.example.com',
        apiKey: '',
      };
      let currentConfig: storageService.ServerConfig | null = configA;
      let onConfigLookup: (() => void) | null = null;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => {
          onConfigLookup?.();
          return currentConfig;
        });
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => currentConfig?.id ?? null);

      try {
        // Part 1: ordinary guarded save with 0 prior attempts pins configA and passes it to updateWorkout.
        const base = { ...makeSession(), revision: 8 };
        getStore().startWorkout(base);
        act(() => {
          getStore().updateSetField('101', { weight: 86 });
          useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
        });
        mockUpdateWorkout.mockResolvedValueOnce({
          ...getStore().session!,
          revision: 9,
        });
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'saved'
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout.mock.calls[0]![2]).toEqual(configA);

        // Part 2: switching active server during staging persist while the same live
        // workout remains dirty must return 'failed' (never 'clean') and roll back the
        // staged attempt so flushActiveWorkoutBeforeClear never discards unsaved edits.
        mockUpdateWorkout.mockClear();
        act(() => {
          getStore().updateSetField('101', { weight: 91 });
          useActiveWorkoutStore.setState({ offlineBaseRevision: 9 });
        });
        let switchedDuringPersist = false;
        const setItemMock = AsyncStorage.setItem as jest.Mock;
        const prevSetItem = setItemMock.getMockImplementation();
        setItemMock.mockImplementation(async (key: string, value: string) => {
          if (!switchedDuringPersist) {
            switchedDuringPersist = true;
            currentConfig = configB;
          }
          if (prevSetItem) return prevSetItem(key, value);
          return undefined;
        });
        try {
          await expect(
            flushActiveWorkoutBeforeClear(queryClient)
          ).resolves.toBe(false);
          expect(switchedDuringPersist).toBe(true);
          expect(mockUpdateWorkout).not.toHaveBeenCalled();
          expect(getStore().pendingAutosaveAttempts).toEqual([]);
          expect(getStore().hasUnsavedChanges).toBe(true);
        } finally {
          if (prevSetItem) {
            setItemMock.mockImplementation(prevSetItem);
          } else {
            setItemMock.mockReset();
          }
        }

        // Part 3: ending the live workout while the post-persist config recheck is pending aborts cleanly without sending PUT.
        currentConfig = configA;
        getStore().startWorkout(base);
        act(() => {
          getStore().updateSetField('101', { weight: 94 });
          useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
        });
        let lookupCount = 0;
        let clearedDuringConfigCheck = false;
        onConfigLookup = () => {
          lookupCount += 1;
          // 1st lookup pins at entry; 2nd lookup is post-persist right before PUT.
          if (lookupCount === 2) {
            clearedDuringConfigCheck = true;
            getStore().clearWorkout();
          }
        };
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'clean'
        );
        expect(clearedDuringConfigCheck).toBe(true);
        expect(mockUpdateWorkout).not.toHaveBeenCalled();
      } finally {
        onConfigLookup = null;
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('reuses an existing pending guarded attempt on unchanged retries so repeated 502s do not exhaust the retention cap and still recover on 409', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      act(() => {
        getStore().updateSetField('101', { weight: 88 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });

      // 25 consecutive 502 failures of the exact same unchanged edit reuse 1 slot
      // with the same mutation_id instead of filling the 20-attempt cap.
      for (let i = 0; i < 25; i += 1) {
        mockUpdateWorkout.mockRejectedValueOnce(
          new ApiError('Bad Gateway', 502)
        );
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
      }
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      const reusedAttemptId = getStore().pendingAutosaveAttempts[0]!.attemptId!;
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(25);
      for (const call of mockUpdateWorkout.mock.calls) {
        const receipt = (
          call[1].activity_details as {
            detail_type?: string;
            detail_data?: { mutation_id?: string };
          }[]
        )?.find((d) => d.detail_type === 'autosave_mutation_receipt_raw_data');
        expect(receipt?.detail_data?.mutation_id).toBe(reusedAttemptId);
      }

      // If an earlier 502 actually committed on the server, the next retry gets 409,
      // preserves the reused receipt instead of dropping it, and recovers via GET.
      const serverCommittedRev9: PresetSessionResponse = {
        ...getStore().session!,
        revision: 9,
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: {
              mutation_id: reusedAttemptId,
              base_revision: 8,
              committed_revision: 9,
            },
          },
        ],
      };
      mockUpdateWorkout.mockClear();
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('Conflict', 409))
        .mockResolvedValueOnce({ ...serverCommittedRev9, revision: 10 });
      mockGetWorkout.mockResolvedValueOnce(serverCommittedRev9);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 8,
      });
      expect(mockUpdateWorkout.mock.calls[1]![1]).toMatchObject({
        revision: 9,
      });
      expect(mockGetWorkout).toHaveBeenCalledTimes(1);
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().pendingAutosaveAttempts).toEqual([]);
      expect(getStore().session?.revision).toBe(10);
    });

    it('reuses a pending guarded attempt across WOD elapsed_seconds clock ticks while staging a new attempt on score edits', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const now = Date.now();
      act(() => {
        useActiveWorkoutStore.setState({
          workoutFormat: 'amrap',
          startedAt: now - 60_000,
          intervalRoundsCompleted: 3,
          intervalRepsCompleted: 5,
          offlineBaseRevision: 8,
          hasUnsavedChanges: true,
        });
      });

      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      const firstAttemptId = getStore().pendingAutosaveAttempts[0]!.attemptId!;

      // Advance workout clock (elapsed_seconds 60 -> 125) with no score or set edits:
      // retry must reuse the same pending guarded attempt without burning a new slot.
      act(() => {
        useActiveWorkoutStore.setState({
          startedAt: now - 125_000,
        });
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      expect(getStore().pendingAutosaveAttempts[0]!.attemptId).toBe(
        firstAttemptId
      );

      // A genuine WOD score edit must stage a distinct second guarded attempt.
      act(() => {
        useActiveWorkoutStore.setState({
          intervalRoundsCompleted: 4,
        });
      });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(getStore().pendingAutosaveAttempts).toHaveLength(2);
    });

    it('retains elapsed_seconds for time-scored (for_time) WOD workouts so retries at a newer elapsed time do not reuse an earlier score receipt', async () => {
      jest.useFakeTimers();
      try {
        const fixedNow = Date.parse('2026-03-20T09:05:00.000Z');
        jest.setSystemTime(fixedNow);
        const base = { ...makeSession(), revision: 8 };
        getStore().startWorkout(base);
        act(() => {
          useActiveWorkoutStore.setState({
            workoutFormat: 'for_time',
            startedAt: fixedNow - 60_000,
            intervalRoundsCompleted: 3,
            intervalRepsCompleted: 0,
            offlineBaseRevision: 8,
            hasUnsavedChanges: true,
          });
        });

        // Initial guarded save at 60s fails with 502.
        mockUpdateWorkout.mockRejectedValueOnce(
          new ApiError('Bad Gateway', 502)
        );
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
        const attempt60 = getStore().pendingAutosaveAttempts[0]!;

        // Retrying with the exact same 60s score reuses the existing receipt.
        mockUpdateWorkout.mockRejectedValueOnce(
          new ApiError('Bad Gateway', 502)
        );
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
        expect(getStore().pendingAutosaveAttempts[0]!.attemptId).toBe(
          attempt60.attemptId
        );

        // Advancing elapsed_seconds from 60s -> 125s on a for_time workout must NOT
        // reuse the 60s receipt: it must send the 125s score with a fresh receipt.
        act(() => {
          useActiveWorkoutStore.setState({
            startedAt: fixedNow - 125_000,
          });
        });
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout.mockRejectedValueOnce(
          new ApiError('Bad Gateway', 502)
        );
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(getStore().pendingAutosaveAttempts).toHaveLength(2);
        const sentWodDetail = (
          mockUpdateWorkout.mock.calls[0]![1].activity_details as {
            detail_type?: string;
            detail_data?: { elapsed_seconds?: number };
          }[]
        )?.find((d) => d.detail_type === 'wod_score');
        expect(sentWodDetail?.detail_data?.elapsed_seconds).toBe(125);

        // Strict recovery matching must NOT ignore elapsed_seconds on for_time workouts,
        // even when ignoreWodElapsedSeconds is true.
        const wod60Detail = attempt60.body.activity_details?.find(
          (d) => d.detail_type === 'wod_score'
        );
        expect(wod60Detail).toBeDefined();
        const committed60ServerCopy: PresetSessionResponse = {
          ...base,
          revision: 9,
          activity_details: [wod60Detail!],
        };
        const attempt125 = getStore().pendingAutosaveAttempts[1]!;
        expect(
          serverSessionStrictlyMatchesPayload(
            committed60ServerCopy,
            attempt125.body,
            attempt125.priorMeta,
            { ignoreWodElapsedSeconds: true }
          )
        ).toBe(false);
        expect(
          serverSessionStrictlyMatchesPayload(
            committed60ServerCopy,
            attempt60.body,
            attempt60.priorMeta,
            { ignoreWodElapsedSeconds: true }
          )
        ).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    });

    it('invalidates entry-date caches when 409 recovery commits an earlier attempt even if the follow-up PUT fails', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      act(() => {
        getStore().updateSetField('101', { weight: 85 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });

      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstAttemptId = getStore().pendingAutosaveAttempts[0]!.attemptId!;

      act(() => {
        getStore().updateSetField('101', { weight: 92 });
      });

      const serverRecoveredRev9: PresetSessionResponse = {
        ...base,
        revision: 9,
        exercises: base.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) => (s.id === 101 ? { ...s, weight: 85 } : s)),
        })),
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: {
              mutation_id: firstAttemptId,
              base_revision: 8,
              committed_revision: 9,
            },
          },
        ],
      };

      mockInvalidate.mockClear();
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('Conflict', 409))
        .mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      mockGetWorkout.mockResolvedValueOnce(serverRecoveredRev9);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockInvalidate).toHaveBeenCalledWith(queryClient, '2026-03-20');
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(9);
    });

    it('preserves remapped server set IDs in persisted recovery evidence when a 409 recovery retry PUT fails with 502', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      act(() => {
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { weight: 75, reps: 8 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
      });

      // Initial guarded PUT at rev 8 fails with 502, persisting sentSetIds: [['101', '-1']].
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const firstAttemptId = getStore().pendingAutosaveAttempts[0]!.attemptId!;

      // User makes a newer edit on set 101 so recovery must send a retry PUT at rev 9.
      act(() => {
        getStore().updateSetField('101', { weight: 82 });
      });

      const serverRecoveredRev9: PresetSessionResponse = {
        ...base,
        revision: 9,
        exercises: base.exercises.map((ex) => ({
          ...ex,
          sets: [
            ...ex.sets,
            {
              ...ex.sets[0]!,
              id: 301,
              set_number: 2,
              weight: 75,
              reps: 8,
            },
          ],
        })),
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: {
              mutation_id: firstAttemptId,
              base_revision: 8,
              committed_revision: 9,
            },
          },
        ],
      };

      // Guarded PUT at rev 8 hits 409 -> recovery GET returns rev 9 with server set ID 301
      // -> recovery retry PUT at rev 9 fails with 502.
      mockUpdateWorkout
        .mockRejectedValueOnce(new ApiError('Conflict', 409))
        .mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      mockGetWorkout.mockResolvedValueOnce(serverRecoveredRev9);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );

      // Persisted recovery evidence for rev 9 MUST carry remapped ['101', '102', '301'] (not ['-1']),
      // so the next unchanged retry reuses the same attempt without adding a duplicate slot.
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      const rev9Attempt = getStore().pendingAutosaveAttempts[0]!;
      expect(rev9Attempt.baseRevision).toBe(9);
      expect(rev9Attempt.sentSetIds).toEqual([['101', '102', '301']]);

      mockUpdateWorkout.mockClear();
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
      });
      expect(
        mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets!.map(
          (s: { id?: number }) => s.id
        )
      ).toEqual([101, 102, 301]);
      const retryReceipt = (
        mockUpdateWorkout.mock.calls[0]![1].activity_details as {
          detail_type?: string;
          detail_data?: { mutation_id?: string };
        }[]
      )?.find((d) => d.detail_type === 'autosave_mutation_receipt_raw_data');
      expect(retryReceipt?.detail_data?.mutation_id).toBe(
        rev9Attempt.mutationId
      );
      expect(getStore().pendingAutosaveAttempts).toHaveLength(1);
      expect(getStore().pendingAutosaveAttempts[0]!.attemptId).toBe(
        rev9Attempt.attemptId
      );
    });

    it('recovers a deterministic receipt-only cap barrier that committed rev 8 -> 9 before returning 502 (even across cold restart) and saves current edits at rev 9 -> 10', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      const makeAttempt = (id: string, weight: number) => ({
        attemptId: id,
        mutationId: id,
        guardedPut: true,
        sessionId: base.id,
        runKey,
        baseRevision: 8,
        body: {
          entry_date: base.entry_date,
          notes: null,
          description: null,
          exercises: base.exercises.map((ex, exIdx) => ({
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
            position: exIdx,
            sets: ex.sets.map((s) => ({
              id: s.id,
              set_number: s.set_number,
              set_type: s.set_type,
              reps: s.reps,
              weight,
              duration: s.duration,
              rest_time: s.rest_time,
              notes: s.notes,
              rpe: s.rpe,
              completed_at: s.completed_at ?? null,
              started_at: s.started_at ?? null,
              distance: s.distance ?? null,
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
        sentEntryIds: [base.exercises[0]!.id],
        sentSetIds: [['101']],
        sentEntrySwapGenerations: {},
        priorMeta: {
          notes: null,
          description: null,
          entry_date: base.entry_date,
          finished_at: null,
          activity_details: [],
        },
      });

      const twentyAttempts = Array.from({ length: 20 }, (_, i) =>
        makeAttempt(`att-barrier-${i + 1}`, 80 + i)
      );
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: twentyAttempts,
        hasUnsavedChanges: true,
      });
      act(() => {
        getStore().updateSetField('101', { weight: 105 });
        getStore().addSetToExercise('ex-uuid-1');
        getStore().updateSetField('-1', { weight: 65, reps: 10 });
      });

      // Save #1: GET sees rev 8 -> sends receipt-only barrier PUT which commits on server
      // but returns 502. All 20 receipts must stay intact (strictly <= 20, zero eviction).
      mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      const barrierPayload = mockUpdateWorkout.mock.calls[0]![1];
      expect(Object.keys(barrierPayload).sort()).toEqual([
        'activity_details',
        'revision',
      ]);
      expect(barrierPayload.revision).toBe(8);
      expect(barrierPayload.exercises).toBeUndefined();
      const barrierReceiptDetail = (
        barrierPayload.activity_details as {
          provider_name?: string;
          detail_type?: string;
          detail_data?: { mutation_id?: string; base_revision?: number };
        }[]
      )[0]!;
      expect(barrierReceiptDetail.detail_type).toBe(
        'autosave_mutation_receipt_raw_data'
      );
      expect(barrierReceiptDetail.detail_data?.base_revision).toBe(8);
      const barrierMutationId = barrierReceiptDetail.detail_data!.mutation_id!;
      expect(getStore().pendingAutosaveAttempts).toHaveLength(20);

      // Simulate real cold restart: persist to AsyncStorage, wipe in-memory store & caches, then rehydrate from disk.
      await expect(persistActiveWorkoutStoreNow()).resolves.toBe(true);
      const persistedRaw = await AsyncStorage.getItem(
        '@SparkyFitness/active-workout'
      );
      expect(persistedRaw).toBeTruthy();
      await act(async () => {
        __resetActiveWorkoutStoreForTests();
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          persistedRaw!
        );
        await useActiveWorkoutStore.persist.rehydrate();
      });
      expect(getStore().runId).toBe(runKey);
      expect(getStore().pendingAutosaveAttempts).toHaveLength(20);

      // If another device ALSO edited the session after the barrier (rev 10 while receipt says committed_revision: 9),
      // recovery MUST NOT match or overwrite.
      const serverConcurrentEditRev10: PresetSessionResponse = {
        ...base,
        revision: 10,
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: {
              mutation_id: barrierMutationId,
              base_revision: 8,
              committed_revision: 9,
            },
          },
        ],
      };
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce(serverConcurrentEditRev10);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      expect(mockUpdateWorkout).not.toHaveBeenCalled();
      expect(getStore().pendingAutosaveAttempts).toHaveLength(20);

      // When pre-PUT GET returns the server's barrier commit at rev 9, autosave recovers via
      // deterministic capBarrierMutationId, clears all 20 rev-8 receipts, preserves the newer edits
      // (weight 105 + temp set -1), and saves them at rev 9 -> 10.
      const serverBarrierCommittedRev9: PresetSessionResponse = {
        ...base,
        revision: 9,
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: {
              mutation_id: barrierMutationId,
              base_revision: 8,
              committed_revision: 9,
            },
          },
        ],
      };
      const savedCurrentRev10: PresetSessionResponse = {
        ...base,
        revision: 10,
        exercises: base.exercises.map((ex) => ({
          ...ex,
          sets: [
            ...ex.sets.map((s) => (s.id === 101 ? { ...s, weight: 105 } : s)),
            {
              ...ex.sets[0]!,
              id: 401,
              set_number: 3,
              weight: 65,
              reps: 10,
            },
          ],
        })),
      };
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockResolvedValueOnce(serverBarrierCommittedRev9);
      mockUpdateWorkout.mockResolvedValueOnce(savedCurrentRev10);
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'saved'
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
      });
      const sentSets = mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets!;
      expect(sentSets[0]!.weight).toBe(105);
      expect(sentSets[sentSets.length - 1]).toMatchObject({
        weight: 65,
        reps: 10,
      });
      expect(getStore().pendingAutosaveAttempts).toEqual([]);
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().session?.revision).toBe(10);
    });

    it('rebuilds the retry body during 502-barrier recovery so mid-GET edits are saved and flushActiveWorkoutBeforeClear never clears dirty edits', async () => {
      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      const makeAttempt = (id: string, weight: number) => ({
        attemptId: id,
        mutationId: id,
        guardedPut: true,
        sessionId: base.id,
        runKey,
        baseRevision: 8,
        body: {
          entry_date: base.entry_date,
          notes: null,
          description: null,
          exercises: base.exercises.map((ex, exIdx) => ({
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
            position: exIdx,
            sets: ex.sets.map((s) => ({
              id: s.id,
              set_number: s.set_number,
              set_type: s.set_type,
              reps: s.reps,
              weight,
              duration: s.duration,
              rest_time: s.rest_time,
              notes: s.notes,
              rpe: s.rpe,
              completed_at: s.completed_at ?? null,
              started_at: s.started_at ?? null,
              distance: s.distance ?? null,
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
        sentEntryIds: [base.exercises[0]!.id],
        sentSetIds: [['101']],
        sentEntrySwapGenerations: {},
        priorMeta: {
          notes: null,
          description: null,
          entry_date: base.entry_date,
          finished_at: null,
          activity_details: [],
        },
      });

      const twentyAttempts = Array.from({ length: 20 }, (_, i) =>
        makeAttempt(`att-mid-get-${i + 1}`, 80 + i)
      );
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: twentyAttempts,
        hasUnsavedChanges: true,
      });
      act(() => {
        getStore().updateSetField('101', { weight: 105 });
      });

      // First save sends the receipt-only barrier PUT which commits on server but returns 502.
      mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
        'failed'
      );
      const barrierMutationId = (
        mockUpdateWorkout.mock.calls[0]![1].activity_details as {
          detail_data?: { mutation_id?: string };
        }[]
      )[0]!.detail_data!.mutation_id!;

      const serverBarrierCommittedRev9: PresetSessionResponse = {
        ...base,
        revision: 9,
        activity_details: [
          {
            provider_name: 'SparkyFitnessMobile',
            detail_type: 'autosave_mutation_receipt_raw_data',
            detail_data: {
              mutation_id: barrierMutationId,
              base_revision: 8,
              committed_revision: 9,
            },
          },
        ],
      };
      const savedWithMidGetRpeRev10: PresetSessionResponse = {
        ...base,
        revision: 10,
        exercises: base.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((s) =>
            s.id === 101 ? { ...s, weight: 105, rpe: 9 } : s
          ),
        })),
      };

      // During the recovery GET, a watch RPE edit (rpe: 9) arrives on set 101.
      mockUpdateWorkout.mockClear();
      mockGetWorkout.mockImplementationOnce(async () => {
        act(() => {
          getStore().updateSetField('101', { rpe: 9 });
        });
        return serverBarrierCommittedRev9;
      });
      mockUpdateWorkout.mockResolvedValueOnce(savedWithMidGetRpeRev10);

      await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
        true
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
      expect(mockUpdateWorkout.mock.calls[0]![1]).toMatchObject({
        revision: 9,
      });
      expect(
        mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets![0]
      ).toMatchObject({
        id: 101,
        weight: 105,
        rpe: 9,
      });
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().session?.revision).toBe(10);

      // If a newer edit arrives while a flush PUT is already in flight and the follow-up save fails,
      // flushActiveWorkoutBeforeClear must return false so ActiveWorkoutBar never discards it.
      act(() => {
        getStore().updateSetField('101', { weight: 107 });
      });
      mockUpdateWorkout.mockClear();
      mockUpdateWorkout
        .mockImplementationOnce(async () => {
          act(() => {
            getStore().updateSetField('101', { rpe: 10 });
          });
          return {
            ...savedWithMidGetRpeRev10,
            revision: 11,
            exercises: savedWithMidGetRpeRev10.exercises.map((ex) => ({
              ...ex,
              sets: ex.sets.map((s) =>
                s.id === 101 ? { ...s, weight: 107, rpe: 9 } : s
              ),
            })),
          };
        })
        .mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
      await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
        false
      );
      expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session!.exercises[0]!.sets[0]!.rpe).toBe(10);
    });

    it('keeps the original ServerConfig pinned across post-barrier persistence wait and aborts if the active server switches before follow-up save', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-barrier-a',
        url: 'https://server-a.example.com',
        apiKey: 'key-a',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-barrier-b',
        url: 'https://server-b.example.com',
        apiKey: 'key-b',
      };
      let currentConfig: storageService.ServerConfig = configA;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => currentConfig);
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => currentConfig.id);

      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      const makeAttempt = (id: string, weight: number) => ({
        attemptId: id,
        mutationId: id,
        guardedPut: true,
        sessionId: base.id,
        runKey,
        baseRevision: 8,
        body: {
          entry_date: base.entry_date,
          notes: null,
          description: null,
          exercises: base.exercises.map((ex, exIdx) => ({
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
            position: exIdx,
            sets: ex.sets.map((s) => ({
              id: s.id,
              set_number: s.set_number,
              set_type: s.set_type,
              reps: s.reps,
              weight,
              duration: s.duration,
              rest_time: s.rest_time,
              notes: s.notes,
              rpe: s.rpe,
              completed_at: s.completed_at ?? null,
              started_at: s.started_at ?? null,
              distance: s.distance ?? null,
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
        sentEntryIds: [base.exercises[0]!.id],
        sentSetIds: [['101']],
        sentEntrySwapGenerations: {},
        priorMeta: {
          notes: null,
          description: null,
          entry_date: base.entry_date,
          finished_at: null,
          activity_details: [],
        },
      });

      const twentyAttempts = Array.from({ length: 20 }, (_, i) =>
        makeAttempt(`att-pin-${i + 1}`, 80 + i)
      );
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: twentyAttempts,
        hasUnsavedChanges: true,
      });
      act(() => {
        getStore().updateSetField('101', { weight: 105 });
      });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      let switchedDuringPostBarrierPersist = false;
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (
          key === '@SparkyFitness/active-workout' &&
          !switchedDuringPostBarrierPersist &&
          value.includes('"offlineBaseRevision":9')
        ) {
          switchedDuringPostBarrierPersist = true;
          currentConfig = configB;
        }
        if (prevSetItem) return prevSetItem(key, value);
        return undefined;
      });

      try {
        mockUpdateWorkout.mockClear();
        mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
        mockUpdateWorkout.mockResolvedValueOnce({ ...base, revision: 9 });
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(switchedDuringPostBarrierPersist).toBe(true);
        // Only the receipt-only barrier PUT on configA ran; configA's workout body was NEVER sent to configB.
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout.mock.calls[0]![2]).toEqual(configA);
        expect(mockUpdateWorkout.mock.calls[0]![1].exercises).toBeUndefined();
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().offlineBaseRevision).toBe(9);
      } finally {
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('compares effective proxyHeaders in samePinnedServerConfig and aborts post-barrier follow-up when proxy credentials rotate', async () => {
      const baseConfig: storageService.ServerConfig = {
        id: 'cfg-proxy',
        url: 'https://proxy.example.com',
        apiKey: 'key-1',
        proxyHeaders: [
          { name: 'CF-Access-Client-Id', value: 'id-1' },
          { name: 'CF-Access-Client-Secret', value: 'secret-old' },
        ],
      };
      const reorderedSameHeaders: storageService.ServerConfig = {
        ...baseConfig,
        proxyHeaders: [
          { name: 'CF-Access-Client-Secret', value: 'secret-old' },
          { name: 'CF-Access-Client-Id', value: 'id-1' },
        ],
      };
      const rotatedSecretConfig: storageService.ServerConfig = {
        ...baseConfig,
        proxyHeaders: [
          { name: 'CF-Access-Client-Id', value: 'id-1' },
          { name: 'CF-Access-Client-Secret', value: 'secret-new' },
        ],
      };
      expect(samePinnedServerConfig(baseConfig, reorderedSameHeaders)).toBe(
        true
      );
      expect(samePinnedServerConfig(baseConfig, rotatedSecretConfig)).toBe(
        false
      );

      let currentConfig: storageService.ServerConfig = baseConfig;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => currentConfig);
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => currentConfig.id);

      const base = { ...makeSession(), revision: 8 };
      getStore().startWorkout(base);
      const runKey = getStore().runId!;
      const twentyAttempts = Array.from({ length: 20 }, (_, i) => ({
        attemptId: `att-proxy-${i + 1}`,
        mutationId: `att-proxy-${i + 1}`,
        guardedPut: true,
        sessionId: base.id,
        runKey,
        baseRevision: 8,
        body: {
          entry_date: base.entry_date,
          exercises: base.exercises.map((ex, exIdx) => ({
            id: ex.id,
            exercise_id: ex.exercise_id,
            position: exIdx,
            sets: ex.sets.map((s) => ({
              id: s.id,
              set_number: s.set_number,
              weight: 80 + i,
              reps: s.reps,
            })),
          })),
        },
        sentEntryIds: [base.exercises[0]!.id],
        sentSetIds: [['101']],
        sentEntrySwapGenerations: {},
        priorMeta: {
          notes: null,
          description: null,
          entry_date: base.entry_date,
          finished_at: null,
          activity_details: [],
        },
      }));
      useActiveWorkoutStore.setState({
        session: { ...base, revision: 8 },
        offlineBaseRevision: 8,
        acknowledgedServerRevision: 8,
        pendingAutosaveAttempts: twentyAttempts,
        hasUnsavedChanges: true,
      });
      act(() => {
        getStore().updateSetField('101', { weight: 105 });
      });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      let rotatedDuringPersist = false;
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (
          key === '@SparkyFitness/active-workout' &&
          !rotatedDuringPersist &&
          value.includes('"offlineBaseRevision":9')
        ) {
          rotatedDuringPersist = true;
          currentConfig = rotatedSecretConfig;
        }
        if (prevSetItem) return prevSetItem(key, value);
        return undefined;
      });

      try {
        mockUpdateWorkout.mockClear();
        mockGetWorkout.mockResolvedValueOnce({ ...base, revision: 8 });
        mockUpdateWorkout.mockResolvedValueOnce({ ...base, revision: 9 });
        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(rotatedDuringPersist).toBe(true);
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().offlineBaseRevision).toBe(9);
      } finally {
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('binds flushActiveWorkoutBeforeClear initial and follow-up unguarded saves to the original server config and account generation', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-flush-a',
        url: 'https://flush-a.example.com',
        apiKey: 'key-a',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-flush-b',
        url: 'https://flush-b.example.com',
        apiKey: 'key-b',
      };
      let currentConfig: storageService.ServerConfig = configA;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => currentConfig);
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => currentConfig.id);

      try {
        // Case 1: active server switches A -> B while unguarded PUT #1 is pending and a phone edit lands.
        const base = { ...makeSession(), revision: 8 };
        getStore().startWorkout(base);
        act(() => {
          getStore().updateSetField('101', { weight: 88 });
        });
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout.mockImplementationOnce(async () => {
          act(() => {
            getStore().updateSetField('101', { weight: 92 });
          });
          currentConfig = configB;
          return { ...base, revision: 9 };
        });

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout.mock.calls[0]![2]).toEqual(configA);
        expect(getStore().hasUnsavedChanges).toBe(true);

        // Case 2: same server config, but accountGeneration bumps during PUT #1 -> no follow-up PUT and clear refused.
        currentConfig = configA;
        getStore().startWorkout(base);
        act(() => {
          getStore().updateSetField('101', { weight: 89 });
        });
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout.mockImplementationOnce(async () => {
          act(() => {
            getStore().updateSetField('101', { weight: 93 });
          });
          bumpAccountGeneration();
          return { ...base, revision: 9 };
        });

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);
      } finally {
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('returns false from flushActiveWorkoutBeforeClear when a replacement workout run replaces the original run mid-flush', async () => {
      const sessionA = { ...makeSession(), id: 'flush-run-a', revision: 8 };
      const sessionB = { ...makeSession(), id: 'flush-run-b', revision: 3 };
      getStore().startWorkout(sessionA);
      act(() => {
        getStore().updateSetField('101', { weight: 88 });
      });

      // PUT #1 lands with a newer local edit -> triggers follow-up PUT #2.
      // While PUT #2 for run A is pending, A is discarded and workout B starts.
      mockUpdateWorkout.mockClear();
      mockUpdateWorkout
        .mockImplementationOnce(async () => {
          act(() => {
            getStore().updateSetField('101', { weight: 91 });
          });
          return { ...sessionA, revision: 9 };
        })
        .mockImplementationOnce(async () => {
          act(() => {
            getStore().clearWorkout({ discarded: true });
            getStore().startWorkout(sessionB);
            getStore().updateSetField('101', { weight: 77 });
          });
          return { ...sessionA, revision: 10 };
        });

      await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
        false
      );
      expect(getStore().sessionId).toBe('flush-run-b');
      expect(getStore().hasUnsavedChanges).toBe(true);
      expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(77);
    });

    it('carries the guarded save server pin into the #2840 set-starts follow-up when started via saveActiveWorkoutSession', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-2840-a',
        url: 'https://2840-a.example.com',
        apiKey: 'key-a',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-2840-b',
        url: 'https://2840-b.example.com',
        apiKey: 'key-b',
      };
      let currentConfig: storageService.ServerConfig = configA;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => currentConfig);
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => currentConfig.id);

      try {
        const base = { ...makeSession(), revision: 8 };
        getStore().startWorkout(base);
        act(() => {
          getStore().startSet('101', SET_START_MS);
          useActiveWorkoutStore.setState({ offlineBaseRevision: 8 });
        });

        mockUpdateWorkout.mockClear();
        mockInvalidate.mockClear();
        mockUpdateWorkout.mockImplementationOnce(async (_id, body) => ({
          ...storingEcho(body),
          revision: 9,
        }));
        mockInvalidate.mockImplementationOnce(() => {
          // Switch active server after PUT #1 adopts rev 9 and right before
          // the #2840 set-starts recursive follow-up runs.
          currentConfig = configB;
        });

        await expect(saveActiveWorkoutSession(queryClient)).resolves.toBe(
          'failed'
        );
        expect(mockInvalidate).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout.mock.calls[0]![2]).toEqual(configA);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().session?.revision).toBe(9);
        expect(getStore().offlineBaseRevision).toBe(9);
      } finally {
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('retains confirmed unguarded commit evidence on post-PUT config unavailability and reconciles without replaying an unguarded PUT', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-unavail-a',
        url: 'https://unavail-a.example.com',
        apiKey: 'key-a',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-unavail-b',
        url: 'https://unavail-b.example.com',
        apiKey: 'key-b',
      };
      let currentConfig: storageService.ServerConfig = configA;
      let failConfigLookup = false;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return currentConfig;
        });
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return currentConfig.id;
        });

      try {
        // Sub-case 1: PUT commits rev 9, post-PUT config read is unavailable.
        // Clean Clear retry after storage recovers adopts rev 9 with 0 extra PUTs.
        const base1 = { ...makeSession(), id: 'unavail-clean', revision: 8 };
        getStore().startWorkout(base1);
        act(() => {
          getStore().updateSetField('101', { weight: 88 });
        });
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout.mockImplementationOnce(async () => {
          failConfigLookup = true;
          return {
            ...getStore().session!,
            revision: 9,
          };
        });

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().offlineBaseRevision).toBe(8);
        expect(getStore().pendingAutosaveAttempts.length).toBeGreaterThan(0);

        failConfigLookup = false;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          true
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(false);
        expect(getStore().session?.revision).toBe(9);
        expect(getStore().offlineBaseRevision).toBeNull();

        // Sub-case 2: User edits after post-PUT unavailability; Clear retry
        // adopts rev 9 and sends the remaining edit revision-guarded at rev 9
        // (409 on remote rename refuses overwrite and keeps the edit dirty).
        const base2 = { ...makeSession(), id: 'unavail-edited', revision: 8 };
        getStore().startWorkout(base2);
        act(() => {
          getStore().updateSetField('101', { weight: 88 });
        });
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout
          .mockImplementationOnce(async () => {
            failConfigLookup = true;
            return {
              ...getStore().session!,
              revision: 9,
            };
          })
          .mockRejectedValueOnce(new ApiError('Conflict', 409));

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

        act(() => {
          getStore().updateSetField('101', { weight: 95 });
        });
        failConfigLookup = false;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(2);
        expect(mockUpdateWorkout.mock.calls[1]![1].revision).toBe(9);
        expect(mockUpdateWorkout.mock.calls[1]![2]).toEqual(configA);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().offlineBaseRevision).toBe(9);
        expect(getStore().session?.exercises[0]?.sets[0]?.weight).toBe(95);

        // Sub-case 3: Confirmed mismatch on retry (A -> B) refuses adoption.
        const base3 = { ...makeSession(), id: 'unavail-mismatch', revision: 8 };
        getStore().startWorkout(base3);
        act(() => {
          getStore().updateSetField('101', { weight: 86 });
        });
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout.mockImplementationOnce(async () => {
          failConfigLookup = true;
          return {
            ...getStore().session!,
            revision: 9,
          };
        });
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        currentConfig = configB;
        failConfigLookup = false;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().session?.revision).toBe(8);
      } finally {
        failConfigLookup = false;
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('does not fail flushActiveWorkoutBeforeClear for a clean workout when active-config storage throws', async () => {
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockRejectedValue(new Error('storage read failed'));
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockRejectedValue(new Error('storage read failed'));

      try {
        const cleanSession = {
          ...makeSession(),
          id: 'clean-config-error',
          revision: 5,
        };
        getStore().startWorkout(cleanSession);
        expect(getStore().hasUnsavedChanges).toBe(false);
        mockUpdateWorkout.mockClear();

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          true
        );
        expect(mockUpdateWorkout).not.toHaveBeenCalled();
        expect(getActiveConfigSpy).not.toHaveBeenCalled();
      } finally {
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('pins createWorkout to the captured ServerConfig on the pendingCreate path during flushActiveWorkoutBeforeClear', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-create-a',
        url: 'https://create-a.example.com',
        apiKey: 'key-a',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-create-b',
        url: 'https://create-b.example.com',
        apiKey: 'key-b',
      };
      let currentConfig: storageService.ServerConfig = configA;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => currentConfig);
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => currentConfig.id);

      try {
        const pendingSession = {
          ...makeSession(),
          id: 'pending-create-pinned',
          revision: undefined,
        };
        getStore().startWorkout(pendingSession, {
          pendingCreate: {
            entryDate: '2026-03-20',
            workoutPresetId: null,
            workoutPlanAssignmentId: null,
          },
        });
        mockCreateWorkout.mockClear();
        mockUpdateWorkout.mockClear();
        mockCreateWorkout.mockImplementationOnce(async () => {
          currentConfig = configB;
          return { ...pendingSession, revision: 1 };
        });

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockCreateWorkout).toHaveBeenCalledTimes(1);
        expect(mockCreateWorkout.mock.calls[0]![0].entry_date).toBe(
          '2026-03-20'
        );
        expect(mockCreateWorkout.mock.calls[0]![1]).toEqual({
          serverConfig: configA,
        });
        expect(mockUpdateWorkout).not.toHaveBeenCalled();
      } finally {
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('atomically persists verified server set IDs alongside the committed revision when a no-base-revision PUT hits post-PUT config unavailability', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-temp-set-a',
        url: 'https://temp-set-a.example.com',
        apiKey: 'key-a',
      };
      let failConfigLookup = false;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return configA;
        });
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return configA.id;
        });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      const workoutSnapshots: string[] = [];
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          workoutSnapshots.push(value);
        }
        if (prevSetItem) return prevSetItem(key, value);
        return undefined;
      });

      try {
        // Offline-started workout (pendingCreate, no base revision) with a
        // temporary set (-1). Clear runs createWorkout (response not adopted),
        // then sends the first PUT with no base revision/receipt. That PUT
        // commits rev 2 assigning server set ID 301 while config lookup fails.
        const offlineSession: PresetSessionResponse = {
          ...makeSession(),
          id: 'offline-temp-set-unavail',
          revision: undefined,
          exercises: [
            {
              ...makeSession().exercises[0]!,
              sets: [],
            },
          ],
        };
        act(() => {
          getStore().startWorkout(offlineSession, {
            pendingCreate: {
              entryDate: '2026-03-20',
              workoutPresetId: null,
              workoutPlanAssignmentId: null,
            },
          });
          getStore().addSetToExercise('ex-uuid-1');
        });
        const tempSetId = getStore().session!.exercises[0]!.sets[0]!.id;
        expect(tempSetId).toBeLessThan(0);

        mockCreateWorkout.mockClear();
        mockUpdateWorkout.mockClear();
        mockCreateWorkout.mockResolvedValueOnce({
          ...offlineSession,
          revision: 1,
        });
        mockUpdateWorkout.mockImplementationOnce(async () => {
          // Simulate a post-PUT local edit arriving before post-PUT config
          // lookup fails transiently, while the server committed rev 2 + set 301.
          act(() => {
            getStore().updateSetField(String(tempSetId), { weight: 95 });
          });
          failConfigLookup = true;
          return {
            ...offlineSession,
            revision: 2,
            exercises: [
              {
                ...offlineSession.exercises[0]!,
                sets: [
                  {
                    ...getStore().session!.exercises[0]!.sets[0]!,
                    id: 301,
                    weight: 60,
                  },
                ],
              },
            ],
          };
        });

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockCreateWorkout).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        // Set ID 301 is persisted atomically with rev-2 guard while the post-PUT
        // edit (weight 95) remains dirty.
        expect(getStore().offlineBaseRevision).toBe(2);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().session!.exercises[0]!.sets[0]!.id).toBe(301);
        expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(95);

        // Verify the FIRST persisted snapshot carrying offlineBaseRevision: 2
        // already contains server set ID 301 and the unsaved weight edit (95).
        const parsedSnapshots = workoutSnapshots.map(
          (raw) =>
            JSON.parse(raw) as {
              state?: {
                offlineBaseRevision?: number | null;
                hasUnsavedChanges?: boolean;
                session?: PresetSessionResponse | null;
              };
            }
        );
        const firstRev2Snapshot = parsedSnapshots.find(
          (snap) => snap.state?.offlineBaseRevision === 2
        );
        expect(firstRev2Snapshot).toBeDefined();
        expect(firstRev2Snapshot!.state?.hasUnsavedChanges).toBe(true);
        expect(
          firstRev2Snapshot!.state?.session?.exercises[0]?.sets[0]?.id
        ).toBe(301);
        expect(
          firstRev2Snapshot!.state?.session?.exercises[0]?.sets[0]?.weight
        ).toBe(95);

        const persistedRaw = await AsyncStorage.getItem(
          '@SparkyFitness/active-workout'
        );
        expect(persistedRaw).toBeTruthy();

        // Simulate cold restart: drop in-memory commit state via a separate run,
        // reset store, and rehydrate from persisted AsyncStorage.
        failConfigLookup = false;
        act(() => {
          getStore().startWorkout({ ...makeSession(), id: 'restart-clear' });
        });
        await saveActiveWorkoutSession(queryClient);
        __resetActiveWorkoutStoreForTests();
        await AsyncStorage.setItem(
          '@SparkyFitness/active-workout',
          persistedRaw!
        );
        await act(async () => {
          await useActiveWorkoutStore.persist.rehydrate();
        });
        expect(getStore().sessionId).toBe('offline-temp-set-unavail');
        expect(getStore().offlineBaseRevision).toBe(2);
        expect(getStore().session!.exercises[0]!.sets[0]!.id).toBe(301);
        expect(getStore().session!.exercises[0]!.sets[0]!.weight).toBe(95);

        // Next Clear retry sends a rev-2 guarded PUT carrying server set ID 301
        // (not omitting the set ID) so the server updates row 301 in place.
        mockUpdateWorkout.mockClear();
        mockUpdateWorkout.mockResolvedValueOnce({
          ...getStore().session!,
          revision: 3,
        });
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          true
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(mockUpdateWorkout.mock.calls[0]![1].revision).toBe(2);
        expect(
          mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets![0]!.id
        ).toBe(301);
        expect(
          mockUpdateWorkout.mock.calls[0]![1].exercises![0]!.sets![0]!.weight
        ).toBe(95);
        expect(getStore().hasUnsavedChanges).toBe(false);
      } finally {
        failConfigLookup = false;
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('retries or defers durability when persisting adopted server set IDs fails after post-PUT config unavailability', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-persist-retry-a',
        url: 'https://persist-retry-a.example.com',
        apiKey: 'key-a',
      };
      let failConfigLookup = false;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return configA;
        });
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return configA.id;
        });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      let failWorkoutWrites = false;
      let workoutWriteAttempts = 0;
      const successfulWorkoutSnapshots: string[] = [];
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          workoutWriteAttempts += 1;
          if (failWorkoutWrites) {
            throw new Error('disk full');
          }
          successfulWorkoutSnapshots.push(value);
        }
        if (prevSetItem) return prevSetItem(key, value);
        return undefined;
      });

      try {
        const offlineSession: PresetSessionResponse = {
          ...makeSession(),
          id: 'offline-persist-retry',
          revision: undefined,
          exercises: [
            {
              ...makeSession().exercises[0]!,
              sets: [],
            },
          ],
        };
        act(() => {
          getStore().startWorkout(offlineSession, {
            pendingCreate: {
              entryDate: '2026-03-20',
              workoutPresetId: null,
              workoutPlanAssignmentId: null,
            },
          });
          getStore().addSetToExercise('ex-uuid-1');
        });

        mockCreateWorkout.mockClear();
        mockUpdateWorkout.mockClear();
        mockAddLog.mockClear();
        mockCreateWorkout.mockResolvedValueOnce({
          ...offlineSession,
          revision: 1,
        });
        mockUpdateWorkout.mockImplementationOnce(async () => {
          await persistActiveWorkoutStoreNow();
          failConfigLookup = true;
          failWorkoutWrites = true;
          workoutWriteAttempts = 0;
          return {
            ...offlineSession,
            revision: 2,
            exercises: [
              {
                ...offlineSession.exercises[0]!,
                sets: [
                  {
                    ...getStore().session!.exercises[0]!.sets[0]!,
                    id: 301,
                  },
                ],
              },
            ],
          };
        });

        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        // Initial adopt write + immediate durability retry both ran, and failure was logged.
        expect(workoutWriteAttempts).toBe(2);
        expect(mockAddLog).toHaveBeenCalledWith(
          expect.stringContaining('failed to durably persist post-PUT'),
          'WARNING'
        );

        // Config recovers, but snapshot persistence still fails: Clear must
        // refuse to treat the adoption as durable and must NOT send another PUT.
        failConfigLookup = false;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);

        // Once snapshot persistence recovers, Clear persists durably and
        // reconciles cleanly with 0 extra PUTs. Capture the first snapshot
        // successfully written after re-enabling writes and verify it already
        // persists offlineBaseRevision: 2 and set ID 301 before reconciliation.
        successfulWorkoutSnapshots.length = 0;
        failWorkoutWrites = false;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          true
        );
        expect(successfulWorkoutSnapshots.length).toBeGreaterThan(0);
        const firstRecoveredSnapshot = JSON.parse(
          successfulWorkoutSnapshots[0]!
        ) as {
          state?: {
            offlineBaseRevision?: number | null;
            session?: PresetSessionResponse | null;
          };
        };
        expect(firstRecoveredSnapshot.state?.offlineBaseRevision).toBe(2);
        expect(
          firstRecoveredSnapshot.state?.session?.exercises[0]?.sets[0]?.id
        ).toBe(301);
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(false);
        expect(getStore().session!.exercises[0]!.sets[0]!.id).toBe(301);
      } finally {
        failConfigLookup = false;
        failWorkoutWrites = false;
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });

    it('rechecks the pinned server after recovery persistence succeeds before consuming the pending response', async () => {
      const configA: storageService.ServerConfig = {
        id: 'cfg-recheck-a',
        url: 'https://recheck-a.example.com',
        apiKey: 'key-a',
      };
      const configB: storageService.ServerConfig = {
        id: 'cfg-recheck-b',
        url: 'https://recheck-b.example.com',
        apiKey: 'key-b',
      };
      let currentConfig: storageService.ServerConfig = configA;
      let failConfigLookup = false;
      const getActiveConfigSpy = jest
        .spyOn(storageService, 'getActiveServerConfig')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return currentConfig;
        });
      const getActiveConfigIdSpy = jest
        .spyOn(storageService, 'getActiveServerConfigId')
        .mockImplementation(async () => {
          if (failConfigLookup) {
            throw new Error('transient secure storage failure');
          }
          return currentConfig.id;
        });

      const setItemMock = AsyncStorage.setItem as jest.Mock;
      const prevSetItem = setItemMock.getMockImplementation();
      let failWorkoutWrites = false;
      let onNextWorkoutWriteSuccess: (() => void) | null = null;
      setItemMock.mockImplementation(async (key: string, value: string) => {
        if (key === '@SparkyFitness/active-workout') {
          if (failWorkoutWrites) {
            throw new Error('disk full');
          }
          if (prevSetItem) await prevSetItem(key, value);
          if (onNextWorkoutWriteSuccess != null) {
            const hook = onNextWorkoutWriteSuccess;
            onNextWorkoutWriteSuccess = null;
            hook();
          }
          return undefined;
        }
        if (prevSetItem) return prevSetItem(key, value);
        return undefined;
      });

      const setupPendingNeedsDurable = async (id: string) => {
        currentConfig = configA;
        failConfigLookup = false;
        failWorkoutWrites = false;
        onNextWorkoutWriteSuccess = null;
        const offlineSession: PresetSessionResponse = {
          ...makeSession(),
          id,
          revision: undefined,
          exercises: [
            {
              ...makeSession().exercises[0]!,
              sets: [],
            },
          ],
        };
        act(() => {
          getStore().startWorkout(offlineSession, {
            pendingCreate: {
              entryDate: '2026-03-20',
              workoutPresetId: null,
              workoutPlanAssignmentId: null,
            },
          });
          getStore().addSetToExercise('ex-uuid-1');
        });
        mockCreateWorkout.mockClear();
        mockUpdateWorkout.mockClear();
        mockCreateWorkout.mockResolvedValueOnce({
          ...offlineSession,
          revision: 1,
        });
        mockUpdateWorkout.mockImplementationOnce(async () => {
          await persistActiveWorkoutStoreNow();
          failConfigLookup = true;
          failWorkoutWrites = true;
          return {
            ...offlineSession,
            revision: 2,
            exercises: [
              {
                ...offlineSession.exercises[0]!,
                sets: [
                  {
                    ...getStore().session!.exercises[0]!.sets[0]!,
                    id: 301,
                  },
                ],
              },
            ],
          };
        });
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
      };

      try {
        // Case 1: Active server switches A -> B during recovery persistence wait.
        // Autosave must refuse to adopt A's pending response, keep the workout
        // bound to A across a second Clear attempt while B stays active (0 PUTs
        // to B), and reconcile cleanly without another PUT once A is active again.
        await setupPendingNeedsDurable('recheck-switch-during-persist');
        failConfigLookup = false;
        failWorkoutWrites = false;
        onNextWorkoutWriteSuccess = () => {
          currentConfig = configB;
        };
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().session?.revision).toBeUndefined();

        // Second Clear attempt while server B remains active must STILL reject
        // without sending A's workout body to B.
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);
        expect(getStore().session?.revision).toBeUndefined();

        // Switching back to original owner A reconciles A's confirmed response
        // cleanly without repeating the PUT.
        currentConfig = configA;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          true
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(false);
        expect(getStore().session?.revision).toBe(2);

        // Case 2: Config lookup becomes transiently unavailable during recovery
        // persistence wait. Pending commit is retained and reconciles on next
        // retry without sending another PUT.
        await setupPendingNeedsDurable('recheck-unavail-during-persist');
        failConfigLookup = false;
        failWorkoutWrites = false;
        onNextWorkoutWriteSuccess = () => {
          failConfigLookup = true;
        };
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          false
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(true);

        failConfigLookup = false;
        await expect(flushActiveWorkoutBeforeClear(queryClient)).resolves.toBe(
          true
        );
        expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
        expect(getStore().hasUnsavedChanges).toBe(false);
        expect(getStore().session?.revision).toBe(2);
      } finally {
        failConfigLookup = false;
        failWorkoutWrites = false;
        onNextWorkoutWriteSuccess = null;
        if (prevSetItem) {
          setItemMock.mockImplementation(prevSetItem);
        } else {
          setItemMock.mockReset();
        }
        getActiveConfigSpy.mockRestore();
        getActiveConfigIdSpy.mockRestore();
      }
    });
  });

  describe('409 conflict resolution (#4092)', () => {
    it('tracks 409 conflicts and saves local edits with the fresh server revision on resolveConflictWithLocalCopy', async () => {
      const serverRev1 = { ...makeSession(), revision: 1 };
      act(() => {
        getStore().startWorkout(serverRev1);
        getStore().updateSetField('101', { weight: 80 });
      });

      const serverRev3WithDifferentEdit: PresetSessionResponse = {
        ...makeSession(),
        revision: 3,
      };
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));
      mockGetWorkout.mockResolvedValue(serverRev3WithDifferentEdit);

      const { result } = renderAutosave();

      await act(async () => {
        await expect(result.current.flush()).resolves.toBe(false);
      });
      expect(result.current.wasLastFailureConflict()).toBe(true);

      const savedRev4: PresetSessionResponse = {
        ...getStore().session!,
        revision: 4,
      };
      mockUpdateWorkout.mockResolvedValueOnce(savedRev4);

      await act(async () => {
        await expect(
          result.current.resolveConflictWithLocalCopy()
        ).resolves.toBe(true);
      });
      expect(result.current.wasLastFailureConflict()).toBe(false);
      expect(mockUpdateWorkout).toHaveBeenLastCalledWith(
        'session-1',
        expect.objectContaining({
          revision: 3,
        })
      );
      expect(getStore().hasUnsavedChanges).toBe(false);
      expect(getStore().session?.revision).toBe(4);
    });

    it('recreates local sets deleted on the server without stale IDs and preserves baseline on failure', async () => {
      const serverRev1 = { ...makeSession(), revision: 1 };
      act(() => {
        getStore().startWorkout(serverRev1);
        getStore().updateSetField('101', { weight: 85 });
        useActiveWorkoutStore.setState({ offlineBaseRevision: 1 });
      });

      // Server copy at rev 3 no longer has set 101.
      const serverRev3Without101: PresetSessionResponse = {
        ...makeSession(),
        revision: 3,
        exercises: makeSession().exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.filter((s) => s.id !== 101),
        })),
      };
      mockGetWorkout.mockResolvedValue(serverRev3Without101);
      // First explicit resolution attempt fails with 409; baseline must stay at 1.
      mockUpdateWorkout.mockRejectedValueOnce(new ApiError('conflict', 409));

      const { result } = renderAutosave();
      await act(async () => {
        await expect(
          result.current.resolveConflictWithLocalCopy()
        ).resolves.toBe(false);
      });
      expect(result.current.wasLastFailureConflict()).toBe(true);
      expect(getStore().offlineBaseRevision).toBe(1);

      // Second attempt succeeds; set 101 is sent without id so the server recreates it.
      mockUpdateWorkout.mockResolvedValueOnce({
        ...makeSession(),
        revision: 4,
      });
      await act(async () => {
        await expect(
          result.current.resolveConflictWithLocalCopy()
        ).resolves.toBe(true);
      });
      const lastPayload = mockUpdateWorkout.mock.calls.at(-1)?.[1];
      expect(lastPayload?.revision).toBe(3);
      expect(lastPayload?.exercises?.[0]?.sets?.[0]?.id).toBeUndefined();
      expect(lastPayload?.exercises?.[0]?.sets?.[0]?.weight).toBe(85);
      expect(getStore().offlineBaseRevision).toBeNull();
      expect(getStore().session?.revision).toBe(4);
    });
  });
});
