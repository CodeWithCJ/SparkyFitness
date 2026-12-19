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
  let start = 0;
  while (start < daysNewestFirst.length && daysNewestFirst[start]! > today) {
    start++;
  }
  const first = daysNewestFirst[start];
  if (first === undefined) return 0;
  if (first !== today && first !== addDays(today, -1)) return 0;
  let streak = 1;
  for (
    let i = 1;
    start + i < daysNewestFirst.length &&
    daysNewestFirst[start + i] === addDays(first, -i);
    i++
  ) {
    streak++;
  }
  return streak;
}
