import { z } from 'zod';
import { daysBetween, isDayString } from '../../utils/timezone.ts';

/** Limits the server enforces and both apps show. */
export const MEAL_PLANNER_LIMITS = {
  /** Longest span one read, copy or fill covers. Any date can be planned. */
  maxRangeDays: 62,
  noteMaxLength: 200,
  maxQuantity: 99999,
} as const;

const day = z.string().refine(isDayString, { message: 'Expected YYYY-MM-DD' });
const quantity = z.number().positive().max(MEAL_PLANNER_LIMITS.maxQuantity);
const unit = z.string().trim().min(1).max(50);

export const MEAL_PLANNER_ENTRY_KINDS = ['meal', 'food', 'note'] as const;
export type MealPlannerEntryKind = (typeof MEAL_PLANNER_ENTRY_KINDS)[number];

/** Energy and macros of a planned line at its planned amount. */
export const plannedNutritionSchema = z.object({
  calories: z.number(),
  protein: z.number(),
  carbs: z.number(),
  fat: z.number(),
});
export type PlannedNutrition = z.infer<typeof plannedNutritionSchema>;

/** One line on the planner as the API returns it. */
export const mealPlannerEntrySchema = z.object({
  id: z.string(),
  plan_date: z.string(),
  meal_type_id: z.string(),
  kind: z.enum(MEAL_PLANNER_ENTRY_KINDS),
  meal_id: z.string().nullable(),
  food_id: z.string().nullable(),
  variant_id: z.string().nullable(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  note: z.string().nullable(),
  /** The meal's or food's name; null for a note or a deleted target. */
  name: z.string().nullable(),
  /** Null for a note, or when the meal or food is no longer visible. */
  nutrition: plannedNutritionSchema.nullable(),
  logged: z.boolean(),
  logged_food_entry_id: z.string().nullable(),
  logged_food_entry_meal_id: z.string().nullable(),
});
export type MealPlannerEntry = z.infer<typeof mealPlannerEntrySchema>;

export const mealPlannerRangeQuerySchema = z
  .object({ start: day, end: day })
  .refine((q) => q.start <= q.end, { message: 'start must not be after end' })
  .refine(
    (q) => rangeDays(q.start, q.end) <= MEAL_PLANNER_LIMITS.maxRangeDays,
    {
      message: `At most ${MEAL_PLANNER_LIMITS.maxRangeDays} days at a time`,
    }
  );
export type MealPlannerRangeQuery = z.infer<typeof mealPlannerRangeQuerySchema>;

export const mealPlannerResponseSchema = z.object({
  entries: z.array(mealPlannerEntrySchema),
});
export type MealPlannerResponse = z.infer<typeof mealPlannerResponseSchema>;

const placement = { plan_date: day, meal_type_id: z.string().uuid() };

/** A line to plan: a saved meal, a food at a serving, or a note. */
export const createMealPlannerEntryBodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('meal'),
    ...placement,
    meal_id: z.string().uuid(),
    /** In the meal's own unit; omitted plans one serving. */
    quantity: quantity.optional(),
    unit: unit.optional(),
  }),
  z.object({
    kind: z.literal('food'),
    ...placement,
    food_id: z.string().uuid(),
    variant_id: z.string().uuid(),
    quantity,
    unit,
  }),
  z.object({
    kind: z.literal('note'),
    ...placement,
    note: z.string().trim().min(1).max(MEAL_PLANNER_LIMITS.noteMaxLength),
  }),
]);
export type CreateMealPlannerEntryBody = z.infer<
  typeof createMealPlannerEntryBodySchema
>;

/** Moves a line or changes its amount or note; only fields sent change. */
export const updateMealPlannerEntryBodySchema = z
  .object({
    plan_date: day.optional(),
    meal_type_id: z.string().uuid().optional(),
    quantity: quantity.optional(),
    note: z
      .string()
      .trim()
      .min(1)
      .max(MEAL_PLANNER_LIMITS.noteMaxLength)
      .optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Nothing to change',
  });
export type UpdateMealPlannerEntryBody = z.infer<
  typeof updateMealPlannerEntryBodySchema
>;

/** Copies the lines of `days` days from `from_start` to `to_start`. */
export const copyMealPlannerBodySchema = z.object({
  from_start: day,
  to_start: day,
  days: z.number().int().min(1).max(MEAL_PLANNER_LIMITS.maxRangeDays),
});
export type CopyMealPlannerBody = z.infer<typeof copyMealPlannerBodySchema>;

/** Places a repeating plan's weekdays on each date from start to end. */
export const fillMealPlannerBodySchema = z
  .object({ template_id: z.string().uuid(), start: day, end: day })
  .refine((b) => b.start <= b.end, { message: 'start must not be after end' })
  .refine(
    (b) => rangeDays(b.start, b.end) <= MEAL_PLANNER_LIMITS.maxRangeDays,
    {
      message: `At most ${MEAL_PLANNER_LIMITS.maxRangeDays} days at a time`,
    }
  );
export type FillMealPlannerBody = z.infer<typeof fillMealPlannerBodySchema>;

export const mealPlannerDayBodySchema = z.object({ date: day });
export type MealPlannerDayBody = z.infer<typeof mealPlannerDayBodySchema>;

/** Adds the planned meals and foods of a date range to the shopping list. */
export const mealPlannerShoppingBodySchema = z
  .object({ start: day, end: day })
  .refine((b) => b.start <= b.end, { message: 'start must not be after end' })
  .refine(
    (b) => rangeDays(b.start, b.end) <= MEAL_PLANNER_LIMITS.maxRangeDays,
    {
      message: `At most ${MEAL_PLANNER_LIMITS.maxRangeDays} days at a time`,
    }
  );
export type MealPlannerShoppingBody = z.infer<
  typeof mealPlannerShoppingBodySchema
>;

export const MEAL_PLANNER_ERROR_CODES = [
  'ENTRY_NOT_FOUND',
  'TARGET_NOT_FOUND',
  'ALREADY_LOGGED',
  'PLAN_CHANGED',
  'NOTE_NOT_LOGGABLE',
  'TEMPLATE_NOT_FOUND',
] as const;
export type MealPlannerErrorCode = (typeof MEAL_PLANNER_ERROR_CODES)[number];

/** Days from start to end, counting both. */
const rangeDays = (start: string, end: string) =>
  isDayString(start) && isDayString(end) ? daysBetween(start, end) + 1 : 0;
