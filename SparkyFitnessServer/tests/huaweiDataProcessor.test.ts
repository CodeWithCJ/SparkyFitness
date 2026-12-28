import { beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyActivitySport, sourceDisplayName } from '@workspace/shared';
import measurementRepository from '../models/measurementRepository.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import exerciseRepository from '../models/exercise.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import exerciseEntryService from '../services/exerciseEntryService.js';
import {
  dailyTotals,
  processDailyTotals,
  processWorkouts,
  workoutMeasurements,
} from '../integrations/huawei/huaweiDataProcessor.js';
import { buildWorkoutTrack } from '../integrations/huawei/huaweiWorkoutDetail.js';
import { activityRecordSchema } from '../integrations/huawei/huaweiTypes.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/measurementRepository.js', () => ({
  default: {
    upsertStepData: vi.fn(),
    getCustomCategories: vi.fn(async () => []),
    createCustomCategory: vi.fn(async () => ({ id: 'category' })),
    upsertCustomMeasurement: vi.fn(),
  },
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  upsertDailyHealthMetrics: vi.fn(),
}));
vi.mock('../models/exercise.js', () => ({
  default: {
    findExerciseByNameAndUserId: vi.fn(async () => null),
    createExercise: vi.fn(async () => ({ id: 'exercise' })),
  },
}));
vi.mock('../models/exerciseEntry.js', () => ({
  default: {
    createExerciseEntry: vi.fn(async () => ({ id: 'entry' })),
    deleteExerciseEntriesByEntrySourceAndDate: vi.fn(),
    updateExerciseEntryTelemetryOnly: vi.fn(),
    updateExerciseEntryHeartRate: vi.fn(),
  },
}));
vi.mock('../services/exerciseEntryService.js', () => ({
  default: {
    attachGpsTrackToExerciseEntry: vi.fn(),
    attachLapsToExerciseEntry: vi.fn(),
    attachWatchTelemetryToExerciseEntry: vi.fn(),
  },
}));

const START = Date.UTC(2026, 0, 5, 7, 0, 0);

const group = (day: number, field: string, value: number | null) => ({
  startTime: Date.UTC(2026, 0, day),
  sampleSet: [
    {
      samplePoints:
        value === null
          ? []
          : [{ value: [{ fieldName: field, floatValue: value }] }],
    },
  ],
});

const stat = (name: string, values: Record<string, number>) => ({
  dataTypeName: `com.huawei.${name}`,
  value: Object.entries(values).map(([fieldName, floatValue]) => ({
    fieldName,
    floatValue,
  })),
});

const sample = (
  type: string,
  seconds: number,
  values: Record<string, number>
) => ({
  dataTypeName: `com.huawei.instantaneous.${type}`,
  startTime: (START + seconds * 1000) * 1e6,
  value: Object.entries(values).map(([fieldName, floatValue]) => ({
    fieldName,
    floatValue,
  })),
});

const record = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  activityType: 56,
  startTime: START,
  endTime: START + 1_800_000,
  activeTime: 1_500_000,
  activitySummary: {
    dataSummary: [
      stat('continuous.distance.total', { distance: 3050 }),
      stat('continuous.calories.burnt.total', { calories_total: 165 }),
      stat('continuous.exercise_heart_rate.statistics', {
        avg: 151,
        max: 170,
      }),
      stat('continuous.steps.total', { steps: 3397 }),
    ],
  },
  ...extra,
});

const details = [
  {
    samplePoints: [
      sample('location.sample', 0, { latitude: 52.1, longitude: 4.3 }),
      sample('location.sample', 10, {
        latitude: 52.2,
        longitude: 4.4,
        coordinate: 2,
      }),
      sample('location.sample', 20, { latitude: 52.3, longitude: 4.5 }),
      sample('exercise_heart_rate', 1, { bpm: 140 }),
      sample('exercise_heart_rate', 19, { bpm: 150 }),
    ],
  },
];

const window = (records: unknown[], extra = {}) => ({
  start: '2026-01-01',
  end: '2026-01-07',
  records,
  deleted: [],
  complete: true,
  ...extra,
});

const run = (windows: Array<ReturnType<typeof window>>) =>
  processWorkouts('user', 'user', windows, 'UTC');

const created = () =>
  vi.mocked(exerciseEntryRepository.createExerciseEntry).mock.calls;

beforeEach(() => vi.clearAllMocks());

describe('Huawei daily totals', () => {
  it('has one value per day and none for an empty day', () => {
    expect([
      ...dailyTotals(
        [group(1, 'steps', 9120), group(2, 'steps', null)],
        'steps',
        'UTC'
      ),
    ]).toEqual([['2026-01-01', 9120]]);
  });

  it('writes steps, distance and active calories, never a total', async () => {
    await processDailyTotals(
      'user',
      'user',
      {
        steps: [group(1, 'steps', 100)],
        distance: [group(1, 'distance', 60.4)],
        activeCalories: [group(1, 'calories_total', 33.6)],
      },
      'UTC'
    );
    expect(measurementRepository.upsertStepData).toHaveBeenCalledWith(
      'user',
      'user',
      100,
      '2026-01-01',
      'Huawei'
    );
    const metric = vi.mocked(genericHealthRepository.upsertDailyHealthMetrics)
      .mock.calls[0]![2];
    expect(metric).toMatchObject({
      source_provider: 'huawei',
      total_steps: 100,
      total_distance_meters: 60,
      active_calories: 34,
    });
    expect(metric).not.toHaveProperty('total_calories');
  });
});

describe('Huawei workouts', () => {
  it('leaves out what Huawei has no value for', () => {
    const measured = workoutMeasurements(
      activityRecordSchema.parse(
        record('a', {
          activitySummary: {
            dataSummary: [
              stat('continuous.distance.total', { distance: 0 }),
              stat('continuous.exercise_heart_rate.statistics', { max: 90 }),
            ],
          },
        })
      )
    );
    expect(measured).toEqual({
      max_heart_rate: 90,
      moving_time_seconds: 1500,
      elapsed_time_seconds: 1800,
    });
  });

  it('stores a record by its Huawei id with its measurements', async () => {
    await expect(run([window([record('run-1')])])).resolves.toEqual({
      processed: 1,
      failed: 0,
    });
    expect(exerciseRepository.createExercise).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Running', category: 'Cardio' })
    );
    expect(created()[0]![1]).toMatchObject({
      source_id: 'run-1',
      entry_date: '2026-01-05',
      entry_time: '07:00',
      duration_minutes: 25,
      distance: 3.05,
      calories_burned: 165,
      avg_heart_rate: 151,
      max_heart_rate: 170,
      steps: 3397,
      notes: 'Synced from Huawei Health. Type: running.',
    });
  });

  it('writes Huawei figures back after the route and series', async () => {
    await run([
      window([
        record('run-1', {
          details: [
            {
              samplePoints: [
                {
                  dataTypeName: 'com.huawei.instantaneous.exercise_heart_rate',
                  startTime: START * 1e6,
                  value: [{ fieldName: 'bpm', floatValue: 150 }],
                },
              ],
            },
          ],
        }),
      ]),
    ]);
    const update = vi.mocked(
      exerciseEntryRepository.updateExerciseEntryTelemetryOnly
    );
    // The higher stored maximum is cleared so the series is not rejected.
    expect(update.mock.calls[0]![2]).toEqual({ max_heart_rate: null });
    expect(update.mock.calls[1]![2]).toMatchObject({
      max_heart_rate: 170,
      moving_time_seconds: 1500,
    });
    expect(
      vi.mocked(exerciseEntryRepository.updateExerciseEntryHeartRate).mock
        .calls[0]![2]
    ).toMatchObject({ avg_heart_rate: 151, max_heart_rate: 170 });
  });

  it('restores Huawei figures when the import fails', async () => {
    vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mockRejectedValueOnce(new Error('down'));
    await expect(
      run([
        window([
          record('run-1', {
            details: [
              {
                samplePoints: [
                  {
                    dataTypeName:
                      'com.huawei.instantaneous.exercise_heart_rate',
                    startTime: START * 1e6,
                    value: [{ fieldName: 'bpm', floatValue: 150 }],
                  },
                ],
              },
            ],
          }),
        ]),
      ])
    ).resolves.toEqual({ processed: 0, failed: 1 });
    expect(
      vi.mocked(exerciseEntryRepository.updateExerciseEntryHeartRate).mock
        .calls[0]![2]
    ).toMatchObject({ avg_heart_rate: 151, max_heart_rate: 170 });
  });

  it('deletes nothing in a window holding a record without an id', async () => {
    await run([window([record('a'), { activityType: 56 }])]);
    expect(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDate
    ).not.toHaveBeenCalled();
  });

  it('skips duplicates, abnormal, unfinished and non-workout records', async () => {
    await run([
      window([
        record('dup', { duplicate: 1 }),
        record('odd', { abnormal: 1 }),
        record('open', { endTime: null }),
        record('sleep', { activityType: 65 }),
      ]),
    ]);
    expect(created()).toHaveLength(0);
  });

  it('clears only complete windows that answered with something', async () => {
    const remove = vi.mocked(
      exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDate
    );
    await run([
      window([record('a'), record('dup', { duplicate: 1 })]),
      window([record('b')], { complete: false }),
      window([]),
    ]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(
      'user',
      '2026-01-01',
      '2026-01-07',
      'Huawei',
      undefined,
      ['a', 'b']
    );
  });

  it('stores the route and heart rate, without shifted coordinates', async () => {
    const track = buildWorkoutTrack(
      activityRecordSchema.parse(record('a', { details }))
    );
    expect(track.points.map(({ lat, hr }) => [lat, hr])).toEqual([
      [52.1, 140],
      [52.3, 150],
    ]);
    await run([window([record('a', { details })])]);
    expect(
      exerciseEntryService.attachGpsTrackToExerciseEntry
    ).toHaveBeenCalledTimes(1);
    expect(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).toHaveBeenCalledTimes(1);
  });
});

describe('Huawei sport and source names', () => {
  it('reads the sport from the stored record and from the notes', () => {
    expect(
      classifyActivitySport({
        providerName: 'Huawei',
        detailData: { activityType: 13 },
      })
    ).toEqual({ sport: 'cycling', confidence: 'declared' });
    expect(
      classifyActivitySport({
        notes: 'Synced from Huawei Health. Type: running.machine.',
      }).sport
    ).toBe('running');
  });

  it('names the source as Huawei Health', () => {
    expect(sourceDisplayName('Huawei')).toBe('Huawei Health');
  });
});
