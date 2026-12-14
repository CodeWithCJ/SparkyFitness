import { z } from 'zod';
import { readinessSchema } from './FitnessFatigue.api.zod.ts';

/**
 * GET /api/reports/daily-scores?date=YYYY-MM-DD (#3776): the day's Recovery,
 * Strain and Sleep scores, each 0 to 100 against the person's own history,
 * with what moved them. The formulas are documented in
 * docs/src/features/daily-scores.md.
 */

export const dailyScoreStatusSchema = z.enum(['ok', 'learning', 'noData']);

export const recoveryScoreSchema = z.object({
  score: z.number().min(0).max(100).nullable(),
  status: dailyScoreStatusSchema,
  /** The full readiness result (factors, vitals, warnings) the card breaks down. */
  readiness: readinessSchema,
});

export const strainScoreSchema = z.object({
  score: z.number().min(0).max(100).nullable(),
  status: dailyScoreStatusSchema,
  level: z.enum(['noData', 'rest', 'light', 'moderate', 'hard', 'veryHard']),
  /** Edwards-scale load of the day, before the log scale. */
  raw: z.number().min(0),
  /** The person's own hardest-day load the score is measured against. */
  anchor: z.number().min(0),
  components: z.object({
    cardio: z.number().min(0),
    muscular: z.number().min(0),
    allDay: z.number().min(0),
  }),
  /** True when a lifting session's effort was assumed (no RPE or RIR logged). */
  effortAssumed: z.boolean(),
  /** Minutes walked at 100 steps a minute or faster outside workouts (absent from older servers). */
  briskWalkingMinutes: z.number().int().min(0).optional(),
  lightWalkingMinutes: z.number().int().min(0).optional(),
});

export const sleepScorePartSchema = z.object({
  key: z.enum(['duration', 'regularity', 'interruptions', 'stages']),
  weight: z.number(),
  score: z.number().min(0).max(100).nullable(),
  points: z.number().min(0),
});

export const sleepDayScoreSchema = z.object({
  /** The headline: the device's own score when it reported one, else Sparky's. */
  score: z.number().min(0).max(100).nullable(),
  /** Whose score `score` is. */
  scoreSource: z.enum(['device', 'sparky']).nullable().optional(),
  /** Sparky's own score for the night (the parts below explain this one). */
  sparkyScore: z.number().min(0).max(100).nullable().optional(),
  status: z.enum(['ok', 'noData']),
  parts: z.array(sleepScorePartSchema),
  needHours: z.number().nullable(),
  /** What the device itself reported for the same night. */
  deviceScore: z.number().min(0).max(100).nullable(),
  source: z.string().nullable(),
});

export const dailyScoresResponseSchema = z.object({
  date: z.string(),
  recovery: recoveryScoreSchema,
  strain: strainScoreSchema,
  sleep: sleepDayScoreSchema,
});

export type DailyScoresResponse = z.infer<typeof dailyScoresResponseSchema>;
export type RecoveryScore = z.infer<typeof recoveryScoreSchema>;
export type StrainScore = z.infer<typeof strainScoreSchema>;
export type SleepDayScore = z.infer<typeof sleepDayScoreSchema>;
