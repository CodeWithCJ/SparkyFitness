import type { DatabaseClient } from '../db/clientScope.js';
import {
  getUserPreferences,
  getUserTimezoneWithClient,
} from '../models/preferenceRepository.js';
import {
  isValidTimeZone,
  isDayString,
  compareDays,
  todayInZone,
} from '@workspace/shared';

function timezoneOrUtc(tz: string | null | undefined) {
  return tz && isValidTimeZone(tz) ? tz : 'UTC';
}

// Inside a transaction only missing or invalid settings fall back to UTC.
// A failed query must abort both edits.
export async function loadUserTimezoneWithClient(
  client: DatabaseClient,
  userId: string
) {
  return timezoneOrUtc(await getUserTimezoneWithClient(client, userId));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadUserTimezone(userId: any) {
  try {
    const prefs = await getUserPreferences(userId);
    return timezoneOrUtc(prefs?.timezone);
  } catch {
    return 'UTC';
  }
}

/**
 * Resolves the calendar day from which a plan template (re)generates diary
 * entries. `clientDate` is caller-supplied, so it is honored only when it is a
 * valid day string on or after the user's current day; anything earlier or
 * malformed falls back to the user's today. That floor keeps a template refresh
 * anchored to today, since it also bounds the delete of previously generated
 * entries.
 */
async function resolveTemplateStartDay(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  clientDate?: string | null
) {
  const tz = await loadUserTimezone(userId);
  const today = todayInZone(tz);
  if (
    typeof clientDate === 'string' &&
    isDayString(clientDate) &&
    compareDays(clientDate, today) > 0
  ) {
    return clientDate;
  }
  return today;
}

export { loadUserTimezone, resolveTemplateStartDay };
export default {
  loadUserTimezone,
  resolveTemplateStartDay,
};
