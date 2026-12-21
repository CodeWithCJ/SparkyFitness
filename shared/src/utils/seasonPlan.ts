import { addDays, compareDays, dayOfWeek, daysBetween } from './timezone.ts';
import {
  MAX_RACE_PLAN_WEEKS,
  minRaceWeeks,
  type RaceDistance,
  type RaceLevel,
} from './racePlan.ts';
import {
  findProgram,
  programVersions,
  type RunProgram,
} from './runPrograms.ts';

/**
 * A season: blocks of training that lead up to a race. It works back from race
 * day in whole weeks, so every week of every block ends on the race's weekday
 * and the long run, the last of a program's week, lands there. The last block
 * is a race plan (`buildRacePlan`); the ones before it are built-in programs,
 * as many as there is time for. Only one program runs at a time, so a block is
 * started by the person when the one before it ends; nothing starts by itself.
 */

/** A program that can come before the race block. */
interface Stage {
  programId: string;
  distances: readonly RaceDistance[];
  /** Where a person has to be to start it. */
  from: readonly RaceLevel[];
  /** Where it takes them; absent keeps the level. */
  to?: RaceLevel;
}

/** In the order they are done. */
const STAGES: readonly Stage[] = [
  {
    programId: 'beginner5k',
    distances: ['5k', '10k', 'half', 'marathon'],
    from: ['new'],
    to: 'some',
  },
  {
    programId: 'zone2Base',
    distances: ['5k', '10k', 'half', 'marathon'],
    from: ['some', 'regular', 'experienced'],
  },
  {
    programId: 'fiveToTenK',
    distances: ['10k', 'half', 'marathon'],
    from: ['some'],
    to: 'regular',
  },
  {
    programId: 'tenKToHalf',
    distances: ['marathon'],
    from: ['regular'],
    to: 'experienced',
  },
];

/** Weeks a race block may run past its shortest; more time starts later. */
const EXTRA_RACE_WEEKS = 8;

export interface SeasonPlanInput {
  distance: RaceDistance;
  /** How much the person runs now. */
  level: RaceLevel;
  /** YYYY-MM-DD */
  raceDay: string;
  /** YYYY-MM-DD */
  today: string;
  /** Weekdays to run on, 0 = Sunday. The race's weekday is always added. */
  runDays: readonly number[];
}

export interface SeasonBlock {
  kind: 'program' | 'race';
  /** The built-in program; null for the race block. */
  programId: string | null;
  startDay: string;
  endDay: string;
  weeks: number;
  /** The weekdays this block runs on, race weekday included. */
  runDays: number[];
}

export interface SeasonPlan {
  /** First to last; empty when the plan is not possible. */
  blocks: SeasonBlock[];
  /** Why it is not: too little time, or fewer than two days to run on. */
  problem: 'tooShort' | 'tooFewDays' | null;
  /** Whole weeks from today to race day. */
  weeksLeft: number;
  /** Fewest weeks for this distance and starting point. */
  minWeeks: number;
  /** The first race day that leaves enough time. */
  earliestRaceDay: string;
}

/** Every way to pick `count` of `items`, in order. */
function subsets<T>(items: readonly T[], count: number): T[][] {
  if (count === 0) return [[]];
  return items.flatMap((item, i) =>
    subsets(items.slice(i + 1), count - 1).map((rest) => [item, ...rest])
  );
}

/**
 * The days of `days` a program with `count` runs a week uses: the race weekday
 * and the others spread as evenly as they go, earliest in the week on a tie.
 */
export function spreadRunDays(
  days: readonly number[],
  raceWeekday: number,
  count: number
): number[] {
  // Days since the last race weekday, which closes the week as 7.
  const place = (day: number) => (day - raceWeekday + 6) % 7;
  const others = [...new Set(days)]
    .filter((day) => day !== raceWeekday)
    .sort((a, b) => place(a) - place(b));
  const wanted = Math.min(count - 1, others.length);
  let best: number[] = [];
  let bestGaps: number[] = [];
  for (const set of subsets(others, wanted)) {
    const places = [-1, ...set.map(place), 6];
    const gaps = places
      .slice(1)
      .map((p, i) => p - places[i]!)
      .sort((a, b) => a - b);
    const better = gaps.findIndex((gap, i) => gap !== bestGaps[i]);
    if (
      bestGaps.length === 0 ||
      (better !== -1 && gaps[better]! > bestGaps[better]!)
    ) {
      best = set;
      bestGaps = gaps;
    }
  }
  return [...best, raceWeekday].sort((a, b) => a - b);
}

/** The version of a program for the days there are, and how long it takes. */
function stageBlock(
  programId: string,
  days: readonly number[],
  raceWeekday: number
): { program: RunProgram; runDays: number[]; weeks: number } | null {
  const versions = programVersions(programId);
  const program =
    versions.filter((v) => v.workoutsPerWeek <= days.length).at(-1) ??
    versions[0];
  if (!program) return null;
  const runDays = spreadRunDays(days, raceWeekday, program.workoutsPerWeek);
  // On fewer days than the program has runs, it takes longer.
  const weeks = Math.max(
    program.weeks,
    Math.ceil(program.workouts.length / runDays.length)
  );
  return { program, runDays, weeks };
}

/** Where a person is after the programs they started, from where they began. */
export function levelAfterPrograms(
  level: RaceLevel,
  programIds: readonly string[]
): RaceLevel {
  return programIds.reduce<RaceLevel>((at, id) => {
    const basic = findProgram(id)?.variantOf ?? id;
    const stage = STAGES.find((s) => s.programId === basic);
    return stage?.to && stage.from.includes(at) ? stage.to : at;
  }, level);
}

export function buildSeasonPlan(input: SeasonPlanInput): SeasonPlan {
  const { distance, level, raceDay, today } = input;
  const raceWeekday = dayOfWeek(raceDay);
  const days = [...new Set([...input.runDays, raceWeekday])].sort(
    (a, b) => a - b
  );
  const weeksLeft = Math.max(
    0,
    Math.floor((daysBetween(today, raceDay) + 1) / 7)
  );
  const minWeeks = minRaceWeeks(distance, level);
  const base = {
    weeksLeft,
    minWeeks,
    earliestRaceDay: addDays(today, minWeeks * 7 - 1),
  };
  if (days.length < 2) return { ...base, blocks: [], problem: 'tooFewDays' };
  if (weeksLeft < minWeeks) return { ...base, blocks: [], problem: 'tooShort' };

  const stages = STAGES.filter((s) => s.distances.includes(distance)).flatMap(
    (stage) => {
      const block = stageBlock(stage.programId, days, raceWeekday);
      return block ? [{ ...stage, ...block }] : [];
    }
  );
  // Every order-keeping choice of programs that follow on from each other and
  // leave the race block its time; the longest build wins, and between two of
  // the same length the one that takes the person further.
  let chosen: typeof stages = [];
  let chosenWeeks = 0;
  let chosenRaceMin = minWeeks;
  for (let count = 1; count <= stages.length; count += 1) {
    for (const chain of subsets(stages, count)) {
      let at = level;
      const follows = chain.every((stage) => {
        if (!stage.from.includes(at)) return false;
        at = stage.to ?? at;
        return true;
      });
      if (!follows) continue;
      const weeks = chain.reduce((sum, stage) => sum + stage.weeks, 0);
      const raceMin = minRaceWeeks(distance, at);
      if (weeks + raceMin > weeksLeft) continue;
      if (
        weeks > chosenWeeks ||
        (weeks === chosenWeeks && raceMin < chosenRaceMin)
      ) {
        chosen = chain;
        chosenWeeks = weeks;
        chosenRaceMin = raceMin;
      }
    }
  }

  const raceWeeks = Math.min(
    weeksLeft - chosenWeeks,
    chosenRaceMin + EXTRA_RACE_WEEKS,
    MAX_RACE_PLAN_WEEKS
  );
  const blocks: SeasonBlock[] = [
    {
      kind: 'race',
      programId: null,
      startDay: addDays(raceDay, 1 - raceWeeks * 7),
      endDay: raceDay,
      weeks: raceWeeks,
      runDays: days,
    },
  ];
  for (const stage of [...chosen].reverse()) {
    const endDay = addDays(blocks[0]!.startDay, -1);
    blocks.unshift({
      kind: 'program',
      programId: stage.program.id,
      startDay: addDays(endDay, 1 - stage.weeks * 7),
      endDay,
      weeks: stage.weeks,
      runDays: stage.runDays,
    });
  }
  return { ...base, blocks, problem: null };
}

/** As much of a stored block as its place in the season needs. */
export interface SeasonBlockState {
  status: 'waiting' | 'started' | 'skipped';
  start_date: string;
  end_date: string;
  /** The program it was started as. */
  started_program_id: string | null;
}

export interface SeasonStatus<T extends SeasonBlockState> {
  /** The block last started, or null before the first. */
  current: T | null;
  /** The next one to start, or null when none is left. */
  next: T | null;
  /** Whether it is time to start `next`; it can be started sooner. */
  ready: boolean;
  /** Race day has passed. */
  over: boolean;
}

/**
 * Where the person is in their season. The next block is due once the current
 * one's program is finished or its own first day has come.
 */
export function seasonStatus<T extends SeasonBlockState>(
  blocks: readonly T[],
  program: { program_id: string; next_index: number; total: number } | null,
  today: string
): SeasonStatus<T> {
  const current = blocks.filter((b) => b.status === 'started').at(-1) ?? null;
  const next =
    blocks
      .slice(current ? blocks.indexOf(current) + 1 : 0)
      .find((b) => b.status === 'waiting') ?? null;
  const last = blocks.at(-1);
  const over = last !== undefined && compareDays(today, last.end_date) > 0;
  const finished =
    current !== null &&
    program !== null &&
    program.program_id === current.started_program_id &&
    program.next_index >= program.total;
  return {
    current,
    next: over ? null : next,
    ready:
      !over &&
      next !== null &&
      (finished || compareDays(today, next.start_date) >= 0),
    over,
  };
}
