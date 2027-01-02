import {
  addDays,
  instantToDay,
  localDateTimeToUtc,
  mapRawSportValue,
} from '@workspace/shared';
import type { ImportFitFileResult } from '@workspace/shared';
import {
  getWorkoutsBetween,
  hasImportedWorkout,
} from '../models/importedWorkoutRepository.js';
import type { NearbyWorkoutRow } from '../models/importedWorkoutRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/** Diary times are kept to the minute, and two devices rarely start together. */
const START_TOLERANCE_MS = 3 * 60 * 1000;
const DURATION_TOLERANCE_SECONDS = 3 * 60;
const DURATION_TOLERANCE_SHARE = 0.1;

export interface ImportedWorkout {
  source: string;
  sourceId: string;
  startTime: Date;
  sport: string;
  /** Timer and elapsed time; either may be what the other copy stored. */
  durationsSeconds: number[];
}

function startOf(row: NearbyWorkoutRow, timezone: string): number | null {
  const recorded = [row.track_start, row.lap_start]
    .map((value) => (value ? new Date(value).getTime() : NaN))
    .filter((ms) => Number.isFinite(ms));
  if (recorded.length > 0) return Math.min(...recorded);
  if (!row.entry_time) return null;
  const ms = localDateTimeToUtc(
    `${row.entry_date}T${row.entry_time.slice(0, 5)}`,
    row.record_timezone || timezone
  ).getTime();
  return Number.isFinite(ms) ? ms : null;
}

const similarDuration = (a: number, b: number): boolean =>
  Math.abs(a - b) <=
  Math.max(
    DURATION_TOLERANCE_SECONDS,
    DURATION_TOLERANCE_SHARE * Math.max(a, b)
  );

/**
 * The diary workout an imported one is a copy of: it starts within a few
 * minutes, lasts about as long and is not plainly another sport. The closest
 * start wins. A session of several exercises counts as one workout.
 */
export function findMatchingWorkout(
  workout: ImportedWorkout,
  rows: readonly NearbyWorkoutRow[],
  timezone: string
): NonNullable<ImportFitFileResult['duplicateOf']> | null {
  const groups = new Map<string, NearbyWorkoutRow[]>();
  for (const row of rows) {
    const key = row.exercise_preset_entry_id ?? row.id;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const sport = mapRawSportValue(workout.sport);
  let best: { row: NearbyWorkoutRow; apart: number } | null = null;
  for (const group of groups.values()) {
    const starts = group.flatMap((row) => startOf(row, timezone) ?? []);
    if (starts.length === 0) continue;
    const apart = Math.abs(Math.min(...starts) - workout.startTime.getTime());
    if (apart > START_TOLERANCE_MS || (best && apart >= best.apart)) continue;

    const durations = [
      group.reduce((sum, row) => sum + row.duration_minutes * 60, 0),
      ...(group.length === 1 ? [group[0]!.elapsed_time_seconds ?? 0] : []),
    ].filter((seconds) => seconds > 0);
    if (
      !durations.some((a) =>
        workout.durationsSeconds.some((b) => similarDuration(a, b))
      )
    ) {
      continue;
    }
    const otherSport = mapRawSportValue(group[0]!.exercise_name);
    if (sport !== 'other' && otherSport !== 'other' && sport !== otherSport) {
      continue;
    }
    best = { row: group[0]!, apart };
  }
  return best
    ? {
        exerciseEntryId: best.row.id,
        name: best.row.preset_name ?? best.row.exercise_name ?? '',
        entryDate: best.row.entry_date,
        source: best.row.source,
      }
    : null;
}

/** The workout already in the diary, or null when the file is new or an update. */
export async function findImportDuplicate(
  userId: string,
  actingUserId: string,
  workout: ImportedWorkout
): Promise<NonNullable<ImportFitFileResult['duplicateOf']> | null> {
  if (
    await hasImportedWorkout(
      userId,
      actingUserId,
      workout.source,
      workout.sourceId
    )
  ) {
    return null;
  }
  const timezone = await loadUserTimezone(userId);
  const day = instantToDay(workout.startTime, timezone);
  // A day either side: the other copy may be dated in the zone it was made in.
  const rows = await getWorkoutsBetween(
    userId,
    actingUserId,
    addDays(day, -1),
    addDays(day, 1)
  );
  return findMatchingWorkout(workout, rows, timezone);
}
