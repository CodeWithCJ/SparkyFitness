import type {
  LiftReturnEase,
  TrainingBreak,
  TrainingBreakReason,
  TrainingBreakReturnPlan,
  TrainingBreakStatus,
} from '../schemas/api/TrainingBreak.api.zod.ts';
import { type DayPause, isPausedDay } from './dayPauses.ts';
import { setTypeKind } from './dropSetCalculator.ts';
import {
  projectedFinishDay,
  type ProgramSchedule,
} from './runProgramSchedule.ts';
import { addDays, compareDays, dayOfWeek, daysBetween } from './timezone.ts';

/**
 * Time off (sick, away or just a break): which step a person is at, how the
 * way back looks and what a week off costs before a race. Pure and without any
 * text, so the server, the web and the app share one set of rules.
 *
 * The return steps are cautious defaults, not figures from a study.
 */

/** Time off may be recorded for up to this many days back. */
export const MAX_BREAK_BACKDATE_DAYS = 14;
/** The longest time off with a known end. */
export const MAX_BREAK_DAYS = 366;
/** With no end date, the app asks again after this many days. */
export const BREAK_CHECK_DAYS = 3;
/** Up to this many days off needs no way back. */
export const BREAK_CARRY_ON_DAYS = 3;
/** The way back is over, answered or not, this many days after the last day off. */
export const BREAK_RETURN_WINDOW_DAYS = 21;

const TWO_WEEKS = 14;
const FOUR_WEEKS = 28;

const NO_RUN_CHANGE = { count: 0, percent: 0, easy_only: false } as const;
const NO_LIFT_CHANGE = { kind: 'none', load_factor: 1, days: 0 } as const;

/** How the training comes back after `days` off. */
export function returnPlanFor(
  days: number,
  reason: TrainingBreakReason
): TrainingBreakReturnPlan {
  if (days <= BREAK_CARRY_ON_DAYS) {
    return { days, runs: NO_RUN_CHANGE, lifts: NO_LIFT_CHANGE };
  }
  const sick = reason === 'sick';
  if (days < TWO_WEEKS) {
    return sick
      ? {
          days,
          runs: { count: 2, percent: -15, easy_only: true },
          lifts: { kind: 'halfSets', load_factor: 1, days: 7 },
        }
      : {
          days,
          runs: { count: 1, percent: 0, easy_only: true },
          // The first session only; a session within a week of being back.
          lifts: { kind: 'oneSetFewer', load_factor: 1, days: 7 },
        };
  }
  // Someone who was ill also comes back without hard steps, however long it
  // lasted: a longer illness is not a reason for a harder return.
  return days < FOUR_WEEKS
    ? {
        days,
        runs: { count: 2, percent: -15, easy_only: sick },
        lifts: { kind: 'halfSets', load_factor: 0.9, days: 7 },
      }
    : {
        days,
        runs: { count: 3, percent: -25, easy_only: sick },
        lifts: { kind: 'halfSets', load_factor: 0.9, days: 14 },
      };
}

/** Working sets to do in a session on the way back; never below one. */
export function returnSetCount(
  workingSets: number,
  kind: TrainingBreakReturnPlan['lifts']['kind']
): number {
  if (kind === 'none' || workingSets <= 1) return workingSets;
  if (kind === 'oneSetFewer') return workingSets - 1;
  return Math.ceil(workingSets / 2);
}

/**
 * The set list of one exercise with the working sets past the return count
 * left out, from the end. Warm-ups stay; drop sets go with the sets they
 * follow.
 */
export function trimSetsForReturn<T extends { set_type?: string | null }>(
  sets: readonly T[],
  kind: TrainingBreakReturnPlan['lifts']['kind']
): T[] {
  const isWarmup = (set: T) => setTypeKind(set.set_type) === 'warmup';
  const isDrop = (set: T) => setTypeKind(set.set_type) === 'drop';
  const working = sets.filter((s) => !isWarmup(s) && !isDrop(s)).length;
  const keep = returnSetCount(working, kind);
  if (keep >= working) return [...sets];
  let seen = 0;
  return sets.filter((set) => {
    if (isWarmup(set)) return true;
    if (!isDrop(set)) seen++;
    return seen <= keep;
  });
}

/** The last day off as it counts today: sick stays off until it is answered. */
function effectiveEnd(item: TrainingBreak, today: string): string | null {
  if (item.end_date === null) return null;
  if (
    item.reason === 'sick' &&
    item.cleared_on === null &&
    compareDays(item.end_date, today) < 0 &&
    daysBetween(item.end_date, today) <= BREAK_RETURN_WINDOW_DAYS
  ) {
    return today;
  }
  return item.end_date;
}

/** The dates of time off, without the reason. */
export function pausesFromBreaks(
  breaks: readonly TrainingBreak[],
  today: string
): DayPause[] {
  return breaks
    .map((item) => ({
      start: item.start_date,
      end: effectiveEnd(item, today),
    }))
    .sort((a, b) => compareDays(a.start, b.start));
}

/** What the person did since they were back, which ends the way back. */
export interface ReturnProgress {
  /** An enabled, unfinished run program: its id and next workout. */
  program: { id: string; next: number } | null;
  /** Local days with a strength session, any order. */
  strengthDays: readonly string[];
}

const NO_STATUS: TrainingBreakStatus = {
  phase: 'none',
  break_id: null,
  quiet: false,
  check_due: false,
  back_on: null,
  plan: null,
  lift_ease: null,
  handled_on: null,
};

/** Length and reason of time off that ran straight into `last`. */
function joined(
  breaks: readonly TrainingBreak[],
  last: TrainingBreak & { end_date: string }
): { days: number; reason: TrainingBreakReason } {
  let start = last.start_date;
  let sick = last.reason === 'sick';
  const earlier = breaks
    .filter((b) => compareDays(b.start_date, last.start_date) < 0)
    .sort((a, b) => compareDays(b.start_date, a.start_date));
  for (const item of earlier) {
    if (item.end_date === null || addDays(item.end_date, 1) !== start) break;
    // Already came back from that one: it does not count twice.
    if (item.return_choice !== null) break;
    start = item.start_date;
    sick = sick || item.reason === 'sick';
  }
  return {
    days: daysBetween(start, last.end_date) + 1,
    reason: sick ? 'sick' : last.reason,
  };
}

/** The way back is quiet and light only until it is done. */
function returning(
  item: TrainingBreak & { end_date: string },
  plan: TrainingBreakReturnPlan,
  today: string,
  progress: ReturnProgress
): { runsLeft: boolean; liftsLeft: boolean } {
  const runsLeft =
    item.return_run_target !== null &&
    progress.program !== null &&
    progress.program.id === item.return_program_id &&
    progress.program.next < item.return_run_target;
  if (plan.lifts.kind === 'none') return { runsLeft, liftsLeft: false };
  const lastLight = addDays(item.end_date, plan.lifts.days);
  const doneSince = progress.strengthDays.some(
    (day) =>
      compareDays(day, item.end_date) > 0 &&
      // Today's own session is still the light one until the day is over.
      compareDays(day, today) < 0
  );
  const liftsLeft =
    compareDays(today, lastLight) <= 0 &&
    !(plan.lifts.kind === 'oneSetFewer' && doneSince);
  return { runsLeft, liftsLeft };
}

/** Where a person is with their time off today. */
export function trainingBreakStatus({
  breaks,
  today,
  progress,
}: {
  breaks: readonly TrainingBreak[];
  today: string;
  progress: ReturnProgress;
}): TrainingBreakStatus {
  const current = breaks.find(
    (b) =>
      compareDays(b.start_date, today) <= 0 &&
      (b.end_date === null || compareDays(b.end_date, today) >= 0)
  );
  if (current) {
    const asked = current.checked_on ?? current.start_date;
    return {
      ...NO_STATUS,
      phase: 'off',
      break_id: current.id,
      quiet: true,
      check_due:
        current.end_date === null &&
        daysBetween(asked, today) >= BREAK_CHECK_DAYS,
      back_on: current.end_date ? addDays(current.end_date, 1) : null,
    };
  }

  const planned = breaks
    .filter((b) => compareDays(b.start_date, today) > 0)
    .sort((a, b) => compareDays(a.start_date, b.start_date))[0];
  const rest: TrainingBreakStatus = planned
    ? {
        ...NO_STATUS,
        phase: 'planned',
        break_id: planned.id,
        back_on: planned.end_date ? addDays(planned.end_date, 1) : null,
      }
    : NO_STATUS;

  const last = breaks
    .filter(
      (b): b is TrainingBreak & { end_date: string } =>
        b.end_date !== null && compareDays(b.end_date, today) < 0
    )
    .sort((a, b) => compareDays(b.end_date, a.end_date))[0];
  if (!last) return rest;
  const after = { ...rest, handled_on: last.resolved_on };
  if (daysBetween(last.end_date, today) > BREAK_RETURN_WINDOW_DAYS) {
    return after;
  }

  const whole = joined(breaks, last);
  const plan = returnPlanFor(whole.days, whole.reason);
  if (last.reason === 'sick' && last.cleared_on === null) {
    return {
      ...after,
      phase: 'askBetter',
      break_id: last.id,
      quiet: true,
      plan,
    };
  }
  if (last.return_choice === 'skip') return after;
  if (last.return_choice === 'ease') {
    const left = returning(last, plan, today, progress);
    if (!left.runsLeft && !left.liftsLeft) return after;
    return {
      ...after,
      phase: 'returning',
      break_id: last.id,
      quiet: true,
      plan,
      lift_ease:
        left.liftsLeft && plan.lifts.kind !== 'none'
          ? {
              kind: plan.lifts.kind,
              load_factor: plan.lifts.load_factor,
              until: addDays(last.end_date, plan.lifts.days),
            }
          : null,
    };
  }
  const helps =
    (plan.runs.count > 0 && progress.program !== null) ||
    (plan.lifts.kind !== 'none' && progress.strengthDays.length > 0);
  if (!helps) return after;
  return {
    ...after,
    phase: 'choose',
    break_id: last.id,
    quiet: true,
    plan,
  };
}

export interface RaceCost {
  /** Chosen run days that fall in the time off; null with no end date yet. */
  runsOff: number | null;
  /** The day the last workout falls on without and with the time off. */
  finishBefore: string | null;
  finishAfter: string | null;
  /** The goal day is itself one of the days off. */
  raceInside: boolean;
  /** The plan fitted before the goal day, and no longer does. */
  pushedPastRace: boolean;
}

/**
 * What time off does to a run program. The race day never moves: the workouts
 * do, and this says how far. Null with no chosen weekdays or nothing left.
 */
export function timeOffRaceCost({
  total,
  next,
  schedule,
  today,
  doneToday,
  pause,
}: {
  total: number;
  next: number;
  /** The program's schedule with the other time off, not `pause` itself. */
  schedule: ProgramSchedule;
  today: string;
  doneToday: boolean;
  pause: DayPause;
}): RaceCost | null {
  if (next >= total || schedule.runDays.length === 0) return null;
  const { endDay } = schedule;
  const place = { total, next, today, doneToday };
  const finishBefore = projectedFinishDay({ ...place, schedule });
  const finishAfter = projectedFinishDay({
    ...place,
    schedule: { ...schedule, pauses: [...(schedule.pauses ?? []), pause] },
  });
  const raceInside = endDay !== null && isPausedDay(endDay, [pause]);
  let runsOff: number | null = null;
  if (pause.end !== null) {
    const days = new Set(schedule.runDays);
    const first =
      schedule.startDay && compareDays(schedule.startDay, pause.start) > 0
        ? schedule.startDay
        : pause.start;
    const last =
      endDay && compareDays(endDay, pause.end) < 0 ? endDay : pause.end;
    runsOff = 0;
    for (let day = first; compareDays(day, last) <= 0; day = addDays(day, 1)) {
      if (days.has(dayOfWeek(day))) runsOff++;
    }
  }
  return {
    runsOff,
    finishBefore,
    finishAfter,
    raceInside,
    pushedPastRace:
      endDay !== null &&
      finishBefore !== null &&
      finishAfter !== null &&
      compareDays(finishBefore, endDay) <= 0 &&
      compareDays(finishAfter, endDay) > 0,
  };
}

/** Quiet days after which the app may ask once whether this is time off. */
export const ASK_BREAK_AFTER_DAYS = 5;
const ASK_BREAK_UNTIL_DAYS = 13;
/** Someone who trains less often than this has quiet weeks anyway. */
const ASK_BREAK_MIN_DAYS = 6;
const ASK_BREAK_LOOKBACK_DAYS = 28;

/**
 * Whether to ask "Taking a break?": a person who trains regularly has logged
 * nothing for five days. Returns the last workout day, which the app keeps
 * once the question was closed so each quiet spell asks only once.
 */
export function quietSpellToAskAbout({
  trainingDays,
  today,
  dismissedFor,
}: {
  trainingDays: readonly string[];
  today: string;
  dismissedFor: string | null;
}): string | null {
  const days = [...new Set(trainingDays)]
    .filter((day) => compareDays(day, today) <= 0)
    .sort(compareDays);
  const last = days.at(-1);
  if (!last || last === dismissedFor) return null;
  const quiet = daysBetween(last, today);
  if (quiet < ASK_BREAK_AFTER_DAYS || quiet > ASK_BREAK_UNTIL_DAYS) return null;
  const from = addDays(last, -(ASK_BREAK_LOOKBACK_DAYS - 1));
  const regular = days.filter((day) => compareDays(day, from) >= 0).length;
  return regular >= ASK_BREAK_MIN_DAYS ? last : null;
}

/**
 * Days whose strength sessions were done light on the way back. They are left
 * out as "last time", so the weights from before the time off stay the target.
 */
export function lightSessionWindows(
  breaks: readonly TrainingBreak[]
): { start: string; end: string }[] {
  const windows: { start: string; end: string }[] = [];
  for (const item of breaks) {
    if (item.end_date === null || item.return_choice !== 'ease') continue;
    const last = { ...item, end_date: item.end_date };
    const whole = joined(breaks, last);
    const { lifts } = returnPlanFor(whole.days, whole.reason);
    if (lifts.kind !== 'halfSets') continue;
    windows.push({
      start: addDays(last.end_date, 1),
      end: addDays(last.end_date, lifts.days),
    });
  }
  return windows;
}

/**
 * A preset's exercises as a lighter return session starts them. Clock-driven
 * formats (Tabata, EMOM, ...) keep their rounds: the timer runs on them.
 */
export function easeExercisesForReturn<
  S extends { set_type?: string | null },
  T extends { sets: S[] },
>(
  exercises: T[],
  workoutFormat: string | null | undefined,
  ease: Pick<LiftReturnEase, 'kind'> | null | undefined
): T[] {
  if (!ease || (workoutFormat ?? 'standard') !== 'standard') return exercises;
  return exercises.map((exercise) => ({
    ...exercise,
    sets: trimSetsForReturn<S>(exercise.sets, ease.kind),
  }));
}
