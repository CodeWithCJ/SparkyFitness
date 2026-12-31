import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { buildRacePacePlan } from '@workspace/shared';

jest.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  hasServicesEnabledAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
  hasStartedLocationUpdatesAsync: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/services/haptics', () => ({
  fireImpactHaptic: jest.fn(),
}));
jest.mock('../../src/services/recordingCues', () => ({
  beginRecordingCues: jest.fn(),
  endRecordingCues: jest.fn(),
  stopRecordingCues: jest.fn(),
  speakRecordingCue: jest.fn(),
}));

import { speakRecordingCue } from '../../src/services/recordingCues';
import {
  getGpsRecordingSnapshot,
  hydrate,
  ingestFixes,
  markRaceMarker,
  pauseRecording,
  resetRecordingStateForTests,
  resumeRecording,
  startRecording,
} from '../../src/services/gpsRecordingService';
import { readRacePacer } from '../../src/utils/racePacer';

const notification = { title: 'Recording', body: 'Tracking' };
const T0 = new Date(2026, 9, 10, 8, 0, 0).getTime();
const DEG_PER_METER = 1 / 111_194.9;
/** 3 km in 15:00: 5:00 per km. */
const pacer = {
  raceName: 'Park 3K',
  plan: buildRacePacePlan({
    distanceMeters: 3000,
    goalSeconds: 900,
    splitMeters: 1000,
  })!,
};
let clock = 0;
let metres = 0;

async function runAt(metersPerSecond: number, seconds: number) {
  const until = clock + seconds;
  while (clock < until) {
    clock += 2;
    metres += metersPerSecond * 2;
    jest.setSystemTime(T0 + clock * 1000);
    await ingestFixes([
      {
        t: T0 + clock * 1000,
        lat: 51.5 + metres * DEG_PER_METER,
        lon: -0.12,
        alt: null,
        hacc: 5,
        vacc: null,
        speed: metersPerSecond,
        course: null,
      },
    ]);
  }
}
const spoken = () =>
  jest.mocked(speakRecordingCue).mock.calls.map(([text]) => text);
const read = () => {
  const { session, distanceMeters } = {
    session: getGpsRecordingSnapshot().session!,
    distanceMeters: metres,
  };
  return readRacePacer(session, distanceMeters, Date.now());
};

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.setSystemTime(T0);
  jest.clearAllMocks();
  clock = 0;
  metres = 0;
  await AsyncStorage.clear();
  resetRecordingStateForTests();
  const location = Location as jest.Mocked<typeof Location>;
  location.hasServicesEnabledAsync.mockResolvedValue(true);
  location.requestForegroundPermissionsAsync.mockResolvedValue({
    granted: true,
  } as Location.LocationPermissionResponse);
  location.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
  location.startLocationUpdatesAsync.mockResolvedValue(undefined);
});

afterEach(() => jest.useRealTimers());

describe('race pacer', () => {
  test('adds where the runner stands to each split, in one utterance', async () => {
    await startRecording({
      activity: 'run',
      audioCues: 'km',
      pacer,
      notification,
    });
    // 4 m/s is 4:10 per km, 50 seconds in hand at 1 km.
    await runAt(4, 260);
    const split = spoken().filter((text) => text.includes('ahead of goal'));
    expect(split).toHaveLength(1);
    expect(split[0]).toMatch(/^1 kilometer/);
    expect(split[0]).toMatch(/Goal pace 5 minutes per kilometer\.$/);
  });

  test('notes the race time once at the race distance and keeps it', async () => {
    await startRecording({
      activity: 'run',
      audioCues: 'km',
      pacer,
      notification,
    });
    await runAt(4, 900);
    const done = getGpsRecordingSnapshot().session!.pacer!.doneSeconds!;
    expect(done).toBeGreaterThan(745);
    expect(done).toBeLessThan(760);
    expect(
      spoken().filter((text) => text.includes('Race distance done'))
    ).toHaveLength(1);
    // Jogging on after the finish does not eat the lead.
    expect(read()!.status.aheadSeconds).toBe(Math.round(900 - done));
  });

  test('is silent without voice cues but still follows the race', async () => {
    await startRecording({ activity: 'run', pacer, notification });
    await runAt(4, 800);
    expect(speakRecordingCue).not.toHaveBeenCalled();
    expect(getGpsRecordingSnapshot().session!.pacer!.doneSeconds).toBeDefined();
  });

  test('a stop counts: the race clock does not pause', async () => {
    await startRecording({ activity: 'run', pacer, notification });
    await runAt(4, 100);
    const before = read()!.status.aheadSeconds;
    await pauseRecording();
    clock += 60;
    jest.setSystemTime(T0 + clock * 1000);
    await resumeRecording();
    expect(read()!.status.aheadSeconds).toBe(before - 60);
  });

  test('a marker corrects the place, is kept, and cannot go backwards', async () => {
    await startRecording({ activity: 'run', pacer, notification });
    await runAt(4, 260);
    expect(read()!.nextMarker).toBe(1000);
    await markRaceMarker(1000);
    const marker = getGpsRecordingSnapshot().session!.pacer!.marker!;
    expect(marker.courseMeters).toBe(1000);
    expect(marker.recordedMeters).toBeGreaterThan(1000);
    expect(read()!.nextMarker).toBeNull();

    await markRaceMarker(1000);
    await markRaceMarker(3000);
    expect(getGpsRecordingSnapshot().session!.pacer!.marker).toEqual(marker);

    // An app killed mid-race picks the same race up again.
    resetRecordingStateForTests();
    await hydrate();
    expect(getGpsRecordingSnapshot().session!.pacer).toEqual({
      ...pacer,
      marker,
    });
  });

  test('needs distance, so an indoor session has none', async () => {
    await startRecording({
      activity: 'run',
      indoor: true,
      pacer,
      notification,
    });
    expect(getGpsRecordingSnapshot().session!.pacer).toBeUndefined();
  });
});
