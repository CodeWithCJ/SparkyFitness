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

/** Minutes of slack around two workout windows before they count as overlapping. */
export const CALORIE_BURN_DEDUP_WINDOW_MINUTES = 15;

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

function activitiesMatch(
  a: CalorieBurnDedupEntry,
  b: CalorieBurnDedupEntry
): boolean {
  const aName = normalizedActivity(a);
  const bName = normalizedActivity(b);
  if (aName && bName && aName === bName) return true;
  const aCategory = (a.category ?? '').trim().toLowerCase();
  const bCategory = (b.category ?? '').trim().toLowerCase();
  return !!aCategory && !!bCategory && aCategory === bCategory;
}

function durationsSimilar(
  a: CalorieBurnDedupEntry,
  b: CalorieBurnDedupEntry,
  windowMinutes: number
): boolean | null {
  const aDuration =
    typeof a.durationMinutes === 'number' &&
    Number.isFinite(a.durationMinutes) &&
    a.durationMinutes > 0
      ? a.durationMinutes
      : null;
  const bDuration =
    typeof b.durationMinutes === 'number' &&
    Number.isFinite(b.durationMinutes) &&
    b.durationMinutes > 0
      ? b.durationMinutes
      : null;
  if (aDuration === null || bDuration === null) return null;
  const tolerance = Math.max(
    windowMinutes,
    Math.max(aDuration, bDuration) * 0.25
  );
  return Math.abs(aDuration - bDuration) <= tolerance;
}

function entriesOverlap(
  a: CalorieBurnDedupEntry,
  b: CalorieBurnDedupEntry,
  windowMinutes: number
): boolean {
  const aWindow = timeWindowOf(a);
  const bWindow = timeWindowOf(b);
  const toleranceMs = Math.max(0, windowMinutes) * 60000;

  if (aWindow && bWindow) {
    return (
      aWindow.startMs <= bWindow.endMs + toleranceMs &&
      bWindow.startMs <= aWindow.endMs + toleranceMs
    );
  }

  // At least one entry has no clock time: fall back to the same day plus a
  // matching activity and similar duration. Without both facts, do not guess.
  if (!a.entryDate || !b.entryDate || a.entryDate !== b.entryDate) return false;
  if (!activitiesMatch(a, b)) return false;
  const similar = durationsSimilar(a, b, windowMinutes);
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
  const candidates = entries
    .map((entry, index) => ({
      entry,
      index,
      calories: effectiveCalories(entry),
      wearable: isWearableCalorieBurnSource(entry.source),
      window: timeWindowOf(entry),
      activity: normalizedActivity(entry),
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

  const suppressedBy = new Map<number, string>();
  for (let i = 0; i < ordered.length; i += 1) {
    const winner = ordered[i];
    if (!winner || suppressedBy.has(winner.index)) continue;
    for (let j = i + 1; j < ordered.length; j += 1) {
      const other = ordered[j];
      if (!other || suppressedBy.has(other.index)) continue;
      if (other.wearable === winner.wearable) continue;
      if (entriesOverlap(winner.entry, other.entry, windowMinutes)) {
        suppressedBy.set(other.index, winner.entry.id);
      }
    }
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
