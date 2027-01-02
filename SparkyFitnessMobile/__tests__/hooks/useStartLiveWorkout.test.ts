import { act, renderHook, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import type { PresetSessionResponse } from '@workspace/shared';
import {
  __resetLiveWorkoutStartForTests,
  armWatchForActiveSession,
  syncWatchIntervalTiming,
  useStartLiveWorkout,
} from '../../src/hooks/useStartLiveWorkout';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import { createWorkout } from '../../src/services/api/exerciseApi';
import { invalidateExerciseCache } from '../../src/hooks/invalidateExerciseCache';
import { ensureNotificationPermission } from '../../src/services/notifications';
import { flushActiveWorkoutBeforeClear } from '../../src/hooks/useActiveWorkoutAutosave';
import { getActiveServerConfig } from '../../src/services/storage';
import {
  gymMachinesQueryKey,
  plateInventoryQueryKey,
  preferencesQueryKey,
  serverConnectionQueryKey,
} from '../../src/hooks/queryKeys';
import { queryClient as appQueryClient } from '../../src/hooks/queryClient';
import { fetchPlateInventory } from '../../src/services/api/plateInventoryApi';
import { fetchGymMachines } from '../../src/services/api/gymMachinesApi';
import { fetchExerciseEquipmentLinks } from '../../src/services/api/exerciseEquipmentLinkApi';
import { fetchPreferences } from '../../src/services/api/preferencesApi';
import { defaultWorkoutName } from '../../src/hooks/useWorkoutForm';
import { getTodayDate } from '../../src/utils/dateUtils';
import { buildSingleExerciseStartPayload } from '../../src/utils/workoutSession';
import { ApiError } from '../../src/services/api/errors';
import { putCacheRows } from '../../src/offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  PACK_COMPLETED_KEY,
  SINGLE_DOCUMENT_KEY,
} from '../../src/offline/collections';
import { __setOfflineDbForTests } from '../../src/offline/db';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import type { OfflineDb } from '../../src/offline/types';
import { createTestDb } from '../helpers/offlineTestDb';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/exerciseApi', () => ({
  createWorkout: jest.fn(),
}));

jest.mock('../../src/services/api/plateInventoryApi', () => ({
  fetchPlateInventory: jest.fn(async () => ({ inventory: null })),
}));

jest.mock('../../src/services/api/gymMachinesApi', () => ({
  fetchGymMachines: jest.fn(async () => []),
}));

jest.mock('../../src/services/api/exerciseEquipmentLinkApi', () => ({
  fetchExerciseEquipmentLinks: jest.fn(async () => ({ links: [] })),
}));

jest.mock('../../src/services/api/preferencesApi', () => ({
  ...jest.requireActual('../../src/services/api/preferencesApi'),
  fetchPreferences: jest.fn(async () => ({ default_weight_unit: 'kg' })),
}));

jest.mock('../../src/hooks/invalidateExerciseCache', () => ({
  invalidateExerciseCache: jest.fn(),
}));

jest.mock('../../src/services/notifications', () => ({
  ensureNotificationPermission: jest.fn(async () => true),
  maybePromptForExactAlarmPermission: jest.fn(async () => undefined),
  scheduleRestNotification: jest.fn(async () => 'notif-abc'),
  cancelScheduledNotification: jest.fn(async () => undefined),
  fireRestCompleteCue: jest.fn(),
}));

jest.mock('../../src/hooks/useActiveWorkoutAutosave', () => ({
  flushActiveWorkoutBeforeClear: jest.fn(async () => true),
}));

jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: jest.fn(),
  getActiveServerConfigId: jest.fn(async () => 's1'),
}));

const mockWatchReachabilityListeners = new Set<() => void>();

jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: {
    isSupported: jest.fn(() => true),
    isPaired: jest.fn(() => true),
    startWorkout: jest.fn(),
    stopWorkout: jest.fn(),
    updateIntervalTiming: jest.fn(),
    addListener: jest.fn((event: string, listener: () => void) => {
      if (event === 'onReachabilityChange') {
        mockWatchReachabilityListeners.add(listener);
      }
      return {
        remove: jest.fn(() => {
          mockWatchReachabilityListeners.delete(listener);
        }),
      };
    }),
  },
}));

const mockWatch = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: {
      isSupported: jest.Mock;
      isPaired: jest.Mock;
      startWorkout: jest.Mock;
      stopWorkout: jest.Mock;
      updateIntervalTiming: jest.Mock;
      addListener: jest.Mock;
    };
  }
).default;
const mockStartWorkout = mockWatch.startWorkout;
const mockStopWorkout = mockWatch.stopWorkout;
const mockUpdateIntervalTiming = mockWatch.updateIntervalTiming;

const mockCreateWorkout = createWorkout as jest.MockedFunction<
  typeof createWorkout
>;
const mockInvalidate = invalidateExerciseCache as jest.MockedFunction<
  typeof invalidateExerciseCache
>;
const mockEnsurePermission =
  ensureNotificationPermission as jest.MockedFunction<
    typeof ensureNotificationPermission
  >;
const mockToastShow = Toast.show as jest.MockedFunction<typeof Toast.show>;
const mockFlushBeforeClear =
  flushActiveWorkoutBeforeClear as jest.MockedFunction<
    typeof flushActiveWorkoutBeforeClear
  >;
const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;

const EXERCISES = buildSingleExerciseStartPayload({
  id: 'ex-1',
  modality: null,
  category: null,
});

const SERVER_CONFIG = {
  id: 'config-1',
  url: 'https://example.com',
  apiKey: 'key',
};

function makeSession(): PresetSessionResponse {
  return {
    type: 'preset',
    id: 'session-1',
    entry_date: getTodayDate(),
    workout_preset_id: null,
    name: 'Push Day',
    description: null,
    notes: null,
    source: 'sparky',
    total_duration_minutes: 0,
    activity_details: [],
    exercises: [
      {
        id: 'ex-uuid-1',
        exercise_id: 'ex-1',
        duration_minutes: 0,
        calories_burned: 0,
        entry_date: getTodayDate(),
        notes: null,
        distance: null,
        avg_heart_rate: null,
        source: null,
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          calories_per_hour: 400,
          images: [],
        } as any,
        activity_details: [],
        sets: [
          {
            id: 101,
            set_number: 1,
            set_type: 'normal',
            reps: null,
            weight: null,
            duration: null,
            rest_time: 90,
            notes: null,
            rpe: null,
          },
        ],
      } as any,
    ],
  };
}

function setup({ connected = true, focused = true } = {}) {
  const queryClient = createTestQueryClient();
  if (connected) queryClient.setQueryData(serverConnectionQueryKey, true);
  const navigation = {
    replace: jest.fn(),
    navigate: jest.fn(),
    isFocused: jest.fn(() => focused),
  };
  const { result } = renderHook(() => useStartLiveWorkout(navigation), {
    wrapper: createQueryWrapper(queryClient),
  });
  return { result, navigation, queryClient };
}

describe('useStartLiveWorkout', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockWatchReachabilityListeners.clear();
    mockWatch.isSupported.mockReturnValue(true);
    mockWatch.isPaired.mockReturnValue(true);
    __resetActiveWorkoutStoreForTests();
    __resetLiveWorkoutStartForTests();
    // The start reads the plate inventory through the app's query client.
    appQueryClient.removeQueries({ queryKey: plateInventoryQueryKey });
    appQueryClient.removeQueries({ queryKey: preferencesQueryKey });
    appQueryClient.removeQueries({ queryKey: gymMachinesQueryKey });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockCreateWorkout.mockResolvedValue(makeSession());
    mockGetActiveServerConfig.mockResolvedValue(SERVER_CONFIG);
  });

  afterEach(() => {
    __resetLiveWorkoutStartForTests();
    jest.useRealTimers();
    alertSpy.mockRestore();
  });

  it('creates a session for today, seeds the store, and replaces to ActiveWorkout', async () => {
    const { result, navigation, queryClient } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({
        name: 'Push Day',
        exercises: EXERCISES,
      });
    });

    expect(mockCreateWorkout).toHaveBeenCalledWith(
      {
        // Made on the phone, so a repeated create cannot make two workouts.
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        name: 'Push Day',
        entry_date: getTodayDate(),
        source: 'sparky',
        exercises: EXERCISES,
      },
      { timeoutMs: 5_000, serverConfig: SERVER_CONFIG }
    );
    expect(mockInvalidate).toHaveBeenCalledWith(queryClient, getTodayDate());
    expect(mockEnsurePermission).toHaveBeenCalled();

    const store = useActiveWorkoutStore.getState();
    expect(store.sessionId).toBe('session-1');
    expect(store.createdByLiveStart).toBe(true);
    expect(navigation.replace).toHaveBeenCalledWith('ActiveWorkout');
  });

  it('lets only one caller create a session when the phone and the watch start together', async () => {
    let resolveCreate: (session: PresetSessionResponse) => void = () =>
      undefined;
    mockCreateWorkout.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
    );
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(serverConnectionQueryKey, true);
    const navigation = {
      replace: jest.fn(),
      navigate: jest.fn(),
      isFocused: jest.fn(() => false),
    };
    const phone = renderHook(() => useStartLiveWorkout(navigation), {
      wrapper: createQueryWrapper(queryClient),
    });
    const watch = renderHook(() => useStartLiveWorkout(navigation), {
      wrapper: createQueryWrapper(queryClient),
    });

    let phoneDone: Promise<void> = Promise.resolve();
    act(() => {
      phoneDone = phone.result.current.startLiveWorkout({
        name: 'Push Day',
        exercises: EXERCISES,
      });
    });
    await act(async () => {
      await watch.result.current.startLiveWorkout({
        name: 'Pull Day',
        exercises: EXERCISES,
      });
    });
    expect(mockCreateWorkout).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreate(makeSession());
      await phoneDone;
    });
    expect(mockCreateWorkout).toHaveBeenCalledTimes(1);
    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
  });

  it('arms the watch with the interval format, cap, and start time', async () => {
    const { result } = setup();
    const before = Date.now();

    await act(async () => {
      await result.current.startLiveWorkout({
        name: 'Push Day',
        exercises: EXERCISES,
        workoutFormat: 'amrap',
        timeCapSeconds: 720,
      });
    });

    expect(mockStartWorkout).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        workoutFormat: 'amrap',
        timeCapSeconds: 720,
        startedAt: expect.any(String),
        armedAt: expect.any(String),
        capEndsAt: expect.any(String),
      })
    );
    const payload = mockStartWorkout.mock.calls[0][0];
    const startedAt = Date.parse(payload.startedAt as string);
    expect(startedAt).toBeGreaterThanOrEqual(before);
    expect(startedAt).toBeLessThanOrEqual(Date.now());
    // The phone leads the cap with a 5s countdown, so 0:00 is cap + 5s.
    expect(Date.parse(payload.capEndsAt as string) - startedAt).toBe(
      (720 + 5) * 1000
    );
    // The arm time the phone's later target updates are tagged with.
    expect(useActiveWorkoutStore.getState().watchArmedAt).toBe(
      Date.parse(payload.armedAt as string)
    );
  });

  it('freezes the watch cap on pause and sends the pause length on resume', () => {
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    syncWatchIntervalTiming({
      paused: true,
      pausedAtMs: Date.parse('2026-09-25T15:00:00.000Z'),
    });
    const paused = mockUpdateIntervalTiming.mock.calls.at(-1)?.[0];
    expect(paused).toEqual(
      expect.objectContaining({
        sessionId: 'session-1',
        paused: true,
        pausedAt: '2026-09-25T15:00:00.000Z',
        excludedPauseMs: 0,
      })
    );

    syncWatchIntervalTiming({ paused: false, pauseDurationMs: 12_000 });
    const resumed = mockUpdateIntervalTiming.mock.calls.at(-1)?.[0];
    expect(resumed).toEqual(
      expect.objectContaining({
        sessionId: 'session-1',
        paused: false,
        excludedPauseMs: 12_000,
        revision: (paused.revision as number) + 1,
      })
    );
    expect(resumed.pausedAt).toBeUndefined();
    expect(useActiveWorkoutStore.getState().watchIntervalRevision).toBe(
      resumed.revision
    );
    expect(useActiveWorkoutStore.getState().watchExcludedPauseMs).toBe(12_000);

    syncWatchIntervalTiming({ paused: false, pauseDurationMs: -5_000 });
    const afterRollback = mockUpdateIntervalTiming.mock.calls.at(-1)?.[0];
    expect(afterRollback.excludedPauseMs).toBe(12_000);
    expect(afterRollback.revision).toBe((resumed.revision as number) + 1);
    expect(useActiveWorkoutStore.getState().watchIntervalRevision).toBe(
      afterRollback.revision
    );
  });

  it('tells the watch when the store pauses and resumes', () => {
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        workoutFormat: 'amrap',
        timeCapSeconds: 60,
      });
      useActiveWorkoutStore.getState().pauseInterval();
    });

    expect(mockUpdateIntervalTiming).toHaveBeenCalledWith(
      expect.objectContaining({ paused: true, sessionId: 'session-1' })
    );

    act(() => {
      useActiveWorkoutStore.getState().resumeInterval();
    });

    expect(mockUpdateIntervalTiming).toHaveBeenLastCalledWith(
      expect.objectContaining({
        paused: false,
        sessionId: 'session-1',
      })
    );
  });

  it('strips planned weight/reps/duration from the create payload and seeds them as the store plan', async () => {
    const { result } = setup();
    const plannedExercises = [
      {
        ...EXERCISES[0],
        sets: [{ ...EXERCISES[0].sets[0], weight: 80, reps: 5, duration: 90 }],
      },
    ];

    await act(async () => {
      await result.current.startLiveWorkout({
        name: 'Push Day',
        exercises: plannedExercises,
      });
    });

    // Sets are created empty — the plan is an assumption, not a result.
    expect(mockCreateWorkout).toHaveBeenCalledWith(
      expect.objectContaining({
        exercises: [
          expect.objectContaining({
            sets: [
              expect.objectContaining({
                weight: null,
                reps: null,
                duration: null,
                distance: null,
              }),
            ],
          }),
        ],
      }),
      { timeoutMs: 5_000, serverConfig: SERVER_CONFIG }
    );
    // The plan lands keyed to the created session's set ids for placeholders.
    expect(useActiveWorkoutStore.getState().plannedSetValues).toEqual({
      '101': { weight: 80, reps: 5, duration: 90, distance: null },
    });
  });

  it('marks the store plan to show before last session when "Use planned values as placeholders" is on (#3417)', async () => {
    useAppPreferencesStore.getState().setPlannedValuesAsPlaceholders(true);
    try {
      const { result } = setup();
      const plannedExercises = [
        {
          ...EXERCISES[0],
          sets: [{ ...EXERCISES[0].sets[0], weight: 110, reps: 5 }],
        },
      ];

      await act(async () => {
        await result.current.startLiveWorkout({
          name: 'Push Day',
          exercises: plannedExercises,
        });
      });

      expect(useActiveWorkoutStore.getState().plannedSetValues).toEqual({
        '101': {
          weight: 110,
          reps: 5,
          duration: null,
          distance: null,
          preferOverHistory: true,
        },
      });
    } finally {
      __resetAppPreferencesStoreForTests();
    }
  });

  it('forwards the source preset link with the active server config id into the store', async () => {
    const { result } = setup();
    mockGetActiveServerConfig.mockResolvedValue({
      id: 'config-1',
      url: 'https://example.com',
      apiKey: 'key',
    });

    await act(async () => {
      await result.current.startLiveWorkout({
        name: 'Push Day',
        exercises: EXERCISES,
        sourcePresetId: 42,
      });
    });

    const store = useActiveWorkoutStore.getState();
    expect(store.sourcePresetId).toBe(42);
    expect(store.sourceServerConfigId).toBe('config-1');
    // Also tags the created session server-side (recentSessions stats
    // scoping), independent of the client-supplied exercises.
    expect(mockCreateWorkout).toHaveBeenCalledWith(
      expect.objectContaining({ workout_preset_id: 42 }),
      {
        timeoutMs: 5_000,
        serverConfig: expect.objectContaining({ id: 'config-1' }),
      }
    );
  });

  it('binds an ad hoc workout to its server without setting a preset link', async () => {
    const { result } = setup();
    const serverConfig = {
      id: 'config-1',
      url: 'https://example.com',
      apiKey: 'key',
    };
    mockGetActiveServerConfig.mockResolvedValue(serverConfig);

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(useActiveWorkoutStore.getState().sourcePresetId).toBeNull();
    expect(useActiveWorkoutStore.getState().sourceServerConfigId).toBe(
      'config-1'
    );
    expect(mockCreateWorkout).toHaveBeenCalledWith(
      expect.not.objectContaining({ workout_preset_id: expect.anything() }),
      { timeoutMs: 5_000, serverConfig }
    );
  });

  it("fixes the person's own bar into the live config on a cold cache (#3835)", async () => {
    // Nothing cached yet: the start reads the saved inventory (a 15 kg bar)
    // before it builds the configs, rather than taking the standard 20 kg.
    jest.mocked(fetchPlateInventory).mockResolvedValueOnce({
      inventory: {
        id: 'inv-1',
        user_id: 'user-1',
        weight_unit: 'kg',
        bars: [{ id: 'b1', name: null, kind: 'barbell', weight: 15 }],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
        created_at: '2026-11-01T00:00:00Z',
        updated_at: '2026-11-01T00:00:00Z',
      },
    });
    const session = makeSession();
    session.exercises[0]!.exercise_snapshot = {
      ...session.exercises[0]!.exercise_snapshot!,
      equipment: ['Barbell'],
    } as never;
    mockCreateWorkout.mockResolvedValueOnce(session);
    const { result } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({
        exercises: EXERCISES,
        exerciseConfigs: [{}],
      });
    });

    expect(fetchPlateInventory).toHaveBeenCalledTimes(1);
    expect(
      useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
    ).toMatchObject({ warmup_bar_kg: 15 });
    // The machines are read too, so the watch plan can tell a plate-loaded
    // machine named in the equipment from a bar.
    expect(fetchGymMachines).toHaveBeenCalledTimes(1);
  });

  it('reads a link an edit made stale instead of using the cached one', async () => {
    jest.mocked(fetchPlateInventory).mockResolvedValueOnce({
      inventory: {
        id: 'inv-1',
        user_id: 'user-1',
        weight_unit: 'kg',
        bars: [
          { id: 'b1', name: null, kind: 'barbell', weight: 15 },
          { id: 'ssb', name: 'Safety squat bar', kind: 'other', weight: 30 },
        ],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
        created_at: '2026-11-01T00:00:00Z',
        updated_at: '2026-11-01T00:00:00Z',
      },
    });
    // The cache still names the old bar; an edit then marked it stale while
    // no screen watched it.
    appQueryClient.setQueryData(['exerciseEquipmentLinks'], {
      links: [{ exercise_id: 'ex-1', bar_id: 'b1', gym_machine_id: null }],
    });
    await appQueryClient.invalidateQueries({
      queryKey: ['exerciseEquipmentLinks'],
    });
    jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValueOnce({
      links: [{ exercise_id: 'ex-1', bar_id: 'ssb', gym_machine_id: null }],
    });
    const session = makeSession();
    session.exercises[0]!.exercise_snapshot = {
      ...session.exercises[0]!.exercise_snapshot!,
      equipment: ['Barbell'],
    } as never;
    mockCreateWorkout.mockResolvedValueOnce(session);
    const { result } = setup();

    try {
      await act(async () => {
        await result.current.startLiveWorkout({
          exercises: EXERCISES,
          exerciseConfigs: [{}],
        });
      });

      expect(fetchExerciseEquipmentLinks).toHaveBeenCalledTimes(1);
      expect(
        useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
      ).toMatchObject({ warmup_bar_kg: 30 });
    } finally {
      appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
    }
  });

  it('reads plates and bars a save made stale, so a remembered new bar is found', async () => {
    const inventory = (bars: { id: string; weight: number }[]) => ({
      id: 'inv-1',
      user_id: 'user-1',
      weight_unit: 'kg' as const,
      bars: bars.map((bar) => ({
        ...bar,
        name: null,
        kind: 'barbell' as const,
      })),
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-01T00:00:00Z',
    });
    // The cache predates the new bar; saving it marked the cache stale while
    // no screen watched it.
    appQueryClient.setQueryData(plateInventoryQueryKey, {
      inventory: inventory([{ id: 'b1', weight: 15 }]),
    });
    await appQueryClient.invalidateQueries({
      queryKey: plateInventoryQueryKey,
    });
    jest.mocked(fetchPlateInventory).mockResolvedValueOnce({
      inventory: inventory([
        { id: 'b1', weight: 15 },
        { id: 'new', weight: 25 },
      ]),
    });
    jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValueOnce({
      links: [{ exercise_id: 'ex-1', bar_id: 'new', gym_machine_id: null }],
    });
    const session = makeSession();
    session.exercises[0]!.exercise_snapshot = {
      ...session.exercises[0]!.exercise_snapshot!,
      equipment: ['Barbell'],
    } as never;
    mockCreateWorkout.mockResolvedValueOnce(session);
    const { result } = setup();

    try {
      await act(async () => {
        await result.current.startLiveWorkout({
          exercises: EXERCISES,
          exerciseConfigs: [{}],
        });
      });

      expect(fetchPlateInventory).toHaveBeenCalledTimes(1);
      expect(
        useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
      ).toMatchObject({ warmup_bar_kg: 25 });
    } finally {
      appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
    }
  });

  describe('when the plates and bars cannot be read again at start', () => {
    const cachedInventory = () => ({
      id: 'inv-1',
      user_id: 'user-1',
      weight_unit: 'kg' as const,
      bars: [{ id: 'b1', name: null, kind: 'barbell' as const, weight: 15 }],
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-01T00:00:00Z',
    });

    const startWithStaleCache = async () => {
      appQueryClient.setQueryData(plateInventoryQueryKey, {
        inventory: cachedInventory(),
      });
      await appQueryClient.invalidateQueries({
        queryKey: plateInventoryQueryKey,
      });
      jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValueOnce({
        links: [{ exercise_id: 'ex-1', bar_id: 'b1', gym_machine_id: null }],
      });
      const session = makeSession();
      session.exercises[0]!.exercise_snapshot = {
        ...session.exercises[0]!.exercise_snapshot!,
        equipment: ['Barbell'],
      } as never;
      mockCreateWorkout.mockResolvedValueOnce(session);
      const { result } = setup();
      try {
        await act(async () => {
          await result.current.startLiveWorkout({
            exercises: EXERCISES,
            exerciseConfigs: [{}],
          });
        });
      } finally {
        appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
      }
    };

    it('keeps the cached bar when the read fails', async () => {
      // Every attempt fails (the app retries a failed read once).
      jest.mocked(fetchPlateInventory).mockRejectedValue(new Error('offline'));
      try {
        await startWithStaleCache();
      } finally {
        jest
          .mocked(fetchPlateInventory)
          .mockImplementation(async () => ({ inventory: null }));
      }
      expect(
        useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
      ).toMatchObject({ warmup_bar_kg: 15 });
    });

    it('does not wait on a read that never answers, and keeps the cached bar', async () => {
      jest
        .mocked(fetchPlateInventory)
        .mockImplementationOnce(() => new Promise(() => {}));
      await startWithStaleCache();
      expect(
        useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
      ).toMatchObject({ warmup_bar_kg: 15 });
    });

    it('waits for a slow first read when nothing is cached, and uses its bar', async () => {
      appQueryClient.removeQueries({ queryKey: plateInventoryQueryKey });
      // Answers after the 2 s a refresh of a cached copy may take.
      jest
        .mocked(fetchPlateInventory)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) =>
              setTimeout(() => resolve({ inventory: cachedInventory() }), 2_300)
            )
        );
      jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValueOnce({
        links: [{ exercise_id: 'ex-1', bar_id: 'b1', gym_machine_id: null }],
      });
      const session = makeSession();
      session.exercises[0]!.exercise_snapshot = {
        ...session.exercises[0]!.exercise_snapshot!,
        equipment: ['Barbell'],
      } as never;
      mockCreateWorkout.mockResolvedValueOnce(session);
      const { result } = setup();
      try {
        await act(async () => {
          await result.current.startLiveWorkout({
            exercises: EXERCISES,
            exerciseConfigs: [{}],
          });
        });
      } finally {
        appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
      }
      // The person's 15 kg bar, not the standard 20 kg one.
      expect(
        useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
      ).toMatchObject({ warmup_bar_kg: 15 });
    });
  });

  it('fixes the warm-up step in pounds on a cold cache (#3835)', async () => {
    // Nothing cached yet (a start from the watch before any screen loaded
    // preferences): the start reads the account's unit before it builds the
    // configs, so a lifter in pounds gets the 5 lb step and the 45 lb bar,
    // not the kg step of 2.5.
    jest
      .mocked(fetchPreferences)
      .mockResolvedValueOnce({ default_weight_unit: 'lbs' } as never);
    const session = makeSession();
    session.exercises[0]!.exercise_snapshot = {
      ...session.exercises[0]!.exercise_snapshot!,
      equipment: ['Barbell'],
    } as never;
    mockCreateWorkout.mockResolvedValueOnce(session);
    const { result } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({
        exercises: EXERCISES,
        exerciseConfigs: [{}],
      });
    });

    expect(fetchPreferences).toHaveBeenCalledTimes(1);
    const config =
      useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1'];
    expect(config?.warmup_increment).toBe(5);
    expect(config?.warmup_bar_kg).toBeCloseTo(45 * 0.45359237, 4);
  });

  it('keeps the kg step when preferences cannot be read at a start', async () => {
    jest
      .mocked(fetchPreferences)
      .mockRejectedValueOnce(new Error('offline, nothing saved'));
    const { result } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({
        exercises: EXERCISES,
        exerciseConfigs: [{}],
      });
    });

    expect(
      useActiveWorkoutStore.getState().exerciseConfigs['ex-uuid-1']
    ).toMatchObject({ warmup_increment: 2.5 });
  });

  it('defaults the name to the dated workout name when omitted', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(mockCreateWorkout).toHaveBeenCalledWith(
      expect.objectContaining({ name: defaultWorkoutName(getTodayDate()) }),
      { timeoutMs: 5_000, serverConfig: SERVER_CONFIG }
    );
  });

  it('seeds the store before dispatching the replace', async () => {
    const { result, navigation } = setup();
    let sessionIdAtReplace: string | null = null;
    navigation.replace.mockImplementation(() => {
      sessionIdAtReplace = useActiveWorkoutStore.getState().sessionId;
    });

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(sessionIdAtReplace).toBe('session-1');
  });

  it('alerts and does not create when no server is set up', async () => {
    mockGetActiveServerConfig.mockResolvedValue(null);
    const { result, navigation } = setup({ connected: false });

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(alertSpy).toHaveBeenCalledWith(
      'No Server Connected',
      expect.any(String)
    );
    expect(mockCreateWorkout).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('toasts and leaves the store idle when there is no active server config', async () => {
    mockGetActiveServerConfig.mockResolvedValue(null);
    const { result, navigation } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(mockToastShow).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Failed to save workout',
      text2: 'Please try again.',
    });
    expect(mockCreateWorkout).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
    expect(result.current.isStarting).toBe(false);
  });

  it('toasts and leaves the store idle when reading the active server config rejects', async () => {
    mockGetActiveServerConfig.mockRejectedValue(
      new Error('keychain unavailable')
    );
    const { result, navigation } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(mockToastShow).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Failed to save workout',
      text2: 'Please try again.',
    });
    expect(mockCreateWorkout).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
    expect(result.current.isStarting).toBe(false);
  });

  describe('with a server that is set up but not answering', () => {
    let db: OfflineDb & { close(): void };

    beforeEach(async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        id: 's1',
        url: 'https://sparky.example',
      } as never);
      db = await createTestDb();
      __setOfflineDbForTests(db);
    });

    afterEach(() => {
      __setOfflineDbForTests(null);
      db.close();
    });

    const prepareOffline = () =>
      Promise.all([
        putCacheRows(db, 's1', CACHE_COLLECTIONS.pack, [
          { key: PACK_COMPLETED_KEY, payload: {} },
        ]),
        putCacheRows(db, 's1', CACHE_COLLECTIONS.preferences, [
          { key: SINGLE_DOCUMENT_KEY, payload: { default_weight_unit: 'kg' } },
        ]),
        putCacheRows(db, 's1', CACHE_COLLECTIONS.exercise, [
          {
            key: 'ex-1',
            name: 'Bench Press',
            payload: { id: 'ex-1', name: 'Bench Press', category: null },
          },
        ]),
      ]);

    it('starts the workout on this phone, to be created on the server later', async () => {
      await prepareOffline();
      const { result, navigation } = setup({ connected: false });

      await act(async () => {
        await result.current.startLiveWorkout({
          name: 'Push Day',
          exercises: EXERCISES,
        });
      });

      expect(mockCreateWorkout).not.toHaveBeenCalled();
      const store = useActiveWorkoutStore.getState();
      expect(store.sessionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(store.session?.exercises[0]?.exercise_snapshot?.name).toBe(
        'Bench Press'
      );
      expect(store.pendingCreate).toEqual({
        entryDate: getTodayDate(),
        workoutPresetId: null,
        workoutPlanAssignmentId: null,
      });
      expect(store.hasUnsavedChanges).toBe(true);
      expect(navigation.replace).toHaveBeenCalledWith('ActiveWorkout');
    });

    it('refuses until this phone has been prepared for offline use', async () => {
      const { result, navigation } = setup({ connected: false });

      await act(async () => {
        await result.current.startLiveWorkout({ exercises: EXERCISES });
      });

      expect(alertSpy).toHaveBeenCalledWith(
        'Not ready for offline workouts yet',
        expect.any(String)
      );
      expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(result.current.isStarting).toBe(false);
    });

    it('starts on this phone when the server stops answering during the start', async () => {
      await prepareOffline();
      mockCreateWorkout.mockRejectedValue(
        new TypeError('Network request failed')
      );
      const { result } = setup();

      await act(async () => {
        await result.current.startLiveWorkout({ exercises: EXERCISES });
      });

      expect(mockCreateWorkout).toHaveBeenCalledTimes(1);
      const store = useActiveWorkoutStore.getState();
      expect(store.pendingCreate).not.toBeNull();
      // The id sent is the one kept, so a create that did arrive matches.
      expect(store.sessionId).toBe(
        (mockCreateWorkout.mock.calls[0]![0] as { id: string }).id
      );
    });
  });

  it('retries without the session id on a server that refuses it', async () => {
    mockCreateWorkout
      .mockRejectedValueOnce(new ApiError('bad request', 400))
      .mockResolvedValueOnce(makeSession());
    const { result } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(mockCreateWorkout).toHaveBeenCalledTimes(2);
    expect(mockCreateWorkout.mock.calls[1]![0]).not.toHaveProperty('id');
    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
  });

  it('alerts and does not create when another workout is in progress', async () => {
    const { result } = setup();
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(alertSpy).toHaveBeenCalledWith(
      'Workout in progress',
      expect.stringContaining('workout in progress'),
      expect.arrayContaining([
        expect.objectContaining({ text: 'Go to Workout' }),
        expect.objectContaining({ text: 'Clear & Start' }),
      ])
    );
    // Without confirming the prompt, nothing is created.
    expect(mockCreateWorkout).not.toHaveBeenCalled();
  });

  it('navigates to the active workout without creating or clearing when "Go to Workout" is chosen', async () => {
    const { result, navigation } = setup();
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    alertSpy.mockImplementation((_title, _message, buttons) => {
      const goTo = (
        buttons as { text: string; onPress?: () => void }[] | undefined
      )?.find((b) => b.text === 'Go to Workout');
      goTo?.onPress?.();
      return undefined as never;
    });

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(navigation.navigate).toHaveBeenCalledWith('ActiveWorkout');
    expect(mockCreateWorkout).not.toHaveBeenCalled();
    expect(mockFlushBeforeClear).not.toHaveBeenCalled();
    // The in-progress session survives untouched.
    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
  });

  it('clears the in-progress workout and starts the new one when replace is confirmed', async () => {
    const { result, navigation } = setup();
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    // Simulate tapping the destructive "Clear & Start" button.
    alertSpy.mockImplementation((_title, _message, buttons) => {
      const confirm = (
        buttons as { text: string; onPress?: () => void }[] | undefined
      )?.find((b) => b.text === 'Clear & Start');
      confirm?.onPress?.();
      return undefined as never;
    });

    await act(async () => {
      await result.current.startLiveWorkout({
        name: 'Push Day',
        exercises: EXERCISES,
      });
    });

    await waitFor(() => expect(mockCreateWorkout).toHaveBeenCalled());
    expect(mockFlushBeforeClear).toHaveBeenCalled();
    expect(navigation.replace).toHaveBeenCalledWith('ActiveWorkout');
  });

  it('toasts and does not create for an empty exercises payload', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: [] });
    });

    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text1: 'Nothing to start' })
    );
    expect(mockCreateWorkout).not.toHaveBeenCalled();
  });

  it('leaves the store untouched and re-enables on create failure', async () => {
    const { result, navigation } = setup();
    mockCreateWorkout.mockRejectedValue(new Error('500'));

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(navigation.replace).not.toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
    expect(useActiveWorkoutStore.getState().createdByLiveStart).toBe(false);
    expect(result.current.isStarting).toBe(false);
  });

  it('ignores a re-entrant call while a create is in flight', async () => {
    const { result } = setup();
    let resolveCreate!: (session: PresetSessionResponse) => void;
    const pendingCreate = new Promise<PresetSessionResponse>((resolve) => {
      resolveCreate = resolve;
    });
    mockCreateWorkout.mockReturnValue(pendingCreate);

    await act(async () => {
      // The in-flight lock engages synchronously before the create await, so
      // the second call must be ignored even though the first hasn't resolved.
      const first = result.current.startLiveWorkout({ exercises: EXERCISES });
      const second = result.current.startLiveWorkout({ exercises: EXERCISES });
      resolveCreate(makeSession());
      await Promise.all([first, second]);
    });

    expect(mockCreateWorkout).toHaveBeenCalledTimes(1);
  });

  it('skips the replace when the calling screen lost focus, but still seeds the store', async () => {
    const { result, navigation } = setup({ focused: false });

    await act(async () => {
      await result.current.startLiveWorkout({ exercises: EXERCISES });
    });

    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
    expect(useActiveWorkoutStore.getState().createdByLiveStart).toBe(true);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('tells the watch which exercises are a superset, and ignores a group of one', () => {
    const base = makeSession().exercises[0];
    const exercise = (
      id: string,
      name: string,
      supersetGroup: number | null,
      setIds: number[]
    ) =>
      ({
        ...base,
        id,
        superset_group: supersetGroup,
        exercise_snapshot: { ...base.exercise_snapshot, name },
        sets: setIds.map((setId, index) => ({
          ...base.sets[0],
          id: setId,
          set_number: index + 1,
        })),
      }) as typeof base;

    act(() => {
      useActiveWorkoutStore.getState().startWorkout({
        ...makeSession(),
        exercises: [
          exercise('bench', 'Bench Press', 1, [1, 2]),
          exercise('row', 'Barbell Row', 1, [3, 4]),
          exercise('curl', 'Curl', 9, [5]),
          exercise('squat', 'Squat', 2, [6]),
          exercise('lunge', 'Lunge', 2, [7]),
        ],
      });
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    expect(mockStartWorkout).toHaveBeenCalledWith(
      expect.objectContaining({
        exercises: [
          expect.objectContaining({ name: 'Bench Press', supersetRun: 0 }),
          expect.objectContaining({ name: 'Barbell Row', supersetRun: 0 }),
          expect.objectContaining({ name: 'Curl', supersetRun: null }),
          expect.objectContaining({ name: 'Squat', supersetRun: 1 }),
          expect.objectContaining({ name: 'Lunge', supersetRun: 1 }),
        ],
        setOrder: ['1', '3', '2', '4', '5', '6', '7'],
      })
    );
  });

  it('sends the equipment line and the bar and plates only for a barbell exercise', () => {
    const base = makeSession().exercises[0];
    const withEquipment = (id: string, equipment: string[]) =>
      ({
        ...base,
        id,
        exercise_snapshot: { ...base.exercise_snapshot, equipment },
      }) as typeof base;
    act(() => {
      useActiveWorkoutStore.getState().startWorkout({
        ...makeSession(),
        exercises: [
          withEquipment('bench', ['barbell']),
          withEquipment('curl', ['dumbbell']),
        ],
      });
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    const [bench, curl] = mockStartWorkout.mock.calls[0][0].exercises;
    expect(bench.equipment).toBe('Barbell');
    expect(bench.plates).toMatchObject({ unit: 'kg', barWeight: 20 });
    expect(curl.equipment).toBe('Dumbbell');
    expect(curl.plates).toBeUndefined();
  });

  it('skips arming and interval timing sends when no watch is paired while retaining local pause accounting', () => {
    mockWatch.isPaired.mockReturnValue(false);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );
    syncWatchIntervalTiming({ paused: true, pausedAtMs: Date.now() });
    syncWatchIntervalTiming({ paused: false, pauseDurationMs: 30_000 });

    expect(mockStartWorkout).not.toHaveBeenCalled();
    expect(mockUpdateIntervalTiming).not.toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().watchExcludedPauseMs).toBe(30_000);
  });

  it('retries arming once pending pairing discovery completes for the active workout', () => {
    mockWatch.isPaired.mockReturnValue(false);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    expect(mockStartWorkout).not.toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().watchArmedAt).toBeNull();

    mockWatch.isPaired.mockReturnValue(true);
    act(() => {
      for (const listener of Array.from(mockWatchReachabilityListeners)) {
        listener();
      }
    });

    expect(mockStartWorkout).toHaveBeenCalledTimes(1);
    expect(useActiveWorkoutStore.getState().watchArmedAt).toEqual(
      expect.any(Number)
    );
    expect(mockWatchReachabilityListeners.size).toBe(0);
  });

  it('cancels a pending arm if the workout ends before pairing discovery completes', () => {
    mockWatch.isPaired.mockReturnValue(false);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );
    expect(mockWatchReachabilityListeners.size).toBe(1);

    act(() => {
      useActiveWorkoutStore.getState().clearWorkout();
    });
    expect(mockWatchReachabilityListeners.size).toBe(0);

    mockWatch.isPaired.mockReturnValue(true);
    act(() => {
      for (const listener of Array.from(mockWatchReachabilityListeners)) {
        listener();
      }
    });

    expect(mockStartWorkout).not.toHaveBeenCalled();
  });

  it('retains the pending arm when native startWorkout returns false and retries on reachability', async () => {
    mockStartWorkout.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    await waitFor(() => {
      expect(mockStartWorkout).toHaveBeenCalledTimes(1);
    });
    expect(useActiveWorkoutStore.getState().watchArmedAt).toBeNull();
    expect(mockWatchReachabilityListeners.size).toBe(1);

    await act(async () => {
      for (const listener of Array.from(mockWatchReachabilityListeners)) {
        listener();
      }
      await Promise.resolve();
    });

    expect(mockStartWorkout).toHaveBeenCalledTimes(2);
    expect(useActiveWorkoutStore.getState().watchArmedAt).toEqual(
      expect.any(Number)
    );
    expect(mockWatchReachabilityListeners.size).toBe(0);
  });

  it('carries paused interval state when a deferred arm succeeds after pausing while unpaired', () => {
    mockWatch.isPaired.mockReturnValue(false);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        workoutFormat: 'amrap',
        timeCapSeconds: 600,
      });
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    act(() => {
      useActiveWorkoutStore.getState().pauseInterval();
    });
    const pausedAt = useActiveWorkoutStore.getState().intervalPauseStartedAt;
    expect(pausedAt).toEqual(expect.any(Number));
    expect(mockUpdateIntervalTiming).not.toHaveBeenCalled();

    mockWatch.isPaired.mockReturnValue(true);
    act(() => {
      for (const listener of Array.from(mockWatchReachabilityListeners)) {
        listener();
      }
    });

    expect(mockStartWorkout).toHaveBeenCalledTimes(1);
    expect(mockStartWorkout.mock.calls[0][0]).toMatchObject({
      pausedAt: new Date(pausedAt!).toISOString(),
    });
    expect(mockUpdateIntervalTiming).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        paused: true,
        pausedAt: new Date(pausedAt!).toISOString(),
      })
    );
  });

  it('respects the bounded backoff budget on store edits and resets on reachability or deliberate re-arm', async () => {
    jest.useFakeTimers();
    mockStartWorkout.mockResolvedValue(false);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        workoutFormat: 'amrap',
        timeCapSeconds: 600,
      });
    });

    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key) as never;
    armWatchForActiveSession(t);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    // Unrelated workout edits must not bypass a scheduled backoff or send immediately.
    await act(async () => {
      useActiveWorkoutStore.getState().pauseInterval();
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    // Verify the 4 initial backoff intervals (1.5s, 4s, 10s, 20s) at exact deadlines.
    let expectedAttempts = 1;
    for (const delayMs of [1_500, 4_000, 10_000, 20_000]) {
      await act(async () => {
        jest.advanceTimersByTime(delayMs - 1);
        await Promise.resolve();
      });
      expect(mockStartWorkout).toHaveBeenCalledTimes(expectedAttempts);
      await act(async () => {
        jest.advanceTimersByTime(1);
        await Promise.resolve();
      });
      expectedAttempts += 1;
      expect(mockStartWorkout).toHaveBeenCalledTimes(expectedAttempts);
    }

    // Subsequent retries continue at the capped 20s interval while paired, and
    // unrelated store edits still do not bypass the scheduled timer.
    await act(async () => {
      jest.advanceTimersByTime(19_999);
      useActiveWorkoutStore.getState().resumeInterval();
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(5);
    await act(async () => {
      jest.advanceTimersByTime(1);
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(6);

    // A connectivity change resets the retry delay and retries immediately.
    mockStartWorkout.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await act(async () => {
      for (const listener of Array.from(mockWatchReachabilityListeners)) {
        listener();
      }
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(7);

    // Deliberate re-arm also retries immediately and completes when accepted.
    await act(async () => {
      armWatchForActiveSession(t);
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(8);
    expect(useActiveWorkoutStore.getState().watchArmedAt).toEqual(
      expect.any(Number)
    );
  });

  it('does not double-count a resumed pause when a pending arm retries after resumeInterval', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-14T08:00:00.000Z'));
    mockStartWorkout
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession(), {
        workoutFormat: 'amrap',
        timeCapSeconds: 600,
      });
    });

    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key) as never;
    armWatchForActiveSession(t);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);
    const initialCapEndsAtMs = Date.parse(
      mockStartWorkout.mock.calls[0][0].capEndsAt as string
    );

    // Pause for 10s while backoff retries at 1.5s and 5.5s still fail, then resume at 10s.
    act(() => {
      useActiveWorkoutStore.getState().pauseInterval();
    });
    await act(async () => {
      jest.advanceTimersByTime(1_500);
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(4_000);
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(4_500);
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(3);

    act(() => {
      useActiveWorkoutStore.getState().resumeInterval();
    });
    mockUpdateIntervalTiming.mockClear();

    // The 10s backoff retry (due at t = 15.5s) runs after resumeInterval completed.
    await act(async () => {
      jest.advanceTimersByTime(5_500);
      await Promise.resolve();
    });

    expect(mockStartWorkout).toHaveBeenCalledTimes(4);
    // Start payload carries the shifted +10s cap directly; because resumeInterval
    // already emitted a pre-arm timing update with excludedPauseMs: 10000 while
    // paired, finalization pushes a newer revision resetting excludedPauseMs to 0
    // so neither watch double-counts the 10s pause.
    expect(mockStartWorkout.mock.calls[3][0].capEndsAt).toBe(
      new Date(initialCapEndsAtMs + 10_000).toISOString()
    );
    expect(useActiveWorkoutStore.getState().watchExcludedPauseMs).toBe(0);
    expect(mockUpdateIntervalTiming).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        paused: false,
        excludedPauseMs: 0,
      })
    );
  });

  it('keeps retrying a blocking compensating stop at capped delay after the initial backoff budget', async () => {
    jest.useFakeTimers();
    let resolveRunAStart!: (accepted: boolean) => void;
    const runAStartPromise = new Promise<boolean>((resolve) => {
      resolveRunAStart = resolve;
    });
    mockStartWorkout
      .mockReturnValueOnce(runAStartPromise)
      .mockResolvedValueOnce(true);
    mockStopWorkout
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key) as never;

    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });
    armWatchForActiveSession(t);

    act(() => {
      useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });
    armWatchForActiveSession(t);

    await act(async () => {
      resolveRunAStart(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStopWorkout).toHaveBeenCalledTimes(1);
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    // Exhaust the 4 initial backoff intervals (1.5s, 4s, 10s, 20s) — all return false.
    let expectedStops = 1;
    for (const delayMs of [1_500, 4_000, 10_000, 20_000]) {
      await act(async () => {
        jest.advanceTimersByTime(delayMs - 1);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockStopWorkout).toHaveBeenCalledTimes(expectedStops);
      await act(async () => {
        jest.advanceTimersByTime(1);
        await Promise.resolve();
        await Promise.resolve();
      });
      expectedStops += 1;
      expect(mockStopWorkout).toHaveBeenCalledTimes(expectedStops);
    }
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    // Because Run B is still actively waiting on this stop, one more capped 20s retry
    // fires without needing a reachability change, accepts the stop, and arms Run B.
    await act(async () => {
      jest.advanceTimersByTime(19_999);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStopWorkout).toHaveBeenCalledTimes(5);
    await act(async () => {
      jest.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStopWorkout).toHaveBeenCalledTimes(6);
    expect(mockStartWorkout).toHaveBeenCalledTimes(2);
    expect(useActiveWorkoutStore.getState().watchArmedAt).toEqual(
      expect.any(Number)
    );
  });

  it('orders a discarded runs compensating stop before arming a restarted run of the same session', async () => {
    let resolveRunAStart!: (accepted: boolean) => void;
    const runAStartPromise = new Promise<boolean>((resolve) => {
      resolveRunAStart = resolve;
    });
    let resolveStop!: (accepted: boolean) => void;
    const stopPromise = new Promise<boolean>((resolve) => {
      resolveStop = resolve;
    });

    mockStartWorkout
      .mockReturnValueOnce(runAStartPromise)
      .mockResolvedValueOnce(true);
    mockStopWorkout.mockReturnValueOnce(stopPromise);

    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key) as never;

    // Run A starts arming session-1, then user discards Run A and restarts session-1 as Run B.
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });
    armWatchForActiveSession(t);
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    act(() => {
      useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });
    armWatchForActiveSession(t);
    // Run B waits until Run A settles and its compensating stop is accepted.
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    // Run A's late start resolves true -> must dispatch compensating stop with discarded: true.
    await act(async () => {
      resolveRunAStart(true);
      await Promise.resolve();
    });
    expect(mockStopWorkout).toHaveBeenCalledTimes(1);
    expect(mockStopWorkout).toHaveBeenCalledWith(
      'session-1',
      expect.any(String),
      true
    );
    const stopIso = mockStopWorkout.mock.calls[0][1] as string;
    // Still waiting for stop acceptance before arming Run B.
    expect(mockStartWorkout).toHaveBeenCalledTimes(1);

    // Once native accepts Run A's stop, Run B arms with armedAt strictly after stoppedAt.
    await act(async () => {
      resolveStop(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStartWorkout).toHaveBeenCalledTimes(2);
    const runBArmedAt = mockStartWorkout.mock.calls[1][0].armedAt as string;
    expect(Date.parse(runBArmedAt)).toBeGreaterThan(Date.parse(stopIso));
    expect(useActiveWorkoutStore.getState().watchArmedAt).toEqual(
      expect.any(Number)
    );
  });

  it('retains a failed compensating stop until native accepts it on reconnect and preserves discarded outcome across runs', async () => {
    let resolveRunAStart!: (accepted: boolean) => void;
    const runAStartPromise = new Promise<boolean>((resolve) => {
      resolveRunAStart = resolve;
    });
    mockStartWorkout.mockReturnValueOnce(runAStartPromise);
    mockStopWorkout.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key) as never;

    // Run A starts arming, is discarded, then Run B starts and finishes before Run A resolves.
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });
    armWatchForActiveSession(t);
    act(() => {
      useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.getState().clearWorkout({ discarded: false });
    });

    await act(async () => {
      resolveRunAStart(true);
      await Promise.resolve();
      await Promise.resolve();
    });

    // First compensating stop returned false -> retained for retry with discarded: true (Run A's outcome).
    expect(mockStopWorkout).toHaveBeenCalledTimes(1);
    expect(mockStopWorkout).toHaveBeenCalledWith(
      'session-1',
      expect.any(String),
      true
    );
    expect(mockWatchReachabilityListeners.size).toBe(1);

    // Reconnect retries the retained stop and clears it once native returns true.
    await act(async () => {
      for (const listener of Array.from(mockWatchReachabilityListeners)) {
        listener();
      }
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockStopWorkout).toHaveBeenCalledTimes(2);
    expect(mockStopWorkout).toHaveBeenLastCalledWith(
      'session-1',
      expect.any(String),
      true
    );
    expect(mockWatchReachabilityListeners.size).toBe(0);
  });

  it('sanitizes non-finite interval timing numbers before sending to the watch', () => {
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      useActiveWorkoutStore.setState({
        watchIntervalRevision: NaN,
        watchExcludedPauseMs: Infinity,
      });
    });

    syncWatchIntervalTiming({
      paused: false,
      pauseDurationMs: NaN,
      pausedAtMs: NaN,
    });

    expect(mockUpdateIntervalTiming).toHaveBeenCalledWith({
      sessionId: 'session-1',
      revision: 1,
      paused: false,
      excludedPauseMs: 0,
    });
  });

  it('sends no plates for a plate-loaded machine, whose split the watch cannot show', () => {
    const base = makeSession().exercises[0];
    appQueryClient.setQueryData(
      ['gymMachines'],
      [{ id: 'm1', name: 'Leg press', plate_loaded: true, weight_horns: 2 }]
    );
    // The exercise is linked to the machine; its tags still say barbell.
    appQueryClient.setQueryData(['exerciseEquipmentLinks'], {
      links: [
        { exercise_id: base.exercise_id, bar_id: null, gym_machine_id: 'm1' },
      ],
    });
    act(() => {
      useActiveWorkoutStore.getState().startWorkout({
        ...makeSession(),
        exercises: [
          {
            ...base,
            id: 'press',
            exercise_snapshot: {
              ...base.exercise_snapshot,
              equipment: ['barbell', 'Leg press'],
            },
          } as typeof base,
        ],
      });
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    const [press] = mockStartWorkout.mock.calls[0][0].exercises;
    expect(press.plates).toBeUndefined();
    appQueryClient.removeQueries({ queryKey: ['gymMachines'] });
    appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
  });

  it('sends no plates for a barbell exercise done with fixed weights', () => {
    const base = makeSession().exercises[0];
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(
        {
          ...makeSession(),
          exercises: [
            {
              ...base,
              id: 'curl',
              exercise_snapshot: {
                ...base.exercise_snapshot,
                equipment: ['barbell'],
              },
            } as typeof base,
          ],
        },
        {
          exerciseConfigs: [
            {
              machine: {
                id: 'rack-1',
                kind: 'fixed_weight',
                name: 'Fixed barbells',
                label: null,
                brand: null,
                notes: null,
              },
            },
          ],
        }
      );
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    const [curl] = mockStartWorkout.mock.calls[0][0].exercises;
    expect(curl.plates).toBeUndefined();
  });

  it('sends no plates for a linked machine before the machines are read', () => {
    const base = makeSession().exercises[0];
    appQueryClient.removeQueries({ queryKey: ['gymMachines'] });
    appQueryClient.setQueryData(['exerciseEquipmentLinks'], {
      links: [
        { exercise_id: base.exercise_id, bar_id: null, gym_machine_id: 'm1' },
      ],
    });
    act(() => {
      useActiveWorkoutStore.getState().startWorkout({
        ...makeSession(),
        exercises: [
          {
            ...base,
            id: 'press',
            exercise_snapshot: {
              ...base.exercise_snapshot,
              equipment: ['barbell'],
            },
          } as typeof base,
        ],
      });
    });

    armWatchForActiveSession(
      ((key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key) as never
    );

    const [press] = mockStartWorkout.mock.calls[0][0].exercises;
    expect(press.plates).toBeUndefined();
    appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
  });

  describe('a linked machine and the cached machine list', () => {
    const armWithMachines = (
      machines: { id: string; plate_loaded: boolean }[]
    ) => {
      const base = makeSession().exercises[0];
      appQueryClient.setQueryData(
        ['gymMachines'],
        machines.map((m) => ({ ...m, name: m.id, weight_horns: 2 }))
      );
      appQueryClient.setQueryData(['exerciseEquipmentLinks'], {
        links: [
          { exercise_id: base.exercise_id, bar_id: null, gym_machine_id: 'm1' },
        ],
      });
      act(() => {
        useActiveWorkoutStore.getState().startWorkout({
          ...makeSession(),
          exercises: [
            {
              ...base,
              id: 'press',
              exercise_snapshot: {
                ...base.exercise_snapshot,
                equipment: ['barbell'],
              },
            } as typeof base,
          ],
        });
      });
      armWatchForActiveSession(
        ((key: string, options?: { defaultValue?: string }) =>
          options?.defaultValue ?? key) as never
      );
      const [press] = mockStartWorkout.mock.calls[0][0].exercises;
      appQueryClient.removeQueries({ queryKey: ['gymMachines'] });
      appQueryClient.removeQueries({ queryKey: ['exerciseEquipmentLinks'] });
      return press;
    };

    it('sends no plates for a machine the cached list does not hold yet', () => {
      const press = armWithMachines([{ id: 'm0', plate_loaded: true }]);
      expect(press.plates).toBeUndefined();
    });

    it('sends bar plates for a known machine no longer plate loaded', () => {
      const press = armWithMachines([{ id: 'm1', plate_loaded: false }]);
      expect(press.plates).toMatchObject({ unit: 'kg' });
    });
  });

  it('rejects a start whose create finishes after the account changed', async () => {
    let finishCreate!: (session: PresetSessionResponse) => void;
    mockCreateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          finishCreate = resolve;
        })
    );
    const { result, navigation } = setup();

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.startLiveWorkout({ exercises: EXERCISES });
    });
    await waitFor(() => expect(mockCreateWorkout).toHaveBeenCalledTimes(1));

    await act(async () => {
      bumpAccountGeneration();
      finishCreate(makeSession());
      await pending;
    });

    expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(result.current.isStarting).toBe(false);
  });

  it('does not replace another run started while the create was pending', async () => {
    let finishCreate!: (session: PresetSessionResponse) => void;
    mockCreateWorkout.mockImplementationOnce(
      () =>
        new Promise<PresetSessionResponse>((resolve) => {
          finishCreate = resolve;
        })
    );
    const { result, navigation } = setup();

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.startLiveWorkout({ exercises: EXERCISES });
    });
    await waitFor(() => expect(mockCreateWorkout).toHaveBeenCalledTimes(1));

    const otherSession = makeSession();
    otherSession.id = 'session-other';
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(otherSession, {
        sourceServerConfigId: 'config-2',
      });
    });
    const otherRunId = useActiveWorkoutStore.getState().runId;
    mockToastShow.mockClear();

    await act(async () => {
      finishCreate(makeSession());
      await pending;
    });

    const store = useActiveWorkoutStore.getState();
    expect(store.sessionId).toBe('session-other');
    expect(store.runId).toBe(otherRunId);
    expect(store.sourceServerConfigId).toBe('config-2');
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text1: 'Workout in progress',
      })
    );
    expect(result.current.isStarting).toBe(false);
  });
});
