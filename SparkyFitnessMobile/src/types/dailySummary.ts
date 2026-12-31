import type {
  ExerciseSessionResponse,
  CalorieBalance,
  CalorieCyclingDay,
  LactationEnergy,
  WorkoutRefuelDay,
  MacroGrams,
  SupplementTotals,
  WeeklyCalorieBudgetDay,
} from '@workspace/shared';
import type { FoodEntry } from './foodEntries';
import type { DailyGoals } from './goals';

export interface MacroSummary {
  consumed: number;
  goal: number;
}

export interface DailySummary {
  date: string;
  calorieGoal: number;
  /** How calorie cycling (#2327) set this day's goal; absent when off. */
  calorieCycling?: CalorieCyclingDay;
  /** The weekly calorie budget on this day; absent when off or on older servers. */
  weeklyCalorieBudget?: WeeklyCalorieBudgetDay;
  /** Extra calories while breastfeeding (#1929); absent when off. */
  breastfeeding?: LactationEnergy;
  /** Macro grams that came from exercise (#1955); absent when none. */
  exerciseMacroAdded?: MacroGrams;
  /** What the day's workouts added to an adaptive goal; absent when nothing. */
  workoutRefuel?: WorkoutRefuelDay;
  caloriesConsumed: number;
  caloriesBurned: number;
  activeCalories: number; // From "Active Calories" exercises (watch/tracker)
  otherExerciseCalories: number; // From all other exercises
  netCalories: number; // consumed - burned
  remainingCalories: number; // goal - net
  protein: MacroSummary;
  carbs: MacroSummary;
  fat: MacroSummary;
  fiber: MacroSummary;
  stepCalories: number; // Server-computed step calories using stride formula
  exerciseMinutes: number;
  exerciseMinutesGoal: number;
  exerciseCaloriesGoal: number;
  /** The user's daily steps goal; 0 when none is set. */
  stepsGoal: number;
  waterConsumed: number;
  waterGoal: number;
  /**
   * The portion of `waterConsumed` folded in from logged food's water content
   * (#1557, #1629) -- 0 when the user hasn't opted in to add_food_water_to_intake,
   * or on a server that predates the breakdown.
   */
  waterFromFood: number;
  /**
   * The portion of `waterConsumed` logged by hand, which is all a "remove a
   * drink" can take off; null on a server that predates the breakdown.
   */
  waterManual: number | null;
  foodEntries: FoodEntry[];
  /**
   * The day's supplement contribution, already folded into the macro and calorie figures
   * above. Kept separately because "was any of this from a supplement" is a question the
   * surfaces that gate on foodEntries have to be able to ask: a supplement-only day has
   * nutrition and no food rows.
   */
  supplementTotals: SupplementTotals;
  exerciseEntries: ExerciseSessionResponse[];
  calorieBalance: CalorieBalance;
  goals: DailyGoals;
  /** Pre-aggregated custom nutrient totals for the day (name → consumed value). */
  customNutrientTotals: Record<string, number>;
  /** Per-custom-nutrient goals (name → goal value); empty when none are set. */
  customNutrientGoals: Record<string, number>;
}
