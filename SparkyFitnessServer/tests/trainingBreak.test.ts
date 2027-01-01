import { describe, expect, it } from 'vitest';
import {
  addDays,
  buildTrainingConsistency,
  countRunSlots,
  easeForReturn,
  gapSettledDay,
  findProgram,
  lightSessionWindows,
  loggingStreakWithTimeOff,
  longestLoggingStreak,
  matchPlan,
  nextOpenDay,
  pausesFromBreaks,
  programRunForDate,
  projectRuns,
  projectedFinishDay,
  quietSpellToAskAbout,
  returnPlanFor,
  timeOffRaceCost,
  trainingBreakStatus,
  trimSetsForReturn,
  withReturnEase,
  NO_ADAPTIVE_ADJUSTMENT,
  type PlanSlot,
  type ProgramWorkout,
  type TrainingBreak,
} from '@workspace/shared';

const off = (change: Partial<TrainingBreak> = {}): TrainingBreak => ({
  id: 'b1',
  reason: 'away',
  start_date: '2026-12-10',
  end_date: '2026-12-16',
  activity: 'none',
  checked_on: null,
  cleared_on: null,
  return_choice: null,
  resolved_on: null,
  return_program_id: null,
  return_run_target: null,
  ...change,
});
const PROGRAM = { program: { id: 'c25k', next: 4 }, strengthDays: [] };

/** Monday, Wednesday, Friday. */
const schedule = {
  runDays: [1, 3, 5],
  startDay: null,
  endDay: null as string | null,
  pauses: [{ start: '2026-12-10', end: '2026-12-16' as string | null }],
};

describe('a run program during time off', () => {
  it('keeps the due workout and moves it to the first run day back', () => {
    const place = { total: 10, next: 4, today: '2026-12-10', doneToday: false };
    expect(projectRuns({ ...place, schedule }).slice(0, 2)).toEqual([
      { index: 4, day: '2026-12-18' },
      { index: 5, day: '2026-12-21' },
    ]);
  });

  it('offers no workout on a day off, with or without chosen days', () => {
    for (const runDays of [[1, 3, 5], []]) {
      expect(
        programRunForDate({
          enabled: true,
          total: 10,
          next: 4,
          schedule: { ...schedule, runDays },
          today: '2026-12-11',
          date: '2026-12-11',
          doneDay: null,
        })
      ).toBeNull();
    }
  });

  it('has nothing to schedule while there is no end date', () => {
    const open = {
      ...schedule,
      pauses: [{ start: '2026-12-10', end: null }],
    };
    const place = { total: 10, next: 4, today: '2026-12-10', doneToday: false };
    expect(projectRuns({ ...place, schedule: open })).toEqual([]);
    expect(projectedFinishDay({ ...place, schedule: open })).toBeNull();
    expect(nextOpenDay('2026-12-12', open.pauses)).toBeNull();
  });

  it('does not count run days off as room before the goal day', () => {
    const at = (pauses: typeof schedule.pauses) =>
      countRunSlots({
        schedule: { ...schedule, endDay: '2026-12-21', pauses },
        today: '2026-12-10',
        doneToday: false,
      });
    expect(at([])).toBe(5);
    expect(at(schedule.pauses)).toBe(2);
  });

  it('says what a week off costs before a race', () => {
    const cost = (endDay: string) =>
      timeOffRaceCost({
        total: 8,
        next: 4,
        schedule: { ...schedule, endDay, pauses: [] },
        today: '2026-12-10',
        doneToday: false,
        pause: schedule.pauses[0]!,
      });
    // Four workouts: Fri 11, Mon 14, Wed 16, Fri 18; a week off, Fri 25.
    expect(cost('2026-12-23')).toEqual({
      runsOff: 3,
      finishBefore: '2026-12-18',
      finishAfter: '2026-12-25',
      raceInside: false,
      pushedPastRace: true,
    });
    expect(cost('2026-12-30')?.pushedPastRace).toBe(false);
    expect(cost('2026-12-15')).toMatchObject({ raceInside: true, runsOff: 2 });
  });
});

describe('the way back', () => {
  const steps = (days: number, reason: TrainingBreak['reason']) => {
    const plan = returnPlanFor(days, reason);
    return [
      plan.runs.count,
      plan.runs.percent,
      plan.runs.easy_only,
      plan.lifts.kind,
      plan.lifts.load_factor,
      plan.lifts.days,
    ];
  };
  const CARRY_ON = [0, 0, false, 'none', 1, 0];

  it.each([
    [3, 'away', CARRY_ON],
    [3, 'sick', CARRY_ON],
    [4, 'away', [1, 0, true, 'oneSetFewer', 1, 7]],
    [4, 'break', [1, 0, true, 'oneSetFewer', 1, 7]],
    [4, 'sick', [2, -15, true, 'halfSets', 1, 7]],
    [13, 'away', [1, 0, true, 'oneSetFewer', 1, 7]],
    [13, 'sick', [2, -15, true, 'halfSets', 1, 7]],
    [14, 'away', [2, -15, false, 'halfSets', 0.9, 7]],
    [27, 'away', [2, -15, false, 'halfSets', 0.9, 7]],
    [28, 'away', [3, -25, false, 'halfSets', 0.9, 14]],
    [28, 'sick', [3, -25, true, 'halfSets', 0.9, 14]],
  ] as const)('after %i days (%s)', (days, reason, expected) => {
    expect(steps(days, reason)).toEqual(expected);
  });

  const status = (
    breaks: TrainingBreak[],
    today: string,
    progress: Parameters<typeof trainingBreakStatus>[0]['progress'] = PROGRAM
  ) => trainingBreakStatus({ breaks, today, progress });

  it('goes from planned to off to choosing', () => {
    expect(status([off()], '2026-12-09')).toMatchObject({
      phase: 'planned',
      quiet: false,
    });
    for (const today of ['2026-12-10', '2026-12-16']) {
      expect(status([off()], today)).toMatchObject({
        phase: 'off',
        quiet: true,
        back_on: '2026-12-17',
      });
    }
    expect(status([off()], '2026-12-17')).toMatchObject({
      phase: 'choose',
      quiet: true,
      plan: { days: 7 },
    });
  });

  it('carries on by itself after three days, and asks nobody without a plan', () => {
    const short = off({ end_date: '2026-12-12' });
    expect(status([short], '2026-12-13').phase).toBe('none');
    expect(
      status([off()], '2026-12-17', { program: null, strengthDays: [] }).phase
    ).toBe('none');
  });

  it('asks after being sick whether the person feels better, and stays off until then', () => {
    const sick = off({ reason: 'sick', end_date: '2026-12-11' });
    expect(status([sick], '2026-12-14')).toMatchObject({
      phase: 'askBetter',
      quiet: true,
    });
    expect(pausesFromBreaks([sick], '2026-12-14')).toEqual([
      { start: '2026-12-10', end: '2026-12-14' },
    ]);
    const better = { ...sick, cleared_on: '2026-12-14' };
    expect(pausesFromBreaks([better], '2026-12-14')[0]?.end).toBe('2026-12-11');
    expect(status([better], '2026-12-14').phase).toBe('none');
  });

  it('asks again every three days when there is no end date', () => {
    const open = off({ end_date: null });
    expect(status([open], '2026-12-12').check_due).toBe(false);
    expect(status([open], '2026-12-13').check_due).toBe(true);
    const checked = { ...open, checked_on: '2026-12-13' };
    expect(status([checked], '2026-12-15').check_due).toBe(false);
    expect(status([checked], '2026-12-16').check_due).toBe(true);
  });

  it('stays quiet until the eased runs and the lighter sessions are done', () => {
    const eased = off({
      return_choice: 'ease',
      resolved_on: '2026-12-17',
      return_program_id: 'c25k',
      return_run_target: 5,
    });
    const at = (next: number, strengthDays: string[], today: string) =>
      status([eased], today, { program: { id: 'c25k', next }, strengthDays });
    expect(at(4, [], '2026-12-18')).toMatchObject({
      phase: 'returning',
      quiet: true,
      lift_ease: { kind: 'oneSetFewer', load_factor: 1, until: '2026-12-23' },
    });
    // The run is done but no lifting yet.
    expect(at(5, ['2026-12-08'], '2026-12-19').quiet).toBe(true);
    // Today's light session still counts as light until the day is over.
    expect(at(5, ['2026-12-19'], '2026-12-19').quiet).toBe(true);
    expect(at(5, ['2026-12-19'], '2026-12-20')).toMatchObject({
      phase: 'none',
      quiet: false,
      handled_on: '2026-12-17',
    });
    // It never lasts longer than three weeks.
    expect(at(4, [], addDays('2026-12-16', 21)).quiet).toBe(true);
    expect(at(4, [], addDays('2026-12-16', 22)).quiet).toBe(false);
  });

  it('is over at once when the person just carries on', () => {
    expect(
      status(
        [off({ return_choice: 'skip', resolved_on: '2026-12-17' })],
        '2026-12-17'
      )
    ).toMatchObject({ phase: 'none', quiet: false, handled_on: '2026-12-17' });
  });

  it('counts time off that ran into each other as one', () => {
    const sick = off({
      id: 'b0',
      reason: 'sick',
      start_date: '2026-12-01',
      end_date: '2026-12-09',
    });
    expect(status([sick, off()], '2026-12-17').plan).toMatchObject({
      days: 16,
      runs: { count: 2, percent: -15, easy_only: true },
    });
  });

  it('settles the older offer to ease after a gap', () => {
    expect(gapSettledDay({ time_off_quiet: true }, null, '2026-12-17')).toBe(
      '2026-12-17'
    );
    expect(
      gapSettledDay(
        { time_off_quiet: false, time_off_handled_on: '2026-12-17' },
        '2026-12-01',
        '2026-12-20'
      )
    ).toBe('2026-12-17');
    expect(gapSettledDay({}, null, '2026-12-20')).toBeNull();
  });
});

describe('easing the next runs', () => {
  const program = findProgram('beginner5k');
  const speed: ProgramWorkout = {
    week: 0,
    day: 0,
    plan: {
      style: 'fastEasy',
      steps: [
        { kind: 'warmup', seconds: 300 },
        {
          kind: 'work',
          seconds: 240,
          effort: 'tempo',
          pace: { minSecondsPerKm: 280, maxSecondsPerKm: 300 },
        },
        { kind: 'recovery', seconds: 120 },
        { kind: 'cooldown', seconds: 300 },
      ],
    },
  } as ProgramWorkout;

  it('drops hard stretches of exactly the next runs', () => {
    const result = easeForReturn(
      { workouts: [speed, speed, speed], next: 0 },
      { count: 1, percent: 0, easy_only: true }
    );
    expect(result?.workouts[0]?.plan.steps[1]).toEqual({
      kind: 'recovery',
      seconds: 240,
    });
    expect(result?.workouts.slice(1)).toEqual([speed, speed]);
  });

  it('shortens the running too after being sick', () => {
    const result = easeForReturn(
      { workouts: [speed, speed, speed], next: 0 },
      { count: 2, percent: -15, easy_only: true }
    );
    expect(result?.workouts.map((w) => w.plan.steps[1]?.seconds)).toEqual([
      205, 205, 240,
    ]);
  });

  it('never touches the race itself, and says nothing when nothing changes', () => {
    const state = { workouts: [speed, speed], next: 1 };
    expect(
      easeForReturn(
        state,
        { count: 2, percent: -15, easy_only: true },
        { endsWithRace: true }
      )
    ).toBeNull();
    expect(
      easeForReturn(
        { workouts: program!.workouts, next: 0 },
        { count: 1, percent: 0, easy_only: true }
      )
    ).toBeNull();
  });
});

describe('lighter lifting on the way back', () => {
  const sets = ['Warm-up', 'Working Set', 'Drop Set', 'Working Set', 'normal'];
  const kinds = (kind: 'oneSetFewer' | 'halfSets', list = sets) =>
    trimSetsForReturn(
      list.map((set_type) => ({ set_type })),
      kind
    ).map((s) => s.set_type);

  it('leaves out sets from the end and keeps at least one', () => {
    expect(kinds('oneSetFewer')).toEqual(sets.slice(0, 4));
    expect(kinds('halfSets')).toEqual(sets.slice(0, 4));
    expect(kinds('halfSets', ['normal'])).toEqual(['normal']);
  });

  it('never raises the weight, and lowers it only when the plan says so', () => {
    expect(
      withReturnEase(NO_ADAPTIVE_ADJUSTMENT, { load_factor: 0.9 })
    ).toMatchObject({ kind: 'reduce', loadFactor: 0.9, blockIncrease: true });
    expect(
      withReturnEase(NO_ADAPTIVE_ADJUSTMENT, { load_factor: 1 })
    ).toMatchObject({ kind: 'hold', loadFactor: 1, reason: 'time_off' });
    expect(withReturnEase(NO_ADAPTIVE_ADJUSTMENT, null)).toBe(
      NO_ADAPTIVE_ADJUSTMENT
    );
  });

  it('names the days whose sessions are not the new normal', () => {
    const eased = off({
      start_date: '2026-12-01',
      return_choice: 'ease',
    });
    expect(lightSessionWindows([eased])).toEqual([
      { start: '2026-12-17', end: '2026-12-23' },
    ]);
    expect(lightSessionWindows([{ ...eased, return_choice: 'skip' }])).toEqual(
      []
    );
  });
});

describe('streaks', () => {
  // Weeks start on Monday; December 7 to 13 is the week off.
  const days = ['2026-11-24', '2026-12-01', '2026-12-15'];
  const entries = days.map((entry_date) => ({ entry_date }));
  const build = (pauses?: { start: string; end: string | null }[]) =>
    buildTrainingConsistency(entries, '2026-12-17', 6, 1, pauses);

  it('are frozen, not extended, by a week off, and say so', () => {
    expect(build().weeklyStreak).toEqual({ current: 1, longest: 2 });
    const marked = build([{ start: '2026-12-07', end: '2026-12-13' }]);
    expect(marked.weeklyStreak).toEqual({
      current: 3,
      longest: 3,
      currentWeeksOff: 1,
      longestWeeksOff: 1,
    });
    expect(marked.weeks[4]).toEqual({
      weekStart: '2026-12-07',
      workoutDays: 0,
      off: true,
    });
  });

  it('are not kept by a few days off, nor changed by a week trained anyway', () => {
    expect(
      build([{ start: '2026-12-07', end: '2026-12-09' }]).weeklyStreak.current
    ).toBe(1);
    const trained = build([{ start: '2026-11-30', end: '2026-12-13' }]);
    expect(trained.weeks[3]).toEqual({
      weekStart: '2026-11-30',
      workoutDays: 1,
    });
  });

  it('of logged days skip the days off', () => {
    const logged = ['2026-12-16', '2026-12-13', '2026-12-12'];
    const pause = [{ start: '2026-12-14', end: '2026-12-15' }];
    expect(loggingStreakWithTimeOff(logged, '2026-12-17', pause)).toEqual({
      days: 3,
      daysOff: 2,
    });
    expect(loggingStreakWithTimeOff(logged, '2026-12-17', [])).toEqual({
      days: 1,
      daysOff: 0,
    });
  });

  it('of the best run skip the days off too', () => {
    const logged = ['2026-12-16', '2026-12-13', '2026-12-12'];
    const pause = [{ start: '2026-12-14', end: '2026-12-15' }];
    expect(longestLoggingStreak(logged, '2026-12-17', pause)).toBe(3);
    expect(longestLoggingStreak(logged, '2026-12-17', [])).toBe(2);
    // A gap that is only partly days off still ends the run.
    const partly = [{ start: '2026-12-14', end: '2026-12-14' }];
    expect(longestLoggingStreak(logged, '2026-12-17', partly)).toBe(2);
  });
});

describe('the training calendar', () => {
  const slot = (day: string): PlanSlot => ({
    id: `s-${day}`,
    day,
    source: 'runProgram',
    sport: 'running',
    label: 'Run',
    programId: 'c25k',
    workoutNumber: 1,
    plannedMinutes: null,
    linkKeys: [],
  });
  const run = {
    id: 'e1',
    day: '2026-12-14',
    name: 'Run',
    sport: 'running' as const,
    durationMinutes: 20,
    distanceKm: 3,
    avgHeartRate: null,
    linkKey: null,
  };

  it('marks nothing missed on a day off, and counts a run done anyway', () => {
    const slots = ['2026-12-09', '2026-12-11', '2026-12-14'].map(slot);
    const { planned, completed } = matchPlan(
      slots,
      [run],
      '2026-12-15',
      undefined,
      [{ start: '2026-12-10', end: '2026-12-16' }]
    );
    expect(planned.map((p) => [p.day, p.status])).toEqual([
      ['2026-12-09', 'missed'],
      ['2026-12-14', 'done'],
    ]);
    expect(completed).toHaveLength(1);
  });
});

describe('asking whether this is a break', () => {
  const regular = [0, 2, 4, 7, 9, 11].map((n) => addDays('2026-12-01', n));
  const ask = (today: string, dismissedFor: string | null = null) =>
    quietSpellToAskAbout({ trainingDays: regular, today, dismissedFor });

  it('asks once after five quiet days, only someone who trains regularly', () => {
    expect(ask('2026-12-16')).toBeNull();
    expect(ask('2026-12-17')).toBe('2026-12-12');
    expect(ask('2026-12-17', '2026-12-12')).toBeNull();
    expect(ask('2026-12-26')).toBeNull();
    expect(
      quietSpellToAskAbout({
        trainingDays: regular.slice(0, 5),
        today: '2026-12-15',
        dismissedFor: null,
      })
    ).toBeNull();
  });
});
