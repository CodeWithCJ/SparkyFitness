import { vi, beforeEach, describe, it, expect, assert } from 'vitest';
import { getGarminDateChunks } from '../integrations/garminconnect/garminConnectService.js';

const { fakeClient } = vi.hoisted(() => {
  const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
  const clientRelease = vi.fn();
  return {
    clientQuery,
    clientRelease,
    fakeClient: { query: clientQuery, release: clientRelease },
  };
});

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn().mockResolvedValue(fakeClient),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/exerciseEntry.js', () => ({
  acquireExerciseEntrySyncLockWithClient: vi.fn(),
  default: {
    deleteExerciseEntriesByEntrySourceAndDateWithClient: vi.fn(),
    _createExerciseEntryWithClient: vi.fn().mockResolvedValue({
      entry: { id: 'created-exercise-entry-id' },
    }),
  },
}));
vi.mock('../models/exercisePresetEntryRepository.js', () => ({
  default: {
    deleteExercisePresetEntriesByEntrySourceAndDateWithClient: vi.fn(),
    createExercisePresetEntryWithClient: vi
      .fn()
      .mockResolvedValue({ id: 'preset-entry-id' }),
  },
}));
vi.mock('../models/workoutPresetRepository.js', () => ({
  default: {
    getWorkoutPresetByName: vi.fn().mockResolvedValue(null),
    createWorkoutPreset: vi.fn().mockResolvedValue({ id: 'workout-preset-id' }),
    addExerciseToWorkoutPreset: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  default: {
    _createActivityDetailWithClient: vi
      .fn()
      .mockResolvedValue({ id: 'detail-id' }),
    _deleteActivityDetailsByEntryIdAndProviderWithClient: vi.fn(),
  },
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  _bulkInsertExerciseEntryLapsWithClient: vi.fn(),
  _deleteExerciseEntryLapsWithClient: vi.fn(),
  _deleteExerciseEntryGpsPointsWithClient: vi.fn(),
  _bulkInsertExerciseEntryGpsPointsWithClient: vi.fn(),
  _bulkInsertExerciseEntryHrZonesWithClient: vi.fn(),
  _replaceExerciseEntryHrZonesWithClient: vi.fn(),
}));
vi.mock('../models/syncedWorkoutSessionRepository.js', () => ({
  upsertSyncedSessionWithClient: vi.fn().mockResolvedValue('preset-entry-id'),
  moveEntryToSessionWithClient: vi.fn(),
}));
vi.mock('../services/garmin/garminExerciseMapper.js', () => ({
  getOrCreateGarminExercise: vi
    .fn()
    .mockImplementation((_userId, name, _category) =>
      Promise.resolve({ id: `ex-${name}`, name })
    ),
}));

import type { PoolClient } from 'pg';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import {
  moveEntryToSessionWithClient,
  upsertSyncedSessionWithClient,
} from '../models/syncedWorkoutSessionRepository.js';
import {
  processGarminWorkoutSession,
  type GarminSessionData,
} from '../services/garmin/garminActivityProcessor.js';

describe('Garmin Date Chunking', () => {
  it('splits single day range into one chunk', () => {
    const chunks = getGarminDateChunks('2026-08-01', '2026-08-01', 7);
    expect(chunks).toEqual([{ start: '2026-08-01', end: '2026-08-01' }]);
  });

  it('splits 7-day range into one chunk', () => {
    const chunks = getGarminDateChunks('2026-08-01', '2026-08-07', 7);
    expect(chunks).toEqual([{ start: '2026-08-01', end: '2026-08-07' }]);
  });

  it('splits 15-day range into 3 chunks of max 7 days', () => {
    const chunks = getGarminDateChunks('2026-08-01', '2026-08-15', 7);
    expect(chunks).toEqual([
      { start: '2026-08-01', end: '2026-08-07' },
      { start: '2026-08-08', end: '2026-08-14' },
      { start: '2026-08-15', end: '2026-08-15' },
    ]);
  });
});

describe('Garmin Strength Activity Processor - summarizedExerciseSets Fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('synthesizes exercise entries from summarizedExerciseSets when exerciseSets is empty', async () => {
    const sessionData: GarminSessionData = {
      activity: {
        activityId: 10001,
        activityType: { typeKey: 'strength_training' },
        activityName: 'Morning Strength',
        startTimeLocal: '2026-08-10 08:00:00',
        duration: 3600,
        summarizedExerciseSets: [
          {
            category: 'BENCH_PRESS',
            subCategory: 'BARBELL_BENCH_PRESS',
            sets: 3,
            reps: 30,
            volume: 180000, // 180 kg total volume -> 60 kg per rep
            duration: 900,
          },
          {
            category: 'SQUAT',
            subCategory: 'BARBELL_SQUAT',
            sets: 4,
            reps: 32,
            volume: 320000, // 320 kg total volume -> 100 kg per rep
            duration: 1200,
          },
        ],
      },
      exercise_sets: {
        exerciseSets: [], // Empty exercise sets
      },
    };

    await processGarminWorkoutSession(
      'user-1',
      sessionData,
      fakeClient as unknown as PoolClient,
      'UTC'
    );

    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenCalledTimes(2);

    const firstCallArgs = vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mock.calls[0][2];
    assert(firstCallArgs.sets);
    expect(firstCallArgs.sets).toHaveLength(3);
    expect(firstCallArgs.sets![0].reps).toBe(10);
    expect(firstCallArgs.sets![0].weight).toBe(6); // 180000 / 30 * 0.001 = 6 kg

    const secondCallArgs = vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mock.calls[1][2];
    assert(secondCallArgs.sets);
    expect(secondCallArgs.sets).toHaveLength(4);
    expect(secondCallArgs.sets![0].reps).toBe(8);
    expect(secondCallArgs.sets![0].weight).toBe(10); // 320000 / 32 * 0.001 = 10 kg
  });

  it('falls back to summarizedExerciseSets when individual exercise sets lack exercise names', async () => {
    const sessionData: GarminSessionData = {
      activity: {
        activityId: 10002,
        activityType: { typeKey: 'strength_training' },
        activityName: 'Upper Body Workout',
        startTimeLocal: '2026-08-10 09:00:00',
        duration: 1800,
        summarizedExerciseSets: [
          {
            category: 'CHEST',
            subCategory: 'INCLINE_DUMBBELL_PRESS',
            sets: 2,
            reps: 20,
            volume: 80000,
          },
        ],
      },
      exercise_sets: {
        exerciseSets: [
          {
            setType: 'ACTIVE',
            duration: 45,
            repetitionCount: 10,
            weight: 20000, // 20 kg
            exercises: [], // empty exercises
            stepIndex: 0,
          },
          {
            setType: 'REST',
            duration: 60,
          },
          {
            setType: 'ACTIVE',
            duration: 45,
            repetitionCount: 10,
            weight: 20000,
            exercises: [], // empty exercises
            stepIndex: 0,
          },
        ],
      },
    };

    await processGarminWorkoutSession(
      'user-1',
      sessionData,
      fakeClient as unknown as PoolClient,
      'UTC'
    );

    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenCalledTimes(1);

    const callArgs = vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mock.calls[0][2];
    expect(callArgs.sets).toHaveLength(2);
    expect(callArgs.notes).toContain('INCLINE_DUMBBELL_PRESS');
  });

  it('matches matching category from multiple summarizedExerciseSets entries', async () => {
    const sessionData: GarminSessionData = {
      activity: {
        activityId: 10003,
        activityType: { typeKey: 'strength_training' },
        activityName: 'Mixed Strength Workout',
        startTimeLocal: '2026-08-10 10:00:00',
        duration: 2400,
        summarizedExerciseSets: [
          {
            category: 'SQUAT',
            subCategory: 'BARBELL_SQUAT',
            sets: 2,
            reps: 16,
            volume: 160000,
          },
          {
            category: 'BENCH_PRESS',
            subCategory: 'BARBELL_BENCH_PRESS',
            sets: 2,
            reps: 20,
            volume: 120000,
          },
        ],
      },
      exercise_sets: {
        exerciseSets: [
          {
            setType: 'ACTIVE',
            duration: 40,
            repetitionCount: 10,
            weight: 60000,
            exercises: [{ category: 'BENCH_PRESS' }], // matches 2nd summary
            stepIndex: 5, // arbitrary stepIndex
          },
        ],
      },
    };

    await processGarminWorkoutSession(
      'user-1',
      sessionData,
      fakeClient as unknown as PoolClient,
      'UTC'
    );

    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenCalledTimes(1);

    const callArgs = vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mock.calls[0][2];
    expect(callArgs.notes).toContain('BARBELL_BENCH_PRESS');
  });
});

describe('Garmin strength sessions survive a re-sync (#3467)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const session = (activityId?: number): GarminSessionData => ({
    activity: {
      ...(activityId === undefined ? {} : { activityId }),
      activityName: 'Morning Strength',
      startTimeLocal: '2026-08-10 08:00:00',
      summarizedExerciseSets: [
        { category: 'BENCH_PRESS', sets: 1, reps: 10, duration: 60 },
        { category: 'SQUAT', sets: 1, reps: 10, duration: 60 },
      ],
    },
    exercise_sets: { exerciseSets: [] },
  });

  it('keeps the session by its activity id, adopting one stored before, and reports what it wrote', async () => {
    const writes = { entryIds: [] as string[], sessionIds: [] as string[] };
    await processGarminWorkoutSession(
      'user-1',
      session(10001),
      fakeClient as unknown as PoolClient,
      'UTC',
      writes
    );

    expect(upsertSyncedSessionWithClient).toHaveBeenCalledWith(
      fakeClient,
      'user-1',
      'user-1',
      'garmin',
      expect.objectContaining({
        source_id: '10001',
        name: 'Morning Strength',
        entry_date: '2026-08-10',
      }),
      { legacyEntrySourceIdPrefix: '10001_' }
    );
    expect(
      exercisePresetEntryRepository.createExercisePresetEntryWithClient
    ).not.toHaveBeenCalled();
    // Each entry, updated in place or new, is moved under the kept session.
    expect(moveEntryToSessionWithClient).toHaveBeenCalledTimes(2);
    expect(moveEntryToSessionWithClient).toHaveBeenCalledWith(
      fakeClient,
      'user-1',
      'created-exercise-entry-id',
      'preset-entry-id'
    );
    expect(writes).toEqual({
      entryIds: ['created-exercise-entry-id', 'created-exercise-entry-id'],
      sessionIds: ['preset-entry-id'],
    });
    const sourceIds = vi
      .mocked(exerciseEntryRepository._createExerciseEntryWithClient)
      .mock.calls.map(([, , entryData]) => entryData.source_id);
    expect(sourceIds).toEqual(['10001_0', '10001_1']);
  });

  it('replaces the session detail instead of adding another copy', async () => {
    await processGarminWorkoutSession(
      'user-1',
      session(10001),
      fakeClient as unknown as PoolClient,
      'UTC'
    );

    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      'user-1',
      'preset-entry-id',
      'garmin',
      'full_activity_data'
    );
  });

  it('writes a new session when the activity has no id to match', async () => {
    await processGarminWorkoutSession(
      'user-1',
      session(),
      fakeClient as unknown as PoolClient,
      'UTC'
    );

    expect(upsertSyncedSessionWithClient).not.toHaveBeenCalled();
    expect(
      exercisePresetEntryRepository.createExercisePresetEntryWithClient
    ).toHaveBeenCalled();
  });
});
