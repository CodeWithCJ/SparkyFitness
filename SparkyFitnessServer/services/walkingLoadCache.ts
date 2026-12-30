import { createHash } from 'node:crypto';
import {
  addDays,
  BRISK_WALK_STEPS_PER_MINUTE,
  BRISK_WALK_ZONE,
  daysBetween,
  daysInRange,
  LIGHT_WALK_STEPS_PER_MINUTE,
  MAX_STEP_INTERVAL_SECONDS,
  type TimeWindow,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { signedInUserIdOr } from '../db/poolManager.js';
import {
  deleteWalkingLoads,
  getStepRowVersions,
  getStoredWalkingLoads,
  saveWalkingLoads,
  type StoredWalkingLoad,
  type WalkingLoadKind,
} from '../models/dailyWalkingLoadRepository.js';

/**
 * Saved walking load per day, so a report does not add up months of
 * minute-by-minute steps on every read.
 *
 * Nothing has to tell this cache that data changed. Every read fingerprints
 * what each day's load depends on (when its step rows last changed, the
 * workouts that touch it, the formula) and uses a saved load only when the
 * fingerprint still matches, so a late sync, an edited workout or a deleted
 * source is picked up on the next read. Loads are looked up in memory, then in
 * `daily_walking_loads`, and only days found in neither are worked out.
 */

/**
 * Raise this when a change to the walking formula, or to how a day's steps are
 * picked, gives different loads (`dayWalkingLoad`, `getWalkingStepsByDay`,
 * `getAllDayStepsByDay`); saved loads are then worked out again.
 */
export const WALKING_LOAD_VERSION = 1;

const FORMULA = [
  WALKING_LOAD_VERSION,
  LIGHT_WALK_STEPS_PER_MINUTE,
  BRISK_WALK_STEPS_PER_MINUTE,
  BRISK_WALK_ZONE,
  MAX_STEP_INTERVAL_SECONDS,
];

/** People (per kind) kept in memory, least recently used dropped first. */
const MAX_MEMORY_ENTRIES = 100;
/** Days kept per entry: a 174-day curve, and some browsing back. */
const MAX_MEMORY_DAYS = 400;
/** Changed days this close together are read in one go. */
const MERGE_GAP_DAYS = 3;

const memory = new Map<string, Map<string, StoredWalkingLoad>>();

function memoryFor(userId: string, kind: WalkingLoadKind) {
  const id = `${kind}:${userId}`;
  const entry = memory.get(id) ?? new Map<string, StoredWalkingLoad>();
  memory.delete(id);
  memory.set(id, entry);
  if (memory.size > MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  return entry;
}

function remember(
  entry: Map<string, StoredWalkingLoad>,
  row: StoredWalkingLoad
) {
  entry.delete(row.day);
  entry.set(row.day, row);
  if (entry.size > MAX_MEMORY_DAYS) {
    const oldest = entry.keys().next().value;
    if (oldest !== undefined) entry.delete(oldest);
  }
}

/** Empties the memory layer, as a server restart does. For tests. */
export function clearWalkingLoadMemory(): void {
  memory.clear();
}

/** Groups sorted days into ranges, joining ones a few days apart. */
function toRanges(days: readonly string[]): Array<[string, string]> {
  const ranges: Array<[string, string]> = [];
  for (const day of days) {
    const last = ranges.at(-1);
    if (last && daysBetween(last[1], day) <= MERGE_GAP_DAYS) last[1] = day;
    else ranges.push([day, day]);
  }
  return ranges;
}

interface WalkingLoadRequest {
  userId: string;
  kind: WalkingLoadKind;
  start: string;
  end: string;
  /** Days either side whose step rows can hold steps of a day. */
  reachDays: number;
  /** The profile timezone, when the split into days depends on it. */
  timezone?: string;
  /** The workouts taken out of each day. */
  windowsByDay: ReadonlyMap<string, readonly TimeWindow[]>;
  /** Works out the loads of a range; a day left out has none. */
  compute: (start: string, end: string) => Promise<ReadonlyMap<string, number>>;
}

/** The walking load of each day from `start` to `end`, only days with some. */
export async function cachedWalkingLoads({
  userId,
  kind,
  start,
  end,
  reachDays,
  timezone,
  windowsByDay,
  compute,
}: WalkingLoadRequest): Promise<Map<string, number>> {
  // Read before any samples: a sync landing in between leaves an old key on a
  // new load, which the next read works out again, never the reverse.
  const versions = await getStepRowVersions(
    userId,
    addDays(start, -reachDays),
    addDays(end, reachDays)
  );
  const keys = new Map<string, string>();
  for (const day of daysInRange(start, end)) {
    const rows = daysInRange(addDays(day, -reachDays), addDays(day, reachDays))
      .filter((d) => versions.has(d))
      .map((d) => [d, versions.get(d)]);
    if (rows.length === 0) continue;
    const windows = (windowsByDay.get(day) ?? [])
      .map((w) => [w.startMs, w.endMs])
      .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    keys.set(
      day,
      createHash('sha256')
        .update(JSON.stringify([FORMULA, timezone ?? null, rows, windows]))
        .digest('base64url')
    );
  }

  const entry = memoryFor(userId, kind);
  const found = new Map<string, number>();
  const useIfCurrent = (row: StoredWalkingLoad | undefined) => {
    if (!row || keys.get(row.day) !== row.key) return;
    found.set(row.day, row.load);
    remember(entry, row);
  };
  for (const day of keys.keys()) useIfCurrent(entry.get(day));

  // Days whose steps were deleted, such as by removing a source's synced data.
  const forgotten = [...entry.keys()].filter(
    (day) => day >= start && day <= end && !keys.has(day)
  );
  for (const day of forgotten) entry.delete(day);

  // The table is the owner's alone, so someone acting for them goes without.
  const canStore = signedInUserIdOr(userId) === userId;
  let gone: string[] = [];
  if (
    canStore &&
    (found.size < keys.size || keys.size === 0 || forgotten.length > 0)
  ) {
    try {
      const stored = await getStoredWalkingLoads(userId, kind, start, end);
      stored.forEach(useIfCurrent);
      gone = stored.filter((row) => !keys.has(row.day)).map((row) => row.day);
    } catch (error) {
      log('warn', `Could not read saved walking loads for ${userId}:`, error);
    }
  }

  const missing = [...keys.keys()].filter((day) => !found.has(day));
  const fresh: StoredWalkingLoad[] = [];
  for (const [from, to] of toRanges(missing)) {
    const loads = await compute(from, to);
    for (const day of daysInRange(from, to)) {
      const key = keys.get(day);
      if (key === undefined || found.has(day)) continue;
      const row = { day, load: loads.get(day) ?? 0, key };
      found.set(day, row.load);
      remember(entry, row);
      fresh.push(row);
    }
  }

  if (canStore && (fresh.length > 0 || gone.length > 0)) {
    try {
      await saveWalkingLoads(userId, kind, fresh);
      await deleteWalkingLoads(userId, kind, gone);
    } catch (error) {
      log('warn', `Could not save walking loads for ${userId}:`, error);
    }
  }

  return new Map(
    [...found]
      .filter(([, load]) => load > 0)
      .sort(([a], [b]) => a.localeCompare(b))
  );
}
