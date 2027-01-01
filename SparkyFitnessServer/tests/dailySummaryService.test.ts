import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CalorieRules, ExerciseSessionResponse } from '@workspace/shared';
import {
  CALORIE_CALCULATION_CONSTANTS,
  CALORIE_RULE_DEFAULTS,
  EMPTY_SUPPLEMENT_TOTALS,
} from '@workspace/shared';
import { getDailySummary } from '../services/dailySummaryService.js';
import {
  attachAdaptiveTdeeForEstimate,
  attachProjectionExtraKcal,
} from '../services/calorieBalanceService.js';
import goalService from '../services/goalService.js';
import foodEntryService from '../services/foodEntryService.js';
import { getExerciseEntriesByDateV2 } from '../services/exerciseEntryHistoryService.js';
import measurementRepository from '../models/measurementRepository.js';
import userRepository from '../models/userRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import foodRepository from '../models/foodMisc.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import bmrService from '../services/bmrService.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import { getUsualActivityCalories } from '../services/adaptiveActivityService.js';

// No diet phases: the calorie maths is exactly as without the feature.
vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: vi.fn(async () => []) },
}));
vi.mock('../services/goalService.js', () => ({
  default: {
    getUserGoals: vi.fn(),
  },
}));

vi.mock('../services/foodEntryService.js', () => ({
  default: {
    getFoodEntriesByDate: vi.fn(),
  },
}));

vi.mock('../services/exerciseEntryHistoryService.js', () => ({
  getExerciseEntriesByDateV2: vi.fn(),
}));

vi.mock('../models/measurementRepository.js', () => ({
  default: {
    getWaterIntakeByDate: vi.fn(),
    getLatestCheckInMeasurementsOnOrBeforeDate: vi.fn(),
    getStepCaloriesForDate: vi.fn(),
    getExternalBmrForDate: vi.fn(),
  },
}));

vi.mock('../models/userRepository.js', () => ({
  default: {
    getUserProfile: vi.fn(),
  },
}));

vi.mock('../models/preferenceRepository.js', () => ({
  default: {
    getUserPreferences: vi.fn(),
  },
}));

vi.mock('../models/foodMisc.js', () => ({
  default: {
    getDailySupplementTotals: vi.fn(),
  },
}));

vi.mock('../models/genericHealthRepository.js', () => ({
  getDeviceTotalCaloriesByDateRange: vi.fn(),
}));

vi.mock('../services/bmrService.js', () => ({
  default: {
    calculateBmr: vi.fn(),
    ActivityMultiplier: {
      sedentary: 1.2,
      not_much: 1.2,
      lightly_active: 1.375,
      moderately_active: 1.55,
      very_active: 1.725,
      extra_active: 1.9,
    },
  },
  ActivityMultiplier: {
    sedentary: 1.2,
    not_much: 1.2,
    lightly_active: 1.375,
    moderately_active: 1.55,
    very_active: 1.725,
    extra_active: 1.9,
  },
}));

vi.mock('../services/AdaptiveTdeeService.js', () => ({
  default: {
    calculateAdaptiveTdee: vi.fn(),
  },
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

vi.mock('../services/adaptiveActivityService.js', () => ({
  getUsualActivityCalories: vi.fn(),
}));

const actorUserId = 'actor-user-id';
const targetUserId = 'target-user-id';
const date = '2024-06-15';

const activeCaloriesSession: ExerciseSessionResponse = {
  type: 'individual',
  id: 'exercise-entry-1',
  exercise_id: 'exercise-1',
  duration_minutes: 30,
  calories_burned: 300,
  entry_date: date,
  notes: null,
  distance: null,
  avg_heart_rate: null,
  source: 'health',
  sets: [],
  exercise_snapshot: null,
  activity_details: [],
  steps: 1000,
  superset_group: null,
  name: 'Active Calories',
};

describe('dailySummaryService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00Z'));

    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
    });
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        calories: 500,
        quantity: 100,
        serving_size: 100,
      },
    ]);
    vi.mocked(foodRepository.getDailySupplementTotals).mockResolvedValue({
      ...EMPTY_SUPPLEMENT_TOTALS,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      dietary_fiber: 0,
    });
    vi.mocked(
      genericHealthRepository.getDeviceTotalCaloriesByDateRange
    ).mockResolvedValue([]);
    vi.mocked(getExerciseEntriesByDateV2).mockResolvedValue([
      activeCaloriesSession,
    ]);
    vi.mocked(measurementRepository.getWaterIntakeByDate).mockResolvedValue({
      water_ml: 0,
    });
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({
      weight: 80,
      height: 180,
    });
    vi.mocked(measurementRepository.getStepCaloriesForDate).mockResolvedValue(
      40
    );
    vi.mocked(userRepository.getUserProfile).mockResolvedValue({
      date_of_birth: '1990-01-01',
      gender: 'male',
    });
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'tdee',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
    });
    vi.mocked(bmrService.calculateBmr).mockReturnValue(1800);
    vi.mocked(measurementRepository.getExternalBmrForDate).mockResolvedValue(
      null
    );
    vi.mocked(getUsualActivityCalories).mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('reports the settings and measurements the day was worked out from', async () => {
    const dayRules: CalorieRules = {
      goal_mode: 'cut',
      goal_mode_calculation_method: 'manual',
      goal_mode_custom_percentage: 0,
      goal_mode_weekly_change_kg: 0,
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      tdee_allow_negative_adjustment: false,
      calorie_safety_floor_mode: 'standard',
      calorie_safety_floor_value: 1200,
      adaptive_activity_separate: false,
      bmr_algorithm: 'Oxford',
      activity_level: 'active',
      use_external_bmr: false,
      include_bmr_in_net_calories: false,
      adjust_macros_with_exercise: false,
      auto_update_macros_with_weigh_in: false,
      calorie_cycling_mode: 'off',
      calorie_cycling_offsets: [0, 0, 0, 0, 0, 0, 0],
      weekly_calorie_budget_enabled: false,
      weekly_calorie_budget_max_shift_percent: 20,
      first_day_of_week: 0,
      exercise_macro_split_mode: 'goal',
      exercise_macro_split: [0, 100, 0],
      breastfeeding_mode: 'off',
      breastfeeding_baby_birth_date: null,
      breastfeeding_kcal_override: null,
      calorie_burn_dedup_mode: 'off',
      workout_refuel_percentage: 0,
    };
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValueOnce([{ ...dayRules, effective_date: '-infinity' }]);
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({
      weight: '92',
      height: '181',
      body_fat_percentage: '18.5',
      waist: '88',
      neck: null,
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    expect(result.calorieInputs).toEqual({
      rules: dayRules,
      age: 34,
      gender: 'male',
      weightKg: 92,
      heightCm: 181,
      bodyFatPercentage: 18.5,
      waistCm: 88,
      neckCm: null,
      hipsCm: null,
    });
    // The balance used the same inputs the summary reports.
    expect(bmrService.calculateBmr).toHaveBeenCalledWith(
      'Oxford',
      92,
      181,
      34,
      'male',
      18.5
    );
  });

  test('withholds Adaptive TDEE and milk energy from the estimate for a family viewer without check-in access', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
    });
    const adjusted = { calories: 2500 };
    attachProjectionExtraKcal(adjusted, 500);
    attachAdaptiveTdeeForEstimate(adjusted, 2600);
    vi.mocked(goalService.getUserGoals)
      .mockResolvedValueOnce({ calories: 2500 })
      .mockResolvedValueOnce(adjusted);

    const family = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: false,
    });

    // 1800 BMR + the 360 a light activity level expects (300 so far) - 500
    // eaten = 1660 kcal deficit. The attached Adaptive TDEE and milk energy
    // must not change it.
    expect(family.calorieBalance.fatLossEstimate).toEqual({
      deficitKcal: 1660,
      fatChangeGrams: 277,
      kcalPerKg: 6000,
      isPartialDay: true,
    });
  });

  test('keeps Adaptive TDEE in the estimate for the owner', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
    });
    const adjusted = { calories: 2500 };
    attachProjectionExtraKcal(adjusted, 500);
    attachAdaptiveTdeeForEstimate(adjusted, 2600);
    vi.mocked(goalService.getUserGoals)
      .mockResolvedValueOnce({ calories: 2500 })
      .mockResolvedValueOnce(adjusted);

    const own = await getDailySummary({
      actorUserId: targetUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    // 2600 Adaptive TDEE - 500 eaten = 2100 kcal deficit.
    expect(own.calorieBalance.fatLossEstimate?.deficitKcal).toBe(2100);
  });

  test('keeps the breastfeeding settings from someone else (#1929)', async () => {
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([
      {
        ...CALORIE_RULE_DEFAULTS,
        effective_date: '-infinity',
        breastfeeding_mode: 'exclusive',
        breastfeeding_baby_birth_date: '2024-05-01',
      },
    ]);

    const other = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });
    expect(JSON.stringify(other)).not.toContain('2024-05-01');
    expect(other.calorieInputs.rules.breastfeeding_mode).toBe('off');

    const own = await getDailySummary({
      actorUserId: targetUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });
    expect(own.calorieInputs.rules.breastfeeding_baby_birth_date).toBe(
      '2024-05-01'
    );
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([]);
  });

  test('reports the defaults when there are no preferences or check-ins', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue(null);

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: false,
    });

    expect(result.calorieInputs).toEqual({
      rules: CALORIE_RULE_DEFAULTS,
      age: 34,
      gender: 'male',
      weightKg: CALORIE_CALCULATION_CONSTANTS.DEFAULT_WEIGHT_KG,
      heightCm: CALORIE_CALCULATION_CONSTANTS.DEFAULT_HEIGHT_CM,
      bodyFatPercentage: null,
      waistCm: null,
      neckCm: null,
      hipsCm: null,
    });
  });

  test('returns adjusted macro targets even when the calorie goal is unchanged', async () => {
    const savedGoals = { calories: 2000, protein: 150, carbs: 250, fat: 44.4 };
    vi.mocked(goalService.getUserGoals)
      .mockResolvedValueOnce(savedGoals)
      .mockResolvedValueOnce({
        ...savedGoals,
        protein: 187.5,
        carbs: 312.5,
        fat: 55.6,
      });
    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: false,
    });
    expect(result.goals).toEqual(savedGoals);
    expect(result.adjustedGoals).toEqual({
      calories: 2000,
      protein: 188,
      carbs: 313,
      fat: 56,
    });
  });

  test('does not double-count Garmin active calories with workouts and steps', async () => {
    const garminActiveCalories: ExerciseSessionResponse = {
      ...activeCaloriesSession,
      calories_burned: 2180,
      source: 'garmin',
    };
    const garminWorkout: ExerciseSessionResponse = {
      ...activeCaloriesSession,
      id: 'garmin-workout-entry',
      exercise_id: 'garmin-walking',
      calories_burned: 347,
      source: 'garmin',
      name: 'Walking',
      steps: 6603,
    };
    vi.mocked(getExerciseEntriesByDateV2).mockResolvedValue([
      garminActiveCalories,
      garminWorkout,
    ]);
    vi.mocked(measurementRepository.getStepCaloriesForDate).mockResolvedValue(
      250
    );
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    expect(result.calorieBalance.burned).toBe(2180);
    expect(result.calorieBalance.exerciseSource).toBe('active');
  });

  test("builds the Goal Mode TDEE day from the device's figures", async () => {
    // Midday: 1300 burned so far, 1000 of it resting.
    vi.mocked(
      genericHealthRepository.getDeviceTotalCaloriesByDateRange
    ).mockResolvedValue([
      {
        entry_date: date,
        source_provider: 'garmin',
        total_calories: 1300,
        resting_calories: 1000,
      },
    ]);
    vi.mocked(getUsualActivityCalories).mockResolvedValue(500);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'tdee',
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
      goal_mode: 'manual',
      goal_mode_custom_percentage: -10,
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    // 2000 resting for the whole day + the usual 500 of everyday activity.
    expect(result.calorieBalance.tdeeProjection).toEqual({
      projectedBurn: 2500,
      baselineBurn: 2160,
      adjustment: 250,
      targetCalories: 2250,
      source: 'health_connect_total',
      dayInProgress: {
        resting: 2000,
        restingSource: 'device',
        workouts: 0,
        activity: 300,
        usualActivity: 500,
        usualActivitySource: 'history',
      },
    });
    expect(result.calorieBalance.goal).toBe(2250);
    expect(result.calorieBalance.remaining).toBe(1750);
    expect(
      genericHealthRepository.getDeviceTotalCaloriesByDateRange
    ).toHaveBeenCalledWith(targetUserId, actorUserId, date, date);
    expect(getUsualActivityCalories).toHaveBeenCalledWith(targetUserId, {
      date,
      timezone: 'UTC',
      includeCheckin: true,
    });
  });

  test('scales resting burn by the device capture time, not the view time', async () => {
    vi.setSystemTime(new Date('2024-06-15T20:00:00Z'));
    vi.mocked(
      genericHealthRepository.getDeviceTotalCaloriesByDateRange
    ).mockResolvedValue([
      {
        entry_date: date,
        source_provider: 'garmin',
        total_calories: 1300,
        resting_calories: 1000,
        captured_at: new Date('2024-06-15T12:00:00Z'),
      },
    ]);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'tdee',
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
      goal_mode: 'maintain',
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    // 1000 resting by the noon sync is 2000 for the day, even viewed at 8pm.
    expect(result.calorieBalance.tdeeProjection?.dayInProgress?.resting).toBe(
      2000
    );
    expect(result.calorieBalance.tdeeProjection?.projectedBurn).toBe(2360);
  });

  test('gives today a whole-day maintenance outside Device Projection', async () => {
    vi.mocked(getUsualActivityCalories).mockResolvedValue(500);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    // 1800 BMR for the whole day + the usual 500, as only 300 has happened yet.
    expect(result.calorieBalance.maintenance).toEqual({
      calories: 2300,
      remaining: 1800,
      source: 'day_estimate',
      isPartialDay: true,
    });
    expect(result.calorieBalance.fatLossEstimate?.deficitKcal).toBe(1800);
  });

  test('returns null projection outside TDEE-style modes', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    expect(result.calorieBalance.tdeeProjection).toBeNull();
  });

  test('returns adjusted goal calories under recomp goal mode', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
      goal_mode: 'recomp',
      goal_mode_calculation_method: 'manual',
      goal_mode_custom_percentage: 0,
    });

    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 1800,
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    expect(result.calorieBalance.goal).toBe(1800);
  });

  test('returns adjusted goal calories under recomp goal mode with adaptive calculation method', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
      goal_mode: 'recomp',
      goal_mode_calculation_method: 'adaptive',
      goal_mode_custom_percentage: 0,
    });

    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 1944,
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    expect(result.calorieBalance.goal).toBe(1944);
  });

  test('caps target at RMR under adaptive calculation method if deficit is too aggressive', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      include_bmr_in_net_calories: false,
      tdee_allow_negative_adjustment: false,
      timezone: 'UTC',
      goal_mode: 'high_cut',
      goal_mode_calculation_method: 'adaptive',
      goal_mode_custom_percentage: 0,
    });

    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 1800,
    });

    const result = await getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

    expect(result.calorieBalance.goal).toBe(1800);
  });

  describe('external BMR override', () => {
    // Use dynamic mode so calorieBalance.bmr reflects the resolved BMR directly
    beforeEach(() => {
      // The override is opt-in, so these cases enable it explicitly.
      vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
        bmr_algorithm: 'Mifflin-St Jeor',
        activity_level: 'not_much',
        calorie_goal_adjustment_mode: 'tdee',
        exercise_calorie_percentage: 100,
        include_bmr_in_net_calories: false,
        tdee_allow_negative_adjustment: false,
        use_external_bmr: true,
        timezone: 'UTC',
      });
    });

    test('ignores the measured value when the opt-in is off', async () => {
      vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
        bmr_algorithm: 'Mifflin-St Jeor',
        activity_level: 'not_much',
        calorie_goal_adjustment_mode: 'tdee',
        exercise_calorie_percentage: 100,
        include_bmr_in_net_calories: false,
        tdee_allow_negative_adjustment: false,
        use_external_bmr: false,
        timezone: 'UTC',
      });
      vi.mocked(
        measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
      ).mockResolvedValue({ weight: 80, height: 180, bmr: 1500 } as never);

      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });

      expect(result.calorieBalance.bmr).toBe(1800);
      expect(result.calorieBalance.bmrSource).toBe('formula');
    });

    test('overrides formula BMR with the check-in measured value', async () => {
      vi.mocked(
        measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
      ).mockResolvedValue({ weight: 80, height: 180, bmr: 1500 } as never);

      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });

      expect(result.calorieBalance.bmr).toBe(1500);
      expect(result.calorieBalance.bmrSource).toBe('measured');
    });

    test('falls back to formula when no measured BMR exists on check-in', async () => {
      vi.mocked(
        measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
      ).mockResolvedValue({ weight: 80, height: 180, bmr: null } as never);

      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });

      expect(result.calorieBalance.bmr).toBe(1800);
      expect(result.calorieBalance.bmrSource).toBe('formula');
    });
  });

  describe('adjustedGoals', () => {
    test('returns null when raw and adjusted goals have the same calories', async () => {
      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });

      expect(result.adjustedGoals).toBeNull();
    });

    test('returns adjusted macros when goalService returns different adjusted values', async () => {
      vi.mocked(goalService.getUserGoals).mockImplementation(
        (_userId, _date, _endDate, adjust) => {
          if (adjust) {
            return Promise.resolve({
              calories: 2340,
              protein: 176,
              carbs: 234,
              fat: 78,
            });
          }
          return Promise.resolve({
            calories: 2000,
            protein: 150,
            carbs: 200,
            fat: 67,
          });
        }
      );

      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });

      expect(result.adjustedGoals).not.toBeNull();
      expect(result.adjustedGoals!.calories).toBe(2340);
      expect(result.adjustedGoals!.protein).toBe(176);
      expect(result.adjustedGoals!.carbs).toBe(234);
      expect(result.adjustedGoals!.fat).toBe(78);
    });

    test('returns the adjusted water goal when only water changes', async () => {
      vi.mocked(goalService.getUserGoals).mockImplementation(
        (_userId, _date, _endDate, adjust) => {
          if (adjust) {
            return Promise.resolve({
              calories: 2000,
              protein: 150,
              carbs: 200,
              fat: 67,
              water_goal_ml: 2800,
            });
          }
          return Promise.resolve({
            calories: 2000,
            protein: 150,
            carbs: 200,
            fat: 67,
            water_goal_ml: 2000,
          });
        }
      );

      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });

      expect(result.adjustedGoals).toEqual({
        calories: 2000,
        protein: 150,
        carbs: 200,
        fat: 67,
        water_goal_ml: 2800,
      });
    });
  });

  describe('calorieCycling', () => {
    test('passes the day of calorie cycling through, and leaves it out when off', async () => {
      const cycling = {
        status: 'active',
        baseTarget: 2000,
        target: 2161,
        delta: 161,
        dayType: 'high',
        floor: 1500,
        clampedToFloor: false,
      };
      vi.mocked(goalService.getUserGoals).mockImplementation(
        (_userId, _date, _endDate, adjust) =>
          Promise.resolve(
            adjust
              ? {
                  calories: 2161,
                  protein: 150,
                  carbs: 240,
                  fat: 67,
                  calorie_cycling: cycling,
                }
              : { calories: 2000, protein: 150, carbs: 200, fat: 67 }
          )
      );

      const result = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });
      expect(result.calorieCycling).toEqual(cycling);
      expect(result.adjustedGoals?.calories).toBe(2161);

      vi.mocked(goalService.getUserGoals).mockResolvedValue({
        calories: 2000,
        protein: 150,
        carbs: 200,
        fat: 67,
      });
      const off = await getDailySummary({
        actorUserId,
        targetUserId,
        date,
        includeCheckin: true,
      });
      expect(off).not.toHaveProperty('calorieCycling');
    });
  });
});

// The Diary computes eaten calories from food entries in JS, independently of the SQL
// nutrition summary that the chatbot and Reports read. That summary has counted supplement
// doses since supplements shipped, so leaving them out here made the two disagree about the
// same day. These cover the wiring rather than the arithmetic: each fails if the supplement
// argument stops reaching computeCalorieBalance, which asserting on a total alone would not.
describe('dailySummaryService supplement calories', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00Z'));

    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      { calories: 500, quantity: 100, serving_size: 100 },
    ]);
    vi.mocked(getExerciseEntriesByDateV2).mockResolvedValue([]);
    vi.mocked(measurementRepository.getWaterIntakeByDate).mockResolvedValue(
      null
    );
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue(null);
    vi.mocked(measurementRepository.getStepCaloriesForDate).mockResolvedValue(
      0
    );
    vi.mocked(measurementRepository.getExternalBmrForDate).mockResolvedValue(
      null
    );
    vi.mocked(userRepository.getUserProfile).mockResolvedValue(null);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue(null);
    vi.mocked(bmrService.calculateBmr).mockReturnValue(0);
    vi.mocked(foodRepository.getDailySupplementTotals).mockResolvedValue({
      ...EMPTY_SUPPLEMENT_TOTALS,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      dietary_fiber: 0,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const run = () =>
    getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

  test('adds logged supplement calories to eaten', async () => {
    vi.mocked(foodRepository.getDailySupplementTotals).mockResolvedValue({
      ...EMPTY_SUPPLEMENT_TOTALS,
      calories: 15,
      protein: 0,
      carbs: 0,
      fat: 1.5,
      dietary_fiber: 0,
    });

    const summary = await run();

    // 500 from food, 15 from the day's supplement doses.
    expect(summary.calorieBalance.eaten).toBe(515);
  });

  test('leaves eaten untouched when nothing was supplemented', async () => {
    const summary = await run();
    expect(summary.calorieBalance.eaten).toBe(500);
  });

  test('carries the supplement arm through remaining, so the budget shrinks by it', async () => {
    const withoutSupplements = (await run()).calorieBalance.remaining;

    vi.mocked(foodRepository.getDailySupplementTotals).mockResolvedValue({
      ...EMPTY_SUPPLEMENT_TOTALS,
      calories: 15,
      protein: 0,
      carbs: 0,
      fat: 0,
      dietary_fiber: 0,
    });
    const withSupplements = (await run()).calorieBalance.remaining;

    expect(withoutSupplements - withSupplements).toBe(15);
  });

  test('returns the supplement totals separately, so the Diary can show what they were', async () => {
    const totals = {
      ...EMPTY_SUPPLEMENT_TOTALS,
      calories: 15,
      protein: 0,
      carbs: 0,
      fat: 1.5,
      dietary_fiber: 0,
    };
    vi.mocked(foodRepository.getDailySupplementTotals).mockResolvedValue(
      totals
    );

    const summary = await run();

    expect(summary.supplementTotals).toEqual(totals);
  });

  test('scopes the fetch to the target user, not the actor', async () => {
    await run();
    expect(foodRepository.getDailySupplementTotals).toHaveBeenCalledWith(
      targetUserId,
      date
    );
  });

  test('degrades to zeros rather than failing the whole summary', async () => {
    vi.mocked(foodRepository.getDailySupplementTotals).mockRejectedValue(
      new Error('supplement totals unavailable')
    );

    const summary = await run();

    expect(summary.calorieBalance.eaten).toBe(500);
    expect(summary.supplementTotals.calories).toBe(0);
  });

  test('degraded path does not hand out the shared empty constant', async () => {
    vi.mocked(foodRepository.getDailySupplementTotals).mockRejectedValue(
      new Error('supplement totals unavailable')
    );

    const first = await run();
    // A caller folding into what it was given must not reach the constant behind it,
    // which every later degraded response would otherwise carry.
    first.supplementTotals.calories = 999;
    first.supplementTotals.custom_nutrients.Magnesium = 400;

    const second = await run();

    expect(second.supplementTotals.calories).toBe(0);
    expect(second.supplementTotals.custom_nutrients).toEqual({});
    expect(EMPTY_SUPPLEMENT_TOTALS.calories).toBe(0);
    expect(EMPTY_SUPPLEMENT_TOTALS.custom_nutrients).toEqual({});
  });
});

describe('dailySummaryService standalone synced caffeine', () => {
  const supplements = { ...EMPTY_SUPPLEMENT_TOTALS, caffeine_mg: 50 };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        calories: 500,
        quantity: 100,
        serving_size: 100,
        is_standalone_caffeine: false,
      },
      {
        calories: null,
        caffeine_mg: '166',
        quantity: '2',
        serving_size: '1',
        is_standalone_caffeine: true,
      },
      {
        calories: null,
        caffeine_mg: '80',
        quantity: '1',
        serving_size: null,
        is_standalone_caffeine: true,
      },
    ]);
    vi.mocked(getExerciseEntriesByDateV2).mockResolvedValue([]);
    vi.mocked(measurementRepository.getStepCaloriesForDate).mockResolvedValue(
      0
    );
    vi.mocked(bmrService.calculateBmr).mockReturnValue(0);
    vi.mocked(foodRepository.getDailySupplementTotals).mockResolvedValue(
      supplements
    );
  });

  const run = () =>
    getDailySummary({
      actorUserId,
      targetUserId,
      date,
      includeCheckin: true,
    });

  test('adds it to the supplement caffeine only, once', async () => {
    const summary = await run();

    expect(summary.supplementTotals).toEqual({
      ...supplements,
      caffeine_mg: 382,
    });
    expect(summary.calorieBalance.eaten).toBe(500);
    expect(supplements.caffeine_mg).toBe(50);
    expect(summary.foodEntries).toEqual([
      { calories: 500, quantity: 100, serving_size: 100 },
    ]);
    expect(foodEntryService.getFoodEntriesByDate).toHaveBeenCalledTimes(1);
    expect(foodEntryService.getFoodEntriesByDate).toHaveBeenCalledWith(
      actorUserId,
      targetUserId,
      date,
      { includeStandaloneCaffeine: true }
    );
  });

  test('fails with the diary read instead of reporting no caffeine', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockRejectedValue(
      new Error('unavailable')
    );

    await expect(run()).rejects.toThrow('unavailable');
  });
});
