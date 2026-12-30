import { tool } from 'ai';
import { z } from 'zod';
import {
  toDisplayCarbs,
  todayInZone,
  type CarbDisplayBasis,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import dashboardService from '../../services/DashboardService.js';
import goalService from '../../services/goalService.js';
import nutrientGoalPreferenceService from '../../services/nutrientGoalPreferenceService.js';
import preferenceService from '../../services/preferenceService.js';
import reportRepository from '../../models/reportRepository.js';
import { ERRORS, formatZodError } from './errors.js';
import { canReadGoals } from './goalAccess.js';
import { formatJsonResult } from './formatting.js';
import { optionalDateSchema, withDayNote } from './schemas/common.js';
import { normalizeDayKeywords } from './dates.js';

const dayStatusSchema = z
  .object({
    date: optionalDateSchema.describe(
      withDayNote('YYYY-MM-DD, today, yesterday or tomorrow. Defaults to today')
    ),
  })
  .strict();

// Output key -> [daily totals column, goals column].
const MACROS = {
  protein: ['protein', 'protein'],
  carbs: ['carbs', 'carbs'],
  fat: ['fat', 'fat'],
  fiber: ['fiber', 'dietary_fiber'],
} as const;

interface DashboardStatsView {
  eaten?: unknown;
  burned?: unknown;
  remaining?: unknown;
  goal?: unknown;
  net?: unknown;
  progress?: unknown;
  steps?: unknown;
  stepCalories?: unknown;
  bmr?: unknown;
}

const MEAL_FIELDS = ['calories', 'protein', 'carbs', 'fat', 'fiber'] as const;

interface GoalTypeView {
  goalType?: string;
  targetMin?: number;
  targetMax?: number;
  isDefault?: boolean;
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

const roundOrNull = (value: unknown) => {
  const parsed = num(value);
  return parsed === null ? null : Math.round(parsed);
};

// A goal of 0 is how an unset macro goal is stored; report it as no goal
// rather than "over by everything eaten".
const goalOrNull = (value: unknown) => {
  const parsed = num(value);
  return parsed !== null && parsed > 0 ? parsed : null;
};

function mealRow(
  meal_type: string,
  entries: number,
  values: Record<string, number>,
  carbBasis: CarbDisplayBasis = 'total'
) {
  return {
    meal_type,
    entries,
    calories: Math.round(values.calories),
    protein: round1(values.protein),
    carbs: round1(toDisplayCarbs(values.carbs, values.fiber, carbBasis)),
    fat: round1(values.fat),
    fiber: round1(values.fiber),
  };
}

function direction(type: GoalTypeView | undefined) {
  if (!type?.goalType) return undefined;
  if (type.goalType === 'target') {
    return {
      direction: 'target',
      target_min: type.targetMin ?? null,
      target_max: type.targetMax ?? null,
    };
  }
  return type.isDefault
    ? { direction: type.goalType, direction_is_default: true }
    : { direction: type.goalType };
}

// How the day stands against a calorie direction the user chose. Without a
// choice there is nothing to judge: the built-in default is no real floor.
function calorieStatus(
  stats: DashboardStatsView,
  type: GoalTypeView | undefined
): string | undefined {
  if (!type?.goalType || type.isDefault) return undefined;
  const eaten = roundOrNull(stats.eaten) ?? 0;
  const goal = roundOrNull(stats.goal);
  const remaining = roundOrNull(stats.remaining);
  if (type.goalType === 'target') {
    const min = roundOrNull(type.targetMin);
    const max = roundOrNull(type.targetMax);
    if (min === null || max === null) return undefined;
    if (eaten > max) return `${eaten - max} kcal above the target range`;
    if (eaten < min) return `${min - eaten} kcal below the target range`;
    return `within the target range, ${max - eaten} kcal to its upper end`;
  }
  if (type.goalType === 'minimum') {
    if (goal === null) return undefined;
    return eaten >= goal
      ? `minimum reached (+${eaten - goal} kcal)`
      : `${goal - eaten} kcal short of the minimum`;
  }
  // A limit is judged on remaining, the number the app shows, so burned
  // calories count the way the user's settings say.
  if (remaining === null) return undefined;
  return remaining >= 0
    ? `${remaining} kcal left under the limit`
    : `over the limit by ${-remaining} kcal`;
}

export function buildDayStatusTools(userId: string, tz: string) {
  return {
    sparky_get_day_status: tool({
      description:
        "One-call status for a day: calories (kcal) and macros (g: protein, carbs, fat, fiber) consumed, goal and remaining, calories burned and net, progress_percent, steps with their calories, bmr, each goal's direction (minimum, maximum or target range; direction_is_default means the user never chose one, so do not treat it as a floor or limit; status judges a calorie direction they did choose), and per-meal subtotals. Calories match the dashboard: remaining already accounts for burned calories the way the user's settings count them. Macro remaining is goal minus consumed; negative means over the goal. Taken supplements are listed as their own by_meal row. A goal of null means none is set. Read-only. Defaults to today in the user's timezone.",
      inputSchema: dayStatusSchema,
      execute: async (rawArgs) => {
        const parsed = dayStatusSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const date = parsed.data.date ?? todayInZone(tz);
        try {
          if (!(await canReadGoals(userId))) return ERRORS.NOT_ALLOWED();
          const [stats, totalsRows, goals, goalTypes, meals, prefs] =
            await Promise.all([
              dashboardService.getDashboardStats(
                userId,
                date
              ) as unknown as Promise<DashboardStatsView>,
              reportRepository.getDailyNutritionTotalsRange(userId, date, date),
              goalService.getUserGoals(
                userId,
                date,
                undefined,
                true
              ) as Promise<Record<string, unknown>>,
              nutrientGoalPreferenceService.getEffectiveGoalTypes(userId, {
                markDefaults: true,
              }) as Promise<Record<string, GoalTypeView>>,
              reportRepository.getMealNutritionTotals(userId, date),
              preferenceService
                .getUserPreferences(userId, userId)
                .catch(() => null),
            ]);
          const carbBasis: CarbDisplayBasis =
            prefs?.carb_display_basis === 'excluding_fiber' ||
            prefs?.show_net_carbs === true
              ? 'excluding_fiber'
              : 'total';
          const totals = (totalsRows[0] ?? {}) as Record<string, unknown>;

          const calories: Record<string, unknown> = {
            consumed: roundOrNull(stats?.eaten) ?? 0,
            goal: roundOrNull(stats?.goal),
            remaining: roundOrNull(stats?.remaining),
            burned: roundOrNull(stats?.burned) ?? 0,
            net: roundOrNull(stats?.net),
            progress_percent: roundOrNull(stats?.progress),
            ...direction(goalTypes?.calories),
          };
          const status = calorieStatus(stats ?? {}, goalTypes?.calories);
          if (status) calories.status = status;

          const nutrition: Record<string, unknown> = { calories };
          for (const [key, [totalsCol, goalCol]] of Object.entries(MACROS)) {
            const rawConsumed = num(totals[totalsCol]) ?? 0;
            const consumed = round1(
              key === 'carbs'
                ? toDisplayCarbs(rawConsumed, num(totals.fiber) ?? 0, carbBasis)
                : rawConsumed
            );
            const rawGoal = goalOrNull(goals?.[goalCol]);
            const goal =
              rawGoal !== null && key === 'carbs'
                ? toDisplayCarbs(
                    rawGoal,
                    num(goals?.dietary_fiber) ?? 0,
                    carbBasis
                  )
                : rawGoal;
            nutrition[key] = {
              consumed,
              goal: goal === null ? null : round1(goal),
              remaining: goal === null ? null : round1(goal - consumed),
              ...direction(goalTypes?.[goalCol]),
            };
          }

          const byMeal = meals.map((row: Record<string, unknown>) =>
            mealRow(
              typeof row.meal_type === 'string' ? row.meal_type : 'Unassigned',
              Number(row.entries) || 0,
              Object.fromEntries(
                MEAL_FIELDS.map((field) => [field, num(row[field]) ?? 0])
              ),
              carbBasis
            )
          );
          // The day totals add taken supplements; the meals do not. Show the
          // difference as its own row so the meals add up to the day.
          const supplements = Object.fromEntries(
            MEAL_FIELDS.map((field) => [
              field,
              (num(totals[field]) ?? 0) -
                meals.reduce(
                  (sum: number, row: Record<string, unknown>) =>
                    sum + (num(row[field]) ?? 0),
                  0
                ),
            ])
          );
          const supplementRow = mealRow(
            'Supplements',
            0,
            Object.fromEntries(
              MEAL_FIELDS.map((field) => [
                field,
                Math.max(0, supplements[field]),
              ])
            ),
            carbBasis
          );
          // Judged after rounding, so 0.4 g of fiber still shows.
          if (MEAL_FIELDS.some((field) => supplementRow[field] > 0)) {
            byMeal.push(supplementRow);
          }

          return formatJsonResult({
            date,
            timezone: tz,
            carb_display_basis: carbBasis,
            nutrition,
            by_meal: byMeal,
            activity: {
              steps: roundOrNull(stats?.steps),
              step_calories: roundOrNull(stats?.stepCalories),
              bmr: roundOrNull(stats?.bmr),
            },
          });
        } catch (error) {
          log('error', '[Day Status Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
