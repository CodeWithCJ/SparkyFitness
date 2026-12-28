import {
  formatChatTimestampParts,
  type FormattedChatTimestampParts,
} from '@workspace/shared';
import type { TFunction } from 'i18next';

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
  const formatter = new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...zoneOption,
  });
  if (timeFormat === 'h:mm a') {
    return formatter
      .formatToParts(date)
      .map((part) =>
        part.type === 'dayPeriod'
          ? part.value.toLocaleLowerCase(locale)
          : part.value
      )
      .join('');
  }
  return formatter.format(date);
}

export type FormattedChatTimestamp = FormattedChatTimestampParts;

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
  return formatChatTimestampParts(date, {
    today: options.today,
    locale: options.locale,
    timeZone: options.timeZone,
    formatTime: (value, validZone) =>
      formatClockTime(value, options.timeFormat, options.locale, validZone),
    labels: {
      today: (time) =>
        options.t('thread.timestamp.today', 'Today, {{time}}', { time }),
      yesterday: (time) =>
        options.t('thread.timestamp.yesterday', 'Yesterday, {{time}}', {
          time,
        }),
      date: (formattedDate, time) =>
        options.t('thread.timestamp.date', '{{date}}, {{time}}', {
          date: formattedDate,
          time,
        }),
    },
  });
}
