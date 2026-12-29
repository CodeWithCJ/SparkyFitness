import type { PlanSlot } from './trainingCalendar.ts';
import { longRunIds } from './trainingConflicts.ts';
import { addDays, compareDays, dayOfWeek, daysBetween } from './timezone.ts';
import { weekStartOf } from './trainingConsistency.ts';
import type {
  WorkoutSplit,
  WorkoutSplitExercise,
  WorkoutSplitSession,
} from './workoutSplits.ts';

/**
 * Strength for runners: where its sessions go in a week of running, the lighter
 * first weeks, and the easing off before a race. The program is laid out as a
 * few dated plans, one per phase, so nothing about it is stored or recomputed
 * later. Pure: the runs, today and the race day come in.
 */

export type RunnerPhaseKind = 'learn' | 'build' | 'taper';

/** Days of lighter sets to learn the lifts, whatever the person's level. */
export const RUNNER_LEARN_DAYS = 21;
export const RUNNER_LEARN_REPS = 8;
/** Sets of jumps in the first weeks for someone who already lifts. */
const RUNNER_LEARN_JUMP_SETS = 2;
/** The last weeks before a race: fewer sessions, and never a first one. */
export const RUNNER_TAPER_DAYS = 21;
/** Race day and the six days before it have no strength. */
export const RUNNER_RACE_WEEK_DAYS = 7;
/** Days after race day a start that was put off begins. */
export const RUNNER_AFTER_RACE_DAYS = 8;
export const RUNNER_SESSIONS_PER_WEEK = 2;
/** Without run days to work around: Monday and Thursday. */
const DEFAULT_DAYS: readonly number[] = [1, 4];
/** Two sessions are never on neighbouring days. */
const MIN_GAP_DAYS = 2;

/** The weekdays someone runs on, 0 = Sunday, each in one list. */
export interface RunnerWeek {
  easy: readonly number[];
  hard: readonly number[];
  long: readonly number[];
}

/**
 * The kind of run each weekday has. A weekday counts as long or hard when any
 * week still to come has such a run on it, because the strength days stay the
 * same for the whole plan. In a week with no run long enough for the clash rules
 * yet, that week's longest run stands in for it.
 */
export function runnerWeekOf(
  slots: readonly PlanSlot[],
  firstDayOfWeek: number
): RunnerWeek {
  const runs = slots.filter(
    (slot) => slot.source === 'runProgram' && slot.sport === 'running'
  );
  const ids = longRunIds(runs, firstDayOfWeek);
  const longRuns = runs.filter((run) => ids.has(run.id));
  const long = new Set(longRuns.map((run) => dayOfWeek(run.day)));
  // A week with no long run of its own is judged on its own: the longest run
  // of that week stands in, whatever the other weeks have.
  const weeksWithLong = new Set(
    longRuns.map((run) => weekStartOf(run.day, firstDayOfWeek))
  );
  const longest = new Map<string, PlanSlot | null>();
  for (const run of runs) {
    const week = weekStartOf(run.day, firstDayOfWeek);
    if (weeksWithLong.has(week)) continue;
    const best = longest.get(week);
    const minutes = run.plannedMinutes ?? 0;
    const bestMinutes = best?.plannedMinutes ?? 0;
    if (minutes > bestMinutes) longest.set(week, run);
  }
  for (const [week, run] of longest) {
    const ties = runs.filter(
      (other) =>
        weekStartOf(other.day, firstDayOfWeek) === week &&
        other.plannedMinutes === run?.plannedMinutes
    );
    if (run && ties.length === 1) long.add(dayOfWeek(run.day));
  }
  const hard = new Set<number>();
  const easy = new Set<number>();
  for (const run of runs) {
    if (run.demanding) hard.add(dayOfWeek(run.day));
  }
  for (const run of runs) {
    const day = dayOfWeek(run.day);
    if (!long.has(day) && !hard.has(day)) easy.add(day);
  }
  const sorted = (days: Iterable<number>) => [...days].sort((a, b) => a - b);
  return {
    easy: sorted(easy),
    hard: sorted([...hard].filter((day) => !long.has(day))),
    long: sorted(long),
  };
}

const ahead = (day: number, by: number) => (day + by) % 7;

/** Lower is better; null when the day must stay free of strength. */
function dayCost(day: number, week: RunnerWeek): number | null {
  if (week.long.includes(day) || week.long.includes(ahead(day, 1))) return null;
  if (week.hard.includes(ahead(day, 1))) return null;
  // Two days ahead legs can still be sore, but it is better than no session.
  const sore = week.hard.includes(ahead(day, 2)) ? 3 : 0;
  // After a hard run first, then an easy run day; rest days stay rest days.
  const kind = week.hard.includes(day) ? 0 : week.easy.includes(day) ? 1 : 2;
  return sore + kind;
}

/**
 * The weekdays for the strength sessions: after a hard run or on an easy day,
 * never on the long run, the day before it or the day before a hard run. Fewer
 * days than asked for when they do not all fit, and only days in `among`.
 */
export function placeRunnerStrength(
  week: RunnerWeek,
  sessions: 1 | 2 = RUNNER_SESSIONS_PER_WEEK,
  among: readonly number[] = [0, 1, 2, 3, 4, 5, 6]
): number[] {
  const hasRuns = week.easy.length + week.hard.length + week.long.length > 0;
  if (!hasRuns) {
    const days = DEFAULT_DAYS.filter((day) => among.includes(day));
    return (days.length > 0 ? days : [...among]).slice(0, sessions);
  }
  // Monday first, so equal choices fall early in the week.
  const days = [1, 2, 3, 4, 5, 6, 0].flatMap((day) => {
    const cost = among.includes(day) ? dayCost(day, week) : null;
    return cost === null ? [] : [{ day, cost }];
  });
  let best: { days: number[]; cost: number } | null = null;
  if (sessions === 2) {
    for (const a of days) {
      for (const b of days) {
        const gap = Math.abs(a.day - b.day);
        if (a === b || Math.min(gap, 7 - gap) < MIN_GAP_DAYS) continue;
        const cost = a.cost + b.cost;
        if (!best || cost < best.cost) best = { days: [a.day, b.day], cost };
      }
    }
  }
  if (!best) {
    for (const { day, cost } of days) {
      if (!best || cost < best.cost) best = { days: [day], cost };
    }
  }
  return (best?.days ?? []).sort((a, b) => a - b);
}

export interface RunnerPhase {
  kind: RunnerPhaseKind;
  /** First and last day, YYYY-MM-DD; no last day without a race. */
  start: string;
  end: string | null;
}

export interface RunnerPhases {
  /** First day of the program. */
  start: string;
  /** The race was too close, so the program starts after it. */
  afterRace: boolean;
  phases: RunnerPhase[];
}

/**
 * The phases of the program from `from` on: three lighter weeks, the full
 * program, then half of it once a week from three weeks before a race until
 * race week, which has none. A program that would start in the last three weeks
 * before the race starts after it instead: soreness is worst at the start.
 */
export function runnerStrengthPhases(
  from: string,
  raceDay: string | null
): RunnerPhases {
  const race = raceDay && compareDays(raceDay, from) >= 0 ? raceDay : null;
  const afterRace =
    race !== null && daysBetween(from, race) <= RUNNER_TAPER_DAYS;
  const start =
    race && afterRace ? addDays(race, RUNNER_AFTER_RACE_DAYS) : from;
  const learnEnd = addDays(start, RUNNER_LEARN_DAYS - 1);
  if (!race || afterRace) {
    return {
      start,
      afterRace,
      phases: [
        { kind: 'learn', start, end: learnEnd },
        { kind: 'build', start: addDays(learnEnd, 1), end: null },
      ],
    };
  }
  const taperStart = addDays(race, -RUNNER_TAPER_DAYS);
  const beforeTaper = addDays(taperStart, -1);
  const phases: RunnerPhase[] = [
    {
      kind: 'learn',
      start,
      end: compareDays(learnEnd, beforeTaper) < 0 ? learnEnd : beforeTaper,
    },
  ];
  if (compareDays(learnEnd, beforeTaper) < 0) {
    phases.push({
      kind: 'build',
      start: addDays(learnEnd, 1),
      end: beforeTaper,
    });
  }
  phases.push({
    kind: 'taper',
    start: taperStart,
    end: addDays(race, -RUNNER_RACE_WEEK_DAYS),
  });
  return { start, afterRace, phases };
}

/** Days a plan may span: the longest range a plan with an end date can have. */
export const RUNNER_MAX_PLAN_DAYS = 366;

/** A phase, or a part of one too long for a single plan. */
export interface RunnerPlanRange extends RunnerPhase {
  /** 1 for the first plan of the phase. */
  part: number;
}

/**
 * The phases as plan date ranges. A phase longer than a plan can span, such as
 * a build phase before a race years away, is cut into plans that follow each
 * other, numbered from the second.
 */
export function runnerPlanRanges(
  phases: readonly RunnerPhase[]
): RunnerPlanRange[] {
  return phases.flatMap((phase) => {
    const parts: RunnerPlanRange[] = [];
    let start = phase.start;
    while (
      phase.end !== null &&
      daysBetween(start, phase.end) + 1 > RUNNER_MAX_PLAN_DAYS
    ) {
      const end = addDays(start, RUNNER_MAX_PLAN_DAYS - 1);
      parts.push({ ...phase, start, end, part: parts.length + 1 });
      start = addDays(end, 1);
    }
    parts.push({ ...phase, start, part: parts.length + 1 });
    return parts;
  });
}

/** How many of the weekdays fall in a closed range of days. */
export function countRunnerSessions(
  start: string,
  end: string,
  weekdays: readonly number[]
): number {
  let count = 0;
  for (let day = start; compareDays(day, end) <= 0; day = addDays(day, 1)) {
    if (weekdays.includes(dayOfWeek(day))) count++;
  }
  return count;
}

/** The phase a day falls in, or null when it has no strength. */
export function runnerPhaseOn(
  phases: readonly RunnerPhase[],
  day: string
): RunnerPhase | null {
  return (
    phases.find(
      (phase) =>
        compareDays(day, phase.start) >= 0 &&
        (phase.end === null || compareDays(day, phase.end) <= 0)
    ) ?? null
  );
}

/** The weekdays each phase trains on: before a race, the best one of them. */
export function runnerPhaseDays(
  kind: RunnerPhaseKind,
  trainingDays: readonly number[],
  week: RunnerWeek
): number[] {
  if (kind !== 'taper' || trainingDays.length < 2) return [...trainingDays];
  const one = placeRunnerStrength(week, 1, trainingDays);
  // Days the person picked themselves may all be ones never suggested.
  return one.length > 0 ? one : trainingDays.slice(0, 1);
}

function learnExercise(
  exercise: WorkoutSplitExercise,
  newToLifting: boolean
): WorkoutSplitExercise[] {
  if (exercise.durationSeconds !== undefined) return [exercise];
  if (exercise.jump) {
    return newToLifting ? [] : [{ ...exercise, sets: RUNNER_LEARN_JUMP_SETS }];
  }
  const { repGoal: _range, ...rest } = exercise;
  // By hand: these weeks stay easy, so no weight is added for the person.
  return [
    {
      ...rest,
      reps: RUNNER_LEARN_REPS,
      progressionMode: 'manual',
      incrementKg: 0,
    },
  ];
}

/** Half the sets: the first lift rounds up, the rest down, never below one. */
function halveSets(session: WorkoutSplitSession): WorkoutSplitSession {
  return {
    ...session,
    exercises: session.exercises.map((exercise, index) => ({
      ...exercise,
      sets: Math.max(
        1,
        index === 0
          ? Math.ceil(exercise.sets / 2)
          : Math.floor(exercise.sets / 2)
      ),
    })),
  };
}

/**
 * Whether a phase has a day the person trains on, so a build phase that no
 * session falls in does not count as the one the taper follows. Without the
 * training days, any phase counts.
 */
function hasTrainingDay(
  phase: RunnerPhase,
  trainingDays: readonly number[] | undefined
): boolean {
  // No weekdays means the plan is not scheduled: its sessions still come.
  if (!trainingDays || trainingDays.length === 0) return true;
  if (phase.end === null) return trainingDays.length > 0;
  const days = Math.min(daysBetween(phase.start, phase.end) + 1, 7);
  for (let i = 0; i < days; i++) {
    if (trainingDays.includes(dayOfWeek(addDays(phase.start, i)))) return true;
  }
  return false;
}

/**
 * The program's sessions as done in one phase. Someone who has not lifted yet
 * gets no jumps in the first weeks. Before a race it is half of what came
 * before, so a person whose race ends the first weeks early never goes heavy.
 */
export function runnerPhaseSessions(
  split: WorkoutSplit,
  kind: RunnerPhaseKind,
  phases: readonly RunnerPhase[],
  newToLifting: boolean,
  trainingDays?: readonly number[]
): WorkoutSplitSession[] {
  const learning =
    kind === 'learn' ||
    (kind === 'taper' &&
      !phases.some(
        (phase) => phase.kind === 'build' && hasTrainingDay(phase, trainingDays)
      ));
  const sessions = learning
    ? split.sessions.map((session) => ({
        ...session,
        exercises: session.exercises.flatMap((exercise) =>
          learnExercise(exercise, newToLifting)
        ),
      }))
    : split.sessions;
  return kind === 'taper' ? sessions.map(halveSets) : [...sessions];
}

/** What to say about the days suggested beside the person's runs. */
export type RunnerDaysNote = 'fit' | 'one' | 'none' | 'noRuns';

/** Which of those applies to a schedule from the server. */
export function runnerDaysNote(schedule: {
  hasRunDays: boolean;
  trainingDays: readonly number[];
}): RunnerDaysNote {
  if (!schedule.hasRunDays) return 'noRuns';
  if (schedule.trainingDays.length === 0) return 'none';
  return schedule.trainingDays.length < RUNNER_SESSIONS_PER_WEEK
    ? 'one'
    : 'fit';
}
