import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  OTHER_SOURCE_IDS_FIELD,
  packSourceIds,
  packWorkoutSeries,
} from '@workspace/shared';

// The health-data pre-cleanup range-deletes a source's workouts before the
// payload is re-inserted. It must never touch workouts the person logged, and a
// record the handler rejects must not delete anything (#2938).

vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../models/exerciseEntry.js', () => ({
  default: {
    createExerciseEntry: vi.fn(),
    deleteExerciseEntriesByEntrySourceAndDate: vi.fn(),
  },
  EXERCISE_ENTRY_TELEMETRY_COLUMNS: [],
}));
vi.mock('../models/exercise.js', () => ({
  default: {
    findExerciseByNameAndUserId: vi.fn(),
    createExercise: vi.fn(),
  },
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  bulkInsertExerciseEntryGpsPoints: vi.fn(),
  bulkInsertExerciseEntryLaps: vi.fn(),
  bulkInsertExerciseEntryHrZones: vi.fn(),
  persistWorkoutTrackAndLapsAtomically: vi.fn(),
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: {
    resolveZonesForUser: vi.fn(async () => ({
      floors: [95, 114, 133, 152, 171],
      effectiveMethod: 'percent_max',
    })),
  },
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  default: { createActivityDetail: vi.fn() },
}));
vi.mock('../services/healthMetricSampleWriter.js', () => ({
  upsertSamplesByDay: vi.fn(),
}));
vi.mock('../models/userRepository.js', () => ({
  default: {
    getUserProfile: vi.fn().mockResolvedValue({ date_of_birth: '1990-01-01' }),
  },
}));

const measurementService = (await import('../services/measurementService.js'))
  .default;
const exerciseEntryDb = (await import('../models/exerciseEntry.js')).default;
const exerciseDb = (await import('../models/exercise.js')).default;
const telemetryRepo = await import('../models/workoutTelemetryRepository.js');
const { upsertSamplesByDay } =
  await import('../services/healthMetricSampleWriter.js');

const deleteMock = () =>
  exerciseEntryDb.deleteExerciseEntriesByEntrySourceAndDate as Mock;

const workout = (extra: Record<string, unknown> = {}) => ({
  type: 'Workout',
  activityType: 'Run',
  duration: 1800,
  date: '2026-10-16',
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  (exerciseDb.findExerciseByNameAndUserId as Mock).mockResolvedValue(null);
  (exerciseDb.createExercise as Mock).mockResolvedValue({ id: 'ex-1' });
  (exerciseEntryDb.createExerciseEntry as Mock).mockResolvedValue({
    id: 'entry-1',
  });
});

describe('processHealthData pre-cleanup (#2938)', () => {
  it('does not range-delete when a workout has no source', async () => {
    await measurementService.processHealthData([workout()], 'user-1', 'user-1');

    expect(deleteMock()).not.toHaveBeenCalled();
    expect(exerciseEntryDb.createExerciseEntry).toHaveBeenCalledTimes(1);
  });

  it.each(['manual', 'Manual', ' manual ', 'sparky', 'Workout Preset', ''])(
    'does not range-delete for the user source %j',
    async (source) => {
      await measurementService.processHealthData(
        [workout({ source })],
        'user-1',
        'user-1'
      );

      expect(deleteMock()).not.toHaveBeenCalled();
    }
  );

  it('still range-deletes a provider source over its days', async () => {
    await measurementService.processHealthData(
      [
        workout({ source: 'HealthKit', date: '2026-10-15' }),
        workout({ source: 'HealthKit', date: '2026-10-16' }),
      ],
      'user-1',
      'user-1'
    );

    expect(deleteMock()).toHaveBeenCalledTimes(1);
    const [userId, startDate, endDate, source] = deleteMock().mock.calls[0];
    expect({ userId, startDate, endDate, source }).toEqual({
      userId: 'user-1',
      startDate: '2026-10-15',
      endDate: '2026-10-16',
      source: 'HealthKit',
    });
  });

  it('rejects malformed sets before deleting anything', async () => {
    const bad = workout({ source: 'HealthKit', sets: {} });
    const result = await measurementService.processHealthData(
      [bad],
      'user-1',
      'user-1'
    );

    expect(deleteMock()).not.toHaveBeenCalled();
    expect(exerciseEntryDb.createExerciseEntry).not.toHaveBeenCalled();
    expect(result.errors).toEqual([
      { error: 'Invalid workout: sets must be an array.', entry: bad },
    ]);
  });

  it('rejects a set that is itself an array before deleting anything', async () => {
    const bad = workout({ source: 'HealthKit', sets: [[1, 2]] });
    const result = await measurementService.processHealthData(
      [bad],
      'user-1',
      'user-1'
    );

    expect(deleteMock()).not.toHaveBeenCalled();
    expect(result.errors).toEqual([
      { error: 'Invalid workout: every set must be an object.', entry: bad },
    ]);
  });

  it("keeps a rejected workout's stored copy when a valid one shares its day", async () => {
    await measurementService.processHealthData(
      [
        workout({ source: 'HealthKit', source_id: 'hk-bad', sets: {} }),
        workout({ source: 'HealthKit', source_id: 'hk-good' }),
      ],
      'user-1',
      'user-1'
    );

    expect(deleteMock()).toHaveBeenCalledTimes(1);
    const [, startDate, endDate, , , keepSourceIds] =
      deleteMock().mock.calls[0];
    expect({ startDate, endDate }).toEqual({
      startDate: '2026-10-16',
      endDate: '2026-10-16',
    });
    expect([...keepSourceIds].sort()).toEqual(['hk-bad', 'hk-good']);
  });

  it.each(['constructor', '__proto__', 'toString'])(
    'handles the source name %j without throwing',
    async (source) => {
      await measurementService.processHealthData(
        [workout({ source, source_id: 'id-1' })],
        'user-1',
        'user-1'
      );

      expect(deleteMock()).toHaveBeenCalledTimes(1);
      expect(deleteMock().mock.calls[0][3]).toBe(source);
    }
  );

  it('limits the delete to the days of the valid workouts in a mixed batch', async () => {
    await measurementService.processHealthData(
      [
        workout({ source: 'HealthKit', date: '2026-10-10', sets: [null] }),
        workout({ source: 'HealthKit', date: '2026-10-16' }),
      ],
      'user-1',
      'user-1'
    );

    expect(deleteMock()).toHaveBeenCalledTimes(1);
    const [, startDate, endDate] = deleteMock().mock.calls[0];
    expect({ startDate, endDate }).toEqual({
      startDate: '2026-10-16',
      endDate: '2026-10-16',
    });
  });
});

// The day's Active Calories summary shares the provider source with the
// workouts but is written by `active_calories`, often in another request, so a
// workout re-sync must not range-delete it (#3620).
describe('processHealthData pre-cleanup keeps Active Calories (#3620)', () => {
  it.each(['HealthKit', 'Health Connect'])(
    'keeps the Active Calories summary row out of the %s workout delete',
    async (source) => {
      await measurementService.processHealthData(
        [
          workout({ source, source_id: 'synthetic-walk-1' }),
          workout({ source, source_id: 'synthetic-walk-2' }),
        ],
        'user-1',
        'user-1'
      );

      expect(deleteMock()).toHaveBeenCalledTimes(1);
      const [
        userId,
        startDate,
        endDate,
        deletedSource,
        excludedExerciseName,
        keepSourceIds,
        keepDailySummaryName,
      ] = deleteMock().mock.calls[0];
      expect({ userId, startDate, endDate, deletedSource }).toEqual({
        userId: 'user-1',
        startDate: '2026-10-16',
        endDate: '2026-10-16',
        deletedSource: source,
      });
      // The library-name exclusion stays unused, as on main; only the
      // summary-shaped row is kept (7th argument).
      expect(excludedExerciseName).toBeUndefined();
      expect(keepDailySummaryName).toBe('Active Calories');
      expect([...keepSourceIds].sort()).toEqual([
        'synthetic-walk-1',
        'synthetic-walk-2',
      ]);
    }
  );

  it('still passes an empty keep list for workouts without a source_id', async () => {
    await measurementService.processHealthData(
      [workout({ source: 'HealthKit' })],
      'user-1',
      'user-1'
    );

    expect(deleteMock()).toHaveBeenCalledTimes(1);
    const [, , , , excludedExerciseName, keepSourceIds, keepDailySummaryName] =
      deleteMock().mock.calls[0];
    expect(excludedExerciseName).toBeUndefined();
    expect(keepSourceIds).toEqual([]);
    expect(keepDailySummaryName).toBe('Active Calories');
  });
});

describe('processHealthData with packed workout series (#4789)', () => {
  const at = (second: number) =>
    new Date(Date.UTC(2026, 9, 16, 9, 0, second)).toISOString();
  const plain = workout({
    source: 'HealthKit',
    source_id: 'hk-1',
    gps_points: [0, 5, 10].map((s) => ({
      t: at(s),
      lat: 51.5 + s / 1000,
      lon: -0.12,
      hr: 120 + s,
    })),
    hr_samples: [0, 5, 10].map((s) => ({ t: at(s), bpm: 120 + s })),
    laps: [{ lap_index: 1, start_time: at(0), end_time: at(10) }],
  });

  // Runs the plan builder, as the real call does, so the route and laps it
  // would store can be compared.
  const captureTrackPlans = (plans: unknown[]) =>
    (
      telemetryRepo.persistWorkoutTrackAndLapsAtomically as Mock
    ).mockImplementation(
      async (
        _userId: string,
        _actingUserId: string,
        _entryId: string,
        _options: unknown,
        buildPlan: (existing: unknown[]) => unknown
      ) => {
        plans.push(await buildPlan([]));
        return { gpsRows: [], laps: [] };
      }
    );

  it('stores a packed workout exactly like a plain one', async () => {
    const plainPlans: unknown[] = [];
    captureTrackPlans(plainPlans);
    await measurementService.processHealthData([plain], 'user-1', 'user-1');
    const expected = {
      entry: (exerciseEntryDb.createExerciseEntry as Mock).mock.calls,
      samples: (upsertSamplesByDay as Mock).mock.calls,
    };
    expect(expected.samples).toHaveLength(1);
    const entryCalls = structuredClone(expected.entry);
    const sampleCalls = structuredClone(expected.samples);
    vi.clearAllMocks();
    const packedPlans: unknown[] = [];
    captureTrackPlans(packedPlans);

    const packed = packWorkoutSeries(plain);
    expect(packed).not.toHaveProperty('gps_points');
    await measurementService.processHealthData([packed], 'user-1', 'user-1');

    expect((exerciseEntryDb.createExerciseEntry as Mock).mock.calls).toEqual(
      entryCalls
    );
    expect((upsertSamplesByDay as Mock).mock.calls).toEqual(sampleCalls);
    expect(plainPlans).toHaveLength(1);
    expect(packedPlans).toEqual(plainPlans);
    expect(JSON.stringify(plainPlans)).toContain('51.505');
    expect(JSON.stringify(plainPlans)).toContain('lap_index');
  });

  it('refuses an unreadable series before anything is deleted', async () => {
    const result = await measurementService.processHealthData(
      [
        workout({
          source: 'HealthKit',
          source_id: 'hk-1',
          gps_points_packed: 'v1;t,lat;not-a-time,1',
        }),
      ],
      'user-1',
      'user-1'
    );

    expect(result.errors[0]?.error).toContain('gps_points_packed');
    expect(deleteMock()).not.toHaveBeenCalled();
    expect(exerciseEntryDb.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('keeps workouts sent in the other requests of a split upload', async () => {
    await measurementService.processHealthData(
      [{ ...plain, [OTHER_SOURCE_IDS_FIELD]: packSourceIds(['hk-2', 'a, b']) }],
      'user-1',
      'user-1'
    );

    expect(deleteMock().mock.calls[0]?.[5]).toEqual(['hk-1', 'hk-2', 'a, b']);
    expect(
      JSON.stringify((exerciseEntryDb.createExerciseEntry as Mock).mock.calls)
    ).not.toContain(OTHER_SOURCE_IDS_FIELD);
  });
});
