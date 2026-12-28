import {
  loggingStreak,
  longestLoggingStreak,
  todayInZone,
  type LoggingStreakResponse,
} from '@workspace/shared';
import engagementRepository from '../models/engagementRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

// pg returns DATE columns as Date objects; string covers custom type parsers.
const dayString = (value: string | Date): string =>
  value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : value.slice(0, 10);

async function getLoggingStreak(
  userId: string
): Promise<LoggingStreakResponse> {
  const [rows, timezone] = await Promise.all([
    engagementRepository.getLoggedDates(userId),
    loadUserTimezone(userId),
  ]);
  const days = rows.map((row: { entry_date: string | Date }) =>
    dayString(row.entry_date)
  );
  const today = todayInZone(timezone);
  return {
    current: loggingStreak(days, today),
    longest: longestLoggingStreak(days, today),
  };
}

export default { getLoggingStreak };
