import { beforeEach, describe, expect, it, vi } from 'vitest';
import goalService from '../services/goalService.js';
import goalPresetService from '../services/goalPresetService.js';
import goalRepository from '../models/goalRepository.js';
import weeklyGoalPlanRepository from '../models/weeklyGoalPlanRepository.js';
import goalPresetRepository from '../models/goalPresetRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import userRepository from '../models/userRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import customNutrientService from '../services/customNutrientService.js';
import bmrService from '../services/bmrService.js';
import { getDailyActivity } from '../services/adaptiveActivityService.js';
import { workoutsByDay } from './helpers/dailyActivity.js';
import {
  allMacrosArePercentage,
  CALORIE_RULE_DEFAULTS,
  finalizeMacrosForSave,
  isMacroDistributionValid,
  macroModeOf,
  resolveDayMacroTargets,
  resolveMacroGrams,
} from '@workspace/shared';

vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/goalRepository.js');
vi.mock('../models/weeklyGoalPlanRepository.js');
vi.mock('../models/goalPresetRepository.js');
vi.mock('../models/userRepository.js');
vi.mock('../models/preferenceRepository.js');
vi.mock('../models/measurementRepository.js');
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../models/exerciseEntry.js');
vi.mock('../models/genericHealthRepository.js', () => ({
  getDeviceTotalCaloriesByDateRange: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/bmrService.js');
vi.mock('../services/AdaptiveTdeeService.js');
vi.mock('../services/adaptiveActivityService.js');
vi.mock('../services/customNutrientService.js', () => ({
  default: { getCustomNutrients: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

describe('shared macroGoals helpers', () => {
  it('detects per-macro modes independently', () => {
    const goal = {
      protein: 140,
      protein_percentage: null,
      protein_g_per_kg: 2.0,
      carbs: 200,
      carbs_percentage: 40,
      carbs_g_per_kg: null,
      fat: 65,
      fat_percentage: null,
      fat_g_per_kg: null,
    };
    expect(macroModeOf(goal, 'protein')).toBe('g_per_kg');
    expect(macroModeOf(goal, 'carbs')).toBe('percentage');
    expect(macroModeOf(goal, 'fat')).toBe('grams');
    expect(
      allMacrosArePercentage({
        protein: 'g_per_kg',
        carbs: 'percentage',
        fat: 'grams',
      })
    ).toBe(false);
    expect(
      allMacrosArePercentage({
        protein: 'percentage',
        carbs: 'percentage',
        fat: 'percentage',
      })
    ).toBe(true);
  });

  it('rounds g/kg macro targets to whole grams', () => {
    expect(
      resolveMacroGrams({
        macro: 'protein',
        mode: 'g_per_kg',
        value: 2.0,
        referenceWeightKg: 70,
      })
    ).toBe(140);

    expect(
      resolveMacroGrams({
        macro: 'protein',
        mode: 'g_per_kg',
        value: 1.8,
        referenceWeightKg: 72.4,
      })
    ).toBe(130);
  });

  it('resolves mixed g/kg + percentage + gram targets and falls back when weight is missing', () => {
    const goal = {
      protein: 140,
      protein_g_per_kg: 2.0,
      carbs: 200,
      carbs_percentage: 40,
      fat: 65,
      macro_reference_weight_kg: 70,
    };

    expect(
      resolveDayMacroTargets({
        goal,
        macroCalories: 2000,
        autoUpdateWithWeighIn: true,
        dayWeightKg: 75,
      })
    ).toEqual({
      protein: 150,
      carbs: 200,
      fat: 65,
    });

    expect(
      resolveDayMacroTargets({
        goal,
        macroCalories: 2000,
        autoUpdateWithWeighIn: false,
        dayWeightKg: 75,
      })
    ).toEqual({
      protein: 140,
      carbs: 200,
      fat: 65,
    });

    expect(
      resolveDayMacroTargets({
        goal: { ...goal, macro_reference_weight_kg: null },
        macroCalories: 2000,
        autoUpdateWithWeighIn: true,
        dayWeightKg: null,
      })
    ).toEqual({
      protein: 140,
      carbs: 200,
      fat: 65,
    });
  });

  it('validates reference weight presence and finalizes mixed-mode goals for save', () => {
    const gPerKgGoal = {
      calories: 2000,
      protein: 0,
      carbs: 0,
      fat: 65,
      protein_g_per_kg: 2.0,
      carbs_percentage: 40,
      macro_reference_weight_kg: null,
    };

    expect(isMacroDistributionValid(gPerKgGoal, null)).toBe(false);
    expect(isMacroDistributionValid(gPerKgGoal, 70)).toBe(true);
    expect(
      isMacroDistributionValid({
        protein_percentage: 30,
        carbs_percentage: 40,
        fat_percentage: 20,
      })
    ).toBe(false);
    expect(
      isMacroDistributionValid({
        protein_percentage: 30,
        carbs_percentage: 40,
        fat_percentage: 30,
      })
    ).toBe(true);

    const saved = finalizeMacrosForSave(gPerKgGoal, 70);
    expect(saved).toMatchObject({
      protein: 140,
      carbs: 200,
      fat: 65,
      protein_percentage: null,
      protein_g_per_kg: 2.0,
      carbs_percentage: 40,
      carbs_g_per_kg: null,
      fat_percentage: null,
      fat_g_per_kg: null,
      macro_reference_weight_kg: 70,
    });

    const switchedToGrams = finalizeMacrosForSave(
      { ...saved, protein_g_per_kg: null },
      70
    );
    expect(switchedToGrams.macro_reference_weight_kg).toBeNull();
  });
});

describe('goalService g/kg weigh-in auto-updates', () => {
  const date = '2026-10-20';
  const baseGoal = {
    calories: 2000,
    protein: 140,
    carbs: 200,
    fat: 65,
    protein_percentage: null,
    carbs_percentage: 40,
    fat_percentage: null,
    protein_g_per_kg: 2.0,
    carbs_g_per_kg: null,
    fat_g_per_kg: null,
    macro_reference_weight_kg: 70,
    dietary_fiber: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([]);
    vi.mocked(
      weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange
    ).mockResolvedValue([]);
    vi.mocked(goalRepository.getGoalsInRange).mockResolvedValue([]);
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      ...baseGoal,
    });
    vi.mocked(userRepository.getUserProfile).mockResolvedValue({
      date_of_birth: '1990-01-01',
      gender: 'male',
    });
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({
      entry_date: '2026-10-19',
      weight: 75,
    });
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([]);
  });

  it('recomputes g/kg macros from weigh-in when auto_update_macros_with_weigh_in is enabled', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });

    const goals = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    expect(goals[date]).toMatchObject({
      protein: 150,
      carbs: 200,
      fat: 65,
    });
  });

  it('keeps stored reference weight target when auto_update_macros_with_weigh_in is off or checkin is denied', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: false,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });

    const disabledGoals = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    expect(disabledGoals[date]).toMatchObject({ protein: 140 });

    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });
    const deniedGoals = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: false }
    );
    expect(deniedGoals[date]).toMatchObject({ protein: 140 });
  });

  it('skips a logged weight of 0 like the single-day lookup does', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({ entry_date: '2026-10-18', weight: 80 });
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([{ entry_date: '2026-10-19', weight: 0 }]);

    const goals = await goalService.getUserGoalsForRange(
      'user-1',
      '2026-10-19',
      '2026-10-20',
      true,
      { includeCheckin: true }
    );

    // The 0 is not a weigh-in: 80 kg carries on (80 * 2 = 160), as
    // getLatestCheckInMeasurementsOnOrBeforeDate (weight > 0) gives get_goals.
    expect(goals['2026-10-19']).toMatchObject({ protein: 160 });
    expect(goals['2026-10-20']).toMatchObject({ protein: 160 });
  });

  it('tracks multi-day weigh-ins and respects calorieRuleHistory date boundaries', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([
      {
        ...CALORIE_RULE_DEFAULTS,
        effective_date: '-infinity',
        auto_update_macros_with_weigh_in: false,
      },
      {
        ...CALORIE_RULE_DEFAULTS,
        effective_date: '2026-10-20',
        auto_update_macros_with_weigh_in: true,
      },
    ]);
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({
      entry_date: '2026-10-18',
      weight: 74,
    });
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([{ entry_date: '2026-10-21', weight: 76 }]);

    const goals = await goalService.getUserGoalsForRange(
      'user-1',
      '2026-10-19',
      '2026-10-21',
      true,
      { includeCheckin: true }
    );

    // 2026-10-19 predates the opt-in -> uses saved reference weight (70 * 2 = 140)
    expect(goals['2026-10-19']).toMatchObject({ protein: 140 });
    // 2026-10-20 opt-in is active -> uses carried-forward 74 kg (74 * 2 = 148)
    expect(goals['2026-10-20']).toMatchObject({ protein: 148 });
    // 2026-10-21 has new weigh-in 76 kg -> 76 * 2 = 152
    expect(goals['2026-10-21']).toMatchObject({ protein: 152 });
  });

  it('combines g/kg protein + percentage carbs with exercise earn-back without scaling g/kg protein', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      adjust_macros_with_exercise: true,
      calorie_goal_adjustment_mode: 'dynamic',
      exercise_calorie_percentage: 100,
      timezone: 'UTC',
    });
    vi.mocked(getDailyActivity).mockResolvedValue(workoutsByDay([[date, 500]]));

    const goals = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    // Protein = 2.0 * 75 = 150g (unchanged by exercise credit)
    // Carbs = 40% of (2000 + 500) / 4 = 250g
    // Fat = 65g (fixed grams)
    expect(goals[date]).toMatchObject({
      protein: 150,
      carbs: 250,
      fat: 65,
    });
  });

  it('manageGoalTimeline computes and persists g/kg, falls back to latest weight, and clears on switch to grams', async () => {
    vi.mocked(customNutrientService.getCustomNutrients).mockResolvedValue([]);
    vi.mocked(goalRepository.upsertGoal).mockResolvedValue({});
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({
      entry_date: '2026-10-19',
      weight: 80,
    });

    await goalService.manageGoalTimeline('user-1', {
      p_start_date: '2026-10-20',
      p_cascade: false,
      p_calories: 2200,
      p_protein: 0,
      p_carbs: 0,
      p_fat: 60,
      p_protein_g_per_kg: 2.2,
      p_carbs_percentage: 45,
      // Omit p_macro_reference_weight_kg -> should fall back to 80 kg
    });

    expect(goalRepository.upsertGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        protein: 176, // Math.round(2.2 * 80)
        protein_g_per_kg: 2.2,
        protein_percentage: null,
        carbs: (2200 * 0.45) / 4,
        carbs_percentage: 45,
        carbs_g_per_kg: null,
        fat: 60,
        fat_percentage: null,
        fat_g_per_kg: null,
        macro_reference_weight_kg: 80,
      })
    );

    // Switching back to grams clears *_g_per_kg and macro_reference_weight_kg
    await goalService.manageGoalTimeline('user-1', {
      p_start_date: '2026-10-20',
      p_cascade: false,
      p_calories: 2200,
      p_protein: 160,
      p_carbs: 220,
      p_fat: 60,
    });

    expect(goalRepository.upsertGoal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        protein: 160,
        protein_g_per_kg: null,
        protein_percentage: null,
        carbs: 220,
        carbs_g_per_kg: null,
        carbs_percentage: null,
        macro_reference_weight_kg: null,
      })
    );
  });

  it('resolves weeklyGoalPlan presets with g/kg macros and clears g/kg on preset update', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });
    // 2026-10-20 is Tuesday
    vi.mocked(
      weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange
    ).mockResolvedValue([
      {
        id: 'plan-1',
        user_id: 'user-1',
        plan_name: 'Weekly Plan',
        start_date: '2026-10-01',
        end_date: null,
        is_active: true,
        sunday_preset_id: null,
        monday_preset_id: null,
        tuesday_preset_id: 'preset-tue',
        wednesday_preset_id: null,
        thursday_preset_id: null,
        friday_preset_id: null,
        saturday_preset_id: null,
      },
    ]);
    vi.mocked(goalPresetRepository.getGoalPresetById).mockResolvedValue({
      id: 'preset-tue',
      preset_name: 'Training Day',
      calories: 2400,
      protein: 140,
      carbs: 240,
      fat: 65,
      water_goal: 2000,
      protein_g_per_kg: 2.0,
      carbs_percentage: 40,
      macro_reference_weight_kg: 70,
    });

    const goals = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    expect(goals[date]).toMatchObject({
      calories: 2400,
      protein: 150, // 2.0 * 75 kg weigh-in
      carbs: 240,
      fat: 65,
    });

    vi.mocked(goalPresetRepository.updateGoalPreset).mockImplementation(
      async (_id, data) => data
    );
    const updatedPreset = await goalPresetService.updateGoalPreset(
      'preset-tue',
      'user-1',
      {
        preset_name: 'Training Day',
        calories: 2400,
        protein: 160,
        carbs: 240,
        fat: 65,
        macro_reference_weight_kg: 70,
      }
    );
    expect(updatedPreset).toMatchObject({
      protein: 160,
      protein_g_per_kg: null,
      protein_percentage: null,
      macro_reference_weight_kg: null,
    });
  });

  it('goalPresetService computes and persists g/kg macro presets', async () => {
    vi.mocked(goalPresetRepository.createGoalPreset).mockImplementation(
      async (data) => data
    );

    const created = await goalPresetService.createGoalPreset('user-1', {
      preset_name: 'Cut Preset',
      calories: 2000,
      protein: 0,
      carbs: 0,
      fat: 60,
      protein_g_per_kg: 2.0,
      carbs_percentage: 40,
      macro_reference_weight_kg: 70,
    });

    expect(created).toMatchObject({
      protein: 140,
      protein_g_per_kg: 2.0,
      carbs: 200,
      carbs_percentage: 40,
      fat: 60,
      macro_reference_weight_kg: 70,
    });
  });

  it('keeps g/kg protein anchored to body weight across cut/bulk Goal Modes while % macros follow adjusted calories', async () => {
    vi.mocked(bmrService.calculateBmr).mockReturnValue(1700);
    // Cut mode (-20% of TDEE): TDEE = 1700 * 1.2 = 2040 -> Cut = 1632 kcal
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      goal_mode: 'cut',
      goal_mode_calculation_method: 'manual',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      auto_update_macros_with_weigh_in: true,
      timezone: 'UTC',
    });

    const cutOn = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    // Protein = 2.0 * 75 = 150g regardless of calorie cut
    // Carbs = 40% of cut calories (1700) / 4 = 170g
    expect(cutOn[date]).toMatchObject({
      calories: 1700,
      protein: 150,
      carbs: (1700 * 0.4) / 4,
      fat: 65,
    });

    // With auto_update_macros_with_weigh_in OFF, Cut Goal Mode still updates % carbs
    // but keeps g/kg protein at the saved reference weight (2.0 * 70 = 140g)
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      goal_mode: 'cut',
      goal_mode_calculation_method: 'manual',
      activity_level: 'not_much',
      calorie_goal_adjustment_mode: 'dynamic',
      auto_update_macros_with_weigh_in: false,
      timezone: 'UTC',
    });

    const cutOff = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    expect(cutOff[date]).toMatchObject({
      calories: 1700,
      protein: 140,
      carbs: (1700 * 0.4) / 4,
      fat: 65,
    });
  });

  it('works with weekly Goal Mode and calorie cycling without shifting g/kg protein', async () => {
    vi.mocked(bmrService.calculateBmr).mockReturnValue(1800);
    // 2026-10-20 is Tuesday (index 2). training_rest pattern puts +15%/-15% etc.
    // With calorie_cycling_mode: 'custom', offsets[2] = 10 -> +10% on Tuesday, moved to carbs only.
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      goal_mode: 'weekly',
      goal_mode_weekly_change_kg: -0.5, // -550 kcal/day
      activity_level: 'not_much', // 1800 * 1.2 = 2160 -> 2160 - 550 = 1610 base
      calorie_goal_adjustment_mode: 'fixed',
      calorie_cycling_mode: 'custom',
      calorie_cycling_offsets: [0, 0, 10, 0, 0, 0, -10],
      auto_update_macros_with_weigh_in: true,
      timezone: 'UTC',
    });

    const cycled = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    // Protein remains 2.0 * 75 = 150g; cycling delta only adjusts carbs!
    expect(cycled[date]).toMatchObject({
      protein: 150,
      fat: 65,
    });
    expect(Number((cycled[date] as { carbs: number }).carbs)).toBeGreaterThan(
      (1610 * 0.4) / 4
    );
  });

  it('supports carbs_g_per_kg and fat_g_per_kg and uses macro_reference_weight_kg when adjust=false', async () => {
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      calories: 2200,
      protein: 150,
      carbs: 210,
      fat: 70,
      carbs_g_per_kg: 3.0,
      fat_g_per_kg: 1.0,
      macro_reference_weight_kg: 70,
      dietary_fiber: 0,
    });
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...CALORIE_RULE_DEFAULTS,
      auto_update_macros_with_weigh_in: true,
      calorie_goal_adjustment_mode: 'fixed',
      timezone: 'UTC',
    });

    const unadjusted = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      false
    );
    expect(unadjusted[date]).toMatchObject({
      protein: 150,
      carbs: 210,
      fat: 70,
    });

    const adjusted = await goalService.getUserGoalsForRange(
      'user-1',
      date,
      date,
      true,
      { includeCheckin: true }
    );
    expect(adjusted[date]).toMatchObject({
      protein: 150,
      carbs: 225, // 3.0 * 75
      fat: 75, // 1.0 * 75
    });
  });
});
