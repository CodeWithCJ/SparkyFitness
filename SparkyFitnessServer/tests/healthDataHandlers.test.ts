import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayInZone } from '@workspace/shared';
import {
  resolveHandler,
  customMeasurementHandler,
  createCategoryResolver,
  HEALTH_TYPE_HANDLERS,
  type HealthBatchContext,
  type HealthEntryContext,
  type PreparedHealthEntry,
} from '../services/healthDataHandlers.js';
import measurementRepository, {
  type CheckInWrite,
} from '../models/measurementRepository.js';
import waterContainerRepository from '../models/waterContainerRepository.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import * as mindfulnessRepository from '../models/mindfulnessRepository.js';
import * as oralCareRepository from '../models/oralCareRepository.js';
import moodRepository from '../models/moodRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import exerciseDb from '../models/exercise.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import type { WaterContainerResponse } from '@workspace/shared';

vi.mock('../models/measurementRepository.js', () => ({
  default: {
    getCustomCategories: vi.fn(),
    createCustomCategory: vi.fn(),
    updateCustomCategory: vi.fn(),
    getCustomMeasurementEntriesByDateRange: vi.fn(),
    upsertWaterIntakeSamples: vi.fn(),
    deleteWaterIntakeSamplesBySourceIds: vi.fn(),
    bulkUpsertCustomMeasurements: vi.fn(),
    bulkUpsertCheckInMeasurements: vi.fn(),
    getCheckInMeasurementsByDateRange: vi.fn(),
  },
}));
vi.mock('../models/waterContainerRepository.js', () => ({
  default: {
    getPrimaryWaterContainerByUserId: vi.fn(),
  },
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  upsertDailyHealthMetrics: vi.fn(),
  bulkUpsertVitals: vi.fn(),
  findNearbyBloodPressureTimestamp: vi.fn(),
}));
vi.mock('../models/moodRepository.js', () => ({
  default: {
    upsertDerivedMood: vi.fn(),
    createCheckin: vi.fn(),
    listCustomMoods: vi.fn().mockResolvedValue([]),
    createCustomMood: vi.fn(),
  },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../models/mindfulnessRepository.js', () => ({
  createMindfulnessSession: vi.fn(),
}));
vi.mock('../models/oralCareRepository.js', () => ({
  upsertOralCareSession: vi.fn(),
}));
vi.mock('../services/healthMetricSampleWriter.js', () => ({
  upsertSamplesByDay: vi.fn(),
}));

// Guards the registry against alias drift: every case label from the old
// processHealthData switch must resolve to the same handler it did before the
// extraction, and unknown types must fall through to the custom-measurement
// default.
describe('health data handler registry', () => {
  it.each([
    ['step', 'steps'],
    ['steps', 'steps'],
    ['water', 'water'],
    ['Active Calories', 'active_calories'],
    ['active_calories', 'active_calories'],
    ['ActiveCaloriesBurned', 'active_calories'],
    ['total_calories', 'total_calories'],
    ['TotalCaloriesBurned', 'total_calories'],
    ['weight', 'weight'],
    ['body_fat_percentage', 'body_fat'],
    ['body_fat', 'body_fat'],
    ['height', 'height'],
    ['Height', 'height'],
    ['neck', 'neck'],
    ['waist', 'waist'],
    ['hips', 'hips'],
    ['SleepSession', 'SleepSession'],
    ['Stress', 'Stress'],
    ['ExerciseSession', 'Workout'],
    ['Workout', 'Workout'],
    ['Nutrition', 'Nutrition'],
    ['sleep_entry', 'sleep_entry'],
    // Smart-scale composition: these previously had no handler and fell
    // through to custom_measurements. Garmin emits the column names directly;
    // Health Connect uses bone_mass/BoneMass.
    ['muscle_mass_kg', 'muscle_mass_kg'],
    ['muscle_mass', 'muscle_mass_kg'],
    ['bone_mass_kg', 'bone_mass_kg'],
    ['bone_mass', 'bone_mass_kg'],
    ['BoneMass', 'bone_mass_kg'],
    ['body_water_percentage', 'body_water_percentage'],
    // Health Connect body water is a mass, converted to a percentage.
    ['body_water_mass', 'body_water_mass'],
    ['BodyWaterMass', 'body_water_mass'],
    ['bmr', 'bmr'],
    ['basal_metabolic_rate', 'bmr'],
    ['BasalMetabolicRate', 'bmr'],
    ['resting_energy', 'bmr'],
    ['MindfulnessSession', 'MindfulnessSession'],
    ['MindfulSession', 'MindfulnessSession'],
    ['mindfulness_session', 'MindfulnessSession'],
    ['mindfulness', 'MindfulnessSession'],
    ['mindful', 'MindfulnessSession'],
    // Daily wearable summary readings: also copied to daily_health_metrics.
    ['resting_heart_rate', 'resting_heart_rate'],
    ['RestingHeartRate', 'resting_heart_rate'],
    ['vo2_max', 'vo2_max'],
    ['Vo2Max', 'vo2_max'],
    ['skin_temperature', 'skin_temperature'],
  ])("resolves '%s' to the '%s' handler", (rawType, canonicalKey) => {
    expect(resolveHandler(rawType)).toBe(HEALTH_TYPE_HANDLERS[canonicalKey]);
  });

  it('leaves lean body mass as a custom measurement (it is not muscle mass)', () => {
    expect(resolveHandler('lean_body_mass')).toBeUndefined();
    expect(resolveHandler('LeanBodyMass')).toBeUndefined();
  });

  it('returns undefined for unknown types so callers fall back to the custom-measurement handler', () => {
    expect(resolveHandler('heart_rate')).toBeUndefined();
    expect(resolveHandler('running_speed_avg')).toBeUndefined();
    expect(resolveHandler('Weight')).toBeUndefined(); // only lowercase 'weight' had a dedicated case
    expect(resolveHandler(undefined)).toBeUndefined();
    expect(customMeasurementHandler).toBeDefined();
  });
});

describe('activeCaloriesHandler', () => {
  const handler = HEALTH_TYPE_HANDLERS['active_calories'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
    parsedDate: '2026-08-03',
  } as unknown as HealthEntryContext;

  const spies: Array<{ mockRestore: () => void }> = [];
  beforeEach(() => {
    spies.push(
      vi
        .spyOn(exerciseDb, 'getOrCreateActiveCaloriesExercise')
        .mockResolvedValue('exercise-1' as never),
      vi
        .spyOn(exerciseEntryDb, 'upsertExerciseEntryData')
        .mockResolvedValue({} as never)
    );
  });
  afterEach(() => {
    while (spies.length) spies.pop()!.mockRestore();
  });

  it('stores a daily total posted without a source as manual, like every sourceless /health-data post', async () => {
    // Challenges read this as typed in (manual is decided by the source
    // alone), so it is capped or dropped under their manual-entry rule
    await handler.handle({ value: 640 }, ctx);
    expect(exerciseEntryDb.upsertExerciseEntryData).toHaveBeenCalledWith(
      'user-1',
      'actor-1',
      'exercise-1',
      640,
      '2026-08-03',
      'manual'
    );
  });

  it('keeps the source a sync sends', async () => {
    await handler.handle({ value: 640, source: 'HealthKit' }, ctx);
    expect(
      vi.mocked(exerciseEntryDb.upsertExerciseEntryData).mock.calls[0]![5]
    ).toBe('HealthKit');
  });

  it('reports a total a higher-ranked source kept out as skipped', async () => {
    vi.mocked(exerciseEntryDb.upsertExerciseEntryData).mockResolvedValueOnce({
      id: 'entry-1',
      source: 'Withings',
    } as never);

    const outcome = await handler.handle({ value: 640, source: 'Fitbit' }, ctx);

    expect(outcome.status).toBe('skipped');
  });
});

describe('totalCaloriesHandler', () => {
  const totalCaloriesHandler = HEALTH_TYPE_HANDLERS['total_calories'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
    parsedDate: '2026-08-03',
    entryTimestamp: '2026-08-03T12:00:00.000Z',
    entryHour: 12,
  } as unknown as HealthEntryContext;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      genericHealthRepository.upsertDailyHealthMetrics
    ).mockResolvedValue({
      id: 'daily-1',
      user_id: 'user-1',
      entry_date: '2026-08-03',
      source_provider: 'health_connect',
      total_calories: 1234,
    } as never);
  });

  it('persists Health Connect total burn as a daily wearable summary', async () => {
    const outcome = await totalCaloriesHandler.handle(
      { value: 1234, source: 'Health Connect' },
      ctx
    );

    expect(
      genericHealthRepository.upsertDailyHealthMetrics
    ).toHaveBeenCalledWith('user-1', 'actor-1', {
      user_id: 'user-1',
      entry_date: '2026-08-03',
      source_provider: 'health_connect',
      total_calories: 1234,
      total_calories_captured_at: new Date('2026-08-03T12:00:00.000Z'),
    });
    expect(outcome.status).toBe('success');
  });

  it('normalizes the legacy HealthConnect source spelling', async () => {
    await totalCaloriesHandler.handle(
      { value: 1234, source: 'HealthConnect' },
      ctx
    );

    expect(
      genericHealthRepository.upsertDailyHealthMetrics
    ).toHaveBeenCalledWith(
      'user-1',
      'actor-1',
      expect.objectContaining({ source_provider: 'health_connect' })
    );
  });

  it('rejects total calories above the daily ingestion limit', async () => {
    const result = await totalCaloriesHandler.handle(
      { value: 20_001, source: 'Health Connect' },
      ctx
    );

    expect(result).toMatchObject({ status: 'error' });
    expect(
      genericHealthRepository.upsertDailyHealthMetrics
    ).not.toHaveBeenCalled();
  });

  it.each(['', '1234kcal', -1, Number.NaN])(
    'rejects invalid total burn %s',
    async (value) => {
      const outcome = await totalCaloriesHandler.handle(
        { value, source: 'Health Connect' },
        ctx
      );

      expect(outcome.status).toBe('error');
    }
  );
});

describe('waterHandler.handleBatch', () => {
  const waterHandler = HEALTH_TYPE_HANDLERS['water'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
  } as unknown as HealthBatchContext;

  const prepared = (
    entry: Record<string, unknown>,
    parsedDate = '2026-08-03'
  ): PreparedHealthEntry => ({
    entry,
    parsedDate,
    entryTimestamp: `${parsedDate}T12:00:00.000Z`,
    entryHour: 12,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      waterContainerRepository.getPrimaryWaterContainerByUserId
    ).mockResolvedValue({
      id: 7,
      name: 'Big Bottle',
    } as unknown as WaterContainerResponse);
    vi.mocked(
      measurementRepository.upsertWaterIntakeSamples
    ).mockImplementation(
      async (_userId: string, _actingUserId: string, samples: unknown[]) =>
        samples.map(() => ({ id: 'row' }))
    );
  });

  it('maps outcomes back to their original indexes across interleaved sources', async () => {
    const outcomes = await waterHandler.handleBatch!(
      [
        prepared({ value: 250, source: 'healthkit', source_id: 'hk-1' }),
        prepared({ value: 500, source: 'health_connect', source_id: 'hc-1' }),
        prepared({ value: 'not-a-number', source: 'healthkit' }),
        prepared({ value: 300, source: 'healthkit', source_id: 'hk-2' }),
      ],
      ctx
    );

    expect(outcomes).toHaveLength(4);
    expect(outcomes[0].status).toBe('success');
    expect(outcomes[1].status).toBe('success');
    expect(outcomes[2].status).toBe('error');
    expect(outcomes[3].status).toBe('success');
    // One repository call per source; the invalid entry never reaches it.
    expect(
      measurementRepository.upsertWaterIntakeSamples
    ).toHaveBeenCalledTimes(2);
  });

  it('passes source_id, timestamp, and the primary container through to the repository', async () => {
    await waterHandler.handleBatch!(
      [
        prepared({
          value: 250,
          source: 'healthkit',
          source_id: 'hk-1',
          timestamp: '2026-08-03T09:30:00.000Z',
        }),
      ],
      ctx
    );

    expect(measurementRepository.upsertWaterIntakeSamples).toHaveBeenCalledWith(
      'user-1',
      'actor-1',
      [
        {
          entryDate: '2026-08-03',
          waterMl: 250,
          containerId: 7,
          containerName: 'Big Bottle',
          source: 'healthkit',
          sourceId: 'hk-1',
          loggedAt: '2026-08-03T09:30:00.000Z',
        },
      ]
    );
  });

  it('errors every entry of a source group when its repository write fails, leaving other groups intact', async () => {
    vi.mocked(
      measurementRepository.upsertWaterIntakeSamples
    ).mockImplementation(
      async (_userId: string, _actingUserId: string, samples: unknown[]) => {
        const first = samples[0] as { source: string };
        if (first.source === 'healthkit') throw new Error('boom');
        return samples.map(() => ({ id: 'row' }));
      }
    );

    const outcomes = await waterHandler.handleBatch!(
      [
        prepared({ value: 250, source: 'healthkit', source_id: 'hk-1' }),
        prepared({ value: 500, source: 'health_connect', source_id: 'hc-1' }),
        prepared({ value: 300, source: 'healthkit', source_id: 'hk-2' }),
      ],
      ctx
    );

    expect(outcomes[0]).toEqual({ status: 'error', error: 'boom' });
    expect(outcomes[1].status).toBe('success');
    expect(outcomes[2]).toEqual({ status: 'error', error: 'boom' });
  });

  it('falls back to the Default container name when the user has no primary container', async () => {
    vi.mocked(
      waterContainerRepository.getPrimaryWaterContainerByUserId
    ).mockResolvedValue(null);

    await waterHandler.handleBatch!(
      [prepared({ value: 250, source: 'healthkit', source_id: 'hk-1' })],
      ctx
    );

    const call = vi.mocked(measurementRepository.upsertWaterIntakeSamples).mock
      .calls[0];
    expect(call[2][0]).toMatchObject({
      containerId: null,
      containerName: 'Default',
    });
  });

  it('skips 0 and negative water entries without inserting intake samples', async () => {
    const outcomes = await waterHandler.handleBatch!(
      [
        prepared({ value: 0, source: 'garmin' }),
        prepared({ value: -50, source: 'garmin' }),
      ],
      ctx
    );

    expect(outcomes).toEqual([
      { status: 'success', data: null },
      { status: 'success', data: null },
    ]);
    expect(
      measurementRepository.upsertWaterIntakeSamples
    ).not.toHaveBeenCalled();
  });

  it('accepts decimal water amounts from unit conversions', async () => {
    const outcomes = await waterHandler.handleBatch!(
      [prepared({ value: 709.764, source: 'garmin', source_id: 'garmin-1' })],
      ctx
    );

    expect(outcomes[0].status).toBe('success');
    expect(measurementRepository.upsertWaterIntakeSamples).toHaveBeenCalledWith(
      'user-1',
      'actor-1',
      [
        expect.objectContaining({
          waterMl: 709.764,
          source: 'garmin',
        }),
      ]
    );
  });

  it('rejects blank and whitespace-only water values with an error', async () => {
    const singleOutcome = await waterHandler.handle(
      { value: '   ', type: 'water' },
      {
        userId: 'user-1',
        actingUserId: 'actor-1',
        parsedDate: '2026-08-03',
      } as unknown as HealthEntryContext
    );
    expect(singleOutcome).toEqual({
      status: 'error',
      error: 'Invalid value for water. Must be a valid number.',
    });

    const batchOutcomes = await waterHandler.handleBatch!(
      [
        prepared({ value: '', source: 'garmin' }),
        prepared({ value: '   ', source: 'garmin' }),
      ],
      ctx
    );
    expect(batchOutcomes).toEqual([
      {
        status: 'error',
        error: 'Invalid value for water. Must be a valid number.',
      },
      {
        status: 'error',
        error: 'Invalid value for water. Must be a valid number.',
      },
    ]);
  });

  describe('deletions', () => {
    it('deletes water intake samples by source_id for healthkit / health connect', async () => {
      vi.mocked(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).mockResolvedValue(['2026-08-03']);

      const outcomes = await waterHandler.handleBatch!(
        [
          prepared({
            type: 'water',
            deleted: true,
            source: 'HealthKit',
            source_id: 'hk-del-1',
          }),
          prepared({
            type: 'water',
            deleted: true,
            source: 'HealthKit',
            source_id: 'hk-del-2',
          }),
        ],
        ctx
      );

      expect(outcomes).toEqual([
        {
          status: 'success',
          data: {
            deleted: true,
            source_id: 'hk-del-1',
            affectedDates: ['2026-08-03'],
            affectedDateCount: 1,
          },
        },
        {
          status: 'success',
          data: {
            deleted: true,
            source_id: 'hk-del-2',
            affectedDateCount: 1,
          },
        },
      ]);

      expect(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).toHaveBeenCalledWith('user-1', 'actor-1', 'HealthKit', [
        'hk-del-1',
        'hk-del-2',
      ]);
    });

    it('rejects deletion of manual water entries with an error', async () => {
      const outcomes = await waterHandler.handleBatch!(
        [
          prepared({
            type: 'water',
            deleted: true,
            source: 'manual',
            source_id: 'some-id',
          }),
        ],
        ctx
      );

      expect(outcomes[0]).toEqual({
        status: 'error',
        error: 'Manual water entries cannot be deleted via health data sync',
      });
      expect(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).not.toHaveBeenCalled();
    });

    it('rejects deletion entries missing source_id', async () => {
      const outcomes = await waterHandler.handleBatch!(
        [
          prepared({
            type: 'water',
            deleted: true,
            source: 'HealthKit',
          }),
        ],
        ctx
      );

      expect(outcomes[0]).toEqual({
        status: 'error',
        error: 'Missing source_id for water deletion',
      });
    });

    it('handles mixed additions and deletions within the same batch', async () => {
      vi.mocked(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).mockResolvedValue(['2026-08-03']);
      vi.mocked(
        measurementRepository.upsertWaterIntakeSamples
      ).mockResolvedValue([{ id: 'upserted-row' }]);

      const outcomes = await waterHandler.handleBatch!(
        [
          prepared({
            value: 250,
            source: 'HealthKit',
            source_id: 'hk-add-1',
          }),
          prepared({
            type: 'water',
            deleted: true,
            source: 'HealthKit',
            source_id: 'hk-del-1',
          }),
        ],
        ctx
      );

      expect(outcomes[0]).toEqual({
        status: 'success',
        data: { id: 'upserted-row' },
      });
      expect(outcomes[1]).toEqual({
        status: 'success',
        data: {
          deleted: true,
          source_id: 'hk-del-1',
          affectedDates: ['2026-08-03'],
          affectedDateCount: 1,
        },
      });
    });

    it('gives tombstone precedence over an addition sharing (source, source_id) in the same batch', async () => {
      vi.mocked(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).mockResolvedValue(['2026-08-03']);
      vi.mocked(
        measurementRepository.upsertWaterIntakeSamples
      ).mockResolvedValue([]);

      const outcomes = await waterHandler.handleBatch!(
        [
          prepared({
            value: 250,
            source: 'HealthKit',
            source_id: 'shared-id-1',
          }),
          prepared({
            type: 'water',
            deleted: true,
            source: 'HealthKit',
            source_id: 'shared-id-1',
          }),
        ],
        ctx
      );

      // Deletion occurred
      expect(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).toHaveBeenCalledWith('user-1', 'actor-1', 'HealthKit', ['shared-id-1']);

      // Addition with same ID was superseded, so upsertWaterIntakeSamples was never called with it
      expect(
        measurementRepository.upsertWaterIntakeSamples
      ).not.toHaveBeenCalled();

      // Outcomes reflect tombstone precedence
      expect(outcomes[0]).toEqual({
        status: 'success',
        data: {
          deleted: true,
          source_id: 'shared-id-1',
          supersededByTombstone: true,
        },
      });
      expect(outcomes[1]).toEqual({
        status: 'success',
        data: {
          deleted: true,
          source_id: 'shared-id-1',
          affectedDates: ['2026-08-03'],
          affectedDateCount: 1,
        },
      });
    });

    it('preserves deletion successes when primary container lookup fails', async () => {
      vi.mocked(
        measurementRepository.deleteWaterIntakeSamplesBySourceIds
      ).mockResolvedValue(['2026-08-03']);
      vi.mocked(
        waterContainerRepository.getPrimaryWaterContainerByUserId
      ).mockRejectedValueOnce(new Error('DB connection error'));

      const outcomes = await waterHandler.handleBatch!(
        [
          prepared({
            type: 'water',
            deleted: true,
            source: 'HealthKit',
            source_id: 'del-1',
          }),
          prepared({
            value: 500,
            source: 'HealthKit',
            source_id: 'add-1',
          }),
        ],
        ctx
      );

      // Deletion outcome succeeded
      expect(outcomes[0]).toEqual({
        status: 'success',
        data: {
          deleted: true,
          source_id: 'del-1',
          affectedDates: ['2026-08-03'],
          affectedDateCount: 1,
        },
      });

      // Addition outcome contains container error
      expect(outcomes[1]).toEqual({
        status: 'error',
        error: 'DB connection error',
      });
    });
  });
});

describe('bmrHandler.handleBatch', () => {
  const bmrHandler = HEALTH_TYPE_HANDLERS['bmr'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
  } as unknown as HealthBatchContext;

  const prepared = (
    entry: Record<string, unknown>,
    parsedDate = '2026-08-03'
  ): PreparedHealthEntry => ({
    entry,
    parsedDate,
    entryTimestamp: `${parsedDate}T12:00:00.000Z`,
    entryHour: 12,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-04T12:00:00Z'));
    vi.clearAllMocks();
    vi.mocked(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).mockResolvedValue([{ id: 'row-1' } as never]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('accepts a valid numeric BMR in kcal', async () => {
    const outcomes = await bmrHandler.handleBatch!(
      [prepared({ type: 'bmr', value: '1650' })],
      ctx
    );

    expect(outcomes[0].status).toBe('success');
  });

  // Each spelling must work on its own. A canonical bmr entry in the
  // same batch would already have triggered the timezone lookup.
  it.each(['resting_energy', 'BasalMetabolicRate', 'basal_metabolic_rate'])(
    'skips current-day Garmin %s while accepting instantaneous rates',
    async (type) => {
      const today = todayInZone('UTC');
      const outcomes = await bmrHandler.handleBatch!(
        [
          prepared({ type, value: '1050', source: 'Garmin' }, today),
          prepared({ type, value: '1650', source: 'Health Connect' }, today),
        ],
        ctx
      );
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        'skipped',
        'success',
      ]);
      expect(
        measurementRepository.bulkUpsertCheckInMeasurements
      ).toHaveBeenCalledExactlyOnceWith(ctx.userId, ctx.actingUserId, [
        {
          entryDate: today,
          measurements: { bmr: 1650 },
          source: 'Health Connect',
        },
      ]);
    }
  );

  it('refuses an in-progress day only for sources that accumulate', async () => {
    // Garmin's bmrKilocalories is a running daily total, so a value read before
    // the day ends is only part of it. HealthKit stamps each fully-elapsed day
    // with D+1 and Health Connect sends an instantaneous rate, so both are valid
    // on the current date — refusing today wholesale stopped iOS storing any BMR.
    const today = todayInZone('UTC');
    const outcomes = await bmrHandler.handleBatch!(
      [
        prepared({ type: 'bmr', value: '1650', source: 'garmin' }, today),
        prepared(
          { type: 'bmr', value: '1650', source: 'garmin' },
          '2026-08-03'
        ),
        prepared({ type: 'bmr', value: '1650', source: 'HealthKit' }, today),
      ],
      ctx
    );

    expect(outcomes[0].status).toBe('skipped');
    expect(outcomes[1].status).toBe('success');
    expect(outcomes[2].status).toBe('success');
  });

  it('rejects values with non-numeric suffixes or out of bounds', async () => {
    const outcomes = await bmrHandler.handleBatch!(
      [
        prepared({ type: 'bmr', value: '1650kcal' }),
        prepared({ type: 'bmr', value: '300xyz' }),
        prepared({ type: 'bmr', value: '599' }),
        prepared({ type: 'bmr', value: '6001' }),
        prepared({ type: 'bmr', value: '' }),
        // The reading from issue #2395: physiologically impossible for an adult,
        // but inside the old 300-10000 range that shipped in v1.6.5.
        prepared({ type: 'bmr', value: '350' }),
      ],
      ctx
    );

    expect(outcomes[0].status).toBe('error');
    expect(outcomes[1].status).toBe('error');
    expect(outcomes[2].status).toBe('error');
    expect(outcomes[3].status).toBe('error');
    expect(outcomes[4].status).toBe('error');
    expect(outcomes[5].status).toBe('error');
  });

  it('accepts the 600 and 6000 boundary values', async () => {
    const outcomes = await bmrHandler.handleBatch!(
      [
        prepared({ type: 'bmr', value: '600' }),
        prepared({ type: 'bmr', value: '6000' }),
      ],
      ctx
    );

    expect(outcomes[0].status).not.toBe('error');
    expect(outcomes[1].status).not.toBe('error');
  });
});

describe('bodyWaterMassHandler.handleBatch', () => {
  const bodyWaterMassHandler = HEALTH_TYPE_HANDLERS['body_water_mass'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
  } as unknown as HealthBatchContext;

  const prepared = (
    entry: Record<string, unknown>,
    parsedDate = '2026-08-03'
  ): PreparedHealthEntry => ({
    entry,
    parsedDate,
    entryTimestamp: `${parsedDate}T12:00:00.000Z`,
    entryHour: 12,
  });

  const writtenRows = () =>
    vi.mocked(measurementRepository.bulkUpsertCheckInMeasurements).mock
      .calls[0][2];

  // Stands in for the write, which converts under its lock with the weight the
  // day keeps. Records what each conversion gave.
  let converted: unknown[];
  const writeWithKeptWeight = (keptWeight: number | undefined) => {
    converted = [];
    vi.mocked(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).mockImplementation((async (
      _userId: string,
      _actingUserId: string,
      rows: CheckInWrite[]
    ) =>
      rows.map((row, i) => {
        if (!row.fromWeight) return { id: `row-${i}` };
        const values = row.fromWeight(keptWeight);
        converted.push(values);
        return values && { id: `row-${i}` };
      })) as never);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    writeWithKeptWeight(80);
  });

  it('converts kg to a percentage with the weight the write keeps', async () => {
    const outcomes = await bodyWaterMassHandler.handleBatch!(
      [
        prepared({ type: 'BodyWaterMass', value: 45 }),
        prepared({ type: 'weight', value: 80 }),
      ],
      ctx
    );

    expect(outcomes.map((o) => o.status)).toEqual(['success', 'success']);
    expect(converted).toEqual([{ body_water_percentage: 56.25 }]);
    expect(writtenRows()[0].bodyWaterMassKg).toBe(45);
    expect(writtenRows()[1]).toEqual({
      entryDate: '2026-08-03',
      measurements: { weight: 80 },
      source: 'manual',
    });
  });

  it('skips the record when there is no weight on that day', async () => {
    writeWithKeptWeight(undefined);

    const outcomes = await bodyWaterMassHandler.handleBatch!(
      [
        prepared({ type: 'BodyWaterMass', value: 44 }),
        prepared({ type: 'weight', value: 80 }, '2026-08-02'),
      ],
      ctx
    );

    expect(outcomes[0].status).toBe('skipped');
    expect(outcomes[1].status).toBe('success');
    expect(converted).toEqual([null]);
  });

  it('fails only the record whose source is not text', async () => {
    const outcomes = await bodyWaterMassHandler.handleBatch!(
      [
        prepared({ type: 'weight', value: 80, source: 42 }),
        prepared({ type: 'height', value: 180, unit: 'cm' }),
      ],
      ctx
    );

    expect(outcomes.map((o) => o.status)).toEqual(['error', 'success']);
    expect(writtenRows()).toEqual([
      {
        entryDate: '2026-08-03',
        measurements: { height: 180 },
        source: 'manual',
      },
    ]);
  });

  it('rejects non-positive values and masses above the weight', async () => {
    const outcomes = await bodyWaterMassHandler.handleBatch!(
      [
        prepared({ type: 'BodyWaterMass', value: 0 }),
        prepared({ type: 'BodyWaterMass', value: 'abc' }),
        prepared({ type: 'BodyWaterMass', value: 90 }),
        prepared({ type: 'weight', value: 80 }),
      ],
      ctx
    );

    expect(outcomes.map((o) => o.status)).toEqual([
      'error',
      'error',
      'error',
      'success',
    ]);
  });

  it('reports an error instead of skipping when a lookup in the write fails', async () => {
    vi.mocked(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).mockRejectedValue(new Error('connection lost'));

    const outcomes = await bodyWaterMassHandler.handleBatch!(
      [prepared({ type: 'BodyWaterMass', value: 44 })],
      ctx
    );

    expect(outcomes[0]).toEqual({
      status: 'error',
      error: 'Failed to process entry: connection lost',
    });
  });
});

describe('mindfulnessHandler', () => {
  const handler = HEALTH_TYPE_HANDLERS.MindfulnessSession;
  const ctx = {
    userId: 'user-123',
    actingUserId: 'acting-456',
    parsedDate: '2026-10-05',
    entryTimestamp: '2026-10-05T10:00:00.000Z',
    entryHour: 10,
    resolveCategory: vi.fn(),
  } as unknown as HealthEntryContext;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('successfully creates a mindfulness session with valid duration and telemetry', async () => {
    vi.mocked(mindfulnessRepository.createMindfulnessSession).mockResolvedValue(
      {
        id: 'session-1',
        user_id: 'user-123',
        entry_date: '2026-10-05',
        start_time: '2026-10-05T10:00:00.000Z',
        end_time: '2026-10-05T10:15:00.000Z',
        duration_seconds: 900,
        session_type: 'meditation',
        provider: 'apple_health',
        external_id: 'ext-abc',
        heart_rate_avg: 68,
        heart_rate_start: 78,
        heart_rate_end: 62,
        hrv_rmssd: 55,
        stress_level_start: null,
        stress_level_end: null,
        mood_entry_id: null,
        notes: 'Morning breathwork',
        created_at: '2026-10-05T10:15:00.000Z',
        updated_at: '2026-10-05T10:15:00.000Z',
      }
    );

    const result = await handler.handle(
      {
        type: 'MindfulnessSession',
        duration_seconds: 900,
        startTime: '2026-10-05T10:00:00.000Z',
        endTime: '2026-10-05T10:15:00.000Z',
        source: 'apple_health',
        source_id: 'ext-abc',
        session_type: 'meditation',
        heart_rate_avg: 68,
        heart_rate_start: 78,
        heart_rate_end: 62,
        hrv_rmssd: 55,
        notes: 'Morning breathwork',
      },
      ctx
    );

    expect(result.status).toBe('success');
    expect(mindfulnessRepository.createMindfulnessSession).toHaveBeenCalledWith(
      'user-123',
      expect.objectContaining({
        duration_seconds: 900,
        session_type: 'meditation',
        provider: 'apple_health',
        external_id: 'ext-abc',
        heart_rate_avg: 68,
        heart_rate_start: 78,
        heart_rate_end: 62,
        hrv_rmssd: 55,
      }),
      'acting-456'
    );
  });

  it('rejects entries with non-positive duration', async () => {
    const result = await handler.handle(
      {
        type: 'MindfulnessSession',
        duration_seconds: 0,
      },
      ctx
    );

    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.error).toContain('Invalid duration');
    }
  });
});

describe('daily summary readings (resting heart rate, VO2 max)', () => {
  const restingHeartRateHandler = HEALTH_TYPE_HANDLERS['resting_heart_rate'];
  const vo2MaxHandler = HEALTH_TYPE_HANDLERS['vo2_max'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
    resolveCategory: vi.fn(),
  } as unknown as HealthBatchContext;

  const prepared = (
    entry: Record<string, unknown>,
    entryTimestamp = '2026-10-08T07:00:00.000Z',
    parsedDate = '2026-10-08'
  ): PreparedHealthEntry => ({
    entry,
    parsedDate,
    entryTimestamp,
    entryHour: new Date(entryTimestamp).getUTCHours(),
  });

  const dailyUpserts = () =>
    vi
      .mocked(genericHealthRepository.upsertDailyHealthMetrics)
      .mock.calls.map((call) => call[2]);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ctx.resolveCategory).mockResolvedValue({
      id: 'cat-1',
      data_type: 'numeric',
      frequency: 'Daily',
    });
    vi.mocked(
      measurementRepository.bulkUpsertCustomMeasurements
    ).mockImplementation(
      async (_userId: string, _actingUserId: string, rows: unknown[]) =>
        rows.map((_, i) => ({ id: `row-${i}` }))
    );
    vi.mocked(
      genericHealthRepository.upsertDailyHealthMetrics
    ).mockResolvedValue({ id: 'daily-1' } as never);
  });

  it('stores a resting heart rate as a custom measurement and in the daily summary', async () => {
    const outcomes = await restingHeartRateHandler.handleBatch!(
      [
        prepared({
          type: 'resting_heart_rate',
          value: 58,
          source: 'Health Connect',
        }),
      ],
      ctx
    );

    expect(outcomes[0].status).toBe('success');
    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).toHaveBeenCalledWith('user-1', 'actor-1', [
      expect.objectContaining({ categoryId: 'cat-1', value: 58 }),
    ]);
    expect(dailyUpserts()).toEqual([
      {
        user_id: 'user-1',
        entry_date: '2026-10-08',
        source_provider: 'health_connect',
        resting_heart_rate: 58,
      },
    ]);
  });

  it('keeps the reading taken last on a day, whatever order it arrives in', async () => {
    await restingHeartRateHandler.handleBatch!(
      [
        prepared(
          { type: 'RestingHeartRate', value: 55, source: 'Health Connect' },
          '2026-10-08T21:00:00.000Z'
        ),
        prepared(
          { type: 'RestingHeartRate', value: 61, source: 'Health Connect' },
          '2026-10-08T06:00:00.000Z'
        ),
      ],
      ctx
    );

    // Both readings stay in custom_measurements.
    expect(
      vi.mocked(measurementRepository.bulkUpsertCustomMeasurements).mock
        .calls[0][2]
    ).toHaveLength(2);
    expect(dailyUpserts()).toEqual([
      expect.objectContaining({ resting_heart_rate: 55 }),
    ]);
  });

  it('writes the Health Connect row when the record has no source', async () => {
    await restingHeartRateHandler.handleBatch!(
      [prepared({ type: 'resting_heart_rate', value: 60, source: '' })],
      ctx
    );

    expect(dailyUpserts()).toEqual([
      expect.objectContaining({ source_provider: 'health_connect' }),
    ]);
  });

  it('keeps one daily row per source', async () => {
    await restingHeartRateHandler.handleBatch!(
      [
        prepared({
          type: 'resting_heart_rate',
          value: 57,
          source: 'Apple Health',
        }),
        prepared({
          type: 'resting_heart_rate',
          value: 59,
          source: 'Health Connect',
        }),
      ],
      ctx
    );

    expect(dailyUpserts()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source_provider: 'apple_health',
          resting_heart_rate: 57,
        }),
        expect.objectContaining({
          source_provider: 'health_connect',
          resting_heart_rate: 59,
        }),
      ])
    );
    expect(dailyUpserts()).toHaveLength(2);
  });

  it('keeps an implausible value out of the daily summary but stores it as before', async () => {
    const outcomes = await restingHeartRateHandler.handleBatch!(
      [
        prepared({ type: 'resting_heart_rate', value: 19 }),
        prepared({ type: 'resting_heart_rate', value: 251 }),
      ],
      ctx
    );

    expect(outcomes.map((outcome) => outcome.status)).toEqual([
      'success',
      'success',
    ]);
    expect(
      vi.mocked(measurementRepository.bulkUpsertCustomMeasurements).mock
        .calls[0][2]
    ).toHaveLength(2);
    expect(
      genericHealthRepository.upsertDailyHealthMetrics
    ).not.toHaveBeenCalled();
  });

  it('does not touch the daily summary when the custom measurement is rejected', async () => {
    const outcomes = await restingHeartRateHandler.handleBatch!(
      [prepared({ type: 'resting_heart_rate', value: 'n/a' })],
      ctx
    );

    expect(outcomes[0].status).toBe('error');
    expect(
      genericHealthRepository.upsertDailyHealthMetrics
    ).not.toHaveBeenCalled();
  });

  it('reports a failed daily summary write on the records it came from', async () => {
    vi.mocked(
      genericHealthRepository.upsertDailyHealthMetrics
    ).mockRejectedValueOnce(new Error('db down'));

    const outcomes = await restingHeartRateHandler.handleBatch!(
      [prepared({ type: 'resting_heart_rate', value: 58 })],
      ctx
    );

    expect(outcomes[0]).toEqual({
      status: 'error',
      error: 'Failed to update daily health metrics: db down',
    });
  });

  it('rounds to the precision of the daily summary columns', async () => {
    await restingHeartRateHandler.handleBatch!(
      [prepared({ type: 'resting_heart_rate', value: '57.6' })],
      ctx
    );
    await vo2MaxHandler.handleBatch!(
      [prepared({ type: 'Vo2Max', value: 43.27, source: 'Health Connect' })],
      ctx
    );

    expect(dailyUpserts()).toEqual([
      expect.objectContaining({ resting_heart_rate: 58 }),
      {
        user_id: 'user-1',
        entry_date: '2026-10-08',
        source_provider: 'health_connect',
        vo2_max: 43.3,
      },
    ]);
  });
});

describe('moodHandler', () => {
  const handler = HEALTH_TYPE_HANDLERS.Mood;
  const ctx = {
    userId: 'user-123',
    actingUserId: 'acting-456',
    parsedDate: '2026-10-05',
    entryTimestamp: '2026-10-05T10:00:00.000Z',
    entryHour: 10,
    resolveCategory: vi.fn(),
  } as unknown as HealthEntryContext;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores the import as the day's derived import row", async () => {
    const row = { id: 'mood-1', source: 'import' };
    vi.mocked(moodRepository.upsertDerivedMood).mockResolvedValue(row as never);

    const result = await handler.handle(
      { type: 'Mood', value: '70', notes: 'ok', mood_tags: ['Happy'] },
      ctx
    );

    expect(result).toEqual({ status: 'success', data: row });
    expect(moodRepository.upsertDerivedMood).toHaveBeenCalledWith(
      'user-123',
      'import',
      {
        moodValue: 70,
        notes: 'ok',
        moodTags: ['Happy'],
        entryDate: '2026-10-05',
        entryTimestamp: '2026-10-05T10:00:00.000Z',
      }
    );
  });

  it('stamps a record dated by day alone at local noon, not UTC midnight', async () => {
    vi.mocked(moodRepository.upsertDerivedMood).mockResolvedValue({} as never);
    vi.mocked(loadUserTimezone).mockResolvedValueOnce('America/Chicago');

    // A CSV row: resolveHealthEntryDate stamps a day-only date at UTC
    // midnight, which is the evening before in Chicago.
    await handler.handle(
      { type: 'Mood', value: '70', date: '2026-10-05' },
      { ...ctx, entryTimestamp: '2026-10-05T00:00:00.000Z' }
    );

    expect(
      vi.mocked(moodRepository.upsertDerivedMood).mock.calls[0]![2]
        .entryTimestamp
    ).toEqual(new Date('2026-10-05T17:00:00.000Z'));
  });

  it('keeps the time a record carries of its own', async () => {
    vi.mocked(moodRepository.upsertDerivedMood).mockResolvedValue({} as never);

    await handler.handle(
      {
        type: 'Mood',
        value: '70',
        date: '2026-10-05',
        timestamp: '2026-10-05T10:00:00Z',
      },
      ctx
    );

    expect(
      vi.mocked(moodRepository.upsertDerivedMood).mock.calls[0]![2]
        .entryTimestamp
    ).toBe('2026-10-05T10:00:00.000Z');
    expect(loadUserTimezone).not.toHaveBeenCalled();
  });

  it('routes every re-import of the same day to the import derived upsert', async () => {
    vi.mocked(moodRepository.upsertDerivedMood).mockResolvedValue({} as never);
    const entry = { type: 'Mood', value: '70' };

    await handler.handle(entry, ctx);
    await handler.handle(entry, ctx);

    expect(moodRepository.upsertDerivedMood).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(moodRepository.upsertDerivedMood).mock.calls) {
      expect(call[1]).toBe('import');
      expect(call[2].entryDate).toBe('2026-10-05');
    }
    expect(moodRepository.createCheckin).not.toHaveBeenCalled();
  });
});

describe('skinTemperatureHandler', () => {
  const handler = HEALTH_TYPE_HANDLERS['skin_temperature'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
    parsedDate: '2026-08-23',
    entryTimestamp: '2026-08-23T07:30:00.000Z',
    entryHour: 7,
  } as unknown as HealthEntryContext;

  beforeEach(() => {
    vi.mocked(upsertSamplesByDay).mockReset();
    vi.mocked(upsertSamplesByDay).mockResolvedValue(1);
  });

  it('stores a reading as a skin_temperature sample on the wake day', async () => {
    const outcome = await handler.handle(
      { type: 'skin_temperature', value: 35.126, source: 'HealthKit' },
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(upsertSamplesByDay).toHaveBeenCalledTimes(1);
    const [userId, actingUserId, metric, provider, samples, options] =
      vi.mocked(upsertSamplesByDay).mock.calls[0];
    expect([userId, actingUserId, metric, provider]).toEqual([
      'user-1',
      'actor-1',
      'skin_temperature',
      'healthkit',
    ]);
    expect(samples).toEqual([
      expect.objectContaining({
        entry_date: '2026-08-23',
        celsius: 35.13,
        timestamp: new Date('2026-08-23T07:30:00.000Z'),
      }),
    ]);
    expect(options).toMatchObject({ mode: 'merge' });
  });

  it.each([['abc'], [''], [12], [60]])(
    'rejects the out-of-range value %j without writing',
    async (value) => {
      const outcome = await handler.handle(
        { type: 'skin_temperature', value, source: 'HealthKit' },
        ctx
      );

      expect(outcome.status).toBe('error');
      expect(upsertSamplesByDay).not.toHaveBeenCalled();
    }
  );

  it('keeps the measurement site and refuses an unknown one', async () => {
    await handler.handle(
      {
        type: 'skin_temperature',
        value: 34.1,
        source: 'HealthKit',
        site: 'wrist',
      },
      ctx
    );
    const refused = await handler.handle(
      {
        type: 'skin_temperature',
        value: 34.1,
        source: 'HealthKit',
        site: 'ear',
      },
      ctx
    );

    const calls = vi.mocked(upsertSamplesByDay).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][4][0]).toMatchObject({ site: 'wrist' });
    expect(refused).toEqual({
      status: 'error',
      error: 'Invalid skin temperature site: ear',
    });
  });

  it('writes a batch once per source and reports each entry in order', async () => {
    const entries = [
      {
        type: 'skin_temperature',
        value: 34.1,
        source: 'HealthKit',
        site: 'wrist',
      },
      { type: 'skin_temperature', value: 99, source: 'HealthKit' },
      { type: 'skin_temperature', value: 33.8, source: 'Oura' },
      {
        type: 'skin_temperature',
        value: 36.4,
        source: 'HealthKit',
        site: 'body',
      },
    ].map((entry) => ({
      entry,
      parsedDate: '2026-08-23',
      entryTimestamp: '2026-08-23T07:30:00.000Z',
      entryHour: 7,
    }));

    const outcomes = await handler.handleBatch!(entries, ctx);

    expect(outcomes.map((o) => o.status)).toEqual([
      'success',
      'error',
      'success',
      'success',
    ]);
    // One write per provider and site, each replacing only its own site.
    const calls = vi.mocked(upsertSamplesByDay).mock.calls;
    expect(calls).toHaveLength(3);
    const writes = calls.map((call) => ({
      provider: call[3],
      celsius: call[4].map((sample) => sample.celsius),
      site: call[5]?.site,
    }));
    expect(writes).toEqual(
      expect.arrayContaining([
        { provider: 'healthkit', celsius: [34.1], site: 'wrist' },
        { provider: 'healthkit', celsius: [36.4], site: 'body' },
        expect.objectContaining({ celsius: [33.8], site: undefined }),
      ])
    );
  });

  it('stores Health Connect deviation-only and combined skin_temperature samples', async () => {
    const combined = await handler.handle(
      {
        type: 'skin_temperature',
        value: 34.4,
        deviation: 0.35,
        source: 'Health Connect',
        site: 'wrist',
      },
      ctx
    );
    const deviationOnly = await handler.handle(
      {
        type: 'skin_temperature',
        deviation: -0.25,
        source: 'Health Connect',
        site: 'wrist',
      },
      ctx
    );

    expect(combined.status).toBe('success');
    expect(deviationOnly.status).toBe('success');
    const calls = vi.mocked(upsertSamplesByDay).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][3]).toBe('health_connect');
    expect(calls[0][4]).toEqual([
      expect.objectContaining({
        entry_date: '2026-08-23',
        celsius: 34.4,
        deviation_celsius: 0.35,
        site: 'wrist',
      }),
    ]);
    expect(calls[1][3]).toBe('health_connect');
    expect(calls[1][4]).toEqual([
      expect.objectContaining({
        entry_date: '2026-08-23',
        deviation_celsius: -0.25,
        site: 'wrist',
      }),
    ]);
    expect(calls[1][4][0]).not.toHaveProperty('celsius');
  });

  it('rejects out-of-range deviation or missing both value and deviation', async () => {
    const badDeviation = await handler.handle(
      {
        type: 'skin_temperature',
        deviation: 15,
        source: 'Health Connect',
      },
      ctx
    );
    const missingBoth = await handler.handle(
      {
        type: 'skin_temperature',
        source: 'Health Connect',
      },
      ctx
    );

    expect(badDeviation.status).toBe('error');
    expect(missingBoth.status).toBe('error');
    expect(upsertSamplesByDay).not.toHaveBeenCalled();
  });

  it('forwards replaced_timestamp, replaced_date, source_id, and deletion-only reconciliation', async () => {
    const outcome = await handler.handle(
      {
        type: 'skin_temperature',
        value: 34.0,
        deviation: 0,
        site: 'wrist',
        source: 'Health Connect',
        source_id: 'hc-temp-1',
        replaced_timestamp: '2026-08-22T23:00:00.000Z',
        replaced_date: '2026-08-22',
      },
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(upsertSamplesByDay).toHaveBeenCalledWith(
      'user-1',
      'actor-1',
      'skin_temperature',
      'health_connect',
      [expect.objectContaining({ source_id: 'hc-temp-1' })],
      expect.objectContaining({
        mode: 'merge',
        site: 'wrist',
        replaceByDay: new Map([
          ['2026-08-22', new Set([Date.parse('2026-08-22T23:00:00.000Z')])],
        ]),
        replaceSourceIdsByDay: expect.any(Map),
      })
    );

    vi.mocked(upsertSamplesByDay).mockClear();
    const removed = await handler.handle(
      {
        type: 'skin_temperature',
        remove: true,
        site: 'wrist',
        source: 'Health Connect',
        source_id: 'hc-gap-1',
      },
      ctx
    );
    expect(removed.status).toBe('success');
    expect(upsertSamplesByDay).toHaveBeenCalledWith(
      'user-1',
      'actor-1',
      'skin_temperature',
      'health_connect',
      [],
      expect.objectContaining({
        mode: 'merge',
        site: 'wrist',
        replaceByDay: new Map([
          ['2026-08-23', new Set([Date.parse(ctx.entryTimestamp)])],
        ]),
        replaceSourceIdsByDay: new Map([
          ['2026-08-22', new Set(['hc-gap-1'])],
          ['2026-08-23', new Set(['hc-gap-1'])],
          ['2026-08-24', new Set(['hc-gap-1'])],
        ]),
      })
    );
  });

  it('reports an error when the write fails', async () => {
    vi.mocked(upsertSamplesByDay).mockRejectedValue(new Error('db down'));

    const outcome = await handler.handle(
      { type: 'skin_temperature', value: 35, source: 'HealthKit' },
      ctx
    );

    expect(outcome).toEqual({
      status: 'error',
      error: 'Failed to store skin temperature: db down',
    });
  });
});

describe('sleepSessionHandler overnight vitals', () => {
  const handler = HEALTH_TYPE_HANDLERS['SleepSession'];

  it('forwards valid SpO2 (normalizing fractional) and respiratory rate biometrics and drops invalid values', async () => {
    const processSleepEntry = vi.fn().mockResolvedValue({ id: 'sleep-1' });
    const ctx = {
      userId: 'user-1',
      actingUserId: 'user-1',
      parsedDate: '2026-12-29',
      entryTimestamp: '2026-12-29T00:56:00.000Z',
      entryHour: 0,
      processSleepEntry,
      getSleepContext: vi.fn().mockResolvedValue({}),
    } as unknown as HealthEntryContext;

    const outcome = await handler.handle(
      {
        type: 'SleepSession',
        source: 'Health Connect',
        timestamp: '2026-12-29T00:56:00.000Z',
        bedtime: '2026-12-29T00:56:00.000Z',
        wake_time: '2026-12-29T08:44:00.000Z',
        duration_in_seconds: 28080,
        time_asleep_in_seconds: 27000,
        avg_overnight_hrv: 10.7,
        resting_heart_rate: 77,
        average_spo2_value: 0.978,
        lowest_spo2_value: 94,
        highest_spo2_value: 105,
        average_respiration_value: 15.2,
        lowest_respiration_value: 13.5,
        highest_respiration_value: 0,
      },
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(processSleepEntry).toHaveBeenCalledTimes(1);
    const sleepEntryData = processSleepEntry.mock.calls[0][2];
    expect(sleepEntryData).toMatchObject({
      avg_overnight_hrv: 10.7,
      resting_heart_rate: 77,
      average_spo2_value: 97.8,
      lowest_spo2_value: 94,
      average_respiration_value: 15.2,
      lowest_respiration_value: 13.5,
    });
    expect(sleepEntryData).not.toHaveProperty('highest_spo2_value');
    expect(sleepEntryData).not.toHaveProperty('highest_respiration_value');
  });
});

describe('toothbrushingHandler', () => {
  const handler = HEALTH_TYPE_HANDLERS.Toothbrushing!;
  const ctx = {
    userId: 'user-123',
    actingUserId: 'acting-456',
    parsedDate: '2026-11-08',
    entryTimestamp: '2026-11-08T08:00:00.000Z',
    entryHour: 8,
    resolveCategory: vi.fn(),
  } as unknown as HealthEntryContext;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(oralCareRepository.upsertOralCareSession).mockResolvedValue(
      {} as never
    );
  });

  it.each([
    'Toothbrushing',
    'ToothbrushingEvent',
    'HKCategoryTypeIdentifierToothbrushingEvent',
    'toothbrushing',
  ])("resolves '%s' to the toothbrushing handler", (type) => {
    expect(resolveHandler(type)).toBe(handler);
  });

  it('stores a synced brush keyed by its sample id, with the duration from its times', async () => {
    const result = await handler.handle(
      {
        type: 'Toothbrushing',
        startTime: '2026-11-08T08:00:00.000Z',
        endTime: '2026-11-08T08:02:10.000Z',
        source: 'HealthKit',
        source_id: 'hk-uuid-1',
      },
      ctx
    );
    expect(result.status).toBe('success');
    expect(oralCareRepository.upsertOralCareSession).toHaveBeenCalledWith(
      'user-123',
      {
        entry_date: '2026-11-08',
        start_time: '2026-11-08T08:00:00.000Z',
        end_time: '2026-11-08T08:02:10.000Z',
        duration_seconds: 130,
        care_type: 'brushing',
        custom_label: null,
        provider: 'HealthKit',
        external_id: 'hk-uuid-1',
        notes: null,
      },
      'acting-456'
    );
  });

  it('refuses an end time before the start time', async () => {
    const result = await handler.handle(
      {
        type: 'Toothbrushing',
        startTime: '2026-11-08T08:02:00.000Z',
        endTime: '2026-11-08T08:00:00.000Z',
        source_id: 'hk-uuid-2',
      },
      ctx
    );
    expect(result.status).toBe('error');
    expect(oralCareRepository.upsertOralCareSession).not.toHaveBeenCalled();
  });

  it('drops an implausible duration but keeps the brush', async () => {
    await handler.handle(
      {
        type: 'Toothbrushing',
        startTime: '2026-11-08T08:00:00.000Z',
        endTime: '2026-11-08T10:00:00.000Z',
        source_id: 'hk-uuid-3',
      },
      ctx
    );
    expect(
      vi.mocked(oralCareRepository.upsertOralCareSession).mock.calls[0]![1]
        .duration_seconds
    ).toBeNull();
  });
});

describe('blood pressure readings', () => {
  const handler = HEALTH_TYPE_HANDLERS['blood_pressure_systolic'];
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
    resolveCategory: vi.fn(),
  } as unknown as HealthBatchContext;

  const prepared = (
    entry: Record<string, unknown>,
    entryTimestamp: string
  ): PreparedHealthEntry => ({
    entry,
    parsedDate: '2026-11-20',
    entryTimestamp,
    entryHour: new Date(entryTimestamp).getUTCHours(),
  });

  const vitalsWrites = () =>
    vi
      .mocked(genericHealthRepository.bulkUpsertVitals)
      .mock.calls.flatMap((call) => call[2]);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ctx.resolveCategory).mockResolvedValue({
      id: 'cat-1',
      data_type: 'numeric',
      frequency: 'Daily',
    });
    vi.mocked(
      measurementRepository.bulkUpsertCustomMeasurements
    ).mockImplementation(
      async (_userId: string, _actingUserId: string, rows: unknown[]) =>
        rows.map((_, i) => ({ id: `row-${i}` }))
    );
    vi.mocked(genericHealthRepository.bulkUpsertVitals).mockResolvedValue(
      [] as never
    );
  });

  it('uses one handler for both halves so they are written together', () => {
    expect(HEALTH_TYPE_HANDLERS['blood_pressure_diastolic']).toBe(handler);
  });

  it('keeps the custom measurements and joins a reading of one instant into one row', async () => {
    const at = '2026-11-20T13:05:00.000Z';
    const outcomes = await handler.handleBatch!(
      [
        prepared(
          {
            type: 'blood_pressure_systolic',
            value: 122,
            source: 'HealthKit',
            timestamp: at,
          },
          at
        ),
        prepared(
          {
            type: 'blood_pressure_diastolic',
            value: 79,
            source: 'HealthKit',
            timestamp: at,
          },
          at
        ),
      ],
      ctx
    );

    expect(outcomes.map((o) => o.status)).toEqual(['success', 'success']);
    expect(
      vi.mocked(measurementRepository.bulkUpsertCustomMeasurements).mock
        .calls[0][2]
    ).toHaveLength(2);
    expect(vitalsWrites()).toEqual([
      expect.objectContaining({
        user_id: 'user-1',
        entry_date: '2026-11-20',
        systolic_mmhg: 122,
        diastolic_mmhg: 79,
        source_provider: 'healthkit',
      }),
    ]);
  });

  it('does not write a reading that carries only a day, since it has no instant', async () => {
    const midnight = '2026-11-20T00:00:00.000Z';
    await handler.handleBatch!(
      [
        prepared(
          {
            type: 'blood_pressure_systolic',
            value: 122,
            source: 'Health Connect',
            date: '2026-11-20',
          },
          midnight
        ),
      ],
      ctx
    );
    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).toHaveBeenCalled();
    expect(genericHealthRepository.bulkUpsertVitals).not.toHaveBeenCalled();
  });

  it('does not write a reading whose timestamp is only a day, even though it parses', async () => {
    // "2026-11-20" parses to midnight UTC, which would join the day's readings.
    const midnight = '2026-11-20T00:00:00.000Z';
    await handler.handleBatch!(
      [
        prepared(
          {
            type: 'blood_pressure_systolic',
            value: 122,
            source: 'Health Connect',
            timestamp: '2026-11-20',
          },
          midnight
        ),
        prepared(
          {
            type: 'blood_pressure_diastolic',
            value: 80,
            source: 'Health Connect',
            timestamp: '2026-11-20',
          },
          midnight
        ),
      ],
      ctx
    );
    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).toHaveBeenCalled();
    expect(genericHealthRepository.bulkUpsertVitals).not.toHaveBeenCalled();
  });

  it('passes optional context on either record through to the reading', async () => {
    const at = '2026-11-20T13:05:00.000Z';
    await handler.handleBatch!(
      [
        prepared(
          {
            type: 'blood_pressure_systolic',
            value: 122,
            source: 'iHealth',
            timestamp: at,
            arm: 'left',
            body_position: 'sitting',
            pulse_bpm: 64,
          },
          at
        ),
        prepared(
          {
            type: 'blood_pressure_diastolic',
            value: 79,
            source: 'iHealth',
            timestamp: at,
            note: 'morning',
          },
          at
        ),
      ],
      ctx
    );
    expect(vitalsWrites()).toEqual([
      expect.objectContaining({
        systolic_mmhg: 122,
        diastolic_mmhg: 79,
        pulse_bpm: 64,
        arm: 'left',
        body_position: 'sitting',
        note: 'morning',
        source_provider: 'ihealth',
      }),
    ]);
  });

  it('does not write readings whose timestamp cannot be read, so they never merge at midnight', async () => {
    const midnight = '2026-11-20T00:00:00.000Z';
    await handler.handleBatch!(
      [
        prepared(
          {
            type: 'blood_pressure_systolic',
            value: 122,
            source: 'HealthKit',
            timestamp: 'garbage',
          },
          midnight
        ),
        prepared(
          {
            type: 'blood_pressure_diastolic',
            value: 79,
            source: 'HealthKit',
            timestamp: 'garbage',
          },
          midnight
        ),
      ],
      ctx
    );
    expect(genericHealthRepository.bulkUpsertVitals).not.toHaveBeenCalled();
  });

  it('does not fail the sync when the vitals write fails', async () => {
    vi.mocked(genericHealthRepository.bulkUpsertVitals).mockRejectedValue(
      new Error('db down')
    );
    const at = '2026-11-20T13:05:00.000Z';
    const outcomes = await handler.handleBatch!(
      [
        prepared(
          {
            type: 'blood_pressure_systolic',
            value: 122,
            source: 'HealthKit',
            timestamp: at,
          },
          at
        ),
      ],
      ctx
    );
    expect(outcomes[0].status).toBe('success');
  });
});

describe('customMeasurementHandler with intraday vitals', () => {
  const handler = customMeasurementHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([]);
    vi.mocked(measurementRepository.createCustomCategory).mockImplementation(
      async (categoryData: {
        name: string;
        frequency?: string;
        data_type?: string | null;
        measurement_type?: string;
      }) => ({
        id: `cat-${categoryData.name}`,
        created: true,
        category: {
          id: `cat-${categoryData.name}`,
          name: categoryData.name,
          display_name: null,
          frequency: categoryData.frequency ?? 'Daily',
          data_type: categoryData.data_type ?? null,
          measurement_type: categoryData.measurement_type ?? 'unit',
        },
      })
    );
    vi.mocked(
      measurementRepository.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([]);
    vi.mocked(
      measurementRepository.bulkUpsertCustomMeasurements
    ).mockImplementation(
      async (_userId: string, _actingUserId: string, rows: unknown[]) =>
        rows.map((_, i) => ({ id: `row-${i}` }))
    );
  });

  it('keeps shared category default Daily while preserving distinct intraday timestamps and skipping existing clinical_import readings', async () => {
    const ctx = {
      userId: 'user-1',
      actingUserId: 'actor-1',
      resolveCategory: createCategoryResolver(),
      fallbackTimezone: 'UTC',
      userTimezone: 'UTC',
      accountTimezone: 'UTC',
      timezones: {
        accountTimezone: 'UTC',
        effectiveTimezone: 'UTC',
        recordTimezone: 'UTC',
      },
      today: '2026-11-27',
      getContainer: vi.fn(),
      getScaleFormula: vi.fn(),
      getSleepContext: vi.fn(),
    } as unknown as HealthBatchContext;

    const entries: PreparedHealthEntry[] = [
      {
        entry: {
          type: 'blood_pressure_systolic',
          value: 120,
          date: '2026-11-27',
          timestamp: '2026-11-27T08:30:00.000Z',
          source: 'clinical_import',
        },
        parsedDate: '2026-11-27',
        entryTimestamp: '2026-11-27T08:30:00.000Z',
        entryHour: 8,
      },
      {
        entry: {
          type: 'blood_pressure_systolic',
          value: 125,
          date: '2026-11-27',
          timestamp: '2026-11-27T14:15:00.000Z',
          source: 'clinical_import',
        },
        parsedDate: '2026-11-27',
        entryTimestamp: '2026-11-27T14:15:00.000Z',
        entryHour: 14,
      },
    ];

    const outcomes = await handler.handleBatch!(entries, ctx);

    // Real createCategoryResolver creates the category with 'Daily' default
    expect(measurementRepository.createCustomCategory).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'blood_pressure_systolic',
        frequency: 'Daily',
      })
    );

    expect(outcomes).toHaveLength(2);
    expect(outcomes[0].status).toBe('success');
    expect(outcomes[1].status).toBe('success');

    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).toHaveBeenCalledTimes(1);

    const rows = vi.mocked(measurementRepository.bulkUpsertCustomMeasurements)
      .mock.calls[0][2];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      categoryId: 'cat-blood_pressure_systolic',
      value: 120,
      entryDate: '2026-11-27',
      frequency: 'All',
      entryHour: 8,
      entryTimestamp: '2026-11-27T08:30:00.000Z',
    });
    expect(rows[1]).toMatchObject({
      categoryId: 'cat-blood_pressure_systolic',
      value: 125,
      entryDate: '2026-11-27',
      frequency: 'All',
      entryHour: 14,
      entryTimestamp: '2026-11-27T14:15:00.000Z',
    });

    // Re-importing when 08:30 already exists in custom_measurements skips 08:30 and writes only 14:15
    vi.mocked(measurementRepository.bulkUpsertCustomMeasurements).mockClear();
    vi.mocked(
      measurementRepository.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValueOnce([
      {
        id: 'existing-1',
        category_id: 'cat-blood_pressure_systolic',
        entry_date: '2026-11-27',
        entry_timestamp: '2026-11-27T08:30:00.000Z',
        source: 'clinical_import',
      },
    ]);

    const secondOutcomes = await handler.handleBatch!(entries, ctx);
    expect(secondOutcomes[0].status).toBe('skipped');
    expect(secondOutcomes[1].status).toBe('success');
    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).toHaveBeenCalledTimes(1);
    const secondRows = vi.mocked(
      measurementRepository.bulkUpsertCustomMeasurements
    ).mock.calls[0][2];
    expect(secondRows).toHaveLength(1);
    expect(secondRows[0]).toMatchObject({
      categoryId: 'cat-blood_pressure_systolic',
      value: 125,
      entryTimestamp: '2026-11-27T14:15:00.000Z',
    });
  });
});

describe('check-in handlers with clinical_import weight and height', () => {
  const weightHandler = HEALTH_TYPE_HANDLERS.weight;
  const ctx = {
    userId: 'user-1',
    actingUserId: 'actor-1',
    resolveCategory: vi.fn(),
    getSleepContext: vi.fn(),
    processSleepEntry: vi.fn(),
  } as unknown as HealthBatchContext;

  const prepared = (
    entry: Record<string, unknown>,
    parsedDate = '2026-11-27'
  ): PreparedHealthEntry => ({
    entry,
    parsedDate,
    entryTimestamp: `${parsedDate}T10:00:00.000Z`,
    entryHour: 10,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([] as never);
    vi.mocked(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).mockImplementation(
      async (_userId: string, _actingUserId: string, rows: unknown[]) =>
        rows.map((_, i) => ({ id: `checkin-${i}` })) as never
    );
  });

  it('skips clinical_import weight on days with an existing weight while still importing height and unoccupied days', async () => {
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValueOnce([
      { entry_date: '2026-11-27', weight: '80.5', height: null },
      { entry_date: '2026-11-28', weight: null, height: '178.0' },
    ] as never);

    const outcomes = await weightHandler.handleBatch!(
      [
        prepared(
          { type: 'weight', value: 81.2, source: 'clinical_import' },
          '2026-11-27'
        ),
        prepared(
          { type: 'height', value: 178, unit: 'cm', source: 'clinical_import' },
          '2026-11-27'
        ),
        prepared(
          { type: 'weight', value: 80.9, source: 'clinical_import' },
          '2026-11-28'
        ),
        prepared(
          { type: 'height', value: 179, unit: 'cm', source: 'clinical_import' },
          '2026-11-28'
        ),
      ],
      ctx
    );

    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledWith('user-1', '2026-11-27', '2026-11-28', 'actor-1');
    expect(outcomes.map((o) => o.status)).toEqual([
      'skipped',
      'success',
      'success',
      'skipped',
    ]);
    expect(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).toHaveBeenCalledWith('user-1', 'actor-1', [
      {
        entryDate: '2026-11-27',
        measurements: { height: 178 },
        source: 'clinical_import',
      },
      {
        entryDate: '2026-11-28',
        measurements: { weight: 80.9 },
        source: 'clinical_import',
      },
    ]);
  });

  it('skips duplicate same-day clinical_import weights and defers to non-clinical entries in the same batch', async () => {
    const outcomes = await weightHandler.handleBatch!(
      [
        prepared(
          { type: 'weight', value: 81.0, source: 'clinical_import' },
          '2026-11-27'
        ),
        prepared(
          { type: 'weight', value: 81.5, source: 'clinical_import' },
          '2026-11-27'
        ),
        prepared(
          { type: 'weight', value: 82.0, source: 'clinical_import' },
          '2026-11-28'
        ),
        prepared(
          { type: 'weight', value: 80.0, source: 'manual' },
          '2026-11-28'
        ),
      ],
      ctx
    );

    expect(outcomes.map((o) => o.status)).toEqual([
      'success',
      'skipped',
      'skipped',
      'success',
    ]);
    expect(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).toHaveBeenCalledWith('user-1', 'actor-1', [
      {
        entryDate: '2026-11-27',
        measurements: { weight: 81.0 },
        source: 'clinical_import',
      },
      {
        entryDate: '2026-11-28',
        measurements: { weight: 80.0 },
        source: 'manual',
      },
    ]);
  });

  it('does not query existing check-ins for non-clinical weight writes', async () => {
    const outcomes = await weightHandler.handleBatch!(
      [prepared({ type: 'weight', value: 80.0, source: 'Health Connect' })],
      ctx
    );

    expect(outcomes[0].status).toBe('success');
    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });

  it('still reports validation errors for invalid clinical_import values on occupied days', async () => {
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValueOnce([
      { entry_date: '2026-11-27', weight: '80.5', height: '178.0' },
    ] as never);

    const outcomes = await weightHandler.handleBatch!(
      [
        prepared(
          { type: 'weight', value: -5, source: 'clinical_import' },
          '2026-11-27'
        ),
        prepared(
          { type: 'height', value: 0, unit: 'cm', source: 'clinical_import' },
          '2026-11-27'
        ),
      ],
      ctx
    );

    expect(outcomes.map((o) => o.status)).toEqual(['error', 'error']);
    expect(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).not.toHaveBeenCalled();
  });

  it.each([
    ['weight', 'kg', 80, 90],
    ['height', 'cm', 178, 180],
  ])(
    'imports a clinical %s when the other record that day has an invalid source',
    async (type, unit, clinical, other) => {
      const outcomes = await weightHandler.handleBatch!(
        [
          prepared({ type, value: clinical, unit, source: 'clinical_import' }),
          prepared({ type, value: other, unit, source: 42 }),
        ],
        ctx
      );

      expect(outcomes.map((o) => o.status)).toEqual(['success', 'error']);
      expect(
        measurementRepository.bulkUpsertCheckInMeasurements
      ).toHaveBeenCalledWith('user-1', 'actor-1', [
        {
          entryDate: '2026-11-27',
          measurements: { [type]: clinical },
          source: 'clinical_import',
        },
      ]);
    }
  );
});
