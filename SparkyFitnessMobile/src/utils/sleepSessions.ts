import { rankDaySleepEntries } from '@workspace/shared';

import type { SleepEntry } from '../types/sleep';

/**
 * One day's sleeps, main sleep first. A night two sources recorded counts once,
 * from the more detailed record (the shared same-night rule the server uses,
 * #4126), so a longer unstaged phone estimate never replaces a staged watch
 * night, nor shows up beside it as a nap. Sleeps are ranked by
 * `duration_in_seconds`, never `time_asleep_in_seconds`, which is nullable.
 */
export const rankDaySleep = (entriesForDay: SleepEntry[]): SleepEntry[] =>
  rankDaySleepEntries(entriesForDay);

/**
 * The main sleep among sessions already filtered to one day, or null when there are none.
 *
 * The longest session of `rankDaySleep` wins, with deliberately no
 * minimum-duration floor: any threshold
 * would misclassify shift workers and polyphasic sleepers. The trade-off is that a day
 * holding only two short naps promotes the longer one, which is accepted as the simpler
 * rule.
 *
 * Shared with the Diary's `classifySleepDay` so "which session is the night" has exactly
 * one definition — the trend chart and the Diary cards must never disagree about it.
 */
export const selectMainSleep = (
  entriesForDay: SleepEntry[]
): SleepEntry | null => rankDaySleep(entriesForDay)[0] ?? null;
