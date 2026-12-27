import { describe, expect, it } from 'vitest';
import {
  CANONICAL_MUSCLES,
  adjustSession,
  applySessionAdjustment,
  correctionsForDay,
  planSessionAdjustment,
  undoSessionAdjustment,
  withRecoveryCorrections,
  type AdjustableExercise,
  type AdjustmentCandidate,
  type MuscleRecoveryLabel,
  type MuscleRecoveryResponse,
} from '@workspace/shared';

type Tired = Partial<
  Record<(typeof CANONICAL_MUSCLES)[number], MuscleRecoveryLabel>
>;

function recovery(labels: Tired = {}): Pick<MuscleRecoveryResponse, 'muscles'> {
  return {
    muscles: CANONICAL_MUSCLES.map((muscle) => {
      const label = labels[muscle] ?? 'fresh';
      return {
        muscle,
        label,
        last_trained_date: null,
        cause: label === 'fresh' ? null : ('running' as const),
      };
    }),
  };
}

function lift(
  name: string,
  muscle: string,
  overrides: Partial<AdjustableExercise> & { count?: number } = {}
): AdjustableExercise {
  const { count = 3, ...rest } = overrides;
  return {
    exercise_id: name,
    exercise_name: name,
    primary_muscles: [muscle],
    equipment: ['barbell'],
    modality: 'reps_weight',
    progression_mode: 'rep_goal',
    sets: Array.from({ length: count }, () => ({ set_type: 'normal' })),
    ...rest,
  };
}

const candidate = (
  exercise: AdjustableExercise,
  source: 'plan' | 'history' = 'history'
): AdjustmentCandidate<string> => ({
  source,
  exercise,
  replacement: exercise.exercise_id,
});

const DAY = [
  lift('bench', 'chest'),
  lift('row', 'middle back'),
  lift('calf raise', 'calves'),
  lift('curl', 'biceps'),
  lift('pushdown', 'triceps'),
];

const plan = (
  overrides: Partial<Parameters<typeof planSessionAdjustment<string>>[0]> = {}
) =>
  planSessionAdjustment<string>({
    exercises: DAY,
    candidates: [],
    recovery: recovery(),
    weeklySets: {},
    ...overrides,
  });

const summary = (result: ReturnType<typeof plan>) =>
  result.changes.map((c) => [c.position, c.kind, c.reason, c.replacement]);

describe('planSessionAdjustment', () => {
  it('suggests nothing when nothing is tired', () => {
    expect(plan().changes).toEqual([]);
    expect(
      plan({ recovery: recovery({ calves: 'recovering' }) }).changes
    ).toEqual([]);
  });

  it('skips a tired exercise when nothing can replace it, and says why', () => {
    expect(plan({ recovery: recovery({ calves: 'tired' }) }).changes).toEqual([
      expect.objectContaining({
        position: 2,
        kind: 'skip',
        reason: 'muscle_tired',
        muscle: 'calves',
        cause: 'running',
        replacement: null,
      }),
    ]);
  });

  it('prefers the plan, then the muscle furthest below its weekly sets', () => {
    const tired = recovery({ calves: 'tired' });
    const shrug = candidate(lift('shrug', 'traps'));
    const wrist = candidate(lift('wrist curl', 'forearms'));
    expect(
      summary(
        plan({
          recovery: tired,
          candidates: [shrug, wrist],
          weeklySets: { traps: 8, forearms: 2 },
        })
      )
    ).toEqual([[2, 'replace', 'muscle_tired', 'wrist curl']]);
    expect(
      summary(
        plan({
          recovery: tired,
          candidates: [wrist, candidate(lift('press', 'shoulders'), 'plan')],
          weeklySets: { shoulders: 30 },
        })
      )
    ).toEqual([[2, 'replace', 'muscle_tired', 'press']]);
  });

  it.each([
    ['a muscle that is not fresh', lift('x', 'glutes')],
    [
      'one tired muscle among several',
      lift('x', 'traps', { primary_muscles: ['traps', 'glutes'] }),
    ],
    [
      'equipment the session does not use',
      lift('x', 'traps', { equipment: ['cable'] }),
    ],
    ['another way of training', lift('x', 'traps', { modality: 'duration' })],
    ['an exercise already in the session', lift('curl', 'traps')],
    ['unknown muscles', lift('x', 'mystery')],
    ['no working sets', lift('x', 'traps', { count: 0 })],
  ])('never swaps in %s', (_label, exercise) => {
    expect(
      summary(
        plan({
          recovery: recovery({ calves: 'tired', glutes: 'recovering' }),
          candidates: [candidate(exercise)],
        })
      )
    ).toEqual([[2, 'skip', 'muscle_tired', null]]);
  });

  it('uses a replacement once', () => {
    const result = plan({
      recovery: recovery({ calves: 'tired', biceps: 'tired' }),
      candidates: [candidate(lift('shrug', 'traps'))],
    });
    expect(summary(result)).toEqual([
      [2, 'replace', 'muscle_tired', 'shrug'],
      [3, 'skip', 'muscle_tired', null],
    ]);
  });

  it('never touches a fixed 5x5 lift, tired or short on time', () => {
    const exercises = DAY.map((e) => ({ ...e, progression_mode: 'fixed' }));
    const result = plan({
      exercises,
      recovery: recovery({ chest: 'tired', calves: 'tired' }),
      candidates: [candidate(lift('shrug', 'traps'))],
      minutes: 10,
    });
    expect(result.changes).toEqual([]);
    expect(result.fits_time).toBe(false);
  });

  it('shortens from the end, never the two main lifts', () => {
    const result = plan({ minutes: 40 });
    expect(summary(result)).toEqual([[4, 'skip', 'short_on_time', null]]);
    expect(result.fits_time).toBe(true);
  });

  it('keeps three exercises and says when it still does not fit', () => {
    const result = plan({ minutes: 10 });
    expect(result.changes.map((c) => c.position)).toEqual([3, 4]);
    expect(result.fits_time).toBe(false);
  });

  it('keeps a session of two or three whole', () => {
    const labels = recovery({ chest: 'tired', calves: 'tired' });
    for (const size of [1, 2, 3]) {
      expect(
        plan({ exercises: DAY.slice(0, size), recovery: labels, minutes: 10 })
          .changes
      ).toEqual([]);
    }
  });

  it('never changes a set count: warm-ups are left out of the time', () => {
    const exercises = DAY.map((e) => ({
      ...e,
      sets: [{ set_type: 'warmup' }, ...e.sets],
    }));
    expect(plan({ exercises }).estimated_minutes).toBe(
      plan().estimated_minutes
    );
  });
});

const ex = (exercise_id: string, superset_group: number | null = null) => ({
  id: `row-${exercise_id}`,
  exercise_id,
  superset_group,
  workout_plan_assignment_id: 7,
});
const change = (position: number, replacement: string | null = null) => ({
  position,
  kind: replacement ? ('replace' as const) : ('skip' as const),
  replacement: replacement ? { ...ex(replacement, 99), id: 'other' } : null,
});
const applied = (
  position: number,
  replacementExerciseId: string | null = null
) => ({
  position,
  replacementExerciseId,
});

describe('applying and undoing changes', () => {
  const saved = [ex('a'), ex('b'), ex('c', 1), ex('d', 1), ex('e')];

  it('puts a replacement in the same place, superset and plan entry', () => {
    const result = applySessionAdjustment(saved, [change(2, 'x')]);
    expect(result[2]).toEqual({ ...ex('x', 1), id: 'row-c' });
    expect(result).toHaveLength(5);
  });

  it('leaves no superset of one after a skip', () => {
    const result = applySessionAdjustment(saved, [change(2)]);
    expect(result.map((e) => [e.exercise_id, e.superset_group])).toEqual([
      ['a', null],
      ['b', null],
      ['d', null],
      ['e', null],
    ]);
  });

  it.each([
    ['a skip', [change(2)], [applied(2)]],
    ['the first exercise', [change(0)], [applied(0)]],
    ['a swap', [change(4, 'x')], [applied(4, 'x')]],
    ['a whole superset', [change(2), change(3)], [applied(2), applied(3)]],
    ['both', [change(1, 'x'), change(3)], [applied(3), applied(1, 'x')]],
  ])('undoes %s back to the saved workout', (_label, changes, remembered) => {
    expect(
      undoSessionAdjustment(
        applySessionAdjustment(saved, changes),
        saved,
        remembered
      )
    ).toEqual(saved);
  });

  it('keeps what the person changed', () => {
    const performed = [
      ...applySessionAdjustment(saved, [change(2), change(4, 'x')]),
      ex('added'),
    ].filter((e) => e.exercise_id !== 'b');
    expect(
      undoSessionAdjustment(performed, saved, [
        applied(2),
        applied(4, 'x'),
      ]).map((e) => e.exercise_id)
    ).toEqual(['a', 'c', 'd', 'e', 'added']);
  });

  it('ignores a change the saved workout no longer has', () => {
    expect(undoSessionAdjustment([ex('a')], [ex('a')], [applied(5)])).toEqual([
      ex('a'),
    ]);
  });

  it('leaves out a change for an exercise that moved since', () => {
    const accepted = [
      { ...change(2), exercise_id: 'c' },
      { ...change(4, 'x'), exercise_id: 'moved' },
    ];
    const result = adjustSession(saved, accepted);
    expect(result.exercises.map((e) => e.exercise_id)).toEqual([
      'a',
      'b',
      'd',
      'e',
    ]);
    expect(result.applied).toEqual([applied(2)]);
  });
});

describe("today's corrections", () => {
  const stored = {
    day: '2026-12-27',
    labels: { calves: 'fresh', chest: 'nope', wings: 'tired' },
  };

  it('win today and are gone tomorrow', () => {
    const today = withRecoveryCorrections(
      recovery({ calves: 'tired' }),
      correctionsForDay(stored, '2026-12-27')
    ).muscles.find((m) => m.muscle === 'calves');
    expect(today).toMatchObject({ label: 'fresh', cause: null });
    expect(correctionsForDay(stored, '2026-12-28')).toEqual({});
  });

  it('drops anything it does not know', () => {
    expect(correctionsForDay(stored, '2026-12-27')).toEqual({
      calves: 'fresh',
    });
    for (const bad of [null, 'x', [], { day: '2026-12-27' }]) {
      expect(correctionsForDay(bad, '2026-12-27')).toEqual({});
    }
  });
});
