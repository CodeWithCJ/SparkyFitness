import type {
  CreateMealPlannerEntryBody,
  MealPlannerEntry,
  PlannedNutrition,
} from '../schemas/api/MealPlanner.api.zod.ts';
import { addDays, dayOfWeek, daysBetween } from './timezone.ts';

/** A repeating plan's line for one weekday (0 = Sunday). */
export interface RepeatingPlanLine {
  day_of_week: number;
  meal_type_id: string;
  item_type: 'meal' | 'food';
  meal_id: string | null;
  food_id: string | null;
  variant_id: string | null;
  quantity: number | null;
  unit: string | null;
}

/**
 * The dated lines a repeating plan gives from `start` to `end`: each date
 * gets the lines planned for its weekday.
 */
export function linesFromRepeatingPlan(
  lines: readonly RepeatingPlanLine[],
  start: string,
  end: string
): CreateMealPlannerEntryBody[] {
  const out: CreateMealPlannerEntryBody[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const weekday = dayOfWeek(date);
    for (const line of lines) {
      if (line.day_of_week !== weekday) continue;
      if (line.item_type === 'meal' && line.meal_id) {
        out.push({
          kind: 'meal',
          plan_date: date,
          meal_type_id: line.meal_type_id,
          meal_id: line.meal_id,
          ...(line.quantity != null && line.unit
            ? { quantity: line.quantity, unit: line.unit }
            : {}),
        });
      } else if (
        line.item_type === 'food' &&
        line.food_id &&
        line.variant_id &&
        line.quantity != null &&
        line.unit
      ) {
        out.push({
          kind: 'food',
          plan_date: date,
          meal_type_id: line.meal_type_id,
          food_id: line.food_id,
          variant_id: line.variant_id,
          quantity: line.quantity,
          unit: line.unit,
        });
      }
    }
  }
  return out;
}

/**
 * Planned lines copied from one span to another: each keeps its meal type
 * and moves by the distance between the two start days. Logged state is not
 * copied, so the copies are plans again.
 */
export function copiedPlannerLines(
  entries: readonly MealPlannerEntry[],
  fromStart: string,
  toStart: string
): CreateMealPlannerEntryBody[] {
  const shift = daysBetween(fromStart, toStart);
  const out: CreateMealPlannerEntryBody[] = [];
  for (const entry of entries) {
    const placement = {
      plan_date: addDays(entry.plan_date, shift),
      meal_type_id: entry.meal_type_id,
    };
    if (entry.kind === 'note' && entry.note) {
      out.push({ kind: 'note', ...placement, note: entry.note });
    } else if (entry.kind === 'meal' && entry.meal_id) {
      out.push({
        kind: 'meal',
        ...placement,
        meal_id: entry.meal_id,
        ...(entry.quantity != null && entry.unit
          ? { quantity: entry.quantity, unit: entry.unit }
          : {}),
      });
    } else if (
      entry.kind === 'food' &&
      entry.food_id &&
      entry.variant_id &&
      entry.quantity != null &&
      entry.unit
    ) {
      out.push({
        kind: 'food',
        ...placement,
        food_id: entry.food_id,
        variant_id: entry.variant_id,
        quantity: entry.quantity,
        unit: entry.unit,
      });
    }
  }
  return out;
}

/** The planned energy and macros of each date, summing the lines that have them. */
export function plannedNutritionByDay(
  entries: readonly MealPlannerEntry[]
): Map<string, PlannedNutrition> {
  const totals = new Map<string, PlannedNutrition>();
  for (const entry of entries) {
    if (!entry.nutrition) continue;
    const day = totals.get(entry.plan_date) ?? {
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
    };
    day.calories += entry.nutrition.calories;
    day.protein += entry.nutrition.protein;
    day.carbs += entry.nutrition.carbs;
    day.fat += entry.nutrition.fat;
    totals.set(entry.plan_date, day);
  }
  return totals;
}

/** Each date from start to end, counting both. */
export function plannerDays(start: string, end: string): string[] {
  const days: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) days.push(date);
  return days;
}
