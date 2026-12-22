import moment from 'moment';

/** The longest period a manual sync request may cover, in days. */
export const MAX_SYNC_RANGE_DAYS = 365;
const DATE_FORMAT_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export type SyncDateRangeResult =
  { valid: true } | { valid: false; error: string };

export interface SyncDateRangeOptions {
  /** true: both dates must be sent. false: none, one or both may be sent. */
  required: boolean;
}

function isWellFormed(value: unknown): value is string {
  return typeof value === 'string' && DATE_FORMAT_REGEX.test(value);
}

const isMissing = (value: unknown): boolean =>
  value === undefined || value === null || value === '';

/**
 * Checks the dates of a manual sync request: valid calendar days in
 * YYYY-MM-DD, start not after end, at most MAX_SYNC_RANGE_DAYS apart, and the
 * end no later than tomorrow (a day of slack for time zones). With
 * `required: false` a request with no dates is valid (the provider picks its
 * default window); a start sent alone runs to today, an end sent alone is
 * checked as a single day.
 */
export function validateSyncDateRange(
  startDate: unknown,
  endDate: unknown,
  { required }: SyncDateRangeOptions
): SyncDateRangeResult {
  const hasStart = !isMissing(startDate);
  const hasEnd = !isMissing(endDate);

  if (required && (!hasStart || !hasEnd)) {
    return { valid: false, error: 'startDate and endDate are required.' };
  }
  if (!hasStart && !hasEnd) return { valid: true };

  if (
    (hasStart && !isWellFormed(startDate)) ||
    (hasEnd && !isWellFormed(endDate))
  ) {
    return { valid: false, error: 'Dates must be in YYYY-MM-DD format.' };
  }
  const start = hasStart
    ? moment(startDate as string, 'YYYY-MM-DD', true)
    : null;
  const end = hasEnd ? moment(endDate as string, 'YYYY-MM-DD', true) : null;
  if ((start && !start.isValid()) || (end && !end.isValid())) {
    return { valid: false, error: 'Invalid date values provided.' };
  }

  const today = moment().startOf('day');
  // An omitted end is today, but never earlier than the start: the person's
  // day can be ahead of this server's, and the services default the end to
  // the person's own day. A start beyond tomorrow is refused below.
  const effectiveEnd = end ?? (start?.isAfter(today) ? start : today);
  const effectiveStart = start ?? effectiveEnd;

  if (effectiveStart.isAfter(effectiveEnd)) {
    return {
      valid: false,
      error: 'startDate must be before or equal to endDate.',
    };
  }
  if (effectiveEnd.diff(effectiveStart, 'days') > MAX_SYNC_RANGE_DAYS) {
    return {
      valid: false,
      error: `Date range cannot exceed ${MAX_SYNC_RANGE_DAYS} days. Sync longer periods in parts.`,
    };
  }
  const tomorrow = moment().add(1, 'day').endOf('day');
  if (effectiveEnd.isAfter(tomorrow)) {
    return { valid: false, error: 'endDate cannot be in the future.' };
  }
  return { valid: true };
}
