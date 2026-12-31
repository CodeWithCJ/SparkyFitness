import { z } from 'zod';
import {
  BOWEL_AMOUNTS,
  BOWEL_COLOURS,
  BOWEL_MAX_DURATION_SECONDS,
  BOWEL_MAX_PAIN,
} from '../../utils/bowelTracking.ts';
import { calendarDaySchema } from './calendarDay.zod.ts';

export const bowelAmountSchema = z.enum(BOWEL_AMOUNTS);
export const bowelColourSchema = z.enum(BOWEL_COLOURS);

const dayStringSchema = calendarDaySchema;

/** Every detail is optional; `null` clears it. */
const detailFields = {
  bristol_type: z.number().int().min(1).max(7).nullable().optional(),
  amount: bowelAmountSchema.nullable().optional(),
  colour: bowelColourSchema.nullable().optional(),
  urgency: z.number().int().min(0).max(3).nullable().optional(),
  pain: z.number().int().min(0).max(BOWEL_MAX_PAIN).nullable().optional(),
  duration_seconds: z
    .number()
    .int()
    .min(1)
    .max(BOWEL_MAX_DURATION_SECONDS)
    .nullable()
    .optional(),
  notes: z.string().max(2000).nullable().optional(),
};

const flagFields = {
  straining: z.number().int().min(0).max(2).optional(),
  incomplete: z.boolean().optional(),
  blood: z.boolean().optional(),
  mucus: z.boolean().optional(),
};

export const createBowelMovementBodySchema = z.object({
  entry_date: dayStringSchema,
  /** When it happened; the server's clock when left out. */
  occurred_at: z.string().datetime({ offset: true }).optional(),
  ...detailFields,
  ...flagFields,
  /** Minted by the client, so a repeated send saves one movement. */
  client_id: z.string().uuid().optional(),
});
export type CreateBowelMovementBody = z.infer<
  typeof createBowelMovementBodySchema
>;

export const updateBowelMovementBodySchema = z.object({
  entry_date: dayStringSchema.optional(),
  occurred_at: z.string().datetime({ offset: true }).optional(),
  ...detailFields,
  ...flagFields,
});
export type UpdateBowelMovementBody = z.infer<
  typeof updateBowelMovementBodySchema
>;

export const bowelMovementResponseSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  entry_date: z.string(),
  occurred_at: z.string(),
  bristol_type: z.number().nullable(),
  amount: bowelAmountSchema.nullable(),
  colour: bowelColourSchema.nullable(),
  urgency: z.number().nullable(),
  pain: z.number().nullable(),
  straining: z.number(),
  incomplete: z.boolean(),
  blood: z.boolean(),
  mucus: z.boolean(),
  duration_seconds: z.number().nullable(),
  notes: z.string().nullable(),
  /** The id the client minted; lets a phone match its waiting log. */
  client_id: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type BowelMovementResponse = z.infer<typeof bowelMovementResponseSchema>;

export const bowelDaySchema = z.object({
  date: z.string(),
  count: z.number(),
  no_movement: z.boolean(),
});

export const bowelDaySummaryResponseSchema = z.object({
  entry_date: z.string(),
  count: z.number(),
  no_movement: z.boolean(),
  /** The latest movement on or before the day. */
  last: bowelMovementResponseSchema.nullable(),
  days_since_last: z.number().nullable(),
  last_7_days_count: z.number(),
  /** The seven days ending on the day, oldest first. */
  week: z.array(bowelDaySchema),
  entries: z.array(bowelMovementResponseSchema),
});
export type BowelDaySummaryResponse = z.infer<
  typeof bowelDaySummaryResponseSchema
>;

export const bowelHistoryQuerySchema = z.object({
  startDate: dayStringSchema,
  endDate: dayStringSchema,
});

export const bowelRangeSummarySchema = z.object({
  movements: z.number(),
  logged_days: z.number(),
  no_movement_days: z.number(),
  per_day: z.number().nullable(),
  longest_no_movement_run: z.number(),
  consistency: z.object({
    hard: z.number(),
    typical: z.number(),
    loose: z.number(),
  }),
  typed_movements: z.number(),
  bristol_counts: z.record(z.string(), z.number()),
});

export const bowelHistoryResponseSchema = z.object({
  days: z.array(bowelDaySchema),
  /** Newest first. */
  entries: z.array(bowelMovementResponseSchema),
  summary: bowelRangeSummarySchema,
  /** In the person's time zone; null with too few movements to say. */
  usual_time: z
    .object({
      start_hour: z.number(),
      end_hour: z.number(),
      count: z.number(),
      total: z.number(),
    })
    .nullable(),
  days_since_last: z.number().nullable(),
});
export type BowelHistoryResponse = z.infer<typeof bowelHistoryResponseSchema>;

export const markNoBowelMovementBodySchema = z.object({
  entry_date: dayStringSchema,
});
export type MarkNoBowelMovementBody = z.infer<
  typeof markNoBowelMovementBodySchema
>;

export const bowelContextQuerySchema = z.object({
  /** Comma-separated movement ids. */
  ids: z
    .string()
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(z.string().uuid()).min(1).max(50)),
});

export const bowelContextDaySchema = z.object({
  date: z.string(),
  label: z.enum(['day_before', 'day_of']),
  foods: z.array(z.string()),
  alcohol_g: z.number(),
  fibre_g: z.number().nullable(),
  water_ml: z.number().nullable(),
  steps: z.number().nullable(),
  workouts: z.array(z.string()),
});

/** What else was logged around a movement: seen together, never a cause. */
export const bowelContextSchema = z.object({
  entry_id: z.string(),
  sleep_minutes: z.number().nullable(),
  days: z.array(bowelContextDaySchema),
  /** Doses taken in the 24 hours before. */
  medications: z.array(
    z.object({
      name: z.string(),
      dose: z.string().nullable(),
      taken_at: z.string(),
    })
  ),
});
export type BowelContext = z.infer<typeof bowelContextSchema>;

/** Old symptom entries with a Bristol type that are not copied yet. */
export const bowelImportPreviewSchema = z.object({ available: z.number() });
export type BowelImportPreview = z.infer<typeof bowelImportPreviewSchema>;
export const bowelImportResultSchema = z.object({ imported: z.number() });
export type BowelImportResult = z.infer<typeof bowelImportResultSchema>;
