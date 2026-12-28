import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_MUSCLES,
  type WorkoutPresetExerciseResponse,
} from '@workspace/shared';
import {
  getActivePlanPresetIds,
  getExerciseFacts,
  getPerformedExercises,
  getPlannedSessionContext,
  type PerformedExerciseRow,
} from '../models/sessionAdjustmentRepository.js';
import {
  getAdaptiveSuggestionsSetting,
  getSessionAdjustmentsSetting,
} from '../models/workoutFeedbackRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { loadMuscleRecovery } from '../services/muscleRecoveryService.js';
import { buildFitnessFatigue } from '../services/reportService.js';
import { getRunAhead } from '../services/runAheadService.js';
import {
  PlannedWorkoutNotFoundError,
  getSessionAdjustment,
} from '../services/sessionAdjustmentService.js';

vi.mock('../models/sessionAdjustmentRepository.js');
vi.mock('../models/workoutFeedbackRepository.js', () => ({
  getAdaptiveSuggestionsSetting: vi.fn(),
  getSessionAdjustmentsSetting: vi.fn(),
}));
vi.mock('../models/workoutPlanTemplateRepository.js', () => ({ default: {} }));
vi.mock('../models/workoutPresetRepository.js', () => ({
  default: { getWorkoutPresetById: vi.fn() },
}));
vi.mock('../services/exerciseAlternativesService.js', () => ({
  ALTERNATIVES_RECENCY_DAYS: 90,
}));
vi.mock('../services/muscleRecoveryService.js', () => ({
  loadMuscleRecovery: vi.fn(),
}));
vi.mock('../services/runAheadService.js', () => ({ getRunAhead: vi.fn() }));
vi.mock('../services/reportService.js', () => ({
  buildFitnessFatigue: vi.fn(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'America/New_York'),
}));

const NOW = new Date('2026-12-21T02:00:00Z');
const MUSCLES: Record<string, string> = {
  bench: 'chest',
  row: 'middle back',
  calf: 'calves',
  curl: 'biceps',
  shrug: 'traps',
  press: 'shoulders',
  squat: 'quadriceps',
  rdl: 'hamstrings',
};

function exercise(name: string, id: number): WorkoutPresetExerciseResponse {
  return {
    id,
    exercise_id: name,
    exercise_name: name,
    image_url: null,
    category: 'strength',
    modality: 'weight_reps',
    superset_group: null,
    equipment: ['barbell'],
    sets: [1, 2, 3].map((n) => ({
      id: n,
      set_number: n,
      set_type: 'normal',
      reps: 8,
      weight: 50,
      duration: null,
      distance: null,
      rest_time: 90,
      notes: null,
    })),
  };
}

const presets: Record<number, object> = {
  1: {
    id: 1,
    workout_format: 'standard',
    exercises: ['bench', 'row', 'calf', 'curl'].map(exercise),
  },
  2: { id: 2, workout_format: 'standard', exercises: ['press'].map(exercise) },
  4: {
    id: 4,
    workout_format: 'standard',
    exercises: ['squat', 'bench', 'rdl'].map(exercise),
  },
  3: { id: 3, workout_format: 'emom', exercises: ['bench'].map(exercise) },
};

function performed(
  overrides: Partial<PerformedExerciseRow> = {}
): PerformedExerciseRow {
  return {
    id: 'shrug',
    name: 'shrug',
    category: 'strength',
    modality: 'weight_reps',
    primary_muscles: ['traps'],
    secondary_muscles: [],
    equipment: ['barbell'],
    source: 'Sparky',
    edited: true,
    session: null,
    sets: [
      {
        set_type: 'normal',
        reps: 12,
        weight: 70,
        duration: null,
        distance: null,
        rest_time: 60,
        completed_at: null,
        started_at: null,
      },
    ],
    ...overrides,
  };
}

const adjust = (request: Parameters<typeof getSessionAdjustment>[2]) =>
  getSessionAdjustment('owner-1', 'delegate-1', request, NOW);

describe('getSessionAdjustment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAdaptiveSuggestionsSetting).mockResolvedValue(true);
    vi.mocked(getSessionAdjustmentsSetting).mockResolvedValue(true);
    vi.mocked(getPlannedSessionContext).mockResolvedValue({
      workout_preset_id: 1,
      session_assignments: 1,
      plan_preset_ids: [1, 2],
    });
    vi.mocked(getActivePlanPresetIds).mockResolvedValue([]);
    vi.mocked(getPerformedExercises).mockResolvedValue([]);
    vi.mocked(getExerciseFacts).mockImplementation(async (_u, _a, ids) =>
      ids.map((id) => ({
        id,
        category: 'strength',
        modality: 'weight_reps',
        primary_muscles: [MUSCLES[id] ?? ''],
        secondary_muscles: [],
        equipment: ['barbell'],
      }))
    );
    vi.mocked(workoutPresetRepository.getWorkoutPresetById).mockImplementation(
      async (id) => presets[Number(id)]
    );
    vi.mocked(loadMuscleRecovery).mockResolvedValue({
      recovery: {
        muscles: CANONICAL_MUSCLES.map((muscle) => ({
          muscle,
          label: muscle === 'calves' ? 'tired' : 'fresh',
          last_trained_date: null,
          cause: muscle === 'calves' ? 'running' : null,
        })),
        unknown_exercises: [],
      },
      entries: [],
    });
  });

  it("swaps in an exercise from the plan's other workout, with its sets", async () => {
    vi.mocked(getPerformedExercises).mockResolvedValue([performed()]);
    const result = await adjust({ workout_plan_assignment_id: 9 });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({
      position: 2,
      kind: 'replace',
      replacement: { exercise_id: 'press', sets: [{ reps: 8 }, {}, {}] },
    });
  });

  it('uses the last performance for one from the diary', async () => {
    vi.mocked(getPerformedExercises).mockResolvedValue([
      performed(),
      performed({ sets: [] }),
    ]);
    const result = await adjust({ workout_preset_id: 1 });
    expect(result.changes[0]?.replacement).toMatchObject({
      exercise_id: 'shrug',
      sets: [{ set_number: 1, reps: 12, weight: 70 }],
    });
    expect(getPerformedExercises).toHaveBeenCalledWith(
      'owner-1',
      'delegate-1',
      '2026-09-21',
      '2026-12-20'
    );
  });

  it('does not count a prefilled plan row as something done', async () => {
    vi.mocked(getPerformedExercises).mockResolvedValue([
      performed({
        edited: false,
        source: 'Workout Plan',
        session: {
          source: 'Workout Plan',
          finished_at: null,
          edited: false,
          has_plan_assignment: true,
          sets: [],
        },
      }),
    ]);
    const result = await adjust({ workout_preset_id: 1 });
    expect(result.changes[0]?.kind).toBe('skip');
  });

  describe('a run ahead', () => {
    const reasons = async (actor: string, presetId = 4) =>
      (
        await getSessionAdjustment(
          'owner-1',
          actor,
          { workout_preset_id: presetId },
          NOW
        )
      ).changes.map((c) => c.reason);
    beforeEach(() => {
      vi.mocked(getRunAhead).mockResolvedValue({ kind: 'long', days_ahead: 1 });
    });

    it('suggests lighter legs to the owner', async () => {
      expect(await reasons('owner-1')).toEqual(['run_ahead', 'run_ahead']);
      expect(getRunAhead).toHaveBeenCalledWith('owner-1', '2026-12-20');
    });

    it('is neither read nor hinted at for someone acting for them', async () => {
      expect(await reasons('delegate-1')).toEqual([]);
      expect(getRunAhead).not.toHaveBeenCalled();
    });

    it('is not looked up without a heavy leg session', async () => {
      await reasons('owner-1', 1);
      expect(getRunAhead).not.toHaveBeenCalled();
    });

    it('keeps the other suggestions when it cannot be read', async () => {
      vi.mocked(getRunAhead).mockRejectedValue(new Error('boom'));
      expect(await reasons('owner-1')).toEqual([]);
    });
  });

  describe('low readiness', () => {
    const readiness = (level: 'low' | 'moderate' | 'noData') =>
      vi.mocked(buildFitnessFatigue).mockResolvedValue({
        readiness: { level },
      } as Awaited<ReturnType<typeof buildFitnessFatigue>>);
    const reasons = async (actor: string) =>
      (
        await getSessionAdjustment(
          'owner-1',
          actor,
          { workout_preset_id: 1 },
          NOW
        )
      ).changes.map((c) => c.reason);

    it('suggests holding back to the owner, for their own day', async () => {
      readiness('low');
      expect(await reasons('owner-1')).toEqual([
        'low_readiness',
        'low_readiness',
        'muscle_tired',
        'low_readiness',
      ]);
      expect(buildFitnessFatigue).toHaveBeenCalledWith('owner-1', '2026-12-20');
    });

    it('is neither read nor hinted at for someone acting for them', async () => {
      readiness('low');
      expect(await reasons('delegate-1')).toEqual(['muscle_tired']);
      expect(buildFitnessFatigue).not.toHaveBeenCalled();
    });

    it.each(['moderate', 'noData'] as const)(
      'changes nothing when it is %s',
      async (level) => {
        readiness(level);
        expect(await reasons('owner-1')).toEqual(['muscle_tired']);
      }
    );

    it('keeps the other suggestions when it cannot be read', async () => {
      vi.mocked(buildFitnessFatigue).mockRejectedValue(new Error('boom'));
      expect(await reasons('owner-1')).toEqual(['muscle_tired']);
    });
  });

  it("applies today's corrections", async () => {
    const result = await adjust({
      workout_preset_id: 1,
      corrections: { calves: 'fresh' },
    });
    expect(result).toMatchObject({ available: true, changes: [] });
  });

  it.each([
    [
      'the setting is off',
      () => vi.mocked(getAdaptiveSuggestionsSetting).mockResolvedValue(false),
    ],
    [
      'only these suggestions are off',
      () => vi.mocked(getSessionAdjustmentsSetting).mockResolvedValue(false),
    ],
    [
      'the session has several assignments',
      () =>
        vi.mocked(getPlannedSessionContext).mockResolvedValue({
          workout_preset_id: 1,
          session_assignments: 2,
          plan_preset_ids: [1],
        }),
    ],
    [
      'the assignment is a single exercise',
      () =>
        vi.mocked(getPlannedSessionContext).mockResolvedValue({
          workout_preset_id: null,
          session_assignments: 1,
          plan_preset_ids: [],
        }),
    ],
    [
      'the workout is an EMOM',
      () =>
        vi.mocked(getPlannedSessionContext).mockResolvedValue({
          workout_preset_id: 3,
          session_assignments: 1,
          plan_preset_ids: [3],
        }),
    ],
  ])('suggests nothing when %s', async (_label, arrange) => {
    arrange();
    expect(
      await adjust({ workout_plan_assignment_id: 9, minutes: 10 })
    ).toEqual({
      available: false,
      changes: [],
      fits_time: null,
      estimated_minutes: null,
    });
  });

  it('reports a workout or assignment that is not there', async () => {
    await expect(adjust({ workout_preset_id: 44 })).rejects.toBeInstanceOf(
      PlannedWorkoutNotFoundError
    );
    vi.mocked(getPlannedSessionContext).mockResolvedValue(null);
    await expect(
      adjust({ workout_plan_assignment_id: 9 })
    ).rejects.toBeInstanceOf(PlannedWorkoutNotFoundError);
  });
});
