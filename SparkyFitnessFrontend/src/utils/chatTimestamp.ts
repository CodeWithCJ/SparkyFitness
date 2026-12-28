import {
  chatMessageTimestampBucket,
  isValidTimeZone,
  todayInZone,
  localDateToDay,
} from '@workspace/shared';
import type { TFunction } from 'i18next';

function formatCalendarDay(
  day: string,
  locale: string,
  includeYear: boolean
): string {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date, 12)).toLocaleDateString(
    locale,
    {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    }
  );
}

function formatClockTime(
  date: Date,
  timeFormat: string,
  locale: string,
  timeZone?: string
): string {
  const zoneOption = timeZone ? { timeZone } : {};
  if (timeFormat === 'HH:mm') {
    return date.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      ...zoneOption,
    });
  }
  return date.toLocaleTimeString(locale, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...zoneOption,
  });
}

export interface FormattedChatTimestamp {
  label: string;
  fullTitle: string;
  iso: string;
}

/**
 * Formats a chat or coach message timestamp for display using the user's
 * time zone, 12h/24h preference, and active locale.
 */
export function formatChatMessageTimestamp(
  date: Date,
  options: {
    today?: string;
    locale: string;
    timeZone?: string;
    timeFormat: string;
    t: TFunction;
  }
): FormattedChatTimestamp | null {
  const validZone =
    options.timeZone && isValidTimeZone(options.timeZone)
      ? options.timeZone
      : undefined;
  const today =
    options.today ??
    (validZone ? todayInZone(validZone) : localDateToDay(new Date()));
  const bucket = chatMessageTimestampBucket(date, today, validZone);
  if (!bucket) return null;

  const time = formatClockTime(
    date,
    options.timeFormat,
    options.locale,
    validZone
  );

  const fullDate = formatCalendarDay(bucket.day, options.locale, true);
  const fullTitle = options.t('thread.timestamp.date', '{{date}}, {{time}}', {
    date: fullDate,
    time,
  });

  let label: string;
  if (bucket.kind === 'today') {
    label = options.t('thread.timestamp.today', 'Today, {{time}}', { time });
  } else if (bucket.kind === 'yesterday') {
    label = options.t('thread.timestamp.yesterday', 'Yesterday, {{time}}', {
      time,
    });
  } else {
    const dateLabel = formatCalendarDay(
      bucket.day,
      options.locale,
      bucket.kind === 'otherYear'
    );
    label = options.t('thread.timestamp.date', '{{date}}, {{time}}', {
      date: dateLabel,
      time,
    });
  }

  return {
    label,
    fullTitle,
    iso: date.toISOString(),
  };
}
