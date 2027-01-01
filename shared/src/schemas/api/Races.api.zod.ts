import { z } from 'zod';
import { RACE_PACING_STRATEGIES } from '../../utils/racePacing.ts';
import { runDayStringSchema } from './RunProgram.api.zod.ts';

export const raceSurfaceSchema = z.enum(['road', 'trail', 'track']);
export type RaceSurface = z.infer<typeof raceSurfaceSchema>;

export const racePacingStrategySchema = z.enum(RACE_PACING_STRATEGIES);

/** The diary run a race points at, or one offered for it. */
export const raceRunSchema = z.object({
  id: z.string(),
  /** YYYY-MM-DD */
  day: runDayStringSchema,
  name: z.string().nullable(),
  distance_km: z.number().nullable(),
  duration_minutes: z.number().nullable(),
  /** Where the entry came from, for the activity report. */
  source: z.string().nullable().optional(),
  /** The shoes worn, on a linked run. */
  shoe: z.string().nullable().optional(),
});
export type RaceRun = z.infer<typeof raceRunSchema>;

export const raceSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  race_date: runDayStringSchema,
  /** Official distance in kilometres. */
  distance_km: z.number().positive().nullable(),
  surface: raceSurfaceSchema,
  goal_seconds: z.number().int().positive().nullable(),
  official_seconds: z.number().int().positive().nullable(),
  /** Finishing position. */
  place: z.number().int().positive().nullable(),
  field_size: z.number().int().positive().nullable(),
  category: z.string().nullable(),
  notes: z.string().nullable(),
  exercise_entry_id: z.string().nullable(),
  run: raceRunSchema.nullable(),
  /** The one the running goals count down to. */
  is_countdown: z.boolean(),
  /**
   * How the pacing plan spreads the effort, null for even. Absent, like the
   * course, from a server that cannot store it.
   */
  pacing_strategy: racePacingStrategySchema.nullable().optional(),
  /** The saved route whose hills the pacing plan follows. */
  pacing_route_id: z.string().nullable().optional(),
});
export type Race = z.infer<typeof raceSchema>;

/** "Is this your race? Add your official time." Offered once per race. */
export const raceResultPromptSchema = z.object({
  race_id: z.string(),
  /** The day's longest run near the race distance, if one is in the diary. */
  run: raceRunSchema.nullable(),
});
export type RaceResultPrompt = z.infer<typeof raceResultPromptSchema>;

export const listRacesResponseSchema = z.object({
  /** Today in the person's timezone, which splits coming from past. */
  today: runDayStringSchema,
  /** Newest race day first. */
  races: z.array(raceSchema),
  result_prompt: raceResultPromptSchema.nullable(),
});
export type ListRacesResponse = z.infer<typeof listRacesResponseSchema>;

const raceFields = {
  name: z.string().trim().min(1).max(100).nullable(),
  // Stored with three decimals, so anything smaller would round to zero.
  distance_km: z.number().min(0.001).max(1000).nullable(),
  surface: raceSurfaceSchema,
  goal_seconds: z.number().int().positive().max(2_000_000).nullable(),
  official_seconds: z.number().int().positive().max(2_000_000).nullable(),
  place: z.number().int().positive().max(10_000_000).nullable(),
  field_size: z.number().int().positive().max(10_000_000).nullable(),
  category: z.string().trim().min(1).max(50).nullable(),
  notes: z.string().trim().min(1).max(2000).nullable(),
  exercise_entry_id: z.uuid().nullable(),
  pacing_strategy: racePacingStrategySchema.nullable(),
  pacing_route_id: z.uuid().nullable(),
};

export const createRaceBodySchema = z.object(raceFields).partial().extend({
  race_date: runDayStringSchema,
  /** Omitted: a coming race takes the countdown only when none is ahead. */
  countdown: z.boolean().optional(),
});
export type CreateRaceBody = z.infer<typeof createRaceBodySchema>;

/** Only fields present are changed; null clears one. */
export const updateRaceBodySchema = z.object(raceFields).partial().extend({
  race_date: runDayStringSchema.optional(),
  countdown: z.boolean().optional(),
});
export type UpdateRaceBody = z.infer<typeof updateRaceBodySchema>;

/** Runs in the diary on a race day, to link one. */
export const listRaceRunsResponseSchema = z.object({
  runs: z.array(raceRunSchema),
});
export type ListRaceRunsResponse = z.infer<typeof listRaceRunsResponseSchema>;
