/**
 * Linking a workout logged in SparkyFitness to the same session synced from a
 * watch or a health platform, so the session's calories count once (#2353).
 *
 * Both sides keep their own estimate in `calories_burned`. A link only decides
 * what each side adds to the daily balance (`calories_applied`, see
 * `entryCaloriesCounted`), so no estimate is ever lost.
 */

export const CALORIE_LINK_RESOLUTIONS = [
  'sparkyfitness',
  'synced',
  'higher',
  'lower',
  'average',
  'custom',
] as const;

export type CalorieLinkResolution = (typeof CALORIE_LINK_RESOLUTIONS)[number];

/**
 * Whether a workout was logged in SparkyFitness itself (typed in, or started
 * from the app's workout flow, or logged on the web with no source) rather
 * than synced from a watch or provider.
 */
export function isAppLoggedWorkoutSource(
  source: string | null | undefined
): boolean {
  const normalized = (source ?? '').trim().toLowerCase();
  return (
    normalized === '' || normalized === 'manual' || normalized === 'sparky'
  );
}

/** Workout sources whose stable entries can carry a manual calorie link. */
export function isCalorieLinkWorkoutSource(
  source: string | null | undefined
): boolean {
  return (
    isAppLoggedWorkoutSource(source) || source?.trim().toLowerCase() === 'hevy'
  );
}

/**
 * Sources the app writes itself (a preset session's child rows and a prefill
 * plan's rows). They are not synced from a device, so they cannot be linked.
 */
const APP_WRITTEN_EXERCISE_SOURCES: readonly string[] = [
  'workout preset',
  'workout plan',
];

/**
 * A synced workout (not logged here, not Hevy). A single one can be linked to a
 * synced workout from another source, such as the same run from Apple Health
 * and Garmin; the server checks that it has a source id and no session.
 */
export function isSyncedLinkableSource(
  source: string | null | undefined
): boolean {
  const normalized = (source ?? '').trim().toLowerCase();
  return (
    normalized !== '' &&
    !isCalorieLinkWorkoutSource(source) &&
    !APP_WRITTEN_EXERCISE_SOURCES.includes(normalized)
  );
}

export const CALORIE_LINK_ROLES = ['primary', 'secondary'] as const;

export type CalorieLinkRole = (typeof CALORIE_LINK_ROLES)[number];

/**
 * Which side of a link an entry is: the `manual` side (counted by
 * `sparkyfitness`, `average` and `custom`) or the `synced` side. A link between
 * a logged workout and a synced one reads it from the source. A link between
 * two synced workouts stores it in `calorie_link_role`, since neither source
 * says which side is which.
 */
export function calorieLinkSideOf(entry: {
  source?: string | null;
  calorie_link_role?: CalorieLinkRole | string | null;
}): 'manual' | 'synced' {
  if (entry.calorie_link_role === 'primary') return 'manual';
  if (entry.calorie_link_role === 'secondary') return 'synced';
  return isCalorieLinkWorkoutSource(entry.source) ? 'manual' : 'synced';
}

/** A set time this far outside the synced workout's window still matches. */
export const CALORIE_LINK_MATCH_SLACK_MS = 10 * 60 * 1000;

export interface LinkedCaloriesInput {
  /** Sum of `calories_burned` over the SparkyFitness workout's entries. */
  manualTotal: number;
  /** `calories_burned` of the synced entry. */
  syncedTotal: number;
  resolution: CalorieLinkResolution;
  /** Required for `custom`. */
  customCalories?: number;
}

export interface LinkedCalories {
  /**
   * Calories the SparkyFitness workout counts in total. Null means its own
   * estimate counts, unchanged.
   */
  manualCounted: number | null;
  /** Same for the synced entry. 0 means it counts nothing. */
  syncedCounted: number | null;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * The side a resolution counts whatever the two estimates are, or null for
 * `higher` and `lower`, which pick by them. `average` and `custom` put their
 * figure on the SparkyFitness side.
 */
export function calorieLinkFixedSide(
  resolution: CalorieLinkResolution
): 'manual' | 'synced' | null {
  switch (resolution) {
    case 'sparkyfitness':
    case 'average':
    case 'custom':
      return 'manual';
    case 'synced':
      return 'synced';
    case 'higher':
    case 'lower':
      return null;
  }
}

/**
 * Decides what each side of a link counts. The pair always counts one figure:
 * the side not chosen is set to 0, and `average` and `custom` put their figure
 * on the SparkyFitness side.
 */
export function resolveLinkedCalories({
  manualTotal,
  syncedTotal,
  resolution,
  customCalories,
}: LinkedCaloriesInput): LinkedCalories {
  const keepManual: LinkedCalories = {
    manualCounted: null,
    syncedCounted: 0,
  };
  const keepSynced: LinkedCalories = {
    manualCounted: 0,
    syncedCounted: null,
  };
  if (resolution === 'average')
    return {
      manualCounted: round1((manualTotal + syncedTotal) / 2),
      syncedCounted: 0,
    };
  if (resolution === 'custom')
    return {
      manualCounted: round1(Math.max(0, customCalories ?? 0)),
      syncedCounted: 0,
    };
  const side =
    calorieLinkFixedSide(resolution) ??
    ((
      resolution === 'higher'
        ? manualTotal >= syncedTotal
        : manualTotal <= syncedTotal
    )
      ? 'manual'
      : 'synced');
  return side === 'manual' ? keepManual : keepSynced;
}

/**
 * Splits a workout's counted total over its exercise entries in proportion to
 * their own estimates (equally when they are all 0), so the parts add back up to
 * the total.
 */
export function distributeCountedCalories(
  estimates: readonly number[],
  total: number
): number[] {
  if (estimates.length === 0) return [];
  const sum = estimates.reduce((acc, value) => acc + Math.max(0, value), 0);
  const shares = estimates.map((value) =>
    sum > 0 ? (Math.max(0, value) / sum) * total : total / estimates.length
  );
  const rounded = shares.map(round1);
  // Rounding can drift the sum by a tenth; settle it on the largest share.
  const drift = round1(total - rounded.reduce((acc, value) => acc + value, 0));
  if (drift !== 0) {
    let largest = 0;
    rounded.forEach((value, index) => {
      if (value > (rounded[largest] ?? 0)) largest = index;
    });
    rounded[largest] = round1((rounded[largest] ?? 0) + drift);
  }
  return rounded;
}

export interface LinkWindow {
  startMs: number;
  endMs: number;
}

export type CalorieLinkMatch = 'sets_within' | 'overlap';

/**
 * Says whether a synced workout looks like the SparkyFitness one.
 *
 * `sets_within`: every set that has a completion time falls inside the synced
 * workout's window (plus slack). This needs no guess from exercise types.
 * `overlap`: the SparkyFitness workout has no set times, but its own window
 * overlaps the synced one. Null: no evidence either way, so the person decides.
 */
export function matchCalorieLink(
  manual: { setTimesMs: readonly number[]; window: LinkWindow | null },
  synced: LinkWindow | null,
  slackMs: number = CALORIE_LINK_MATCH_SLACK_MS
): CalorieLinkMatch | null {
  if (!synced) return null;
  const from = synced.startMs - slackMs;
  const to = synced.endMs + slackMs;
  const times = manual.setTimesMs.filter((ms) => Number.isFinite(ms));
  if (times.length > 0) {
    return times.every((ms) => ms >= from && ms <= to) ? 'sets_within' : null;
  }
  if (
    manual.window &&
    manual.window.startMs <= to &&
    manual.window.endMs >= from
  ) {
    return 'overlap';
  }
  return null;
}
