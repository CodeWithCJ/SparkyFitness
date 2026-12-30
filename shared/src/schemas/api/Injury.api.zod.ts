import { z } from 'zod';
import {
  CHECKIN_MOMENTS,
  INJURY_AREAS,
  INJURY_SIDES,
  PAIN_MAX,
  PAIN_MIN,
  injuryAreaHasSide,
} from '../../injuries/injuries.ts';

/** `/api/v2/injuries`. Owner-only: a delegated context is refused. */

export const INJURY_LIMITS = {
  feeling: 200,
  note: 2000,
  advice: 2000,
  /** Weeks of running and lifting shown beside the pain chart. */
  trainingWeeks: 12,
} as const;

const day = z.iso.date();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

const injuryFields = {
  area: z.enum(INJURY_AREAS),
  side: z.enum(INJURY_SIDES),
  started_on: day,
  feeling: text(INJURY_LIMITS.feeling).optional(),
  note: text(INJURY_LIMITS.note).optional(),
  advice: text(INJURY_LIMITS.advice).optional(),
};

export const createInjuryBodySchema = z
  .object(injuryFields)
  .strict()
  .refine((body) => injuryAreaHasSide(body.area) === (body.side !== 'none'), {
    message: 'This area needs a side, or takes none.',
    path: ['side'],
  });
export type CreateInjuryBody = z.infer<typeof createInjuryBodySchema>;

export const updateInjuryBodySchema = z
  .object({
    ...injuryFields,
    /** null reopens a recovered injury. */
    recovered_on: day.nullable(),
  })
  .partial()
  .strict();
export type UpdateInjuryBody = z.infer<typeof updateInjuryBodySchema>;

export const createInjuryCheckinBodySchema = z
  .object({
    moment: z.enum(CHECKIN_MOMENTS),
    pain: z.number().int().min(PAIN_MIN).max(PAIN_MAX),
    /** The person's own calendar day. */
    entry_date: day,
    /** The diary entry the rating is about. */
    exercise_entry_id: z.uuid().nullable().optional(),
  })
  .strict();
export type CreateInjuryCheckinBody = z.infer<
  typeof createInjuryCheckinBodySchema
>;

export const injuryCheckinResponseSchema = z.object({
  id: z.string(),
  injury_id: z.string(),
  moment: z.enum(CHECKIN_MOMENTS),
  pain: z.number(),
  entry_date: z.string(),
  checked_at: z.string(),
  exercise_entry_id: z.string().nullable(),
});
export type InjuryCheckin = z.infer<typeof injuryCheckinResponseSchema>;

export const injuryResponseSchema = z.object({
  id: z.string(),
  area: z.enum(INJURY_AREAS),
  side: z.enum(INJURY_SIDES),
  started_on: z.string(),
  recovered_on: z.string().nullable(),
  feeling: z.string().nullable(),
  note: z.string().nullable(),
  advice: z.string().nullable(),
  latest_checkin: injuryCheckinResponseSchema.nullable(),
});
export type Injury = z.infer<typeof injuryResponseSchema>;

/** One Monday-to-Sunday week of training, shown beside the pain ratings. */
export const injuryTrainingWeekSchema = z.object({
  week_start: z.string(),
  run_km: z.number(),
  lifting_sets: z.number(),
});
export type InjuryTrainingWeek = z.infer<typeof injuryTrainingWeekSchema>;

export const injuryDetailResponseSchema = injuryResponseSchema.extend({
  checkins: z.array(injuryCheckinResponseSchema),
  weeks: z.array(injuryTrainingWeekSchema),
});
export type InjuryDetail = z.infer<typeof injuryDetailResponseSchema>;
