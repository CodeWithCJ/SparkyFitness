import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as LocationNext from 'expo-location/next';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';

jest.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  hasServicesEnabledAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
  hasStartedLocationUpdatesAsync: jest.fn(),
}));
jest.mock('expo-location/next', () => ({
  LocationProfile: { FITNESS: 'fitness', OTHER_NAVIGATION: 'otherNavigation' },
  Location: {
    watchPosition: jest.fn(),
    ensureBackgroundSessionStarted: jest.fn(),
    stopBackgroundSession: jest.fn(),
    getPosition: jest.fn(),
    getBackgroundSessionStatus: jest.fn(),
  },
}));
let mockUsesFrameworkLocation = true;
jest.mock('../../src/services/location/deviceLocation', () => ({
  isAndroidPlatform: () => true,
  usesFrameworkLocation: () => mockUsesFrameworkLocation,
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/services/stepCounter', () => ({
  captureStepCounterBaseline: jest.fn(async () => null),
}));
jest.mock('../../src/services/api/exerciseApi', () => ({
  deleteExerciseEntry: jest.fn(),
}));
jest.mock('../../src/hooks/queryClient', () => ({
  queryClient: { id: 'query-client' },
}));
jest.mock('../../src/hooks/invalidateExerciseCache', () => ({
  invalidateExerciseCache: jest.fn(),
}));
jest.mock('../../src/services/recordingCues', () => ({
  beginRecordingCues: jest.fn(),
  endRecordingCues: jest.fn(),
  stopRecordingCues: jest.fn(),
  speakRecordingCue: jest.fn(),
}));
jest.mock('../../src/services/haptics', () => ({
  fireImpactHaptic: jest.fn(),
}));

import { addLog } from '../../src/services/LogService';
import {
  GPS_RECORDING_TASK_NAME,
  discardRecording,
  finishRecording,
  getGpsRecordingSnapshot,
  hydrate,
  ingestFixes,
  pauseRecording,
  resetRecordingStateForTests,
  resumeRecording,
  setRecordingAutoPause,
  startRecording,
  type RecordingSession,
} from '../../src/services/gpsRecordingService';

const mockedLocation = Location as jest.Mocked<typeof Location>;
const mockedWatchPosition = LocationNext.Location.watchPosition as jest.Mock;
const mockedEnsureStarted = LocationNext.Location
  .ensureBackgroundSessionStarted as jest.Mock;
const mockedStopSession = LocationNext.Location
  .stopBackgroundSession as jest.Mock;
const mockedBackgroundStatus = LocationNext.Location
  .getBackgroundSessionStatus as jest.Mock;
const notification = { title: 'Recording', body: 'Tracking' };
const T0 = Date.UTC(2026, 11, 21, 10, 0, 0);
const SESSION_KEY = '@SparkyFitness/gpsRecording/session';
const FRAMEWORK_SESSION_KEY = '@SparkyFitness/gpsRecording/frameworkSession';
// AppState listeners are registered when the service module loads, before the
// beforeEach mock reset, so keep their handlers here.
const appStateHandlers = (
  (AppState.addEventListener as jest.Mock).mock.calls as [
    string,
    (state: string) => void,
  ][]
)
  .filter(([event]) => event === 'change')
  .map(([, handler]) => handler);

function emitAppState(state: string): void {
  for (const handler of appStateHandlers) handler(state);
}

let currentWatch: { dispose: jest.Mock; status: jest.Mock };

// Captured at import: the task is registered at module scope, before the
// beforeEach mock reset.
const legacyTask = (
  (TaskManager.defineTask as jest.Mock).mock.calls as [
    string,
    (body: { data?: unknown; error?: unknown }) => Promise<void>,
  ][]
).find(([name]) => name === GPS_RECORDING_TASK_NAME)?.[1];

function position() {
  return {
    coordinates: { latitude: 51.5, longitude: -0.12 },
    horizontalAccuracy: 4,
    timestamp: T0 + 1000,
    altitude: 12,
    mslAltitude: null,
    verticalAccuracy: 3,
    mocked: false,
    heading: 90,
    headingAccuracy: 1,
    speed: 2.5,
    speedAccuracy: 0.5,
  };
}

function sessionEntry(
  overrides: Partial<RecordingSession> = {}
): RecordingSession {
  return {
    id: `rec-${T0}`,
    activity: 'run',
    status: 'recording',
    startedAt: T0,
    finishedAt: null,
    pausedAt: null,
    pausedMs: 0,
    seg: 0,
    savedEntryId: null,
    ...overrides,
  };
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  resetRecordingStateForTests();
  mockUsesFrameworkLocation = true;
  mockedLocation.hasServicesEnabledAsync.mockResolvedValue(true);
  mockedLocation.requestForegroundPermissionsAsync.mockResolvedValue({
    granted: true,
  } as Location.LocationPermissionResponse);
  mockedLocation.hasStartedLocationUpdatesAsync.mockResolvedValue(false);
  mockedLocation.startLocationUpdatesAsync.mockResolvedValue(undefined);
  mockedLocation.stopLocationUpdatesAsync.mockResolvedValue(undefined);
  mockedEnsureStarted.mockResolvedValue(undefined);
  mockedStopSession.mockResolvedValue(undefined);
  mockedBackgroundStatus.mockReturnValue({
    state: 'PROMOTED',
    stopOnTaskRemoved: false,
    unthrottled: true,
  });
  currentWatch = {
    dispose: jest.fn(),
    status: jest.fn(() => ({ isStarted: true, isHandleAlive: true })),
  };
  mockedWatchPosition.mockImplementation(() => currentWatch);
});

describe('recording without Google Play Services', () => {
  it('starts the background session and watches with the fitness profile', async () => {
    await startRecording({ activity: 'run', notification });

    expect(mockedLocation.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(mockedEnsureStarted).toHaveBeenCalledWith({
      notificationTitle: 'Recording',
      notificationBody: 'Tracking',
      stopOnTaskRemoved: false,
    });
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(mockedWatchPosition).toHaveBeenCalledWith(
      expect.objectContaining({ profile: 'fitness' })
    );
    expect(getGpsRecordingSnapshot().session?.locationProvider).toBe(
      'framework'
    );
    expect(getGpsRecordingSnapshot().session?.notification).toEqual(
      notification
    );
  });

  it('feeds a watched position into the recording with its fields mapped', async () => {
    await startRecording({ activity: 'run', notification });
    const { onPosition } = mockedWatchPosition.mock.calls[0][0] as {
      onPosition: (value: ReturnType<typeof position>) => void;
    };
    const value = position();

    onPosition(value);
    // Waits for the queued ingest started by the watcher callback.
    await ingestFixes([]);

    expect(getGpsRecordingSnapshot().points).toHaveLength(1);
    expect(getGpsRecordingSnapshot().points[0]).toEqual({
      t: value.timestamp,
      lat: value.coordinates.latitude,
      lon: value.coordinates.longitude,
      alt: value.altitude,
      hacc: value.horizontalAccuracy,
      vacc: value.verticalAccuracy,
      speed: value.speed,
      course: value.heading,
      seg: 0,
    });
  });

  it('drops a fix from a discarded recording that reaches the next one', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await startRecording({ activity: 'run', notification });
    const { onPosition } = mockedWatchPosition.mock.calls[0][0] as {
      onPosition: (value: ReturnType<typeof position>) => void;
    };
    await discardRecording();
    now.mockReturnValue(2_000_000);
    await startRecording({ activity: 'run', notification });
    now.mockRestore();

    onPosition(position());
    // Waits for the queued ingest started by the watcher callback.
    await ingestFixes([]);

    expect(getGpsRecordingSnapshot().points).toHaveLength(0);
  });

  it('drops a legacy task batch for a recording the framework provider owns', async () => {
    await startRecording({ activity: 'run', notification });
    const value = position();

    await legacyTask?.({
      data: {
        locations: [
          {
            coords: {
              latitude: value.coordinates.latitude,
              longitude: value.coordinates.longitude,
              altitude: value.altitude,
              accuracy: value.horizontalAccuracy,
              altitudeAccuracy: value.verticalAccuracy,
              heading: value.heading,
              speed: value.speed,
            },
            timestamp: value.timestamp,
          },
        ],
      },
    });

    expect(legacyTask).toBeDefined();
    expect(getGpsRecordingSnapshot().points).toHaveLength(0);
  });

  it('logs a watcher error', async () => {
    await startRecording({ activity: 'run', notification });
    const { onError } = mockedWatchPosition.mock.calls[0][0] as {
      onError: (error: { code: string; message: string }) => void;
    };

    onError({ code: 'E_LOCATION', message: 'No provider' });

    expect(addLog).toHaveBeenCalledWith(
      '[GPS Recording] Location watch error: E_LOCATION No provider',
      'ERROR'
    );
  });

  it('logs a failure to store a watched position', async () => {
    await startRecording({ activity: 'run', notification });
    const { onPosition } = mockedWatchPosition.mock.calls[0][0] as {
      onPosition: (value: ReturnType<typeof position>) => void;
    };
    jest
      .mocked(AsyncStorage.setItem)
      .mockRejectedValueOnce(new Error('disk full'));

    onPosition(position());
    // Waits for the queued ingest started by the watcher callback.
    await ingestFixes([]);

    expect(addLog).toHaveBeenCalledWith(
      '[GPS Recording] Could not store location fix: disk full',
      'ERROR'
    );
  });

  it('clears a started session when creating the watcher fails', async () => {
    mockedWatchPosition.mockImplementationOnce(() => {
      throw new Error('watch failed');
    });

    await expect(
      startRecording({ activity: 'run', notification })
    ).rejects.toThrow('watch failed');

    expect(mockedStopSession).toHaveBeenCalledTimes(1);
  });

  it('stops the session when starting the background session fails', async () => {
    mockedEnsureStarted.mockRejectedValueOnce(new Error('not allowed'));

    await expect(
      startRecording({ activity: 'run', notification })
    ).rejects.toThrow('not allowed');

    expect(mockedWatchPosition).not.toHaveBeenCalled();
    expect(mockedStopSession).toHaveBeenCalledTimes(1);
  });

  it('disposes a watcher created while a failed start was pending', async () => {
    let rejectEnsure: (error: Error) => void = () => undefined;
    mockedEnsureStarted.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectEnsure = reject;
        })
    );
    const starting = startRecording({ activity: 'run', notification });
    for (
      let i = 0;
      i < 20 && mockedEnsureStarted.mock.calls.length === 0;
      i++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(mockedEnsureStarted).toHaveBeenCalledTimes(1);

    emitAppState('active');
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);

    rejectEnsure(new Error('not allowed'));

    await expect(starting).rejects.toThrow('not allowed');
    expect(currentWatch.dispose).toHaveBeenCalledTimes(1);
    expect(mockedStopSession).toHaveBeenCalledTimes(1);
    expect(getGpsRecordingSnapshot().session).toBeNull();
  });

  it('keeps the running watcher when auto-pause changes', async () => {
    await startRecording({ activity: 'run', notification });

    await setRecordingAutoPause(true, notification);

    expect(currentWatch.dispose).not.toHaveBeenCalled();
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(mockedEnsureStarted).toHaveBeenCalledTimes(1);
    expect(mockedStopSession).not.toHaveBeenCalled();
  });

  it('keeps the watcher on resume while the background session is running', async () => {
    await startRecording({ activity: 'run', notification });
    await pauseRecording();

    await resumeRecording(notification);

    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(mockedEnsureStarted).toHaveBeenCalledTimes(1);
    expect(currentWatch.dispose).not.toHaveBeenCalled();
  });

  it('starts the background session on resume when only the watcher is running', async () => {
    await startRecording({ activity: 'run', notification });
    await pauseRecording();
    const firstWatch = currentWatch;
    currentWatch = {
      dispose: jest.fn(),
      status: jest.fn(() => ({ isStarted: true, isHandleAlive: true })),
    };
    mockedWatchPosition.mockImplementationOnce(() => currentWatch);
    mockedBackgroundStatus.mockReturnValueOnce({
      state: 'NOT_RUNNING',
      stopOnTaskRemoved: false,
      unthrottled: false,
    });

    await resumeRecording(notification);

    expect(mockedEnsureStarted).toHaveBeenCalledTimes(2);
    expect(firstWatch.dispose).toHaveBeenCalledTimes(1);
    expect(mockedWatchPosition).toHaveBeenCalledTimes(2);
  });

  it('stops a watcher left without the background session before a resume awaits the native start', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        sessionEntry({
          status: 'paused',
          pausedAt: T0 + 6000,
          locationProvider: 'framework',
          notification,
        })
      )
    );
    await hydrate();
    const retryWatch = currentWatch;
    mockedBackgroundStatus.mockReturnValue({
      state: 'NOT_RUNNING',
      stopOnTaskRemoved: false,
      unthrottled: false,
    });
    let resolveEnsure: () => void = () => undefined;
    mockedEnsureStarted.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEnsure = resolve;
        })
    );
    currentWatch = {
      dispose: jest.fn(),
      status: jest.fn(() => ({ isStarted: true, isHandleAlive: true })),
    };
    mockedWatchPosition.mockImplementationOnce(() => currentWatch);

    const resuming = resumeRecording(notification);
    for (let i = 0; i < 20 && mockedEnsureStarted.mock.calls.length < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(retryWatch.dispose).toHaveBeenCalledTimes(1);
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);

    resolveEnsure();
    await resuming;

    expect(mockedWatchPosition).toHaveBeenCalledTimes(2);
    expect(getGpsRecordingSnapshot().session?.status).toBe('recording');
  });

  it('drops a queued fix measured before the resumed segment', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(T0 + 12_000);
    try {
      await AsyncStorage.setItem(
        SESSION_KEY,
        JSON.stringify(
          sessionEntry({
            status: 'paused',
            pausedAt: T0 + 6000,
            locationProvider: 'framework',
            notification,
          })
        )
      );
      await hydrate();
      await resumeRecording(notification);
      const queuedFix = (seconds: number) => ({
        t: T0 + seconds * 1000,
        lat: 51.5,
        lon: -0.12,
        hacc: 5,
        speed: 3,
      });

      await ingestFixes([queuedFix(10), queuedFix(13)]);

      expect(getGpsRecordingSnapshot().points.map((point) => point.t)).toEqual([
        T0 + 13_000,
      ]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('keeps the resumed boundary when queued fixes predate it with auto-pause on', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(T0 + 30_000);
    try {
      await AsyncStorage.setItem(
        SESSION_KEY,
        JSON.stringify(
          sessionEntry({
            status: 'paused',
            pausedAt: T0 + 5000,
            autoPause: true,
            autoPaused: false,
            locationProvider: 'framework',
            notification,
          })
        )
      );
      await hydrate();
      await resumeRecording(notification);
      const queuedFix = (seconds: number, speed: number) => ({
        t: T0 + seconds * 1000,
        lat: 51.5,
        lon: -0.12,
        hacc: 5,
        speed,
      });

      await ingestFixes([
        queuedFix(10, 0),
        queuedFix(18, 0),
        queuedFix(20, 3),
        queuedFix(24, 3),
      ]);

      const snapshot = getGpsRecordingSnapshot();
      expect(snapshot.session?.status).toBe('recording');
      expect(snapshot.session?.segmentStartAt).toBe(T0 + 30_000);
      expect(snapshot.points).toEqual([]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('does not auto-resume while the background session is down', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        sessionEntry({
          status: 'paused',
          pausedAt: T0 + 6000,
          autoPause: true,
          autoPaused: true,
          locationProvider: 'framework',
          notification,
        })
      )
    );
    mockedBackgroundStatus.mockReturnValue({
      state: 'NOT_RUNNING',
      stopOnTaskRemoved: false,
      unthrottled: false,
    });
    await hydrate();
    const movingFix = (seconds: number, metersNorth: number) => ({
      t: T0 + seconds * 1000,
      lat: 51.5 + metersNorth / 111_194.9,
      lon: -0.12,
      hacc: 5,
      speed: 3,
    });

    await ingestFixes([movingFix(7, 6), movingFix(9, 12), movingFix(11, 18)]);

    expect(getGpsRecordingSnapshot().session?.status).toBe('paused');
    expect(getGpsRecordingSnapshot().session?.autoPaused).toBe(true);

    mockedBackgroundStatus.mockReturnValue({
      state: 'PROMOTED',
      stopOnTaskRemoved: false,
      unthrottled: true,
    });
    await ingestFixes([
      movingFix(12, 24),
      movingFix(14, 30),
      movingFix(16, 36),
    ]);

    expect(getGpsRecordingSnapshot().session?.status).toBe('recording');
    expect(getGpsRecordingSnapshot().session?.autoPaused).toBe(false);
  });

  it('releases the watcher and stops the background session on finish', async () => {
    await startRecording({ activity: 'run', notification });

    await finishRecording();

    expect(currentWatch.dispose).toHaveBeenCalledTimes(1);
    expect(mockedStopSession).toHaveBeenCalledTimes(1);
    expect(mockedLocation.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('also stops a leftover legacy task on finish', async () => {
    mockedLocation.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    await startRecording({ activity: 'run', notification });

    await finishRecording();

    expect(mockedLocation.stopLocationUpdatesAsync).toHaveBeenCalledWith(
      GPS_RECORDING_TASK_NAME
    );
    expect(mockedStopSession).toHaveBeenCalledTimes(1);
  });

  it('releases the watcher and stops the background session on discard', async () => {
    await startRecording({ activity: 'run', notification });

    await discardRecording();

    expect(currentWatch.dispose).toHaveBeenCalledTimes(1);
    expect(mockedStopSession).toHaveBeenCalledTimes(1);
    expect(mockedLocation.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('starts neither the watcher nor the session for an indoor recording', async () => {
    await startRecording({ activity: 'run', indoor: true, notification });

    expect(mockedWatchPosition).not.toHaveBeenCalled();
    expect(mockedEnsureStarted).not.toHaveBeenCalled();
    expect(mockedLocation.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });
});

describe('restoring a recording without Google Play Services', () => {
  it.each(['recording', 'paused'] as const)(
    'restarts the watcher for a restored %s recording',
    async (status) => {
      await AsyncStorage.setItem(
        SESSION_KEY,
        JSON.stringify(
          sessionEntry({
            status,
            pausedAt: status === 'paused' ? T0 + 1000 : null,
          })
        )
      );

      await hydrate();

      expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
      expect(mockedEnsureStarted).not.toHaveBeenCalled();
    }
  );

  it('keeps the framework watcher for a framework recording when Play Services is available again', async () => {
    mockUsesFrameworkLocation = false;
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(sessionEntry({ locationProvider: 'framework' }))
    );

    await hydrate();

    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
  });

  it('starts the background session when restoring a framework recording', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        sessionEntry({ locationProvider: 'framework', notification })
      )
    );

    await hydrate();

    expect(mockedEnsureStarted).toHaveBeenCalledWith({
      notificationTitle: 'Recording',
      notificationBody: 'Tracking',
      stopOnTaskRemoved: false,
    });
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(FRAMEWORK_SESSION_KEY)).toBe('1');
  });

  it('transfers a restored legacy recording when Play Services is unavailable', async () => {
    mockedLocation.hasStartedLocationUpdatesAsync.mockResolvedValueOnce(true);
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(sessionEntry({ locationProvider: 'legacy', notification }))
    );

    await hydrate();

    expect(mockedLocation.stopLocationUpdatesAsync).toHaveBeenCalledWith(
      GPS_RECORDING_TASK_NAME
    );
    expect(mockedEnsureStarted).toHaveBeenCalledWith({
      notificationTitle: 'Recording',
      notificationBody: 'Tracking',
      stopOnTaskRemoved: false,
    });
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(getGpsRecordingSnapshot().session?.locationProvider).toBe(
      'framework'
    );
    const stored = await AsyncStorage.getItem(SESSION_KEY);
    expect(JSON.parse(stored ?? '{}').locationProvider).toBe('framework');
  });

  it('transfers a restored recording saved before the provider was stored', async () => {
    mockedLocation.hasStartedLocationUpdatesAsync.mockResolvedValueOnce(true);
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(sessionEntry({ notification }))
    );

    await hydrate();

    expect(mockedLocation.stopLocationUpdatesAsync).toHaveBeenCalledWith(
      GPS_RECORDING_TASK_NAME
    );
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    const stored = await AsyncStorage.getItem(SESSION_KEY);
    expect(JSON.parse(stored ?? '{}').locationProvider).toBe('framework');
  });

  it('keeps capturing a transferred legacy recording when saving it fails', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(sessionEntry({ locationProvider: 'legacy', notification }))
    );
    jest
      .mocked(AsyncStorage.setItem)
      .mockRejectedValueOnce(new Error('disk full'));

    await hydrate();

    expect(addLog).toHaveBeenCalledWith(
      '[GPS Recording] Could not save location provider: disk full',
      'WARNING'
    );
    expect(mockedEnsureStarted).toHaveBeenCalledTimes(1);
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(getGpsRecordingSnapshot().session?.locationProvider).toBe(
      'framework'
    );
  });

  it('does not restart the watcher for an indoor recording', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(sessionEntry({ indoor: true }))
    );

    await hydrate();

    expect(mockedWatchPosition).not.toHaveBeenCalled();
  });

  it('does not restart the watcher for a finished recording', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        sessionEntry({ status: 'finished', finishedAt: T0 + 60_000 })
      )
    );

    await hydrate();

    expect(mockedWatchPosition).not.toHaveBeenCalled();
  });

  it('stops a leftover framework session after an interrupted finish', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        sessionEntry({
          status: 'finished',
          finishedAt: T0 + 60_000,
          locationProvider: 'framework',
        })
      )
    );
    await AsyncStorage.setItem(FRAMEWORK_SESSION_KEY, '1');

    await hydrate();

    expect(mockedWatchPosition).not.toHaveBeenCalled();
    expect(mockedStopSession).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(FRAMEWORK_SESSION_KEY)).toBeNull();
  });

  it('stops a leftover framework session when no recording was restored', async () => {
    await AsyncStorage.setItem(FRAMEWORK_SESSION_KEY, '1');

    await hydrate();

    expect(mockedStopSession).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(FRAMEWORK_SESSION_KEY)).toBeNull();
  });

  it('retries a failed watcher restart when the app returns to the foreground', async () => {
    await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(sessionEntry()));
    mockedWatchPosition.mockImplementationOnce(() => {
      throw new Error('location services off');
    });

    await hydrate();

    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
    expect(addLog).toHaveBeenCalledWith(
      '[GPS Recording] Could not restart location watcher: location services off',
      'WARNING'
    );

    emitAppState('active');

    expect(mockedWatchPosition).toHaveBeenCalledTimes(2);
  });

  it('retries the background session on foreground when it is not running', async () => {
    await AsyncStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        sessionEntry({ locationProvider: 'framework', notification })
      )
    );
    await hydrate();
    mockedEnsureStarted.mockClear();
    mockedBackgroundStatus.mockReturnValue({
      state: 'NOT_RUNNING',
      stopOnTaskRemoved: false,
      unthrottled: false,
    });

    emitAppState('active');
    await ingestFixes([]);

    expect(mockedEnsureStarted).toHaveBeenCalledWith({
      notificationTitle: 'Recording',
      notificationBody: 'Tracking',
      stopOnTaskRemoved: false,
    });
    expect(mockedWatchPosition).toHaveBeenCalledTimes(1);
  });
});
