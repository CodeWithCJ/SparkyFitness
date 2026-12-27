import { describe, expect, it } from 'vitest';
import {
  addDays,
  conflictRange,
  dayOfWeek,
  moveTrainingDays,
  sameTrainingWeekMoves,
  sequentialPlanSlots,
  suggestTrainingWeek,
  SUGGESTION_DAYS,
  weeklyPlanSlots,
  type PlanAssignmentInput,
  type PlannedStatus,
  type PlanSlot,
  type PlanTemplateInput,
} from '@workspace/shared';

// 2026-10-12 is a Monday.
const TODAY = '2026-10-12';
const [SUN, MON, TUE, WED, THU, FRI, SAT] = [0, 1, 2, 3, 4, 5, 6];
const HEAVY = 8;

const session = (
  id: number,
  dayOfWeek: number | null,
  legSets = 0,
  overrides: Partial<PlanAssignmentInput> = {}
): PlanAssignmentInput => ({
  id,
  dayOfWeek,
  sessionIndex: dayOfWeek === null ? id : null,
  sessionName: `Session ${id}`,
  name: null,
  sport: 'strength',
  minutes: 45,
  legSets,
  ...overrides,
});
const weekly = (...assignments: PlanAssignmentInput[]): PlanTemplateInput => ({
  id: 7,
  name: 'Gym',
  scheduleType: 'weekly',
  start: '2026-10-01',
  end: null,
  assignments,
});
const rotating = (
  trainingDays: number[],
  ...assignments: PlanAssignmentInput[]
): PlanTemplateInput => ({
  ...weekly(...assignments),
  scheduleType: 'sequential',
  trainingDays,
});

/** A run on each given weekday of every week; the long one lasts 90 minutes. */
const runs = (
  days: Record<number, 'long' | 'hard' | 'easy'>,
  start: string,
  end: string
): PlanSlot[] => {
  const slots: PlanSlot[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    const type = days[dayOfWeek(day)];
    if (!type) continue;
    slots.push({
      id: `runProgram:${day}`,
      day,
      source: 'runProgram',
      sport: 'running',
      label: null,
      programId: 'fiveToTenK',
      workoutNumber: 1,
      plannedMinutes: type === 'long' ? 90 : 30,
      linkKeys: [],
      demanding: type === 'hard',
    });
  }
  return slots;
};
const suggest = (
  plan: PlanTemplateInput,
  runDays: Record<number, 'long' | 'hard' | 'easy'>,
  {
    today = TODAY,
    planned = [],
  }: {
    today?: string;
    planned?: { id: string; status: PlannedStatus }[];
  } = {}
) => {
  const range = conflictRange(today, addDays(today, SUGGESTION_DAYS - 1), 1);
  return suggestTrainingWeek({
    plan,
    next: [],
    slots: [
      ...runs(runDays, range.start, range.end),
      ...weeklyPlanSlots([plan], range.start, range.end),
      ...sequentialPlanSlots(plan, [], today, range.start, range.end),
    ],
    planned,
    end: range.end,
    today,
    firstDayOfWeek: 1,
  });
};
const changes = (option: { changes: { from: number; to: number | null }[] }) =>
  option.changes.map((c) => [c.from, c.to]);

describe('suggestTrainingWeek', () => {
  it('moves only the leg day off the eve of the long run, and says why', () => {
    const result = suggest(
      weekly(session(1, MON), session(2, WED), session(3, FRI, HEAVY)),
      { [SAT]: 'long', [TUE]: 'easy' }
    );
    expect(result.state).toBe('better');
    expect(result.current.warnings).toBeGreaterThan(0);
    const move = result.move!;
    expect([move.warnings, move.suggestions]).toEqual([0, 0]);
    expect(move.changes).toHaveLength(1);
    expect(move.changes[0]).toMatchObject({
      from: FRI,
      reason: 'legsBeforeLongRun',
    });
    // Saturday is the long run itself, and Tuesday would join three days up.
    expect(move.changes[0]!.to).toBe(THU);
    expect(result.fewer).toBeNull();
    const on = (day: number) => move.week.find((d) => d.dayOfWeek === day)!;
    expect(on(THU).sessions).toEqual([{ label: 'Session 3', fromPlan: true }]);
    expect(on(SAT)).toEqual({ dayOfWeek: SAT, sessions: [], run: 'longRun' });
    expect(result.current.week.map((d) => d.dayOfWeek)).toEqual([
      1, 2, 3, 4, 5, 6, 0,
    ]);
  });

  it('never puts heavy legs on the long run day to clear a clash', () => {
    // Every day but Saturday is taken, so that is the only day left to go to.
    const plan = weekly(
      ...[MON, TUE, WED, THU, SUN].map((d) =>
        session(d + 1, d, 0, { sport: 'running' })
      ),
      session(9, FRI, HEAVY)
    );
    const result = suggest(plan, { [SAT]: 'long', [TUE]: 'easy' });
    expect(result.current.warnings).toBeGreaterThan(0);
    expect(result.move).toBeNull();
    // A rotating plan has the same rule.
    const rotatingMove = suggest(
      rotating([MON, WED, FRI], session(1, null, HEAVY)),
      { [SAT]: 'long' }
    ).move!;
    expect(rotatingMove.changes.map((c) => c.to)).not.toContain(SAT);
  });

  it('moves heavy legs off the long run day', () => {
    const result = suggest(weekly(session(1, MON), session(2, SAT, HEAVY)), {
      [SAT]: 'long',
    });
    const move = result.move!;
    expect(move.warnings).toBe(0);
    expect(move.changes).toMatchObject([
      { from: SAT, reason: 'legsOnLongRun' },
    ]);
    expect([FRI, SAT]).not.toContain(move.changes[0]!.to);
  });

  it('gives the same answer whatever order the plan lists its days in', () => {
    const a = [session(1, MON), session(2, WED), session(3, FRI, HEAVY)];
    const runDays = { [SAT]: 'long', [TUE]: 'hard' } as const;
    expect(suggest(weekly(...a), runDays)).toEqual(
      suggest(weekly(...[...a].reverse()), runDays)
    );
  });

  it('keeps sessions of one day together', () => {
    const result = suggest(
      weekly(
        session(1, FRI, HEAVY),
        session(2, FRI, 0, { sessionIndex: 2 }),
        session(3, MON)
      ),
      { [SAT]: 'long', [TUE]: 'easy' }
    );
    const to = result.move!.changes[0]!.to;
    expect(
      result.move!.week.find((d) => d.dayOfWeek === to)!.sessions
    ).toHaveLength(2);
  });

  it('leaves a running day of a workout plan where it is', () => {
    const result = suggest(
      weekly(session(1, FRI, HEAVY), session(2, THU, 0, { sport: 'running' })),
      { [SAT]: 'long', [TUE]: 'easy' }
    );
    expect(result.move!.changes.map((c) => c.from)).toEqual([FRI]);
    expect(result.move!.changes[0]!.to).not.toBe(THU);
  });

  it('tries every arrangement of a seven day plan quickly', () => {
    const started = performance.now();
    const result = suggest(
      weekly(
        ...[SUN, MON, TUE, WED, THU, FRI, SAT].map((d) =>
          session(d + 1, d, d % 2 ? HEAVY : 0)
        )
      ),
      { [SAT]: 'long', [TUE]: 'hard' }
    );
    expect(performance.now() - started).toBeLessThan(5000);
    expect(result.move).not.toBeNull();
    expect(result.fewer).toBeNull();
  });

  it('moves the days of a rotating plan', () => {
    const result = suggest(rotating([MON, WED, FRI], session(1, null, HEAVY)), {
      [SAT]: 'long',
    });
    const move = result.move!;
    expect(changes(move)).toEqual([[FRI, expect.any(Number)]]);
    expect(move.warnings).toBe(0);
    expect(result.scheduleType).toBe('sequential');
  });

  it('offers doing less apart, and only when it beats every move', () => {
    // Seven days cannot be moved anywhere; one fewer leaves a rest day.
    const all = [SUN, MON, TUE, WED, THU, FRI, SAT];
    const result = suggest(rotating(all, session(1, null)), {});
    expect(result.move).toBeNull();
    expect(result.state).toBe('better');
    expect(changes(result.fewer!)).toEqual([[SUN, null]]);
    expect(result.fewer!.changes[0]!.reason).toBe('noRestDay');
    expect(result.fewer!.suggestions).toBe(0);
  });

  it('leaves a rotation alone when a run is in it, as a run or inside a preset', () => {
    const all = [SUN, MON, TUE, WED, THU, FRI, SAT];
    const holdsRuns = [{ sport: 'running' as const }, { runsInside: true }];
    for (const holdsRun of holdsRuns) {
      const result = suggest(rotating(all, session(1, null, 0, holdsRun)), {});
      expect(result.move).toBeNull();
      expect(result.fewer).toBeNull();
    }
  });

  it('says so when nothing clashes, nothing helps or there are no days', () => {
    expect(suggest(weekly(session(1, MON, HEAVY)), {}).state).toBe('clear');
    expect(
      suggest(rotating([], session(1, null, HEAVY)), { [SAT]: 'long' }).state
    ).toBe('noTrainingDays');
    // Hard runs every day: the lifting changes nothing.
    const stuck = suggest(weekly(session(1, MON)), {
      [MON]: 'hard',
      [TUE]: 'hard',
      [WED]: 'hard',
    });
    expect(stuck).toMatchObject({
      state: 'noBetter',
      move: null,
      fewer: null,
      runDaysMayHelp: true,
    });
  });

  it('does not move a session that was done today', () => {
    const today = '2026-10-16';
    const plan = weekly(session(1, FRI, HEAVY));
    const open = suggest(plan, { [SAT]: 'long' }, { today });
    const done = suggest(
      plan,
      { [SAT]: 'long' },
      { today, planned: [{ id: `workoutPlan:7:${today}:0`, status: 'done' }] }
    );
    // Today's legs stay a clash with tomorrow's run; later weeks are cleared.
    expect(open.move!.warnings).toBe(0);
    expect(done.move!.warnings).toBe(1);
  });
});

describe('moveTrainingDays', () => {
  it('refuses moves that do not fit the plan', () => {
    expect(moveTrainingDays([1, 3], [{ from: 3, to: 5 }])).toEqual([1, 5]);
    expect(
      moveTrainingDays(
        [1, 3],
        [
          { from: 1, to: 3 },
          { from: 3, to: 1 },
        ]
      )
    ).toEqual([1, 3]);
    expect(moveTrainingDays([1, 3], [{ from: 3, to: null }])).toEqual([1]);
    expect(moveTrainingDays([1, 3], [{ from: 2, to: 5 }])).toBeNull();
    expect(moveTrainingDays([1, 3], [{ from: 1, to: 3 }])).toBeNull();
  });
  it('compares moves whatever their order', () => {
    const a = { from: 1, to: 2 };
    const b = { from: 3, to: null };
    expect(sameTrainingWeekMoves([a, b], [b, a])).toBe(true);
    expect(sameTrainingWeekMoves([a], [a, b])).toBe(false);
  });
});
