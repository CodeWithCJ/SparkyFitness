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
    modality: 'weight_reps',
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

  it('does fewer accessory sets from the end when that is enough', () => {
    const result = plan({ minutes: 40 });
    expect(result.changes).toEqual([
      expect.objectContaining({
        position: 4,
        kind: 'fewer_sets',
        reason: 'short_on_time',
        sets: 2,
        planned_sets: 3,
      }),
    ]);
    expect(result.fits_time).toBe(true);
  });

  it('skips from the end only until fewer sets are enough', () => {
    const result = plan({ minutes: 32 });
    expect(summary(result)).toEqual([
      [2, 'fewer_sets', 'short_on_time', null],
      [3, 'fewer_sets', 'short_on_time', null],
      [4, 'skip', 'short_on_time', null],
    ]);
    expect(result.fits_time).toBe(true);
  });

  it('keeps a tired main lift with half its sets when nothing replaces it', () => {
    const exercises = [lift('bench', 'chest', { count: 5 }), ...DAY.slice(1)];
    expect(
      plan({ exercises, recovery: recovery({ chest: 'tired' }) }).changes
    ).toEqual([
      expect.objectContaining({
        position: 0,
        kind: 'fewer_sets',
        reason: 'muscle_tired',
        sets: 3,
        planned_sets: 5,
      }),
    ]);
  });

  describe('close to a planned run', () => {
    const LEG_DAY = [
      lift('squat', 'quadriceps', { count: 5 }),
      lift('bench', 'chest'),
      lift('rdl', 'hamstrings', { count: 4 }),
      lift('curl', 'biceps'),
    ];
    const long = { kind: 'long', days_ahead: 1 } as const;
    const hard = { kind: 'hard', days_ahead: 2 } as const;
    const sets = (result: ReturnType<typeof plan>) =>
      result.changes.map((c) => [c.position, c.kind, c.reason, c.sets]);

    it('halves the leg lifts before a long run and nothing else', () => {
      const result = plan({ exercises: LEG_DAY, runAhead: long });
      expect(sets(result)).toEqual([
        [0, 'fewer_sets', 'run_ahead', 3],
        [2, 'fewer_sets', 'run_ahead', 2],
      ]);
      expect(result.changes[0]?.run).toEqual(long);
    });

    it('takes off a third before a hard one', () => {
      expect(sets(plan({ exercises: LEG_DAY, runAhead: hard }))).toEqual([
        [0, 'fewer_sets', 'run_ahead', 4],
        [2, 'fewer_sets', 'run_ahead', 3],
      ]);
    });

    it('leaves a light leg day, and one already lightened, alone', () => {
      expect(plan({ runAhead: long }).changes).toEqual([]);
      expect(
        sets(
          plan({
            exercises: LEG_DAY,
            runAhead: long,
            recovery: recovery({ quadriceps: 'tired' }),
          })
        )
      ).toEqual([
        [0, 'fewer_sets', 'muscle_tired', 3],
        [2, 'fewer_sets', 'run_ahead', 2],
      ]);
      expect(
        sets(
          plan({
            exercises: LEG_DAY,
            runAhead: long,
            recovery: recovery({ hamstrings: 'tired' }),
          })
        )
      ).toEqual([[2, 'skip', 'muscle_tired', null]]);
    });

    it('never swaps in more leg work or changes a fixed 5x5', () => {
      const exercises = [
        { ...LEG_DAY[0]!, progression_mode: 'fixed' },
        ...LEG_DAY.slice(1),
      ];
      expect(
        summary(
          plan({
            exercises,
            runAhead: long,
            recovery: recovery({ hamstrings: 'tired' }),
            candidates: [candidate(lift('hip thrust', 'glutes'))],
          })
        )
      ).toEqual([[2, 'skip', 'muscle_tired', null]]);
    });

    it('goes before low readiness, which takes the rest', () => {
      expect(
        sets(plan({ exercises: LEG_DAY, runAhead: long, lowReadiness: true }))
      ).toEqual([
        [0, 'fewer_sets', 'run_ahead', 3],
        [1, 'fewer_sets', 'low_readiness', 2],
        [2, 'fewer_sets', 'run_ahead', 2],
        [3, 'fewer_sets', 'low_readiness', 2],
      ]);
    });
  });

  describe('on a day of low readiness', () => {
    const sets = (result: ReturnType<typeof plan>) =>
      result.changes.map((c) => [c.position, c.kind, c.reason, c.sets]);

    it('holds back a little on every lift, main ones too, never below two', () => {
      const exercises = [5, 4, 3, 2].map((count, i) =>
        lift(`l${i}`, 'chest', { count })
      );
      expect(sets(plan({ exercises, lowReadiness: true }))).toEqual([
        [0, 'fewer_sets', 'low_readiness', 4],
        [1, 'fewer_sets', 'low_readiness', 3],
        [2, 'fewer_sets', 'low_readiness', 2],
      ]);
    });

    it('leaves fixed lifts, cardio and tired-muscle changes as they were', () => {
      const exercises = [
        lift('squat', 'quadriceps', { progression_mode: 'fixed', count: 5 }),
        DAY[1]!,
        DAY[2]!,
        lift('rower', 'lats', { modality: 'duration_distance' }),
      ];
      expect(
        sets(
          plan({
            exercises,
            recovery: recovery({ calves: 'tired' }),
            lowReadiness: true,
          })
        )
      ).toEqual([
        [1, 'fewer_sets', 'low_readiness', 2],
        [2, 'skip', 'muscle_tired', null],
      ]);
    });

    it('can still take more sets off for time', () => {
      const exercises = DAY.map((e) => ({
        ...e,
        sets: Array.from({ length: 6 }, () => ({ set_type: 'normal' })),
      }));
      const held = plan({ exercises, lowReadiness: true });
      const result = plan({
        exercises,
        lowReadiness: true,
        minutes: held.estimated_minutes - 5,
      });
      expect(sets(result)).toEqual([
        [0, 'fewer_sets', 'low_readiness', 4],
        [1, 'fewer_sets', 'low_readiness', 4],
        [2, 'fewer_sets', 'low_readiness', 4],
        [3, 'fewer_sets', 'low_readiness', 4],
        [4, 'fewer_sets', 'short_on_time', 2],
      ]);
      expect(result.fits_time).toBe(true);
    });
  });

  it('never cuts sets of cardio', () => {
    const exercises = [
      ...DAY.slice(0, 4),
      lift('rower', 'lats', { modality: 'duration_distance' }),
    ];
    expect(plan({ exercises, minutes: 40 }).changes).toEqual([
      expect.objectContaining({ position: 3, kind: 'fewer_sets' }),
    ]);
  });

  it('keeps three exercises and says when it still does not fit', () => {
    const result = plan({ minutes: 10 });
    expect(summary(result)).toEqual([
      [2, 'fewer_sets', 'short_on_time', null],
      [3, 'skip', 'short_on_time', null],
      [4, 'skip', 'short_on_time', null],
    ]);
    expect(result.fits_time).toBe(false);
  });

  it('never leaves an exercise out of a session of two or three', () => {
    const labels = recovery({ chest: 'tired', calves: 'tired' });
    for (const size of [1, 2, 3]) {
      const { changes } = plan({
        exercises: DAY.slice(0, size),
        recovery: labels,
        minutes: 10,
      });
      expect(changes.every((c) => c.kind === 'fewer_sets')).toBe(true);
    }
  });

  it('leaves warm-ups out of the time', () => {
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

  describe('fewer sets', () => {
    const withSets = (exercise_id: string, types: string[]) => ({
      ...ex(exercise_id),
      sets: types.map((set_type, index) => ({
        set_number: index + 1,
        set_type,
      })),
    });
    const full = [
      withSets('a', ['warmup', 'normal', 'normal', 'drop', 'normal', 'normal']),
      withSets('b', ['normal', 'normal']),
    ];
    const { exercises, applied: remembered } = adjustSession(full, [
      {
        position: 0,
        exercise_id: 'a',
        kind: 'fewer_sets',
        replacement: null,
        sets: 2,
      },
    ]);
    const types = (e?: { sets: { set_type: string }[] }) =>
      e?.sets.map((s) => s.set_type);

    it('keep the warm-ups and drop sets of the first ones, and the plan', () => {
      expect(types(exercises[0])).toEqual([
        'warmup',
        'normal',
        'normal',
        'drop',
      ]);
      expect(exercises[0]?.planned_set_count).toBe(4);
      expect(exercises[1]).toEqual(full[1]);
      expect(remembered).toEqual([
        {
          position: 0,
          exerciseId: 'a',
          replacementExerciseId: null,
          fewerSets: true,
        },
      ]);
    });

    it('come back before a preset update is offered', () => {
      const undone = undoSessionAdjustment(exercises, full, remembered);
      expect(undone.map((e) => e.sets)).toEqual(full.map((e) => e.sets));
    });

    it('come back at their own places when a warm-up sits among them', () => {
      const saved = [
        withSets('a', ['normal', 'normal', 'normal', 'warmup', 'normal']),
      ];
      const { exercises: cut, applied } = adjustSession(saved, [
        {
          position: 0,
          exercise_id: 'a',
          kind: 'fewer_sets',
          replacement: null,
          sets: 2,
        },
      ]);
      const undone = undoSessionAdjustment(cut, saved, applied);
      expect(types(undone[0])).toEqual(types(saved[0]));
    });

    it('keep the sets the person did in their own order', () => {
      const saved = [withSets('a', ['normal', 'normal', 'normal', 'normal'])];
      const { applied } = adjustSession(saved, [
        {
          position: 0,
          exercise_id: 'a',
          kind: 'fewer_sets',
          replacement: null,
          sets: 2,
        },
      ]);
      const undo = (sets: string[]) => {
        const performed = [withSets('a', sets)];
        return types(undoSessionAdjustment(performed, saved, applied)[0]);
      };
      expect(undo(['warmup', 'normal', 'normal'])).toEqual([
        'warmup',
        'normal',
        'normal',
        'normal',
        'normal',
      ]);
      expect(undo(['failure', 'normal'])).toEqual([
        'failure',
        'normal',
        'normal',
        'normal',
      ]);
    });

    it('stay out of it when the person did the sets after all, or more', () => {
      const did = (extra: number) =>
        undoSessionAdjustment(
          [
            {
              ...full[0]!,
              sets: [
                ...exercises[0]!.sets,
                ...Array.from({ length: extra }, (_, i) => ({
                  set_number: 5 + i,
                  set_type: 'normal',
                })),
              ],
            },
          ],
          full,
          remembered
        )[0]?.sets.length;
      expect([1, 2, 3].map(did)).toEqual([6, 6, 7]);
    });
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
    expect(result.applied).toEqual([{ ...applied(2), exerciseId: 'c' }]);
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

  it('clear the cause even when the label is the estimate', () => {
    const same = withRecoveryCorrections(recovery({ calves: 'tired' }), {
      calves: 'tired',
    }).muscles.find((m) => m.muscle === 'calves');
    expect(same).toMatchObject({ label: 'tired', cause: null });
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
