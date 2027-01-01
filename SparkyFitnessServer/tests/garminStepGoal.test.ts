import { vi, beforeEach, describe, expect, it } from 'vitest';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import weeklyGoalPlanRepository from '../models/weeklyGoalPlanRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import userRepository from '../models/userRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import { getGarminStepGoalsByDateRange } from '../models/genericHealthRepository.js';

// No diet phases: the calorie maths is exactly as without the feature.
vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: async () => [] },
}));
vi.mock('../models/goalRepository');
vi.mock('../models/weeklyGoalPlanRepository');
vi.mock('../models/goalPresetRepository');
vi.mock('../models/userRepository');
vi.mock('../models/preferenceRepository');
vi.mock('../models/measurementRepository');
vi.mock('../models/exerciseEntry');
vi.mock('../models/genericHealthRepository');
vi.mock('../services/bmrService');
vi.mock('../services/AdaptiveTdeeService');
vi.mock('../utils/timezoneLoader');
vi.mock('../services/customNutrientService');

const userId = 'user-123';
const testDate = '2026-06-22';
const nextDate = '2026-06-23';

const stepGoals = async (adjust: boolean, includeCheckin = true) => {
  const goals = (await goalService.getUserGoalsForRange(
    userId,
    testDate,
    nextDate,
    adjust,
    { actorUserId: userId, includeCheckin }
  )) as Record<string, { target_steps: number }>;
  return [goals[testDate]?.target_steps, goals[nextDate]?.target_steps];
};
const setSwitch = (on: boolean) =>
  vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
    use_garmin_step_goal: on,
    calorie_goal_adjustment_mode: 'dynamic',
  });

describe('Garmin daily step goal', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(
      weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange
    ).mockResolvedValue([]);
    vi.mocked(goalRepository.getGoalsInRange).mockResolvedValue([]);
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      target_steps: 10000,
      calories: 2000,
      protein_percentage: null,
      carbs_percentage: null,
      fat_percentage: null,
    });
    vi.mocked(userRepository.getUserProfile).mockResolvedValue(null);
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue(null);
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([]);
    vi.mocked(getGarminStepGoalsByDateRange).mockResolvedValue({
      [testDate]: 7430,
    });
  });

  it('replaces the fixed goal only on days Garmin set one', async () => {
    setSwitch(true);
    expect(await stepGoals(true)).toEqual([7430, 10000]);
  });

  it('keeps the fixed goal while the switch is off', async () => {
    setSwitch(false);
    expect(await stepGoals(true)).toEqual([10000, 10000]);
    expect(getGarminStepGoalsByDateRange).not.toHaveBeenCalled();
  });

  it('leaves the unadjusted goals the editors save alone', async () => {
    setSwitch(true);
    expect(await stepGoals(false)).toEqual([10000, 10000]);
  });

  it('keeps the fixed goal for someone without check-in access', async () => {
    setSwitch(true);
    expect(await stepGoals(true, false)).toEqual([10000, 10000]);
  });

  it('falls back to the fixed goal when the read fails', async () => {
    setSwitch(true);
    vi.mocked(getGarminStepGoalsByDateRange).mockRejectedValue(
      new Error('down')
    );
    expect(await stepGoals(true)).toEqual([10000, 10000]);
  });
});
