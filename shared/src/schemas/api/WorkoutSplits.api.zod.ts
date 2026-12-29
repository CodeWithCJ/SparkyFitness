import { z } from 'zod';
import { trainingDaysSchema } from '../../utils/trainingDays.ts';
import { WORKOUT_SPLIT_VENUES } from '../../utils/workoutSplits.ts';
import {
  TRAINER_FOCUSES,
  TRAINER_SESSION_MINUTES,
} from '../../utils/workoutTrainer.ts';

/**
 * How the program finder fitted a program to the person. The server rebuilds
 * the adjusted program from these answers (`applyTrainerOptions`), so a client
 * never sends an exercise list.
 */
export const trainerOptionsSchema = z.object({
  /** Where the person trains; the program must fit it. */
  venue: z.enum(WORKOUT_SPLIT_VENUES),
  /** Minutes a session should take; the program is written for 60. */
  sessionMinutes: z
    .union([
      z.literal(TRAINER_SESSION_MINUTES[0]),
      z.literal(TRAINER_SESSION_MINUTES[1]),
      z.literal(TRAINER_SESSION_MINUTES[2]),
    ])
    .optional(),
  focus: z.enum(TRAINER_FOCUSES).optional(),
});

/**
 * What a runner's program (`goal: 'running'`) needs besides its days. The
 * server works out the phases and their dates from the person's own runs and
 * race day; the client only names them, as it does the sessions.
 */
const runnerPhaseTextSchema = z.object({
  /** Added to the plan's name, such as "weeks 1 to 3". */
  name: z.string().trim().min(1).max(60),
  /** Saved as the plan's description. */
  note: z.string().trim().max(500).optional(),
});

export const runnerImportOptionsSchema = z.object({
  /** New to lifting: no jumps in the first three weeks. */
  newToLifting: z.boolean().default(true),
  /** How the phases are named; English when left out. */
  phases: z
    .object({
      learn: runnerPhaseTextSchema,
      build: runnerPhaseTextSchema,
      taper: runnerPhaseTextSchema,
    })
    .optional(),
});

export type RunnerImportOptions = z.infer<typeof runnerImportOptionsSchema>;

/**
 * GET /api/v2/workout-splits/runner-schedule: where a runner's program added
 * today would go, beside the person's own run program and race.
 */
export const runnerScheduleResponseSchema = z.object({
  /** There is a run program with run days to work around. */
  hasRunDays: z.boolean(),
  /** Suggested weekdays, 0 = Sunday; one when two do not fit. */
  trainingDays: z.array(z.number().int().min(0).max(6)).max(2),
  raceDay: z.string().nullable(),
  /** First day of the program. */
  start: z.string(),
  /** The race is within three weeks, so the program starts after it. */
  afterRace: z.boolean(),
  phases: z.array(
    z.object({
      kind: z.enum(['learn', 'build', 'taper']),
      start: z.string(),
      end: z.string().nullable(),
    })
  ),
});

export type RunnerScheduleResponse = z.infer<
  typeof runnerScheduleResponseSchema
>;

/**
 * Importing a built-in workout split (`WORKOUT_SPLITS`) makes the person's own
 * copy: one preset per session and a sequential plan that runs them in order.
 * The catalog holds ids only, so the client sends the names it shows (its
 * translations of the split and its sessions).
 */
export const importWorkoutSplitRequestSchema = z.object({
  /** Name of the plan; each preset is named "<planName>: <session name>". */
  planName: z.string().trim().min(1).max(120),
  /** The shown name of every session in the split, by session id. */
  sessionNames: z.record(z.string(), z.string().trim().min(1).max(100)),
  /** Make the plan the active one. Off keeps the person's current plan. */
  activate: z.boolean().default(false),
  /** Weekdays to train on, 0 = Sunday. Empty or missing sets none. */
  trainingDays: trainingDaysSchema.optional(),
  /** Fit the program to the person, as the program finder shows it. */
  trainer: trainerOptionsSchema.optional(),
  /** Only for a runner's program; its days default to the suggested ones. */
  runner: runnerImportOptionsSchema.optional(),
});

export type ImportWorkoutSplitRequest = z.infer<
  typeof importWorkoutSplitRequestSchema
>;

export const importWorkoutSplitResponseSchema = z.object({
  /** For a runner's program, the plan of its first phase. */
  planId: z.number().int(),
  /**
   * The preset made for each session, by session id; a runner's program has a
   * set per phase, by "<phase>:<session id>".
   */
  presetIds: z.record(z.string(), z.number().int()),
  /** How many of the split's exercises were added to the library. */
  addedExerciseCount: z.number().int().min(0),
  /** Plans and presets made in all; a runner's phases can span several. */
  createdPlanCount: z.number().int().min(1).optional(),
  createdPresetCount: z.number().int().min(1).optional(),
});

export type ImportWorkoutSplitResponse = z.infer<
  typeof importWorkoutSplitResponseSchema
>;

/** 502 body when free-exercise-db could not supply some of the exercises. */
export const importWorkoutSplitUnavailableResponseSchema = z.object({
  error: z.string(),
  /** free-exercise-db ids that could not be added; nothing was created. */
  missingExerciseIds: z.array(z.string()),
});

export type ImportWorkoutSplitUnavailableResponse = z.infer<
  typeof importWorkoutSplitUnavailableResponseSchema
>;
