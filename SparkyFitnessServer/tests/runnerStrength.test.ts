import { describe, expect, it } from 'vitest';
import {
  applyTrainerOptions,
  evaluateProgression,
  placeRunnerStrength,
  recommendWorkoutSplits,
  runnerPhaseDays,
  runnerPhaseOn,
  runnerPhaseSessions,
  runnerStrengthPhases,
  runnerWeekOf,
  trainerDaysPerWeek,
  WORKOUT_SPLIT_VENUES,
  WORKOUT_SPLITS,
  type PlanSlot,
  type WorkoutSplit,
} from '@workspace/shared';

const RUNNER_SPLITS = WORKOUT_SPLITS.filter((s) => s.goal === 'running');
const gym = RUNNER_SPLITS.find((s) => s.venue === 'gym') as WorkoutSplit;
const NO_RUNS = { easy: [], hard: [], long: [] };

const run = (
  day: string,
  minutes: number,
  demanding = false,
  sport: PlanSlot['sport'] = 'running'
): PlanSlot => ({
  id: `runProgram:${day}`,
  day,
  source: 'runProgram',
  sport,
  label: null,
  programId: 'p',
  workoutNumber: 1,
  plannedMinutes: minutes,
  linkKeys: [],
  demanding,
});

describe('the finder', () => {
  it.each(WORKOUT_SPLIT_VENUES)('offers it for running, %s', (venue) => {
    const recs = recommendWorkoutSplits({
      goal: 'running',
      level: 'intermediate',
      daysPerWeek: 2,
      venue,
    });
    expect(recs[0]).toMatchObject({
      daysDifference: 0,
      matchesGoal: true,
      matchesLevel: true,
    });
    expect(recs[0].split.venue).toBe(venue);
    expect(recs.every((r) => r.split.goal === 'running')).toBe(true);
  });

  it('never offers it for muscle or strength', () => {
    for (const goal of ['muscle', 'strength'] as const) {
      for (const venue of WORKOUT_SPLIT_VENUES) {
        for (const daysPerWeek of [2, 3, 4, 5, 6]) {
          const recs = recommendWorkoutSplits(
            { goal, level: 'beginner', daysPerWeek, venue },
            50
          );
          expect(recs.some((r) => r.split.goal === 'running')).toBe(false);
        }
      }
    }
  });

  it('asks for two days for running only', () => {
    expect(trainerDaysPerWeek('running')).toEqual([2]);
    expect(trainerDaysPerWeek('muscle')).toEqual([3, 4, 5, 6]);
    expect(trainerDaysPerWeek('strength')).toEqual([3, 4, 5, 6]);
  });

  it('leaves the sessions as written whatever the length and focus', () => {
    expect(
      applyTrainerOptions(gym, {
        venue: 'gym',
        sessionMinutes: 80,
        focus: 'legs',
      })
    ).toEqual(gym);
  });
});

describe('runnerWeekOf', () => {

  it('sorts the weekdays by their run', () => {
    // 2027-01-05 is a Tuesday.
    const slots = [
      run('2027-01-05', 40, true),
      run('2027-01-07', 30),
      run('2027-01-10', 90),
      run('2027-01-09', 60, false, 'walking'),
    ];
    expect(runnerWeekOf(slots, 1)).toEqual({ easy: [4], hard: [2], long: [0] });
  });

  it('treats the longest run as the long one while all runs are short', () => {
    const slots = [
      run('2027-01-05', 20),
      run('2027-01-07', 20),
      run('2027-01-10', 35),
    ];
    expect(runnerWeekOf(slots, 1).long).toEqual([0]);
  });

  it('has no long run when every run is as long', () => {
    const slots = [run('2027-01-05', 20), run('2027-01-07', 20)];
    expect(runnerWeekOf(slots, 1)).toEqual({
      easy: [2, 4],
      hard: [],
      long: [],
    });
  });
});

describe('placeRunnerStrength', () => {
  it('keeps off the day before the long run', () => {
    const week = { hard: [2], easy: [4], long: [0] };
    expect(placeRunnerStrength(week)).toEqual([2, 4]);
  });

  it('never lands on or before a long run, or before a hard run', () => {
    for (let long = 0; long < 7; long += 1) {
      for (let hard = 0; hard < 7; hard += 1) {
        if (hard === long) continue;
        const days = placeRunnerStrength({
          long: [long],
          hard: [hard],
          easy: [],
        });
        expect(days.length).toBeGreaterThan(0);
        expect(days).not.toContain(long);
        expect(days).not.toContain((long + 6) % 7);
        expect(days).not.toContain((hard + 6) % 7);
        if (days.length === 2) {
          const gap = Math.abs(days[0] - days[1]);
          expect(Math.min(gap, 7 - gap)).toBeGreaterThan(1);
        }
      }
    }
  });

  it('offers one session when two do not fit', () => {
    // Long runs on Sunday, Tuesday and Thursday leave only Friday.
    const week = { long: [0, 2, 4], hard: [], easy: [] };
    expect(placeRunnerStrength(week)).toEqual([5]);
  });

  it('uses two spaced days without a run program', () => {
    expect(placeRunnerStrength(NO_RUNS)).toEqual([1, 4]);
  });
});

describe('runnerStrengthPhases', () => {
  it('has three lighter weeks, then the full program', () => {
    expect(runnerStrengthPhases('2027-01-04', null).phases).toEqual([
      { kind: 'learn', start: '2027-01-04', end: '2027-01-24' },
      { kind: 'build', start: '2027-01-25', end: null },
    ]);
  });

  it('eases off from three weeks out and stops for race week', () => {
    const { phases } = runnerStrengthPhases('2027-01-04', '2027-04-18');
    // 18 days to the race: one session a week with about half the sets.
    const now = runnerPhaseOn(phases, '2027-03-31');
    expect(now?.kind).toBe('taper');
    expect(
      runnerPhaseDays('taper', [2, 4], { hard: [2], easy: [4], long: [0] })
    ).toEqual([2]);
    const sets = (kind: 'build' | 'taper') =>
      runnerPhaseSessions(gym, kind, phases, true).map((s) =>
        s.exercises.reduce((sum, e) => sum + e.sets, 0)
      );
    expect(sets('build')).toEqual([13, 12]);
    expect(sets('taper')).toEqual([6, 6]);
    // The last day before race week, then none up to the race.
    expect(runnerPhaseOn(phases, '2027-04-11')?.kind).toBe('taper');
    expect(runnerPhaseOn(phases, '2027-04-12')).toBeNull();
    expect(runnerPhaseOn(phases, '2027-04-18')).toBeNull();
  });

  it.each([0, 1, 6, 7, 18, 21])(
    'starts after a race %i days away',
    (daysAway) => {
      const day = (n: number) =>
        new Date(Date.UTC(2027, 0, 4 + n)).toISOString().slice(0, 10);
      const result = runnerStrengthPhases(day(0), day(daysAway));
      expect(result.afterRace).toBe(true);
      expect(result.start).toBe(day(daysAway + 8));
      expect(result.phases.map((p) => p.kind)).toEqual(['learn', 'build']);
    }
  );

  it('stays with the easy sets when no session falls in the build phase', () => {
    // The build phase is Monday 25 January alone: no Tuesday or Thursday in it.
    const { phases } = runnerStrengthPhases('2027-01-04', '2027-02-16');
    expect(phases.map((p) => p.kind)).toEqual(['learn', 'build', 'taper']);
    expect(runnerPhaseSessions(gym, 'taper', phases, true, [2, 4])).toEqual(
      runnerPhaseSessions(gym, 'taper', phases.slice(0, 1), true)
    );
    // With a day in it, the build phase counts as it did before.
    expect(runnerPhaseSessions(gym, 'taper', phases, true, [1, 4])).toEqual(
      runnerPhaseSessions(gym, 'taper', phases, true)
    );
  });

  it('never goes heavy when the race ends the first weeks early', () => {
    const { phases } = runnerStrengthPhases('2027-01-04', '2027-02-05');
    expect(phases.map((p) => p.kind)).toEqual(['learn', 'taper']);
    const [first] = runnerPhaseSessions(gym, 'taper', phases, true);
    expect(first.exercises.map((e) => [e.sets, e.reps])).toEqual([
      [2, 8],
      [1, 8],
      [1, 8],
      [1, 8],
    ]);
  });

  it('ignores a race that is over', () => {
    expect(
      runnerStrengthPhases('2027-01-04', '2027-01-03').phases
    ).toHaveLength(2);
  });
});

describe('the sessions of each phase', () => {
  const { phases } = runnerStrengthPhases('2027-01-04', null);

  it.each(RUNNER_SPLITS.map((s) => [s.id, s] as const))(
    '%s starts with easy sets of 8 that add no weight',
    (_id, split) => {
      const sessions = runnerPhaseSessions(split, 'learn', phases, true);
      for (const exercise of sessions.flatMap((s) => s.exercises)) {
        expect(exercise.progressionMode).toBe('manual');
        expect(exercise.incrementKg).toBe(0);
        if (exercise.durationSeconds === undefined) {
          expect(exercise.reps).toBe(8);
        }
      }
    }
  );

  it('leaves jumps out for a beginner until week 4', () => {
    const jumps = (kind: 'learn' | 'build', newToLifting: boolean) =>
      runnerPhaseSessions(gym, kind, phases, newToLifting)
        .flatMap((s) => s.exercises)
        .filter((e) => e.jump)
        .map((e) => e.sets * (e.reps ?? 0));
    expect(jumps('learn', true)).toEqual([]);
    expect(jumps('learn', false)).toEqual([20]);
    expect(jumps('build', true)).toEqual([30]);
  });

  it('never suggests a weight for the jumps', () => {
    for (const split of RUNNER_SPLITS) {
      const jumps = split.sessions
        .flatMap((s) => s.exercises)
        .filter((e) => e.jump);
      expect(jumps).toHaveLength(1);
      const [jump] = jumps;
      const result = evaluateProgression(
        {
          progressionMode: jump.progressionMode,
          incrementType: 'weight',
          incrementValue: jump.incrementKg,
          targetSets: jump.sets,
        },
        {
          baseWeight: 0,
          sets: [1, 2, 3].map((setNumber) => ({
            setNumber,
            reps: 30,
            weight: 0,
          })),
        }
      );
      expect(result.suggestedWeight).toBe(0);
    }
  });
});
