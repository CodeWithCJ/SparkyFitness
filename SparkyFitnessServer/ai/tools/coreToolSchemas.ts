import { z } from 'zod';
import type { ToolSet } from 'ai';
import { manageFoodInput } from './schemas/food.js';
import { manageExerciseInput } from './schemas/exercise.js';
import { setTypeEnum } from './schemas/common.js';

/**
 * Short published versions of the two largest tools, which alone were most of
 * a chat request. Only what the model reads changes: the handler, its strict
 * per-action validation and the approval rules are the same, so every action
 * listed here behaves exactly as in the full tool.
 *
 * The 'core' profile (small local models) always gets these. The full profile
 * starts from them and gets the full tool when the user's words or
 * sparky_enable_tools ask for library upkeep (see needsFullTool in
 * services/chatService.ts).
 */
export const CORE_FOOD_ACTIONS = [
  'lookup_food_nutrition',
  'list_meal_types',
  'log_food',
  'log_external_food',
  'create_food',
  'search_meal',
  'log_meal',
  'update_entry',
  'delete_entry',
  'copy_from_yesterday',
  'log_water',
  'get_water_history',
] as const;

export const CORE_EXERCISE_ACTIONS = [
  'create_exercise',
  'log_exercise',
  'log_workout',
  'get_workout_presets',
  'log_workout_preset',
  'update_exercise_entry',
  'delete_exercise_entry',
] as const;

/** The same fields, described only for the actions a short version offers. */
function redescribe<S extends z.ZodRawShape>(
  schema: z.ZodObject<S>,
  text: Partial<Record<keyof S & string, string>>
): z.ZodObject {
  const fields = Object.entries(text).map(([key, value]) => [
    key,
    (schema.shape[key] as unknown as z.ZodType).describe(String(value)),
  ]);
  return schema.extend(Object.fromEntries(fields)) as unknown as z.ZodObject;
}

const FOOD_FIELDS = {
  food_name: 'Food name, as complete as known',
  food_id: 'Saved food UUID. Never an External ID.',
  variant_id: 'Serving variant UUID of the food',
  external_id: 'External ID from the lookup result, for log_external_food',
  provider_type: 'Search only this source',
  brand: 'Brand, for create_food',
  quantity: "Amount eaten, in 'unit'",
  unit: "'g', 'ml', 'serving', 'piece', 'slice', ...",
  serving_size: 'create_food: the amount the nutrients are for',
  serving_unit: 'create_food: the unit the nutrients are for',
  meal_type: 'Built-in meal',
  meal_type_id: 'Meal UUID, for custom meals; wins over meal_type',
  date: 'Same as entry_date (not for copy_from_yesterday)',
  entry_time: 'HH:MM, 24-hour. Only when the user gives a time.',
  is_quick_food:
    'true only when the user asks to quick add or not to save the food. Needs a meal.',
  estimate_confidence:
    'Only for an estimate the user asked for: how sure it is',
  notes: 'create_food: reference note the user gave (markdown)',
  client_id: 'copy_from_yesterday: UUID, reused only to retry the same copy',
} as const;

// Every other nutrient create_food takes, so a label is saved completely.
const LABEL_NUTRIENT_FIELDS = {
  barcode: 'Barcode, for create_food',
  caffeine_mg: 'Caffeine (mg)',
  alcohol_g: 'Alcohol (g)',
  added_sugars: 'Added sugars (g)',
  water_ml: 'Water (ml); skip for a food logged by volume',
} as const;

// Picked from the full schema, so types, limits and the refusal of unknown
// fields (see manageFoodInput) stay the same.
const coreFoodInput = redescribe(
  manageFoodInput
    .pick({
      // First, so the model picks what to do before it fills in the rest.
      action: true,
      food_name: true,
      food_id: true,
      variant_id: true,
      external_id: true,
      provider_type: true,
      brand: true,
      quantity: true,
      unit: true,
      serving_size: true,
      serving_unit: true,
      meal_type: true,
      meal_type_id: true,
      entry_date: true,
      date: true,
      entry_time: true,
      is_quick_food: true,
      estimate_confidence: true,
      meal_id: true,
      meal_name: true,
      calories: true,
      protein: true,
      carbs: true,
      fat: true,
      saturated_fat: true,
      fiber: true,
      sugar: true,
      sodium: true,
      notes: true,
      entry_id: true,
      entry_type: true,
      client_id: true,
      target_date: true,
      source_date: true,
      amount_ml: true,
      start_date: true,
      end_date: true,
    })
    .extend({ action: z.enum(CORE_FOOD_ACTIONS).optional() }),
  FOOD_FIELDS
);

const everydayFoodInput = coreFoodInput.extend(
  redescribe(
    manageFoodInput.pick({
      barcode: true,
      polyunsaturated_fat: true,
      monounsaturated_fat: true,
      trans_fat: true,
      cholesterol: true,
      potassium: true,
      vitamin_a: true,
      vitamin_c: true,
      calcium: true,
      iron: true,
      caffeine_mg: true,
      alcohol_g: true,
      added_sugars: true,
      water_ml: true,
      gi: true,
    }),
    LABEL_NUTRIENT_FIELDS
  ).shape
);

const EXERCISE_FIELDS = {
  exercise_id: 'Exercise UUID',
  exercise_name: 'Exercise name, when its id is not known',
  name: 'New exercise name, or the session name for log_workout',
  category: "create_exercise: 'Strength', 'Cardio', 'Mobility', ...",
  modality: 'create_exercise: how its sets are entered',
  equipment: 'create_exercise: e.g. ["barbell"]',
  date: 'Same as entry_date',
  entry_time: 'HH:MM, 24-hour. Only when the user gives a time.',
  distance: 'Distance in km (convert miles)',
  preset_id: 'Saved workout ID',
  preset_name: 'Saved workout name',
  location: 'Gym or place, when the user names one',
  synced_entry_id: 'log_workout: entry UUID of the synced workout to add to',
  create_if_missing: 'log_workout: create exercises that have no match',
  entry_id: 'Exercise diary entry UUID',
} as const;

const SET_SHAPE = `{reps, weight (kg), duration (s), distance (km), rest_time (s), set_type (${setTypeEnum.options.join('|')}), rpe (0-10), rir, notes}`;

const coreExerciseInput = redescribe(
  manageExerciseInput
    .pick({
      action: true,
      exercise_id: true,
      exercise_name: true,
      name: true,
      category: true,
      modality: true,
      primary_muscles: true,
      equipment: true,
      entry_date: true,
      date: true,
      entry_time: true,
      duration_minutes: true,
      calories_burned: true,
      distance: true,
      avg_heart_rate: true,
      steps: true,
      notes: true,
      sets: true,
      preset_id: true,
      preset_name: true,
      synced_entry_id: true,
      location: true,
      create_if_missing: true,
      entry_id: true,
    })
    .extend({
      action: z.enum(CORE_EXERCISE_ACTIONS).optional(),
      // The handler's own schema checks what is inside these three.
      exercises: z
        .union([z.array(z.looseObject({})), z.string()])
        .optional()
        .describe(
          'log_workout: the exercises in the order done, [{exercise_id?|exercise_name?, duration_minutes?, distance?, sets?, notes?}]'
        ),
      wod_score: z
        .union([z.looseObject({}), z.string()])
        .optional()
        .describe(
          'log_workout_preset, timed formats: {score_type: time|rounds_reps|total_reps|completion, rounds_completed?, reps_completed?, elapsed_seconds?, status?: rx|scaled, scaling_notes?}'
        ),
      sets: z
        .union([z.array(z.looseObject({})), z.string()])
        .nullish()
        .describe(`One item per set: [${SET_SHAPE}], every field optional`),
    }),
  EXERCISE_FIELDS
);

const FOOD_DESCRIPTION = `Log food, meals and water, and edit the diary. Saved foods: sparky_search_foods. Reading the diary: sparky_get_food_diary.

Actions (meal_type breakfast|lunch|dinner|snacks, or meal_type_id for a custom one; "?" = optional; otherwise always send it; entry_date is today unless the user names a day):
- lookup_food_nutrition(food_name, provider_type?) — finds a food and its nutrition. Run it before logging a food.
- log_food(food_name|food_id, quantity, unit?, meal_type, entry_date?) — logs a saved food (source "internal"). Lists close matches when no name fits; ask which one.
- log_external_food(food_name, external_id, provider_type, quantity?, unit?, meal_type, entry_date?) — logs a match from an outside source. An External ID is never a food_id.
- create_food(food_name, calories, protein, carbs, fat, serving_size, serving_unit, quantity?, unit?, meal_type?) — saves a food from values the user or a label gave, or an estimate when they ask for one (set estimate_confidence high|medium|low). With a meal it also logs it.
- search_meal(meal_name), log_meal(meal_id|meal_name, meal_type, entry_date, quantity?) — saved meals.
- update_entry(entry_id|food_name, entry_date?, quantity?, unit?, entry_time?, meal_type?) — changes a logged entry; meal_type is where it moves to.
- delete_entry(entry_id|food_name, entry_date?, meal_type?) — removes a logged entry.
- copy_from_yesterday(source_date?, target_date?, meal_type?) — copies a meal or a whole day.
- log_water(amount_ml, entry_date), get_water_history(start_date?, end_date?)
- list_meal_types() — meal names and IDs.`;

const EXERCISE_DESCRIPTION = `Log workouts. Find exercises with sparky_search_exercises; read the diary with sparky_get_exercise_diary.

Actions ("?" = optional; always send entry_date, today unless the user names a day; weight in kg, distance in km):
- log_exercise(exercise_id|exercise_name, entry_date, duration_minutes?, distance?, calories_burned?, avg_heart_rate?, steps?, sets?:[{reps,weight,duration,distance,rest_time,set_type,rpe,notes}], notes?) — one exercise.
- log_workout(exercises, entry_date, name?, entry_time?, notes?, location?, create_if_missing?, synced_entry_id?) — several exercises as one workout. synced_entry_id adds them to a workout a watch already synced.
- get_workout_presets(), log_workout_preset(preset_id|preset_name, entry_date, location?, wod_score?) — saved workouts.
- update_exercise_entry(entry_id, ...fields to change) — sets replace all its sets.
- delete_exercise_entry(entry_id)
- create_exercise(name, category?, modality?, primary_muscles?, equipment?) — only when search finds no match.`;

type ShortVersion = { description: string; inputSchema: z.ZodObject };

const CORE_VERSIONS: Record<string, ShortVersion> = {
  sparky_manage_food: {
    description: FOOD_DESCRIPTION,
    inputSchema: coreFoodInput,
  },
  sparky_manage_exercise: {
    description: EXERCISE_DESCRIPTION,
    inputSchema: coreExerciseInput,
  },
};

// What the short version leaves out, and how the model reaches it.
const EVERYDAY_VERSIONS: Record<string, ShortVersion> = {
  sparky_manage_food: {
    description: `${FOOD_DESCRIPTION}

This tool can also edit saved foods (rename, servings, nutrients, notes, barcode, delete, merge duplicates), create meal templates and list the most logged foods. For those, first call sparky_enable_tools with ["food"]; its other actions appear in the next step.`,
    inputSchema: everydayFoodInput,
  },
  sparky_manage_exercise: {
    description: `${EXERCISE_DESCRIPTION}

This tool can also create an exercise with a description, instructions, secondary muscles or calories per hour, edit, copy or merge exercises, create or change saved workouts, rate how a workout felt, explain its suggestions, suggest alternative exercises and import from the exercise library. For those, first call sparky_enable_tools with ["exercise"]; its other actions appear in the next step.`,
    inputSchema: coreExerciseInput,
  },
};

/** Swaps in the short versions. Chat only; MCP keeps the full tools. */
export function applyShortToolVersions(
  tools: ToolSet,
  profile: 'full' | 'core'
): void {
  const versions = profile === 'core' ? CORE_VERSIONS : EVERYDAY_VERSIONS;
  for (const [name, version] of Object.entries(versions)) {
    const full = tools[name];
    if (full) tools[name] = { ...full, ...version } as typeof full;
  }
}

/** The tools that have a short version, by the category that brings them in. */
export const SHORT_VERSION_TOOLS = {
  food: 'sparky_manage_food',
  exercise: 'sparky_manage_exercise',
} as const;
