import { vi, beforeEach, describe, expect, it } from 'vitest';
import exerciseRepository from '../models/exercise.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import measurementRepository from '../models/measurementRepository.js';
import { log } from '../config/logging.js';
import sleepRepository from '../models/sleepRepository.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import {
  processWithingsActivity,
  processWithingsHeartData,
  processWithingsMeasures,
  processWithingsSleepData,
  processWithingsWorkouts,
  withingsWorkoutSourceId,
} from '../integrations/withings/withingsDataProcessor.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/measurementRepository.js', () => ({
  default: {
    upsertCheckInMeasurements: vi.fn(),
    getCustomCategories: vi.fn(),
    createCustomCategory: vi.fn(),
    updateCustomCategory: vi.fn(),
    upsertCustomMeasurement: vi.fn(),
  },
}));
vi.mock('../models/exercise.js', () => ({
  default: {
    getExerciseBySourceAndSourceId: vi.fn(),
    searchExercises: vi.fn(),
    createExercise: vi.fn(),
  },
}));
vi.mock('../models/exerciseEntry.js', () => ({
  default: {
    deleteExerciseEntriesByEntrySourceAndDate: vi.fn(),
    createExerciseEntry: vi.fn(),
  },
}));
vi.mock('../models/sleepRepository.js', () => ({ default: {} }));
vi.mock('../models/activityDetailsRepository.js', () => ({
  default: { createActivityDetail: vi.fn(), replaceActivityDetail: vi.fn() },
}));

const UID = 'user-1';
const CID = 'user-1';

describe('processWithingsWorkouts duration units', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      exerciseRepository.getExerciseBySourceAndSourceId
    ).mockResolvedValue({ id: 'exercise-1', name: 'Run' });
    vi.mocked(exerciseEntryRepository.createExerciseEntry).mockResolvedValue({
      id: 'entry-1',
    });
  });

  it('stores entry duration in minutes and set duration in integer seconds (issue #1903)', async () => {
    const startdate = 1750000000;
    await processWithingsWorkouts(UID, CID, [
      {
        startdate,
        enddate: startdate + 1800,
        category: 2,
        data: {
          calories: 300,
          distance: 5000,
          steps: 4000,
          intensity: 50,
          hr_average: 140,
        },
      },
    ] as Parameters<typeof processWithingsWorkouts>[2]);

    expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledWith(
      UID,
      expect.objectContaining({
        duration_minutes: 30,
        sets: [expect.objectContaining({ duration: 1800 })],
      }),
      CID,
      'Withings'
    );
  });

  // exercise_entries has no unique constraint, and 'Withings' is not in the
  // sync-source list that skips the manual one-per-exercise-per-day lookup.
  // An entry with no source_id therefore matched the earlier workout of the
  // same category and overwrote it, so the day kept only the last one.
  it('stores every workout of the same category on one day', async () => {
    const startdate = 1750000000;
    await processWithingsWorkouts(UID, CID, [
      {
        id: 111,
        startdate,
        enddate: startdate + 1800,
        category: 2,
        data: { calories: 300 },
      },
      {
        id: 222,
        startdate: startdate + 7200,
        enddate: startdate + 9000,
        category: 2,
        data: { calories: 250 },
      },
    ] as Parameters<typeof processWithingsWorkouts>[2]);

    expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledTimes(
      2
    );
    const sourceIds = vi
      .mocked(exerciseEntryRepository.createExerciseEntry)
      .mock.calls.map(([, entryData]) => entryData.source_id);
    expect(sourceIds).toEqual(['111', '222']);
  });

  it('falls back to the start time when a workout carries no id', async () => {
    const startdate = 1750000000;
    await processWithingsWorkouts(UID, CID, [
      {
        startdate,
        enddate: startdate + 1800,
        category: 2,
        data: { calories: 300 },
      },
    ] as Parameters<typeof processWithingsWorkouts>[2]);

    expect(exerciseEntryRepository.createExerciseEntry).toHaveBeenCalledWith(
      UID,
      expect.objectContaining({ source_id: `withings-workout-${startdate}` }),
      CID,
      'Withings'
    );
  });
});

describe('processWithingsWorkouts re-sync keeps edited workouts (#3467)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      exerciseRepository.getExerciseBySourceAndSourceId
    ).mockResolvedValue({ id: 'exercise-1', name: 'Run' });
    vi.mocked(exerciseEntryRepository.createExerciseEntry).mockResolvedValue({
      id: 'entry-1',
    });
  });

  it('keeps the workouts sent again out of the day delete, so they update in place', async () => {
    const startdate = 1750000000;
    await processWithingsWorkouts(UID, CID, [
      {
        id: 111,
        startdate,
        enddate: startdate + 1800,
        category: 2,
        data: { calories: 300 },
      },
      {
        startdate: startdate + 7200,
        enddate: startdate + 9000,
        category: 2,
        data: { calories: 250 },
      },
    ] as Parameters<typeof processWithingsWorkouts>[2]);

    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDate
    ).toHaveBeenCalledWith(
      UID,
      '2025-06-15',
      '2025-06-15',
      'Withings',
      undefined,
      ['111', `withings-workout-${startdate + 7200}`]
    );
  });

  it('replaces the workout detail instead of adding another copy', async () => {
    const startdate = 1750000000;
    await processWithingsWorkouts(UID, CID, [
      {
        id: 111,
        startdate,
        enddate: startdate + 1800,
        category: 2,
        data: { calories: 300 },
      },
    ] as Parameters<typeof processWithingsWorkouts>[2]);

    expect(
      activityDetailsRepository.replaceActivityDetail
    ).toHaveBeenCalledWith(
      UID,
      expect.objectContaining({
        exercise_entry_id: 'entry-1',
        provider_name: 'Withings',
        detail_type: 'workout_summary',
      })
    );
    expect(
      activityDetailsRepository.createActivityDetail
    ).not.toHaveBeenCalled();
  });

  it('builds the same source_id the entry is stored under', () => {
    expect(withingsWorkoutSourceId({ id: 7, startdate: 1 })).toBe('7');
    expect(withingsWorkoutSourceId({ id: 'abc' })).toBe('abc');
    expect(withingsWorkoutSourceId({ startdate: 1750000000 })).toBe(
      'withings-workout-1750000000'
    );
  });
});

describe('processWithingsMeasures malformed payloads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      measurementRepository.upsertCheckInMeasurements
    ).mockResolvedValue(undefined);
  });

  // Withings does not guarantee `measures` on every group. Before the guard,
  // a single malformed group threw a TypeError out of the loop and aborted the
  // whole sync, discarding every later group in the same batch.
  it('skips a group with no measures and still processes the rest', async () => {
    const timestamp = 1750000000;
    await expect(
      processWithingsMeasures(UID, CID, [
        { category: 1, date: timestamp },
        { category: 1, date: timestamp, measures: null },
        {
          category: 1,
          date: timestamp,
          measures: [{ type: 1, value: 805, unit: -1 }],
        },
      ] as Parameters<typeof processWithingsMeasures>[2])
    ).resolves.not.toThrow();

    // The one well-formed group still landed.
    expect(
      measurementRepository.upsertCheckInMeasurements
    ).toHaveBeenCalledTimes(1);
    expect(
      measurementRepository.upsertCheckInMeasurements
    ).toHaveBeenCalledWith(
      UID,
      CID,
      expect.any(String),
      expect.objectContaining({ weight: 80.5 }),
      'Withings'
    );
    expect(vi.mocked(log)).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('Missing or malformed measures')
    );
  });
});

describe('processWithingsSleepData stage grouping (#3240)', () => {
  // Unix seconds for 2026-10-28 in UTC.
  const at = (hour: number, minute = 0) =>
    Date.UTC(2026, 9, 28, hour, minute) / 1000;
  const summary = (start: number, end: number) => ({
    date: '2026-10-28',
    startdate: start,
    enddate: end,
    data: { total_timeinbed: end - start, total_sleep_time: end - start },
  });
  const segment = (start: number, end: number, state = 1) => ({
    startdate: start,
    enddate: end,
    state,
    date: '2026-10-28',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(sleepRepository, {
      deleteSleepEntriesByEntrySourceAndDate: vi.fn(),
      upsertSleepEntry: vi.fn(),
      upsertSleepStageEvent: vi.fn(),
      updateSleepEntry: vi.fn(),
    });
  });

  const stageEntryIds = () =>
    vi
      .mocked(sleepRepository.upsertSleepStageEvent)
      .mock.calls.map((call) => call[1]);

  it('keeps a nap’s stages on the nap and the night’s on the night', async () => {
    vi.mocked(sleepRepository.upsertSleepEntry)
      .mockResolvedValueOnce({ id: 'night', created: true })
      .mockResolvedValueOnce({ id: 'nap', created: true });

    await processWithingsSleepData(
      UID,
      CID,
      [segment(at(1), at(6)), segment(at(13, 30), at(14, 15))],
      [summary(at(0), at(7)), summary(at(13), at(15))]
    );

    expect(stageEntryIds()).toEqual(['night', 'nap']);
    const totals = vi.mocked(sleepRepository.updateSleepEntry).mock.calls;
    expect(
      totals.map((call) => [call[1], call[3].light_sleep_seconds])
    ).toEqual([
      ['night', 5 * 3600],
      ['nap', 45 * 60],
    ]);
  });

  it('writes one stage total for summaries stored as one entry', async () => {
    vi.mocked(sleepRepository.upsertSleepEntry).mockResolvedValue({
      id: 'night',
      created: false,
    });

    await processWithingsSleepData(
      UID,
      CID,
      [segment(at(1), at(3)), segment(at(4), at(6), 2)],
      [summary(at(0), at(3)), summary(at(4), at(7))]
    );

    const totals = vi.mocked(sleepRepository.updateSleepEntry).mock.calls;
    expect(totals).toHaveLength(1);
    expect(totals[0][3]).toMatchObject({
      light_sleep_seconds: 2 * 3600,
      deep_sleep_seconds: 2 * 3600,
    });
  });

  it('puts stages outside every summary on that date’s summary entry', async () => {
    vi.mocked(sleepRepository.upsertSleepEntry).mockResolvedValue({
      id: 'night',
      created: true,
    });

    await processWithingsSleepData(
      UID,
      CID,
      [segment(at(1), at(3)), segment(at(8), at(9))],
      [summary(at(0), at(7))]
    );

    expect(sleepRepository.upsertSleepEntry).toHaveBeenCalledTimes(1);
    expect(stageEntryIds()).toEqual(['night', 'night']);
  });
});

describe('Withings blood pressure (#3844)', () => {
  const timestamp = 1750000000;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([]);
    vi.mocked(measurementRepository.createCustomCategory).mockImplementation(
      async (data: { name: string }) =>
        ({ id: `cat-${data.name}` }) as Awaited<
          ReturnType<typeof measurementRepository.createCustomCategory>
        >
    );
  });

  // Which category each stored value went to, by category id.
  const storedValues = () =>
    Object.fromEntries(
      vi
        .mocked(measurementRepository.upsertCustomMeasurement)
        .mock.calls.map((call) => [call[2], call[3]])
    );

  it('stores systolic and diastolic of one reading in their own categories', async () => {
    await processWithingsMeasures(UID, CID, [
      {
        category: 1,
        date: timestamp,
        measures: [
          { type: 10, value: 138, unit: 0 },
          { type: 9, value: 82, unit: 0 },
        ],
      },
    ] as Parameters<typeof processWithingsMeasures>[2]);

    expect(storedValues()).toEqual({
      'cat-blood_pressure_systolic': 138,
      'cat-blood_pressure_diastolic': 82,
    });
    expect(measurementRepository.createCustomCategory).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'blood_pressure_systolic',
        display_name: 'Blood Pressure (Systolic)',
        measurement_type: 'mmHg',
      })
    );
  });

  it('writes into the categories the phone already created and names them', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'phone-sys', name: 'blood_pressure_systolic', display_name: null },
      { id: 'phone-dia', name: 'blood_pressure_diastolic', display_name: null },
    ]);

    await processWithingsMeasures(UID, CID, [
      {
        category: 1,
        date: timestamp,
        measures: [
          { type: 9, value: 82, unit: 0 },
          { type: 10, value: 138, unit: 0 },
        ],
      },
    ] as Parameters<typeof processWithingsMeasures>[2]);

    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
    expect(storedValues()).toEqual({ 'phone-sys': 138, 'phone-dia': 82 });
    expect(measurementRepository.updateCustomCategory).toHaveBeenCalledWith(
      'phone-sys',
      UID,
      CID,
      { display_name: 'Blood Pressure (Systolic)' }
    );
  });

  it('labels metabolic age with its own unit', async () => {
    await processWithingsMeasures(UID, CID, [
      {
        category: 1,
        date: timestamp,
        measures: [{ type: 227, value: 35, unit: 0 }],
      },
    ] as Parameters<typeof processWithingsMeasures>[2]);

    expect(measurementRepository.createCustomCategory).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Metabolic Age',
        measurement_type: 'years',
      })
    );
  });

  it('keeps both values from the heart API (BPM Core)', async () => {
    await processWithingsHeartData(UID, CID, [
      { timestamp, bloodpressure: { systole: 138, diastole: 82 } },
    ]);

    expect(storedValues()).toEqual({
      'cat-blood_pressure_systolic': 138,
      'cat-blood_pressure_diastolic': 82,
    });
  });
});

describe('Withings distinct daily metrics (#4699)', () => {
  it('stores twelve separate values and updates them on re-import', async () => {
    vi.clearAllMocks();
    const categories: Array<{
      id: string;
      name: string;
      measurement_type: string;
    }> = [];
    const readings = new Map<string, number>();
    vi.mocked(measurementRepository.getCustomCategories).mockImplementation(
      async () => categories as never
    );
    vi.mocked(measurementRepository.createCustomCategory).mockImplementation(
      async (data) => {
        const category = {
          id: data.name,
          name: data.name,
          measurement_type: data.measurement_type!,
        };
        categories.push(category);
        return category as never;
      }
    );
    vi.mocked(measurementRepository.upsertCustomMeasurement).mockImplementation(
      async (_user, _actor, id, value) => {
        readings.set(id, Number(value));
        return {} as never;
      }
    );
    const inputs = [
      [135, 'QRS Interval Duration', 'ms'],
      [136, 'PR Interval Duration', 'ms'],
      [137, 'QT Interval Duration', 'ms'],
      [138, 'Corrected QT Interval Duration', 'ms'],
      [168, 'Extracellular Water', 'kg'],
      [169, 'Intracellular Water', 'kg'],
      [173, 'Fat Free Mass Segments', 'kg'],
      [174, 'Fat Mass Segments', 'kg'],
      [175, 'Muscle Mass Segments', 'kg'],
      [226, 'Basal Metabolic Rate', 'kcal'],
      [227, 'Metabolic Age', 'years'],
    ] as const;
    const run = async (offset: number) => {
      await processWithingsMeasures(UID, CID, [
        {
          category: 1,
          date: 1750000000,
          measures: inputs.map(([type], i) => ({
            type,
            value: i + 1 + offset,
            unit: 0,
          })),
        },
      ]);
      await processWithingsActivity(UID, CID, [
        { date: '2025-06-15', totalcalories: 2000 + offset },
      ]);
    };
    await run(0);
    expect(categories).toHaveLength(12);
    for (const [i, [, name, unit]] of inputs.entries()) {
      expect(categories).toContainEqual({
        id: name,
        name,
        measurement_type: unit,
      });
      expect(readings.get(name)).toBe(i + 1);
    }
    expect(categories).toContainEqual({
      id: 'Total Calories',
      name: 'Total Calories',
      measurement_type: 'kcal',
    });
    expect(readings.get('Total Calories')).toBe(2000);
    await run(100);
    expect(categories).toHaveLength(12);
    expect(readings.size).toBe(12);
    for (const [i, [, name]] of inputs.entries())
      expect(readings.get(name)).toBe(i + 101);
    expect(readings.get('Total Calories')).toBe(2100);
  });
});
