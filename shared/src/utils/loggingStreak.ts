import { isPausedDay, type DayPause } from './dayPauses.ts';
import { addDays } from './timezone.ts';

/**
 * Consecutive logged days ending today. The streak may start from yesterday
 * when nothing is logged today yet, and future-dated entries after `today` are
 * ignored. `daysNewestFirst` has no duplicate days.
 */
export function loggingStreak(
  daysNewestFirst: readonly string[],
  today: string
): number {
  return loggingStreakWithTimeOff(daysNewestFirst, today, []).days;
}

/**
 * {@link loggingStreak} that time off does not break: a day off with nothing
 * logged is skipped, not added, and `daysOff` says how many were, so a streak
 * never hides them.
 */
export function loggingStreakWithTimeOff(
  daysNewestFirst: readonly string[],
  today: string,
  pauses: readonly DayPause[]
): { days: number; daysOff: number } {
  const logged = new Set(daysNewestFirst);
  const oldest = daysNewestFirst.at(-1);
  if (oldest === undefined) return { days: 0, daysOff: 0 };
  let days = 0;
  let daysOff = 0;
  let skipped = 0;
  // Today is still open, so an empty one does not end the streak.
  let day = logged.has(today) ? today : addDays(today, -1);
  for (; day >= oldest; day = addDays(day, -1)) {
    if (logged.has(day)) {
      days++;
      daysOff += skipped;
      skipped = 0;
    } else if (isPausedDay(day, pauses)) {
      skipped++;
    } else {
      break;
    }
  }
  return { days, daysOff };
}

/** Whether every day strictly between `older` and `newer` is a day off. */
function onlyDaysOffBetween(
  older: string,
  newer: string,
  pauses: readonly DayPause[]
): boolean {
  for (let day = addDays(newer, -1); day > older; day = addDays(day, -1)) {
    if (!isPausedDay(day, pauses)) return false;
  }
  return true;
}

/**
 * The longest run of consecutive logged days up to `today`, newest first. Days
 * off between two logged days do not break a run, as in
 * {@link loggingStreakWithTimeOff}, and are not counted.
 */
export function longestLoggingStreak(
  daysNewestFirst: readonly string[],
  today: string,
  pauses: readonly DayPause[] = []
): number {
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of daysNewestFirst) {
    if (day > today) continue;
    const joined =
      previous !== null && onlyDaysOffBetween(day, previous, pauses);
    run = joined ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return longest;
}
