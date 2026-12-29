import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Encoder, Profile, Utils } from '@garmin/fitsdk';
import { getClient } from '../db/poolManager.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import { getOrCreateGarminExercise } from '../services/garminService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import * as workoutTelemetryRepo from '../models/workoutTelemetryRepository.js';
import {
  getWorkoutsBetween,
  hasImportedWorkout,
} from '../models/importedWorkoutRepository.js';
import {
  importFitBuffer,
  importFitFiles,
} from '../services/fitImportService.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../models/exerciseEntry.js', () => ({
  default: {
    _createExerciseEntryWithClient: vi.fn(),
    updateExerciseEntryTelemetryOnly: vi.fn(),
    // Telemetry now writes inside persistFitEntry's transaction.
    _updateExerciseEntryTelemetryOnlyWithClient: vi.fn(),
  },
}));
vi.mock('../models/workoutPresetRepository.js', () => ({
  default: {
    getWorkoutPresetByName: vi.fn(),
    createWorkoutPreset: vi.fn(),
    addExerciseToWorkoutPreset: vi.fn(),
  },
}));
vi.mock('../models/exercisePresetEntryRepository.js', () => ({
  default: {
    createExercisePresetEntryWithClient: vi.fn(),
  },
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  _bulkInsertExerciseEntryLapsWithClient: vi.fn(),
  _bulkInsertExerciseEntryGpsPointsWithClient: vi.fn(),
  _replaceExerciseEntryHrZonesWithClient: vi.fn(),
  bulkInsertExerciseEntryLaps: vi.fn(),
  bulkInsertExerciseEntryGpsPoints: vi.fn(),
  bulkInsertExerciseEntryHrZones: vi.fn(),
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  default: {
    _createActivityDetailWithClient: vi.fn(),
    _deleteActivityDetailsByEntryIdAndProviderWithClient: vi.fn(),
  },
}));
vi.mock('../services/garminService.js', () => ({
  getOrCreateGarminExercise: vi.fn(),
}));
vi.mock('../models/importedWorkoutRepository.js', () => ({
  getWorkoutsBetween: vi.fn(),
  hasImportedWorkout: vi.fn(),
}));
vi.mock('../services/CalorieCalculationService.js', () => ({
  default: { estimateCaloriesBurnedPerHour: vi.fn().mockResolvedValue(600) },
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: {
    resolveZonesForUser: vi.fn().mockResolvedValue({
      floors: [95, 114, 133, 152, 171],
      effectiveMethod: 'percent_max',
    }),
  },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(),
}));

const FIXTURE_BUFFER = readFileSync(
  new URL('./fixtures/tennis-activity.fit', import.meta.url)
);

/** Minimal valid FIT file built in-test; sessions param pins rejection paths. */
function encodeMinimalFit(sessionCount: number, withActivityMesg = false) {
  const start = new Date('2026-01-15T02:00:00Z');
  const encoder = new Encoder();
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.FILE_ID,
    type: 'activity',
    manufacturer: 'garmin',
    serialNumber: 99,
    timeCreated: Utils.convertDateToDateTime(start),
  });
  for (let i = 0; i < sessionCount; i++) {
    encoder.writeMesg({
      mesgNum: Profile.MesgNum.SESSION,
      timestamp: Utils.convertDateToDateTime(start),
      startTime: Utils.convertDateToDateTime(start),
      totalTimerTime: 600,
      totalCalories: 100,
      sport: 'tennis',
      messageIndex: i,
    });
  }
  if (withActivityMesg) {
    encoder.writeMesg({
      mesgNum: Profile.MesgNum.ACTIVITY,
      timestamp: Utils.convertDateToDateTime(start),
      localTimestamp: Utils.convertDateToDateTime(
        new Date(start.getTime() - 3 * 60 * 60 * 1000)
      ),
      numSessions: sessionCount,
    });
  }
  return Buffer.from(encoder.close());
}

function encodeStrengthFit() {
  const start = new Date('2026-01-15T02:00:00Z');
  const encoder = new Encoder();
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.FILE_ID,
    type: 'activity',
    manufacturer: 'garmin',
    serialNumber: 101,
    timeCreated: Utils.convertDateToDateTime(start),
  });
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.SESSION,
    timestamp: Utils.convertDateToDateTime(start),
    startTime: Utils.convertDateToDateTime(start),
    totalTimerTime: 600,
    totalCalories: 59,
    metabolicCalories: 21,
    trainingLoadPeak: 2.58,
    sport: 'training',
    subSport: 'strengthTraining',
  });
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.WORKOUT,
    wktName: 'Upper Body',
    sport: 'training',
    subSport: 'strengthTraining',
    numValidSteps: 1,
  });
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.SET,
    timestamp: Utils.convertDateToDateTime(start),
    startTime: Utils.convertDateToDateTime(start),
    duration: 30,
    repetitions: 10,
    weight: 20,
    category: ['benchPress'],
    categorySubtype: [0],
    setType: 'active',
  });
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.SET,
    timestamp: Utils.convertDateToDateTime(new Date(start.getTime() + 60000)),
    startTime: Utils.convertDateToDateTime(new Date(start.getTime() + 60000)),
    duration: 30,
    repetitions: 12,
    weight: 15,
    category: ['tricepsExtension'],
    categorySubtype: [0],
    setType: 'active',
  });
  return Buffer.from(encoder.close());
}

const mockClient = { query: vi.fn(), release: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  // Default shape for any ad-hoc client.query() call made directly by the code
  // under test, so a query that isn't explicitly stubbed returns an empty set
  // rather than undefined.
  mockClient.query.mockResolvedValue({ rows: [] });
  vi.mocked(getClient).mockResolvedValue(mockClient);
  vi.mocked(
    exerciseEntryRepository._createExerciseEntryWithClient
  ).mockResolvedValue({ entry: { id: 'entry-1' }, operation: 'created' });
  vi.mocked(
    activityDetailsRepository._createActivityDetailWithClient
  ).mockResolvedValue({ id: 'detail-1' });
  vi.mocked(
    activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
  ).mockResolvedValue({ message: 'ok' });
  vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
    null
  );
  vi.mocked(workoutPresetRepository.createWorkoutPreset).mockResolvedValue({
    id: 'preset-1',
    user_id: 'user-1',
    name: 'Upper Body',
  } as never);
  vi.mocked(
    exercisePresetEntryRepository.createExercisePresetEntryWithClient
  ).mockResolvedValue({
    id: 'preset-entry-1',
    user_id: 'user-1',
    workout_preset_id: 'preset-1',
    entry_date: '2026-01-14',
  } as never);
  vi.mocked(getOrCreateGarminExercise).mockResolvedValue({ id: 'exercise-1' });
  vi.mocked(loadUserTimezone).mockResolvedValue('America/New_York');
  vi.mocked(hasImportedWorkout).mockResolvedValue(false);
  vi.mocked(getWorkoutsBetween).mockResolvedValue([]);
});

function fixtureFile(name = 'tennis.fit') {
  return { originalname: name, buffer: FIXTURE_BUFFER };
}

describe('importFitFiles', () => {
  it('imports a valid file inside one transaction with garmin_fit everywhere', async () => {
    const response = await importFitFiles('user-1', 'actor-1', [fixtureFile()]);

    expect(response).toMatchObject({ created: 1, updated: 0, failed: 0 });
    expect(response.results[0]).toEqual({
      fileName: 'tennis.fit',
      status: 'created',
      exerciseEntryId: 'entry-1',
      entryDate: '2026-01-14',
      activityName: 'Synthetic Tennis',
      sport: 'tennis',
    });

    expect(getClient).toHaveBeenCalledWith('user-1', 'actor-1');
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenCalledWith(
      mockClient,
      'user-1',
      expect.objectContaining({
        exercise_id: 'exercise-1',
        entry_date: '2026-01-14',
        source_id: expect.stringMatching(/^1234567890_/),
        calories_burned: 850,
      }),
      'actor-1',
      'garmin_fit'
    );
    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledWith(mockClient, 'user-1', 'entry-1', 'garmin_fit');
    expect(
      activityDetailsRepository._createActivityDetailWithClient
    ).toHaveBeenCalledWith(
      mockClient,
      expect.objectContaining({
        exercise_entry_id: 'entry-1',
        provider_name: 'garmin_fit',
        detail_type: 'full_activity_data',
        created_by_user_id: 'actor-1',
        updated_by_user_id: 'actor-1',
      })
    );
    expect(mockClient.query).toHaveBeenCalledWith('BEGIN');
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
    expect(mockClient.query).not.toHaveBeenCalledWith('ROLLBACK');
    expect(mockClient.release).toHaveBeenCalled();
  });

  it('reports updated when the repository deduplicates on source_id', async () => {
    vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mockResolvedValue({ entry: { id: 'entry-1' }, operation: 'updated' });

    const response = await importFitFiles('user-1', 'actor-1', [fixtureFile()]);
    expect(response).toMatchObject({ created: 0, updated: 1, failed: 0 });
    expect(response.results[0].status).toBe('updated');
  });

  it('isolates per-file failures and keeps importing the rest of the batch', async () => {
    const response = await importFitFiles('user-1', 'actor-1', [
      { originalname: 'notes.txt', buffer: Buffer.from('hello') },
      { originalname: 'corrupt.fit', buffer: Buffer.from('not really fit') },
      { originalname: 'multi.fit', buffer: encodeMinimalFit(2) },
      fixtureFile('good.fit'),
    ]);

    expect(response).toMatchObject({ created: 1, updated: 0, failed: 3 });
    expect(response.message).toBe('Imported 1 of 4 file(s).');
    const [txt, corrupt, multi, good] = response.results;
    expect(txt).toMatchObject({
      status: 'failed',
      reason: 'Only .fit, .gpx and .tcx files are supported.',
    });
    expect(corrupt).toMatchObject({
      status: 'failed',
      reason: 'Not a FIT file.',
    });
    expect(multi.status).toBe('failed');
    expect(multi.reason).toMatch(/multi-session/i);
    expect(good.status).toBe('created');
  });

  it('rolls back the transaction when the detail write fails', async () => {
    vi.mocked(activityDetailsRepository._createActivityDetailWithClient)
      .mockRejectedValueOnce(new Error('detail insert failed'))
      .mockResolvedValue({ id: 'detail-1' });

    const response = await importFitFiles('user-1', 'actor-1', [
      fixtureFile('first.fit'),
      fixtureFile('second.fit'),
    ]);

    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(response.results[0]).toMatchObject({
      status: 'failed',
      reason: 'detail insert failed',
    });
    // The failed transaction never poisons the next file.
    expect(response.results[1].status).toBe('created');
    // persistFitEntry always releases its client (1 per file = 2), plus one release
    // per telemetry writer invoked for the successful file's laps/GPS/HR-zones — not
    // asserting an exact count here since that varies with the fixture's content.
    expect(mockClient.release.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('rolls back the entry when a telemetry write fails', async () => {
    // Telemetry used to be written after COMMIT on separate connections, so a
    // failure here left a committed activity with no laps/GPS/zones attached.
    // It now shares persistFitEntry's transaction, so the whole import unwinds.
    vi.mocked(
      exerciseEntryRepository._updateExerciseEntryTelemetryOnlyWithClient
    ).mockRejectedValueOnce(new Error('telemetry write failed'));

    const response = await importFitFiles('user-1', 'actor-1', [
      fixtureFile('first.fit'),
    ]);

    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
    expect(response.results[0]).toMatchObject({
      status: 'failed',
      reason: 'telemetry write failed',
    });
  });

  it('falls back to the profile timezone when the file has no local time', async () => {
    const response = await importFitFiles('user-1', 'actor-1', [
      { originalname: 'nolocal.fit', buffer: encodeMinimalFit(1) },
    ]);

    expect(loadUserTimezone).toHaveBeenCalledWith('user-1');
    // 2026-01-15T02:00Z is still Jan 14 in America/New_York.
    expect(response.results[0]).toMatchObject({
      status: 'created',
      entryDate: '2026-01-14',
    });
    expect(response.results[0].warning).toMatch(/profile timezone/);
  });

  it('finds or creates the shared Garmin exercise from the sport key', async () => {
    await importFitFiles('user-1', 'actor-1', [fixtureFile()]);
    expect(getOrCreateGarminExercise).toHaveBeenCalledWith(
      'user-1',
      'tennis',
      'tennis'
    );
  });

  it('imports a strength workout into presets, preset entries, and exercises with sets and training_load', async () => {
    const strengthBuffer = encodeStrengthFit();
    const response = await importFitFiles('user-1', 'actor-1', [
      { originalname: 'strength.fit', buffer: strengthBuffer },
    ]);

    expect(response.results[0]).toMatchObject({
      status: 'created',
      fileName: 'strength.fit',
      activityName: 'Upper Body',
    });
    expect(
      exercisePresetEntryRepository.createExercisePresetEntryWithClient
    ).toHaveBeenCalled();
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenNthCalledWith(
      1,
      mockClient,
      'user-1',
      expect.objectContaining({
        training_load: 2.58,
        calories_burned: 30,
        exercise_preset_entry_id: 'preset-entry-1',
        sets: expect.arrayContaining([
          expect.objectContaining({
            reps: 10,
            weight: 20,
            set_type: 'Working Set',
          }),
        ]),
      }),
      'actor-1',
      'garmin_fit',
      'preset-entry-1',
      { skipDuplicateCheck: true }
    );
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenNthCalledWith(
      2,
      mockClient,
      'user-1',
      expect.objectContaining({
        training_load: null,
        calories_burned: 30,
        exercise_preset_entry_id: 'preset-entry-1',
      }),
      'actor-1',
      'garmin_fit',
      'preset-entry-1',
      { skipDuplicateCheck: true }
    );
    expect(
      activityDetailsRepository._createActivityDetailWithClient
    ).toHaveBeenCalledWith(
      mockClient,
      expect.objectContaining({
        detail_type: 'full_workout_data',
        exercise_preset_entry_id: 'preset-entry-1',
      })
    );
  });
});

const START_MS = Date.UTC(2026, 0, 15, 2, 0, 0);

/** A ten-minute run, one point every ten seconds. */
function gpxFile(name = 'run.gpx', withTimes = true) {
  const points = Array.from({ length: 61 }, (_, i) => {
    const time = withTimes
      ? `<time>${new Date(START_MS + i * 10_000).toISOString()}</time>`
      : '';
    return `<trkpt lat="${40 + i * 0.00027}" lon="-74"><ele>10</ele>${time}<extensions><ns3:TrackPointExtension><ns3:hr>140</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>`;
  }).join('');
  return {
    originalname: name,
    buffer: Buffer.from(
      `<?xml version="1.0"?><gpx><trk><name>Evening Run</name><type>running</type><trkseg>${points}</trkseg></trk></gpx>`
    ),
  };
}

const sameRunFromGarmin = {
  id: 'garmin-entry',
  exercise_name: 'Running',
  preset_name: null,
  exercise_preset_entry_id: null,
  entry_date: '2026-01-14',
  entry_time: '21:00:00',
  record_timezone: 'America/New_York',
  duration_minutes: 10,
  elapsed_time_seconds: null,
  source: 'garmin',
  lap_start: null,
  track_start: null,
};

describe('importFitFiles with GPX and TCX', () => {
  it('stores a GPX on the local day and time with estimated calories and own zones', async () => {
    const response = await importFitFiles('user-1', 'actor-1', [
      gpxFile('RUN.GPX'),
    ]);

    expect(response.results[0]).toMatchObject({
      status: 'created',
      entryDate: '2026-01-14',
      activityName: 'Evening Run',
      sport: 'running',
    });
    expect(response.results[0].warning).toMatch(/estimated/);
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenCalledWith(
      mockClient,
      'user-1',
      expect.objectContaining({
        entry_date: '2026-01-14',
        entry_time: '21:00',
        calories_burned: 100,
        avg_heart_rate: 140,
        source_id: `gpx_${START_MS / 1000}`,
      }),
      'actor-1',
      'workout_file'
    );
    const zones = vi.mocked(
      workoutTelemetryRepo._replaceExerciseEntryHrZonesWithClient
    ).mock.calls[0]![3];
    expect(zones.length).toBeGreaterThan(0);
    expect(zones[0]).toMatchObject({ zone_method: 'percent_max' });
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).toHaveBeenCalled();
  });

  it('clears the old zones when an imported file has no heart rate', async () => {
    const file = gpxFile();
    const buffer = Buffer.from(
      file.buffer.toString().replace(/<extensions>.*?<\/extensions>/g, '')
    );
    await importFitFiles('user-1', 'actor-1', [{ ...file, buffer }]);
    expect(
      workoutTelemetryRepo._replaceExerciseEntryHrZonesWithClient
    ).toHaveBeenCalledWith(mockClient, 'user-1', 'entry-1', []);
  });

  it('says why a GPX with no times is not a workout', async () => {
    const response = await importFitFiles('user-1', 'actor-1', [
      gpxFile('route.gpx', false),
    ]);
    expect(response).toMatchObject({ created: 0, failed: 1 });
    expect(response.results[0].reason).toMatch(/route and not a workout/);
  });

  it('fails a broken XML file without stopping the batch', async () => {
    const response = await importFitFiles('user-1', 'actor-1', [
      { originalname: 'broken.tcx', buffer: Buffer.from('<gpx><trk>') },
      gpxFile(),
    ]);
    expect(response.results.map((r) => r.status)).toEqual([
      'failed',
      'created',
    ]);
  });

  it('skips a workout already in the diary and writes nothing', async () => {
    vi.mocked(getWorkoutsBetween).mockResolvedValue([sameRunFromGarmin]);
    const response = await importFitFiles('user-1', 'actor-1', [gpxFile()]);

    expect(response).toMatchObject({ created: 0, skipped: 1, failed: 0 });
    expect(response.results[0]).toMatchObject({
      status: 'skipped',
      duplicateOf: { exerciseEntryId: 'garmin-entry', source: 'garmin' },
    });
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).not.toHaveBeenCalled();
    expect(getOrCreateGarminExercise).not.toHaveBeenCalled();
  });

  it('imports it anyway when asked', async () => {
    vi.mocked(getWorkoutsBetween).mockResolvedValue([sameRunFromGarmin]);
    const response = await importFitFiles('user-1', 'actor-1', [gpxFile()], {
      allowDuplicates: true,
    });
    expect(response).toMatchObject({ created: 1, skipped: 0 });
  });

  it('updates a file imported before instead of skipping it', async () => {
    vi.mocked(hasImportedWorkout).mockResolvedValue(true);
    vi.mocked(getWorkoutsBetween).mockResolvedValue([sameRunFromGarmin]);
    const response = await importFitFiles('user-1', 'actor-1', [gpxFile()]);
    expect(response.skipped).toBe(0);
  });

  it('checks uploaded FIT files too, but not the ones a sync brings in', async () => {
    const tennis = {
      ...sameRunFromGarmin,
      exercise_name: 'Tennis',
    };
    vi.mocked(getWorkoutsBetween).mockResolvedValue([tennis]);
    const buffer = encodeMinimalFit(1);
    const uploaded = await importFitFiles('user-1', 'actor-1', [
      { originalname: 'tennis.fit', buffer },
    ]);
    expect(uploaded.results[0].status).toBe('skipped');

    const synced = await importFitBuffer('user-1', 'actor-1', buffer, 'x.fit');
    expect(synced.status).toBe('created');
  });
});
