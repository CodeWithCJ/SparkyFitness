import { vi, beforeEach, describe, expect, it } from 'vitest';
import exerciseRepository from '../models/exercise.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import preferenceRepository from '../models/preferenceRepository.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import {
  EXERCISE_IMPORT_MAX_ROWS,
  EXERCISE_IMPORT_MAX_SETS_PER_ENTRY,
  EXERCISE_IMPORT_MAX_ACTIVITY_DETAILS_PER_ENTRY,
  EXERCISE_IMPORT_MAX_TOTAL_NESTED_ITEMS,
} from '@workspace/shared';
import { importExerciseEntriesFromCsv } from '../services/exerciseEntryService.js';

vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock('../models/exercise', () => ({
  default: {
    findExerciseByNameAndUserId: vi.fn(),
    createExercise: vi.fn(),
  },
}));
vi.mock('../models/exerciseEntry', () => ({
  default: {
    createExerciseEntry: vi.fn(),
  },
}));
vi.mock('../models/workoutPresetRepository', () => ({
  default: {
    getWorkoutPresetByName: vi.fn(),
    createWorkoutPreset: vi.fn(),
  },
}));
vi.mock('../models/activityDetailsRepository', () => ({
  default: {
    createActivityDetail: vi.fn(),
    createActivityDetails: vi.fn(),
    replaceActivityDetailsForEntry: vi.fn(),
  },
}));
vi.mock('../models/preferenceRepository', () => ({
  default: {
    getUserPreferences: vi.fn(),
  },
}));

describe('importExerciseEntriesFromCsv set durations', () => {
  const userId = 'user-1';

  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error TS(2339): mock method not on typed function.
    exerciseRepository.findExerciseByNameAndUserId.mockResolvedValue({
      id: 'exercise-1',
    });
    // @ts-expect-error TS(2339): mock method not on typed function.
    exerciseEntryRepository.createExerciseEntry.mockResolvedValue({
      id: 'entry-1',
    });
    // @ts-expect-error TS(2339): mock method not on typed function.
    preferenceRepository.getUserPreferences.mockResolvedValue({
      default_distance_unit: 'km',
      default_weight_unit: 'kg',
    });
  });

  it('rejects more than EXERCISE_IMPORT_MAX_ROWS entries before writing', async () => {
    const tooMany = Array.from(
      { length: EXERCISE_IMPORT_MAX_ROWS + 1 },
      (_, index) => ({
        entry_date: '2026-07-01',
        exercise_name: `Workout ${index}`,
        sets: [],
      })
    );

    await expect(
      importExerciseEntriesFromCsv(userId, userId, tooMany)
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining(String(EXERCISE_IMPORT_MAX_ROWS)),
    });
    expect(
      exerciseRepository.findExerciseByNameAndUserId
    ).not.toHaveBeenCalled();
    expect(exerciseEntryRepository.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('rejects non-array sets and activity_details before writing', async () => {
    await expect(
      importExerciseEntriesFromCsv(userId, userId, [
        {
          entry_date: '2026-07-01',
          exercise_name: 'Run',
          sets: 'not-an-array',
        },
      ])
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Invalid sets'),
    });
    await expect(
      importExerciseEntriesFromCsv(userId, userId, [
        {
          entry_date: '2026-07-01',
          exercise_name: 'Run',
          sets: [],
          activity_details: { field_name: 'x', value: 'y' },
        },
      ])
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Invalid activity_details'),
    });
    expect(
      exerciseRepository.findExerciseByNameAndUserId
    ).not.toHaveBeenCalled();
    expect(exerciseEntryRepository.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('rejects too many sets or activity details in one entry before writing', async () => {
    await expect(
      importExerciseEntriesFromCsv(userId, userId, [
        {
          entry_date: '2026-07-01',
          exercise_name: 'Run',
          sets: Array.from(
            { length: EXERCISE_IMPORT_MAX_SETS_PER_ENTRY + 1 },
            () => ({ set_number: 1 })
          ),
        },
      ])
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Too many sets'),
    });
    await expect(
      importExerciseEntriesFromCsv(userId, userId, [
        {
          entry_date: '2026-07-01',
          exercise_name: 'Run',
          sets: [],
          activity_details: Array.from(
            { length: EXERCISE_IMPORT_MAX_ACTIVITY_DETAILS_PER_ENTRY + 1 },
            () => ({ field_name: 'x', value: 'y' })
          ),
        },
      ])
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Too many activity details'),
    });
    expect(
      exerciseRepository.findExerciseByNameAndUserId
    ).not.toHaveBeenCalled();
  });

  it('rejects too many nested items across the whole request before writing', async () => {
    const perEntry = EXERCISE_IMPORT_MAX_SETS_PER_ENTRY;
    const entriesNeeded =
      Math.floor(EXERCISE_IMPORT_MAX_TOTAL_NESTED_ITEMS / perEntry) + 1;
    const entries = Array.from({ length: entriesNeeded }, (_, index) => ({
      entry_date: '2026-07-01',
      exercise_name: `Workout ${index}`,
      sets: Array.from({ length: perEntry }, () => ({ set_number: 1 })),
    }));

    await expect(
      importExerciseEntriesFromCsv(userId, userId, entries)
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Too many sets and activity details'),
    });
    expect(
      exerciseRepository.findExerciseByNameAndUserId
    ).not.toHaveBeenCalled();
  });

  it('replaces CSV custom activity details for each imported entry', async () => {
    await importExerciseEntriesFromCsv(userId, userId, [
      {
        entry_date: '2026-07-01',
        exercise_name: 'Run',
        sets: [],
        activity_details: [{ field_name: 'weather', value: 'sunny' }],
      },
    ]);

    expect(
      activityDetailsRepository.replaceActivityDetailsForEntry
    ).toHaveBeenCalledWith(userId, 'entry-1', 'CSV_Import_Custom', [
      expect.objectContaining({
        exercise_entry_id: 'entry-1',
        provider_name: 'CSV_Import_Custom',
        detail_type: 'weather',
        detail_data: 'sunny',
      }),
    ]);
  });

  it('rejects a concurrent import for the same user', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // @ts-expect-error TS(2339): mock method not on typed function.
    exerciseEntryRepository.createExerciseEntry.mockImplementationOnce(
      async () => {
        await gate;
        return { id: 'entry-1' };
      }
    );

    const first = importExerciseEntriesFromCsv(userId, userId, [
      { entry_date: '2026-07-01', exercise_name: 'Run', sets: [] },
    ]);
    await vi.waitFor(() => {
      expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledTimes(
        1
      );
    });

    await expect(
      importExerciseEntriesFromCsv(userId, userId, [
        { entry_date: '2026-07-01', exercise_name: 'Run', sets: [] },
      ])
    ).rejects.toMatchObject({ status: 429 });

    release();
    await first;
  });

  it('shares one import slot across active profiles of the same caller', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // @ts-expect-error TS(2339): mock method not on typed function.
    exerciseEntryRepository.createExerciseEntry.mockImplementationOnce(
      async () => {
        await gate;
        return { id: 'entry-1' };
      }
    );

    const first = importExerciseEntriesFromCsv('profile-a', 'caller-1', [
      { entry_date: '2026-07-01', exercise_name: 'Run', sets: [] },
    ]);
    await vi.waitFor(() => {
      expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledTimes(
        1
      );
    });

    await expect(
      importExerciseEntriesFromCsv('profile-b', 'caller-1', [
        { entry_date: '2026-07-01', exercise_name: 'Run', sets: [] },
      ])
    ).rejects.toMatchObject({ status: 429 });

    release();
    await first;
  });

  it('converts fractional duration_min to integer seconds without losing precision (issue #1903)', async () => {
    const result = await importExerciseEntriesFromCsv(userId, userId, [
      {
        entry_date: '2026-07-01',
        exercise_name: 'Plank',
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            duration_min: 1.5,
            rest_time_sec: 60,
          },
        ],
      },
    ]);

    expect(result.created).toBe(1);
    expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({
        // 90s duration + 60s rest = 2.5 minutes; the fractional 1.5 min set
        // duration must not be truncated to 1.
        duration_minutes: 2.5,
        sets: [
          expect.objectContaining({
            set_number: 1,
            duration: 90,
            rest_time: 60,
          }),
        ],
      }),
      userId,
      'CSV_Import'
    );
  });

  it('maps a missing duration_min to a null set duration', async () => {
    await importExerciseEntriesFromCsv(userId, userId, [
      {
        entry_date: '2026-07-01',
        exercise_name: 'Bench Press',
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            reps: 5,
            weight: 100,
          },
        ],
      },
    ]);

    expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({
        sets: [expect.objectContaining({ duration: null })],
      }),
      userId,
      'CSV_Import'
    );
  });
});
