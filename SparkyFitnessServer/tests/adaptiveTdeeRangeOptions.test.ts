import { vi, beforeEach, describe, expect, test } from 'vitest';
import { addDays } from '@workspace/shared';
import {
  calculateAdaptiveTdeeRange,
  computeAdaptiveTdeeFromData,
} from '../services/AdaptiveTdeeService.js';
import userRepository from '../models/userRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import reportRepository from '../models/reportRepository.js';
import { buildAdaptiveSeries } from './helpers/adaptiveTdeeSeries.js';

vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: async () => [] },
}));
vi.mock('../models/userRepository');
vi.mock('../models/preferenceRepository');
vi.mock('../models/measurementRepository');
vi.mock('../models/reportRepository');
vi.mock('../config/logging');

// The real BMR service is used on purpose: these tests compare one body against
// another through the same formula, so no BMR number is written down here.

const DAY = '2026-06-30';
const profile = { date_of_birth: '1990-01-01', gender: 'male' };
const preferences = {
  bmr_algorithm: 'Mifflin-St Jeor',
  activity_level: 'moderate',
};

/** Too little to learn from, so the result is the formula baseline. */
function baselineFor(
  day: string,
  body: {
    checkIns?: { entry_date: string; weight: number; height?: number }[];
    latest?: { weight: number; height: number };
  }
) {
  return computeAdaptiveTdeeFromData(
    {
      profile,
      preferences,
      latestMeasurement: body.latest ?? null,
      checkInMeasurements: body.checkIns ?? [],
      nutritionData: [],
    },
    day
  );
}

describe('the formula baseline reads the latest profile weight and height', () => {
  // Documented in Calculation Settings (added with the stabilization of #3485/#3486): the
  // baseline and the plausibility band around it use the latest snapshot, for earlier days
  // too. The expenditure history chart draws exactly what this estimator answers, so a
  // change here moves shipped numbers and belongs in its own issue, not in a chart.
  test('an earlier day is still worked from the newest weight and height', () => {
    const earlier = baselineFor(addDays(DAY, -30), {
      checkIns: [{ entry_date: addDays(DAY, -60), weight: 100, height: 180 }],
      latest: { weight: 70, height: 180 },
    });
    expect(earlier.isFallback).toBe(true);
    expect(earlier.tdee).toBe(
      baselineFor(DAY, { latest: { weight: 70, height: 180 } }).tdee
    );
    expect(earlier.tdee).toBeLessThan(
      baselineFor(DAY, { latest: { weight: 100, height: 180 } }).tdee
    );
  });

  test('a heavier snapshot gives a higher baseline, a taller one too', () => {
    const light = baselineFor(DAY, { latest: { weight: 70, height: 180 } });
    expect(
      baselineFor(DAY, { latest: { weight: 100, height: 180 } }).tdee
    ).toBeGreaterThan(light.tdee);
    expect(
      baselineFor(DAY, { latest: { weight: 70, height: 195 } }).tdee
    ).toBeGreaterThan(light.tdee);
  });

  test('with no body anywhere the long-standing defaults apply', () => {
    expect(baselineFor(DAY, {}).tdee).toBe(
      baselineFor(DAY, { latest: { weight: 70, height: 170 } }).tdee
    );
  });
});

describe('calculateAdaptiveTdeeRange options', () => {
  const series = buildAdaptiveSeries({ endDay: DAY, days: 200 });
  const checkIns = series.checkInMeasurements;
  let userCounter = 0;

  function arrange() {
    vi.mocked(userRepository.getUserProfile).mockResolvedValue(profile);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue(
      preferences
    );
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue(checkIns);
    vi.mocked(measurementRepository.getLatestMeasurement).mockResolvedValue({
      weight: 80,
      height: 180,
    });
    vi.mocked(reportRepository.getNutritionData).mockResolvedValue(
      series.nutritionData
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    userCounter += 1;
    arrange();
  });

  test('only the requested days are worked out', async () => {
    const days = [addDays(DAY, -14), addDays(DAY, -7), DAY];
    const results = await calculateAdaptiveTdeeRange(
      `range-days-${userCounter}`,
      addDays(DAY, -14),
      DAY,
      { days }
    );
    expect(Object.keys(results).sort()).toEqual(days);
  });

  test('a day worked out on its own equals the same day inside a full range', async () => {
    const start = addDays(DAY, -9);
    const full = await calculateAdaptiveTdeeRange(
      `range-full-${userCounter}`,
      start,
      DAY
    );
    const picked = await calculateAdaptiveTdeeRange(
      `range-pick-${userCounter}`,
      start,
      DAY,
      { days: [addDays(DAY, -4)] }
    );
    // `lastCalculated` is the time of the request, so it is the one field that differs.
    const withoutStamp = (r: { lastCalculated?: string } | undefined) => {
      const { lastCalculated: _stamp, ...rest } = r ?? {};
      return rest;
    };
    expect(withoutStamp(picked[addDays(DAY, -4)])).toEqual(
      withoutStamp(full[addDays(DAY, -4)])
    );
  });

  test('worked-out days are cached by default and not when populateCache is false', async () => {
    const user = `range-cache-${userCounter}`;
    await calculateAdaptiveTdeeRange(user, addDays(DAY, -2), DAY);
    await calculateAdaptiveTdeeRange(user, addDays(DAY, -2), DAY);
    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    arrange();
    const quiet = `range-nocache-${userCounter}`;
    await calculateAdaptiveTdeeRange(quiet, addDays(DAY, -2), DAY, {
      populateCache: false,
    });
    await calculateAdaptiveTdeeRange(quiet, addDays(DAY, -2), DAY, {
      populateCache: false,
    });
    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledTimes(2);
  });

  test('a day already in the cache is still read from it when populateCache is false', async () => {
    const user = `range-warm-${userCounter}`;
    await calculateAdaptiveTdeeRange(user, DAY, DAY);
    vi.clearAllMocks();
    arrange();
    await calculateAdaptiveTdeeRange(user, DAY, DAY, { populateCache: false });
    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });

  test('reads the same history the single-day estimate does', async () => {
    await calculateAdaptiveTdeeRange(`range-fetch-${userCounter}`, DAY, DAY, {
      populateCache: false,
    });
    expect(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledWith(
      `range-fetch-${userCounter}`,
      addDays(DAY, -90),
      DAY
    );
  });
});
