import { z } from 'zod';
import { isDayString, isValidTimeZone } from '../../utils/timezone.ts';
import { clientRequestIdSchema } from './ClientRequestId.api.zod.ts';

export const MEAL_COPY_MAX_DAYS = 31;
const date = z.string().refine(isDayString, 'Expected YYYY-MM-DD');
const mealType = z.string().uuid().toLowerCase();
const base = {
  client_id: clientRequestIdSchema.toLowerCase(),
  // Capture the diary shown when the user started the copy, including on retries.
  expectedOwnerId: z.string().uuid().toLowerCase(),
  sourceDate: date,
};

const distinct = (values: string[]) => new Set(values).size === values.length;

// Only model selections the diary can make. Every request reads a single
// source day. A whole-day copy discovers occupied meals on the server.
export const mealCopyRequestSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...base,
      kind: z.literal('meal'),
      sourceMealTypeId: mealType,
      targetMealTypeId: mealType,
      targetDates: z
        .array(date)
        .min(1)
        .max(MEAL_COPY_MAX_DAYS)
        .refine(distinct),
      useCurrentTime: z.boolean().default(false),
      copyTimezone: z.string().max(100).refine(isValidTimeZone).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('day'),
      targetDate: date,
      mealTypeIds: z
        .array(mealType)
        .min(1)
        .max(100)
        .refine(distinct)
        .optional(),
    }),
  ])
  .refine(
    (r) =>
      r.kind === 'day'
        ? r.targetDate !== r.sourceDate
        : r.sourceMealTypeId !== r.targetMealTypeId ||
          !r.targetDates.includes(r.sourceDate),
    'Cannot copy a meal into itself'
  )
  .refine(
    (r) => r.kind !== 'meal' || !r.useCurrentTime || r.targetDates.length === 1,
    'Only a single meal can use the current time'
  );

// Counts are destination meals, not ingredients. One meal to five dates is five.
export const mealCopyResponseSchema = z.strictObject({
  copied: z.number().int().nonnegative(),
  skippedEmpty: z.number().int().nonnegative(),
  replayed: z.boolean(),
});

export type MealCopyRequest = z.infer<typeof mealCopyRequestSchema>;
export type MealCopyResponse = z.infer<typeof mealCopyResponseSchema>;
