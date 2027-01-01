import {
  CANONICAL_MUSCLES,
  normalizeMuscleList,
  type CanonicalMuscle,
} from '../constants/exerciseTaxonomy.ts';
import type {
  MuscleRecoveryCause,
  MuscleRecoveryLabel,
  MuscleRecoveryResponse,
} from '../schemas/api/WorkoutCoaching.api.zod.ts';
import type { ActivitySport } from './activitySport.ts';
import { setEffortRpe } from './dailyStrain.ts';
import { calorieLinkSideOf } from './exerciseCalorieLink.ts';
import {
  primaryMusclesOf,
  secondaryMusclesOf,
  type MuscleEntry,
  type MuscleSet,
} from './exerciseMuscleAggregates.ts';
import {
  PRIMARY_MUSCLE_SET_WEIGHT,
  SECONDARY_MUSCLE_SET_WEIGHT,
  isHardSet,
} from './muscleVolume.ts';
import {
  addDays,
  instantToDay,
  isValidTimeZone,
  localDateTimeToUtc,
} from './timezone.ts';
import { isLiftingEntry } from './trainingConsistency.ts';
import { sessionLoad } from './trainingLoad.ts';

/**
 * How recovered each muscle is from the last week of lifting and running, as a
 * word: fresh, recovering or tired. Every session leaves a dose on the muscles
 * it worked, and the dose halves every `recoveryHalfLifeHours`. The constants
 * are starting values to tune, not published ones, and the label is an
 * estimate: never shown as a percentage, a diagnosis or an injury warning.
 */

/** Work older than this is ignored. */
export const RECOVERY_LOOKBACK_DAYS = 7;

/** Remaining dose at which a muscle counts as tired, and as recovering. */
export const TIRED_MIN_DOSE = 3;
export const RECOVERING_MIN_DOSE = 1;

export const LEG_RECOVERY_HALF_LIFE_HOURS = 24;
export const DEFAULT_RECOVERY_HALF_LIFE_HOURS = 18;

/** A hard set at `EASY_EFFORT_MAX_RPE` or lower counts for less. */
export const EASY_EFFORT_MAX_RPE = 7;
export const EASY_EFFORT_FACTOR = 0.8;
/** Between the two, or with no effort logged. */
export const NORMAL_EFFORT_FACTOR = 1;
/** A hard set at `MAX_EFFORT_MIN_RPE` or higher counts for more. */
export const MAX_EFFORT_MIN_RPE = 9;
export const MAX_EFFORT_FACTOR = 1.2;

/** Training-load points (`sessionLoad`) of a run that equal one hard set. */
export const RUN_LOAD_PER_DOSE = 40;
/** The most one run can leave on a muscle. */
export const MAX_RUN_DOSE = 8;

export const LEG_MUSCLES: readonly CanonicalMuscle[] = [
  'quadriceps',
  'hamstrings',
  'glutes',
  'calves',
  'adductors',
  'abductors',
];

export const RUNNING_MUSCLES: readonly CanonicalMuscle[] = [
  'quadriceps',
  'hamstrings',
  'glutes',
  'calves',
];

const HOUR_MS = 3_600_000;

export interface RecoverySet extends MuscleSet {
  completed_at?: string | null;
}

/** One finished diary row; the caller drops prefilled plan rows first. */
export interface RecoveryEntry extends MuscleEntry {
  /** The person's local day, YYYY-MM-DD. */
  entry_date: string;
  /** Local wall-clock start, HH:MM or HH:MM:SS. */
  entry_time?: string | null;
  /** The zone `entry_time` was recorded in; the profile's when missing. */
  record_timezone?: string | null;
  category?: string | null;
  sport: ActivitySport;
  source?: string | null;
  /** Shared by copies and parts of one workout from different sources. */
  calorie_link_id?: string | null;
  /** Says which side of the link this is when the source cannot. */
  calorie_link_role?: string | null;
  durationMinutes: number;
  avgHeartRate: number | null;
  zoneSeconds?: readonly { zoneIndex: number; seconds: number }[] | null;
  sets?: RecoverySet[] | null;
  /** A set of the same logged workout was checked off, so unchecked sets were not done. */
  sessionHasCompletedSets?: boolean;
  /** The same logged workout is unfinished and has a started set, so unchecked sets are not done yet. */
  sessionIsLive?: boolean;
}

export interface MuscleRecoveryOptions {
  now: Date;
  /** The profile timezone. */
  timezone: string;
  /** Heart-rate zone floors, for the load of a run. */
  zoneFloors: readonly number[];
}

export function recoveryHalfLifeHours(muscle: CanonicalMuscle): number {
  return LEG_MUSCLES.includes(muscle)
    ? LEG_RECOVERY_HALF_LIFE_HOURS
    : DEFAULT_RECOVERY_HALF_LIFE_HOURS;
}

/** How much a hard set counts for its effort. Reps in reserve wins over RPE. */
export function setEffortFactor(set: MuscleSet): number {
  const rpe = setEffortRpe(set);
  if (rpe === null) return NORMAL_EFFORT_FACTOR;
  if (rpe <= EASY_EFFORT_MAX_RPE) return EASY_EFFORT_FACTOR;
  if (rpe >= MAX_EFFORT_MIN_RPE) return MAX_EFFORT_FACTOR;
  return NORMAL_EFFORT_FACTOR;
}

/** What a run leaves on each running muscle. */
export function runRecoveryDose(load: number): number {
  if (!Number.isFinite(load) || load <= 0) return 0;
  return Math.min(MAX_RUN_DOSE, load / RUN_LOAD_PER_DOSE);
}

/** What is left of a dose after `hours`; work in the future counts as just done. */
export function remainingDose(
  dose: number,
  hours: number,
  muscle: CanonicalMuscle
): number {
  return dose * 0.5 ** (Math.max(0, hours) / recoveryHalfLifeHours(muscle));
}

export function recoveryLabel(remaining: number): MuscleRecoveryLabel {
  if (remaining >= TIRED_MIN_DOSE) return 'tired';
  if (remaining >= RECOVERING_MIN_DOSE) return 'recovering';
  return 'fresh';
}

/** The entry's start, else local noon of its day. */
function entryInstantMs(entry: RecoveryEntry, timezone: string): number {
  if (entry.entry_time) {
    const zone =
      entry.record_timezone && isValidTimeZone(entry.record_timezone)
        ? entry.record_timezone
        : timezone;
    const ms = localDateTimeToUtc(
      `${entry.entry_date}T${entry.entry_time.slice(0, 5)}`,
      zone
    ).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return localDateTimeToUtc(`${entry.entry_date}T12:00`, timezone).getTime();
}

/**
 * When a set was checked off, if that was on the entry's day or the next one
 * (a workout past midnight). A tick made later is someone filling in an old
 * workout, not when the muscle worked.
 */
function setInstantMs(
  set: RecoverySet,
  entry: RecoveryEntry,
  timezone: string
): number | null {
  if (!set.completed_at) return null;
  const done = new Date(set.completed_at);
  if (!Number.isFinite(done.getTime())) return null;
  const day = instantToDay(done, timezone);
  return day === entry.entry_date || day === addDays(entry.entry_date, 1)
    ? done.getTime()
    : null;
}

/** Hard sets that were done, leaving out the unchecked ones of a live workout. */
function hardSetsDone(entry: RecoveryEntry): RecoverySet[] {
  const sets = entry.sets ?? [];
  const checkedOnly =
    entry.sessionHasCompletedSets === true ||
    entry.sessionIsLive === true ||
    sets.some((set) => set.completed_at != null);
  return sets.filter(
    (set) => isHardSet(set) && (!checkedOnly || set.completed_at != null)
  );
}

function isRun(entry: RecoveryEntry): boolean {
  // A lift whose name happens to contain a running word is still a lift.
  return (
    entry.sport === 'running' &&
    entry.category?.trim().toLowerCase() !== 'strength'
  );
}

interface WeighedEntry {
  entry: RecoveryEntry;
  run: boolean;
  hardSets: RecoverySet[];
  /** Run dose, or the number of hard sets: how much this copy says was done. */
  weight: number;
}

/**
 * One workout recorded by two sources (a run on a watch and in another app, or
 * lifts logged by hand and on a watch) is linked by `calorie_link_id`. Only the
 * side that recorded more counts; the sides are never added together.
 */
function withoutLinkedCopies(entries: WeighedEntry[]): WeighedEntry[] {
  const sideOf = ({ entry }: WeighedEntry) => calorieLinkSideOf(entry);
  const groupOf = ({ entry, run }: WeighedEntry) =>
    entry.calorie_link_id
      ? `${entry.calorie_link_id}|${entry.entry_date}|${run ? 'run' : 'lift'}`
      : null;
  const totals = new Map<string, Map<string, number>>();
  for (const item of entries) {
    const group = groupOf(item);
    if (group === null) continue;
    const sides = totals.get(group) ?? new Map<string, number>();
    const side = sideOf(item);
    sides.set(side, (sides.get(side) ?? 0) + item.weight);
    totals.set(group, sides);
  }
  const kept = new Map<string, string>();
  for (const [group, sides] of totals) {
    const [best] = [...sides].sort(
      ([sideA, a], [sideB, b]) => b - a || sideA.localeCompare(sideB)
    );
    if (best) kept.set(group, best[0]);
  }
  return entries.filter((item) => {
    const group = groupOf(item);
    return group === null || kept.get(group) === sideOf(item);
  });
}

interface MuscleTally {
  lifting: number;
  running: number;
  lastDay: string | null;
}

/**
 * Every known muscle's label, in the order of `CANONICAL_MUSCLES`, and the
 * exercises that could not be counted because none of their muscles is
 * recognised. A known muscle with no recent work is fresh; an exercise that
 * could not be read is reported, never assumed fresh.
 */
export function computeMuscleRecovery(
  entries: readonly RecoveryEntry[],
  { now, timezone, zoneFloors }: MuscleRecoveryOptions
): MuscleRecoveryResponse {
  const nowMs = now.getTime();
  const tallies = new Map<CanonicalMuscle, MuscleTally>(
    CANONICAL_MUSCLES.map((muscle) => [
      muscle,
      { lifting: 0, running: 0, lastDay: null },
    ])
  );
  const unknown = new Set<string>();

  const add = (
    muscle: CanonicalMuscle,
    cause: MuscleRecoveryCause,
    dose: number,
    atMs: number,
    day: string
  ) => {
    const tally = tallies.get(muscle);
    if (!tally) return;
    const hours = Math.max(0, (nowMs - atMs) / HOUR_MS);
    if (dose <= 0 || hours > RECOVERY_LOOKBACK_DAYS * 24) return;
    tally[cause] += remainingDose(dose, hours, muscle);
    if (tally.lastDay === null || day > tally.lastDay) tally.lastDay = day;
  };

  const weighed = entries.map((entry): WeighedEntry => {
    const run = isRun(entry);
    const hardSets =
      run || !isLiftingEntry({ ...entry, exercise_category: entry.category })
        ? []
        : hardSetsDone(entry);
    return {
      entry,
      run,
      hardSets,
      weight: run
        ? runRecoveryDose(sessionLoad(entry, zoneFloors))
        : hardSets.length,
    };
  });

  for (const { entry, run, hardSets, weight } of withoutLinkedCopies(weighed)) {
    const entryMs = entryInstantMs(entry, timezone);
    if (run) {
      for (const muscle of RUNNING_MUSCLES) {
        add(muscle, 'running', weight, entryMs, entry.entry_date);
      }
      continue;
    }
    if (hardSets.length === 0) continue;
    const primary = normalizeMuscleList(primaryMusclesOf(entry));
    const secondary = normalizeMuscleList(secondaryMusclesOf(entry)).filter(
      (muscle) => !primary.includes(muscle)
    );
    if (primary.length === 0 && secondary.length === 0) {
      if (entry.exercise_name) unknown.add(entry.exercise_name);
      continue;
    }
    for (const set of hardSets) {
      const effort = setEffortFactor(set);
      const atMs = setInstantMs(set, entry, timezone) ?? entryMs;
      for (const muscle of primary) {
        const dose = PRIMARY_MUSCLE_SET_WEIGHT * effort;
        add(muscle, 'lifting', dose, atMs, entry.entry_date);
      }
      for (const muscle of secondary) {
        const dose = SECONDARY_MUSCLE_SET_WEIGHT * effort;
        add(muscle, 'lifting', dose, atMs, entry.entry_date);
      }
    }
  }

  return {
    muscles: [...tallies].map(([muscle, tally]) => {
      const label = recoveryLabel(tally.lifting + tally.running);
      return {
        muscle,
        label,
        last_trained_date: tally.lastDay,
        cause:
          label === 'fresh'
            ? null
            : tally.running > tally.lifting
              ? 'running'
              : 'lifting',
      };
    }),
    unknown_exercises: [...unknown].sort((a, b) => a.localeCompare(b)),
  };
}

export interface MuscleRecoveryListRow {
  /** Canonical muscle, or the stored name when it is not a known one. */
  muscle: string;
  /** Null when the name is not a known muscle, or no labels were loaded. */
  label: MuscleRecoveryLabel | null;
  cause: MuscleRecoveryCause | null;
  /** YYYY-MM-DD. */
  lastDate: string;
}

const LABEL_ORDER: Record<MuscleRecoveryLabel, number> = {
  tired: 0,
  recovering: 1,
  fresh: 2,
};

/**
 * The rows of the recovery list both apps show: the last-trained dates of the
 * report range joined with today's labels. Spellings of one muscle are
 * combined. Without labels (still loading, an older server) the rows are the
 * stored names and dates alone. Most tired first, then most recent.
 */
export function muscleRecoveryList(
  lastTrained: Record<string, string>,
  recovery: MuscleRecoveryResponse | null | undefined
): MuscleRecoveryListRow[] {
  const rows = new Map<string, MuscleRecoveryListRow>();
  const known = new Map(recovery?.muscles.map((row) => [row.muscle, row]));
  for (const [name, date] of Object.entries(lastTrained)) {
    const muscle = recovery ? normalizeMuscleList([name])[0] : undefined;
    const key = muscle ?? name;
    const current = muscle ? known.get(muscle) : undefined;
    const lastDate = [date, rows.get(key)?.lastDate, current?.last_trained_date]
      .filter((day): day is string => day != null)
      .reduce((latest, day) => (day > latest ? day : latest));
    rows.set(key, {
      muscle: key,
      label: current?.label ?? null,
      cause: current?.cause ?? null,
      lastDate,
    });
  }
  for (const row of recovery?.muscles ?? []) {
    if (rows.has(row.muscle) || row.last_trained_date === null) continue;
    rows.set(row.muscle, {
      muscle: row.muscle,
      label: row.label,
      cause: row.cause,
      lastDate: row.last_trained_date,
    });
  }
  const rank = (row: MuscleRecoveryListRow) =>
    row.label === null ? 3 : LABEL_ORDER[row.label];
  return [...rows.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.lastDate.localeCompare(a.lastDate) ||
      a.muscle.localeCompare(b.muscle)
  );
}
