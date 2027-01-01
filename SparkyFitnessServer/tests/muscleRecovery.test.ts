import { describe, expect, it } from 'vitest';
import {
  CANONICAL_MUSCLES,
  computeMuscleRecovery,
  muscleRecoveryList,
  percentMaxFloors,
  recoveryLabel,
  remainingDose,
  runRecoveryDose,
  setEffortFactor,
  type CanonicalMuscle,
  type RecoveryEntry,
  type RecoverySet,
} from '@workspace/shared';

const TZ = 'America/New_York';
const DAY = '2026-12-20';
/** 10:00 in New York on DAY. */
const DONE = Date.parse('2026-12-20T15:00:00Z');
const HOUR = 3_600_000;

function sets(count: number, extra: Partial<RecoverySet> = {}): RecoverySet[] {
  return Array.from({ length: count }, () => ({
    set_type: 'Working Set',
    reps: 8,
    ...extra,
  }));
}

function lift(overrides: Partial<RecoveryEntry> = {}): RecoveryEntry {
  return {
    entry_date: DAY,
    entry_time: '10:00:00',
    exercise_name: 'Squat',
    category: 'strength',
    sport: 'strength',
    source: 'Manual',
    exercise_primary_muscles: '["quadriceps"]',
    exercise_secondary_muscles: '[]',
    durationMinutes: 30,
    avgHeartRate: null,
    sets: sets(6),
    ...overrides,
  };
}

function run(overrides: Partial<RecoveryEntry> = {}): RecoveryEntry {
  return lift({
    exercise_name: 'Running',
    category: 'cardio',
    sport: 'running',
    exercise_primary_muscles: '["quadriceps"]',
    durationMinutes: 60,
    sets: [],
    ...overrides,
  });
}

function recover(entries: RecoveryEntry[], hours: number, timezone = TZ) {
  const result = computeMuscleRecovery(entries, {
    now: new Date(DONE + hours * HOUR),
    timezone,
    zoneFloors: percentMaxFloors(190),
  });
  return {
    ...result,
    of: (muscle: CanonicalMuscle) =>
      result.muscles.find((row) => row.muscle === muscle)!,
  };
}

describe('how long a dose lasts', () => {
  const bench = { exercise_primary_muscles: '["chest"]' };
  it.each([
    ['6 hard leg sets', lift(), 'quadriceps', 24, 62.1],
    ['10 hard leg sets', lift({ sets: sets(10) }), 'quadriceps', 41.6, 79.8],
    ['6 hard upper-body sets', lift(bench), 'chest', 18, 46.6],
    ['a 60 min run at a moderate effort', run(), 'quadriceps', 0, 38.1],
  ] as const)('%s', (_name, entry, muscle, tiredUntil, freshAfter) => {
    expect(recover([entry], tiredUntil).of(muscle).label).toBe('tired');
    expect(recover([entry], tiredUntil + 0.5).of(muscle).label).toBe(
      'recovering'
    );
    expect(recover([entry], freshAfter - 0.5).of(muscle).label).toBe(
      'recovering'
    );
    expect(recover([entry], freshAfter).of(muscle).label).toBe('fresh');
  });

  it('puts the edges in the more tired label', () => {
    expect(recoveryLabel(3)).toBe('tired');
    expect(recoveryLabel(2.999)).toBe('recovering');
    expect(recoveryLabel(1)).toBe('recovering');
    expect(recoveryLabel(0.999)).toBe('fresh');
  });

  it('caps one run and never lets hours go below zero', () => {
    expect(runRecoveryDose(10_000)).toBe(8);
    expect(runRecoveryDose(0)).toBe(0);
    expect(remainingDose(4, -10, 'chest')).toBe(4);
    expect(recover([lift()], -5).of('quadriceps').label).toBe('tired');
  });

  it('ignores work from more than 7 days ago', () => {
    const row = recover([lift({ sets: sets(500) })], 7 * 24 + 1).of(
      'quadriceps'
    );
    expect(row).toMatchObject({ label: 'fresh', last_trained_date: null });
  });
});

describe('effort and muscle share', () => {
  it('weighs a set by RPE, with reps in reserve first', () => {
    expect(setEffortFactor({ rpe: 7 })).toBe(0.8);
    expect(setEffortFactor({ rpe: 7.5 })).toBe(1);
    expect(setEffortFactor({ rpe: 8.5 })).toBe(1);
    expect(setEffortFactor({ rpe: 9 })).toBe(1.2);
    expect(setEffortFactor({})).toBe(1);
    expect(setEffortFactor({ rpe: 6, rir: 0 })).toBe(1.2);
  });

  it('counts a secondary muscle at half, and warm-ups not at all', () => {
    const entry = lift({
      exercise_secondary_muscles: '["Glutes", "quads"]',
      sets: [...sets(4), ...sets(9, { set_type: 'Warmup' })],
    });
    const result = recover([entry], 0);
    expect(result.of('quadriceps').label).toBe('tired');
    // 4 x 0.5 = 2
    expect(result.of('glutes').label).toBe('recovering');
  });
});

describe('when the work happened', () => {
  it('uses the time each set was checked off before the entry time', () => {
    const late = sets(6, { completed_at: '2026-12-21T01:00:00Z' });
    // 24 h after 10:00, but only 14 h after the sets.
    const row = recover([lift({ sets: late })], 30).of('quadriceps');
    expect(row.label).toBe('tired');
  });

  it('does not take a late tick on an old workout as fresh work', () => {
    const backfilled = sets(6, { completed_at: '2026-12-24T15:00:00Z' });
    const row = recover([lift({ sets: backfilled })], 96).of('quadriceps');
    expect(row.label).toBe('fresh');
  });

  it('falls back to noon in the profile timezone', () => {
    const entry = lift({ entry_time: null });
    // Noon in New York is 2 h after DONE; in Tokyo it was 12 h before.
    expect(recover([entry], 25).of('quadriceps').label).toBe('tired');
    expect(recover([entry], 25, 'Asia/Tokyo').of('quadriceps').label).toBe(
      'recovering'
    );
  });

  it('reads the entry time in the zone it was recorded in', () => {
    const entry = lift({ record_timezone: 'America/Los_Angeles' });
    expect(recover([entry], 26).of('quadriceps').label).toBe('tired');
  });

  it('leaves out unchecked sets of a live workout', () => {
    const half = lift({
      sets: [
        ...sets(2, { completed_at: '2026-12-20T15:00:00Z' }),
        ...sets(6, { completed_at: null }),
      ],
    });
    expect(recover([half], 0).of('quadriceps').label).toBe('recovering');
    const notStarted = lift({ sessionHasCompletedSets: true });
    expect(recover([notStarted], 0).of('quadriceps').label).toBe('fresh');
  });
});

describe('causes and unknown muscles', () => {
  it('names running or lifting, whichever left more', () => {
    const result = recover(
      [run({ durationMinutes: 90 }), lift({ sets: sets(2) })],
      0
    );
    expect(result.of('quadriceps')).toEqual({
      muscle: 'quadriceps',
      label: 'tired',
      last_trained_date: DAY,
      cause: 'running',
    });
    expect(recover([lift(), run()], 0).of('quadriceps').cause).toBe('lifting');
  });

  it('only counts a run once, not also as sets', () => {
    const result = recover([run({ durationMinutes: 20, sets: sets(9) })], 0);
    expect(result.of('quadriceps')).toMatchObject({
      label: 'recovering',
      cause: 'running',
    });
  });

  it('keeps a lift with a running word in its name as a lift', () => {
    const row = recover([lift({ sport: 'running' })], 0).of('quadriceps');
    expect(row.cause).toBe('lifting');
  });

  it('lists every known muscle, fresh without recent work', () => {
    const result = recover([], 0);
    expect(result.muscles.map((row) => row.muscle)).toEqual([
      ...CANONICAL_MUSCLES,
    ]);
    expect(result.muscles.every((row) => row.label === 'fresh')).toBe(true);
    expect(result.of('neck')).toMatchObject({
      cause: null,
      last_trained_date: null,
    });
  });

  it('names exercises it cannot read instead of calling them fresh', () => {
    const odd = lift({
      exercise_name: 'Sled thing',
      exercise_primary_muscles: '["Everything"]',
    });
    const watchSummary = lift({
      exercise_name: 'Strength Training',
      exercise_primary_muscles: null,
      sets: [],
    });
    const result = recover([odd, odd, watchSummary], 0);
    expect(result.unknown_exercises).toEqual(['Sled thing']);
  });
});

describe('copies of one workout', () => {
  it('counts a linked run once, using the fuller copy', () => {
    const copies = [
      run({
        source: 'garmin',
        calorie_link_id: 'a',
        calorie_link_role: 'primary',
        durationMinutes: 30,
      }),
      run({
        source: 'garmin',
        calorie_link_id: 'a',
        calorie_link_role: 'secondary',
        durationMinutes: 32,
      }),
    ];
    expect(recover(copies, 0).of('calves').label).toBe('recovering');
    const separate = copies.map((copy) => ({ ...copy, calorie_link_id: null }));
    expect(recover(separate, 0).of('calves').label).toBe('tired');
  });

  it('adds up the exercises on one side, not both sides', () => {
    const logged = { source: 'Sparky', calorie_link_id: 'b', sets: sets(1) };
    const synced = { source: 'garmin', calorie_link_id: 'b', sets: sets(1) };
    const entries = [lift(logged), lift(logged), lift(synced), lift(synced)];
    expect(recover(entries, 0).of('quadriceps').label).toBe('recovering');
  });
});

describe('the recovery list', () => {
  const recovery = computeMuscleRecovery([lift(), run({ sets: [] })], {
    now: new Date(DONE),
    timezone: TZ,
    zoneFloors: percentMaxFloors(190),
  });

  it('joins spellings, keeps the newest date and puts tired muscles first', () => {
    const rows = muscleRecoveryList(
      { Chest: '2026-12-19', Quads: '2026-12-01', Everything: '2026-12-20' },
      recovery
    );
    expect(rows.slice(0, 4).map((row) => row.label)).toEqual([
      'tired',
      'tired',
      'tired',
      'tired',
    ]);
    expect(rows.find((row) => row.muscle === 'quadriceps')).toMatchObject({
      lastDate: DAY,
      cause: 'lifting',
    });
    expect(rows.slice(4)).toEqual([
      { muscle: 'chest', label: 'fresh', cause: null, lastDate: '2026-12-19' },
      { muscle: 'Everything', label: null, cause: null, lastDate: DAY },
    ]);
  });

  it('is the plain last-trained list without labels', () => {
    expect(
      muscleRecoveryList({ Chest: '2026-12-19', Quads: '2026-12-20' }, null)
    ).toEqual([
      { muscle: 'Quads', label: null, cause: null, lastDate: '2026-12-20' },
      { muscle: 'Chest', label: null, cause: null, lastDate: '2026-12-19' },
    ]);
  });
});

describe('what counts as lifting', () => {
  it('leaves stretching and other timed work out of the lifting dose', () => {
    const stretch = lift({
      exercise_name: 'Hamstring stretch',
      category: 'stretching',
      exercise_primary_muscles: '["hamstrings"]',
      sets: sets(4, { reps: null, duration: 30 }),
    });
    const result = recover([stretch], 0);
    expect(result.of('hamstrings')).toMatchObject({
      label: 'fresh',
      cause: null,
    });
    expect(result.unknown_exercises).toEqual([]);
  });

  it('still counts a timed hold in a strength category', () => {
    const plank = lift({
      exercise_name: 'Plank',
      category: 'strength',
      exercise_primary_muscles: '["abdominals"]',
      sets: sets(6, { reps: null, duration: 60 }),
    });
    expect(recover([plank], 0).of('abdominals').label).not.toBe('fresh');
  });
});
