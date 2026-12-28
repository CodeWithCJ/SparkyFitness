import { chatMessageTimestampBucket } from '@workspace/shared';
import type { TFunction } from 'i18next';
import {
  formatDateToTimeLabel,
  type EntryTimeFormat,
} from './entryTimeDisplay';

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
  const bucket = chatMessageTimestampBucket(
    date,
    options.today,
    options.timeZone
  );
  if (!bucket) return null;

  const time = formatDateToTimeLabel(
    date,
    options.timeFormat,
    options.locale,
    options.timeZone
  );

  if (bucket.kind === 'today') {
    return options.t('chat.timestamp.today', {
      defaultValue: 'Today, {{time}}',
      time,
    });
  }
  if (bucket.kind === 'yesterday') {
    return options.t('chat.timestamp.yesterday', {
      defaultValue: 'Yesterday, {{time}}',
      time,
    });
  }
  const dateLabel = formatCalendarDay(
    bucket.day,
    options.locale,
    bucket.kind === 'otherYear'
  );
  return options.t('chat.timestamp.date', {
    defaultValue: '{{date}}, {{time}}',
    date: dateLabel,
    time,
  });
}
