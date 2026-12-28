import {
  TRAINING_CONFLICT_KINDS,
  type PlannedItem,
  type TrainingConflict,
  type TrainingConflictKind,
} from '../schemas/api/TrainingCalendar.api.zod.ts';
import type {
  TrainingWeekDay,
  TrainingWeekMove,
  TrainingWeekOption,
  TrainingWeekSuggestion,
} from '../schemas/api/TrainingPlanner.api.zod.ts';
import { addDays, compareDays, dayOfWeek } from './timezone.ts';
import {
  sequentialPlanSlots,
  weeklyPlanSlots,
  type PlanAssignmentInput,
  type PlanSlot,
  type PlanTemplateInput,
} from './trainingCalendar.ts';
import { detectTrainingConflicts, longRunIds } from './trainingConflicts.ts';

/**
 * Better weekdays for one lifting plan: every set of days is tried and scored
 * with the calendar's own clash rules over the next four weeks. Runs stay
 * where they are, heavy legs are never moved onto a long run, and a session is
 * never dropped unless that is what the option says. The same input always
 * gives the same answer.
 */

/** Days ahead that are looked at, today included. */
export const SUGGESTION_DAYS = 28;

export interface TrainingWeekInput {
  plan: PlanTemplateInput;
  /** What is left of the due session of a sequential plan. */
  next: readonly PlanAssignmentInput[];
  /**
   * Everything planned, this plan included, over
   * `conflictRange(today, today + SUGGESTION_DAYS - 1)`.
   */
  slots: readonly PlanSlot[];
  /** Statuses already worked out for those slots. */
  planned: readonly Pick<PlannedItem, 'id' | 'status'>[];
  /** Last day of the range `slots` covers. */
  end: string;
  today: string;
  firstDayOfWeek: number;
  /**
   * Today's session of a rotating plan is already in the diary, started or
   * not: the rotation has moved on, so it cannot be moved back.
   */
  loggedToday?: boolean;
}

/** One day of the plan and where it would go; null drops it. */
type Placement = TrainingWeekMove;

interface Counts {
  warnings: number;
  suggestions: number;
  /** Heavy leg sessions on the day of a long run. */
  legsOnLongRun: number;
  /** Any session of the plan on the day of a long run. */
  liftsOnLongRun: number;
  /** The long-run days that carry heavy legs, as `day` strings. */
  legDays: string[];
}

interface Scored extends Counts {
  placements: Placement[];
}

/** The weekdays a plan lifts on now, 0 = Sunday. */
export function planLiftingDays(
  plan: Pick<PlanTemplateInput, 'scheduleType' | 'trainingDays' | 'assignments'>
): number[] {
  const days =
    plan.scheduleType === 'sequential'
      ? (plan.trainingDays ?? [])
      : plan.assignments.flatMap((a) =>
          a.dayOfWeek === null ? [] : [a.dayOfWeek]
        );
  return [...new Set(days)].sort((a, b) => a - b);
}

/**
 * The weekdays after the moves, or null when they do not fit a plan that lifts
 * on `days`: each move takes a day the plan has, no day is taken twice, and no
 * two days end up as one.
 */
export function moveTrainingDays(
  days: readonly number[],
  moves: readonly TrainingWeekMove[]
): number[] | null {
  const from = new Set(moves.map((m) => m.from));
  if (from.size !== moves.length || moves.some((m) => !days.includes(m.from))) {
    return null;
  }
  const after = [
    ...days.filter((d) => !from.has(d)),
    ...moves.flatMap((m) => (m.to === null ? [] : [m.to])),
  ];
  return new Set(after).size === after.length
    ? after.sort((a, b) => a - b)
    : null;
}

/** The same changes, whatever order they are listed in. */
export function sameTrainingWeekMoves(
  a: readonly TrainingWeekMove[],
  b: readonly TrainingWeekMove[]
): boolean {
  const key = (moves: readonly TrainingWeekMove[]) =>
    moves
      .map((m) => `${m.from}>${m.to}`)
      .sort()
      .join();
  return key(a) === key(b);
}

function withPlacements(
  plan: PlanTemplateInput,
  placements: readonly Placement[]
): PlanTemplateInput {
  if (plan.scheduleType === 'sequential') {
    return {
      ...plan,
      trainingDays: placements.flatMap((p) => (p.to === null ? [] : [p.to])),
    };
  }
  const to = new Map(placements.map((p) => [p.from, p.to]));
  return {
    ...plan,
    assignments: plan.assignments.map((a) =>
      a.dayOfWeek === null
        ? a
        : { ...a, dayOfWeek: to.get(a.dayOfWeek) ?? a.dayOfWeek }
    ),
  };
}

/** Every way to put `days` on distinct weekdays, the `fixed` ones unmoved. */
function arrangements(
  days: readonly number[],
  fixed: ReadonlySet<number>
): Placement[][] {
  const result: Placement[][] = [];
  const place = (index: number, placed: Placement[], taken: Set<number>) => {
    const from = days[index];
    if (from === undefined) {
      result.push(placed);
      return;
    }
    const options = fixed.has(from) ? [from] : [0, 1, 2, 3, 4, 5, 6];
    for (const to of options) {
      if (taken.has(to) || (to !== from && fixed.has(to))) continue;
      place(index + 1, [...placed, { from, to }], new Set([...taken, to]));
    }
  };
  place(0, [], new Set());
  return result;
}

/** Every set of as many weekdays, told as the fewest days moved. */
function daySets(
  days: readonly number[],
  order: (day: number) => number
): Placement[][] {
  const week = [0, 1, 2, 3, 4, 5, 6];
  const sorted = (list: number[]) => list.sort((a, b) => order(a) - order(b));
  const sets: Placement[][] = [];
  for (let bits = 0; bits < 128; bits += 1) {
    const set = week.filter((d) => (bits & (1 << d)) !== 0);
    if (set.length !== days.length) continue;
    const gone = sorted(days.filter((d) => !set.includes(d)));
    const added = sorted(set.filter((d) => !days.includes(d)));
    sets.push([
      ...days.filter((d) => set.includes(d)).map((d) => ({ from: d, to: d })),
      ...gone.map((from, i) => ({ from, to: added[i]! })),
    ]);
  }
  return sets;
}

const moved = (placements: readonly Placement[]): Placement[] =>
  placements.filter((p) => p.from !== p.to);

function compareLists(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function suggestTrainingWeek(
  input: TrainingWeekInput
): TrainingWeekSuggestion {
  const { plan, next, today, firstDayOfWeek } = input;
  const order = (day: number) => (day - firstDayOfWeek + 7) % 7;
  const lastDay = addDays(today, SUGGESTION_DAYS - 1);
  const sequential = plan.scheduleType === 'sequential';
  const status = new Map(input.planned.map((p) => [p.id, p.status]));
  const isOwn = (slot: PlanSlot) =>
    slot.id.startsWith(`workoutPlan:${plan.id}:`);

  // Today can still move, unless something of this plan was done today.
  const doneToday = input.slots.some(
    (slot) =>
      isOwn(slot) &&
      slot.day === today &&
      ['done', 'partial'].includes(status.get(slot.id) ?? '')
  );
  const startedToday = input.loggedToday === true || doneToday;
  const from = startedToday ? addDays(today, 1) : today;
  // A session the diary already holds stays where it is, even one dated ahead.
  const logged = (slot: PlanSlot) =>
    ['done', 'partial'].includes(status.get(slot.id) ?? '');
  const movable = (slot: PlanSlot) =>
    isOwn(slot) && compareDays(slot.day, from) >= 0 && !logged(slot);
  const fixedSlots = input.slots.filter((slot) => !movable(slot));
  // Every option is judged as still to come, this week as it is included.
  const fixedIds = new Set(fixedSlots.map((slot) => slot.id));
  const planned = input.planned.filter((item) => fixedIds.has(item.id));

  const slotsFor = (placements: readonly Placement[]): PlanSlot[] => {
    const changed = withPlacements(plan, placements);
    return sequential
      ? sequentialPlanSlots(changed, next, from, from, input.end)
      : weeklyPlanSlots([changed], from, input.end);
  };
  const conflictsFor = (own: readonly PlanSlot[]): TrainingConflict[] =>
    detectTrainingConflicts([...fixedSlots, ...own], {
      today,
      firstDayOfWeek,
      planned,
    }).filter((conflict) =>
      conflict.days.some(
        (day) => compareDays(day, today) >= 0 && compareDays(day, lastDay) <= 0
      )
    );

  const days = planLiftingDays(plan).sort((a, b) => order(a) - order(b));
  // What the rules see of each day of a weekly plan, so days that look alike
  // to them are scored once.
  const kindOfDay = new Map<number, string>();
  // The same plus how many sessions and how many demanding ones, for the key.
  const shapeOfDay = new Map<number, string>();
  const runDays = new Set<number>();
  if (!sequential) {
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(today, i);
      const own = weeklyPlanSlots(
        [{ ...plan, start: day, end: day }],
        day,
        day
      );
      const lifts = own.filter((s) => s.sport !== 'walking');
      const heavy = lifts.filter((s) => s.demanding);
      shapeOfDay.set(dayOfWeek(day), `${lifts.length}/${heavy.length}`);
      kindOfDay.set(
        dayOfWeek(day),
        own.some((s) => s.demanding && s.sport !== 'walking')
          ? 'heavy'
          : own.some((s) => s.sport !== 'walking')
            ? 'other'
            : ''
      );
    }
    for (const a of plan.assignments) {
      if ((a.sport === 'running' || a.runsInside) && a.dayOfWeek !== null) {
        runDays.add(a.dayOfWeek);
      }
    }
  }

  const longRuns = longRunIds(input.slots, firstDayOfWeek);
  const longRunDays = new Set(
    input.slots.filter((s) => longRuns.has(s.id)).map((s) => s.day)
  );
  const seen = new Map<string, Counts>();
  const score = (placements: Placement[]): Scored => {
    const key = placements
      .flatMap((p) =>
        p.to === null ? [] : [`${p.to}${shapeOfDay.get(p.from) ?? ''}`]
      )
      .sort()
      .join();
    let counts = seen.get(key);
    if (!counts) {
      const own = slotsFor(placements);
      const conflicts = conflictsFor(own);
      const onLongRun = own.filter(
        (slot) =>
          slot.sport !== 'walking' &&
          longRunDays.has(slot.day) &&
          compareDays(slot.day, lastDay) <= 0
      );
      const warnings = conflicts.filter((c) => c.level === 'warning').length;
      counts = {
        warnings,
        suggestions: conflicts.length - warnings,
        legsOnLongRun: onLongRun.filter((slot) => slot.demanding).length,
        liftsOnLongRun: onLongRun.length,
        legDays: [
          ...new Set(
            onLongRun.filter((slot) => slot.demanding).map((slot) => slot.day)
          ),
        ],
      };
      seen.set(key, counts);
    }
    return { placements, ...counts };
  };
  /** Lifting days next to each other: both heavy, then any. */
  const backToBack = ({ placements }: Scored): [number, number] => {
    const on = new Map(placements.map((p) => [p.to, kindOfDay.get(p.from)]));
    const pairs = placements.filter(
      (p) => p.to !== null && on.has((p.to + 1) % 7)
    );
    return [
      pairs.filter(
        (p) => on.get(p.to) === 'heavy' && on.get((p.to! + 1) % 7) === 'heavy'
      ).length,
      pairs.length,
    ];
  };
  const byClashes = (a: Scored, b: Scored) =>
    a.warnings - b.warnings || a.suggestions - b.suggestions;
  const places = ({ placements }: Scored) => {
    const list = placements.map((p) => (p.to === null ? 7 : order(p.to)));
    return sequential ? list.sort((a, b) => a - b) : list;
  };
  const compare = (a: Scored, b: Scored) =>
    byClashes(a, b) ||
    moved(a.placements).length - moved(b.placements).length ||
    a.liftsOnLongRun - b.liftsOnLongRun ||
    compareLists(backToBack(a), backToBack(b)) ||
    compareLists(places(a), places(b));
  const bestOf = (list: Placement[][]): Scored | null => {
    let best: Scored | null = null;
    for (const placements of list) {
      const option = score(placements);
      // As many clashes as the day before the long run, so the other rules
      // could tip the choice here. It is never a day to move heavy legs to.
      if (option.legsOnLongRun > current.legsOnLongRun) continue;
      // Nor a long-run day that had no heavy legs before, even when another
      // one lost its legs and the total stays level.
      if (option.legDays.some((day) => !current.legDays.includes(day))) {
        continue;
      }
      if (!best || compare(option, best) < 0) best = option;
    }
    return best;
  };

  const stay = days.map((day) => ({ from: day, to: day }));
  const currentSlots = slotsFor(stay);
  const currentConflicts = conflictsFor(currentSlots);
  const current = score(stay);

  // The week as it reads by weekday, for the before and after.
  const ahead = fixedSlots.filter(
    (slot) =>
      compareDays(slot.day, from) >= 0 && compareDays(slot.day, lastDay) <= 0
  );
  const labelsOf = (weekdayFrom: number): string[] =>
    sequential
      ? [plan.name]
      : [
          ...new Set(
            plan.assignments
              .filter((a) => a.dayOfWeek === weekdayFrom)
              .map((a) => a.sessionName ?? a.name ?? plan.name)
          ),
        ];
  const weekOf = (placements: readonly Placement[]): TrainingWeekDay[] =>
    Array.from({ length: 7 }, (_, i) => {
      const day = (firstDayOfWeek + i) % 7;
      const here = ahead.filter((slot) => dayOfWeek(slot.day) === day);
      const runs = here.filter((slot) => slot.source === 'runProgram');
      const others = here.filter((slot) => slot.source === 'workoutPlan');
      return {
        dayOfWeek: day,
        sessions: [
          ...placements
            .filter((p) => p.to === day)
            .flatMap((p) => labelsOf(p.from))
            .map((label) => ({ label, fromPlan: true })),
          ...[...new Set(others.flatMap((s) => s.label ?? []))].map(
            (label) => ({ label, fromPlan: false })
          ),
        ],
        run:
          runs.length === 0
            ? null
            : runs.some((s) => longRuns.has(s.id))
              ? 'longRun'
              : runs.some((s) => s.demanding)
                ? 'hardRun'
                : 'run',
      };
    });

  const count = (list: readonly TrainingConflict[], kind: string) =>
    list.filter((c) => c.kind === kind).length;
  const toOption = (option: Scored): TrainingWeekOption => {
    const after = conflictsFor(slotsFor(option.placements));
    const cleared = TRAINING_CONFLICT_KINDS.filter(
      (kind) => count(after, kind) < count(currentConflicts, kind)
    );
    const reasonFor = (weekdayFrom: number): TrainingConflictKind | null => {
      const ids = new Set(
        currentSlots
          .filter((slot) => dayOfWeek(slot.day) === weekdayFrom)
          .map((slot) => slot.id)
      );
      return (
        cleared.find((kind) =>
          currentConflicts.some(
            (c) => c.kind === kind && c.itemIds.some((id) => ids.has(id))
          )
        ) ?? null
      );
    };
    return {
      changes: moved(option.placements)
        .sort((a, b) => order(a.from) - order(b.from))
        .map((p) => ({ ...p, reason: reasonFor(p.from) })),
      week: weekOf(option.placements),
      warnings: option.warnings,
      suggestions: option.suggestions,
    };
  };

  const base = {
    planId: String(plan.id),
    planName: plan.name,
    scheduleType: plan.scheduleType,
    current: {
      week: weekOf(stay),
      warnings: current.warnings,
      suggestions: current.suggestions,
    },
    move: null,
    fewer: null,
    runDaysMayHelp: false,
  };
  if (days.length === 0) return { ...base, state: 'noTrainingDays' };
  if (currentConflicts.length === 0) return { ...base, state: 'clear' };

  // A rotation that holds a run would move that run with its day, and runs
  // stay where they are, so only strength-only rotations are changed.
  const movesRuns =
    sequential &&
    plan.assignments.some((a) => a.sport === 'running' || a.runsInside);
  const bestMove = movesRuns
    ? null
    : bestOf(sequential ? daySets(days, order) : arrangements(days, runDays));
  const move = bestMove && byClashes(bestMove, current) < 0 ? bestMove : null;
  // A rotating plan can lift on one day fewer without losing a session. A
  // weekly plan would lose that day's work, so it is never offered there.
  const bestFewer =
    sequential && !movesRuns && days.length > 1
      ? bestOf(
          days.map((gone) =>
            stay.map((p) => (p.from === gone ? { ...p, to: null } : p))
          )
        )
      : null;
  const fewer =
    bestFewer && byClashes(bestFewer, move ?? current) < 0 ? bestFewer : null;
  if (!move && !fewer) {
    const runs = new Set(
      input.slots.filter((s) => s.source === 'runProgram').map((s) => s.id)
    );
    return {
      ...base,
      state: 'noBetter',
      runDaysMayHelp: currentConflicts.some((c) =>
        c.itemIds.some((id) => runs.has(id))
      ),
    };
  }
  return {
    ...base,
    state: 'better',
    move: move && toOption(move),
    fewer: fewer && toOption(fewer),
  };
}
