import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SuggestedTargetsPresetNotFoundError,
  getSuggestedSetTargets,
} from '../services/suggestedSetTargetsService.js';
import { getWorkoutPresetById } from '../services/workoutPresetService.js';
import { getUserPreferences } from '../services/preferenceService.js';
import { getExerciseStats } from '../services/exerciseService.js';
import { getWorkoutCoachingSignals } from '../services/adaptiveWorkoutService.js';
import { getPlateInventory } from '../models/plateInventoryRepository.js';

vi.mock('../services/workoutPresetService.js', () => ({
  getWorkoutPresetById: vi.fn(),
}));
vi.mock('../services/preferenceService.js', () => ({
  getUserPreferences: vi.fn(),
}));
vi.mock('../services/exerciseService.js', () => ({
  getExerciseStats: vi.fn(),
}));
vi.mock('../services/adaptiveWorkoutService.js', () => ({
  getWorkoutCoachingSignals: vi.fn(),
}));
vi.mock('../models/plateInventoryRepository.js', () => ({
  getPlateInventory: vi.fn(),
}));

const LEG_EXTENSION = '11111111-1111-4111-8111-111111111111';
const BENCH = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';

type PresetExercise = Record<string, unknown> & {
  exercise_id: string;
  sets: Record<string, unknown>[];
};

function presetSet(
  id: number,
  setNumber: number,
  weight: number | null,
  reps: number | null,
  setType = 'normal'
) {
  return {
    id,
    set_number: setNumber,
    set_type: setType,
    reps,
    weight,
    duration: null,
    distance: null,
    rest_time: 90,
    notes: null,
  };
}

function presetExercise(
  id: number,
  exerciseId: string,
  sets: Record<string, unknown>[],
  extra: Record<string, unknown> = {}
): PresetExercise {
  return {
    id,
    exercise_id: exerciseId,
    image_url: null,
    exercise_name: 'Exercise',
    category: 'Strength',
    superset_group: null,
    equipment: ['machine'],
    machine_id: null,
    machine: null,
    sets,
    ...extra,
  };
}

function mockPreset(
  exercises: PresetExercise[],
  extra: Record<string, unknown> = {}
) {
  vi.mocked(getWorkoutPresetById).mockResolvedValue({
    id: 7,
    user_id: 'owner-1',
    name: 'Full body A',
    description: null,
    is_public: false,
    workout_format: 'standard',
    time_cap_seconds: null,
    exercises,
    ...extra,
  } as Awaited<ReturnType<typeof getWorkoutPresetById>>);
}

function session(
  sets: [weight: number, reps: number, setType?: string][],
  entryDate = '2026-12-15'
) {
  return {
    entryDate,
    sets: sets.map(([weight, reps, setType], index) => ({
      setNumber: index + 1,
      setType: setType ?? 'normal',
      weight,
      reps,
      duration: null,
      distance: null,
    })),
  };
}

function mockHistory(byExercise: Record<string, ReturnType<typeof session>[]>) {
  vi.mocked(getExerciseStats).mockImplementation(async (_user, exerciseId) => ({
    bestSet: null,
    lastSet: null,
    recentSessions: byExercise[exerciseId as string] ?? [],
  }));
}

// Fixed sets: every working set has to reach 15 reps before the weight goes up.
const fixed15 = {
  progression_mode: 'fixed',
  rep_goal: 15,
  increment_type: 'weight',
  increment_value: 2.5,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getUserPreferences).mockResolvedValue({
    default_weight_unit: 'kg',
  } as Awaited<ReturnType<typeof getUserPreferences>>);
  vi.mocked(getPlateInventory).mockResolvedValue(null);
  vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
    adaptive_suggestions: true,
    signals: [],
  });
  mockHistory({});
});

describe('getSuggestedSetTargets', () => {
  it('takes last time as it was in manual mode', async () => {
    // The case checked on a phone for #4198 (a manual preset): 40x15 and
    // 40x14 suggest 40x15 and 40x14 again.
    mockPreset([
      presetExercise(
        1,
        LEG_EXTENSION,
        [presetSet(11, 1, 35, 12), presetSet(12, 2, 35, 12)],
        { progression_mode: 'manual', rep_goal: 15 }
      ),
    ]);
    mockHistory({
      [LEG_EXTENSION]: [
        session([
          [40, 15],
          [40, 14],
        ]),
      ],
    });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]).toMatchObject({
      progression: { status: 'MANUAL' },
      increment_kg: null,
    });
    expect(result.exercises[0]!.sets.map((s) => [s.weight_kg, s.reps])).toEqual(
      [
        [40, 15],
        [40, 14],
      ]
    );
  });

  it('holds the weight while a set missed the rep goal', async () => {
    mockPreset([
      presetExercise(
        1,
        LEG_EXTENSION,
        [presetSet(11, 1, 35, 12), presetSet(12, 2, 35, 12)],
        fixed15
      ),
    ]);
    mockHistory({
      [LEG_EXTENSION]: [
        session([
          [40, 15],
          [40, 14],
        ]),
      ],
    });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]).toMatchObject({
      preset_exercise_id: 1,
      exercise_id: LEG_EXTENSION,
      progression: { status: 'MAINTAIN_TARGET' },
      increment_kg: null,
      deload_factor: null,
      adaptive: { kind: 'none', reason: null, load_factor: 1 },
    });
    expect(result.exercises[0]!.sets.map((s) => [s.weight_kg, s.reps])).toEqual(
      [
        [40, 15],
        [40, 14],
      ]
    );
  });

  it('raises every working set by the increment once the goal is met', async () => {
    mockPreset([
      presetExercise(
        1,
        LEG_EXTENSION,
        [presetSet(11, 1, 35, 12), presetSet(12, 2, 35, 12)],
        fixed15
      ),
    ]);
    mockHistory({
      [LEG_EXTENSION]: [
        session([
          [40, 15],
          [40, 15],
        ]),
      ],
    });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]).toMatchObject({
      progression: { status: 'PROGRESSION_WEIGHT_INCREASE' },
      increment_kg: 2.5,
    });
    expect(result.exercises[0]!.sets.map((s) => s.weight_kg)).toEqual([
      42.5, 42.5,
    ]);
  });

  it('deloads after the allowed failed sessions', async () => {
    mockPreset([
      presetExercise(1, LEG_EXTENSION, [presetSet(11, 1, 35, 12)], {
        ...fixed15,
        failures_allowed: 1,
        deload_percent: 10,
      }),
    ]);
    mockHistory({
      [LEG_EXTENSION]: [
        session([[40, 12]], '2026-12-15'),
        session([[40, 11]], '2026-12-12'),
      ],
    });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]).toMatchObject({
      progression: { status: 'DELOAD', consecutive_failures: 2 },
      deload_factor: 0.9,
      increment_kg: null,
    });
    expect(result.exercises[0]!.sets[0]!.weight_kg).toBeLessThan(40);
  });

  it('uses the plan when the preset has no history yet', async () => {
    mockPreset([
      presetExercise(1, BENCH, [
        presetSet(21, 1, 20, 10, 'warmup'),
        presetSet(22, 2, 50, 8),
      ]),
    ]);

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]!.progression).toBeNull();
    expect(result.exercises[0]!.sets).toEqual([
      expect.objectContaining({ set_type: 'warmup', weight_kg: 20, reps: 10 }),
      expect.objectContaining({ set_type: 'normal', weight_kg: 50, reps: 8 }),
    ]);
  });

  it('gives an exercise without sets one empty set', async () => {
    mockPreset([presetExercise(1, BENCH, [])]);

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]!.sets).toEqual([
      {
        set_number: 1,
        set_type: 'normal',
        weight_kg: null,
        weight: null,
        reps: null,
        duration: null,
        distance: null,
      },
    ]);
  });

  it('answers in pounds for a pounds account, rounded as the apps show it', async () => {
    vi.mocked(getUserPreferences).mockResolvedValue({
      default_weight_unit: 'lbs',
    } as Awaited<ReturnType<typeof getUserPreferences>>);
    mockPreset([presetExercise(1, BENCH, [presetSet(22, 1, 40.82, 8)])]);
    // 90 lb stored as kg reads back as 89.99… lb.
    mockHistory({ [BENCH]: [session([[40.82, 8]])] });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.weight_unit).toBe('lbs');
    expect(result.settings).toEqual({
      source: 'defaults',
      planned_values_first: false,
      warmup_plate_rounding: 5,
      warmup_dumbbell_rounding: 2,
    });
    expect(result.exercises[0]!.sets[0]).toMatchObject({
      weight_kg: 40.82,
      weight: 90,
    });
  });

  it('expands a Tabata preset to its 8 rounds', async () => {
    mockPreset(
      [
        presetExercise(1, BENCH, [presetSet(22, 1, null, 12)], {
          category: 'Cardio',
        }),
      ],
      { workout_format: 'tabata' }
    );

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.workout_format).toBe('tabata');
    expect(result.exercises[0]!.sets.map((s) => s.set_number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it('reads this preset’s history without the workout in progress', async () => {
    mockPreset([
      presetExercise(1, BENCH, [presetSet(22, 1, 50, 8)]),
      presetExercise(2, LEG_EXTENSION, [presetSet(11, 1, 35, 12)]),
      presetExercise(3, BENCH, [presetSet(23, 1, 50, 8)]),
    ]);

    await getSuggestedSetTargets('member-1', 'owner-1', 7, SESSION);

    expect(getExerciseStats).toHaveBeenCalledTimes(2);
    expect(getExerciseStats).toHaveBeenCalledWith(
      'member-1',
      BENCH,
      SESSION,
      7
    );
    expect(getExerciseStats).toHaveBeenCalledWith(
      'member-1',
      LEG_EXTENSION,
      SESSION,
      7
    );
    expect(getWorkoutCoachingSignals).toHaveBeenCalledWith(
      'member-1',
      'owner-1',
      [BENCH, LEG_EXTENSION],
      SESSION
    );
    expect(getUserPreferences).toHaveBeenCalledWith('owner-1', 'member-1');
    expect(getPlateInventory).toHaveBeenCalledWith('member-1', 'owner-1');
  });

  it('turns a preset the reader cannot see into a not-found error', async () => {
    vi.mocked(getWorkoutPresetById).mockRejectedValue(
      new Error('Workout preset not found.')
    );

    await expect(
      getSuggestedSetTargets('owner-1', 'owner-1', 7, null)
    ).rejects.toBeInstanceOf(SuggestedTargetsPresetNotFoundError);
  });
});
