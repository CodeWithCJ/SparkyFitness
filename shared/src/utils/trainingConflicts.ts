import type {
  PlannedItem,
  PlannedStatus,
  TrainingConflict,
} from '../schemas/api/TrainingCalendar.api.zod.ts';
import { normalizeMuscle } from '../constants/exerciseTaxonomy.ts';
import { isWarmupSetType } from './dropSetCalculator.ts';
import {
  PRIMARY_MUSCLE_SET_WEIGHT,
  SECONDARY_MUSCLE_SET_WEIGHT,
} from './muscleVolume.ts';
import {
  primaryMusclesOf,
  secondaryMusclesOf,
} from './exerciseMuscleAggregates.ts';
import type { IntervalPlan } from './runIntervals.ts';
import type { PlanSlot } from './trainingCalendar.ts';
import { addDays, compareDays, daysBetween } from './timezone.ts';
import { weekStartOf } from './trainingConsistency.ts';

/**
 * Planned days that work against each other, across the run program and the
 * lifting plans. The reason is fresh legs for the runs that matter, not that
 * running costs muscle. Most spacing advice is coaching practice rather than
 * trial results, so these are pointers a person can ignore, and the numbers are
 * starting values. A hard run and a leg day on the same day are fine and never
 * reported; the long run is the exception. Ids and days only: each app words its own text.
 */

/** Leg sets that make a session a heavy leg day. */
export const HEAVY_LEG_SETS = 6;
/** A long run lasts at least this many minutes. */
export const LONG_RUN_MIN_MINUTES = 60;
/** ... and at least this many times the median of the week's other runs. */
export const LONG_RUN_MEDIAN_RATIO = 1.25;
/** Days a heavy leg day should stay ahead of a hard run. */
export const LEGS_BEFORE_HARD_RUN_DAYS = 2;
/** Demanding days in a row that are worth pointing out. */
export const DEMANDING_DAYS_IN_A_ROW = 3;

const HEAVY_LEG_MUSCLES: ReadonlySet<string> = new Set([
  'quadriceps',
  'hamstrings',
  'glutes',
]);

/** One planned exercise: its muscles and the type of each planned set. */
export interface PlannedExerciseSets {
  /** For telling a run inside a preset from lifting. */
  name?: string | null;
  category?: string | null;
  primary_muscles: unknown;
  secondary_muscles: unknown;
  set_types: readonly (string | null)[];
}

/**
 * Planned working sets that load the big leg muscles. A set counts once however
 * many of them it works: fully when one is a prime mover, half when they only
 * assist. An exercise with no muscles named adds nothing.
 */
export function plannedLegSets(
  exercises: readonly PlannedExerciseSets[]
): number {
  const worksLegs = (muscles: readonly string[]) =>
    muscles.some((m) => HEAVY_LEG_MUSCLES.has(normalizeMuscle(m) ?? ''));
  return exercises.reduce((total, exercise) => {
    const entry = {
      exercise_primary_muscles: exercise.primary_muscles,
      exercise_secondary_muscles: exercise.secondary_muscles,
    };
    const weight = worksLegs(primaryMusclesOf(entry))
      ? PRIMARY_MUSCLE_SET_WEIGHT
      : worksLegs(secondaryMusclesOf(entry))
        ? SECONDARY_MUSCLE_SET_WEIGHT
        : 0;
    if (weight === 0) return total;
    const working = exercise.set_types.filter((s) => !isWarmupSetType(s));
    return total + working.length * weight;
  }, 0);
}

/**
 * Whether a run workout is hard: it has a tempo, marathon-pace or hill stretch,
 * or fast repeats. The run stretches of a run/walk plan, strides and Zone 2 are
 * not.
 */
export function isHardRunPlan(plan: IntervalPlan): boolean {
  return plan.steps.some(
    (step) =>
      step.effort === 'tempo' ||
      step.effort === 'marathon' ||
      step.effort === 'hill' ||
      (plan.style === 'fastEasy' &&
        step.kind === 'work' &&
        step.effort === undefined)
  );
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The ids of each calendar week's long run, when it has one. */
export function longRunIds(
  slots: readonly PlanSlot[],
  firstDayOfWeek: number
): Set<string> {
  const weeks = new Map<string, PlanSlot[]>();
  for (const slot of slots) {
    if (slot.source !== 'runProgram' || slot.sport !== 'running') continue;
    const week = weekStartOf(slot.day, firstDayOfWeek);
    weeks.set(week, [...(weeks.get(week) ?? []), slot]);
  }
  const ids = new Set<string>();
  for (const runs of weeks.values()) {
    const longest = runs.reduce((a, b) =>
      (b.plannedMinutes ?? 0) > (a.plannedMinutes ?? 0) ? b : a
    );
    const minutes = longest.plannedMinutes ?? 0;
    if (minutes < LONG_RUN_MIN_MINUTES) continue;
    const others = runs
      .filter((run) => run !== longest)
      .map((run) => run.plannedMinutes ?? 0);
    if (
      others.length === 0 ||
      minutes >= median(others) * LONG_RUN_MEDIAN_RATIO
    ) {
      ids.add(longest.id);
    }
  }
  return ids;
}

/**
 * The range `detectTrainingConflicts` needs slots for so that every day between
 * `start` and `end` is judged the same whatever range is asked for: the whole
 * calendar weeks around it, with the days a rule looks ahead or back.
 */
export function conflictRange(
  start: string,
  end: string,
  firstDayOfWeek: number
): { start: string; end: string } {
  const reach = Math.max(
    LEGS_BEFORE_HARD_RUN_DAYS,
    DEMANDING_DAYS_IN_A_ROW - 1
  );
  const firstWeek = weekStartOf(addDays(start, -reach), firstDayOfWeek);
  return {
    // Two days more than the week, for the days a streak looks back over.
    start: addDays(firstWeek, -reach),
    end: addDays(weekStartOf(addDays(end, reach), firstDayOfWeek), 6),
  };
}

export interface TrainingConflictOptions {
  today: string;
  firstDayOfWeek: number;
  /** Statuses already worked out, for the slots inside the matched range. */
  planned: readonly Pick<PlannedItem, 'id' | 'status'>[];
}

/**
 * Clashes that can still be changed: a missed session never counts, and the
 * session it is about (the run, the last demanding day) is still to come.
 */
export function detectTrainingConflicts(
  slots: readonly PlanSlot[],
  { today, firstDayOfWeek, planned }: TrainingConflictOptions
): TrainingConflict[] {
  const known = new Map(planned.map((item) => [item.id, item.status]));
  const statusOf = (slot: PlanSlot): PlannedStatus =>
    known.get(slot.id) ??
    (compareDays(slot.day, today) < 0 ? 'missed' : 'upcoming');
  const longRuns = longRunIds(slots, firstDayOfWeek);

  interface Day {
    /** Every session that still counts, walks aside. */
    all: PlanSlot[];
    long: PlanSlot[];
    hard: PlanSlot[];
    legs: PlanSlot[];
  }
  const days = new Map<string, Day>();
  for (const slot of slots) {
    if (slot.sport === 'walking' || statusOf(slot) === 'missed') continue;
    const day = days.get(slot.day) ?? { all: [], long: [], hard: [], legs: [] };
    days.set(slot.day, day);
    day.all.push(slot);
    if (longRuns.has(slot.id)) day.long.push(slot);
    // A long run at marathon pace is a hard run too, so legs two days before
    // it are still pointed out.
    if (slot.demanding) {
      (slot.source === 'runProgram' ? day.hard : day.legs).push(slot);
    }
  }
  const upcoming = (list: readonly PlanSlot[]) =>
    list.filter((slot) => statusOf(slot) === 'upcoming');
  const ids = (list: readonly PlanSlot[]) => list.map((slot) => slot.id);
  const demandingOn = (day: string): PlanSlot[] => {
    const here = days.get(day);
    if (!here) return [];
    // A hard long run sits in both lists, so count it once.
    return [...new Set([...here.long, ...here.hard, ...here.legs])];
  };

  const conflicts: TrainingConflict[] = [];
  const sorted = [...days.keys()].sort(compareDays);

  for (const day of sorted) {
    const { legs } = days.get(day)!;
    if (legs.length === 0) continue;
    // Both still to come: once either is done, there is nothing left to move.
    const legsLeft = upcoming(legs);
    const longToday = upcoming(days.get(day)!.long);
    if (legsLeft.length > 0 && longToday.length > 0) {
      conflicts.push({
        kind: 'legsOnLongRun',
        level: 'warning',
        day,
        days: [day],
        itemIds: ids([...legsLeft, ...longToday]),
      });
      continue;
    }
    const nextDay = addDays(day, 1);
    const long = upcoming(days.get(nextDay)?.long ?? []);
    if (long.length > 0) {
      conflicts.push({
        kind: 'legsBeforeLongRun',
        level: 'warning',
        day,
        days: [day, nextDay],
        itemIds: ids([...legs, ...long]),
      });
      continue;
    }
    for (let ahead = 1; ahead <= LEGS_BEFORE_HARD_RUN_DAYS; ahead += 1) {
      const runDay = addDays(day, ahead);
      const hard = upcoming(days.get(runDay)?.hard ?? []);
      if (hard.length === 0) continue;
      conflicts.push({
        kind: 'legsBeforeHardRun',
        level: 'suggestion',
        day,
        days: [day, runDay],
        itemIds: ids([...legs, ...hard]),
      });
      break;
    }
  }

  // A day is in a streak once the two days before it are demanding too. A
  // streak is reported once per calendar week, over the part of it that falls
  // in that week and the two days before, so every week is judged from the
  // weeks loaded around it and not from where the loaded range happens to end.
  const demanding = new Set(sorted.filter((d) => demandingOn(d).length > 0));
  const inStreak = (d: string) =>
    demanding.has(d) &&
    demanding.has(addDays(d, -1)) &&
    demanding.has(addDays(d, -2));
  const streakDays = sorted.filter(inStreak);
  const reportStreak = (run: string[]) => {
    const first = run[0]!;
    const last = run.at(-1)!;
    if (upcoming(demandingOn(last)).length === 0) return;
    const span = [addDays(first, -2), addDays(first, -1), ...run];
    conflicts.push({
      kind: 'demandingDays',
      level: 'suggestion',
      day: last,
      days: span,
      itemIds: ids(span.flatMap(demandingOn)),
    });
  };
  const weekOf = (d: string) => weekStartOf(d, firstDayOfWeek);
  let run: string[] = [];
  for (const day of streakDays) {
    const previous = run.at(-1);
    const continues =
      previous !== undefined &&
      daysBetween(previous, day) === 1 &&
      weekOf(previous) === weekOf(day);
    if (previous !== undefined && !continues) {
      reportStreak(run);
      run = [];
    }
    run.push(day);
  }
  if (run.length > 0) reportStreak(run);

  const weeks = new Map<string, string[]>();
  for (const day of sorted) {
    const week = weekStartOf(day, firstDayOfWeek);
    weeks.set(week, [...(weeks.get(week) ?? []), day]);
  }
  for (const weekDays of weeks.values()) {
    const items = weekDays.flatMap((day) => days.get(day)!.all);
    if (weekDays.length < 7 || upcoming(items).length === 0) continue;
    conflicts.push({
      kind: 'noRestDay',
      level: 'suggestion',
      day: weekDays[6]!,
      days: weekDays,
      itemIds: ids(items),
    });
  }
  return conflicts.sort(
    (a, b) => compareDays(a.day, b.day) || a.kind.localeCompare(b.kind)
  );
}
