import { z } from 'zod';
import { RUNNER_ROUTINE_IDS } from '../../utils/runnerRoutines.ts';

/**
 * Which runner routines a person has added. `presetId` is their own preset
 * holding the routine's exercises, null when they have none.
 */
export const runnerRoutinesResponseSchema = z.object({
  routines: z.array(
    z.object({
      id: z.enum(RUNNER_ROUTINE_IDS),
      presetId: z.number().int().nullable(),
    })
  ),
});

export type RunnerRoutinesResponse = z.infer<
  typeof runnerRoutinesResponseSchema
>;

/**
 * Adding a runner routine as a workout preset. The catalog holds ids only, so
 * the client sends the text it shows.
 */
export const addRunnerRoutineRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  /** A note for an exercise's sets (which side, how to count), by id. */
  exerciseNotes: z
    .record(z.string(), z.string().trim().min(1).max(1000))
    .default({}),
});

export type AddRunnerRoutineRequest = z.infer<
  typeof addRunnerRoutineRequestSchema
>;

export const addRunnerRoutineResponseSchema = z.object({
  presetId: z.number().int(),
  /** False when the person already had it, so nothing was made. */
  created: z.boolean(),
  addedExerciseCount: z.number().int().min(0),
});

export type AddRunnerRoutineResponse = z.infer<
  typeof addRunnerRoutineResponseSchema
>;
