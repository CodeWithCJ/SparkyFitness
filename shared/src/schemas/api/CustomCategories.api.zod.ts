import {
  customCategoriesMutatorSchema,
  customCategoriesSchema,
} from '../database/CustomCategories.zod.ts';
import { z } from 'zod';

const DAY_STRING_RE = /^\d{4}-\d{2}-\d{2}$/;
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
  schedule_start_date: z.string().regex(DAY_STRING_RE).nullable().optional(),
  reminder_times: z
    .array(z.string().regex(REMINDER_TIME_RE))
    .max(3)
    .refine((times) => new Set(times).size === times.length, {
      message: 'Reminder times must be unique',
    })
    .nullable()
    .optional(),
};

export const routineFieldsSchema = z
  .object(routineFieldsShape)
  .superRefine((value, ctx) => {
    if (value.schedule_type === 'specific_days') {
      if (
        !value.schedule_days_of_week ||
        value.schedule_days_of_week.length === 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule_days_of_week'],
          message: 'weekdays are required for a specific-days schedule',
        });
      }
    }
    if (value.schedule_type === 'every_n_days') {
      if (!value.schedule_interval_days) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule_interval_days'],
          message: 'interval days are required for an every-n-days schedule',
        });
      }
    }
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
    if (value.schedule_type === 'specific_days') {
      if (
        !value.schedule_days_of_week ||
        value.schedule_days_of_week.length === 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule_days_of_week'],
          message: 'weekdays are required for a specific-days schedule',
        });
      }
    }
    if (value.schedule_type === 'every_n_days') {
      if (!value.schedule_interval_days) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule_interval_days'],
          message: 'interval days are required for an every-n-days schedule',
        });
      }
    }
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
