import { z } from 'zod';

/** How a fast ended (#2521). Optional on every fast. */
export const FASTING_OUTCOMES = [
  'completed',
  'ended_early',
  'extended',
  'interrupted',
  'manual',
] as const;

/** Why a fast ended (#2521). One main reason, plus optional secondary ones. */
export const FASTING_END_REASONS = [
  'target_reached',
  'hunger',
  'cravings',
  'social',
  'work',
  'travel',
  'exercise',
  'felt_unwell',
  'medication',
  'consumed_calories',
  'forgot',
  'chose_to_end',
  'sleep_schedule',
  'other',
] as const;

export const FASTING_DIFFICULTY_MAX = 10;
export const FASTING_NOTES_MAX_LENGTH = 1000;

export const fastingOutcomeSchema = z.enum(FASTING_OUTCOMES);
export const fastingEndReasonSchema = z.enum(FASTING_END_REASONS);
export type FastingOutcome = z.infer<typeof fastingOutcomeSchema>;
export type FastingEndReason = z.infer<typeof fastingEndReasonSchema>;

/**
 * Optional context about how a fast ended. Every field may be left out; `null`
 * clears a stored value on an update.
 */
export const fastingOutcomeFieldsSchema = z.object({
  outcome: fastingOutcomeSchema.nullable().optional(),
  end_reason: fastingEndReasonSchema.nullable().optional(),
  secondary_reasons: z
    .array(fastingEndReasonSchema)
    .max(FASTING_END_REASONS.length)
    .nullable()
    .optional(),
  difficulty: z
    .number()
    .int()
    .min(0)
    .max(FASTING_DIFFICULTY_MAX)
    .nullable()
    .optional(),
  notes: z.string().trim().max(FASTING_NOTES_MAX_LENGTH).nullable().optional(),
});
export type FastingOutcomeFields = z.infer<typeof fastingOutcomeFieldsSchema>;

/**
 * Drops repeated secondary reasons and the main reason from the list, and turns
 * an empty list or blank note into null so nothing empty is stored.
 */
export function normalizeFastingOutcomeFields<T extends FastingOutcomeFields>(
  fields: T
): T {
  const next = { ...fields };
  if (next.secondary_reasons !== undefined && next.secondary_reasons !== null) {
    const unique = [...new Set(next.secondary_reasons)].filter(
      (reason) => reason !== next.end_reason
    );
    next.secondary_reasons = unique.length > 0 ? unique : null;
  }
  if (typeof next.notes === 'string' && next.notes.length === 0) {
    next.notes = null;
  }
  return next;
}

const isoInstantSchema = z.string().datetime({ offset: true });

/**
 * A fast that already happened, added by hand (#2502). It becomes an ordinary
 * completed fast.
 */
export const manualFastRequestSchema = fastingOutcomeFieldsSchema
  .extend({
    start_time: isoInstantSchema,
    end_time: isoInstantSchema,
    target_end_time: isoInstantSchema.nullable().optional(),
    fasting_type: z.string().trim().min(1).max(40).optional(),
  })
  .superRefine((value, ctx) => {
    const start = new Date(value.start_time).getTime();
    const end = new Date(value.end_time).getTime();
    if (start >= end) {
      ctx.addIssue({
        code: 'custom',
        path: ['end_time'],
        message: 'end_time must be after start_time',
      });
    }
  });
export type ManualFastRequest = z.infer<typeof manualFastRequestSchema>;
