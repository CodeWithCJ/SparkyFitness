import { z } from 'zod';
import {
  MAX_ADJUST_WORKOUTS,
  MAX_EASE_PERCENT,
  MAX_CUSTOM_PROGRAM_WORKOUTS,
  MAX_INTERVAL_ROUNDS,
  MAX_PUSH_PERCENT,
  runDayStringSchema,
  runProgramActivitySchema,
  runProgramHeartRateSchema,
  runProgramPaceSchema,
  STEP_EFFORTS,
} from '@workspace/shared';
import { clearedAsNull, nullFrom, withDayNote } from './common.js';

export const RUN_PROGRAM_ACTIONS = [
  'get_run_program',
  'get_fitness_tests',
  'start_run_program',
  'set_run_program_enabled',
  'repeat_run_program_week',
  'move_run_program',
  'adjust_run_program_running',
  'set_run_program_schedule',
  'realign_run_program',
  'get_running_goals',
  'set_running_goals',
  'list_own_run_programs',
  'get_own_run_program',
  'create_own_run_program',
  'update_own_run_program',
  'delete_own_run_program',
] as const;

export const confirmedSchema = z
  .boolean()
  .optional()
  .describe(
    'Must be true to apply a change. If omitted or false, the tool says what it would do and changes nothing: ask the user first.'
  );

const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

// A weekday as 0 (Sunday) to 6, or its English name or abbreviation.
export const weekdaySchema = z.preprocess((value) => {
  if (typeof value === 'string') {
    const key = value.trim().toLowerCase();
    if (key in WEEKDAYS) return WEEKDAYS[key];
    if (/^\d$/.test(key)) return Number(key);
  }
  return value;
}, z.number().int().min(0).max(6));

const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD.');

const positiveOrNull = z.preprocess(
  clearedAsNull,
  z.union([z.null(), z.coerce.number().positive().max(1000)]).optional()
);

/** "5:30-6:00" (per km, fast edge first) as the stored band. */
const paceSchema = z
  .string()
  .regex(/^\d{1,2}:[0-5]\d-\d{1,2}:[0-5]\d$/, 'Use a pace like "5:30-6:00".')
  .transform((value) => {
    const [fast = 0, slow = 0] = value.split('-').map((edge) => {
      const [minutes, seconds] = edge.split(':').map(Number);
      return (minutes ?? 0) * 60 + (seconds ?? 0);
    });
    return { minSecondsPerKm: fast, maxSecondsPerKm: slow };
  })
  .pipe(runProgramPaceSchema);

/** "130-145" as the stored band. */
const heartRateSchema = z
  .string()
  .regex(/^\d{2,3}-\d{2,3}$/, 'Use a heart rate range like "130-145".')
  .transform((value) => {
    const [minBpm = 0, maxBpm = 0] = value.split('-').map(Number);
    return { minBpm, maxBpm };
  })
  .pipe(runProgramHeartRateSchema);

const ownProgramStepSchema = z
  .object({
    kind: z.enum(['warmup', 'work', 'recovery', 'cooldown']),
    minutes: z.coerce.number().positive().max(240).optional(),
    seconds: z.coerce.number().positive().max(14400).optional(),
    distance_m: z.coerce.number().min(50).max(50000).optional(),
    distance_mi: z.coerce.number().min(0.04).max(31).optional(),
    pace: paceSchema.optional(),
    heart_rate: heartRateSchema.optional(),
    effort: z.enum(STEP_EFFORTS).optional(),
  })
  .strict()
  .refine(
    (step) =>
      [step.minutes ?? step.seconds, step.distance_m, step.distance_mi].filter(
        (length) => length !== undefined
      ).length === 1,
    {
      message:
        'Give each step one length: a time (minutes, seconds) or a distance.',
    }
  )
  .refine(
    (step) =>
      step.kind === 'work' ||
      step.kind === 'recovery' ||
      (!step.pace && !step.heart_rate),
    { message: 'A warm-up or cool-down takes no pace or heart rate.' }
  );
export type OwnProgramStep = z.infer<typeof ownProgramStepSchema>;

const ownProgramWorkoutSchema = z
  .object({
    title: z.string().trim().min(1).max(40).optional(),
    style: z.enum(['runWalk', 'fastEasy']).optional(),
    steps: z
      .array(
        z.union([
          z
            .object({
              repeat: z.coerce.number().int().min(2).max(MAX_INTERVAL_ROUNDS),
              steps: z.array(ownProgramStepSchema).min(1).max(10),
            })
            .strict(),
          ownProgramStepSchema,
        ])
      )
      .min(1)
      .max(200),
  })
  .strict();
export type OwnProgramWorkout = z.infer<typeof ownProgramWorkoutSchema>;

const ownProgramWorkoutsSchema = z
  .array(ownProgramWorkoutSchema)
  .min(1)
  .max(MAX_CUSTOM_PROGRAM_WORKOUTS);
const ownProgramNameSchema = z.string().trim().min(1).max(60);
/** The id of one of the person's own programs, with or without "custom:". */
const ownProgramIdSchema = z
  .string()
  .transform((id) => id.replace(/^custom:/, ''))
  .pipe(z.string().uuid());

export const manageRunProgramSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('get_run_program') }).strict(),
  z.object({ action: z.literal('get_fitness_tests') }).strict(),
  z
    .object({
      action: z.literal('start_run_program'),
      program_id: z
        .string()
        .min(1)
        .max(50)
        .optional()
        .describe(
          'walkFit, walk10k, returnToRunning, gentle5k, beginner5k, fiveToTenK, zone2Base, faster5k, beginner10k, faster10k, tenKToHalf, halfMarathon, fasterHalf, beginnerMarathon, marathon or advancedMarathon; the cycling plans are startRiding and buildEndurance; the Zone 2 base plan, the half marathon and beginner marathon plans also come as zone2Base4, tenKToHalf4, halfMarathon4, fasterHalf4 and beginnerMarathon4 with four runs a week. Default beginner5k.'
        ),
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('set_run_program_enabled'),
      enabled: z.boolean(),
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('repeat_run_program_week'),
      week: z.coerce.number().int().min(1).max(52),
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('move_run_program'),
      week: z.coerce.number().int().min(1).max(52),
      run: z.coerce.number().int().min(1).max(7).optional(),
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('adjust_run_program_running'),
      percent: z.coerce
        .number()
        .min(-MAX_EASE_PERCENT)
        .max(MAX_PUSH_PERCENT)
        .describe(
          `Change in running time, ${-MAX_EASE_PERCENT} (much easier) to +${MAX_PUSH_PERCENT} (a little harder). Never more than +${MAX_PUSH_PERCENT}.`
        ),
      count: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_ADJUST_WORKOUTS)
        .optional()
        .describe('How many upcoming workouts to change. Default 1.'),
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('set_run_program_schedule'),
      run_days: z
        .array(weekdaySchema)
        .max(7)
        .optional()
        .describe(
          'The weekdays the workouts show in the Diary: 0 (Sunday) to 6, or names like "mon". An empty list means every day.'
        ),
      start_date: daySchema
        .nullable()
        .optional()
        .describe(
          'The first day a workout shows, YYYY-MM-DD. null starts from today.'
        ),
      end_date: daySchema
        .nullable()
        .optional()
        .describe(
          'A goal day such as a race, YYYY-MM-DD. Nothing is scheduled after it. null removes it.'
        ),
      confirmed: confirmedSchema,
    })
    .strict()
    .refine(
      (value) =>
        value.run_days !== undefined ||
        value.start_date !== undefined ||
        value.end_date !== undefined,
      { message: 'Give run_days, start_date or end_date.' }
    ),
  z
    .object({
      action: z.literal('realign_run_program'),
      force: z
        .boolean()
        .optional()
        .describe(
          'Only after the user has chosen to go ahead although the goal day is not realistic for the plan: realigns past the usual cap on dropped workouts.'
        ),
      distance: z
        .enum(['5k', '10k', 'half', 'marathon'])
        .optional()
        .describe(
          'The race distance, when it is not clear from the plan (it is normally read from the longest run).'
        ),
      confirmed: confirmedSchema,
    })
    .strict(),
  z.object({ action: z.literal('get_running_goals') }).strict(),
  z
    .object({
      action: z.literal('set_running_goals'),
      weekly_distance_km: positiveOrNull,
      race_name: z.preprocess(
        clearedAsNull,
        z.string().trim().min(1).max(100).nullable().optional()
      ),
      race_date: z.preprocess(
        clearedAsNull,
        runDayStringSchema.nullable().optional()
      ),
      race_distance_km: positiveOrNull,
      confirmed: confirmedSchema,
    })
    .strict()
    .refine(
      ({ action: _action, confirmed: _confirmed, ...goals }) =>
        Object.values(goals).some((value) => value !== undefined),
      {
        message:
          'Give weekly_distance_km, race_date, race_name or race_distance_km.',
      }
    )
    .refine(
      (goals) =>
        goals.race_date !== null ||
        (!goals.race_name && !goals.race_distance_km),
      { message: 'A race name or distance needs a race day.' }
    ),
  z.object({ action: z.literal('list_own_run_programs') }).strict(),
  z
    .object({
      action: z.literal('get_own_run_program'),
      program_id: ownProgramIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('create_own_run_program'),
      name: ownProgramNameSchema,
      activity: runProgramActivitySchema.default('run'),
      workouts: ownProgramWorkoutsSchema,
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('update_own_run_program'),
      program_id: ownProgramIdSchema,
      program_version: z.string(),
      name: ownProgramNameSchema.optional(),
      activity: runProgramActivitySchema.optional(),
      workouts: ownProgramWorkoutsSchema.optional(),
      edits: z
        .array(
          z
            .object({
              number: z.coerce.number().int().min(1),
              workout: z.preprocess(
                nullFrom(),
                ownProgramWorkoutSchema.nullable()
              ),
            })
            .strict()
        )
        .min(1)
        .max(MAX_CUSTOM_PROGRAM_WORKOUTS)
        .refine(
          (edits) => new Set(edits.map((e) => e.number)).size === edits.length,
          { message: 'Name each workout number once.' }
        )
        .optional(),
      confirmed: confirmedSchema,
    })
    .strict()
    .refine(
      (value) => value.name || value.activity || value.workouts || value.edits,
      { message: 'Give name, activity, edits or workouts.' }
    )
    .refine((value) => !(value.workouts && value.edits), {
      message: 'Give edits or workouts, not both.',
    }),
  z
    .object({
      action: z.literal('delete_own_run_program'),
      program_id: ownProgramIdSchema,
      confirmed: confirmedSchema,
    })
    .strict(),
]);

export type ManageRunProgramInput = z.infer<typeof manageRunProgramSchema>;

const publishedStep = {
  kind: z.enum(['warmup', 'work', 'recovery', 'cooldown']).optional(),
  minutes: z.number().optional(),
  seconds: z.number().optional(),
  distance_m: z.number().optional(),
  distance_mi: z.number().optional(),
  pace: z.string().optional().describe('Per km, fast edge first: "5:30-6:00".'),
  heart_rate: z.string().optional().describe('Like "130-145".'),
  effort: z.enum(STEP_EFFORTS).optional(),
};
const publishedWorkout = z.object({
  title: z.string().optional().describe('At most 40 characters.'),
  style: z
    .enum(['runWalk', 'fastEasy'])
    .optional()
    .describe(
      'How a run is announced: "Run" and "Walk" (default), or "Fast" and "Easy" for speed work and hills.'
    ),
  steps: z
    .array(
      z.object({
        ...publishedStep,
        repeat: z
          .number()
          .optional()
          .describe('2 to 30: repeats the steps inside; give only these two.'),
        steps: z.array(z.object(publishedStep)).optional(),
      })
    )
    .describe(
      'In order. Each step has a kind and one length: a time (minutes and/or seconds) or a distance.'
    ),
});

// Flat published schema (all fields optional) — real validation is the strict
// union above inside the handler.
export const manageRunProgramInput = z.object({
  action: z.enum(RUN_PROGRAM_ACTIONS).optional(),
  program_id: z.string().max(50).optional(),
  enabled: z.boolean().optional(),
  week: z.union([z.string(), z.number()]).optional(),
  run: z.union([z.string(), z.number()]).optional(),
  percent: z.union([z.string(), z.number()]).optional(),
  count: z.union([z.string(), z.number()]).optional(),
  run_days: z.array(z.union([z.string(), z.number()])).optional(),
  start_date: z
    .string()
    .nullable()
    .optional()
    .describe(withDayNote('Start day (YYYY-MM-DD)')),
  end_date: z
    .string()
    .nullable()
    .optional()
    .describe(withDayNote('End day (YYYY-MM-DD)')),
  force: z.boolean().optional(),
  distance: z.string().max(10).optional(),
  weekly_distance_km: z
    .union([z.string(), z.number()])
    .optional()
    .describe('Weekly distance in km. Send none to clear it.'),
  race_name: z
    .string()
    .optional()
    .describe('The race name. Send none to clear it.'),
  race_date: z
    .string()
    .optional()
    .describe(
      withDayNote('Race day (YYYY-MM-DD). Send none to clear the race.')
    ),
  race_distance_km: z
    .union([z.string(), z.number()])
    .optional()
    .describe('The race distance in km. Send none to clear it.'),
  name: z.string().optional(),
  activity: runProgramActivitySchema.optional(),
  program_version: z
    .string()
    .optional()
    .describe('Copied unchanged from get_own_run_program.'),
  workouts: z
    .array(publishedWorkout)
    .optional()
    .describe('All workouts of an own program, in the order they are done.'),
  edits: z
    .array(
      z.object({
        number: z.number(),
        workout: publishedWorkout.nullable().optional(),
      })
    )
    .optional()
    .describe(
      'Single workouts by the number get_own_run_program showed: a whole new workout, or null (or no workout) to remove it. The next number after the last adds one.'
    ),
  confirmed: z.boolean().optional(),
});
