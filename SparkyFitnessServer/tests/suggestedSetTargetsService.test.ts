import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SuggestedTargetsPresetNotFoundError,
  SuggestedTargetsPresetTooLargeError,
  getSuggestedSetTargets,
} from '../services/suggestedSetTargetsService.js';
import { getWorkoutPresetById } from '../services/workoutPresetService.js';
import { getUserPreferences } from '../services/preferenceService.js';
import { getExerciseStats } from '../services/exerciseService.js';
import { getWorkoutCoachingSignals } from '../services/adaptiveWorkoutService.js';
import { getPlateInventory } from '../models/plateInventoryRepository.js';
import { getExerciseEquipmentLinks } from '../models/exerciseEquipmentLinkRepository.js';

vi.mock('../services/workoutPresetService.js', () => ({
  getWorkoutPresetById: vi.fn(),
}));
vi.mock('../services/preferenceService.js', () => ({
  getUserPreferences: vi.fn(),
}));
vi.mock('../models/trainingBreakRepository.js', () => ({
  listTrainingBreaks: async () => [],
}));
vi.mock('../services/exerciseService.js', () => ({
  getExerciseStats: vi.fn(),
}));
vi.mock('../services/adaptiveWorkoutService.js', () => ({
  getWorkoutCoachingSignals: vi.fn(),
}));
vi.mock('../models/exerciseEquipmentLinkRepository.js', () => ({
  getExerciseEquipmentLinks: vi.fn(),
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
  vi.mocked(getExerciseEquipmentLinks).mockResolvedValue([]);
  vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
    adaptive_suggestions: true,
    signals: [],
  });
  mockHistory({});
});

describe('getSuggestedSetTargets', () => {
  it('takes last time as it was in manual mode', async () => {
    // A manual preset (as the presets in use so far): last time's 40x15 and
    // 40x14 come back as they were.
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
    // 40 x 0.9 = 36, down to the 2.5 kg plate step.
    expect(result.exercises[0]!.sets[0]!.weight_kg).toBe(35);
  });

  it('steps up to the next weight on the machine stack', async () => {
    mockPreset([
      presetExercise(1, LEG_EXTENSION, [presetSet(11, 1, 35, 12)], {
        ...fixed15,
        machine: {
          id: 'machine-1',
          name: 'Leg extension',
          label: null,
          brand: null,
          notes: null,
          weight_stack: {
            unit: 'kg',
            ranges: [{ from: 5, step: 5, to: 100 }],
            add_ons: [],
          },
        },
      }),
    ]);
    mockHistory({ [LEG_EXTENSION]: [session([[40, 15]])] });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    // +2.5 kg is not on a 5 kg stack: the next position is 45 kg.
    expect(result.exercises[0]).toMatchObject({
      progression: { status: 'PROGRESSION_WEIGHT_INCREASE' },
      increment_kg: 2.5,
    });
    expect(result.exercises[0]!.sets[0]!.weight_kg).toBe(45);
  });

  describe('fixed weights', () => {
    const dumbbells = (from: number, step: number, to: number) => ({
      machine: {
        id: 'rack-1',
        kind: 'fixed_weight',
        name: 'Dumbbells rack 1',
        label: null,
        brand: null,
        notes: null,
        weight_stack: { unit: 'kg', ranges: [{ from, step, to }], add_ons: [] },
      },
    });
    const suggestedFor = async (
      extra: Record<string, unknown>,
      lastKg: number
    ) => {
      mockPreset([
        presetExercise(1, LEG_EXTENSION, [presetSet(11, 1, 20, 12)], extra),
      ]);
      mockHistory({ [LEG_EXTENSION]: [session([[lastKg, 15]])] });
      const result = await getSuggestedSetTargets(
        'owner-1',
        'owner-1',
        7,
        null
      );
      return result.exercises[0]!.sets[0]!.weight_kg;
    };

    it('suggests nothing heavier than the heaviest of the set', async () => {
      // Last time 20 kg from another rack; this one ends at 10.
      const rack = dumbbells(1, 1, 10);
      expect(await suggestedFor({ ...fixed15, ...rack }, 20)).toBe(10);
      expect(
        await suggestedFor({ progression_mode: 'manual', ...rack }, 20)
      ).toBe(10);
    });

    it('suggests nothing lighter than the lightest of the set', async () => {
      expect(
        await suggestedFor(
          { progression_mode: 'manual', ...dumbbells(7.5, 2.5, 50) },
          5
        )
      ).toBe(7.5);
    });

    it('leaves a machine loaded above its stack as it was', async () => {
      const { machine } = dumbbells(1, 1, 10);
      expect(
        await suggestedFor(
          {
            progression_mode: 'manual',
            machine: { ...machine, kind: 'machine' },
          },
          20
        )
      ).toBe(20);
    });
  });

  it('applies an adaptive signal to its own exercise only', async () => {
    mockPreset([
      presetExercise(1, LEG_EXTENSION, [presetSet(11, 1, 35, 12)]),
      presetExercise(2, BENCH, [presetSet(22, 1, 50, 8)]),
    ]);
    mockHistory({
      [LEG_EXTENSION]: [session([[40, 12]])],
      [BENCH]: [session([[50, 8]])],
    });
    vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
      adaptive_suggestions: true,
      signals: [
        {
          exercise_id: LEG_EXTENSION,
          last_performed_date: '2026-12-15',
          days_since_last_performed: 2,
          last_difficulty: 'too_hard',
          last_pain: null,
          too_easy_streak: 0,
          too_hard_streak: 2,
          pain_streak: 0,
          avg_rpe: null,
          avg_rir: null,
          sessions_in_variation_window: 2,
        },
      ],
    });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises[0]!.adaptive).toMatchObject({
      kind: 'reduce',
      reason: 'too_hard_repeated',
    });
    expect(result.exercises[0]!.sets[0]!.weight_kg).toBe(35);
    expect(result.exercises[1]!.adaptive.kind).toBe('none');
    expect(result.exercises[1]!.sets[0]!.weight_kg).toBe(50);
  });

  it('keeps planned barbell warm-ups at or above the bar from the inventory', async () => {
    mockPreset([
      presetExercise(
        1,
        BENCH,
        [presetSet(21, 1, 20, 10, 'warmup'), presetSet(22, 2, 60, 8)],
        { equipment: ['barbell'] }
      ),
    ]);
    // Today's working weight is 40 kg: the warm-up planned at a third of
    // the working weight would be 13.3 kg, under any bar.
    mockHistory({ [BENCH]: [session([[40, 8]])] });

    const standard = await getSuggestedSetTargets(
      'owner-1',
      'owner-1',
      7,
      null
    );
    vi.mocked(getPlateInventory).mockResolvedValue({
      id: 'inventory-1',
      user_id: 'owner-1',
      weight_unit: 'kg',
      bars: [{ id: 'bar-1', name: null, kind: 'barbell', weight: 15 }],
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    } as unknown as Awaited<ReturnType<typeof getPlateInventory>>);
    const ownBar = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(standard.exercises[0]!.sets[0]!.weight_kg).toBe(20);
    expect(ownBar.exercises[0]!.sets[0]!.weight_kg).toBe(15);
  });

  it('keeps planned warm-ups at or above the bar remembered for the exercise', async () => {
    mockPreset([
      presetExercise(
        1,
        BENCH,
        [presetSet(21, 1, 20, 10, 'warmup'), presetSet(22, 2, 60, 8)],
        { equipment: ['barbell'] }
      ),
    ]);
    mockHistory({ [BENCH]: [session([[40, 8]])] });
    vi.mocked(getPlateInventory).mockResolvedValue({
      id: 'inventory-1',
      user_id: 'owner-1',
      weight_unit: 'kg',
      bars: [
        { id: 'bar-1', name: null, kind: 'barbell', weight: 15 },
        { id: 'ssb', name: 'Safety squat bar', kind: 'barbell', weight: 25 },
      ],
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    } as unknown as Awaited<ReturnType<typeof getPlateInventory>>);

    const suggested = await getSuggestedSetTargets(
      'owner-1',
      'owner-1',
      7,
      null
    );
    vi.mocked(getExerciseEquipmentLinks).mockResolvedValue([
      { exercise_id: BENCH, bar_id: 'ssb', gym_machine_id: null },
    ] as Awaited<ReturnType<typeof getExerciseEquipmentLinks>>);
    const remembered = await getSuggestedSetTargets(
      'owner-1',
      'owner-1',
      7,
      null
    );

    expect(suggested.exercises[0]!.sets[0]!.weight_kg).toBe(15);
    expect(remembered.exercises[0]!.sets[0]!.weight_kg).toBe(25);
    expect(getExerciseEquipmentLinks).toHaveBeenCalledWith(
      'owner-1',
      'owner-1'
    );
  });

  it('reads at most five exercises’ history at a time', async () => {
    const ids = Array.from(
      { length: 12 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    );
    mockPreset(
      ids.map((id, i) => presetExercise(i + 1, id, [presetSet(i, 1, 20, 10)]))
    );
    let inFlight = 0;
    let maxInFlight = 0;
    vi.mocked(getExerciseStats).mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return { bestSet: null, lastSet: null, recentSessions: [] };
    });

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(getExerciseStats).toHaveBeenCalledTimes(12);
    expect(maxInFlight).toBe(5);
    expect(result.exercises).toHaveLength(12);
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
    // A round with no planned time works for Tabata's 20 seconds.
    expect(result.exercises[0]!.sets.map((s) => s.duration)).toEqual(
      Array(8).fill(20)
    );
  });

  it('expands an EMOM preset to one round per minute of the time cap', async () => {
    mockPreset(
      [
        presetExercise(1, BENCH, [
          presetSet(22, 1, 16, 10),
          presetSet(23, 2, 20, 8),
        ]),
      ],
      { workout_format: 'emom', time_cap_seconds: 300 }
    );

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(
      result.exercises[0]!.sets.map((s) => [s.set_number, s.weight_kg, s.reps])
    ).toEqual([
      [1, 16, 10],
      [2, 20, 8],
      [3, 16, 10],
      [4, 20, 8],
      [5, 16, 10],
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
      7,
      []
    );
    expect(getExerciseStats).toHaveBeenCalledWith(
      'member-1',
      LEG_EXTENSION,
      SESSION,
      7,
      []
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

  it('refuses an EMOM preset whose rounds would exceed the set limit, before building anything', async () => {
    mockPreset([presetExercise(1, BENCH, [presetSet(22, 1, 20, 10)])], {
      workout_format: 'emom',
      time_cap_seconds: 2147483647,
    });

    await expect(
      getSuggestedSetTargets('owner-1', 'owner-1', 7, null)
    ).rejects.toBeInstanceOf(SuggestedTargetsPresetTooLargeError);
    expect(getExerciseStats).not.toHaveBeenCalled();
    expect(getWorkoutCoachingSignals).not.toHaveBeenCalled();
  });

  it('still works out a long EMOM inside the limit', async () => {
    // Four hours of rounds for twenty exercises: 4800 sets.
    const ids = Array.from(
      { length: 20 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    );
    mockPreset(
      ids.map((id, i) => presetExercise(i + 1, id, [presetSet(i, 1, 20, 10)])),
      { workout_format: 'emom', time_cap_seconds: 4 * 60 * 60 }
    );

    const result = await getSuggestedSetTargets('owner-1', 'owner-1', 7, null);

    expect(result.exercises).toHaveLength(20);
    expect(result.exercises[0]!.sets).toHaveLength(240);
  });

  it('refuses a preset with more than 100 different exercises', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    );
    mockPreset(
      ids.map((id, i) => presetExercise(i + 1, id, [presetSet(i, 1, 20, 10)]))
    );

    await expect(
      getSuggestedSetTargets('owner-1', 'owner-1', 7, null)
    ).rejects.toBeInstanceOf(SuggestedTargetsPresetTooLargeError);
    expect(getExerciseStats).not.toHaveBeenCalled();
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
