/**
 * Bowel tracking (#4798): the types, day and range summaries and the warning
 * rule. The server, the website and the app all read them from here.
 *
 * Two things are never mixed up: a day with nothing logged is unknown, and a
 * day marked "no movement" is a real zero. Averages count only known days.
 */
import { addDays, daysBetween } from './timezone.ts';

/** Bristol Stool Scale types, 1 (hard) to 7 (watery). */
export const BRISTOL_TYPES = [1, 2, 3, 4, 5, 6, 7] as const;
export type BristolType = (typeof BRISTOL_TYPES)[number];

export const BOWEL_CONSISTENCIES = ['hard', 'typical', 'loose'] as const;
export type BowelConsistency = (typeof BOWEL_CONSISTENCIES)[number];

export const BOWEL_AMOUNTS = ['small', 'medium', 'large'] as const;
export type BowelAmount = (typeof BOWEL_AMOUNTS)[number];

export const BOWEL_COLOURS = [
  'brown',
  'yellow',
  'green',
  'black',
  'red',
  'pale',
] as const;
export type BowelColour = (typeof BOWEL_COLOURS)[number];

/** The swatch each colour is picked by, in both apps. */
export const BOWEL_COLOUR_SWATCHES: Record<BowelColour, string> = {
  brown: '#8b5a2b',
  yellow: '#d9a520',
  green: '#4d7c3a',
  black: '#1c1917',
  red: '#b91c1c',
  pale: '#e7dcc3',
};

/** 0 none, 1 mild, 2 moderate, 3 severe. */
export const BOWEL_URGENCY_LEVELS = [0, 1, 2, 3] as const;
/** 0 none, 1 mild, 2 severe. */
export const BOWEL_STRAINING_LEVELS = [0, 1, 2] as const;
export const BOWEL_MAX_PAIN = 10;
export const BOWEL_MAX_DURATION_SECONDS = 4 * 60 * 60;

/** Width of the "usual time" window in hours. */
const USUAL_TIME_WINDOW_HOURS = 2;
/** Fewer timed movements than this say nothing about a usual time. */
const USUAL_TIME_MIN_MOVEMENTS = 5;

/** How far from usual the standard chart puts each type. */
export const BRISTOL_SEVERITY: Record<
  BristolType,
  'normal' | 'mild' | 'severe'
> = {
  1: 'severe',
  2: 'mild',
  3: 'normal',
  4: 'normal',
  5: 'mild',
  6: 'mild',
  7: 'severe',
};

export function bristolConsistency(
  type: number | null | undefined
): BowelConsistency | null {
  if (type === null || type === undefined) return null;
  if (type === 1 || type === 2) return 'hard';
  if (type === 3 || type === 4) return 'typical';
  if (type >= 5 && type <= 7) return 'loose';
  return null;
}

/**
 * Whether to show the "speak to a doctor" note: logged blood, or black or red
 * stool. It is information, never a diagnosis.
 */
export function needsBowelWarning(entry: {
  blood?: boolean | null;
  colour?: string | null;
}): boolean {
  return (
    entry.blood === true || entry.colour === 'black' || entry.colour === 'red'
  );
}

export interface BowelDay {
  date: string;
  count: number;
  /** Marked "no movement": a real zero. */
  no_movement: boolean;
}

export interface BowelMovementLike {
  entry_date: string;
  bristol_type: number | null;
}

/** Every day of the range, with its movement count and "no movement" mark. */
export function bowelDays(
  movements: readonly BowelMovementLike[],
  noMovementDays: Iterable<string>,
  startDate: string,
  endDate: string
): BowelDay[] {
  const counts = new Map<string, number>();
  for (const movement of movements) {
    counts.set(movement.entry_date, (counts.get(movement.entry_date) ?? 0) + 1);
  }
  const marked = new Set(noMovementDays);
  const days: BowelDay[] = [];
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    const count = counts.get(date) ?? 0;
    days.push({ date, count, no_movement: count === 0 && marked.has(date) });
  }
  return days;
}

/** A day's movement count, or null when nothing was logged for it. */
export function knownBowelCount(day: BowelDay): number | null {
  if (day.count > 0) return day.count;
  return day.no_movement ? 0 : null;
}

export interface BowelCalendarDay {
  /**
   * The day's most unusual Bristol type by severity class (3-4, then 2, 5 and
   * 6, then 1 and 7; the latest one within a class); null when no movement had
   * a type.
   */
  icon: BristolType | null;
  /** One per movement, earliest first; null for one without a type. */
  groups: (BowelConsistency | null)[];
}

const SEVERITY_RANK = { normal: 0, mild: 1, severe: 2 } as const;

/**
 * What a calendar shows for each day with a movement, so that a day with more
 * than one kind keeps every one of them.
 */
export function bowelCalendarDays(
  movements: readonly (BowelMovementLike & { occurred_at: string | Date })[]
): Map<string, BowelCalendarDay> {
  const days = new Map<string, BowelCalendarDay>();
  const earliestFirst = [...movements].sort(
    (a, b) =>
      Date.parse(String(a.occurred_at)) - Date.parse(String(b.occurred_at))
  );
  for (const movement of earliestFirst) {
    const day = days.get(movement.entry_date) ?? { icon: null, groups: [] };
    const group = bristolConsistency(movement.bristol_type);
    day.groups.push(group);
    if (group) {
      const type = movement.bristol_type as BristolType;
      if (
        day.icon === null ||
        SEVERITY_RANK[BRISTOL_SEVERITY[type]] >=
          SEVERITY_RANK[BRISTOL_SEVERITY[day.icon]]
      ) {
        day.icon = type;
      }
    }
    days.set(movement.entry_date, day);
  }
  return days;
}

export function averageBristol(
  movements: readonly { bristol_type: number | null }[]
): number | null {
  const types = movements
    .map((m) => m.bristol_type)
    .filter((t): t is number => t !== null);
  if (types.length === 0) return null;
  return types.reduce((sum, t) => sum + t, 0) / types.length;
}

export interface UsualTimeWindow {
  start_hour: number;
  /** Exclusive, and past midnight it wraps (23 to 1). */
  end_hour: number;
  count: number;
  total: number;
}

/** The two hours of the day that hold the most movements. */
export function usualTimeWindow(
  hours: readonly number[]
): UsualTimeWindow | null {
  if (hours.length < USUAL_TIME_MIN_MOVEMENTS) return null;
  const perHour = new Array<number>(24).fill(0);
  for (const hour of hours) {
    if (Number.isInteger(hour) && hour >= 0 && hour < 24) perHour[hour]! += 1;
  }
  let best = 0;
  let bestCount = -1;
  for (let start = 0; start < 24; start += 1) {
    let count = 0;
    for (let offset = 0; offset < USUAL_TIME_WINDOW_HOURS; offset += 1) {
      count += perHour[(start + offset) % 24]!;
    }
    if (count > bestCount) {
      best = start;
      bestCount = count;
    }
  }
  return {
    start_hour: best,
    end_hour: (best + USUAL_TIME_WINDOW_HOURS) % 24,
    count: bestCount,
    total: hours.length,
  };
}

export interface BowelRangeSummary {
  movements: number;
  /** Days with a movement or a "no movement" mark. */
  logged_days: number;
  no_movement_days: number;
  /** Over logged days only; null when nothing was logged. */
  per_day: number | null;
  /** Most days in a row marked "no movement". */
  longest_no_movement_run: number;
  consistency: Record<BowelConsistency, number>;
  /** Movements that have a Bristol type. */
  typed_movements: number;
  bristol_counts: Record<BristolType, number>;
}

export function summarizeBowelRange(
  days: readonly BowelDay[],
  movements: readonly { bristol_type: number | null }[]
): BowelRangeSummary {
  let total = 0;
  let loggedDays = 0;
  let marked = 0;
  let run = 0;
  let longestRun = 0;
  for (const day of days) {
    total += day.count;
    if (knownBowelCount(day) !== null) loggedDays += 1;
    if (day.no_movement) {
      marked += 1;
      run += 1;
      longestRun = Math.max(longestRun, run);
    } else {
      run = 0;
    }
  }
  const consistency: Record<BowelConsistency, number> = {
    hard: 0,
    typical: 0,
    loose: 0,
  };
  const bristolCounts: Record<BristolType, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
  };
  let typed = 0;
  for (const movement of movements) {
    const group = bristolConsistency(movement.bristol_type);
    if (!group) continue;
    typed += 1;
    consistency[group] += 1;
    bristolCounts[movement.bristol_type as BristolType] += 1;
  }
  return {
    movements: total,
    logged_days: loggedDays,
    no_movement_days: marked,
    per_day: loggedDays > 0 ? total / loggedDays : null,
    longest_no_movement_run: longestRun,
    consistency,
    typed_movements: typed,
    bristol_counts: bristolCounts,
  };
}

/** Whole days from the last logged movement to `today`; null when there is none. */
export function daysSinceLastMovement(
  lastMovementDay: string | null,
  today: string
): number | null {
  if (!lastMovementDay) return null;
  return Math.max(0, daysBetween(lastMovementDay, today));
}
