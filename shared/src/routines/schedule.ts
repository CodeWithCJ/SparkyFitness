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

export interface RoutineScheduleFields {
  schedule_type?: string | null;
  schedule_days_of_week?: readonly number[] | null;
  schedule_interval_days?: number | null;
}

export type RoutineScheduleIssue = 'weekdays_required' | 'interval_required';

/**
 * What a schedule lacks to ever be due: weekdays for a specific-days one, an
 * interval for an every-n-days one. Null when it is complete. Check the
 * category as it will be saved (an update keeps the fields it omits).
 */
export function routineScheduleIssue(
  fields: RoutineScheduleFields
): RoutineScheduleIssue | null {
  if (
    fields.schedule_type === 'specific_days' &&
    !(fields.schedule_days_of_week && fields.schedule_days_of_week.length > 0)
  ) {
    return 'weekdays_required';
  }
  if (
    fields.schedule_type === 'every_n_days' &&
    !(fields.schedule_interval_days && fields.schedule_interval_days > 0)
  ) {
    return 'interval_required';
  }
  return null;
}

export function isRoutineDueOn(
  category: RoutineCategoryLike,
  date: string
): boolean {
  const rule = routineRule(category);
  if (!rule) return false;
  return isScheduleDueOnDate(rule, date);
}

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
  const scheduleType = category.schedule_type ?? 'daily';
  if (
    scheduleType !== 'daily' &&
    scheduleType !== 'specific_days' &&
    scheduleType !== 'every_n_days'
  ) {
    return 0;
  }
  // A schedule that is incomplete is never due, so no day can add to a streak.
  if (
    routineScheduleIssue({
      schedule_type: scheduleType,
      schedule_days_of_week: category.schedule_days_of_week,
      schedule_interval_days: category.schedule_interval_days,
    }) !== null
  ) {
    return 0;
  }
  const startDate =
    category.schedule_start_date && isDayString(category.schedule_start_date)
      ? category.schedule_start_date
      : null;
  // No day before the start date is due. Every-n-days without a start date
  // counts from 2020-01-01, the anchor isScheduleDueOnDate uses, so the walk
  // must stop there too: an old tick date and a date before the anchor would
  // otherwise step through hundreds of thousands of never-due days.
  const dueFloor =
    startDate ?? (scheduleType === 'every_n_days' ? '2020-01-01' : null);

  let cursor = today;
  if (!isRoutineDueOn(category, cursor) || !doneDates.has(cursor)) {
    cursor = addDays(cursor, -1);
  }

  // Nothing before the earliest completion can extend the streak, so the walk
  // stops there; that bounds it by the history itself, however long the
  // streak.
  let earliestDone: string | null = null;
  for (const day of doneDates) {
    if (isDayString(day) && (earliestDone === null || day < earliestDone)) {
      earliestDone = day;
    }
  }
  if (earliestDone === null) return 0;

  let streak = 0;
  while (cursor >= earliestDone) {
    if (dueFloor && cursor < dueFloor) break;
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

/**
 * Labels and formatters the category lists use to word `routineSummary`.
 * Each app passes its own localized text and time format.
 */
export interface RoutineSummaryFormatters {
  routine: string;
  everyDay: string;
  specificDays: string;
  everyNDays: (days: number) => string;
  reminders: (times: string[]) => string;
  weekday: (day: number) => string;
  formatTime: (time: string) => string;
  /** Joins the parts; defaults to " • ". */
  separator?: string;
}

/**
 * One-line summary of a routine for a category list: Routine, group,
 * schedule and reminder times, joined with " • ". Returns null for a category
 * that is not a routine.
 */
export function routineSummary(
  category: RoutineCategoryLike & { routine_group?: string | null },
  labels: RoutineSummaryFormatters
): string | null {
  if (!category.is_routine) return null;
  const parts = [labels.routine];
  const group = category.routine_group?.trim();
  if (group) parts.push(group);
  if (category.schedule_type === 'specific_days') {
    const days = [...(category.schedule_days_of_week ?? [])]
      .sort((a, b) => a - b)
      .map((day) => labels.weekday(day))
      .filter(Boolean);
    parts.push(days.length > 0 ? days.join(', ') : labels.specificDays);
  } else if (
    category.schedule_type === 'every_n_days' &&
    category.schedule_interval_days != null &&
    category.schedule_interval_days > 0
  ) {
    const interval = category.schedule_interval_days;
    parts.push(interval === 1 ? labels.everyDay : labels.everyNDays(interval));
  } else {
    parts.push(labels.everyDay);
  }
  const times = [...(category.reminder_times ?? [])]
    .filter((time) => Boolean(time))
    .sort()
    .map((time) => labels.formatTime(time))
    .filter(Boolean);
  if (times.length > 0) parts.push(labels.reminders(times));
  return parts.join(labels.separator ?? ' • ');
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
