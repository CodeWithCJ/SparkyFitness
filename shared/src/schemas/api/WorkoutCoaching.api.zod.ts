import { z } from 'zod';
import { CANONICAL_MUSCLES } from '../../constants/exerciseTaxonomy.ts';
import { workoutPresetExerciseResponseSchema } from './WorkoutPresets.api.zod.ts';
import { liftReturnEaseSchema } from './TrainingBreak.api.zod.ts';
import {
  WORKOUT_FEEDBACK_PAIN_NOTE_MAX_LENGTH,
  workoutFeedbackDifficultySchema,
} from '../database/WorkoutFeedback.zod.ts';

/**
 * `/v2/workout-coaching` — session feedback and the adaptive-suggestions
 * setting (issue #1560).
 */

// --- Settings ---

export const workoutCoachingSettingsSchema = z
  .object({
    /**
     * When true, suggestions adapt to session feedback. When false,
     * progression behaves exactly as it did before feedback existed.
     */
    adaptive_suggestions: z.boolean(),
    /**
     * Whether the "try a variation?" suggestion shows during a workout (#3167).
     * An older app that does not send it leaves it as it is; the answer always
     * carries it, on by default.
     */
    variation_suggestions: z.boolean().optional(),
    /**
     * Whether changes to a planned workout are suggested before it starts. Has
     * no effect while `adaptive_suggestions` is off. The answer always carries
     * it, on by default; a server that leaves it out has no such switch.
     */
    session_adjustments: z.boolean().optional(),
  })
  .strict();
export type WorkoutCoachingSettings = z.infer<
  typeof workoutCoachingSettingsSchema
>;

/** Whether changes to a planned workout are suggested; on until known. */
export function areSessionAdjustmentsOn(
  settings: WorkoutCoachingSettings | undefined
): boolean {
  return (
    settings?.adaptive_suggestions !== false &&
    settings?.session_adjustments !== false
  );
}

/**
 * A change to the settings: only the switches sent are written, so saving one
 * can never write the other from a stale or missing copy.
 */
export const workoutCoachingSettingsUpdateSchema = z
  .object({
    adaptive_suggestions: z.boolean().optional(),
    variation_suggestions: z.boolean().optional(),
    session_adjustments: z.boolean().optional(),
  })
  .strict();
export type WorkoutCoachingSettingsUpdate = z.infer<
  typeof workoutCoachingSettingsUpdateSchema
>;

// --- Feedback ---

/**
 * One piece of feedback. A note only makes sense with the pain flag, and
 * feedback with neither a difficulty nor pain is "no feedback" (the server
 * deletes rather than stores it).
 */
export const workoutFeedbackInputSchema = z
  .object({
    difficulty: workoutFeedbackDifficultySchema.nullable(),
    pain: z.boolean(),
    pain_note: z
      .string()
      .trim()
      .max(WORKOUT_FEEDBACK_PAIN_NOTE_MAX_LENGTH)
      .nullable()
      .optional()
      .transform((value) => (value ? value : null)),
  })
  .strict()
  .refine((value) => value.pain || value.pain_note == null, {
    message: 'pain_note requires pain',
    path: ['pain_note'],
  });
export type WorkoutFeedbackInput = z.input<typeof workoutFeedbackInputSchema>;

export const workoutExerciseFeedbackInputSchema = z
  .object({
    exercise_entry_id: z.string().uuid(),
    difficulty: workoutFeedbackDifficultySchema.nullable(),
    pain: z.boolean(),
    pain_note: z
      .string()
      .trim()
      .max(WORKOUT_FEEDBACK_PAIN_NOTE_MAX_LENGTH)
      .nullable()
      .optional()
      .transform((value) => (value ? value : null)),
  })
  .strict()
  .refine((value) => value.pain || value.pain_note == null, {
    message: 'pain_note requires pain',
    path: ['pain_note'],
  });

/**
 * `PUT /v2/workout-coaching/sessions/:presetEntryId/feedback` — replaces
 * the session's feedback as a whole: `session: null` clears the session
 * rating, and exercises left out of `exercises` have theirs cleared.
 */
export const updateWorkoutSessionFeedbackRequestSchema = z
  .object({
    session: workoutFeedbackInputSchema.nullable(),
    exercises: z.array(workoutExerciseFeedbackInputSchema).max(100).default([]),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.exercises.map((e) => e.exercise_entry_id)).size ===
      value.exercises.length,
    { message: 'exercise_entry_id must be unique', path: ['exercises'] }
  );
export type UpdateWorkoutSessionFeedbackRequest = z.input<
  typeof updateWorkoutSessionFeedbackRequestSchema
>;

export const workoutFeedbackResponseSchema = z
  .object({
    difficulty: workoutFeedbackDifficultySchema.nullable(),
    pain: z.boolean(),
    pain_note: z.string().nullable(),
    updated_at: z.string(),
  })
  .strict();
export type WorkoutFeedbackResponse = z.infer<
  typeof workoutFeedbackResponseSchema
>;

export const workoutExerciseFeedbackResponseSchema = z
  .object({
    exercise_entry_id: z.string(),
    difficulty: workoutFeedbackDifficultySchema.nullable(),
    pain: z.boolean(),
    pain_note: z.string().nullable(),
    updated_at: z.string(),
  })
  .strict();
export type WorkoutExerciseFeedbackResponse = z.infer<
  typeof workoutExerciseFeedbackResponseSchema
>;

export const workoutSessionFeedbackResponseSchema = z
  .object({
    exercise_preset_entry_id: z.string(),
    session: workoutFeedbackResponseSchema.nullable(),
    exercises: z.array(workoutExerciseFeedbackResponseSchema),
  })
  .strict();
export type WorkoutSessionFeedbackResponse = z.infer<
  typeof workoutSessionFeedbackResponseSchema
>;

// --- Adaptive signals ---

/**
 * `GET /v2/workout-coaching/signals?exerciseIds=` query. `excludePresetEntryId`
 * leaves out the workout in progress (the live screen autosaves it), so it
 * doesn't count as "the last session".
 */
export const workoutCoachingSignalsQuerySchema = z
  .object({
    exerciseIds: z
      .string()
      .transform((value) =>
        value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      )
      .pipe(z.array(z.string().uuid()).min(1).max(100)),
    excludePresetEntryId: z.string().uuid().optional(),
    // RN's fetch appends `_=<timestamp>` for `cache: 'no-store'`.
    _: z.string().optional(),
  })
  .strict();

/**
 * What happened recently for one exercise, from the user's own log. The
 * rules that turn this into an adjustment live in
 * `utils/adaptiveCoaching.ts`.
 */
export const exerciseCoachingSignalSchema = z
  .object({
    exercise_id: z.string(),
    last_performed_date: z.string(),
    days_since_last_performed: z.number().int().nullable(),
    /** Exercise-level answer, else the session's. */
    last_difficulty: workoutFeedbackDifficultySchema.nullable(),
    /**
     * `exercise` — pain was felt in this exercise. `session` — pain was
     * reported for the session without naming exercises.
     */
    last_pain: z.enum(['exercise', 'session']).nullable(),
    too_easy_streak: z.number().int().min(0),
    too_hard_streak: z.number().int().min(0),
    pain_streak: z.number().int().min(0),
    /** Working-set averages from the last session, when logged. */
    avg_rpe: z.number().nullable(),
    avg_rir: z.number().nullable(),
    /** Distinct days it was done in the variation window. */
    sessions_in_variation_window: z.number().int().min(0),
  })
  .strict();
export type ExerciseCoachingSignal = z.infer<
  typeof exerciseCoachingSignalSchema
>;

export const workoutCoachingSignalsResponseSchema = z
  .object({
    /** False when the user turned adaptive suggestions off; signals is empty. */
    adaptive_suggestions: z.boolean(),
    signals: z.array(exerciseCoachingSignalSchema),
    /** Lighter lifting on the way back from time off. Sent only while it runs. */
    return_ease: liftReturnEaseSchema.optional(),
  })
  .strict();
export type WorkoutCoachingSignalsResponse = z.infer<
  typeof workoutCoachingSignalsResponseSchema
>;

// --- Muscle recovery ---

export const muscleRecoveryLabelSchema = z.enum([
  'fresh',
  'recovering',
  'tired',
]);
export type MuscleRecoveryLabel = z.infer<typeof muscleRecoveryLabelSchema>;

export const muscleRecoveryCauseSchema = z.enum(['lifting', 'running']);
export type MuscleRecoveryCause = z.infer<typeof muscleRecoveryCauseSchema>;

/** `GET /v2/workout-coaching/recovery`. Rules: `utils/muscleRecovery.ts`. */
export const muscleRecoveryResponseSchema = z.object({
  /** Every known muscle; one with no recent work is fresh. */
  muscles: z.array(
    z.object({
      muscle: z.enum(CANONICAL_MUSCLES),
      label: muscleRecoveryLabelSchema,
      /** Last day it was worked in the lookback window, YYYY-MM-DD. */
      last_trained_date: z.string().nullable(),
      /** What most of the remaining tiredness comes from; null when fresh. */
      cause: muscleRecoveryCauseSchema.nullable(),
    })
  ),
  /** Exercises done in the window whose muscles are not recognised. */
  unknown_exercises: z.array(z.string()),
});
export type MuscleRecoveryResponse = z.infer<
  typeof muscleRecoveryResponseSchema
>;

export const SESSION_MINUTES_MIN = 10;
export const SESSION_MINUTES_MAX = 300;

/**
 * `POST /v2/workout-coaching/session-adjustment`. Names the planned session by
 * its plan assignment, or by the saved workout when it is started on its own.
 */
export const sessionAdjustmentRequestSchema = z
  .object({
    workout_preset_id: z.number().int().positive().optional(),
    workout_plan_assignment_id: z.number().int().positive().optional(),
    /** The time the person has. Left out: the session is not shortened. */
    minutes: z
      .number()
      .int()
      .min(SESSION_MINUTES_MIN)
      .max(SESSION_MINUTES_MAX)
      .optional(),
    /** Labels the person corrected for today, kept on their device. */
    corrections: z
      .partialRecord(z.enum(CANONICAL_MUSCLES), muscleRecoveryLabelSchema)
      .optional(),
  })
  .refine(
    (body) =>
      (body.workout_preset_id === undefined) !==
      (body.workout_plan_assignment_id === undefined),
    'Send either workout_preset_id or workout_plan_assignment_id'
  );
export type SessionAdjustmentRequest = z.infer<
  typeof sessionAdjustmentRequestSchema
>;

/** The planned run that legs are kept fresh for. */
export const runAheadSchema = z.object({
  kind: z.enum(['long', 'hard']),
  /** 0 is today. */
  days_ahead: z.number().int().min(0).max(2),
});
export type RunAhead = z.infer<typeof runAheadSchema>;

export const sessionAdjustmentChangeSchema = z.object({
  /** Index of the exercise in the saved workout. */
  position: z.number().int().min(0),
  exercise_id: z.string(),
  exercise_name: z.string(),
  kind: z.enum(['replace', 'skip', 'fewer_sets']),
  /** `run_ahead` and `low_readiness` are only sent to the owner, never to a delegate. */
  reason: z.enum([
    'muscle_tired',
    'run_ahead',
    'low_readiness',
    'short_on_time',
  ]),
  /** The tired muscle and what tired it; null for any other reason. */
  muscle: z.enum(CANONICAL_MUSCLES).nullable(),
  cause: muscleRecoveryCauseSchema.nullable(),
  /** For `run_ahead`: the run. */
  run: runAheadSchema.nullable(),
  /** The exercise to do instead, in the shape of a saved workout's. */
  replacement: workoutPresetExerciseResponseSchema.nullable(),
  /** For `fewer_sets`: working sets to do, and how many the plan has. */
  sets: z.number().int().min(1).nullable(),
  planned_sets: z.number().int().min(1).nullable(),
});
export type SessionAdjustmentChange = z.infer<
  typeof sessionAdjustmentChangeSchema
>;

/** Suggestions only; the server saves nothing. */
export const sessionAdjustmentResponseSchema = z.object({
  /** False when this session is never adjusted or the setting is off. */
  available: z.boolean(),
  changes: z.array(sessionAdjustmentChangeSchema),
  /** Whether the changed session fits the time asked for; null when none was. */
  fits_time: z.boolean().nullable(),
  estimated_minutes: z.number().nullable(),
});
export type SessionAdjustmentResponse = z.infer<
  typeof sessionAdjustmentResponseSchema
>;
