import { z } from 'zod/v4';
import { isCalendarDay } from '@workspace/shared';

const calendarDay = z
  .string()
  .refine(isCalendarDay, { message: 'Expected a real YYYY-MM-DD date' });

// Only the plan dates are checked; the other fields pass through unchanged.
export const MealPlanTemplateBodySchema = z
  .looseObject({
    start_date: calendarDay.optional(),
    end_date: calendarDay.nullable().optional(),
  })
  .refine(
    ({ start_date, end_date }) =>
      !start_date || !end_date || end_date >= start_date,
    { message: 'end_date must not be before start_date', path: ['end_date'] }
  );
