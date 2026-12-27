export const BEDTIME_REMINDER_KIND = 'bedtime';

/**
 * When to remind about the night starting on `date`: `leadMinutes` before
 * `bedtime` (`HH:MM`), by the phone's clock. A bedtime before noon is after
 * midnight, so it falls on the next day.
 */
export function bedtimeReminderDate(
  date: string,
  bedtime: string,
  leadMinutes: number
): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hours, minutes] = bedtime.split(':').map(Number);
  const bedtimeAt = new Date(
    year,
    month - 1,
    day + (hours < 12 ? 1 : 0),
    hours,
    minutes
  );
  // Subtract the lead from the instant, not the civil time, so a DST change
  // between the reminder and bedtime cannot put it after bedtime.
  return new Date(bedtimeAt.getTime() - leadMinutes * 60_000);
}
