import { toLocalDateString, addDays } from '../../utils/dateUtils';

const DAY_MS = 86_400_000;
export const MAX_WRITEBACK_DAYS = 7;

/**
 * Local calendar days to write on a run: from one day before the last successful
 * writeback (1-day overlap so edits/deletes near midnight reconcile) up to today,
 * capped at MAX_WRITEBACK_DAYS. Defaults to yesterday+today on first run. `now` is
 * injectable for tests.
 */
export const computeWritebackDates = (
  lastWritebackIso: string | null,
  now: Date = new Date()
): string[] => {
  let backDays = 1; // default: yesterday + today
  if (lastWritebackIso) {
    const elapsed = Math.floor(
      (now.getTime() - new Date(lastWritebackIso).getTime()) / DAY_MS
    );
    backDays = Math.min(Math.max(elapsed + 1, 1), MAX_WRITEBACK_DAYS);
  }
  // Generate calendar days with addDays (local, DST-safe) rather than subtracting
  // fixed-millisecond offsets, which can skip/duplicate a day across a DST boundary.
  const today = toLocalDateString(now);
  const dates: string[] = [];
  for (let i = backDays; i >= 0; i--) {
    dates.push(addDays(today, -i));
  }
  return dates;
};
