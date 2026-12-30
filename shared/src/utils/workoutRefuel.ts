import { ENERGY_DENSITY_KCAL_PER_KG } from '../constants/calorieConstants.ts';
import { calorieCyclingPattern } from './calorieCycling.ts';
import type { CalorieCyclingRules } from './calorieCycling.ts';
import {
  formatWeeklyGoalRate,
  getWeeklyGoalRateUnit,
  isAdaptiveEarnBackSuppressed,
  normalizeCalorieGoalAdjustmentMode,
} from './calorieCalculations.ts';

/**
 * Workout refuel: adds part of a day's logged workouts to an adaptive calorie
 * goal, as carbs. An adaptive target already holds the person's average
 * activity, so it stays the same on a run day and a rest day; this puts some
 * of the workout back on the day it was done. Only a part, because the average
 * already covers some of it and burn estimates run rough.
 *
 * 0 is off. Pure; the server adds the result to the day's goal, so no client
 * adds it again.
 */

export const DEFAULT_WORKOUT_REFUEL_PERCENTAGE = 50;
export const MAX_WORKOUT_REFUEL_PERCENTAGE = 100;
/** What the settings screens offer; any whole percentage up to the max is valid. */
export const WORKOUT_REFUEL_PRESETS = [25, 50, 75] as const;

/** The workout the settings screens use to show what the setting does. */
export const WORKOUT_REFUEL_EXAMPLE = {
  workoutKcal: 400,
  workoutsPerWeek: 3,
} as const;

export interface WorkoutRefuelRules extends CalorieCyclingRules {
  workout_refuel_percentage?: number | null;
}

export type WorkoutRefuelStatus =
  /** Applies to this day. */
  | 'active'
  /** Another setting already adds exercise back, or the goal is fixed. */
  | 'unavailable'
  /** Calorie cycling already gives training days more. */
  | 'paused_cycling';

export interface WorkoutRefuelDay {
  percentage: number;
  /** The day's logged workouts, without the device's all-day active calories. */
  workoutKcal: number;
  addedKcal: number;
}

/** Whether the setting can do anything with these calorie rules. */
export function workoutRefuelStatus(
  rules: WorkoutRefuelRules
): WorkoutRefuelStatus {
  const adaptive =
    normalizeCalorieGoalAdjustmentMode(rules.calorie_goal_adjustment_mode) ===
      'adaptive' ||
    isAdaptiveEarnBackSuppressed(
      rules.calorie_goal_adjustment_mode,
      rules.goal_mode_calculation_method,
      rules.adaptive_activity_separate
    );
  if (!adaptive) return 'unavailable';
  return calorieCyclingPattern(rules) ? 'paused_cycling' : 'active';
}

/** Whether refuel is switched on and applies, so the day's workouts matter. */
export function isWorkoutRefuelOn(rules: WorkoutRefuelRules): boolean {
  return (
    Number(rules.workout_refuel_percentage) > 0 &&
    workoutRefuelStatus(rules) === 'active'
  );
}

/** What the day's workouts add to its goal, or null when they add nothing. */
export function workoutRefuelForDay(
  rules: WorkoutRefuelRules,
  workoutCalories: number
): WorkoutRefuelDay | null {
  if (!isWorkoutRefuelOn(rules)) return null;
  const percentage = Math.min(
    MAX_WORKOUT_REFUEL_PERCENTAGE,
    Number(rules.workout_refuel_percentage)
  );
  const workoutKcal = Math.round(Number(workoutCalories) || 0);
  const addedKcal = Math.round((workoutKcal * percentage) / 100);
  if (addedKcal <= 0) return null;
  return { percentage, workoutKcal, addedKcal };
}

/** The kilograms a week that eating the refuel gives up in the example. */
export function workoutRefuelWeeklyKg(percentage: number): number {
  const { workoutKcal, workoutsPerWeek } = WORKOUT_REFUEL_EXAMPLE;
  return (
    (workoutKcal * (percentage / 100) * workoutsPerWeek) /
    ENERGY_DENSITY_KCAL_PER_KG
  );
}

/** The same amount in the person's weight unit; stones read as pounds. */
export function formatWorkoutRefuelWeekly(
  percentage: number,
  weightUnit?: string,
  locale?: string
): { amount: string; unit: 'kg' | 'lbs' } {
  const unit = getWeeklyGoalRateUnit(weightUnit) === 'kg' ? 'kg' : 'lbs';
  const { amount } = formatWeeklyGoalRate(
    workoutRefuelWeeklyKg(percentage),
    unit,
    locale
  );
  return { amount, unit };
}

/** The percentages to offer, with a saved one that is not a preset kept. */
export function workoutRefuelChoices(percentage: number): number[] {
  const choices: number[] = [...WORKOUT_REFUEL_PRESETS];
  if (percentage > 0 && !choices.includes(percentage)) choices.push(percentage);
  return choices.sort((a, b) => a - b);
}
