import { z } from 'zod';
import {
  CANONICAL_EQUIPMENT,
  CANONICAL_MUSCLES,
  EXERCISE_ALTERNATIVE_MODES,
  EXERCISE_ENTRY_MAX_SETS,
  EXERCISE_MODALITIES,
  EXERCISE_SESSION_MAX_EXERCISES,
  WORKOUT_SESSION_MAX_TOTAL_SETS,
  WORKOUT_PRESET_MAX_TOTAL_SETS,
  HEALTH_ACTIVITY_TYPES,
  type HealthActivityType,
  WORKOUT_FEEDBACK_DIFFICULTIES,
  WORKOUT_FEEDBACK_PAIN_NOTE_MAX_LENGTH,
  RAMP_INCREMENT_MAX_KG,
  AMRAP_BONUS_MULTIPLIER_MAX,
  AMRAP_BONUS_REPS_MAX,
  DELOAD_PERCENT_MAX,
  DELOAD_PERCENT_MIN,
  FAILURES_ALLOWED_MAX,
  REP_RANGE_MIN_MAX,
  REP_STEP_MAX,
  RIR_MAX,
  RIR_MIN,
  WORKOUT_LOCATION_MAX_LENGTH,
  workoutFormatSchema,
} from '@workspace/shared';
import {
  dateSchema,
  flagSchema,
  optionalEntryTimeSchema,
  setTypeEnum,
  paginationSchema,
  splitIdList,
  uuidSchema,
  withDayNote,
} from './common.js';

// Largest values the log_workout set and entry columns hold: integer for
// reps, duration, rest_time and superset_group, DECIMAL(10,2) for set weight.
const PG_INT_MAX = 2_147_483_647;
const SET_WEIGHT_MAX = 99_999_999.99;

/**
 * Which Apple Health / Health Connect activity type the exercise is written as
 * (#1750). Omitted means Automatic (guessed from the name and category).
 */
const healthActivityTypeField = z
  .enum(HEALTH_ACTIVITY_TYPES as [HealthActivityType, ...HealthActivityType[]])
  .optional()
  .describe(
    "Activity type used when writing workouts to Apple Health / Health Connect (e.g. 'walking', 'running_treadmill', 'strength_training'); omit for automatic"
  );

const exerciseSetSchema = z
  .object({
    reps: z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Number of repetitions'),
    weight: z.coerce
      .number()
      .min(-SET_WEIGHT_MAX)
      .max(SET_WEIGHT_MAX)
      .optional()
      .describe(
        'Weight in kg; negative is assistance on a bodyweight exercise'
      ),
    duration: z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Duration in seconds'),
    distance: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Distance in km — cardio sets'),
    rest_time: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Rest time in seconds'),
    set_type: setTypeEnum.default('Working Set'),
    rpe: z.coerce
      .number()
      .min(0)
      .max(10)
      .optional()
      .describe('Rate of Perceived Exertion (0-10 scale, one decimal allowed)'),
    rir: z.coerce
      .number()
      .min(RIR_MIN)
      .max(RIR_MAX)
      .optional()
      .describe('Reps in reserve (0 = failure, 0-10, halves allowed)'),
    notes: z.string().max(1000).optional().describe('Note for this set'),
  })
  .strict();

const searchExercisesSchema = z
  .object({
    action: z.literal('search_exercises'),
    searchTerm: z
      .string()
      .min(1)
      .max(200)
      .describe('Name or part of exercise name'),
    muscleGroup: z
      .string()
      .optional()
      .describe(
        "Muscle group filter (canonical: 'abdominals', 'biceps', 'chest', 'quadriceps', etc.)"
      ),
    equipment: z
      .preprocess(
        splitNameList,
        z.union([
          z.string().trim().min(1).max(100),
          z.array(z.string().trim().min(1).max(100)).max(20),
        ])
      )
      .optional()
      .describe(
        "Equipment filter (canonical: 'barbell', 'dumbbell', 'cable', 'machine', 'body only', etc.)"
      ),
    ...paginationSchema.shape,
  })
  .strict();

// The published input takes an equipment list for create_exercise and
// update_exercise; suggest_alternatives takes the same field as one
// comma-separated string of what the user has. An empty list means the user
// has none, so only exercises needing nothing (or just the body) are left.
function joinEquipmentOwned(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.length > 0 ? value.join(', ') : 'body only';
}

// Models send a list of names as an array, a JSON array string or one
// comma-separated string ("lats, biceps").
export function splitNameList(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text.startsWith('[')) {
    try {
      return JSON.parse(text);
    } catch {
      // Broken JSON, e.g. cut off: left as a string so the list check
      // refuses it, rather than saving a piece of it as a name.
      return text;
    }
  }
  return text
    .split(/[,;\n]+/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

// Muscle and equipment names, as the web and mobile exercise editors take
// them: a canonical name (or a synonym of one, e.g. "Pull-up bar" is
// "body only") or the person's own, such as a named bar. An empty list clears
// the field on update_exercise.
const taxonomyList = (what: string) =>
  z
    .preprocess(
      splitNameList,
      z.array(z.string().trim().min(1).max(100)).max(20)
    )
    .optional()
    .describe(what);
const primaryMusclesField = taxonomyList(
  `Primary muscles worked, e.g. ["lats","biceps"]; use these names: ${CANONICAL_MUSCLES.join(', ')}`
);
const secondaryMusclesField = taxonomyList(
  'Secondary muscles, same names as primary_muscles'
);
const equipmentListField = taxonomyList(
  `Equipment used, e.g. ["barbell"]; use these names: ${CANONICAL_EQUIPMENT.join(', ')} (or the user's own named bar or machine)`
);
const EXERCISE_FORCE_VALUES = ['pull', 'push', 'static'] as const;
const EXERCISE_LEVEL_VALUES = ['beginner', 'intermediate', 'expert'] as const;
const EXERCISE_MECHANIC_VALUES = ['isolation', 'compound'] as const;

type ForceValue = (typeof EXERCISE_FORCE_VALUES)[number];
type LevelValue = (typeof EXERCISE_LEVEL_VALUES)[number];
type MechanicValue = (typeof EXERCISE_MECHANIC_VALUES)[number];

/**
 * Accept any casing variant (e.g. "Pull", "PUSH") and normalize to the
 * lowercase canonical form. Anything else fails: the error message lists the
 * accepted values so the caller knows what to send.
 */
function forceSchema() {
  return z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .refine((v) => (EXERCISE_FORCE_VALUES as readonly string[]).includes(v), {
      message: `Invalid force. Must be one of: ${EXERCISE_FORCE_VALUES.join(', ')}`,
    })
    .transform((v) => v as ForceValue);
}
function levelSchema() {
  return z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .refine((v) => (EXERCISE_LEVEL_VALUES as readonly string[]).includes(v), {
      message: `Invalid level. Must be one of: ${EXERCISE_LEVEL_VALUES.join(', ')}`,
    })
    .transform((v) => v as LevelValue);
}
function mechanicSchema() {
  return z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .refine(
      (v) => (EXERCISE_MECHANIC_VALUES as readonly string[]).includes(v),
      {
        message: `Invalid mechanic. Must be one of: ${EXERCISE_MECHANIC_VALUES.join(', ')}`,
      }
    )
    .transform((v) => v as MechanicValue);
}

// Step-by-step instructions: an array of steps, or one newline-separated text.
function instructionListSchema() {
  return z
    .union([z.string(), z.array(z.string())])
    .transform((v: string | string[]) =>
      (Array.isArray(v) ? v : v.split('\n'))
        .map((s: string) => s.trim())
        .filter(Boolean)
    );
}

const createExerciseSchema = z
  .object({
    action: z.literal('create_exercise'),
    name: z.string().min(1).max(200).describe('Full name for the exercise'),
    category: z
      .string()
      .optional()
      .describe("Category (e.g., 'Strength', 'Cardio', 'Mobility')"),
    calories_per_hour: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Estimated calories burned per hour'),
    description: z
      .string()
      .max(1000)
      .optional()
      .describe('Description of the exercise'),
    modality: z
      .enum(EXERCISE_MODALITIES)
      .optional()
      .describe(
        'Which set editor the exercise uses; defaults to a value derived from the category'
      ),
    // null is Automatic, as is leaving it out.
    health_activity_type: healthActivityTypeField.nullable(),
    force: forceSchema()
      .optional()
      .describe('Force (pull, push, static), case-insensitive'),
    level: levelSchema()
      .optional()
      .describe('Level (beginner, intermediate, expert), case-insensitive'),
    mechanic: mechanicSchema()
      .optional()
      .describe('Mechanic (isolation, compound), case-insensitive'),
    primary_muscles: primaryMusclesField,
    secondary_muscles: secondaryMusclesField,
    equipment: equipmentListField,
    instructions: instructionListSchema()
      .optional()
      .describe(
        'Step-by-step instructions (array of steps or a newline-separated text)'
      ),
    images: z
      .array(z.string())
      .optional()
      .describe('Image URLs or local paths'),
    shared_with_public: z
      .boolean()
      .optional()
      .describe('Share the exercise publicly (default false)'),
  })
  .strict();

const updateExerciseSchema = z
  .object({
    action: z.literal('update_exercise'),
    exercise_id: uuidSchema.optional().describe('UUID of the exercise'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Exact name of the exercise (alternative to ID)'),
    name: z.string().min(1).max(200).optional().describe('New name'),
    category: z.string().min(1).max(100).optional().describe('New category'),
    calories_per_hour: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Estimated calories burned per hour'),
    description: z
      .string()
      .max(1000)
      .optional()
      .describe('Description of the exercise; "" clears it'),
    modality: z
      .enum(EXERCISE_MODALITIES)
      .optional()
      .describe('Which set editor the exercise uses'),
    health_activity_type: healthActivityTypeField
      .nullable()
      .describe(
        'Activity type used when writing workouts to Apple Health / Health Connect; null sets it back to automatic, omit to keep it'
      ),
    force: forceSchema()
      .optional()
      .describe('Force (pull, push, static), case-insensitive'),
    level: levelSchema()
      .optional()
      .describe('Level (beginner, intermediate, expert), case-insensitive'),
    mechanic: mechanicSchema()
      .optional()
      .describe('Mechanic (isolation, compound), case-insensitive'),
    primary_muscles: primaryMusclesField,
    secondary_muscles: secondaryMusclesField,
    equipment: equipmentListField,
    instructions: instructionListSchema()
      .optional()
      .describe(
        'Step-by-step instructions (array of steps or a newline-separated text); [] clears them'
      ),
    images: z
      .array(z.string())
      .optional()
      .describe('Image URLs or local paths; [] clears them'),
    shared_with_public: z
      .boolean()
      .optional()
      .describe('Share the exercise publicly'),
  })
  .strict();

const mergeExercisesSchema = z
  .object({
    action: z.literal('merge_exercises'),
    keep_exercise_id: uuidSchema.describe(
      'UUID of the exercise to keep: your own or a library one'
    ),
    remove_exercise_ids: z
      .preprocess(splitIdList, z.array(uuidSchema).min(1).max(20))
      .describe('UUIDs of your own duplicates to fold into keep_exercise_id'),
  })
  .strict();

// Models send null or "" for fields they don't use; both mean "not set".
// Drop them before a strict check: z.coerce would turn either into 0, and
// rir 0 means "to failure". null is dropped for any key; a blank string only
// for the given keys, so a blank "weigth" still fails the strict schema.
export function dropNotSetFields(
  value: unknown,
  keys: ReadonlySet<string>
): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, field]) =>
        field !== null &&
        !(keys.has(key) && typeof field === 'string' && field.trim() === '')
    )
  );
}

// The published schema lets null and "" through on a log_exercise or
// update_exercise_entry set.
const SET_KEYS = new Set(Object.keys(exerciseSetSchema.shape));
export const exerciseSetInput = z.preprocess(
  (value) => dropNotSetFields(value, SET_KEYS),
  exerciseSetSchema
);

const logExerciseSchema = z
  .object({
    action: z.literal('log_exercise'),
    exercise_id: uuidSchema.optional().describe('UUID of the exercise'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of the exercise (alternative to ID)'),
    entry_date: dateSchema,
    entry_time: optionalEntryTimeSchema,
    duration_minutes: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Duration in minutes'),
    calories_burned: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Calories burned'),
    notes: z.string().max(2000).optional().describe('Additional notes'),
    distance: z.coerce
      .number()
      .min(0)
      .optional()
      .describe(
        "Distance covered, in the user's distance unit (e.g. km) — for cardio"
      ),
    avg_heart_rate: z.coerce
      .number()
      .int()
      .min(0)
      .max(300)
      .optional()
      .describe('Average heart rate in bpm — for cardio'),
    steps: z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Step count for the activity'),
    sets: z
      .union([
        z.array(exerciseSetInput).max(EXERCISE_ENTRY_MAX_SETS),
        z.string(),
      ])
      .nullish()
      .describe('Set details as array or JSON string'),
  })
  .strict();

const listExerciseDiarySchema = z
  .object({
    action: z.literal('list_exercise_diary'),
    entry_date: dateSchema,
  })
  .strict();

const getWorkoutPresetsSchema = z
  .object({
    action: z.literal('get_workout_presets'),
  })
  .strict();

// workout_presets.id is a numeric (SERIAL) primary key, unlike most other
// entities in this tool file which use UUIDs.
const presetIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .describe('Numeric ID of the workout preset');

const PRESET_NAME_LOOKUP =
  'Name of a preset you own or that is family-shared (alternative to ID). Public presets outside those scopes must use preset_id.';

const confirmedSchema = z
  .boolean()
  .optional()
  .describe(
    'Must be true to apply the mutation. If omitted or false, the tool returns a confirmation prompt and does not change anything.'
  );

const getWorkoutPresetSchema = z
  .object({
    action: z.literal('get_workout_preset'),
    preset_id: presetIdSchema.optional(),
    preset_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(PRESET_NAME_LOOKUP),
  })
  .strict();

// A preset's saved sets. Same shape as exerciseSetSchema minus rpe, which
// diary sets support but workout_preset_exercise_sets has no column for.
export const presetSetSchema = z
  .object({
    set_type: setTypeEnum.default('Working Set'),
    reps: z.coerce.number().int().min(0).optional(),
    weight: z.coerce.number().min(0).optional().describe('Weight in kg'),
    duration: z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Duration in seconds'),
    distance: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Distance in km — cardio sets'),
    rest_time: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Rest time in seconds'),
    notes: z.string().max(1000).optional().describe('Note for this set'),
  })
  .strict();

// Between-session progression and the within-session ramp. On
// update_workout_preset a field left out keeps the preset's current value
// (matched by exercise_id); null clears it.
const presetProgressionFields = {
  progression_mode: z
    .enum(['rep_goal', 'fixed', 'step_load', 'manual', 'double_progression'])
    .nullable()
    .optional()
    .describe(
      'Between-session overload: rep_goal (total reps across working sets), fixed (reps per set), step_load (raise reps at the same load), double_progression (reps per set climb from rep_range_min to rep_goal, then the weight goes up and the sets start at rep_range_min again), manual (off)'
    ),
  rep_goal: z.coerce
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .describe(
      'Total reps (rep_goal/step_load) or reps per set (fixed); for double_progression the top of the rep range'
    ),
  rep_range_min: z.coerce
    .number()
    .int()
    .positive()
    .max(REP_RANGE_MIN_MAX)
    .nullable()
    .optional()
    .describe(
      'double_progression only: bottom of the rep range, below rep_goal. Null = 8 (and a null rep_goal = 12)'
    ),
  rep_step: z.coerce
    .number()
    .int()
    .positive()
    .max(REP_STEP_MAX)
    .nullable()
    .optional()
    .describe(
      'double_progression only: reps each working set goes up by per session. Null = 1'
    ),
  increment_type: z
    .enum(['weight', 'reps'])
    .nullable()
    .optional()
    .describe('What goes up once the goal is met'),
  increment_value: z.coerce
    .number()
    .positive()
    .nullable()
    .optional()
    .describe(
      'Amount added next session once the goal is met: kg when increment_type is weight, reps otherwise'
    ),
  equipment_brand: z
    .string()
    .max(100)
    .nullable()
    .optional()
    .describe('Equipment or machine brand'),
  ramp_increment: z.coerce
    .number()
    .min(-RAMP_INCREMENT_MAX_KG)
    .max(RAMP_INCREMENT_MAX_KG)
    .nullable()
    .optional()
    .describe(
      'Optional per-set ramp in kg within ONE session: each successive working set is pre-filled this much heavier than the first (negative = back-off sets ramp down). Warm-up and drop sets are skipped. Not the between-session progression increment.'
    ),
  // 0 is a real setting (deload after the first miss), so a boolean or an
  // empty string must not coerce to it; null stays the way to turn it off.
  failures_allowed: z
    .preprocess(
      (value) =>
        typeof value === 'boolean' ||
        (typeof value === 'string' && value.trim() === '')
          ? Number.NaN
          : value,
      z.coerce
        .number()
        .int()
        .min(0)
        .max(FAILURES_ALLOWED_MAX)
        .nullable()
        .optional()
    )
    .describe(
      'Weight progression only: consecutive sessions that may miss the goal (holding the weight) before a deload; 0 deloads after the first miss. Null = off (the weight just holds)'
    ),
  deload_percent: z.coerce
    .number()
    .min(DELOAD_PERCENT_MIN)
    .max(DELOAD_PERCENT_MAX)
    .nullable()
    .optional()
    .describe(
      'Percent taken off the weight on a deload, rounded down to a loadable weight. Null = 10 (5 for double_progression)'
    ),
  amrap_bonus_reps: z.coerce
    .number()
    .int()
    .positive()
    .max(AMRAP_BONUS_REPS_MAX)
    .nullable()
    .optional()
    .describe(
      'Weight progression only: reps on the last working set, when it is an AMRAP (or failure) set, that earn a larger increment. Null = off'
    ),
  amrap_bonus_multiplier: z.coerce
    .number()
    .gt(1)
    .max(AMRAP_BONUS_MULTIPLIER_MAX)
    .nullable()
    .optional()
    .describe('Multiple of increment_value the AMRAP bonus adds. Null = 2'),
};

// One exercise entry within a preset. Exercises that share the same
// superset_group are performed back-to-back as a superset.
export const presetExerciseSchema = z
  .object({
    exercise_id: uuidSchema,
    superset_group: z.coerce
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        'Exercises sharing the same superset_group number are grouped as a superset'
      ),
    ...presetProgressionFields,
    sets: z
      .array(presetSetSchema)
      .max(EXERCISE_ENTRY_MAX_SETS)
      .optional()
      .describe('Planned sets for this exercise in the preset'),
  })
  .strict()
  // Same rule as the REST preset schema: a rep increment is a whole number.
  // Step-load always raises reps, whatever increment_type says.
  .superRefine((val, ctx) => {
    const repsIncrement =
      val.increment_type === 'reps' || val.progression_mode === 'step_load';
    if (
      repsIncrement &&
      typeof val.increment_value === 'number' &&
      !Number.isInteger(val.increment_value)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Rep increment must be a whole number',
        path: ['increment_value'],
      });
    }
    if (
      val.progression_mode === 'double_progression' &&
      typeof val.rep_goal === 'number' &&
      typeof val.rep_range_min === 'number' &&
      val.rep_range_min >= val.rep_goal
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'rep_range_min must be below rep_goal',
        path: ['rep_range_min'],
      });
    }
    if (
      val.progression_mode === 'double_progression' &&
      typeof val.rep_goal === 'number' &&
      val.rep_goal < 2
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'A double_progression rep_goal needs room for a range (2 or more)',
        path: ['rep_goal'],
      });
    }
  });

export const presetExerciseArraySchema = z
  .array(presetExerciseSchema)
  .max(EXERCISE_SESSION_MAX_EXERCISES)
  .superRefine((exercises, ctx) => {
    const totalSets = exercises.reduce(
      (total, exercise) => total + (exercise.sets?.length ?? 0),
      0
    );
    if (totalSets > WORKOUT_PRESET_MAX_TOTAL_SETS) {
      ctx.addIssue({
        code: 'custom',
        message: `Workout preset may contain at most ${WORKOUT_PRESET_MAX_TOTAL_SETS} sets in all.`,
      });
    }
  });

const presetExercisesInputSchema = z
  .union([presetExerciseArraySchema, z.string()])
  .describe(
    'Exercises as an array of objects or a JSON string; each item is {exercise_id, sets?, superset_group?, progression_mode?, rep_goal?, increment_type?, increment_value?, equipment_brand?, ramp_increment?, failures_allowed?, deload_percent?, amrap_bonus_reps?, amrap_bonus_multiplier?, rep_range_min?, rep_step?}'
  );

export type PresetExerciseInput = z.infer<typeof presetExerciseSchema>;

export const wodScoreInputSchema = z
  .object({
    score_type: z.enum(['time', 'rounds_reps', 'total_reps', 'completion']),
    rounds_completed: z.coerce.number().int().min(0).optional().nullable(),
    reps_completed: z.coerce.number().int().min(0).optional().nullable(),
    elapsed_seconds: z.coerce.number().int().min(0).optional().nullable(),
    status: z.enum(['rx', 'scaled']).optional().nullable(),
    scaling_notes: z.string().max(1000).optional().nullable(),
  })
  .strict();

export type WodScoreInput = z.infer<typeof wodScoreInputSchema>;

const workoutLocationSchema = z
  .string()
  .trim()
  .min(1)
  .max(WORKOUT_LOCATION_MAX_LENGTH)
  .optional()
  .describe(
    'Gym / location name for this session (free text, e.g. "Home gym")'
  );

const logWorkoutPresetSchema = z
  .object({
    action: z.literal('log_workout_preset'),
    preset_id: presetIdSchema.optional(),
    preset_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(PRESET_NAME_LOOKUP),
    entry_date: dateSchema,
    wod_score: z
      .union([wodScoreInputSchema, z.string()])
      .optional()
      .describe(
        'WOD / Interval result score (e.g. { score_type: "rounds_reps", rounds_completed: 7, reps_completed: 12, status: "rx" })'
      ),
    location: workoutLocationSchema,
  })
  .strict();

// "" or whitespace: log_workout drops it as not set before its strict check.
const blankSchema = z.string().regex(/^\s*$/);

// A log_workout set. Weight may be negative: assistance on a bodyweight
// exercise (assisted pull-up at -20 kg). The entry insert rejects a negative
// weight once it knows the exercise is not a bodyweight one.
// z.coerce turns false into 0 and [5] into 5. In a JSON-string list nothing
// checks the type before this schema, so take only a number or a string.
const numberInput = <T extends z.ZodType>(schema: T) =>
  z
    .preprocess(
      (value) =>
        typeof value === 'number' || typeof value === 'string'
          ? value
          : Number.NaN,
      schema
    )
    .optional();

const { distance, rpe, rir } = exerciseSetSchema.shape;

export const workoutSetSchema = exerciseSetSchema.extend({
  reps: numberInput(z.coerce.number().int().min(0).max(PG_INT_MAX)).describe(
    'Number of repetitions'
  ),
  weight: numberInput(
    z.coerce.number().min(-SET_WEIGHT_MAX).max(SET_WEIGHT_MAX)
  ).describe('Weight in kg; negative is assistance on a bodyweight exercise'),
  duration: numberInput(
    z.coerce.number().int().min(0).max(PG_INT_MAX)
  ).describe('Duration in seconds'),
  distance: numberInput(distance.unwrap()).describe(
    'Distance in km — cardio sets'
  ),
  rest_time: numberInput(
    z.coerce.number().int().min(0).max(PG_INT_MAX)
  ).describe('Rest time in seconds'),
  rpe: numberInput(rpe.unwrap()).describe('RPE 0-10'),
  rir: numberInput(rir.unwrap()).describe('Reps in reserve'),
});

// Most exercises one log_workout call may log.
export const LOG_WORKOUT_MAX_EXERCISES = 30;

export const workoutExerciseSchema = z
  .object({
    exercise_id: uuidSchema.optional().describe('UUID of the exercise'),
    exercise_name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Name of the exercise (alternative to ID); case, punctuation and English plural -s are ignored'
      ),
    notes: z.string().max(2000).optional().describe('Note for this exercise'),
    distance: numberInput(z.coerce.number().min(0)).describe(
      'Distance in km — cardio'
    ),
    avg_heart_rate: numberInput(
      z.coerce.number().int().min(0).max(300)
    ).describe('Average heart rate in bpm — cardio'),
    duration_minutes: numberInput(z.coerce.number().min(0)).describe(
      'Duration in minutes'
    ),
    calories_burned: numberInput(z.coerce.number().min(0)).describe(
      'Calories burned'
    ),
    superset_group: numberInput(
      z.coerce.number().int().min(1).max(PG_INT_MAX)
    ).describe('Exercises sharing the same number are a superset'),
    sets: z.array(workoutSetSchema).max(100).optional(),
  })
  .strict()
  .refine((value) => value.exercise_id || value.exercise_name, {
    message: 'Each exercise needs exercise_id or exercise_name',
  });

export type WorkoutExerciseInput = z.infer<typeof workoutExerciseSchema>;

export const workoutExercisesSchema = z
  .array(workoutExerciseSchema)
  .min(1)
  .max(LOG_WORKOUT_MAX_EXERCISES)
  .refine(
    (exercises) =>
      exercises.reduce(
        (sum, exercise) => sum + (exercise.sets?.length ?? 0),
        0
      ) <= WORKOUT_SESSION_MAX_TOTAL_SETS,
    {
      message: `A workout session may contain at most ${WORKOUT_SESSION_MAX_TOTAL_SETS} sets in total.`,
    }
  );

// True unless the value starts with a YYYY-MM-DD that is not a real day.
function isCalendarDay(value: string): boolean {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
  if (!day) return true;
  const parsed = new Date(`${day}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
  );
}

const logWorkoutSchema = z
  .object({
    action: z.literal('log_workout'),
    // The day regex lets 2026-02-30 through; catch it here, before any
    // exercise is created, not as a database error after.
    entry_date: dateSchema.refine(isCalendarDay, 'Date is not a real day'),
    entry_time: optionalEntryTimeSchema,
    name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of the session; defaults to "Workout"'),
    notes: z.string().max(2000).optional().describe('Note for the session'),
    location: workoutLocationSchema,
    create_if_missing: flagSchema
      .optional()
      .default(false)
      .describe(
        'If true, an exercise_name with no matching name (case, punctuation and English plural -s ignored) is created as a custom exercise; not when logging for a family member'
      ),
    // Items are checked in the handler with workoutExercisesSchema: inside a
    // union, a bad set field would only say "Invalid input".
    exercises: z
      .union([
        z.array(z.unknown()).max(EXERCISE_SESSION_MAX_EXERCISES),
        z.string(),
      ])
      .describe('Exercises as an array or JSON string, in the order done'),
  })
  .strict();

const updateExerciseEntrySchema = z
  .object({
    action: z.literal('update_exercise_entry'),
    entry_id: uuidSchema.describe('UUID of the exercise entry to update'),
    entry_date: dateSchema
      .optional()
      .describe(withDayNote('New date for the entry (YYYY-MM-DD)')),
    entry_time: optionalEntryTimeSchema,
    duration_minutes: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Duration in minutes'),
    calories_burned: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Calories burned'),
    notes: z.string().max(2000).optional().describe('Additional notes'),
    distance: z.coerce
      .number()
      .min(0)
      .optional()
      .describe(
        "Distance covered, in the user's distance unit (e.g. km) — for cardio"
      ),
    avg_heart_rate: z.coerce
      .number()
      .int()
      .min(0)
      .max(300)
      .optional()
      .describe('Average heart rate in bpm — for cardio'),
    steps: z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Step count for the activity'),
    sets: z
      .union([
        z.array(exerciseSetInput).max(EXERCISE_ENTRY_MAX_SETS),
        z.string(),
      ])
      .nullish()
      .describe(
        'Replacement set details as array or JSON string; replaces all existing sets when provided'
      ),
  })
  .strict();

const deleteExerciseEntrySchema = z
  .object({
    action: z.literal('delete_exercise_entry'),
    entry_id: uuidSchema.describe('UUID of the exercise entry to delete'),
  })
  .strict();

const getExerciseDetailsSchema = z
  .object({
    action: z.literal('get_exercise_details'),
    exercise_id: uuidSchema.optional().describe('UUID of the exercise'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of the exercise (alternative to ID)'),
  })
  .strict();

const duplicateExerciseSchema = z
  .object({
    action: z.literal('duplicate_exercise'),
    exercise_id: uuidSchema.optional().describe('UUID of the exercise to copy'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Exact name of the exercise to copy (alternative to ID)'),
    name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name for the copy; defaults to "<original name> (copy)"'),
  })
  .strict();

/**
 * Search the Free Exercise DB library for an exercise sheet (read-only).
 * `exercise_id` is the free-exercise-db id (e.g. `Barbell_Bench_Press`).
 */
const searchFreeExerciseDbSchema = z
  .object({
    action: z.literal('search_free_exercise_db'),
    searchTerm: z
      .string()
      .min(1)
      .max(200)
      .describe('Name or part of exercise name to search for'),
    muscleGroup: z
      .string()
      .optional()
      .describe(
        "Muscle group filter (canonical: 'abdominals', 'biceps', 'chest', 'quadriceps', etc.)"
      ),
    equipment: z
      .string()
      .optional()
      .describe(
        "Equipment filter (canonical: 'barbell', 'dumbbell', 'cable', 'machine', 'body only', etc.)"
      ),
    ...paginationSchema.shape,
  })
  .strict();

/**
 * Import an exercise sheet from the Free Exercise DB as the user's own
 * custom exercise. `free_exercise_db_id` is the free-exercise-db id (NOT a
 * UUID: the flat input schema types `exercise_id` as a uuid, so this action
 * carries its own field); the import is idempotent (re-importing returns the
 * existing copy).
 */
const importFreeExerciseDbSchema = z
  .object({
    action: z.literal('import_free_exercise_db'),
    free_exercise_db_id: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'Free Exercise DB id of the exercise to import (e.g. "Barbell_Bench_Press"), as returned by search_free_exercise_db'
      ),
  })
  .strict();

const createWorkoutPresetSchema = z
  .object({
    action: z.literal('create_workout_preset'),
    name: z.string().min(1).max(200).describe('Name of the workout preset'),
    description: z
      .string()
      .max(1000)
      .optional()
      .describe('Description for the preset'),
    is_public: z
      .boolean()
      .optional()
      .describe('Whether the preset is shared publicly'),
    workout_format: workoutFormatSchema
      .optional()
      .default('standard')
      .describe(
        'Workout structure / timer format: "standard" (default), "interval", "tabata", "amrap", "emom", or "for_time"'
      ),
    time_cap_seconds: z.coerce
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        'Time cap in seconds (required for AMRAP, optional for For Time / EMOM)'
      ),
    exercises: presetExercisesInputSchema,
  })
  .strict();

const updateWorkoutPresetSchema = z
  .object({
    action: z.literal('update_workout_preset'),
    preset_id: presetIdSchema.describe('ID of the workout preset to update'),
    confirmed: confirmedSchema,
    name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('New name for the preset'),
    description: z
      .string()
      .max(1000)
      .optional()
      .describe('New description for the preset'),
    is_public: z
      .boolean()
      .optional()
      .describe('Whether the preset is shared publicly'),
    workout_format: workoutFormatSchema
      .optional()
      .describe(
        'Workout structure / timer format: "standard", "interval", "tabata", "amrap", "emom", or "for_time"'
      ),
    time_cap_seconds: z.coerce
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Time cap in seconds'),
    exercises: presetExercisesInputSchema
      .optional()
      .describe(
        'Replacement exercises as an array of objects or a JSON string; when provided, REPLACES the entire exercise list, ' +
          'so call get_workout_preset first and include every exercise that should remain (not just the ones being changed). ' +
          'Each item is {exercise_id, sets?, superset_group?, progression_mode?, rep_goal?, increment_type?, increment_value?, equipment_brand?, ramp_increment?, failures_allowed?, deload_percent?, amrap_bonus_reps?, amrap_bonus_multiplier?, rep_range_min?, rep_step?}'
      ),
  })
  .strict();

const deleteWorkoutPresetSchema = z
  .object({
    action: z.literal('delete_workout_preset'),
    preset_id: presetIdSchema.describe('ID of the workout preset to delete'),
    confirmed: confirmedSchema,
  })
  .strict();

const getExerciseProgressSchema = z
  .object({
    action: z.literal('get_exercise_progress'),
    exercise_id: uuidSchema.optional().describe('UUID of the exercise'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of the exercise (alternative to ID)'),
    start_date: dateSchema
      .optional()
      .describe(withDayNote('Start date for progress tracking')),
    end_date: dateSchema
      .optional()
      .describe(withDayNote('End date for progress tracking')),
    ...paginationSchema.shape,
  })
  .strict();

const suggestAlternativesSchema = z
  .object({
    action: z.literal('suggest_alternatives'),
    exercise_id: uuidSchema.optional().describe('UUID of the exercise'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of the exercise (alternative to ID)'),
    alternative_mode: z
      .enum(EXERCISE_ALTERNATIVE_MODES)
      .optional()
      .describe(
        'similar (default) prefers the same equipment; different_equipment only returns exercises using none of its equipment'
      ),
    equipment: z
      .preprocess(joinEquipmentOwned, z.string().max(500).optional())
      .describe(
        "Comma-separated equipment the user has (e.g. 'dumbbell, bands'); results need nothing else"
      ),
    avoid_muscles: z
      .string()
      .max(500)
      .optional()
      .describe(
        "Comma-separated muscles to avoid, e.g. for an injury ('shoulders')"
      ),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

const rateWorkoutSchema = z
  .object({
    action: z.literal('rate_workout'),
    entry_id: uuidSchema.describe(
      'Exercise diary entry UUID (from list_exercise_diary); identifies the workout session it belongs to'
    ),
    scope: z
      .enum(['session', 'exercise'])
      .default('session')
      .describe(
        'session (default) rates the whole workout; exercise rates only this exercise'
      ),
    difficulty: z
      .enum(WORKOUT_FEEDBACK_DIFFICULTIES)
      .nullable()
      .optional()
      .describe('too_easy | just_right | too_hard'),
    pain: z
      .boolean()
      .optional()
      .describe(
        'Pain or discomfort was felt; omit to keep what is already recorded'
      ),
    pain_note: z
      .string()
      .max(WORKOUT_FEEDBACK_PAIN_NOTE_MAX_LENGTH)
      .optional()
      .describe('What hurt (implies pain=true)'),
  })
  .strict()
  .refine((value) => value.pain !== false || !value.pain_note, {
    message: 'pain_note cannot be combined with pain=false',
    path: ['pain_note'],
  });

const getWorkoutCoachingSchema = z
  .object({
    action: z.literal('get_workout_coaching'),
    exercise_id: uuidSchema.optional().describe('UUID of one exercise'),
    exercise_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of one exercise (alternative to ID)'),
    preset_id: z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .describe('Workout preset ID — coaching for every exercise in it'),
    preset_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(PRESET_NAME_LOOKUP),
  })
  .strict();

export const manageExerciseSchema = z.discriminatedUnion('action', [
  searchExercisesSchema,
  createExerciseSchema,
  updateExerciseSchema,
  mergeExercisesSchema,
  logExerciseSchema,
  listExerciseDiarySchema,
  getWorkoutPresetsSchema,
  getWorkoutPresetSchema,
  logWorkoutPresetSchema,
  logWorkoutSchema,
  updateExerciseEntrySchema,
  deleteExerciseEntrySchema,
  getExerciseDetailsSchema,
  duplicateExerciseSchema,
  createWorkoutPresetSchema,
  updateWorkoutPresetSchema,
  deleteWorkoutPresetSchema,
  getExerciseProgressSchema,
  suggestAlternativesSchema,
  rateWorkoutSchema,
  getWorkoutCoachingSchema,
  searchFreeExerciseDbSchema,
  importFreeExerciseDbSchema,
]);

export type ManageExerciseInput = z.infer<typeof manageExerciseSchema>;

// Flat input shape published to the LLM as `inputSchema`. See comment on
// manageFoodInput in ./food.js for the rationale. Runtime validation still
// uses manageExerciseSchema in the tool handler via safeParse.
// A number field on a flat exercises item or set.
const flatSetMetric = z.union([z.number(), z.string(), z.boolean()]).nullish();

export const manageExerciseInput = z.object({
  action: z
    .enum([
      'search_exercises',
      'create_exercise',
      'update_exercise',
      'merge_exercises',
      'log_exercise',
      'list_exercise_diary',
      'get_workout_presets',
      'get_workout_preset',
      'log_workout_preset',
      'log_workout',
      'update_exercise_entry',
      'delete_exercise_entry',
      'get_exercise_details',
      'duplicate_exercise',
      'create_workout_preset',
      'update_workout_preset',
      'delete_workout_preset',
      'get_exercise_progress',
      'suggest_alternatives',
      'rate_workout',
      'get_workout_coaching',
      'search_free_exercise_db',
      'import_free_exercise_db',
    ])
    .optional()
    .describe(
      'Optional action to perform (server infers if omitted); see tool description for per-action fields.'
    ),
  // identity
  exercise_id: uuidSchema
    .optional()
    .describe(
      'Exercise UUID. REQUIRED for "log_exercise" if exercise_name is not provided.'
    ),
  free_exercise_db_id: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'For import_free_exercise_db: the Free Exercise DB id (NOT a UUID), exactly as returned by search_free_exercise_db.'
    ),
  exercise_name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Exercise name (e.g. "Walking", "Running", "Squats"). REQUIRED for "log_exercise" if exercise_id is not provided.'
    ),
  exercises: z
    .union([
      z
        .array(
          // Loose: unknown keys reach the handler, where log_workout's strict
          // schema rejects them and preset calls drop them as before.
          z.looseObject({
            // exercise_id is required for presets; log_workout also takes
            // exercise_name. Each action's own schema enforces its rule.
            // The log_workout-only fields have no bounds here: preset calls
            // drop them, and log_workout validates them in its handler, so an
            // out-of-range value on a preset call is ignored as it was before.
            // null counts as not set; it is dropped before the handler's
            // strict check.
            exercise_id: z.union([uuidSchema, blankSchema]).nullish(),
            exercise_name: z.string().nullish(),
            notes: z.string().nullish(),
            // Numbers take booleans too, as the old preset schema did (it
            // coerced them, or dropped keys it didn't know); log_workout rejects
            // them in its own schema.
            duration_minutes: flatSetMetric.describe('Minutes'),
            calories_burned: flatSetMetric.describe('kcal'),
            distance: flatSetMetric,
            avg_heart_rate: flatSetMetric.describe('bpm'),
            superset_group: flatSetMetric,
            ...presetProgressionFields,
            sets: z
              .array(
                // No coercion here: z.coerce turns a null into 0, and on
                // log_workout null means "not set". The action's own schema
                // coerces and checks bounds.
                z.looseObject({
                  set_type: z.union([setTypeEnum, blankSchema]).nullish(),
                  reps: flatSetMetric,
                  weight: flatSetMetric,
                  duration: flatSetMetric,
                  distance: flatSetMetric,
                  rest_time: flatSetMetric,
                  rpe: flatSetMetric.describe('0-10'),
                  rir: flatSetMetric.describe(`${RIR_MIN}-${RIR_MAX}`),
                  // The action's own schema limits the length, after a
                  // blank note is dropped.
                  notes: z.string().nullish(),
                })
              )
              .max(EXERCISE_ENTRY_MAX_SETS)
              // null or "" is "not set" on log_workout; presets reject it.
              .or(blankSchema)
              .nullish(),
          })
        )
        .max(EXERCISE_SESSION_MAX_EXERCISES),
      z.string(),
    ])
    .optional()
    .describe(
      'Exercises as array of objects or JSON string — for log_workout / create_workout_preset / update_workout_preset. ' +
        'On log_workout each item is {exercise_id?|exercise_name?, notes?, duration_minutes?, calories_burned?, distance? (km), avg_heart_rate?, superset_group?, sets?:[{reps,weight,duration,distance,rest_time,set_type,rpe,rir,notes}]}, in the order done; null or "" means not set. ' +
        'On update_workout_preset this REPLACES the full exercise list, so call get_workout_preset first and include every exercise that should remain. ' +
        'Each item is {exercise_id, sets?:[{reps,weight,duration,distance,rest_time,set_type,notes}], superset_group?, progression_mode?, rep_goal?, increment_type?, increment_value?, equipment_brand?, ramp_increment?, failures_allowed?, deload_percent?, amrap_bonus_reps?, amrap_bonus_multiplier?, rep_range_min?, rep_step?}; items sharing the same superset_group are grouped as a superset. ' +
        'progression_* / increment_* are between-session overload (increment_value is kg for weight); failures_allowed + deload_percent deload a lift after repeated missed sessions, and amrap_bonus_reps + amrap_bonus_multiplier give a bigger jump after a strong last AMRAP set. ramp_increment is kg added to each successive working set within ONE session (negative ramps down). ' +
        'On update, a progression or ramp field left out keeps the current value; null clears it.'
    ),
  name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Name — for create_exercise / create_workout_preset / update_workout_preset, the new name for update_exercise, or the session name for log_workout'
    ),
  // search
  searchTerm: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('Search term — required for search_exercises'),
  muscleGroup: z
    .string()
    .optional()
    .describe("Muscle group filter (e.g., 'Chest')"),
  equipment: z
    .union([
      z.string().trim().max(500),
      z.array(z.string().trim().min(1).max(100)).max(20),
    ])
    .optional()
    .describe(
      "Equipment filter (e.g., 'Dumbbell', 'None') for search_exercises; comma-separated equipment the user has for suggest_alternatives; the exercise's equipment list for create_exercise / update_exercise (e.g. [\"barbell\"])"
    ),
  primary_muscles: z
    .union([z.array(z.string()), z.string()])
    .optional()
    .describe(
      `Primary muscles for create_exercise / update_exercise, e.g. ["lats","biceps"]; names: ${CANONICAL_MUSCLES.join(', ')}`
    ),
  secondary_muscles: z
    .union([z.array(z.string()), z.string()])
    .optional()
    .describe('Secondary muscles for create_exercise / update_exercise'),
  keep_exercise_id: uuidSchema
    .optional()
    .describe('For merge_exercises: the exercise to keep'),
  remove_exercise_ids: z
    .union([z.array(uuidSchema), z.string()])
    .optional()
    .describe(
      'For merge_exercises: your own duplicate exercises to fold into keep_exercise_id'
    ),
  alternative_mode: z
    .enum(EXERCISE_ALTERNATIVE_MODES)
    .optional()
    .describe(
      'For suggest_alternatives: similar (default) or different_equipment'
    ),
  avoid_muscles: z
    .string()
    .optional()
    .describe(
      'For suggest_alternatives: comma-separated muscles to avoid (injury)'
    ),
  // workout feedback
  scope: z
    .enum(['session', 'exercise'])
    .optional()
    .describe(
      'For rate_workout: session (default) rates the whole workout, exercise only this entry'
    ),
  difficulty: z
    .enum(WORKOUT_FEEDBACK_DIFFICULTIES)
    .nullable()
    .optional()
    .describe('For rate_workout: too_easy | just_right | too_hard'),
  pain: z
    .boolean()
    .optional()
    .describe('For rate_workout: pain or discomfort was felt'),
  pain_note: z
    .string()
    .max(WORKOUT_FEEDBACK_PAIN_NOTE_MAX_LENGTH)
    .optional()
    .describe('For rate_workout: what hurt (only with pain=true)'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Pagination limit'),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Pagination offset'),
  // create
  category: z
    .string()
    .optional()
    .describe(
      "Exercise category (e.g., 'Strength', 'Cardio', 'Mobility'). Use Mobility for stretching and mobility drills."
    ),
  calories_per_hour: z.coerce
    .number()
    .min(0)
    .optional()
    .describe('Estimated calories burned per hour'),
  description: z
    .string()
    .max(1000)
    .optional()
    .describe(
      'Description — of the exercise for create_exercise, or of the preset for create_workout_preset / update_workout_preset'
    ),
  modality: z
    .enum(EXERCISE_MODALITIES)
    .optional()
    .describe(
      'Which set editor the exercise uses; defaults to a value derived from the category'
    ),
  health_activity_type: healthActivityTypeField
    .nullable()
    .describe(
      "Activity type used when writing workouts to Apple Health / Health Connect (e.g. 'walking', 'running_treadmill', 'strength_training'); omit for automatic, or null in update_exercise to set it back to automatic"
    ),
  // attributes create_exercise and update_exercise both take (muscles and
  // equipment are above, resolved by resolveExerciseMetadata)
  force: forceSchema()
    .optional()
    .describe(
      'For create_exercise / update_exercise: pull | push | static (case-insensitive, stored lowercase)'
    ),
  level: levelSchema()
    .optional()
    .describe(
      'For create_exercise / update_exercise: beginner | intermediate | expert (case-insensitive, stored lowercase)'
    ),
  mechanic: mechanicSchema()
    .optional()
    .describe(
      'For create_exercise / update_exercise: isolation | compound (case-insensitive, stored lowercase)'
    ),
  instructions: instructionListSchema()
    .optional()
    .describe(
      'For create_exercise / update_exercise: step-by-step instructions (array of steps or newline-separated string)'
    ),
  images: z
    .array(z.string())
    .optional()
    .describe(
      'For create_exercise / update_exercise: image URLs or local paths'
    ),
  shared_with_public: z
    .boolean()
    .optional()
    .describe(
      'For create_exercise / update_exercise: share the exercise publicly (default false)'
    ),
  // log
  entry_date: dateSchema
    .optional()
    .describe(withDayNote('Date for the entry (YYYY-MM-DD)')),
  entry_time: optionalEntryTimeSchema,
  duration_minutes: z.coerce
    .number()
    .min(0)
    .optional()
    .describe('Duration in minutes'),
  calories_burned: z.coerce
    .number()
    .min(0)
    .optional()
    .describe('Calories burned'),
  notes: z
    .string()
    .max(2000)
    .optional()
    .describe(
      'Additional notes; for log_workout the note on the whole session'
    ),
  distance: z.coerce
    .number()
    .min(0)
    .optional()
    .describe(
      "Distance covered, in the user's distance unit (e.g. km) — cardio, for log/update"
    ),
  avg_heart_rate: z.coerce
    .number()
    .int()
    .min(0)
    .max(300)
    .optional()
    .describe('Average heart rate in bpm — cardio, for log/update'),
  steps: z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Step count for the activity — for log/update'),
  sets: z
    .union([
      z
        .array(
          // null or "" means not set; the action schemas drop them, since
          // z.coerce would make either 0.
          z.object({
            reps: z
              .union([blankSchema, z.coerce.number().int().min(0)])
              .nullish(),
            weight: z
              .union([
                blankSchema,
                z.coerce.number().min(-SET_WEIGHT_MAX).max(SET_WEIGHT_MAX),
              ])
              .nullish()
              .describe(
                'Weight in kg; negative is assistance, only on a bodyweight_reps exercise'
              ),
            duration: z
              .union([blankSchema, z.coerce.number().int().min(0)])
              .nullish(),
            distance: z
              .union([blankSchema, z.coerce.number().min(0)])
              .nullish(),
            rest_time: z
              .union([blankSchema, z.coerce.number().min(0)])
              .nullish(),
            set_type: z.union([setTypeEnum, blankSchema]).nullish(),
            rpe: z
              .union([blankSchema, z.coerce.number().min(0).max(10)])
              .nullish(),
            rir: z
              .union([blankSchema, z.coerce.number().min(RIR_MIN).max(RIR_MAX)])
              .nullish(),
            notes: z.string().max(1000).nullish(),
          })
        )
        .max(EXERCISE_ENTRY_MAX_SETS),
      z.string(),
    ])
    .nullish()
    .describe(
      'Set details as array of objects or JSON string; per-set fields include rpe, rir and notes; a null or "" field means not set'
    ),
  // presets
  preset_id: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Workout preset ID — for log_workout_preset / update_workout_preset / delete_workout_preset / get_workout_coaching'
    ),
  preset_name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(PRESET_NAME_LOOKUP),
  is_public: z
    .boolean()
    .optional()
    .describe(
      'Whether the workout preset is shared publicly — for create_workout_preset / update_workout_preset'
    ),
  workout_format: workoutFormatSchema
    .optional()
    .describe(
      'Workout structure / timer format ("standard", "interval", "tabata", "amrap", "emom", "for_time") — for create_workout_preset / update_workout_preset'
    ),
  time_cap_seconds: z.coerce
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      'Time cap in seconds — for create_workout_preset / update_workout_preset'
    ),
  wod_score: z
    .union([wodScoreInputSchema, z.string()])
    .optional()
    .describe(
      'WOD / Interval score results — for log_workout_preset ({score_type, rounds_completed?, reps_completed?, elapsed_seconds?, status?, scaling_notes?})'
    ),
  location: z
    .string()
    .max(WORKOUT_LOCATION_MAX_LENGTH)
    .optional()
    .describe('Gym / location name — for log_workout_preset / log_workout'),
  create_if_missing: flagSchema
    .optional()
    .describe(
      'For log_workout: create an exercise_name that has no matching name as a custom exercise'
    ),
  confirmed: z
    .boolean()
    .optional()
    .describe(
      'Must be true to apply update_workout_preset or delete_workout_preset. If omitted or false, the tool returns a confirmation prompt and does not change anything.'
    ),
  // entry management
  entry_id: uuidSchema
    .optional()
    .describe(
      'Exercise diary entry UUID — for update_exercise_entry / delete_exercise_entry / rate_workout'
    ),
  // progress range
  start_date: dateSchema
    .optional()
    .describe(withDayNote('Start date for progress tracking')),
  end_date: dateSchema
    .optional()
    .describe(withDayNote('End date for progress tracking')),
});
