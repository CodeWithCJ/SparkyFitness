import type { PresetSessionResponse } from '@workspace/shared';
import {
  buildPresetUpdateExercises,
  resolveAssumedSetValues,
  resolveLiveAssumedSetValues,
  type LiveExerciseConfig,
} from '../../src/utils/workoutSession';
import { weightFromKg } from '../../src/utils/unitConversions';
import type { WorkoutPreset } from '../../src/types/workoutPresets';

// Saved warm-ups follow the working weight (#3835): a preset's warm-up is a
// share of its first working set, recalculated when the workout starts.

const KG_PER_LB = 0.45359237;
const EX = '11111111-1111-4111-8111-111111111111';

const set = (
  id: number,
  setType: string,
  weight: number | null = null,
  reps: number | null = null
) => ({ id, set_type: setType, weight, reps });

const prev = (weight: number, reps: number, setType = 'normal') => ({
  setNumber: 1,
  setType,
  weight,
  reps,
});

// Saved at a 60 kg squat: the empty bar, then 40 kg (2/3 of 60).
const savedSets = [
  set(1, 'warmup'),
  set(2, 'warmup'),
  set(3, 'normal'),
  set(4, 'normal'),
];
const savedPlan = {
  '1': { weight: 20, reps: 5 },
  '2': { weight: 40, reps: 5 },
  '3': { weight: 60, reps: 5 },
  '4': { weight: 60, reps: 5 },
};
const lastTime = [
  prev(20, 5, 'warmup'),
  prev(40, 5, 'warmup'),
  prev(100, 5),
  prev(100, 5),
];
const barbell = { increment: 2.5, barWeightKg: 20 };

describe('resolveAssumedSetValues with saved warm-ups', () => {
  it('scales saved warm-ups to the progressed working weight, keeping the bar', () => {
    const weights = resolveAssumedSetValues(savedSets, lastTime, savedPlan, {
      progressionIncrementKg: 2.5,
      weightUnit: 'kg',
      warmupOptions: barbell,
    }).map((s) => s.weight);
    // 102.5 working; 40/60 of it is 68.3, rounded to 67.5. Without the
    // change the warm-ups were last time's 20 and 40.
    expect(weights).toEqual([20, 67.5, 102.5, 102.5]);
  });

  it('scales a warm-up saved at the bar too when there is no bar to keep', () => {
    const weights = resolveAssumedSetValues(savedSets, lastTime, savedPlan, {
      progressionIncrementKg: 2.5,
      weightUnit: 'kg',
      warmupOptions: { increment: 2.5 },
    }).map((s) => s.weight);
    // 20/60 of 102.5 is 34.2, rounded to 35.
    expect(weights).toEqual([35, 67.5, 102.5, 102.5]);
  });

  it('follows a weight typed into the first working set', () => {
    const typed = savedSets.map((s) => (s.id === 3 ? { ...s, weight: 80 } : s));
    const weights = resolveAssumedSetValues(typed, lastTime, savedPlan, {
      weightUnit: 'kg',
      warmupOptions: barbell,
    }).map((s) => s.weight);
    // 40/60 of 80 is 53.3, rounded to 52.5.
    expect(weights.slice(0, 2)).toEqual([20, 52.5]);
  });

  it('keeps the saved warm-ups when the working weight is the saved one', () => {
    const weights = resolveAssumedSetValues(savedSets, undefined, savedPlan, {
      weightUnit: 'kg',
      warmupOptions: barbell,
    }).map((s) => s.weight);
    expect(weights).toEqual([20, 40, 60, 60]);
  });

  it('raises a saved warm-up under the bar to the bar', () => {
    const weights = resolveAssumedSetValues(
      savedSets,
      undefined,
      { ...savedPlan, '1': { weight: 15, reps: 5 } },
      { weightUnit: 'kg', warmupOptions: barbell }
    ).map((s) => s.weight);
    expect(weights[0]).toBe(20);
  });

  it('keeps the saved warm-ups when the saved working set has no weight', () => {
    const plan = {
      ...savedPlan,
      '3': { weight: null, reps: 5 },
      '4': { weight: null, reps: 5 },
    };
    const weights = resolveAssumedSetValues(savedSets, lastTime, plan, {
      weightUnit: 'kg',
      warmupOptions: barbell,
    }).map((s) => s.weight);
    expect(weights).toEqual([20, 40, 100, 100]);
  });

  it('works in pounds', () => {
    // Saved: 45 lb bar, 65 lb, then 135 lb working. Last time 185 lb.
    const lb = (pounds: number) => pounds * KG_PER_LB;
    const weights = resolveAssumedSetValues(
      savedSets,
      [
        prev(lb(45), 5, 'warmup'),
        prev(lb(65), 5, 'warmup'),
        prev(lb(185), 5),
        prev(lb(185), 5),
      ],
      {
        '1': { weight: lb(45), reps: 5 },
        '2': { weight: lb(65), reps: 5 },
        '3': { weight: lb(135), reps: 5 },
        '4': { weight: lb(135), reps: 5 },
      },
      {
        weightUnit: 'lbs',
        warmupOptions: { increment: 5, barWeightKg: lb(45) },
      }
    ).map((s) => Number(weightFromKg(s.weight ?? 0, 'lbs').toFixed(1)));
    // 65/135 of 185 is 89.1, rounded to 90.
    expect(weights).toEqual([45, 90, 185, 185]);
  });

  it('caps a warm-up saved at the working weight under it after a deload', () => {
    // Saved: bar, then 100 at the 100 kg working weight; 90 kg typed today.
    const plan = {
      '1': { weight: 20, reps: 5 },
      '2': { weight: 100, reps: 3 },
      '3': { weight: 100, reps: 5 },
      '4': { weight: 100, reps: 5 },
    };
    const typed = savedSets.map((s) =>
      s.id === 3 || s.id === 4 ? { ...s, weight: 90 } : s
    );
    const weights = resolveAssumedSetValues(typed, undefined, plan, {
      weightUnit: 'kg',
      warmupOptions: barbell,
    }).map((s) => s.weight);
    // The largest 2.5 kg step under 90, not the saved 100 (the typed working
    // sets have no placeholder of their own to check here).
    expect(weights.slice(0, 2)).toEqual([20, 87.5]);
  });

  it('leaves a warm-up with no loadable step under the working weight empty', () => {
    // No bar: 0.5 kg before 60 is 0.67 kg of 80, 0 on the 2.5 kg step. The
    // step is dropped (no weight), not shown as 0.67 or the saved 0.5.
    const plan = { ...savedPlan, '2': { weight: 0.5, reps: 5 } };
    const typed = savedSets.map((s) => (s.id === 3 ? { ...s, weight: 80 } : s));
    const weights = resolveAssumedSetValues(typed, undefined, plan, {
      weightUnit: 'kg',
      warmupOptions: { increment: 2.5 },
    }).map((s) => s.weight);
    expect(weights[1]).toBeNull();
  });

  it('leaves warm-ups without a plan to last time', () => {
    const weights = resolveAssumedSetValues(savedSets, lastTime, undefined, {
      progressionIncrementKg: 2.5,
      weightUnit: 'kg',
      warmupOptions: barbell,
    }).map((s) => s.weight);
    expect(weights).toEqual([20, 40, 102.5, 102.5]);
  });
});

describe('resolveLiveAssumedSetValues with saved warm-ups', () => {
  it('rounds and keeps the bar from the live config filled in at start', () => {
    const exercise = { id: 'entry-1', exercise_id: EX, sets: savedSets };
    const resolve = (config: LiveExerciseConfig) =>
      resolveLiveAssumedSetValues(exercise, [prev(100, 5), prev(100, 5)], {
        plannedSetValues: savedPlan,
        exerciseConfigs: { 'entry-1': config },
        weightUnit: 'kg',
      }).map((s) => s.weight);
    expect(resolve({ warmup_increment: 2.5, warmup_bar_kg: 20 })).toEqual([
      20, 67.5, 100, 100,
    ]);
    // Without a bar, 20/60 of 100 is 33.3, rounded to 32.5.
    expect(resolve({ warmup_increment: 2.5 })).toEqual([32.5, 67.5, 100, 100]);
  });
});

describe('buildPresetUpdateExercises with saved warm-ups', () => {
  // A squat saved as the bar, 40 kg, then 60 kg.
  const preset = {
    id: 42,
    user_id: 'user-1',
    name: 'Day A',
    description: null,
    is_public: false,
    exercises: [
      {
        id: 801,
        exercise_id: EX,
        image_url: null,
        exercise_name: 'Squat',
        category: 'Strength',
        superset_group: null,
        sets: [
          { id: 901, set_number: 1, set_type: 'warmup', reps: 5, weight: 20 },
          { id: 902, set_number: 2, set_type: 'warmup', reps: 5, weight: 40 },
          { id: 903, set_number: 3, set_type: 'normal', reps: 5, weight: 60 },
        ].map((s) => ({ ...s, duration: null, rest_time: 90, notes: null })),
      },
    ],
  } as unknown as WorkoutPreset;

  const session = (weights: [number, number, number], reps = 5) =>
    ({
      id: 'session-1',
      type: 'preset',
      name: 'Day A',
      exercises: [
        {
          id: 'entry-1',
          exercise_id: EX,
          superset_group: null,
          exercise_snapshot: {
            id: EX,
            name: 'Squat',
            category: 'Strength',
            equipment: ['Barbell'],
            images: [],
          },
          sets: weights.map((weight, index) => ({
            id: 101 + index,
            set_number: index + 1,
            set_type: index < 2 ? 'warmup' : 'normal',
            reps: index === 2 ? reps : 5,
            weight,
            duration: null,
            distance: null,
            rest_time: 90,
            notes: null,
            completed_at: '2026-11-29T10:00:00Z',
          })),
        },
      ],
    }) as unknown as PresetSessionResponse;

  const opts = (config: LiveExerciseConfig = {}) => ({
    completedSetIds: { '101': 1, '102': 1, '103': 1 },
    plannedSetValues: {
      '101': { weight: 20, reps: 5 },
      '102': { weight: 40, reps: 5 },
      '103': { weight: 60, reps: 5 },
    },
    assumeSources: {
      previousSessionSets: { [EX]: [prev(100, 5)] },
      exerciseConfigs: {
        'entry-1': { warmup_increment: 2.5, warmup_bar_kg: 20, ...config },
      },
      weightUnit: 'kg' as const,
    },
  });

  const savedWeights = (
    payload: ReturnType<typeof buildPresetUpdateExercises>
  ) => payload?.[0]?.sets?.map((s) => s.weight);

  it('saves warm-ups that keep their share of the working weight saved', () => {
    // Lifted 100 (from last time) with the warm-ups as the workout scaled
    // them, so the preset saves 100 and the warm-up keeps 2/3 of it.
    expect(
      savedWeights(
        buildPresetUpdateExercises(session([20, 67.5, 100]), preset, opts())
      )
    ).toEqual([20, 67.5, 100]);
  });

  it('keeps the saved warm-ups when the preset keeps its working weight', () => {
    // Progression filled in 102.5, so the preset keeps its 60, and the
    // warm-ups keep theirs (40 is still 2/3 of 60), with one more rep on the
    // working set so there is something to update.
    const progression = {
      progression_mode: 'fixed' as const,
      rep_goal: 5,
      increment_type: 'weight' as const,
      increment_value: 2.5,
    };
    const payload = buildPresetUpdateExercises(
      session([20, 67.5, 102.5], 6),
      preset,
      opts(progression)
    );
    expect(savedWeights(payload)).toEqual([20, 40, 60]);
  });

  it('keeps the share of a warm-up the lifter changed', () => {
    // 50 kg before 100 is half of it.
    expect(
      savedWeights(
        buildPresetUpdateExercises(session([20, 50, 100]), preset, opts())
      )
    ).toEqual([20, 50, 100]);
  });
});
