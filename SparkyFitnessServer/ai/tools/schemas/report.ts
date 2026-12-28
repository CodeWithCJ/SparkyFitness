import { z } from 'zod';
import {
  MAX_TOOL_DATE_RANGE_DAYS,
  optionalDateSchema,
  toolDateRangeError,
  withDayNote,
} from './common.js';

const getWeeklyReportSchema = z
  .object({
    action: z.literal('get_weekly_report'),
    end_date: optionalDateSchema.describe(
      withDayNote('The end date for the weekly report (YYYY-MM-DD)')
    ),
  })
  .strict();

export const manageReportSchema = z.discriminatedUnion('action', [
  getWeeklyReportSchema,
]);

export type ManageReportInput = z.infer<typeof manageReportSchema>;

// Flat shape published to the LLM as `inputSchema`. Strict validation still
// runs in the handler via `manageReportSchema.safeParse`.
export const manageReportInput = z.object({
  action: z
    .enum(['get_weekly_report'])
    .optional()
    .describe('Action to perform.'),
  end_date: optionalDateSchema.describe(
    withDayNote(
      'get_weekly_report: end date for the weekly report (YYYY-MM-DD)'
    )
  ),
});

export const dailyReportSchema = z
  .object({
    date: optionalDateSchema.optional(),
    start_date: optionalDateSchema.optional(),
    end_date: optionalDateSchema.optional(),
  })
  .refine(
    (value) =>
      !value.start_date ||
      !value.end_date ||
      toolDateRangeError(value.start_date, value.end_date) === null,
    {
      message: `Date range too large (maximum ${MAX_TOOL_DATE_RANGE_DAYS} days).`,
      path: ['end_date'],
    }
  );
