import { addDays, compareDays } from './timezone.ts';

/**
 * Days a person said they are not training (time off), as plain date ranges.
 * It deliberately carries no reason: this is the shape helpers and clients
 * that only need the dates get.
 */
export interface DayPause {
  /** First day off, YYYY-MM-DD. */
  start: string;
  /** Last day off, or null while the person is not sure when they are back. */
  end: string | null;
}

export function isPausedDay(
  day: string,
  pauses: readonly DayPause[] | undefined
): boolean {
  return (pauses ?? []).some(
    (pause) =>
      compareDays(day, pause.start) >= 0 &&
      (pause.end === null || compareDays(day, pause.end) <= 0)
  );
}

/**
 * The first day from `day` on that is not off, or null when an open-ended
 * pause means there is none to name yet.
 */
export function nextOpenDay(
  day: string,
  pauses: readonly DayPause[] | undefined
): string | null {
  let cursor = day;
  // Every pass either returns or moves past the end of one pause, so it runs
  // at most once per pause.
  for (;;) {
    const pause = (pauses ?? []).find((p) => isPausedDay(cursor, [p]));
    if (!pause) return cursor;
    if (pause.end === null) return null;
    cursor = addDays(pause.end, 1);
  }
}

/** How many of the days from `start` to `end`, both included, are off. */
export function countPausedDays(
  start: string,
  end: string,
  pauses: readonly DayPause[] | undefined
): number {
  if (!pauses?.length) return 0;
  let count = 0;
  for (let day = start; compareDays(day, end) <= 0; day = addDays(day, 1)) {
    if (isPausedDay(day, pauses)) count++;
  }
  return count;
}
