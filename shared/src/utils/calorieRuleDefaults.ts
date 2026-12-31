import {
  CALORIE_CYCLING_DEFAULT_OFFSETS,
  DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  WEEKLY_CALORIE_BUDGET_DEFAULT_SHIFT_PERCENT,
} from '../constants/calorieConstants.ts';
import { DEFAULT_EXERCISE_MACRO_SPLIT } from './exerciseMacroSplit.ts';
import { DEFAULT_CALORIE_BURN_DEDUP_MODE } from './calorieBurnDeduplication.ts';
import type { CalorieRules } from '../schemas/database/UserCalorieRuleHistory.zod.ts';

/** Settings whose "not set" is a real value (no date, no own number). */
type NullableCalorieRuleField =
  'breastfeeding_baby_birth_date' | 'breastfeeding_kcal_override';

export type ResolvedCalorieRules = {
  [K in keyof CalorieRules]-?: K extends NullableCalorieRuleField
    ? Exclude<CalorieRules[K], undefined>
    : NonNullable<CalorieRules[K]>;
};

/** What the calorie maths uses for a setting that is not set. */
export const CALORIE_RULE_DEFAULTS: ResolvedCalorieRules = {
  goal_mode: 'maintain',
  goal_mode_calculation_method: 'manual',
  goal_mode_custom_percentage: 0,
  goal_mode_weekly_change_kg: 0,
  calorie_goal_adjustment_mode: 'dynamic',
  exercise_calorie_percentage: 100,
  tdee_allow_negative_adjustment: false,
  calorie_safety_floor_mode: 'standard',
  calorie_safety_floor_value: DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  adaptive_activity_separate: false,
  bmr_algorithm: 'Mifflin-St Jeor',
  activity_level: 'not_much',
  use_external_bmr: false,
  include_bmr_in_net_calories: false,
  adjust_macros_with_exercise: false,
  auto_update_macros_with_weigh_in: false,
  calorie_cycling_mode: 'off',
  calorie_cycling_offsets: [...CALORIE_CYCLING_DEFAULT_OFFSETS],
  weekly_calorie_budget_enabled: false,
  weekly_calorie_budget_max_shift_percent:
    WEEKLY_CALORIE_BUDGET_DEFAULT_SHIFT_PERCENT,
  first_day_of_week: 0,
  exercise_macro_split_mode: 'goal',
  exercise_macro_split: [...DEFAULT_EXERCISE_MACRO_SPLIT],
  breastfeeding_mode: 'off',
  breastfeeding_baby_birth_date: null,
  breastfeeding_kcal_override: null,
  calorie_burn_dedup_mode: DEFAULT_CALORIE_BURN_DEDUP_MODE,
  workout_refuel_percentage: 0,
};

/** The calorie settings of `preferences`, with the defaults for unset ones. */
export function withCalorieRuleDefaults(
  preferences: Partial<Record<keyof CalorieRules, unknown>> | null | undefined
): ResolvedCalorieRules {
  const resolved: Record<string, unknown> = { ...CALORIE_RULE_DEFAULTS };
  for (const field of Object.keys(CALORIE_RULE_DEFAULTS)) {
    const value = preferences?.[field as keyof CalorieRules];
    if (value !== null && value !== undefined) resolved[field] = value;
  }
  return resolved as ResolvedCalorieRules;
}
