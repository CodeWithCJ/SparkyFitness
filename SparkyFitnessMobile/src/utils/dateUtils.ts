import { getCalendars } from 'expo-localization';
import {
  isValidTimeZone,
  localDateToDay,
  todayInZone,
  utcToLocalDateTimeInput,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import type { EntryTimeFormat } from './entryTimeDisplay';
import { formatDateToTimeLabel } from './entryTimeDisplay';

/**
 * Converts a timestamp to a local date string (YYYY-MM-DD).
 * Delegates to the shared localDateToDay helper to ensure device-local calendar day consistency.
 */
export const toLocalDateString = (timestamp: string | Date): string => {
  const localDate =
    typeof timestamp === 'string' || typeof timestamp === 'number'
      ? new Date(timestamp)
      : timestamp;
  return localDateToDay(localDate);
};

/**
 * Returns the device's current IANA timezone (e.g. 'America/New_York').
 * Queries expo-localization's native calendar first because Hermes caches
 * `Intl.DateTimeFormat().resolvedOptions().timeZone` across OS timezone changes
 * while the JS runtime stays alive.
 */
export const getDeviceTimezone = (): string => {
  try {
    const calendarTz =
      typeof getCalendars === 'function' ? getCalendars()?.[0]?.timeZone : null;
    if (calendarTz && isValidTimeZone(calendarTz)) {
      return calendarTz;
    }
  } catch {
    // Fall back to Intl when native calendar lookup is unavailable.
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
};

// Get today's date in YYYY-MM-DD format (local timezone)
export const getTodayDate = (): string => {
  const tz = getDeviceTimezone();
  if (tz && isValidTimeZone(tz)) {
    return todayInZone(tz);
  }
  return localDateToDay(new Date());
};

// Add or subtract days from a YYYY-MM-DD date string
export const addDays = (dateString: string, days: number): string => {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day + days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

// Strip any time/timezone suffix from a date string, returning just YYYY-MM-DD
export const normalizeDate = (dateString: string): string =>
  dateString.split('T')[0];

// Format a YYYY-MM-DD date for display ("Mon, Jan 6")
export const formatDate = (dateString: string, locale: string): string => {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
};

// Format a YYYY-MM-DD date for short display ("Jun 30")
export const formatShortDate = (dateString: string, locale: string): string => {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
};

// Format a YYYY-MM-DD date for display ("Today", "Yesterday", or "Mon, Jan 6")
export const formatDateLabel = (
  dateString: string,
  t: TFunction,
  locale: string,
  today: string = getTodayDate()
): string => {
  const normalized = normalizeDate(dateString);
  if (normalized === today) return t('date.today', { defaultValue: 'Today' });
  if (normalized === addDays(today, -1))
    return t('date.yesterday', { defaultValue: 'Yesterday' });
  return formatDate(normalized, locale);
};

export type DateRelation = 'today' | 'past' | 'future';

/**
 * Returns whether a YYYY-MM-DD date is 'today', 'past', or 'future'
 * relative to the device-local calendar day.
 */
export const getDateRelationToToday = (dateString: string): DateRelation => {
  const normalized = normalizeDate(dateString);
  const today = getTodayDate();
  if (normalized === today) return 'today';
  return normalized < today ? 'past' : 'future';
};

// Format a timestamp as a human-readable relative time ("Just now", "3 minutes ago", etc.)
export interface RelativeTimeTranslator {
  (key: string, options: Record<string, unknown>): string;
}

export const formatRelativeTime = (
  timestamp: Date | null,
  translate: RelativeTimeTranslator,
  locale: string,
  timeFormat?: EntryTimeFormat | null
): string => {
  if (!timestamp)
    return translate('date.neverSynced', { defaultValue: 'Never synced' });

  const now = new Date();
  const diffSeconds = Math.floor((now.getTime() - timestamp.getTime()) / 1000);
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);
  const time = formatDateToTimeLabel(timestamp, timeFormat, locale);

  if (diffSeconds < 60)
    return translate('date.justNow', { defaultValue: 'Just now' });
  if (diffMinutes < 60)
    return translate('date.minutesAgo', {
      count: diffMinutes,
      defaultValue: '{{count}} minute ago',
      defaultValue_one: '{{count}} minute ago',
      defaultValue_other: '{{count}} minutes ago',
    });
  if (diffHours < 24)
    return translate('date.hoursAgo', {
      count: diffHours,
      defaultValue: '{{count}} hour ago',
      defaultValue_one: '{{count}} hour ago',
      defaultValue_other: '{{count}} hours ago',
    });
  if (diffDays === 1)
    return translate('date.yesterdayAt', {
      time,
      defaultValue: 'Yesterday at {{time}}',
    });
  const date = timestamp.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
  });
  return translate('date.onDateAt', {
    date,
    time,
    defaultValue: '{{date}} at {{time}}',
  });
};

/**
 * A short age for tight places: "just now", "2m ago", "3h ago", "4d ago".
 * Past a month it names the date instead, so it never reads "40d ago".
 */
export const formatCompactRelativeTime = (
  timestamp: Date,
  translate: RelativeTimeTranslator,
  locale: string,
  nowMs: number = Date.now()
): string => {
  const diffSeconds = Math.floor((nowMs - timestamp.getTime()) / 1000);
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);
  if (diffSeconds < 60)
    return translate('date.justNow', { defaultValue: 'Just now' });
  if (diffMinutes < 60)
    return translate('date.minutesAgoShort', {
      count: diffMinutes,
      defaultValue_one: '{{count}}m ago',
      defaultValue_other: '{{count}}m ago',
    });
  if (diffHours < 24)
    return translate('date.hoursAgoShort', {
      count: diffHours,
      defaultValue_one: '{{count}}h ago',
      defaultValue_other: '{{count}}h ago',
    });
  if (diffDays < 30)
    return translate('date.daysAgoShort', {
      count: diffDays,
      defaultValue_one: '{{count}}d ago',
      defaultValue_other: '{{count}}d ago',
    });
  return timestamp.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
  });
};

/** Weekday of a `YYYY-MM-DD` calendar day, 0 = Sunday, without any timezone shift. */
export const weekdayOfDay = (dateString: string): number => {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(year, month - 1, day).getDay();
};

/** The clock time now, as HH:mm in `timezone`. */
export const nowTimeOfDay = (timezone: string): string =>
  utcToLocalDateTimeInput(new Date().toISOString(), timezone).slice(11, 16);
