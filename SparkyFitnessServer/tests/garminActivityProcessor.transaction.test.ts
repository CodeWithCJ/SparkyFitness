import { vi, beforeEach, describe, it, expect } from 'vitest';
import { reapplyActivityEdits } from '../services/activityEditService.js';

// processActivitiesAndWorkouts owns one transaction around every written
// entry and the range cleanup. Before that, the delete committed on its own
// connection first, so a failure part-way through the re-creates wiped the
// user's whole synced range until the next successful sync. The cleanup now
// runs after the writes and keeps the rows they wrote or updated, so a
// re-sent activity keeps its entry and what the person edited on it (#3467).

const { clientQuery, clientRelease, fakeClient } = vi.hoisted(() => {
  const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
  const clientRelease = vi.fn();
  return {
    clientQuery,
    clientRelease,
    fakeClient: { query: clientQuery, release: clientRelease },
  };
});

// Runs after the write, on a connection of its own.
vi.mock('../services/activityEditService.js', () => ({
  reapplyActivityEdits: vi.fn(),
}));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn().mockResolvedValue(fakeClient),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/exerciseEntry.js', () => ({
  acquireExerciseEntrySyncLockWithClient: vi.fn(),
  default: {
    deleteExerciseEntriesByEntrySourceAndDateWithClient: vi.fn(),
    _createExerciseEntryWithClient: vi.fn(),
  },
}));
vi.mock('../models/exercisePresetEntryRepository.js', () => ({
  default: {
    deleteExercisePresetEntriesByEntrySourceAndDateWithClient: vi.fn(),
    createExercisePresetEntryWithClient: vi.fn(),
  },
}));
vi.mock('../models/workoutPresetRepository.js', () => ({
  default: {
    getWorkoutPresetByName: vi.fn().mockResolvedValue({ id: 7 }),
    createWorkoutPreset: vi.fn(),
    addExerciseToWorkoutPreset: vi.fn(),
  },
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  default: {
    _createActivityDetailWithClient: vi.fn(),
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
vi.mock('../services/garmin/garminExerciseMapper.js', () => ({
  getOrCreateGarminExercise: vi
    .fn()
    .mockResolvedValue({ id: 'exercise-1', name: 'running' }),
}));

vi.mock('../services/garmin/garminRunProgramCompletion.js', () => ({
  completeRunProgramFromGarmin: vi.fn(),
  rateRunProgramFromGarmin: vi.fn(),
}));

import {
  completeRunProgramFromGarmin,
  rateRunProgramFromGarmin,
} from '../services/garmin/garminRunProgramCompletion.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { getOrCreateGarminExercise } from '../services/garmin/garminExerciseMapper.js';
import { processActivitiesAndWorkouts } from '../services/garmin/garminActivityProcessor.js';

const UID = 'user-1';
const simpleActivity = {
  activity: {
    activityName: 'Morning Run',
    startTimeLocal: '2026-08-01T07:00:00.0',
    activityId: 42,
    activityType: { typeKey: 'running' },
  },
};

const bodyweightWorkout = (name: string) => ({
  workoutName: name,
  workoutSegments: [
    {
      workoutSteps: [
        {
          type: 'ExecutableStepDTO',
          exerciseName: 'PUSH_UP',
          category: 'PUSH_UP',
          endConditionValue: 10,
        },
      ],
    },
  ],
});

const issuedStatements = () => clientQuery.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(
    exerciseEntryRepository._createExerciseEntryWithClient
  ).mockResolvedValue({ entry: { id: 'entry-1' }, operation: 'created' });
  vi.mocked(
    activityDetailsRepository._createActivityDetailWithClient
  ).mockResolvedValue({});
});

describe('processActivitiesAndWorkouts transaction boundary', () => {
  it('writes first, then cleans up the range keeping what it wrote, on one client between BEGIN and COMMIT', async () => {
    const result = await processActivitiesAndWorkouts(
      UID,
      { activities: [simpleActivity] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

    expect(result).toEqual({ processedEntries: 1, failedDefinitions: 0 });
    expect(issuedStatements()).toEqual([
      'BEGIN',
      expect.stringContaining('FROM exercise_preset_entries'),
      expect.stringContaining('source_id IS NULL'),
      'COMMIT',
    ]);
    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDateWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      '2026-08-01',
      '2026-08-02',
      'garmin',
      'Active Calories',
      undefined,
      undefined,
      ['entry-1']
    );
    expect(
      exercisePresetEntryRepository.deleteExercisePresetEntriesByEntrySourceAndDateWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      '2026-08-01',
      '2026-08-02',
      'garmin',
      []
    );
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      expect.objectContaining({ exercise_id: 'exercise-1', source_id: '42' }),
      UID,
      'garmin',
      null,
      { preserveExistingTelemetryColumns: ['workout_effort'] }
    );
    // The write runs before the cleanup, so the cleanup can keep it.
    const createOrder = vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mock.invocationCallOrder[0];
    const deleteOrder = vi.mocked(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDateWithClient
    ).mock.invocationCallOrder[0];
    expect(createOrder).toBeLessThan(deleteOrder);
    expect(clientRelease).toHaveBeenCalled();
    // A sync writes whole recordings back over any trim.
    expect(reapplyActivityEdits).toHaveBeenCalled();
  });

  it('stores a rating given on the watch, and no key when there is none', async () => {
    const createdWith = async (effort?: unknown) => {
      vi.mocked(
        exerciseEntryRepository._createExerciseEntryWithClient
      ).mockClear();
      await processActivitiesAndWorkouts(
        UID,
        {
          activities: [
            {
              ...simpleActivity,
              activity: { ...simpleActivity.activity, workout_effort: effort },
            },
          ],
        },
        '2026-08-01',
        '2026-08-02',
        'UTC'
      );
      return vi.mocked(exerciseEntryRepository._createExerciseEntryWithClient)
        .mock.calls[0][2];
    };
    expect(await createdWith(7)).toMatchObject({ workout_effort: 7 });
    for (const effort of [undefined, null, 0, 11, 6.5]) {
      expect(await createdWith(effort)).not.toHaveProperty('workout_effort');
    }
  });

  it('keeps a legacy session that only its entries identify, on a summary-only re-sync', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('source_id IS NULL')) {
        expect(sql).toContain('ee.source_id LIKE');
        return { rows: [{ id: 'legacy-session' }] };
      }
      if (sql.includes('FROM exercise_entries')) {
        return { rows: [{ id: 'legacy-entry' }] };
      }
      return { rows: [] };
    });

    await processActivitiesAndWorkouts(
      UID,
      { activities: [simpleActivity] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).not.toHaveBeenCalled();
    expect(
      exercisePresetEntryRepository.deleteExercisePresetEntriesByEntrySourceAndDateWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      '2026-08-01',
      '2026-08-02',
      'garmin',
      ['legacy-session']
    );
    const legacyLookup = clientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('source_id IS NULL')
    );
    // The activity id is matched literally: `_` is a LIKE wildcard.
    expect(legacyLookup?.[1]).toEqual([UID, 'garmin', '42\\_%']);
    clientQuery.mockReset();
    clientQuery.mockResolvedValue({ rows: [] });
  });

  it('applies the summary rating to kept entries that have none when the sets are missing', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM exercise_preset_entries')) {
        return { rows: [{ id: 'session-1' }] };
      }
      if (sql.includes('FROM exercise_entries')) {
        return { rows: [{ id: 'entry-1' }] };
      }
      return { rows: [] };
    });
    const summaryOnly = {
      activity: {
        activityName: 'Leg Day',
        startTimeLocal: '2026-08-01T07:00:00.0',
        activityId: 42,
        activityType: { typeKey: 'strength_training' },
        workout_effort: 7,
      },
    };

    await processActivitiesAndWorkouts(
      UID,
      { activities: [summaryOnly] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

    const update = clientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE exercise_entries SET workout_effort')
    );
    expect(update?.[0]).toContain('workout_effort IS NULL');
    expect(update?.[1]).toEqual([7, ['entry-1'], UID]);
    clientQuery.mockReset();
    clientQuery.mockResolvedValue({ rows: [] });
  });

  it('keeps a stored strength session and its edited entries when a re-sync carries only the summary', async () => {
    // The first sync imported the activity with its sets and the person then
    // edited an entry. This sync has no sets (the original file timed out),
    // so the activity would take the simple path and the cleanup would delete
    // the session with its entries. It keeps both instead.
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM exercise_preset_entries')) {
        return { rows: [{ id: 'session-1' }] };
      }
      if (sql.includes('FROM exercise_entries')) {
        return { rows: [{ id: 'edited-entry-1' }, { id: 'entry-2' }] };
      }
      return { rows: [] };
    });
    const summaryOnly = {
      activity: {
        activityName: 'Leg Day',
        startTimeLocal: '2026-08-01T07:00:00.0',
        activityId: 42,
        activityType: { typeKey: 'strength_training' },
      },
    };

    const result = await processActivitiesAndWorkouts(
      UID,
      { activities: [summaryOnly] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

    expect(result.processedEntries).toBe(1);
    expect(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).not.toHaveBeenCalled();
    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDateWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      '2026-08-01',
      '2026-08-02',
      'garmin',
      'Active Calories',
      undefined,
      undefined,
      ['edited-entry-1', 'entry-2']
    );
    expect(
      exercisePresetEntryRepository.deleteExercisePresetEntriesByEntrySourceAndDateWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      '2026-08-01',
      '2026-08-02',
      'garmin',
      ['session-1']
    );
    clientQuery.mockReset();
    clientQuery.mockResolvedValue({ rows: [] });
  });

  it('replaces the activity detail instead of adding another copy', async () => {
    await processActivitiesAndWorkouts(
      UID,
      { activities: [simpleActivity] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      'entry-1',
      'garmin',
      'full_activity_data'
    );
    expect(
      activityDetailsRepository._createActivityDetailWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({
        exercise_entry_id: 'entry-1',
        detail_type: 'full_activity_data',
      })
    );
  });

  it('deletes nothing when the payload carries no list of activities', async () => {
    await processActivitiesAndWorkouts(UID, {}, '2026-08-01', '2026-08-02');

    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDateWithClient
    ).not.toHaveBeenCalled();
    expect(
      exercisePresetEntryRepository.deleteExercisePresetEntriesByEntrySourceAndDateWithClient
    ).not.toHaveBeenCalled();
  });

  it('still clears the range when Garmin reports no activities for it', async () => {
    await processActivitiesAndWorkouts(
      UID,
      { activities: [] },
      '2026-08-01',
      '2026-08-02'
    );

    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDateWithClient
    ).toHaveBeenCalledWith(
      fakeClient,
      UID,
      '2026-08-01',
      '2026-08-02',
      'garmin',
      'Active Calories',
      undefined,
      undefined,
      []
    );
  });

  it('rolls back and deletes nothing when a write fails, instead of leaving the range wiped', async () => {
    vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mockRejectedValue(new Error('insert blew up'));

    await expect(
      processActivitiesAndWorkouts(
        UID,
        { activities: [simpleActivity] },
        '2026-08-01',
        '2026-08-02',
        'UTC'
      )
    ).rejects.toThrow('insert blew up');

    const statements = issuedStatements();
    expect(statements).toContain('BEGIN');
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    // The cleanup runs only after every write succeeded.
    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDateWithClient
    ).not.toHaveBeenCalled();
    expect(clientRelease).toHaveBeenCalled();
  });

  it('commits activities and keeps going when one workout definition fails', async () => {
    // First call serves the activity, the second fails definition A.
    vi.mocked(getOrCreateGarminExercise)
      .mockResolvedValueOnce({ id: 'exercise-1', name: 'running' })
      .mockRejectedValueOnce(new Error('definition blew up'));

    const result = await processActivitiesAndWorkouts(
      UID,
      {
        activities: [simpleActivity],
        workouts: [bodyweightWorkout('A'), bodyweightWorkout('B')],
      },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

    expect(issuedStatements()).toEqual([
      'BEGIN',
      expect.stringContaining('FROM exercise_preset_entries'),
      expect.stringContaining('source_id IS NULL'),
      'COMMIT',
    ]);
    expect(clientRelease).toHaveBeenCalledTimes(1);
    expect(
      workoutPresetRepository.addExerciseToWorkoutPreset
    ).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processedEntries: 2, failedDefinitions: 1 });
  });
});

describe('run program completion', () => {
  const offered = () =>
    vi.mocked(completeRunProgramFromGarmin).mock.calls[0]?.[1];
  const sync = () =>
    processActivitiesAndWorkouts(
      UID,
      { activities: [simpleActivity] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );

  it('offers an activity stored for the first time', async () => {
    await sync();
    expect(offered()).toEqual([
      {
        entryId: 'entry-1',
        name: 'Morning Run',
        day: '2026-08-01',
        startedAt: '2026-08-01T07:00:00.0',
        minutes: 0,
      },
    ]);
  });

  it('hands over the stored rating, after the completion', async () => {
    vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mockResolvedValue({
      entry: { id: 'entry-1', workout_effort: 6 },
      operation: 'updated',
    });
    await processActivitiesAndWorkouts(
      UID,
      { activities: [simpleActivity] },
      '2026-08-01',
      '2026-08-02',
      'UTC'
    );
    expect(rateRunProgramFromGarmin).toHaveBeenCalledWith(UID, [
      { entryId: 'entry-1', effort: 6 },
    ]);
    expect(
      vi.mocked(completeRunProgramFromGarmin).mock.invocationCallOrder[0]
    ).toBeLessThan(
      vi.mocked(rateRunProgramFromGarmin).mock.invocationCallOrder[0]
    );
  });

  it('does not offer a re-synced activity again', async () => {
    vi.mocked(
      exerciseEntryRepository._createExerciseEntryWithClient
    ).mockResolvedValue({ entry: { id: 'entry-1' }, operation: 'updated' });
    await sync();
    expect(offered()).toEqual([]);
  });
});
