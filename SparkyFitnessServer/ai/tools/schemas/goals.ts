import { z } from 'zod';
import {
  blankAsUndefined,
  dateSchema,
  goalNumber,
  withDayNote,
} from './common.js';

const customNutrients = () =>
  z.preprocess(
    (v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).filter(
              ([, x]) => blankAsUndefined(x) !== undefined
            )
          )
        : blankAsUndefined(v),
    z.record(z.string(), z.coerce.number()).optional()
  );
// Per nutrient: 'minimum' (reach at least), 'maximum' (stay under), 'default'
// (forget the user's choice), or a target band. Keys are the goal field names
// (calories, protein, dietary_fiber, caffeine_mg, ...) or a custom nutrient name.
// Required band ends: blanks, null and booleans are refused, not read as 0.
const bandNumber = () =>
  z.preprocess((v) => {
    const value = blankAsUndefined(v);
    return value === undefined ||
      typeof value === 'boolean' ||
      Array.isArray(value)
      ? NaN
      : value;
  }, z.coerce.number().min(0));
const goalDirection = z.union([
  z.enum(['minimum', 'maximum', 'default']),
  z
    .object({
      direction: z.literal('target'),
      min: bandNumber(),
      max: bandNumber(),
    })
    .strict()
    .refine((band) => band.min <= band.max, {
      message: 'target: min must not be above max',
    }),
]);
const goalDirections = () =>
  z.preprocess(
    (v) =>
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      Object.keys(v).length === 0
        ? undefined
        : blankAsUndefined(v),
    z.record(z.string(), goalDirection).optional()
  );
// The flat MCP schema keeps an empty map, and turns a null or blank one into
// an empty map, so set_goals can refuse it: the SDK hands execute() the
// parsed arguments, not the raw ones.
const goalDirectionsKeepEmpty = () =>
  z.preprocess(
    (v) => (v !== undefined && blankAsUndefined(v) === undefined ? {} : v),
    z.record(z.string(), goalDirection).optional()
  );
export type GoalDirectionInput = z.infer<typeof goalDirection>;

const weightUnit = () =>
  z.preprocess(blankAsUndefined, z.enum(['kg', 'lbs']).optional());

const setGoalsSchema = z
  .object({
    action: z.literal('set_goals'),
    start_date: dateSchema
      .optional()
      .describe(withDayNote('Date when these goals take effect')),
    calories: goalNumber().describe('Daily calorie goal'),
    protein: goalNumber().describe('Daily protein goal (g)'),
    carbs: goalNumber().describe('Daily carbohydrate goal (g)'),
    fat: goalNumber().describe('Daily fat goal (g)'),
    water_goal_ml: goalNumber().describe('Daily water intake goal (ml)'),
    weight: goalNumber().describe('Target body weight, in weight_unit'),
    weight_unit: weightUnit().describe(
      "Unit of weight. Defaults to the user's weight unit; required if they have none set"
    ),
    // Additional nutrient fields (optional)
    saturated_fat: goalNumber().describe('Daily saturated fat (g)'),
    polyunsaturated_fat: goalNumber().describe('Daily polyunsaturated fat (g)'),
    monounsaturated_fat: goalNumber().describe('Daily monounsaturated fat (g)'),
    trans_fat: goalNumber().describe('Daily trans fat (g)'),
    cholesterol: goalNumber().describe('Daily cholesterol (mg)'),
    sodium: goalNumber().describe('Daily sodium (mg)'),
    potassium: goalNumber().describe('Daily potassium (mg)'),
    dietary_fiber: goalNumber().describe('Daily dietary fiber (g)'),
    sugars: goalNumber().describe('Daily sugars (g)'),
    vitamin_a: goalNumber().describe('Daily vitamin A (µg)'),
    vitamin_c: goalNumber().describe('Daily vitamin C (mg)'),
    calcium: goalNumber().describe('Daily calcium (mg)'),
    iron: goalNumber().describe('Daily iron (mg)'),
    caffeine_mg: goalNumber().describe(
      'Daily caffeine ceiling (mg). Default 400 (FDA guidance for healthy adults) when never set.'
    ),
    alcohol_g: goalNumber().describe(
      'Daily alcohol / pure ethanol ceiling (g). Default 28 g (~2 US standard drinks) when never set.'
    ),
    added_sugars: goalNumber().describe(
      'Daily added sugars ceiling (g). No default: unset means no ceiling is tracked.'
    ),
    custom_nutrients: customNutrients().describe('Custom nutrient values'),
    goal_directions: goalDirections().describe(
      'Goal direction per nutrient, e.g. {"calories":"maximum","protein":"minimum"}'
    ),
  })
  .strict();

const listGoalTimelineSchema = z
  .object({
    action: z.literal('list_goal_timeline'),
  })
  .strict();

const getDietPhasesSchema = z
  .object({
    action: z.literal('get_diet_phases'),
  })
  .strict();

export const manageGoalsSchema = z.discriminatedUnion('action', [
  setGoalsSchema,
  listGoalTimelineSchema,
  getDietPhasesSchema,
]);

export type ManageGoalsInput = z.infer<typeof manageGoalsSchema>;

// Flat shape published to the LLM as `inputSchema`. Strict per-action
// validation still runs in the tool handler via `manageGoalsSchema.safeParse`.
export const manageGoalsInput = z.object({
  action: z
    .enum(['set_goals', 'list_goal_timeline', 'get_diet_phases'])
    .optional()
    .describe(
      'Action to perform; see the tool description for the fields each action needs.'
    ),
  // No action takes these three. Unpublished, they would be dropped before the
  // handler sees them, and goals meant for that day would be saved from today.
  target_date: dateSchema
    .optional()
    .describe(withDayNote('Not for goals to set (use start_date)')),
  date: dateSchema
    .optional()
    .describe(withDayNote('Not for goals to set (use start_date)')),
  entry_date: dateSchema
    .optional()
    .describe(withDayNote('Not for goals to set (use start_date)')),
  start_date: dateSchema
    .optional()
    .describe(withDayNote('set_goals: date when these goals take effect')),
  calories: goalNumber().describe('set_goals: daily calorie goal'),
  protein: goalNumber().describe('set_goals: daily protein goal (g)'),
  carbs: goalNumber().describe('set_goals: daily carbohydrate goal (g)'),
  fat: goalNumber().describe('set_goals: daily fat goal (g)'),
  water_goal_ml: goalNumber().describe(
    'set_goals: daily water intake goal (ml)'
  ),
  weight: goalNumber().describe(
    'set_goals: target body weight, in weight_unit'
  ),
  weight_unit: weightUnit().describe(
    "set_goals: unit of weight. Defaults to the user's weight unit; required if they have none set"
  ),
  // Additional nutrient fields (optional)
  saturated_fat: goalNumber().describe('set_goals: saturated fat (g)'),
  polyunsaturated_fat: goalNumber().describe(
    'set_goals: polyunsaturated fat (g)'
  ),
  monounsaturated_fat: goalNumber().describe(
    'set_goals: monounsaturated fat (g)'
  ),
  trans_fat: goalNumber().describe('set_goals: trans fat (g)'),
  cholesterol: goalNumber().describe('set_goals: cholesterol (mg)'),
  sodium: goalNumber().describe('set_goals: sodium (mg)'),
  potassium: goalNumber().describe('set_goals: potassium (mg)'),
  dietary_fiber: goalNumber().describe('set_goals: dietary fiber (g)'),
  sugars: goalNumber().describe('set_goals: sugars (g)'),
  vitamin_a: goalNumber().describe('set_goals: vitamin A (µg)'),
  vitamin_c: goalNumber().describe('set_goals: vitamin C (mg)'),
  calcium: goalNumber().describe('set_goals: calcium (mg)'),
  iron: goalNumber().describe('set_goals: iron (mg)'),
  caffeine_mg: goalNumber().describe('set_goals: daily caffeine ceiling (mg)'),
  alcohol_g: goalNumber().describe(
    'set_goals: daily alcohol / pure ethanol ceiling (g)'
  ),
  added_sugars: goalNumber().describe(
    'set_goals: daily added sugars ceiling (g)'
  ),
  // Custom nutrients as a map of name -> amount (numeric)
  custom_nutrients: customNutrients().describe(
    'set_goals: custom nutrient values'
  ),
  goal_directions: goalDirectionsKeepEmpty().describe(
    'set_goals: goal direction per nutrient, keyed by goal field name (calories, protein, carbs, fat, dietary_fiber, sugars, sodium, caffeine_mg, alcohol_g, ...) or custom nutrient name. "minimum" = reach at least the goal, "maximum" = stay under it, "default" = drop the user\'s choice, or {"direction":"target","min":1800,"max":2000} for a range. Nutrients left out keep their direction. Example: {"calories":"maximum","protein":"minimum"}'
  ),
});
