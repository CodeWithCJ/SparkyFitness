import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '@workspace/shared';
import { getUsualActivityCalories } from '../services/adaptiveActivityService.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import measurementRepository from '../models/measurementRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';

vi.mock('../models/exerciseEntry.js');
vi.mock('../models/preferenceRepository.js');
vi.mock('../models/calorieRuleHistoryRepository.js');
vi.mock('../models/measurementRepository.js');

const today = '2026-12-21';
const now = new Date('2026-12-21T09:00:00Z');
const options = {
  date: today,
  timezone: 'UTC',
  adjustmentMode: 'tdee',
  includeCheckin: true,
  now,
};

/** Device active calories and logged workouts for each of the last n days. */
const history = (days: readonly (readonly [number, number])[]) =>
  vi
    .mocked(exerciseEntryRepository.getDailyExerciseCalorieSplitRange)
    .mockResolvedValue(
      days.map(([active, workouts], index) => ({
        entry_date: addDays(today, -(index + 1)),
        active_calories: active,
        other_calories: workouts,
        activity_steps: 0,
      }))
    );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue(
    {} as never
  );
  vi.mocked(
    calorieRuleHistoryRepository.getCalorieRuleHistory
  ).mockResolvedValue([]);
  vi.mocked(
    measurementRepository.getCheckInMeasurementsByDateRange
  ).mockResolvedValue([]);
  vi.mocked(
    measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
  ).mockResolvedValue(null);
  vi.mocked(measurementRepository.getLatestWeightHeight).mockResolvedValue({
    weightKg: null,
    heightCm: null,
  });
});

describe('getUsualActivityCalories', () => {
  it('takes the median everyday activity of the last four weeks, leaving workouts out', async () => {
    history([
      [700, 300], // 400 everyday
      [500, 0], // 500
      [900, 600], // 300
      [450, 0], // 450
      [600, 0], // 600
      [350, 0], // 350
      [1200, 800], // 400
      [0, 0], // nothing recorded: skipped
    ]);

    await expect(getUsualActivityCalories('user-1', options)).resolves.toBe(
      400
    );
    expect(
      exerciseEntryRepository.getDailyExerciseCalorieSplitRange
    ).toHaveBeenCalledWith('user-1', '2026-11-23', '2026-12-20');
  });

  it('waits for a week of recorded days', async () => {
    history([
      [500, 0],
      [500, 0],
      [500, 0],
      [500, 0],
      [500, 0],
      [500, 0],
    ]);

    await expect(
      getUsualActivityCalories('user-1', options)
    ).resolves.toBeNull();
  });

  it.each([
    ['a finished day', { date: '2026-12-20' }],
    ['a fixed calorie goal', { adjustmentMode: 'dynamic' }],
  ])('loads nothing for %s', async (_case, override) => {
    await expect(
      getUsualActivityCalories('user-1', { ...options, ...override })
    ).resolves.toBeNull();
    expect(
      exerciseEntryRepository.getDailyExerciseCalorieSplitRange
    ).not.toHaveBeenCalled();
  });

  it('skips check-in steps when the caller cannot see them', async () => {
    history(Array.from({ length: 7 }, () => [500, 0] as const));

    await expect(
      getUsualActivityCalories('user-1', { ...options, includeCheckin: false })
    ).resolves.toBe(500);
    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });
});
