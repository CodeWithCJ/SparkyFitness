import { describe, expect, it } from 'vitest';
import {
  buildPresetStartExercises,
  comparePlannedTargets,
  exerciseEntrySetRequestSchema,
  formatCardioTarget,
  formatCardioTargetDifference,
  paceFromSecondsPerKm,
  paceToSecondsPerKm,
  plannedTargetsFromTemplate,
  workoutPresetSetRequestSchema,
} from '@workspace/shared';

const MILE = 1.609344;
const miles = { exerciseUnit: 'miles', accountUnit: 'km' } as const;

describe('pace units', () => {
  it('round-trips a pace per mile through seconds per km', () => {
    const stored = paceToSecondsPerKm(480, 'miles');
    expect(stored).toBeCloseTo(298.258, 3);
    expect(paceFromSecondsPerKm(stored, 'miles')).toBeCloseTo(480, 9);
    expect(paceToSecondsPerKm(300, 'km')).toBe(300);
  });

  it('shows pace per mile, and in the account unit for an exercise in metres', () => {
    expect(formatCardioTarget('pace', 480 / MILE, miles)).toBe('8:00 /mi');
    expect(
      formatCardioTarget('pace', 300, { exerciseUnit: 'm', accountUnit: 'km' })
    ).toBe('5:00 /km');
    expect(
      formatCardioTarget('distance', 2, {
        exerciseUnit: 'm',
        accountUnit: 'km',
      })
    ).toBe('2000 m');
  });
});

describe('plannedTargetsFromTemplate', () => {
  it('copies the targets, reading numeric strings from the database', () => {
    expect(
      plannedTargetsFromTemplate(
        {
          duration: 720,
          distance: '2.414016',
          target_pace: '298.26',
          target_rpe: '8.0',
        },
        'duration_distance'
      )
    ).toEqual({ duration: 720, distance: 2.414016, pace: 298.26, rpe: 8 });
  });

  it('has no plan for strength, an empty set, or a server without the columns', () => {
    const set = { duration: 60, target_pace: null, target_rpe: null };
    expect(plannedTargetsFromTemplate(set, 'weight_reps')).toBeUndefined();
    expect(
      plannedTargetsFromTemplate({ target_pace: null }, 'duration_distance')
    ).toBeUndefined();
    expect(
      plannedTargetsFromTemplate({ duration: 60 }, 'duration_distance')
    ).toBeUndefined();
  });
});

describe('comparePlannedTargets', () => {
  const planned = {
    distance: 1.5 * MILE,
    duration: 720,
    pace: 480 / MILE,
    rpe: 8,
  };

  it('puts each target next to what was logged, with the difference', () => {
    const rows = comparePlannedTargets(planned, {
      distance: 1.5 * MILE,
      duration: 708,
      rpe: 9,
    });
    expect(rows.map((row) => row.metric)).toEqual([
      'distance',
      'duration',
      'pace',
      'rpe',
    ]);
    expect(rows.map((row) => formatCardioTargetDifference(row, miles))).toEqual(
      [null, '-0:12', '-0:08', '+1']
    );
  });

  it('leaves out what was not planned and marks what was not logged', () => {
    expect(comparePlannedTargets(null, { duration: 60 })).toEqual([]);
    const rows = comparePlannedTargets(
      { pace: 300, rpe: null },
      { duration: 600, distance: null }
    );
    expect(rows).toEqual([{ metric: 'pace', planned: 300, actual: null }]);
    expect(formatCardioTargetDifference(rows[0]!, miles)).toBeNull();
  });
});

describe('contracts', () => {
  const preset = (set: Record<string, unknown>) =>
    ({
      workout_format: 'standard',
      exercises: [
        {
          exercise_id: 'run',
          modality: 'duration_distance',
          category: 'cardio',
          sets: [{ set_number: 1, distance: 5, ...set }],
        },
      ],
    }) as never;

  it('starts a workout with the plan, and without the key for an older server', () => {
    const [run] = buildPresetStartExercises(
      preset({ target_pace: 300, target_rpe: null }),
      90
    );
    expect(run!.sets[0]!.planned).toEqual({
      duration: null,
      distance: 5,
      pace: 300,
      rpe: null,
    });
    expect(() =>
      exerciseEntrySetRequestSchema.parse(run!.sets[0])
    ).not.toThrow();
    const [old] = buildPresetStartExercises(preset({}), 90);
    expect(old!.sets[0]).not.toHaveProperty('planned');
  });

  it('refuses a pace of zero and an RPE outside 1 to 10', () => {
    const valid = (set: object) =>
      workoutPresetSetRequestSchema.safeParse({ set_number: 1, ...set })
        .success;
    expect(valid({ target_pace: 298.26, target_rpe: 8.5 })).toBe(true);
    expect(valid({ target_pace: 0 })).toBe(false);
    expect(valid({ target_rpe: 11 })).toBe(false);
  });
});
