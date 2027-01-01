import { z } from 'zod';
import { ACTIVITY_SPORTS } from '../../utils/activitySport.ts';
import { calendarDaySchema, isCalendarDay } from './calendarDay.zod.ts';

/** Activities in one page of the activity map. */
export const ACTIVITY_MAP_PAGE_SIZE = 250;

/** Where the next page starts: the last activity of this one. */
const activityMapCursorSchema = z.string().refine((value) => {
  const [day = '', id, ...rest] = value.split('_');
  return (
    rest.length === 0 && isCalendarDay(day) && z.guid().safeParse(id).success
  );
}, 'Invalid cursor');

export const activityMapQuerySchema = z.object({
  /** First and last day (YYYY-MM-DD), both included. */
  from: calendarDaySchema.optional(),
  to: calendarDaySchema.optional(),
  sport: z.enum(ACTIVITY_SPORTS).optional(),
  /** `next_cursor` of the page before; leave out for the first page. */
  cursor: activityMapCursorSchema.optional(),
});
export type ActivityMapQuery = z.infer<typeof activityMapQuerySchema>;

export const activityMapItemSchema = z.object({
  exercise_entry_id: z.string(),
  entry_date: z.string(),
  name: z.string(),
  sport: z.enum(ACTIVITY_SPORTS),
  /** The provider the activity came from, to open its details. */
  source: z.string().nullable(),
  distance_km: z.number().min(0),
  /**
   * The thinned route, one text per unbroken stretch (`decodeMapLine`). The
   * full track is never sent.
   */
  lines: z.array(z.string()),
});
export type ActivityMapItem = z.infer<typeof activityMapItemSchema>;

export const activityMapResponseSchema = z.object({
  /** Newest first. */
  activities: z.array(activityMapItemSchema),
  next_cursor: z.string().nullable(),
  /** Older activities whose line is not worked out yet (first page only). */
  pending_count: z.number().int().min(0),
});
export type ActivityMapResponse = z.infer<typeof activityMapResponseSchema>;
