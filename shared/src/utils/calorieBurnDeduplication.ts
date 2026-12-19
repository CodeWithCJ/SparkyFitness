import { isAppLoggedWorkoutSource } from './exerciseCalorieLink.ts';

/**
 * Deduplicates overlapping calorie burn across SparkyFitness-logged workouts
 * and synced (wearable / health platform) workouts (#2613).
 *
 * Pure and deterministic so the server's daily balance, range totals and the
 * diary UI all agree on which entry was suppressed. With mode `off` (the
 * default) every entry counts, matching the behaviour before this feature.
 */

export const CALORIE_BURN_DEDUP_MODES = [
  'off',
  'prefer_wearable',
  'prefer_sparky',
] as const;

export type CalorieBurnDedupMode = (typeof CALORIE_BURN_DEDUP_MODES)[number];

export const DEFAULT_CALORIE_BURN_DEDUP_MODE: CalorieBurnDedupMode = 'off';

/** Reads a stored or requested preference value as one of the known modes. */
export function resolveCalorieBurnDedupMode(
  value: unknown
): CalorieBurnDedupMode {
  return typeof value === 'string' &&
    (CALORIE_BURN_DEDUP_MODES as readonly string[]).includes(value)
    ? (value as CalorieBurnDedupMode)
    : DEFAULT_CALORIE_BURN_DEDUP_MODE;
}

/** Minutes of slack around two workout windows before they count as overlapping. */
export const CALORIE_BURN_DEDUP_WINDOW_MINUTES = 15;

/** Hard cap on one day's exercise entries read for deduplication. */
export const CALORIE_BURN_DEDUP_MAX_ENTRIES_PER_DAY = 500;

export interface CalorieBurnDedupEntry {
  id: string;
  /** Calendar day, 'YYYY-MM-DD'. */
  entryDate?: string | null;
  /** ISO timestamp or 'HH:MM' / 'HH:MM:SS' on `entryDate`. */
  startTime?: string | null;
  /** ISO timestamp or 'HH:MM' / 'HH:MM:SS' on `entryDate`. */
  endTime?: string | null;
  durationMinutes?: number | null;
  caloriesBurned: number;
  /** Manual link override (#2353); null/undefined counts `caloriesBurned`. */
  caloriesApplied?: number | null;
  source?: string | null;
  name?: string | null;
  category?: string | null;
}

export interface CalorieBurnEntryStatus<
  T extends CalorieBurnDedupEntry = CalorieBurnDedupEntry,
> {
  entry: T;
  /** Calories this entry adds to the daily burn after deduplication. */
  caloriesCounted: number;
  /** False when an overlapping preferred-source entry is counted instead. */
  calorieCounted: boolean;
  /** Id of the entry that is counted instead, or null when this entry counts. */
  deduplicatedBy: string | null;
}

export interface CalorieBurnDedupOptions {
  mode: CalorieBurnDedupMode;
  overlapWindowMinutes?: number;
}

export interface CalorieBurnDedupResult<
  T extends CalorieBurnDedupEntry = CalorieBurnDedupEntry,
> {
  totalBurnedCalories: number;
  entriesWithStatus: CalorieBurnEntryStatus<T>[];
}

function effectiveCalories(entry: CalorieBurnDedupEntry): number {
  const raw = entry.caloriesApplied ?? entry.caloriesBurned ?? 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return 0;
  return raw;
}

/** True when the entry came from a wearable or health platform, not the app. */
export function isWearableCalorieBurnSource(
  source: string | null | undefined
): boolean {
  return !isAppLoggedWorkoutSource(source);
}

function parseClockTime(
  entryDate: string | null | undefined,
  value: string | null | undefined
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (
    /^\d{4}-\d{2}-\d{2}T/.test(trimmed) ||
    /^\d{4}-\d{2}-\d{2} /.test(trimmed)
  ) {
    const parsed = Date.parse(
      trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T')
    );
    return Number.isFinite(parsed) ? parsed : null;
  }
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (match && entryDate) {
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = Number(match[3] ?? 0);
    if (hours > 23 || minutes > 59 || seconds > 59) return null;
    const parsed = Date.parse(
      `${entryDate}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}Z`
    );
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

interface TimeWindow {
  startMs: number;
  endMs: number;
}

interface PreparedDedupEntry<T extends CalorieBurnDedupEntry> {
  entry: T;
  index: number;
  calories: number;
  wearable: boolean;
  window: TimeWindow | null;
  entryDate: string | null;
  activity: string;
  category: string;
  durationMinutes: number | null;
}

function timeWindowOf(entry: CalorieBurnDedupEntry): TimeWindow | null {
  const startMs = parseClockTime(entry.entryDate, entry.startTime);
  if (startMs === null) return null;
  const duration =
    typeof entry.durationMinutes === 'number' &&
    Number.isFinite(entry.durationMinutes) &&
    entry.durationMinutes > 0
      ? entry.durationMinutes * 60000
      : 0;
  const endMs =
    parseClockTime(entry.entryDate, entry.endTime) ?? startMs + duration;
  return { startMs, endMs: Math.max(startMs, endMs) };
}

function normalizedActivity(entry: CalorieBurnDedupEntry): string {
  return `${entry.name ?? ''}`.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeCategory(entry: CalorieBurnDedupEntry): string {
  return (entry.category ?? '').trim().toLowerCase();
}

function positiveDuration(entry: CalorieBurnDedupEntry): number | null {
  return typeof entry.durationMinutes === 'number' &&
    Number.isFinite(entry.durationMinutes) &&
    entry.durationMinutes > 0
    ? entry.durationMinutes
    : null;
}

function activitiesMatchPrepared<T extends CalorieBurnDedupEntry>(
  a: PreparedDedupEntry<T>,
  b: PreparedDedupEntry<T>
): boolean {
  if (a.activity && b.activity && a.activity === b.activity) return true;
  return !!a.category && !!b.category && a.category === b.category;
}

function durationsSimilarPrepared<T extends CalorieBurnDedupEntry>(
  a: PreparedDedupEntry<T>,
  b: PreparedDedupEntry<T>,
  windowMinutes: number
): boolean | null {
  if (a.durationMinutes === null || b.durationMinutes === null) return null;
  const tolerance = Math.max(
    windowMinutes,
    Math.max(a.durationMinutes, b.durationMinutes) * 0.25
  );
  return Math.abs(a.durationMinutes - b.durationMinutes) <= tolerance;
}

function fallbackEntriesOverlapPrepared<T extends CalorieBurnDedupEntry>(
  a: PreparedDedupEntry<T>,
  b: PreparedDedupEntry<T>,
  windowMinutes: number
): boolean {
  // Without both clock times, fall back to the same day plus a matching
  // activity and similar duration. Without those facts, do not guess.
  if (!a.entryDate || !b.entryDate || a.entryDate !== b.entryDate) return false;
  if (!activitiesMatchPrepared(a, b)) return false;
  const similar = durationsSimilarPrepared(a, b, windowMinutes);
  return similar === null ? true : similar;
}

/**
 * Marks overlapping cross-source workouts so only the preferred source counts.
 * Non-overlapping workouts on the same day both count. Entries keep their
 * input order in `entriesWithStatus`.
 */
export function deduplicateExerciseCalorieBurn<T extends CalorieBurnDedupEntry>(
  entries: readonly T[],
  options: CalorieBurnDedupOptions
): CalorieBurnDedupResult<T> {
  const mode = options.mode;
  const windowMinutes =
    typeof options.overlapWindowMinutes === 'number' &&
    Number.isFinite(options.overlapWindowMinutes) &&
    options.overlapWindowMinutes >= 0
      ? options.overlapWindowMinutes
      : CALORIE_BURN_DEDUP_WINDOW_MINUTES;

  if (mode === 'off') {
    let totalBurnedCalories = 0;
    const entriesWithStatus = entries.map((entry) => {
      const caloriesCounted = effectiveCalories(entry);
      totalBurnedCalories += caloriesCounted;
      return {
        entry,
        caloriesCounted,
        calorieCounted: true,
        deduplicatedBy: null,
      };
    });
    return { totalBurnedCalories, entriesWithStatus };
  }

  const preferredWearable = mode === 'prefer_wearable';
  const candidates: PreparedDedupEntry<T>[] = entries
    .map((entry, index) => ({
      entry,
      index,
      calories: effectiveCalories(entry),
      wearable: isWearableCalorieBurnSource(entry.source),
      window: timeWindowOf(entry),
      entryDate: entry.entryDate ?? null,
      activity: normalizedActivity(entry),
      category: normalizeCategory(entry),
      durationMinutes: positiveDuration(entry),
    }))
    .filter((item) => item.calories > 0);

  const ordered = [...candidates].sort((a, b) => {
    const aPreferred = a.wearable === preferredWearable ? 0 : 1;
    const bPreferred = b.wearable === preferredWearable ? 0 : 1;
    if (aPreferred !== bPreferred) return aPreferred - bPreferred;
    const aStart = a.window?.startMs ?? Number.POSITIVE_INFINITY;
    const bStart = b.window?.startMs ?? Number.POSITIVE_INFINITY;
    if (aStart !== bStart) return aStart - bStart;
    if (a.entry.entryDate !== b.entry.entryDate) {
      return `${a.entry.entryDate ?? ''}` < `${b.entry.entryDate ?? ''}`
        ? -1
        : 1;
    }
    if (a.activity !== b.activity) return a.activity < b.activity ? -1 : 1;
    if (b.calories !== a.calories) return b.calories - a.calories;
    return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
  });

  const preferred = ordered.filter(
    (item) => item.wearable === preferredWearable
  );
  const others = ordered.filter((item) => item.wearable !== preferredWearable);
  const timedPreferred = preferred.filter(
    (item): item is PreparedDedupEntry<T> & { window: TimeWindow } =>
      item.window !== null
  );
  const untimedPreferredByDate = new Map<string, PreparedDedupEntry<T>[]>();
  const preferredByDate = new Map<string, PreparedDedupEntry<T>[]>();
  for (const item of preferred) {
    if (!item.entryDate) continue;
    const dateBucket = preferredByDate.get(item.entryDate);
    if (dateBucket) dateBucket.push(item);
    else preferredByDate.set(item.entryDate, [item]);
    if (item.window === null) {
      const untimedBucket = untimedPreferredByDate.get(item.entryDate);
      if (untimedBucket) untimedBucket.push(item);
      else untimedPreferredByDate.set(item.entryDate, [item]);
    }
  }

  // Timed preferred entries are sorted by start time. Prefix maximum ends let
  // a binary search find the earliest overlapping interval in O(log n).
  const timedStarts: number[] = [];
  const prefixMaxEnd: number[] = [];
  let maxEnd = Number.NEGATIVE_INFINITY;
  for (const item of timedPreferred) {
    timedStarts.push(item.window.startMs);
    maxEnd = Math.max(maxEnd, item.window.endMs);
    prefixMaxEnd.push(maxEnd);
  }
  const toleranceMs = Math.max(0, windowMinutes) * 60000;
  const findTimedPreferredWinner = (
    other: PreparedDedupEntry<T>
  ): PreparedDedupEntry<T> | null => {
    const window = other.window;
    if (!window || timedPreferred.length === 0) return null;
    const horizon = window.endMs + toleranceMs;
    let lo = 0;
    let hi = timedStarts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const midStart = timedStarts[mid];
      if (midStart === undefined || midStart > horizon) hi = mid;
      else lo = mid + 1;
    }
    const lastPossible = lo - 1;
    if (lastPossible < 0) return null;
    const earliestEndThreshold = window.startMs - toleranceMs;
    const lastPrefixMax = prefixMaxEnd[lastPossible];
    if (lastPrefixMax === undefined || lastPrefixMax < earliestEndThreshold) {
      return null;
    }
    let left = 0;
    let right = lastPossible;
    while (left < right) {
      const mid = (left + right) >> 1;
      const midPrefixMax = prefixMaxEnd[mid];
      if (midPrefixMax === undefined || midPrefixMax < earliestEndThreshold) {
        left = mid + 1;
      } else {
        right = mid;
      }
    }
    return timedPreferred[left] ?? null;
  };
  const findFallbackWinner = (
    other: PreparedDedupEntry<T>,
    buckets: Map<string, PreparedDedupEntry<T>[]>
  ): PreparedDedupEntry<T> | null => {
    if (!other.entryDate) return null;
    const bucket = buckets.get(other.entryDate);
    if (!bucket) return null;
    for (const item of bucket) {
      if (fallbackEntriesOverlapPrepared(item, other, windowMinutes)) {
        return item;
      }
    }
    return null;
  };

  const suppressedBy = new Map<number, string>();
  for (const other of others) {
    const winner = other.window
      ? (findTimedPreferredWinner(other) ??
        findFallbackWinner(other, untimedPreferredByDate))
      : findFallbackWinner(other, preferredByDate);
    if (winner) suppressedBy.set(other.index, winner.entry.id);
  }

  let totalBurnedCalories = 0;
  const entriesWithStatus = entries.map((entry, index) => {
    const winnerId = suppressedBy.get(index) ?? null;
    if (winnerId !== null) {
      return {
        entry,
        caloriesCounted: 0,
        calorieCounted: false,
        deduplicatedBy: winnerId,
      };
    }
    const caloriesCounted = effectiveCalories(entry);
    totalBurnedCalories += caloriesCounted;
    return {
      entry,
      caloriesCounted,
      calorieCounted: true,
      deduplicatedBy: null,
    };
  });

  return { totalBurnedCalories, entriesWithStatus };
}
