import { readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { zodSchema } from 'ai';
import { z } from 'zod';
import {
  DAY_TIMEZONE_NOTE,
  MAX_TOOL_DATE_RANGE_DAYS,
  dateSchema,
  optionalDateSchema,
  toolDateRangeError,
  withDayNote,
} from '../ai/tools/schemas/common.js';
import { exerciseDateRangeSchema } from '../ai/tools/exerciseTools.js';
import { manageFoodInput, manageFoodSchema } from '../ai/tools/schemas/food.js';
import {
  manageExerciseInput,
  manageExerciseSchema,
  presetExerciseSchema,
} from '../ai/tools/schemas/exercise.js';
import {
  manageWorkoutPlansInput,
  manageWorkoutPlansSchema,
} from '../ai/tools/schemas/workoutPlans.js';
import {
  manageCheckinInput,
  manageCheckinSchema,
} from '../ai/tools/schemas/checkin.js';
import {
  manageGoalsInput,
  manageGoalsSchema,
} from '../ai/tools/schemas/goals.js';
import {
  manageProfileInput,
  manageProfileSchema,
} from '../ai/tools/schemas/profile.js';
import {
  manageHabitsInput,
  manageHabitsSchema,
} from '../ai/tools/schemas/habits.js';
import {
  manageWizardInput,
  manageWizardSchema,
} from '../ai/tools/schemas/wizard.js';
import {
  manageReportInput,
  manageReportSchema,
  dailyReportSchema,
} from '../ai/tools/schemas/report.js';
import {
  GetHealthSummarySchema,
  AnalyzeTrendsSchema,
  Get30DayTrendsSchema,
  DetectPatternsSchema,
  GenerateCoachingPlanSchema,
} from '../ai/tools/schemas/coach.js';
import {
  CheckEngagementSchema,
  GetLoggingStreakSchema,
  GetContextualNudgeSchema,
} from '../ai/tools/schemas/engagement.js';
import { GetAchievementsSchema } from '../ai/tools/schemas/achievements.js';
import {
  AnalyzeFoodImageSchema,
  ScanLabelSchema,
} from '../ai/tools/schemas/vision.js';

interface JsonSchemaObject {
  type?: string;
  properties?: Record<string, { enum?: string[]; description?: string }>;
  required?: string[];
}

function toJson(schema: z.ZodType): JsonSchemaObject {
  return zodSchema(schema).jsonSchema as JsonSchemaObject;
}

describe('update_existing_entries in the published food schema', () => {
  it('stays a boolean with its description', () => {
    const prop = toJson(manageFoodInput).properties?.update_existing_entries as
      { type?: string; description?: string } | undefined;
    expect(prop?.type).toBe('boolean');
    expect(prop?.description).toContain('existing diary entries');
  });
});

describe('update_existing_entries through the published food schema', () => {
  const parseFlag = (value: unknown) =>
    manageFoodInput.safeParse({
      action: 'update_food_variant',
      update_existing_entries: value,
    });

  it.each([
    [true, true],
    [false, false],
    ['true', true],
    ['TRUE', true],
    ['false', false],
    [' false ', false],
    ['1', true],
    ['0', false],
    [1, true],
    [0, false],
    [null, undefined],
    ['', undefined],
    ['  ', undefined],
  ])('reads %j as %j', (value, expected) => {
    const result = parseFlag(value);
    expect(result.success).toBe(true);
    expect(result.data?.update_existing_entries).toBe(expected);
  });

  it.each(['yes please', 2, 'on'])('rejects %j', (value) => {
    expect(parseFlag(value).success).toBe(false);
  });

  it.each([null, '', undefined])(
    'leaves entries alone for %j after the strict parse',
    (value) => {
      const result = manageFoodSchema.safeParse({
        action: 'update_food_variant',
        food_id: '00000000-0000-4000-8000-000000000001',
        update_existing_entries: value,
      });
      expect(result.success).toBe(true);
      expect(
        result.success && 'update_existing_entries' in result.data
          ? result.data.update_existing_entries
          : 'missing'
      ).toBe(false);
    }
  );
});

describe('added_sugars in the food schemas', () => {
  const FOOD_ID = '00000000-0000-4000-8000-000000000001';
  const addedSugarsOf = (value: unknown) => {
    const result = manageFoodSchema.safeParse({
      action: 'update_food_variant',
      food_id: FOOD_ID,
      added_sugars: value,
    });
    return result.success && 'added_sugars' in result.data
      ? result.data.added_sugars
      : 'refused';
  };

  it.each([null, '', '  '])('reads %j as unknown, not 0 g', (value) => {
    expect(addedSugarsOf(value)).toBeUndefined();
    expect(
      manageFoodInput.safeParse({ action: 'create_food', added_sugars: value })
        .data?.added_sugars
    ).toBeUndefined();
  });

  it.each([
    [0, 0],
    ['4.5', 4.5],
  ])('keeps %j as %j', (value, expected) => {
    expect(addedSugarsOf(value)).toBe(expected);
  });

  it.each([true, [3], -1])('refuses %j', (value) => {
    expect(addedSugarsOf(value)).toBe('refused');
  });
});

describe('published (flat) chatbot tool schemas', () => {
  const flatCases: Array<{
    name: string;
    schema: z.ZodType;
    properties: string[];
    actions?: string[];
  }> = [
    {
      name: 'manageFoodInput',
      schema: manageFoodInput,
      properties: [
        'action',
        'food_name',
        'food_id',
        'variant_id',
        'external_id',
        'update_existing_entries',
        'serving_size',
        'serving_unit',
        'brand',
        'new_name',
        'barcode',
        'quantity',
        'unit',
        'meal_type',
        'meal_type_id',
        'entry_date',
        'date',
        'entry_time',
        'is_quick_food',
        'estimate_confidence',
        'meal_id',
        'meal_name',
        'ingredients',
        'total_servings',
        'days',
        'keep_food_id',
        'remove_food_ids',
        'limit',
        'offset',
        'calories',
        'protein',
        'carbs',
        'fat',
        'saturated_fat',
        'polyunsaturated_fat',
        'monounsaturated_fat',
        'trans_fat',
        'cholesterol',
        'sodium',
        'potassium',
        'fiber',
        'sugar',
        'vitamin_a',
        'vitamin_c',
        'calcium',
        'iron',
        'caffeine_mg',
        'alcohol_g',
        'added_sugars',
        'water_ml',
        'gi',
        'entry_id',
        'entry_type',
        'description',
        'notes',
        'client_id',
        'target_date',
        'source_date',
        'amount_ml',
        'start_date',
        'end_date',
        'provider_type',
      ],
      actions: [
        'lookup_food_nutrition',
        'list_meal_types',
        'log_food',
        'log_external_food',
        'create_food',
        'search_meal',
        'log_meal',
        'create_meal',
        'delete_entry',
        'delete_food',
        'update_entry',
        'set_food_notes',
        'set_food_barcode',
        'update_food',
        'update_food_variant',
        'copy_from_yesterday',
        'save_as_meal_template',
        'log_water',
        'get_water_history',
        'list_frequent_foods',
        'find_duplicate_foods',
        'merge_foods',
      ],
    },
    {
      name: 'manageExerciseInput',
      schema: manageExerciseInput,
      properties: [
        'action',
        'exercise_id',
        'free_exercise_db_id',
        'exercise_name',
        'exercises',
        'name',
        'searchTerm',
        'muscleGroup',
        'equipment',
        'primary_muscles',
        'secondary_muscles',
        'keep_exercise_id',
        'remove_exercise_ids',
        'alternative_mode',
        'avoid_muscles',
        'scope',
        'difficulty',
        'pain',
        'pain_note',
        'limit',
        'offset',
        'category',
        'calories_per_hour',
        'description',
        'modality',
        'health_activity_type',
        'force',
        'level',
        'mechanic',
        'instructions',
        'images',
        'shared_with_public',
        'entry_date',
        'date',
        'entry_time',
        'duration_minutes',
        'calories_burned',
        'notes',
        'distance',
        'avg_heart_rate',
        'steps',
        'sets',
        'preset_id',
        'preset_name',
        'is_public',
        'workout_format',
        'time_cap_seconds',
        'wod_score',
        'location',
        'synced_entry_id',
        'create_if_missing',
        'confirmed',
        'entry_id',
        'start_date',
        'end_date',
      ],
      actions: [
        'create_exercise',
        'update_exercise',
        'merge_exercises',
        'log_exercise',
        'get_workout_presets',
        'get_workout_preset',
        'log_workout_preset',
        'log_workout',
        'update_exercise_entry',
        'delete_exercise_entry',
        'duplicate_exercise',
        'create_workout_preset',
        'update_workout_preset',
        'delete_workout_preset',
        'suggest_alternatives',
        'rate_workout',
        'get_workout_coaching',
        'search_free_exercise_db',
        'import_free_exercise_db',
      ],
    },
    {
      name: 'manageWorkoutPlansInput',
      schema: manageWorkoutPlansInput,
      properties: [
        'action',
        'plan_id',
        'confirmed',
        'plan_name',
        'description',
        'schedule_type',
        'entry_mode',
        'training_days',
        'is_active',
        'start_date',
        'end_date',
        'date',
        'assignment_ids',
        'sessions',
        'assignments',
      ],
      actions: [
        'list_workout_plans',
        'get_workout_plan',
        'get_active_workout_plan',
        'create_workout_plan',
        'update_workout_plan',
        'delete_workout_plan',
        'propose_plan_changes',
        'apply_plan_changes',
      ],
    },
    {
      name: 'manageCheckinInput',
      schema: manageCheckinInput,
      properties: [
        'action',
        'entry_date',
        'date',
        'weight',
        'weight_unit',
        'steps',
        'height',
        'height_unit',
        'neck',
        'waist',
        'hips',
        'measurements_unit',
        'body_fat',
        'muscle_mass',
        'bone_mass',
        'body_water',
        'category_name',
        'value',
        'unit',
        'notes',
        'data_type',
        'mood_value',
        'energy_value',
        'focus_value',
        'mood_tags',
        'systolic_mmhg',
        'diastolic_mmhg',
        'pulse_bpm',
        'arm',
        'body_position',
        'taken_at',
        'fast_id',
        'start_time',
        'end_time',
        'fasting_status',
        'fasting_type',
        'duration_seconds',
        'sleep_score',
        'bedtime',
        'wake_time',
        'source',
        'start_date',
        'end_date',
        'metrics',
        'include_custom',
        'limit',
        'offset',
      ],
      actions: [
        'log_biometrics',
        'log_custom_metric',
        'list_categories',
        'create_category',
        'log_mood',
        'log_fasting',
        'list_fasting',
        'update_fasting',
        'delete_fasting',
        'log_sleep',
        'list_checkin_diary',
        'get_fasting_status',
        'get_biometrics_history',
        'get_custom_metrics_history',
        'get_oral_care_summary',
        'log_blood_pressure',
        'get_blood_pressure_summary',
        'list_immunizations',
      ],
    },
    {
      name: 'manageGoalsInput',
      schema: manageGoalsInput,
      properties: [
        'action',
        'target_date',
        'date',
        'entry_date',
        'start_date',
        'calories',
        'protein',
        'carbs',
        'fat',
        'water_goal_ml',
        'weight',
        'weight_unit',
        'saturated_fat',
        'polyunsaturated_fat',
        'monounsaturated_fat',
        'trans_fat',
        'cholesterol',
        'sodium',
        'potassium',
        'dietary_fiber',
        'sugars',
        'vitamin_a',
        'vitamin_c',
        'calcium',
        'iron',
        'caffeine_mg',
        'alcohol_g',
        'added_sugars',
        'custom_nutrients',
        'goal_directions',
      ],
      actions: ['set_goals', 'list_goal_timeline', 'get_diet_phases'],
    },
    {
      name: 'manageProfileInput',
      schema: manageProfileInput,
      properties: [
        'action',
        'display_name',
        'image',
        'timezone',
        'energy_unit',
        'default_weight_unit',
        'default_measurement_unit',
        'default_distance_unit',
        'default_temperature_unit',
        'water_display_unit',
      ],
      actions: [
        'get_profile',
        'update_profile',
        'get_preferences',
        'update_preferences',
      ],
    },
    {
      name: 'manageHabitsInput',
      schema: manageHabitsInput,
      properties: [
        'action',
        'habit_id',
        'entry_date',
        'date',
        'completed',
        'start_date',
        'end_date',
      ],
      actions: ['list_habits', 'log_habit', 'get_habit_history'],
    },
    {
      name: 'manageWizardInput',
      schema: manageWizardInput,
      properties: ['action', 'step', 'answer'],
      actions: ['daily_checkin'],
    },
    {
      name: 'manageReportInput',
      schema: manageReportInput,
      properties: ['action', 'end_date'],
      actions: ['get_weekly_report'],
    },
    {
      name: 'dailyReportSchema',
      schema: dailyReportSchema,
      properties: ['date', 'start_date', 'end_date'],
    },
    {
      name: 'GetHealthSummarySchema',
      schema: GetHealthSummarySchema,
      properties: ['start_date', 'end_date'],
    },
    {
      name: 'AnalyzeTrendsSchema',
      schema: AnalyzeTrendsSchema,
      properties: ['days'],
    },
    {
      name: 'Get30DayTrendsSchema',
      schema: Get30DayTrendsSchema,
      properties: ['end_date'],
    },
    {
      name: 'DetectPatternsSchema',
      schema: DetectPatternsSchema,
      properties: ['days'],
    },
    {
      name: 'GenerateCoachingPlanSchema',
      schema: GenerateCoachingPlanSchema,
      properties: ['goal', 'target_weight'],
    },
    {
      name: 'CheckEngagementSchema',
      schema: CheckEngagementSchema,
      properties: [],
    },
    {
      name: 'GetLoggingStreakSchema',
      schema: GetLoggingStreakSchema,
      properties: [],
    },
    {
      name: 'GetAchievementsSchema',
      schema: GetAchievementsSchema,
      properties: [],
    },
    {
      name: 'GetContextualNudgeSchema',
      schema: GetContextualNudgeSchema,
      properties: [],
    },
    {
      name: 'AnalyzeFoodImageSchema',
      schema: AnalyzeFoodImageSchema,
      properties: [
        'image_url',
        'description',
        'total_weight',
        'meal_type',
        'entry_date',
      ],
    },
    {
      name: 'ScanLabelSchema',
      schema: ScanLabelSchema,
      properties: ['image_url'],
    },
  ];

  it.each(flatCases)(
    '$name converts to a JSON schema with the expected properties',
    ({ schema, properties, actions }) => {
      const json = toJson(schema);

      expect(json.type).toBe('object');
      expect(Object.keys(json.properties ?? {})).toEqual(properties);

      if (actions) {
        expect(json.properties?.action?.enum).toEqual(actions);
      }
    }
  );

  // Regex lookaround (e.g. Zod v4's .email() pattern) is rejected by the
  // RE2-style validators some providers (Groq, xAI) apply to tool parameter
  // schemas, which fails the whole request. Keep published schemas RE2-safe.
  // Only actual `pattern` values are checked (recursively), so lookaround-like
  // text in a description or example can't cause a false positive.
  function collectPatterns(node: unknown, seen = new Set<object>()): string[] {
    if (!node || typeof node !== 'object' || seen.has(node)) return [];
    seen.add(node);
    const obj = node as Record<string, unknown>;
    const patterns: string[] = [];
    if (typeof obj.pattern === 'string') patterns.push(obj.pattern);
    for (const value of Object.values(obj)) {
      patterns.push(...collectPatterns(value, seen));
    }
    return patterns;
  }

  it.each(flatCases)(
    '$name has no regex lookaround in its published JSON schema patterns',
    ({ schema }) => {
      for (const pattern of collectPatterns(toJson(schema))) {
        expect(pattern).not.toMatch(/\(\?[=!<]/);
      }
    }
  );

  // create_food takes the nutrient basis from serving_size/serving_unit, and
  // quantity × unit is only the amount logged. A client reading only "Amount
  // consumed" must not send per-serving values as the amount eaten.
  it('manageFoodInput tells create_food clients that quantity is the amount logged, not the serving', () => {
    const properties = toJson(manageFoodInput).properties ?? {};

    expect(properties.quantity?.description).toContain(
      'For create_food, the amount logged when meal_type_id or meal_type is given'
    );
    expect(properties.quantity?.description).toContain(
      'serving_size/serving_unit'
    );
  });

  it('manageCheckinInput accepts a blank fast_id placeholder on unrelated actions', () => {
    expect(
      manageCheckinInput.safeParse({
        action: 'log_biometrics',
        entry_date: '2026-06-01',
        weight: 80,
        fast_id: '',
      }).success
    ).toBe(true);
  });

  it('caps fasting_type at 50 characters in both flat and log_fasting schemas', () => {
    const ok = 'x'.repeat(50);
    const tooLong = 'x'.repeat(51);
    expect(
      manageCheckinInput.safeParse({ action: 'log_fasting', fasting_type: ok })
        .success
    ).toBe(true);
    expect(
      manageCheckinInput.safeParse({
        action: 'log_fasting',
        fasting_type: tooLong,
      }).success
    ).toBe(false);
    expect(
      manageCheckinSchema.safeParse({
        action: 'log_fasting',
        start_time: '2026-06-01T20:00:00Z',
        fasting_type: ok,
      }).success
    ).toBe(true);
    expect(
      manageCheckinSchema.safeParse({
        action: 'log_fasting',
        start_time: '2026-06-01T20:00:00Z',
        fasting_type: tooLong,
      }).success
    ).toBe(false);
  });

  it('manageCheckinInput limit and offset descriptions cover list_fasting without changing bounds', () => {
    const properties = toJson(manageCheckinInput).properties ?? {};
    expect(properties.limit?.description).toContain('list_fasting');
    expect(properties.limit?.description).toContain('max 50');
    expect(properties.limit?.description).toContain('1-366');
    expect(properties.offset?.description).toContain('list_fasting');
  });
});

describe('shared date params', () => {
  it('say which timezone days and "today" use', () => {
    const note =
      'profile timezone (UTC if none is set), so "today" resolves there.';
    const dateJson = toJson(z.object({ d: dateSchema, o: optionalDateSchema }));

    expect(dateJson.properties?.d?.description).toContain(note);
    expect(dateJson.properties?.o?.description).toContain(note);
  });

  it('keep the note when a call site re-describes the shared schema', () => {
    const json = toJson(
      z.object({ d: dateSchema.describe(withDayNote('Date to log for')) })
    );

    expect(json.properties?.d?.description).toMatch(
      /^Date to log for\. Days are calendar days in the active account's profile timezone/
    );
    expect(
      toJson(manageFoodInput).properties?.entry_date?.description
    ).toContain('profile timezone');
  });
});

describe('date params in the flat tool inputs', () => {
  // Every date, entry_date and *_date param carries the note. Symptom from/to
  // are not resolved as day keywords, so they must not (tested below).
  const modules: Record<string, Record<string, unknown>> = {};
  beforeAll(async () => {
    const dir = new URL('../ai/tools/schemas/', import.meta.url);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      modules[file] = await import(`../ai/tools/schemas/${file}`);
    }
  });

  const collect = () =>
    Object.entries(modules).flatMap(([file, exports]) =>
      Object.entries(exports)
        .filter(
          ([name, value]) =>
            /Input$/.test(name) &&
            typeof value === 'object' &&
            value !== null &&
            'safeParse' in value
        )
        .map(([name, value]) => ({
          key: `${file}:${name}`,
          schema: value as z.ZodType,
        }))
    );

  it('finds the flat inputs', () => {
    expect(collect().length).toBeGreaterThan(20);
  });

  it('mention the timezone note on every date, entry_date and *_date param', () => {
    const missing: string[] = [];
    for (const { key, schema } of collect()) {
      for (const [prop, def] of Object.entries(
        toJson(schema).properties ?? {}
      )) {
        if (!/^(date|entry_date|.+_date)$/.test(prop)) continue;
        if (!def.description?.includes(DAY_TIMEZONE_NOTE)) {
          missing.push(`${key}.${prop}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  // Symptom from/to are not run through the day-keyword resolver, so they
  // must not promise that "today" works.
  it('keeps the timezone note off symptom from/to', () => {
    const symptoms = collect().find((c) =>
      c.key.endsWith(':manageSymptomsInput')
    );
    expect(symptoms).toBeDefined();
    const props = toJson(symptoms!.schema).properties ?? {};
    expect(props.from).toBeDefined();
    expect(props.to).toBeDefined();
    expect(props.from?.description ?? '').not.toContain(DAY_TIMEZONE_NOTE);
    expect(props.to?.description ?? '').not.toContain(DAY_TIMEZONE_NOTE);
  });

  it('still accept "yesterday" and reject malformed days', () => {
    const schema = optionalDateSchema;
    expect(schema.safeParse('yesterday').success).toBe(true);
    expect(schema.safeParse('2026-11-25').success).toBe(true);
    expect(schema.safeParse(undefined).success).toBe(true);
    expect(schema.safeParse('25.11.2026').success).toBe(false);
    expect(dateSchema.safeParse('next week').success).toBe(false);
  });
});

describe('strict discriminated-union validation schemas', () => {
  it('manageFoodSchema accepts a valid log_food input', () => {
    const result = manageFoodSchema.safeParse({
      action: 'log_food',
      food_name: 'Eggs',
      quantity: 2,
      unit: 'piece',
      meal_type: 'breakfast',
      entry_date: '2026-06-11',
    });
    expect(result.success).toBe(true);
  });

  it('manageFoodSchema accepts custom meal type IDs for logging and moving entries', () => {
    const customMealTypeId = '66666666-6666-4666-8666-666666666666';
    expect(
      manageFoodSchema.safeParse({
        action: 'log_food',
        food_name: 'Eggs',
        meal_type_id: customMealTypeId,
      }).success
    ).toBe(true);
    expect(
      manageFoodSchema.safeParse({
        action: 'update_entry',
        entry_id: '33333333-3333-4333-8333-333333333333',
        entry_type: 'food_entry',
        meal_type_id: customMealTypeId,
      }).success
    ).toBe(true);
  });

  it('manageFoodSchema accepts entry_time on update_entry and rejects a bad one', () => {
    const base = {
      action: 'update_entry',
      entry_id: '33333333-3333-4333-8333-333333333333',
      entry_type: 'food_entry',
    };
    expect(
      manageFoodSchema.safeParse({ ...base, entry_time: '08:30' }).success
    ).toBe(true);
    expect(
      manageFoodSchema.safeParse({ ...base, entry_time: '8:30am' }).success
    ).toBe(false);
  });

  it('manageFoodSchema accepts food_name in place of entry_id for delete_entry and update_entry', () => {
    expect(
      manageFoodSchema.safeParse({
        action: 'delete_entry',
        food_name: 'Oatmeal',
        entry_date: '2026-06-10',
      }).success
    ).toBe(true);
    expect(
      manageFoodSchema.safeParse({
        action: 'update_entry',
        food_name: 'Oatmeal',
        meal_type: 'dinner',
      }).success
    ).toBe(true);
  });

  it('manageFoodSchema rejects food_name resolution for meal entries (food entries only)', () => {
    expect(
      manageFoodSchema.safeParse({
        action: 'delete_entry',
        food_name: 'Oatmeal',
        entry_type: 'food_entry_meal',
      }).success
    ).toBe(false);
    expect(
      manageFoodSchema.safeParse({
        action: 'update_entry',
        food_name: 'Oatmeal',
        entry_type: 'food_entry_meal',
        quantity: 2,
      }).success
    ).toBe(false);
    expect(
      manageFoodSchema.safeParse({
        action: 'delete_entry',
        entry_id: '33333333-3333-4333-8333-333333333333',
        entry_type: 'food_entry_meal',
      }).success
    ).toBe(true);
  });

  it('manageFoodSchema still requires some entry identifier for delete_entry and update_entry', () => {
    expect(manageFoodSchema.safeParse({ action: 'delete_entry' }).success).toBe(
      false
    );
    expect(
      manageFoodSchema.safeParse({ action: 'update_entry', quantity: 2 })
        .success
    ).toBe(false);
  });

  it('manageFoodSchema keeps meal_type as a built-in enum fallback (custom types go through meal_type_id)', () => {
    // The legacy fallback accepts only the built-in slots...
    expect(
      manageFoodSchema.safeParse({
        action: 'log_food',
        food_name: 'Eggs',
        meal_type: 'breakfast',
      }).success
    ).toBe(true);
    // ...and rejects anything else: custom meal types must NOT be passed by name.
    expect(
      manageFoodSchema.safeParse({
        action: 'log_food',
        food_name: 'Eggs',
        meal_type: 'invalid-slot',
      }).success
    ).toBe(false);
    // Custom meal types are selected by ID, not by name.
    expect(
      manageFoodSchema.safeParse({
        action: 'log_food',
        food_name: 'Eggs',
        meal_type_id: '66666666-6666-4666-8666-666666666666',
      }).success
    ).toBe(true);
  });

  it('manageFoodSchema accepts create_meal with ingredients, servings, and custom serving_unit', () => {
    const basic = manageFoodSchema.safeParse({
      action: 'create_meal',
      meal_name: 'Chicken Rice Bowl',
      ingredients: [
        {
          food_id: '11111111-1111-4111-8111-111111111111',
          quantity: 600,
          unit: 'g',
        },
        { food_name: 'White Rice', quantity: 400, unit: 'g' },
      ],
      total_servings: 4,
    });
    expect(basic.success).toBe(true);

    const jsonString = manageFoodSchema.safeParse({
      action: 'create_meal',
      meal_name: 'Tomato Soup',
      ingredients: '[{"food_name":"Tomato","quantity":1000,"unit":"g"}]',
      total_servings: 4,
      serving_size: 250,
      serving_unit: 'milliliters',
      description: 'Batch soup',
      notes: 'Simmer 30 minutes.',
    });
    expect(jsonString.success).toBe(true);
    if (jsonString.success && jsonString.data.action === 'create_meal') {
      expect(jsonString.data.serving_unit).toBe('ml');
    }

    expect(
      manageFoodSchema.safeParse({
        action: 'create_meal',
        meal_name: 'Bad Servings',
        ingredients: [{ food_name: 'Oats', quantity: 100, unit: 'g' }],
        total_servings: 0,
      }).success
    ).toBe(false);

    expect(
      manageFoodSchema.safeParse({
        action: 'create_meal',
        meal_name: 'Bad Serving Unit',
        ingredients: [{ food_name: 'Oats', quantity: 100, unit: 'g' }],
        serving_unit: 'bucket',
      }).success
    ).toBe(false);

    expect(
      manageFoodSchema.safeParse({
        action: 'create_meal',
        meal_name: 'Bad Qty',
        ingredients: [{ food_name: 'Oats', quantity: 0, unit: 'g' }],
      }).success
    ).toBe(false);
  });

  it('manageFoodSchema accepts optional serving fields on save_as_meal_template', () => {
    const valid = manageFoodSchema.safeParse({
      action: 'save_as_meal_template',
      entry_date: '2026-06-10',
      meal_type: 'dinner',
      meal_name: 'Chili',
      total_servings: 6,
      serving_size: 300,
      serving_unit: 'grams',
    });
    expect(valid.success).toBe(true);
    if (valid.success && valid.data.action === 'save_as_meal_template') {
      expect(valid.data.serving_unit).toBe('g');
      expect(valid.data.total_servings).toBe(6);
      expect(valid.data.serving_size).toBe(300);
    }

    expect(
      manageFoodSchema.safeParse({
        action: 'save_as_meal_template',
        entry_date: '2026-06-10',
        meal_type: 'dinner',
        meal_name: 'Chili',
        total_servings: -1,
      }).success
    ).toBe(false);
  });

  it('manageFoodSchema rejects fields that do not belong to the action', () => {
    const result = manageFoodSchema.safeParse({
      action: 'copy_from_yesterday',
      target_date: '2026-06-11',
      quantity: 2,
    });
    expect(result.success).toBe(false);
  });

  it('manageFoodSchema rejects an unknown action', () => {
    const result = manageFoodSchema.safeParse({ action: 'bogus' });
    expect(result.success).toBe(false);
  });

  it('manageExerciseSchema takes a null activity type as Automatic', () => {
    expect(
      manageExerciseSchema.safeParse({
        action: 'update_exercise',
        exercise_id: '11111111-1111-4111-8111-111111111111',
        health_activity_type: null,
      }).success
    ).toBe(true);
    expect(
      manageExerciseSchema.safeParse({
        action: 'create_exercise',
        name: 'Chin Up',
        health_activity_type: null,
      }).success
    ).toBe(true);
  });

  it('manageExerciseSchema refuses a cut-off JSON muscle list', () => {
    expect(
      manageExerciseSchema.safeParse({
        action: 'update_exercise',
        exercise_id: '11111111-1111-4111-8111-111111111111',
        primary_muscles: '["lats",',
      }).success
    ).toBe(false);
    expect(
      manageExerciseSchema.safeParse({
        action: 'update_exercise',
        exercise_id: '11111111-1111-4111-8111-111111111111',
        primary_muscles: 'lats, biceps',
      }).success
    ).toBe(true);
  });

  it('manageExerciseSchema takes an equipment list for the alternatives filter', () => {
    const alternatives = manageExerciseSchema.safeParse({
      action: 'suggest_alternatives',
      exercise_name: 'Bench Press',
      equipment: ['dumbbell', 'bands'],
    });
    expect(alternatives.success && alternatives.data).toMatchObject({
      equipment: 'dumbbell, bands',
    });
    // An empty list is no equipment at all, not no filter.
    const none = manageExerciseSchema.safeParse({
      action: 'suggest_alternatives',
      exercise_name: 'Bench Press',
      equipment: [],
    });
    expect(none.success && none.data).toMatchObject({
      equipment: 'body only',
    });
  });

  it('manageExerciseSchema refuses a cut-off ID list for merge_exercises', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const other = '22222222-2222-4222-8222-222222222222';
    expect(
      manageExerciseSchema.safeParse({
        action: 'merge_exercises',
        keep_exercise_id: other,
        remove_exercise_ids: `["${id}",`,
      }).success
    ).toBe(false);
    expect(
      manageExerciseSchema.safeParse({
        action: 'merge_exercises',
        keep_exercise_id: other,
        remove_exercise_ids: `[${id}]`,
      }).success
    ).toBe(true);
  });

  it('manageExerciseSchema accepts sets as an array or a JSON string', () => {
    const base = {
      action: 'log_exercise',
      exercise_name: 'Bench Press',
      entry_date: '2026-06-11',
    };
    expect(
      manageExerciseSchema.safeParse({
        ...base,
        sets: [{ reps: 10, weight: 60, set_type: 'Working Set' }],
      }).success
    ).toBe(true);
    expect(
      manageExerciseSchema.safeParse({
        ...base,
        sets: '[{"reps":10,"weight":60}]',
      }).success
    ).toBe(true);
  });

  it('manageCheckinSchema accepts a valid log_biometrics input and coerces numbers', () => {
    const result = manageCheckinSchema.safeParse({
      action: 'log_biometrics',
      entry_date: '2026-06-11',
      weight: '80.5',
      weight_unit: 'kg',
    });
    expect(result.success).toBe(true);
    if (result.success && result.data.action === 'log_biometrics') {
      expect(result.data.weight).toBe(80.5);
    }
  });

  it('manageGoalsSchema accepts set_goals without start_date (defaults to today)', () => {
    expect(
      manageGoalsSchema.safeParse({ action: 'set_goals', calories: 2200 })
        .success
    ).toBe(true);
    expect(
      manageGoalsSchema.safeParse({
        action: 'set_goals',
        start_date: '2026-06-11',
        calories: 2200,
      }).success
    ).toBe(true);
  });

  it('manageProfileSchema rejects update_preferences with an invalid enum value', () => {
    expect(
      manageProfileSchema.safeParse({
        action: 'update_preferences',
        energy_unit: 'joules',
      }).success
    ).toBe(false);
  });

  it('manageHabitsSchema requires a UUID habit_id for log_habit', () => {
    expect(
      manageHabitsSchema.safeParse({
        action: 'log_habit',
        habit_id: 'not-a-uuid',
        entry_date: '2026-06-11',
        completed: true,
      }).success
    ).toBe(false);
  });

  it('manageWizardSchema defaults step to start', () => {
    const result = manageWizardSchema.safeParse({ action: 'daily_checkin' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.step).toBe('start');
    }
  });

  it('manageReportSchema accepts get_weekly_report with an optional end_date', () => {
    expect(
      manageReportSchema.safeParse({ action: 'get_weekly_report' }).success
    ).toBe(true);
    expect(
      manageReportSchema.safeParse({
        action: 'get_weekly_report',
        end_date: '2026-06-11',
      }).success
    ).toBe(true);
    expect(
      manageReportSchema.safeParse({
        action: 'get_weekly_report',
        end_date: 'June 11',
      }).success
    ).toBe(false);
  });

  it('manageWorkoutPlansSchema accepts create_workout_plan with sequential sessions', () => {
    const result = manageWorkoutPlansSchema.safeParse({
      action: 'create_workout_plan',
      plan_name: 'Upper Lower Split',
      schedule_type: 'sequential',
      sessions: [
        {
          session_name: 'Upper Body',
          exercise_name: 'Bench Press',
          sets: [{ reps: 10, weight: 80 }],
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('manageWorkoutPlansSchema accepts update_workout_plan with numeric plan_id and confirmed', () => {
    const result = manageWorkoutPlansSchema.safeParse({
      action: 'update_workout_plan',
      plan_id: 12,
      confirmed: true,
      plan_name: 'Updated Plan Name',
    });
    expect(result.success).toBe(true);
  });

  it('manageWorkoutPlansSchema rejects workout plan date ranges wider than the shared maximum', () => {
    expect(
      manageWorkoutPlansSchema.safeParse({
        action: 'create_workout_plan',
        plan_name: 'Too Long',
        start_date: '2020-01-01',
        end_date: '2026-12-31',
      }).success
    ).toBe(false);
    expect(
      manageWorkoutPlansSchema.safeParse({
        action: 'update_workout_plan',
        plan_id: 12,
        confirmed: true,
        start_date: '2020-01-01',
        end_date: '2026-12-31',
      }).success
    ).toBe(false);
    // Partial bounds (omitted start or end) are validated by the
    // timezone-aware service against the stored plan, not against UTC today.
    expect(
      manageWorkoutPlansSchema.safeParse({
        action: 'create_workout_plan',
        plan_name: 'Far Future',
        end_date: '2099-12-31',
      }).success
    ).toBe(true);
    expect(
      manageWorkoutPlansSchema.safeParse({
        action: 'update_workout_plan',
        plan_id: 12,
        confirmed: true,
        end_date: '2099-12-31',
      }).success
    ).toBe(true);
  });
});

describe('ranged tool date limits', () => {
  it('rejects date ranges wider than the shared maximum', () => {
    const start = '2020-01-01';
    const end = '2026-12-31';
    expect(toolDateRangeError(start, end)).toContain(
      String(MAX_TOOL_DATE_RANGE_DAYS)
    );
    expect(
      dailyReportSchema.safeParse({ start_date: start, end_date: end }).success
    ).toBe(false);
    expect(
      GetHealthSummarySchema.safeParse({ start_date: start, end_date: end })
        .success
    ).toBe(false);
    expect(
      exerciseDateRangeSchema.safeParse({ start_date: start, end_date: end })
        .success
    ).toBe(false);
  });

  it('accepts a range within the maximum and rejects reversed ranges', () => {
    expect(
      dailyReportSchema.safeParse({
        start_date: '2026-01-01',
        end_date: '2026-12-31',
      }).success
    ).toBe(true);
    expect(
      GetHealthSummarySchema.safeParse({
        start_date: '2026-01-01',
        end_date: '2026-12-31',
      }).success
    ).toBe(true);
    expect(
      exerciseDateRangeSchema.safeParse({
        start_date: '2026-01-01',
        end_date: '2026-12-31',
      }).success
    ).toBe(true);
    expect(toolDateRangeError('2026-12-31', '2026-01-01')).toContain(
      'on or before'
    );
  });

  it('defers range checks for keywords and timestamps normalized in execute', () => {
    expect(
      exerciseDateRangeSchema.safeParse({
        start_date: '2026-01-01',
        end_date: 'yesterday',
      }).success
    ).toBe(true);
    expect(
      dailyReportSchema.safeParse({
        start_date: '2026-01-01T00:00:00Z',
        end_date: '2026-12-31',
      }).success
    ).toBe(true);
    expect(toolDateRangeError('2026-01-01', 'yesterday')).toBeNull();
    expect(toolDateRangeError('2026-01-01', '2026-01-01t00:00:00')).toBeNull();
  });

  it('requires canonical dates once normalization has run', () => {
    expect(
      toolDateRangeError('2026-01-01', 'yesterday', undefined, {
        allowDeferred: false,
      })
    ).toContain('YYYY-MM-DD');
    expect(
      toolDateRangeError('2026-01-01', '2026-01-01', undefined, {
        allowDeferred: false,
      })
    ).toBeNull();
  });
});

describe('preset failure handling fields (#3834)', () => {
  const exerciseId = '00000000-0000-4000-8000-000000000001';
  const parse = (failures_allowed: unknown) =>
    presetExerciseSchema.safeParse({
      exercise_id: exerciseId,
      failures_allowed,
    });

  it('rejects a boolean or empty string rather than reading it as 0', () => {
    expect(parse(false).success).toBe(false);
    expect(parse(true).success).toBe(false);
    expect(parse('').success).toBe(false);
    expect(parse('  ').success).toBe(false);
  });

  it('accepts 0, numeric strings, null and leaving it out', () => {
    expect(parse(0).data?.failures_allowed).toBe(0);
    expect(parse('2').data?.failures_allowed).toBe(2);
    expect(parse(null).data?.failures_allowed).toBeNull();
    expect(
      presetExerciseSchema.safeParse({ exercise_id: exerciseId }).data
        ?.failures_allowed
    ).toBeUndefined();
  });
});
