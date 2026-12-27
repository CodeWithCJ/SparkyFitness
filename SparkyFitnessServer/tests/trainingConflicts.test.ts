import { describe, expect, it } from 'vitest';
import {
  conflictRange,
  detectTrainingConflicts,
  isHardRunPlan,
  plannedLegSets,
  type IntervalPlan,
  type PlanSlot,
} from '@workspace/shared';

// 2026-10-12 is a Monday.
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}`;
const run = (n: number, minutes: number, hard = false): PlanSlot => ({
  id: `run-${n}`,
  day: day(n),
  source: 'runProgram',
  sport: 'running',
  label: null,
  programId: 'fiveToTenK',
  workoutNumber: 1,
  plannedMinutes: minutes,
  linkKeys: [],
  demanding: hard,
});
const lift = (n: number, heavyLegs = true): PlanSlot => ({
  ...run(n, 45, heavyLegs),
  id: `lift-${n}`,
  source: 'workoutPlan',
  sport: 'strength',
  programId: null,
  workoutNumber: null,
});
const detect = (
  slots: PlanSlot[],
  today = day(1),
  planned: {
    id: string;
    status: 'done' | 'partial' | 'missed' | 'upcoming';
  }[] = []
) => detectTrainingConflicts(slots, { today, firstDayOfWeek: 1, planned });
const kinds = (...args: Parameters<typeof detect>) =>
  detect(...args).map((c) => c.kind);

describe('plannedLegSets', () => {
  const exercise = (
    primary: string[],
    secondary: string[],
    sets: (string | null)[]
  ) => ({
    primary_muscles: primary,
    secondary_muscles: secondary,
    set_types: sets,
  });
  it('counts a prime mover fully, an assisting muscle half, and each set once', () => {
    expect(
      plannedLegSets([
        exercise(['quadriceps', 'glutes'], ['hamstrings'], [null, null, null]),
        exercise(['lower back'], ['hamstrings'], [null, null]),
        exercise(['chest'], ['triceps'], [null, null, null]),
      ])
    ).toBe(4);
  });
  it('leaves out warm-ups and exercises with no muscles', () => {
    expect(
      plannedLegSets([
        exercise(['quadriceps'], [], ['warmup', null]),
        { primary_muscles: null, secondary_muscles: null, set_types: [null] },
      ])
    ).toBe(1);
  });
});

describe('isHardRunPlan', () => {
  const plan = (step: object, style = 'runWalk') =>
    ({
      style,
      steps: [{ kind: 'work', seconds: 60, ...step }],
    }) as IntervalPlan;
  it('is hard with tempo, marathon pace, hills or fast repeats', () => {
    for (const effort of ['tempo', 'marathon', 'hill']) {
      expect(isHardRunPlan(plan({ effort }))).toBe(true);
    }
    expect(isHardRunPlan(plan({}, 'fastEasy'))).toBe(true);
  });
  it('is not hard for a run/walk plan', () => {
    expect(isHardRunPlan(plan({}))).toBe(false);
  });
});

describe('detectTrainingConflicts', () => {
  it('warns about heavy legs the day before the long run', () => {
    const slots = [run(13, 30), run(15, 30), lift(16), run(17, 75)];
    expect(detect(slots)).toEqual([
      {
        kind: 'legsBeforeLongRun',
        level: 'warning',
        day: day(16),
        days: [day(16), day(17)],
        itemIds: ['lift-16', 'run-17'],
      },
    ]);
  });
  it('warns about heavy legs on the long run day while both are to come', () => {
    const slots = [run(13, 30), lift(17), run(17, 75)];
    expect(detect(slots)).toEqual([
      {
        kind: 'legsOnLongRun',
        level: 'warning',
        day: day(17),
        days: [day(17)],
        itemIds: ['lift-17', 'run-17'],
      },
    ]);
    expect(kinds([lift(17, false), run(17, 75)])).toEqual([]);
    for (const id of ['lift-17', 'run-17']) {
      expect(kinds(slots, day(17), [{ id, status: 'done' }])).toEqual([]);
    }
  });
  it('needs a long run that is long and clearly longer than the others', () => {
    expect(kinds([lift(16), run(17, 60)])).toEqual(['legsBeforeLongRun']);
    expect(kinds([lift(16), run(17, 59)])).toEqual([]);
    expect(kinds([run(13, 60), lift(16), run(17, 75)])).toEqual([
      'legsBeforeLongRun',
    ]);
    expect(kinds([run(13, 60), lift(16), run(17, 74)])).toEqual([]);
  });
  it('ignores a light lifting day, a same-day pair and a day between', () => {
    expect(kinds([lift(16, false), run(17, 75)])).toEqual([]);
    expect(kinds([lift(17), run(17, 40, true)])).toEqual([]);
    expect(kinds([lift(15), run(17, 75)])).toEqual([]);
  });
  it('points out heavy legs up to two days before a hard run', () => {
    expect(kinds([lift(13), run(14, 40, true)])).toEqual(['legsBeforeHardRun']);
    expect(kinds([lift(13), run(15, 40, true)])).toEqual(['legsBeforeHardRun']);
    expect(kinds([lift(13), run(16, 40, true)])).toEqual([]);
  });
  it('gives one leg day only the stronger of the two', () => {
    expect(
      detect([lift(13), run(14, 75), run(15, 40, true)]).filter((c) =>
        c.kind.startsWith('legs')
      )
    ).toHaveLength(1);
  });
  it('sees a clash across the end of the week', () => {
    expect(kinds([lift(18), run(19, 75)])).toEqual(['legsBeforeLongRun']);
  });
  it('points out three demanding days in a row, not two', () => {
    expect(kinds([lift(12), lift(13)])).toEqual([]);
    expect(detect([lift(12), lift(13), lift(14)])).toMatchObject([
      { kind: 'demandingDays', days: [day(12), day(13), day(14)] },
    ]);
    expect(kinds([lift(12), lift(13), lift(15)])).toEqual([]);
  });
  it('reports a long streak the same whichever weeks are loaded', () => {
    const streak = [12, 13, 14, 15, 16, 17, 18, 19, 20].map((n) => lift(n));
    const days = (slots: PlanSlot[]) =>
      detect(slots)
        .filter((c) => c.kind === 'demandingDays')
        .map((c) => [c.day, c.days]);
    // A week at a time: Wed-Sun of the first week, Mon-Tue of the next.
    const whole = days(streak);
    expect(whole).toEqual([
      [day(18), [12, 13, 14, 15, 16, 17, 18].map(day)],
      [day(20), [17, 18, 19, 20].map(day)],
    ]);
    // Loading only the first week leaves the first week's tip as it was.
    expect(days(streak.slice(0, 7))).toEqual([whole[0]]);
  });
  it('keeps a long run that is also a hard run in the hard-run rule', () => {
    expect(kinds([lift(12), run(14, 75, true)])).toEqual(['legsBeforeHardRun']);
  });
  it('points out a calendar week with no rest day, walks aside', () => {
    const week = [12, 13, 14, 15, 16, 17, 18].map((n) => lift(n, false));
    expect(kinds(week)).toEqual(['noRestDay']);
    expect(kinds(week.slice(1))).toEqual([]);
    const walk = { ...run(18, 30), sport: 'walking' as const };
    expect(kinds([...week.slice(0, 6), walk])).toEqual([]);
  });
  it('says nothing once it is too late to change', () => {
    const slots = [lift(16), run(17, 75)];
    expect(kinds(slots, day(18))).toEqual([]);
    expect(
      kinds(slots, day(16), [{ id: 'lift-16', status: 'missed' }])
    ).toEqual([]);
    expect(
      kinds(slots, day(17), [
        { id: 'lift-16', status: 'done' },
        { id: 'run-17', status: 'done' },
      ])
    ).toEqual([]);
    // Legs are done, the run is still to come.
    expect(kinds(slots, day(17), [{ id: 'lift-16', status: 'done' }])).toEqual([
      'legsBeforeLongRun',
    ]);
  });
});

it('reads whole weeks around the range', () => {
  expect(conflictRange(day(14), day(14), 1)).toEqual({
    start: day(10),
    end: day(18),
  });
  expect(conflictRange(day(13), day(17), 1)).toEqual({
    start: day(3),
    end: day(25),
  });
});
