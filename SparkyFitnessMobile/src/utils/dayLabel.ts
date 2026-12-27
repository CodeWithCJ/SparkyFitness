import { dayToPickerDate, isDayString } from '@workspace/shared';
import { getAppLocale } from '../localization';

/** "Oct 14, 2026" for a YYYY-MM-DD calendar day, without a UTC conversion. */
export function formatCalendarDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(getAppLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** "Wed, Oct 14" (or "Wed, October 14") for a YYYY-MM-DD calendar day. */
export function formatDayLabel(
  day: string,
  month: 'long' | 'short' = 'short'
): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(getAppLocale(), {
    weekday: 'short',
    month,
    day: 'numeric',
  });
}

/**
 * `formatDayLabel`, with the year added ("Thu, Jan 7, 2027") when the day is
 * not in the same year as `today`, so a date in another year is not mistaken
 * for one in this year.
 */
export function formatDayLabelWithOtherYear(
  day: string,
  today: string,
  month: 'long' | 'short' = 'short'
): string {
  const [y, m, d] = day.split('-').map(Number);
  const sameYear = today.slice(0, 4) === day.slice(0, 4);
  return new Date(y, m - 1, d).toLocaleDateString(getAppLocale(), {
    weekday: 'short',
    month,
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** A calendar day with its year, for dates far enough out that the year matters; anything else as it is. */
export const formatDateWithYear = (day: string): string => {
  if (!isDayString(day)) return day;
  return dayToPickerDate(day).toLocaleDateString(getAppLocale(), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

/** "Mar 2026" for a YYYY-MM-DD calendar day, for an axis that spans months. */
export function formatMonthYear(day: string): string {
  return dayToPickerDate(day).toLocaleDateString(getAppLocale(), {
    month: 'short',
    year: 'numeric',
  });
}
