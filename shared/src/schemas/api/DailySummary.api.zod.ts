import { z } from 'zod';
import {
  FOOD_VARIANT_NUTRIENT_FIELDS,
  type FoodVariantNutrientField,
} from '../../constants/foodVariantNutrients.ts';
import { dailyGoalsResponseSchema } from './DailyGoals.api.zod.ts';
import { foodEntryResponseSchema } from './FoodEntries.api.zod.ts';
import { exerciseSessionResponseSchema } from './ExerciseEntries.api.zod.ts';
import { calorieRulesSchema } from '../database/UserCalorieRuleHistory.zod.ts';
import { LACTATION_ENERGY_STATUSES } from '../../utils/lactationEnergy.ts';

/**
 * Rough daily body-fat change from the day's deficit (#1992). Absent when the
 * server cannot make a meaningful estimate (no known burn or no logged food).
 */
export const fatLossEstimateSchema = z.object({
  /** Expenditure minus intake, kcal. Positive is a deficit, negative is a surplus. */
  deficitKcal: z.number(),
  /** Estimated body-fat change in grams. Positive is loss, negative is gain. */
  fatChangeGrams: z.number(),
  /** Energy density used, kcal per kg. */
  kcalPerKg: z.number(),
  /** True while the day is still in progress; the burn assumes the full day. */
  isPartialDay: z.boolean(),
});

export type FatLossEstimate = z.infer<typeof fatLossEstimateSchema>;

/**
 * Maintenance for the day (#3933): the whole day's expected burn, so what's
 * left to maintenance can sit next to what's left to target.
 */
export const maintenanceSchema = z.object({
  /** The whole day's expected burn, kcal. */
  calories: z.number(),
  /** Maintenance minus what's eaten, kcal. Negative once past it. */
  remaining: z.number(),
  /** The settled Adaptive TDEE, or the day's own burn estimate. */
  source: z.enum(['adaptive', 'day_estimate']),
  /** True while the day is still in progress. */
  isPartialDay: z.boolean(),
});

export type Maintenance = z.infer<typeof maintenanceSchema>;

/**
 * How Device Projection estimated a day still in progress (#3933): the whole
 * day's resting burn, plus workouts, plus everyday activity so far or the
 * person's usual amount, whichever is larger. Absent for a finished day, which
 * uses what was actually burned.
 */
export const dayInProgressBurnSchema = z.object({
  /** Resting burn for the whole day, kcal. */
  resting: z.number(),
  /** The device's own resting figure scaled to the whole day, or BMR. */
  restingSource: z.enum(['device', 'bmr']),
  /** Logged workouts counted so far, kcal. */
  workouts: z.number(),
  /** Everyday activity recorded so far, outside workouts, kcal. */
  activity: z.number(),
  /** The everyday activity a day usually has, kcal. */
  usualActivity: z.number(),
  /** The person's own recent days, or their activity level. */
  usualActivitySource: z.enum(['history', 'activity_level']),
  /** What the device has counted so far, when it is above the estimate. */
  deviceSoFar: z.number().optional(),
});

export type DayInProgressBurn = z.infer<typeof dayInProgressBurnSchema>;

export const calorieBalanceSchema = z.object({
  eaten: z.number(),
  burned: z.number(),
  remaining: z.number(),
  goal: z.number(),
  net: z.number(),
  /** Percentage eaten of the effective food budget (eaten + remaining). Can exceed 100. */
  progress: z.number(),
  bmr: z.number(),
  bmrSource: z.enum(['formula', 'measured']).optional(),
  exerciseSource: z.enum(['logged', 'active', 'steps', 'none']),
  tdeeProjection: z
    .object({
      projectedBurn: z.number(),
      baselineBurn: z.number(),
      adjustment: z.number(),
      targetCalories: z.number().optional(),
      source: z.enum(['health_connect_total', 'active_plus_bmr']).optional(),
      dayInProgress: dayInProgressBurnSchema.optional(),
    })
    .nullable(),
  fatLossEstimate: fatLossEstimateSchema.optional(),
  maintenance: maintenanceSchema.optional(),
});

export type CalorieBalance = z.infer<typeof calorieBalanceSchema>;

/**
 * One day of `GET /api/daily-summary/range`.
 *
 * Built by extending `calorieBalanceSchema` rather than restating its fields, so the
 * ranged row can never drift from the single-day one. That drift is exactly what issue
 * #2094 was: the Reports page carried its own idea of a day's calorie balance, and it
 * disagreed with the Diary's on three separate inputs.
 */
export const dailyCalorieBalanceRowSchema = calorieBalanceSchema.extend({
  /** Calendar day, not an instant. `z.iso.date()` also rejects impossible dates. */
  date: z.iso.date(),
  /** Background step kcal that fed this day. 0 when checkin access is not permitted. */
  stepCalories: z.number(),
});

export type DailyCalorieBalanceRow = z.infer<
  typeof dailyCalorieBalanceRowSchema
>;

export const dailySummaryRangeResponseSchema = z.object({
  days: z.array(dailyCalorieBalanceRowSchema),
});

export type DailySummaryRangeResponse = z.infer<
  typeof dailySummaryRangeResponseSchema
>;

export const adjustedGoalsSchema = z.object({
  calories: z.number(),
  protein: z.number(),
  carbs: z.number(),
  fat: z.number(),
  // Present when exercise water loss raised the day's water goal. Omitted
  // when the base goal is already the one to show.
  water_goal_ml: z.number().optional(),
});

export type AdjustedGoals = z.infer<typeof adjustedGoalsSchema>;

/**
 * What logged supplement doses contributed to the day, already scaled by each entry's
 * dose snapshot. Folded into `calorieBalance.eaten`, and returned separately so the Diary
 * can account for it on screen rather than showing a total the food rows cannot explain.
 * Always present; zeros on a day with no supplements.
 *
 * Keyed off `FOOD_VARIANT_NUTRIENT_FIELDS` rather than listing fields, because this arm has
 * to stay the same width as two things that already use that list: the columns
 * `reportRepository` sums for the range query, and the fixed fields the Diary's
 * `NutritionSummaryCard` can render. It carried only the five macro fields until #2145,
 * which is exactly how a supplement's calcium could reach Reports and not the Diary.
 *
 * `caffeine_mg` also carries the day's standalone synced caffeine (Apple Health samples
 * kept out of `foodEntries`), so that diary rows plus these totals stay the day's intake.
 *
 * `custom_nutrients` is the other half of that fix and the larger one. Only six of the
 * micronutrient catalog's entries map to a fixed column (calcium, iron, potassium, sodium,
 * vitamin_a, vitamin_c); magnesium, vitamin D, vitamin K, zinc and the B vitamins are all
 * user-defined nutrients living in the snapshot's `custom_nutrients` object. Widening the
 * fixed fields alone closes the calcium the #2145 reporter happened to log and leaves the
 * typical multivitamin still understated.
 */
const supplementTotalsShape = Object.fromEntries(
  FOOD_VARIANT_NUTRIENT_FIELDS.map((field) => [field, z.number()])
) as Record<FoodVariantNutrientField, z.ZodNumber>;

export const supplementTotalsSchema = z.object({
  ...supplementTotalsShape,
  custom_nutrients: z.record(z.string(), z.number()),
});

export type SupplementTotals = z.infer<typeof supplementTotalsSchema>;

// Breakdown of waterIntake's components (#1557, #1629): water_ml is the
// combined total (same value as waterIntake); manual_ml/ledger_ml/food_ml
// let a client explain the number rather than just showing it. Optional
// because a caller that skips checkin data (includeCheckin=false) gets no
// water data at all, not a misleading all-zero breakdown.
export const waterIntakeBreakdownSchema = z.object({
  water_ml: z.number(),
  manual_ml: z.number(),
  ledger_ml: z.number(),
  food_ml: z.number(),
});

export type WaterIntakeBreakdown = z.infer<typeof waterIntakeBreakdownSchema>;

/**
 * What the day's calorie target and BMR were worked out from: the calorie
 * settings in force on that day (#1795) and the measurements on or before it,
 * with the server's defaults applied. The Diary explains a day with these, so
 * a past day is not explained with today's settings or today's weight.
 */
export const calorieInputsSchema = z.object({
  /** With `CALORIE_RULE_DEFAULTS` applied, as the server calculated. */
  rules: calorieRulesSchema.required(),
  age: z.number(),
  gender: z.string(),
  weightKg: z.number(),
  heightCm: z.number(),
  bodyFatPercentage: z.number().nullable(),
  waistCm: z.number().nullable(),
  neckCm: z.number().nullable(),
  hipsCm: z.number().nullable(),
});

export type CalorieInputs = z.infer<typeof calorieInputsSchema>;

/**
 * Calorie cycling on this day (#2327). `baseTarget` is the day's target before
 * cycling and `target` the cycled one (equal to `calorieBalance.goal` when
 * active); `floor` is the safety floor the cycling respected. Optional, so
 * older clients ignore it.
 */
export const calorieCyclingDaySchema = z.object({
  status: z.enum(['off', 'active', 'paused_earn_back', 'paused_weekly_plan']),
  baseTarget: z.number(),
  target: z.number(),
  delta: z.number(),
  dayType: z.enum(['high', 'low', 'even']),
  floor: z.number().nullable(),
  clampedToFloor: z.boolean(),
});

export type CalorieCyclingDay = z.infer<typeof calorieCyclingDaySchema>;

/**
 * The weekly calorie budget on this day, when the person has it switched on
 * for that day. `baseTarget` is the day's target before the budget moved it
 * (after cycling and weekly plans) and `target` the moved one (equal to
 * `calorieBalance.goal`). `eatenSoFar` and `allowanceSoFar` cover the
 * completed days counted so far this week; add the day's own eaten calories
 * to show what the week has used. Optional, so older clients ignore it. The
 * maths is `weeklyBudgetDayTarget` in `utils/weeklyCalorieBudget.ts`.
 */
export const weeklyCalorieBudgetDaySchema = z.object({
  weekStart: z.string(),
  weekEnd: z.string(),
  daysLeft: z.number().int(),
  baseTarget: z.number(),
  target: z.number(),
  shift: z.number(),
  uncappedShift: z.number(),
  limitedBy: z.enum(['none', 'cap', 'floor']),
  maxShift: z.number(),
  maxShiftPercent: z.number(),
  floor: z.number().nullable(),
  carryover: z.number(),
  allowanceSoFar: z.number(),
  eatenSoFar: z.number(),
  countedDays: z.number().int(),
  unloggedDays: z.number().int(),
  /**
   * Calories of the days before this one that `eatenSoFar` leaves out: days
   * not logged (taken as eaten to their allowance) and a day still open (today,
   * when a later day is shown). Counts toward what the week has used.
   */
  openEaten: z.number().optional(),
  weekBudget: z.number(),
  /** The days left are planned at different targets (calorie cycling). */
  followsCycling: z.boolean(),
});

export type WeeklyCalorieBudgetDay = z.infer<
  typeof weeklyCalorieBudgetDaySchema
>;

export const dailySummaryResponseSchema = z.object({
  goals: dailyGoalsResponseSchema,
  foodEntries: z.array(foodEntryResponseSchema),
  exerciseSessions: z.array(exerciseSessionResponseSchema),
  waterIntake: z.number(),
  waterIntakeBreakdown: waterIntakeBreakdownSchema.nullable().optional(),
  stepCalories: z.number(),
  calorieBalance: calorieBalanceSchema,
  calorieInputs: calorieInputsSchema,
  adjustedGoals: adjustedGoalsSchema.nullable(),
  calorieCycling: calorieCyclingDaySchema.optional(),
  weeklyCalorieBudget: weeklyCalorieBudgetDaySchema.optional(),
  // Extra calories while breastfeeding (#1929), when the setting is on. Never
  // carries the baby's birth date.
  breastfeeding: z
    .object({
      status: z.enum(LACTATION_ENERGY_STATUSES),
      calculatedKcal: z.number(),
      addedKcal: z.number(),
      source: z.enum(['calculated', 'override']).nullable(),
      stage: z.enum(['months0to6', 'months6to12', 'over12']).nullable(),
    })
    .optional(),
  // Grams of each macro goal that came from exercise (#1955), omitted when
  // there are none. Optional, so older clients ignore it.
  exerciseMacroAdded: z
    .object({ protein: z.number(), carbs: z.number(), fat: z.number() })
    .optional(),
  // What the day's workouts added to an adaptive goal (Workout refuel), already
  // in the goal. Omitted when nothing was added.
  workoutRefuel: z
    .object({
      percentage: z.number(),
      workoutKcal: z.number(),
      addedKcal: z.number(),
    })
    .optional(),
  supplementTotals: supplementTotalsSchema,
});

export type DailySummaryResponse = z.infer<typeof dailySummaryResponseSchema>;

/** Zeros, for a day with no supplements or a server too old to report them. */
export const EMPTY_SUPPLEMENT_TOTALS: SupplementTotals = {
  ...(Object.fromEntries(
    FOOD_VARIANT_NUTRIENT_FIELDS.map((field) => [field, 0])
  ) as Record<FoodVariantNutrientField, number>),
  custom_nutrients: {},
};

/**
 * Custom-nutrient values arrive as free-form JSON keys rather than typed columns, so
 * unlike the fixed fields there is nothing behind them guaranteeing a number. The server
 * aggregates them through `sf_try_numeric`, which yields NULL for a value it cannot parse,
 * and a key whose every contribution is NULL sums to NULL and reaches the client as JSON
 * null. Coercing here keeps that out of `food + supplement` arithmetic downstream.
 */
const resolveCustomNutrients = (
  custom: Record<string, number> | null | undefined
): Record<string, number> => {
  if (!custom) return {};
  return Object.fromEntries(
    Object.entries(custom).map(([name, value]) => [name, Number(value) || 0])
  );
};

/**
 * Normalises a possibly-absent or partial supplement arm so callers can add it
 * unconditionally.
 *
 * Absent has two causes worth keeping distinct in the mind but not in the code: a day on
 * which nothing was logged, and a client talking to a server that predates supplement
 * totals. Both mean "add nothing", and neither should make a client branch.
 *
 * PARTIAL is a third case and the reason this merges rather than returning the argument
 * unchanged. A server older than #2145 answers with only the five macro fields, so a
 * caller adding `food[key] + supplements[key]` across all seventeen would land on
 * `number + undefined` and write NaN into twelve of them. Filling the gaps with zeros
 * makes an old server read as "contributed nothing to those twelve", which is the honest
 * reading: it did not report them because it could not.
 *
 * Shared because web and mobile each derive their own day totals. That duplication is why
 * supplement energy reached the mobile calorie ring, which comes from the server, while the
 * macro pills beside it kept counting food alone.
 *
 * Always builds a fresh object, including a fresh `custom_nutrients`. Handing back the
 * shared `EMPTY_SUPPLEMENT_TOTALS` for the absent case would let one caller that folds
 * into the returned map poison the constant for every later caller in the process.
 */
export const resolveSupplementTotals = (
  totals: Partial<SupplementTotals> | null | undefined
): SupplementTotals => ({
  ...(Object.fromEntries(
    FOOD_VARIANT_NUTRIENT_FIELDS.map((field) => [field, totals?.[field] ?? 0])
  ) as Record<FoodVariantNutrientField, number>),
  custom_nutrients: resolveCustomNutrients(totals?.custom_nutrients),
});

/**
 * Adds a day's supplement custom nutrients onto the food-derived totals for the same day.
 *
 * Shared for the same reason `resolveSupplementTotals` is: web builds its day totals in
 * `addSupplementTotals` and mobile builds its own in `useDailySummary`, and when those two
 * disagree the user sees one magnesium figure on the Diary and a different one in the
 * nutrition details beneath it.
 *
 * Keys are user-defined nutrient names, so food and supplements can name the same nutrient
 * and both contributions belong in one row. Nothing is dropped for having no food side:
 * a nutrient only a supplement carries is still a nutrient the user consumed.
 */
export const addSupplementCustomNutrients = (
  foodTotals: Record<string, number> | null | undefined,
  totals: Partial<SupplementTotals> | null | undefined
): Record<string, number> => {
  const combined: Record<string, number> = { ...(foodTotals ?? {}) };
  const supplements = resolveSupplementTotals(totals).custom_nutrients;
  for (const [name, value] of Object.entries(supplements)) {
    combined[name] = (Number(combined[name]) || 0) + value;
  }
  return combined;
};

/**
 * Whether the day's supplements contributed any nutrition at all.
 *
 * For the surfaces that decide whether there is anything to show. They were written when
 * food entries were the only source of nutrition, so they ask whether any exist; on a day
 * with a logged supplement and no meal, that reads as an empty day sitting under a calorie
 * figure that is not zero. A dose the user logged is not nothing.
 *
 * The two arms are asked separately rather than over `Object.values`, which would compare
 * the `custom_nutrients` object itself against 0 and always get false. A magnesium-only
 * supplement day would then still present as empty, and magnesium is a custom nutrient for
 * every user: it has no fixed column.
 */
export const hasSupplementNutrition = (
  totals: Partial<SupplementTotals> | null | undefined
): boolean => {
  const resolved = resolveSupplementTotals(totals);
  return (
    FOOD_VARIANT_NUTRIENT_FIELDS.some((field) => (resolved[field] ?? 0) > 0) ||
    Object.values(resolved.custom_nutrients).some((value) => value > 0)
  );
};
