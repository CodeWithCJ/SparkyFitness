import type { CombinedMeasurement } from '@/types/checkin';

/**
 * Orders Check-In recent measurements newest day first, then by the time of
 * day each row shows, latest first (#3849).
 *
 * The day comes from `entry_date`, never the timestamp: standard values are
 * stamped with the row's `updated_at`, which every sync bumps, and a backdated
 * Hourly value keeps the moment it was saved. `timeOfDay` returns the row's
 * time in the user's timezone as a sortable `HH:mm:ss` string.
 */
export const sortRecentMeasurements = (
  measurements: CombinedMeasurement[],
  timeOfDay: (timestamp: string) => string
): CombinedMeasurement[] => {
  const timeOf = (measurement: CombinedMeasurement) =>
    Number.isNaN(new Date(measurement.entry_timestamp).getTime())
      ? ''
      : timeOfDay(measurement.entry_timestamp);
  return [...measurements].sort(
    (a, b) =>
      b.entry_date.localeCompare(a.entry_date) ||
      timeOf(b).localeCompare(timeOf(a))
  );
};
