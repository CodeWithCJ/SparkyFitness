import {
  customCategoriesMutatorSchema,
  customCategoriesSchema,
} from '../database/CustomCategories.zod.ts';
import { z } from 'zod';
import { calendarDaySchema } from './calendarDay.zod.ts';
import { routineScheduleIssue } from '../../routines/schedule.ts';

export const CUSTOM_CATEGORY_DELETE_MODES = [
  'hide',
  'delete_with_history',
] as const;
export type CustomCategoryDeleteMode =
  (typeof CUSTOM_CATEGORY_DELETE_MODES)[number];
export const customCategoryDeleteModeSchema = z.enum(
  CUSTOM_CATEGORY_DELETE_MODES
);

const REMINDER_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ROUTINE_SCHEDULE_TYPES = [
  'daily',
  'specific_days',
  'every_n_days',
] as const;

/**
 * Routine fields on a custom category (#3463). A routine is a yes/no custom
 * category with a schedule. In an update an omitted field keeps its stored
 * value and `null` clears it.
 */
export const routineFieldsShape = {
  is_routine: z.boolean().optional(),
  routine_group: z.string().trim().max(40).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  schedule_type: z.enum(ROUTINE_SCHEDULE_TYPES).nullable().optional(),
  schedule_days_of_week: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .refine((days) => new Set(days).size === days.length, {
      message: 'Weekdays must be unique',
    })
    .nullable()
    .optional(),
  schedule_interval_days: z
    .number()
    .int()
    .min(1)
    .max(365)
    .nullable()
    .optional(),
  // A real calendar day: 2026-02-31 matches the pattern but PostgreSQL's date
  // column would refuse it with a 500.
  schedule_start_date: calendarDaySchema.nullable().optional(),
  reminder_times: z
    .array(z.string().regex(REMINDER_TIME_RE))
    .max(3)
    .refine((times) => new Set(times).size === times.length, {
      message: 'Reminder times must be unique',
    })
    .nullable()
    .optional(),
};

/** Adds the schedule-completeness issue, if any, to a Zod refinement. */
export function addRoutineScheduleIssue(
  value: Parameters<typeof routineScheduleIssue>[0],
  ctx: z.RefinementCtx
) {
  const issue = routineScheduleIssue(value);
  if (issue === 'weekdays_required') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['schedule_days_of_week'],
      message: 'weekdays are required for a specific-days schedule',
    });
  } else if (issue === 'interval_required') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['schedule_interval_days'],
      message: 'interval days are required for an every-n-days schedule',
    });
  }
}

export const routineFieldsSchema = z
  .object(routineFieldsShape)
  .superRefine((value, ctx) => {
    addRoutineScheduleIssue(value, ctx);
  });

export const customCategoriesResponseSchema = customCategoriesSchema
  .omit({
    created_at: true,
    created_by_user_id: true,
    updated_by_user_id: true,
    user_id: true,
  })
  .extend({
    updated_at: z.coerce.date().optional(),
  });

const updateBaseSchema = customCategoriesMutatorSchema.omit({
  created_at: true,
  updated_at: true,
  created_by_user_id: true,
  updated_by_user_id: true,
  user_id: true,
});

export const updateCustomCategoriesRequestSchema = updateBaseSchema
  .extend(routineFieldsShape)
  .superRefine((value, ctx) => {
    if (
      value.is_routine === true &&
      value.data_type &&
      value.data_type !== 'boolean'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['is_routine'],
        message: 'Only yes/no categories can be routines',
      });
    }
  });

const createBaseSchema = customCategoriesMutatorSchema.omit({
  created_at: true,
  updated_at: true,
  created_by_user_id: true,
  updated_by_user_id: true,
});

export const createCustomCategoriesRequestSchema = createBaseSchema
  .extend(routineFieldsShape)
  .superRefine((value, ctx) => {
    if (
      value.is_routine === true &&
      value.data_type &&
      value.data_type !== 'boolean'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['is_routine'],
        message: 'Only yes/no categories can be routines',
      });
    }
    addRoutineScheduleIssue(value, ctx);
  });

export type CustomCategoriesResponse = z.infer<
  typeof customCategoriesResponseSchema
>;
export type UpdateCustomCategoriesRequest = z.infer<
  typeof updateCustomCategoriesRequestSchema
>;

export type CreateCustomCategoriesRequest = z.infer<
  typeof createCustomCategoriesRequestSchema
>;
