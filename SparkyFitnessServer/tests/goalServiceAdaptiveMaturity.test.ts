import { beforeEach, describe, expect, it, vi } from 'vitest';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import weeklyGoalPlanRepository from '../models/weeklyGoalPlanRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import userRepository from '../models/userRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import bmrService from '../services/bmrService.js';
import adaptiveTdeeService from '../services/AdaptiveTdeeService.js';
import { computeCalorieTarget } from '@workspace/shared';
import { adaptiveTdeeForEstimateOf } from '../services/calorieBalanceService.js';

// No diet phases: the calorie maths is exactly as without the feature.
vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: async () => [] },
}));
vi.mock('../models/goalRepository.js');
vi.mock('../models/weeklyGoalPlanRepository.js');
vi.mock('../models/goalPresetRepository.js');
vi.mock('../models/userRepository.js');
vi.mock('../models/preferenceRepository.js');
vi.mock('../models/measurementRepository.js');
vi.mock('../models/exerciseEntry.js');
vi.mock('../services/bmrService.js');
vi.mock('../services/AdaptiveTdeeService.js');

const userId = 'user-1';
const date = '2026-08-21';

// BMR 1600 x 1.2 = 1920 estimated baseline. The raw measured estimate is set well
// below that so the two baselines are impossible to confuse in an assertion.
const BMR = 1600;
const ESTIMATED_BASELINE = 1920;
const RAW_MEASURED_TDEE = 1420;
const STORED_GOAL = 1900;
const OFFSET = STORED_GOAL - ESTIMATED_BASELINE; // -20

/**
 * `AdaptiveTdeeService` releases a raw estimate at 7 qualifying days, but a goal
 * budget waits for the stabler window. These tests pin that the adaptive
 * *adjustment* path applies the same maturity test the settings preview does —
 * they had drifted apart, so the saved goal and the preview disagreed for anyone
 * sitting between 7 and 13 days of logs.
 */
describe('goalService adaptive TDEE maturity', () => {
  const mockAdaptive = (
    tdee: number,
    isFallback: boolean,
    daysOfData: number
  ) =>
    vi
      .mocked(adaptiveTdeeService.calculateAdaptiveTdeeRange)
      .mockResolvedValue({
        [date]: {
          tdee,
          confidence: 'HIGH',
          isFallback,
          daysOfData,
          lastCalculated: date,
        },
      });

  const caloriesForDate = async () => {
    const result = await goalService.getUserGoalsForRange(
      userId,
      date,
      date,
      true
    );
    return (result[date] as { calories: number }).calories;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange
    ).mockResolvedValue([]);
    vi.mocked(goalRepository.getGoalsInRange).mockResolvedValue([]);
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      calories: STORED_GOAL,
      protein_percentage: null,
      carbs_percentage: null,
      fat_percentage: null,
    });
    vi.mocked(userRepository.getUserProfile).mockResolvedValue({
      date_of_birth: '1990-01-01',
      gender: 'male',
    });
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({ entry_date: date, weight: 80, height: 178 });
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([]);
    vi.mocked(bmrService.calculateBmr).mockReturnValue(BMR);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      calorie_goal_adjustment_mode: 'adaptive',
      goal_mode: 'maintain',
      goal_mode_calculation_method: 'manual',
      goal_mode_custom_percentage: 0,
      activity_level: 'not_much',
      bmr_algorithm: 'Mifflin-St Jeor',
      calorie_safety_floor_mode: 'standard',
      calorie_safety_floor_value: 1200,
      timezone: 'Europe/Berlin',
    });
  });

  it('ignores a raw estimate that has not reached the goal threshold', async () => {
    mockAdaptive(RAW_MEASURED_TDEE, false, 7);

    // Estimated baseline + offset, not the raw 1420 that the service handed back.
    expect(await caloriesForDate()).toBe(ESTIMATED_BASELINE + OFFSET);
  });

  it('still ignores it on the last immature day', async () => {
    mockAdaptive(RAW_MEASURED_TDEE, false, 13);

    expect(await caloriesForDate()).toBe(ESTIMATED_BASELINE + OFFSET);
  });

  it('uses the measured estimate once it is settled', async () => {
    mockAdaptive(RAW_MEASURED_TDEE, false, 14);

    expect(await caloriesForDate()).toBe(RAW_MEASURED_TDEE + OFFSET);
  });

  it('attaches only a settled Adaptive TDEE for the daily fat-loss estimate', async () => {
    mockAdaptive(RAW_MEASURED_TDEE, false, 14);
    const settled = await goalService.getUserGoalsForRange(
      userId,
      date,
      date,
      true
    );
    expect(adaptiveTdeeForEstimateOf(settled[date])).toBe(RAW_MEASURED_TDEE);

    mockAdaptive(RAW_MEASURED_TDEE, false, 13);
    const immature = await goalService.getUserGoalsForRange(
      userId,
      date,
      date,
      true
    );
    expect(adaptiveTdeeForEstimateOf(immature[date])).toBeNull();
  });

  it('does not attach Adaptive TDEE without check-in access', async () => {
    mockAdaptive(RAW_MEASURED_TDEE, false, 14);
    const restricted = await goalService.getUserGoalsForRange(
      userId,
      date,
      date,
      true,
      { actorUserId: 'family-viewer', includeCheckin: false }
    );
    expect(adaptiveTdeeForEstimateOf(restricted[date])).toBeNull();
  });

  it('ignores a fallback estimate however far back it goes', async () => {
    // isFallback means the value already IS bmr x multiplier, so the result is the
    // same either way — but consuming it as though it were measured would be wrong.
    mockAdaptive(ESTIMATED_BASELINE, true, 30);

    expect(await caloriesForDate()).toBe(ESTIMATED_BASELINE + OFFSET);
  });

  it('agrees with the settings preview at 7 days, which is the bug this pins', async () => {
    mockAdaptive(RAW_MEASURED_TDEE, false, 7);

    const goal = await caloriesForDate();
    const preview = computeCalorieTarget({
      goalMode: 'maintain',
      calculationMethod: 'adaptive',
      customPercentage: 0,
      bmr: BMR,
      activityLevelMultiplier: 1.2,
      adaptiveTdee: RAW_MEASURED_TDEE,
      adaptiveTdeeFallback: false,
      adaptiveTdeeDaysOfData: 7,
      weightKg: 80,
      heightCm: 178,
      age: 36,
      gender: 'male',
      currentGoalCalories: STORED_GOAL,
    });

    expect(preview.baselineTdee).toBe(ESTIMATED_BASELINE);
    expect(goal).toBe(preview.baselineTdee + OFFSET);
  });

  it.each([
    ['dynamic', true, 2000],
    ['dynamic', false, 2540],
    ['adaptive', true, 2540],
  ])(
    'selects the learned activity-free baseline only for %s with separation=%s',
    async (mode, enabled, expected) => {
      vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
        calorie_goal_adjustment_mode: mode,
        goal_mode: 'maintain',
        goal_mode_calculation_method: 'adaptive',
        adaptive_activity_separate: enabled,
        activity_level: 'not_much',
        calorie_safety_floor_mode: 'disabled',
      });
      vi.mocked(
        adaptiveTdeeService.calculateAdaptiveTdeeRange
      ).mockResolvedValue({
        [date]: {
          tdee: 2540,
          activityAdjustedTdee: 2000,
          confidence: 'HIGH',
          isFallback: false,
          daysOfData: 28,
          lastCalculated: date,
        },
      });
      expect(await caloriesForDate()).toBe(expected);
    }
  );
});
