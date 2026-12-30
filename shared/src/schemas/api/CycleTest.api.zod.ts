import { z } from 'zod';
import { OPK_RESULTS, PREGNANCY_TEST_RESULTS } from '../../cycle/constants.ts';
import { calendarDaySchema } from './calendarDay.zod.ts';

export const CYCLE_TEST_TYPES = ['opk', 'hpt'] as const;
export type CycleTestType = (typeof CYCLE_TEST_TYPES)[number];

export const CYCLE_TEST_MAX_TC_RATIO = 10;
export const CYCLE_TEST_MAX_NOTE_LENGTH = 1000;

export function cycleTestResultsFor(type: CycleTestType): readonly string[] {
  return type === 'opk' ? OPK_RESULTS : PREGNANCY_TEST_RESULTS;
}

/**
 * Body of `POST /api/v2/cycle/tests` and `PUT /api/v2/cycle/tests/:id`. An
 * update replaces the entry, so an omitted ratio or note is cleared.
 */
export const cycleTestEntryBodySchema = z
  .object({
    entry_date: calendarDaySchema,
    tested_at: z.string().datetime({ offset: true }).optional(),
    test_type: z.enum(CYCLE_TEST_TYPES),
    result: z.string(),
    tc_ratio: z
      .number()
      .min(0)
      .max(CYCLE_TEST_MAX_TC_RATIO)
      .nullable()
      .optional(),
    notes: z.string().max(CYCLE_TEST_MAX_NOTE_LENGTH).nullable().optional(),
  })
  .superRefine((body, ctx) => {
    if (!cycleTestResultsFor(body.test_type).includes(body.result)) {
      ctx.addIssue({
        code: 'custom',
        path: ['result'],
        message: 'Result does not belong to this test type',
      });
    }
    if (body.test_type !== 'opk' && body.tc_ratio != null) {
      ctx.addIssue({
        code: 'custom',
        path: ['tc_ratio'],
        message: 'Only ovulation tests have a T/C ratio',
      });
    }
  });

export type CycleTestEntryBody = z.infer<typeof cycleTestEntryBodySchema>;
