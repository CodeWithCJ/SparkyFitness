import { z } from 'zod';
import { ADAPTIVE_REASONS } from '../../utils/adaptiveCoaching.ts';
import { workoutFormatSchema } from './WorkoutPresets.api.zod.ts';

/**
 * `GET /v2/workout-presets/:id/suggested-targets` (#4172): the suggested
 * weight and reps of every set of a preset, worked out by the same shared
 * code the mobile live workout uses (`utils/presetLiveStart.ts` and
 * `utils/setTargets.ts`), for clients that don't run it themselves.
 */

export const suggestedSetTargetsParamsSchema = z
  .object({ id: z.coerce.number().int().positive() })
  .strict();

/**
 * `excludePresetEntryId` leaves out the workout in progress (a live start
 * saves it on the server at once), so it doesn't count as the last session.
 */
export const suggestedSetTargetsQuerySchema = z
  .object({ excludePresetEntryId: z.string().uuid().optional() })
  .strict();

export const progressionStatusSchema = z.enum([
  'PROGRESSION_WEIGHT_INCREASE',
  'PROGRESSION_BONUS_INCREASE',
  'PROGRESSION_REPS_INCREASE',
  'MAINTAIN_TARGET',
  'FAILURE_HOLD',
  'DELOAD',
  'FIRST_SESSION',
  'MANUAL',
]);

/** One set's suggestion. Weights are kg, durations seconds, distances km. */
export const suggestedSetTargetSchema = z
  .object({
    set_number: z.number().int(),
    set_type: z.string(),
    weight_kg: z.number().nullable(),
    /** `weight_kg` in the response's `weight_unit`, rounded as the apps show it. */
    weight: z.number().nullable(),
    reps: z.number().nullable(),
    duration: z.number().nullable(),
    distance: z.number().nullable(),
  })
  .strict();

export const suggestedExerciseTargetsSchema = z
  .object({
    preset_exercise_id: z.number().int(),
    exercise_id: z.string(),
    /**
     * The progression engine's outcome against the last session; null when
     * the exercise has no rep goal and isn't in fixed mode.
     */
    progression: z
      .object({
        status: progressionStatusSchema,
        consecutive_failures: z.number().int().nullable(),
      })
      .strict()
      .nullable(),
    /**
     * The adaptive adjustment that was applied (#1560); `none` when coaching
     * is off, has no signal, the user's suggestions are turned off, the
     * workout is clock-driven or a deload already lightens the day.
     */
    adaptive: z
      .object({
        kind: z.enum(['none', 'hold', 'reduce', 'increase']),
        reason: z.enum(ADAPTIVE_REASONS).nullable(),
        load_factor: z.number(),
      })
      .strict(),
    /**
     * The nominal kg step added to each working set's last weight; null when
     * none was. It is the step before the weight is put on a loadable value:
     * on a machine stack the set goes up to the next position, so the actual
     * increase in `sets` can be larger (40 kg + 2.5 kg on a 5 kg stack is
     * 45 kg).
     */
    increment_kg: z.number().nullable(),
    /** The deload multiplier applied to the working sets; null without one. */
    deload_factor: z.number().nullable(),
    sets: z.array(suggestedSetTargetSchema),
  })
  .strict();

export const suggestedSetTargetsResponseSchema = z
  .object({
    preset_id: z.number().int(),
    workout_format: workoutFormatSchema,
    weight_unit: z.enum(['kg', 'lbs']),
    /**
     * The device settings the targets were worked out with. The mobile app
     * keeps "Use planned values as placeholders" and the warm-up rounding on
     * the phone, so the server uses their defaults (`source: 'defaults'`).
     * The rounding steps are in `weight_unit`.
     */
    settings: z
      .object({
        source: z.literal('defaults'),
        planned_values_first: z.boolean(),
        warmup_plate_rounding: z.number(),
        warmup_dumbbell_rounding: z.number(),
      })
      .strict(),
    exercises: z.array(suggestedExerciseTargetsSchema),
  })
  .strict();

export type SuggestedSetTargetsQuery = z.infer<
  typeof suggestedSetTargetsQuerySchema
>;
export type SuggestedSetTarget = z.infer<typeof suggestedSetTargetSchema>;
export type SuggestedExerciseTargets = z.infer<
  typeof suggestedExerciseTargetsSchema
>;
export type SuggestedSetTargetsResponse = z.infer<
  typeof suggestedSetTargetsResponseSchema
>;
