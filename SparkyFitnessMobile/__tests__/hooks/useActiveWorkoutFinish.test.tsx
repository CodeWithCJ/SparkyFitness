import React from 'react';
import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PresetSessionResponse } from '@workspace/shared';
import {
  __resetActiveWorkoutFinishForTests,
  useActiveWorkoutFinish,
} from '../../src/hooks/useActiveWorkoutFinish';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import { sendWorkoutEvent } from '../../src/services/api/workoutEventsApi';
import { getWorkout, updateWorkout } from '../../src/services/api/exerciseApi';
import { checkServerConnection } from '../../src/services/api/healthDataApi';
import { queueActiveWorkoutForUpload } from '../../src/offline/workoutHandOver';
import { invalidateExerciseCache } from '../../src/hooks/invalidateExerciseCache';
import {
  getAllServerConfigs,
  getActiveServerConfig,
  getActiveServerConfigId,
} from '../../src/services/storage';

jest.mock('../../src/services/api/workoutEventsApi', () => ({
  sendWorkoutEvent: jest.fn(),
}));

jest.mock('../../src/services/api/exerciseApi', () => ({
  getWorkout: jest.fn(),
  updateWorkout: jest.fn(),
}));

jest.mock('../../src/services/api/healthDataApi', () => ({
  checkServerConnection: jest.fn(async () => true),
}));

jest.mock('../../src/offline/workoutHandOver', () => ({
  queueActiveWorkoutForUpload: jest.fn(async () => null),
}));

jest.mock('../../src/hooks/invalidateExerciseCache', () => ({
  invalidateExerciseCache: jest.fn(),
}));

jest.mock('../../src/services/storage', () => ({
  getAllServerConfigs: jest.fn(async () => []),
  getActiveServerConfig: jest.fn(async () => null),
  getActiveServerConfigId: jest.fn(async () => null),
}));

const mockSendWorkoutEvent = sendWorkoutEvent as jest.MockedFunction<
  typeof sendWorkoutEvent
>;
const mockGetWorkout = getWorkout as jest.MockedFunction<typeof getWorkout>;
const mockUpdateWorkout = updateWorkout as jest.MockedFunction<
  typeof updateWorkout
>;
const mockCheckServerConnection = checkServerConnection as jest.MockedFunction<
  typeof checkServerConnection
>;
const mockQueueActiveWorkoutForUpload =
  queueActiveWorkoutForUpload as jest.MockedFunction<
    typeof queueActiveWorkoutForUpload
  >;
const mockInvalidateExerciseCache =
  invalidateExerciseCache as jest.MockedFunction<
    typeof invalidateExerciseCache
  >;
const mockGetAllServerConfigs = getAllServerConfigs as jest.MockedFunction<
  typeof getAllServerConfigs
>;
const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;
const mockGetActiveServerConfigId =
  getActiveServerConfigId as jest.MockedFunction<
    typeof getActiveServerConfigId
  >;

function makeSession(
  overrides: Partial<PresetSessionResponse> = {}
): PresetSessionResponse {
  return {
    type: 'preset',
    id: 'session-1',
    entry_date: '2026-12-23',
    workout_preset_id: null,
    name: 'Push Day',
    description: null,
    notes: null,
    source: 'sparky',
    total_duration_minutes: 45,
    exercises: [],
    activity_details: [],
    revision: 3,
    ...overrides,
  };
}

function wrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function renderFinishHook(flush: () => Promise<boolean> = async () => true) {
  const navigation = { replace: jest.fn() };
  const safeGoBack = jest.fn();
  const session = makeSession();
  const rendered = renderHook(
    () =>
      useActiveWorkoutFinish({
        navigation,
        session,
        completedSetIds: {},
        flush,
        durationSheetRef: { current: null },
        safeGoBack,
      }),
    { wrapper }
  );
  return { ...rendered, navigation, safeGoBack };
}

describe('useActiveWorkoutFinish', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-23T10:00:00.000Z'));
    __resetActiveWorkoutStoreForTests();
    __resetActiveWorkoutFinishForTests();
    mockGetWorkout.mockResolvedValue({
      ...makeSession(),
      revision: 3,
    } as never);
    mockUpdateWorkout.mockResolvedValue({} as never);
    mockCheckServerConnection.mockResolvedValue(true);
    mockQueueActiveWorkoutForUpload.mockResolvedValue(null);
    mockGetAllServerConfigs.mockResolvedValue([]);
    mockGetActiveServerConfig.mockResolvedValue(null);
    mockGetActiveServerConfigId.mockResolvedValue(null);
    useActiveWorkoutStore.getState().startWorkout(makeSession());
    mockSendWorkoutEvent.mockClear();
  });

  afterEach(() => {
    __resetActiveWorkoutFinishForTests();
    jest.useRealTimers();
  });

  it('uses the captured finish time for both finished_at and workout.completed', async () => {
    jest.setSystemTime(new Date('2026-12-23T10:05:00.000Z'));
    mockUpdateWorkout.mockImplementationOnce(async () => {
      jest.setSystemTime(new Date('2026-12-23T10:05:20.000Z'));
      return {} as never;
    });
    const { result } = renderFinishHook();

    await act(async () => {
      await result.current.handleFinish();
    });

    expect(mockUpdateWorkout).toHaveBeenCalledWith('session-1', {
      finished_at: '2026-12-23T10:05:00.000Z',
      revision: 3,
    });
    expect(mockSendWorkoutEvent).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-1' }),
      'workout.completed',
      Date.parse('2026-12-23T10:05:00.000Z')
    );
    expect(mockInvalidateExerciseCache).toHaveBeenCalled();
  });

  it('sends workout.completed only once when finish is called concurrently', async () => {
    let resolveFlush: (ok: boolean) => void = () => undefined;
    const flush = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFlush = resolve;
        })
    );
    const { result, safeGoBack } = renderFinishHook(flush);

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.handleFinish();
      second = result.current.handleFinish();
    });
    await act(async () => {
      resolveFlush(true);
      await Promise.all([first, second]);
    });

    expect(flush).toHaveBeenCalledTimes(1);
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    expect(mockSendWorkoutEvent).toHaveBeenCalledTimes(1);
    expect(mockSendWorkoutEvent).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-1' }),
      'workout.completed',
      expect.any(Number)
    );
    expect(safeGoBack).toHaveBeenCalled();
  });

  it('stops when another run replaces the workout while the flush is pending', async () => {
    const flush = jest.fn(async () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(makeSession({ id: 'session-2' }));
      return false;
    });
    const { result, navigation, safeGoBack } = renderFinishHook(flush);

    await act(async () => {
      await result.current.handleFinish();
    });

    expect(flush).toHaveBeenCalledTimes(1);
    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-2');
    expect(mockUpdateWorkout).not.toHaveBeenCalled();
    expect(mockCheckServerConnection).not.toHaveBeenCalled();
    expect(mockQueueActiveWorkoutForUpload).not.toHaveBeenCalled();
    expect(safeGoBack).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text1: 'Earlier workout not finished',
      })
    );
  });

  it('leaves a same-session replacement run live after stamping the finished run', async () => {
    let resolveStamp: (value: unknown) => void = () => undefined;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStamp = resolve;
        }) as never
    );
    const { result, navigation, safeGoBack } = renderFinishHook();

    let finishPromise!: Promise<void>;
    act(() => {
      finishPromise = result.current.handleFinish();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);

    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
    });
    const replacementRunId = useActiveWorkoutStore.getState().runId;
    mockSendWorkoutEvent.mockClear();

    await act(async () => {
      resolveStamp({});
      await finishPromise;
    });

    expect(mockSendWorkoutEvent).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-1' }),
      'workout.completed',
      expect.any(Number)
    );
    const store = useActiveWorkoutStore.getState();
    expect(store.sessionId).toBe('session-1');
    expect(store.runId).toBe(replacementRunId);
    expect(store.session).not.toBeNull();
    expect(safeGoBack).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('does not queue or alert a same-session replacement run when the stamp fails', async () => {
    mockUpdateWorkout.mockImplementationOnce(async () => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      throw new Error('network');
    });
    const { result, navigation, safeGoBack } = renderFinishHook();

    await act(async () => {
      await result.current.handleFinish();
    });

    const store = useActiveWorkoutStore.getState();
    expect(store.sessionId).toBe('session-1');
    expect(store.session).not.toBeNull();
    expect(mockCheckServerConnection).not.toHaveBeenCalled();
    expect(mockQueueActiveWorkoutForUpload).not.toHaveBeenCalled();
    expect(mockSendWorkoutEvent).not.toHaveBeenCalledWith(
      expect.anything(),
      'workout.completed',
      expect.anything()
    );
    expect(safeGoBack).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('still emits completion for a finished workout replaced by another run in flight', async () => {
    let resolveStamp: (value: unknown) => void = () => undefined;
    mockUpdateWorkout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStamp = resolve;
        }) as never
    );
    const { result, safeGoBack } = renderFinishHook();

    let finishPromise!: Promise<void>;
    act(() => {
      finishPromise = result.current.handleFinish();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');

    const nextSession = makeSession({ id: 'session-2' });
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(nextSession);
    });
    mockSendWorkoutEvent.mockClear();

    await act(async () => {
      resolveStamp({});
      await finishPromise;
    });

    expect(mockSendWorkoutEvent).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-1' }),
      'workout.completed',
      expect.any(Number)
    );
    expect(useActiveWorkoutStore.getState().sessionId).toBe('session-2');
    expect(safeGoBack).not.toHaveBeenCalled();
  });
  it('stamp and queue bind to the session server config after a server switch', async () => {
    const oldConfig = {
      id: 'config-old',
      url: 'https://old.example',
      apiKey: 'key-old',
    };
    const newConfig = {
      id: 'config-new',
      url: 'https://new.example',
      apiKey: 'key-new',
    };
    mockGetActiveServerConfig.mockResolvedValue(newConfig);
    mockGetAllServerConfigs.mockResolvedValue([oldConfig, newConfig]);
    mockGetActiveServerConfigId.mockResolvedValue(newConfig.id);
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      sourceServerConfigId: oldConfig.id,
    });

    const { result } = renderFinishHook();

    await act(async () => {
      await result.current.handleFinish();
    });

    expect(mockUpdateWorkout).toHaveBeenCalledWith(
      'session-1',
      {
        finished_at: '2026-12-23T10:00:00.000Z',
        revision: 3,
      },
      oldConfig
    );
    expect(mockGetActiveServerConfig).toHaveBeenCalled();
    expect(mockGetAllServerConfigs).toHaveBeenCalled();
  });

  it('pins a missing-revision read to the session server config', async () => {
    const oldConfig = {
      id: 'config-old',
      url: 'https://old.example',
      apiKey: 'key-old',
    };
    mockGetActiveServerConfig.mockResolvedValue(null);
    mockGetAllServerConfigs.mockResolvedValue([oldConfig]);
    const session = { ...makeSession(), revision: undefined } as never;
    useActiveWorkoutStore.getState().startWorkout(session, {
      sourceServerConfigId: oldConfig.id,
    });

    const { result } = renderFinishHook();

    await act(async () => {
      await result.current.handleFinish();
    });

    expect(mockGetWorkout).toHaveBeenCalledWith('session-1', oldConfig);
    expect(mockUpdateWorkout).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({ revision: 3 }),
      oldConfig
    );
  });

  it('uses the captured finish time for offline queueing and the completion screen', async () => {
    const finishedAt = Date.parse('2026-12-23T10:30:00.000Z');
    jest.setSystemTime(finishedAt);
    mockCheckServerConnection.mockResolvedValue(false);
    mockQueueActiveWorkoutForUpload.mockImplementationOnce(async () => {
      jest.setSystemTime(finishedAt + 5000);
      return 'row-1';
    });
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      workoutFormat: 'interval',
    });
    const { result, navigation } = renderFinishHook(async () => false);

    await act(async () => {
      await result.current.handleFinish();
    });

    expect(mockQueueActiveWorkoutForUpload).toHaveBeenCalledWith({
      finishedAt: '2026-12-23T10:30:00.000Z',
    });
    expect(navigation.replace).toHaveBeenCalledWith(
      'WorkoutComplete',
      expect.objectContaining({ finishedAt })
    );
  });

  it('offers retry if the connection check fails to read the server config', async () => {
    mockCheckServerConnection.mockRejectedValueOnce(
      new Error('storage unavailable')
    );
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);

    try {
      const { result } = renderFinishHook(async () => false);
      await act(async () => {
        await result.current.handleFinish();
      });

      expect(mockQueueActiveWorkoutForUpload).not.toHaveBeenCalled();
      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
      expect(alertSpy).toHaveBeenCalledWith(
        'Could not save your workout',
        expect.any(String),
        expect.arrayContaining([expect.objectContaining({ text: 'Retry' })]),
        expect.any(Object)
      );
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('does not queue a finish under a different active server', async () => {
    const oldConfig = {
      id: 'config-old',
      url: 'https://old.example',
      apiKey: 'key-old',
    };
    mockGetActiveServerConfig.mockResolvedValue({
      id: 'config-new',
      url: 'https://new.example',
      apiKey: 'key-new',
    });
    mockGetAllServerConfigs.mockResolvedValue([oldConfig]);
    mockGetActiveServerConfigId.mockResolvedValue('config-new');
    mockCheckServerConnection.mockResolvedValue(false);
    mockQueueActiveWorkoutForUpload.mockResolvedValue('row-1');
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      sourceServerConfigId: oldConfig.id,
    });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const { result, navigation } = renderFinishHook(async () => false);

      await act(async () => {
        await result.current.handleFinish();
      });

      expect(mockQueueActiveWorkoutForUpload).not.toHaveBeenCalled();
      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(Alert.alert).toHaveBeenCalledWith(
        'Could not save your workout',
        expect.any(String),
        expect.any(Array),
        expect.any(Object)
      );
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('stops clearing when another run replaces the workout during the connection check', async () => {
    mockCheckServerConnection.mockImplementationOnce(async () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(makeSession({ id: 'session-2' }));
      return true;
    });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const { result, navigation, safeGoBack } = renderFinishHook(
        async () => false
      );

      await act(async () => {
        await result.current.handleFinish();
      });

      expect(mockCheckServerConnection).toHaveBeenCalledTimes(1);
      expect(mockQueueActiveWorkoutForUpload).not.toHaveBeenCalled();
      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-2');
      expect(safeGoBack).not.toHaveBeenCalled();
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(Alert.alert).not.toHaveBeenCalled();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('stops clearing when another run replaces the workout while queueing', async () => {
    mockCheckServerConnection.mockResolvedValue(false);
    mockQueueActiveWorkoutForUpload.mockImplementationOnce(async () => {
      useActiveWorkoutStore
        .getState()
        .startWorkout(makeSession({ id: 'session-2' }));
      return 'row-1';
    });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const { result, navigation, safeGoBack } = renderFinishHook(
        async () => false
      );

      await act(async () => {
        await result.current.handleFinish();
      });

      expect(mockQueueActiveWorkoutForUpload).toHaveBeenCalledTimes(1);
      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-2');
      expect(safeGoBack).not.toHaveBeenCalled();
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(Toast.show).not.toHaveBeenCalledWith(
        expect.objectContaining({ text1: 'Saved on this phone' })
      );
      expect(Alert.alert).not.toHaveBeenCalled();
    } finally {
      alertSpy.mockRestore();
    }
  });
});
