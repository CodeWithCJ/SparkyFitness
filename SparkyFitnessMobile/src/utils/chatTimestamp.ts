import { formatChatTimestampParts } from '@workspace/shared';
import type { TFunction } from 'i18next';
import {
  formatDateToTimeLabel,
  type EntryTimeFormat,
} from './entryTimeDisplay';

/**
 * Formats a chat or coach message timestamp for display, honoring the user's
 * 12h/24h time preference, active locale, and calendar day.
 */
export function formatChatMessageTimestamp(
  date: Date,
  options: {
    today: string;
    locale: string;
    timeZone?: string;
    timeFormat?: EntryTimeFormat | null;
    t: TFunction;
  }
): string | null {
  const parts = formatChatTimestampParts(date, {
    today: options.today,
    locale: options.locale,
    timeZone: options.timeZone,
    formatTime: (value, validZone) =>
      formatDateToTimeLabel(
        value,
        options.timeFormat,
        options.locale,
        validZone
      ),
    labels: {
      today: (time) =>
        options.t('chat.timestamp.today', {
          defaultValue: 'Today, {{time}}',
          time,
        }),
      yesterday: (time) =>
        options.t('chat.timestamp.yesterday', {
          defaultValue: 'Yesterday, {{time}}',
          time,
        }),
      date: (formattedDate, time) =>
        options.t('chat.timestamp.date', {
          defaultValue: '{{date}}, {{time}}',
          date: formattedDate,
          time,
        }),
    },
  });
  return parts?.label ?? null;
}
