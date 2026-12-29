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
  RUN_PROGRAMS,
  type RunProgram,
} from './runPrograms.ts';

/**
 * A season: blocks of training that lead up to a race. It works back from race
 * day in whole weeks, so every week of every block ends on the race's weekday
 * and the long run, the last of a program's week, lands there. The last block
 * is a race plan (`buildRacePlan`); the ones before it are built-in programs,
 * as many as there is time for. Only one program runs at a time, so a block is
 * started by the person when the one before it ends; nothing starts by itself.
 * What it suggests can be changed block by block (`editSeason`): other programs,
 * other first days, blocks more or fewer.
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
  /** The weekdays this block runs on. */
  runDays: number[];
  /** Its own lifting days, when it does not take the season's. */
  liftingDays?: number[];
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

/** On fewer days than a program has workouts a week, it takes longer. */
const weeksOn = (program: RunProgram, runDays: readonly number[]): number =>
  Math.max(
    program.weeks,
    Math.ceil(program.workouts.length / Math.max(1, runDays.length))
  );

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
  return { program, runDays, weeks: weeksOn(program, runDays) };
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

/**
 * The first race day with the weeks it needs and two days to run on. With one
 * chosen run day, a race on that weekday would leave only one.
 */
function earliestRaceDay(
  today: string,
  minWeeks: number,
  runDays: readonly number[]
): string {
  const first = addDays(today, minWeeks * 7 - 1);
  const own = new Set(runDays);
  return own.size === 1 && own.has(dayOfWeek(first))
    ? addDays(first, 1)
    : first;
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
    earliestRaceDay: earliestRaceDay(today, minWeeks, input.runDays),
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

/** What the blocks still to come have to fit between. */
export interface SeasonFrame {
  distance: RaceDistance;
  /** How much the person runs when the first of these blocks starts. */
  level: RaceLevel;
  /** YYYY-MM-DD */
  raceDay: string;
  /** The first day a block may start on. */
  from: string;
}

/** A block as it is asked for: how long it takes follows from its program. */
export type SeasonBlockDraft = Pick<
  SeasonBlock,
  'programId' | 'startDay' | 'runDays' | 'liftingDays'
>;

export type SeasonEdit =
  | { type: 'start'; index: number; day: string }
  | { type: 'program'; index: number; programId: string }
  | { type: 'runDays'; index: number; days: readonly number[] }
  | { type: 'liftingDays'; index: number; days: readonly number[] }
  /** Puts a program in front of the block at `index`. */
  | { type: 'add'; index: number; programId: string }
  | { type: 'remove'; index: number };

const blockDays = (draft: SeasonBlockDraft): number => {
  const program = draft.programId ? findProgram(draft.programId) : null;
  return program ? weeksOn(program, draft.runDays) * 7 : 0;
};

/** The first and last day the race block can start on. */
function raceStarts(
  drafts: readonly SeasonBlockDraft[],
  { distance, level, raceDay }: SeasonFrame
): { first: string; last: string } {
  const minWeeks = minRaceWeeks(
    distance,
    levelAfterPrograms(
      level,
      drafts.flatMap((d) => (d.programId ? [d.programId] : []))
    )
  );
  return {
    first: addDays(raceDay, 1 - MAX_RACE_PLAN_WEEKS * 7),
    last: addDays(raceDay, 1 - minWeeks * 7),
  };
}

const later = (a: string, b: string) => (compareDays(a, b) >= 0 ? a : b);
const earlier = (a: string, b: string) => (compareDays(a, b) <= 0 ? a : b);

/**
 * Puts blocks on the calendar without overlap, the race block last. The one at
 * `anchor` keeps its first day; the others move only as far as they have to,
 * and the race block gives up time down to the least it needs. Null when they
 * do not fit before the race.
 */
export function arrangeSeason(
  drafts: readonly SeasonBlockDraft[],
  frame: SeasonFrame,
  anchor = 0
): SeasonBlock[] | null {
  const last = drafts.length - 1;
  const race = raceStarts(drafts, frame);
  const starts = drafts.map((d) => d.startDay);
  const lengths = drafts.map(blockDays);
  const pushLater = (from: number) => {
    for (let i = from; i <= last; i += 1) {
      starts[i] = later(starts[i]!, addDays(starts[i - 1]!, lengths[i - 1]!));
    }
  };
  starts[last] = later(starts[last]!, race.first);
  pushLater(anchor + 1);
  starts[last] = earlier(starts[last]!, race.last);
  for (let i = last - 1; i >= 0; i -= 1) {
    starts[i] = earlier(starts[i]!, addDays(starts[i + 1]!, -lengths[i]!));
  }
  starts[0] = later(starts[0]!, frame.from);
  pushLater(1);
  if (compareDays(starts[last]!, race.last) > 0) return null;

  return drafts.map((draft, i) => {
    const startDay = starts[i]!;
    const isRace = draft.programId === null;
    return {
      kind: isRace ? 'race' : 'program',
      programId: draft.programId,
      startDay,
      endDay: isRace ? frame.raceDay : addDays(startDay, lengths[i]! - 1),
      weeks: isRace
        ? Math.floor((daysBetween(startDay, frame.raceDay) + 1) / 7)
        : lengths[i]! / 7,
      runDays: [...draft.runDays],
      ...(draft.liftingDays && { liftingDays: [...draft.liftingDays] }),
    };
  });
}

/**
 * The blocks to edit: arranged to fit, or as they are stored when they no
 * longer fit before the race, so that removing or replacing one can repair
 * the season.
 */
export function seasonToRepair(
  drafts: readonly SeasonBlockDraft[],
  frame: SeasonFrame
): SeasonBlock[] {
  return (
    arrangeSeason(drafts, frame) ??
    drafts.map((draft) => {
      const isRace = draft.programId === null;
      const days = blockDays(draft);
      return {
        kind: isRace ? 'race' : 'program',
        programId: draft.programId,
        startDay: draft.startDay,
        endDay: isRace ? frame.raceDay : addDays(draft.startDay, days - 1),
        weeks: isRace
          ? Math.max(
              0,
              Math.floor((daysBetween(draft.startDay, frame.raceDay) + 1) / 7)
            )
          : days / 7,
        runDays: [...draft.runDays],
        ...(draft.liftingDays && { liftingDays: [...draft.liftingDays] }),
      };
    })
  );
}

/** The first and last day a block can be moved to with every block still fitting. */
export function seasonStartRange(
  blocks: readonly SeasonBlockDraft[],
  frame: SeasonFrame,
  index: number
): { first: string; last: string } {
  const race = raceStarts(blocks, frame);
  const total = (list: readonly SeasonBlockDraft[]) =>
    list.reduce((sum, block) => sum + blockDays(block), 0);
  const first = addDays(frame.from, total(blocks.slice(0, index)));
  return {
    first: index === blocks.length - 1 ? later(first, race.first) : first,
    last: addDays(race.last, -total(blocks.slice(index))),
  };
}

/** Whole weeks with nothing planned in front of a block, and since when. */
export function seasonGap(
  blocks: readonly SeasonBlock[],
  frame: SeasonFrame,
  index: number
): { from: string; weeks: number } {
  const before = blocks[index - 1];
  const from = before ? addDays(before.endDay, 1) : frame.from;
  const days = daysBetween(from, blocks[index]!.startDay);
  return { from, weeks: Math.max(0, Math.floor(days / 7)) };
}

/** Blocks as the server takes them. */
export const seasonBlocksInput = (blocks: readonly SeasonBlock[]) =>
  blocks.map((block) => ({
    program_id: block.programId,
    start_date: block.startDay,
    run_days: block.runDays,
    ...(block.liftingDays && { lifting_days: block.liftingDays }),
  }));

/** The most blocks a season holds; the API takes no more. */
export const MAX_SEASON_BLOCKS = 12;

/** The blocks after a change, or null when it does not fit before the race. */
export function editSeason(
  blocks: readonly SeasonBlock[],
  frame: SeasonFrame,
  edit: SeasonEdit
): SeasonBlock[] | null {
  const { index } = edit;
  const at = (change: Partial<SeasonBlockDraft>) =>
    arrangeSeason(
      blocks.map((block, i) => (i === index ? { ...block, ...change } : block)),
      frame,
      index
    );
  // The race block runs on every day there is for running.
  const daysFor = (programId: string) =>
    spreadRunDays(
      blocks.at(-1)!.runDays,
      dayOfWeek(frame.raceDay),
      findProgram(programId)?.workoutsPerWeek ?? 1
    );
  switch (edit.type) {
    case 'start':
      return at({ startDay: edit.day });
    case 'program':
      return at({
        programId: edit.programId,
        runDays: daysFor(edit.programId),
      });
    case 'runDays':
      if (edit.days.length < 2) return null;
      // Starting the race block adds the race weekday, so it has to be there.
      if (
        index === blocks.length - 1 &&
        !edit.days.includes(dayOfWeek(frame.raceDay))
      ) {
        return null;
      }
      return at({ runDays: [...edit.days] });
    case 'liftingDays':
      return at({ liftingDays: [...edit.days] });
    case 'remove':
      return arrangeSeason(
        blocks.filter((_, i) => i !== index),
        frame
      );
    case 'add': {
      if (blocks.length >= MAX_SEASON_BLOCKS) return null;
      const { from } = seasonGap(blocks, frame, index);
      const next = blocks[index]!;
      // As soon as there is room, with its weeks ending where the next begins.
      const wait = Math.max(0, daysBetween(from, next.startDay)) % 7;
      return arrangeSeason(
        [
          ...blocks.slice(0, index),
          {
            programId: edit.programId,
            startDay: addDays(from, wait),
            runDays: daysFor(edit.programId),
            liftingDays: next.liftingDays,
          },
          ...blocks.slice(index),
        ],
        frame,
        index
      );
    }
  }
}

/** The programs a block can be changed to, or that can be added before it. */
export function seasonProgramChoices(
  blocks: readonly SeasonBlock[],
  frame: SeasonFrame,
  type: 'program' | 'add',
  index: number
): { program: RunProgram; weeks: number }[] {
  return RUN_PROGRAMS.flatMap((program) => {
    const after = editSeason(blocks, frame, {
      type,
      index,
      programId: program.id,
    });
    return after ? [{ program, weeks: after[index]!.weeks }] : [];
  });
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

/** The first day a block still to come may be planned on. */
export function seasonEditFrom<T extends SeasonBlockState>(
  { current, ready }: SeasonStatus<T>,
  today: string
): string {
  return ready || !current ? today : later(today, addDays(current.end_date, 1));
}

/** The stored blocks still to come and what they have to fit between. */
export function seasonToEdit<
  T extends SeasonBlockState & {
    kind: SeasonBlock['kind'];
    program_id: string | null;
    run_days: number[];
    lifting_days: number[];
  },
>(
  season: {
    race_date: string;
    race_distance: RaceDistance;
    level: RaceLevel;
    blocks: readonly T[];
  },
  from: string
): { drafts: SeasonBlockDraft[]; frame: SeasonFrame } {
  return {
    drafts: season.blocks
      .filter((b) => b.status === 'waiting')
      .map((b) => ({
        programId: b.program_id,
        startDay: b.start_date,
        runDays: b.run_days,
        liftingDays: b.lifting_days,
      })),
    frame: {
      distance: season.race_distance,
      // Skipped programs taught nothing.
      level: levelAfterPrograms(
        season.level,
        season.blocks.flatMap((b) =>
          b.status === 'started' && b.program_id ? [b.program_id] : []
        )
      ),
      raceDay: season.race_date,
      from,
    },
  };
}
