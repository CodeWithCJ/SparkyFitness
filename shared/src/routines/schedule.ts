import {
  isScheduleDueOnDate,
  type SharedScheduleRule,
} from '../medications/schedules.ts';
import { addDays, isDayString } from '../utils/timezone.ts';

/**
 * A custom category that can be shown as a routine (#3463): a yes/no category
 * with an optional schedule. A routine with no schedule counts as daily.
 */
export interface RoutineCategoryLike {
  id: string;
  is_routine?: boolean | null;
  routine_group?: string | null;
  schedule_type?: string | null;
  schedule_days_of_week?: readonly number[] | null;
  schedule_interval_days?: number | null;
  schedule_start_date?: string | null;
  reminder_times?: readonly string[] | null;
}

export function routineRule(
  category: RoutineCategoryLike
): SharedScheduleRule | null {
  if (!category.is_routine) return null;
  return {
    schedule_type_id: category.schedule_type ?? 'daily',
    days_of_week: category.schedule_days_of_week
      ? [...category.schedule_days_of_week]
      : null,
    interval_days: category.schedule_interval_days ?? null,
    start_date: category.schedule_start_date ?? null,
  };
}

export function isRoutineDueOn(
  category: RoutineCategoryLike,
  date: string
): boolean {
  const rule = routineRule(category);
  if (!rule) return false;
  return isScheduleDueOnDate(rule, date);
}

const MAX_STREAK_LOOKBACK_DAYS = 3660;

/**
 * Consecutive due days the routine was done, walking back from today. Today
 * counts when done; otherwise the walk starts at yesterday. Days the routine
 * is not due are skipped, and a due day that was not done ends the streak.
 */
export function routineStreak(
  doneDates: ReadonlySet<string>,
  category: RoutineCategoryLike,
  today: string
): number {
  if (!isDayString(today) || !category.is_routine) return 0;
  const startDate =
    category.schedule_start_date && isDayString(category.schedule_start_date)
      ? category.schedule_start_date
      : null;

  let cursor = today;
  if (!isRoutineDueOn(category, cursor) || !doneDates.has(cursor)) {
    cursor = addDays(cursor, -1);
  }

  let streak = 0;
  for (let i = 0; i < MAX_STREAK_LOOKBACK_DAYS; i += 1) {
    if (startDate && cursor < startDate) break;
    if (isRoutineDueOn(category, cursor)) {
      if (doneDates.has(cursor)) {
        streak += 1;
      } else {
        break;
      }
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export interface RoutineReminder {
  categoryId: string;
  date: string;
  time: string;
}

export interface UpcomingRoutineReminderOptions {
  /** Skip times before this clock on this date (already past). */
  now?: { date: string; time: string };
  /** Maximum reminders returned. Defaults to 20. */
  cap?: number;
}

export const DEFAULT_ROUTINE_REMINDER_CAP = 20;

/**
 * Reminder slots for the next `days` days starting at `fromDate` inclusive,
 * skipping days a routine is not due and times already past.
 */
export function upcomingRoutineReminders(
  categories: readonly RoutineCategoryLike[],
  fromDate: string,
  days = 7,
  options: UpcomingRoutineReminderOptions = {}
): RoutineReminder[] {
  const cap = options.cap ?? DEFAULT_ROUTINE_REMINDER_CAP;
  if (cap <= 0 || days <= 0 || !isDayString(fromDate)) return [];
  const reminders: RoutineReminder[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(fromDate, offset);
    for (const category of categories) {
      if (!category.is_routine) continue;
      const times = category.reminder_times ?? [];
      if (times.length === 0) continue;
      if (!isRoutineDueOn(category, date)) continue;
      for (const time of times) {
        if (
          options.now &&
          (date < options.now.date ||
            (date === options.now.date && time < options.now.time))
        ) {
          continue;
        }
        reminders.push({ categoryId: category.id, date, time });
      }
    }
  }
  reminders.sort((a, b) =>
    a.date !== b.date
      ? a.date < b.date
        ? -1
        : 1
      : a.time !== b.time
        ? a.time < b.time
          ? -1
          : 1
        : a.categoryId < b.categoryId
          ? -1
          : a.categoryId > b.categoryId
            ? 1
            : 0
  );
  return reminders.slice(0, cap);
}
