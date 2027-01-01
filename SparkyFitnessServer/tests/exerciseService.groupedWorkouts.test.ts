import {
  vi,
  type Mock,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { getClient } from '../db/poolManager.js';
import exerciseDb from '../models/exercise.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import calorieCalculationService from '../services/CalorieCalculationService.js';
import { resolveExerciseIdToUuid } from '../utils/uuidUtils.js';
import {
  getGroupedExerciseSessionById,
  getGroupedExerciseSessionByIdWithClient,
} from '../services/exerciseEntryHistoryService.js';
import exerciseService from '../services/exerciseService.js';
import { canEditGroupedWorkout } from '@workspace/shared';
import * as workoutTelemetryRepository from '../models/workoutTelemetryRepository.js';
vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock(
  '../services/exerciseCalorieLinkService.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    captureSessionCalorieLinkWithClient: vi.fn().mockResolvedValue(null),
    restoreSessionCalorieLinkWithClient: vi.fn(),
  })
);
vi.mock('../models/exerciseRepository', () => ({}));
vi.mock('../models/exercise', () => ({
  default: {
    getExerciseById: vi.fn(),
  },
}));
vi.mock('../models/exerciseEntry', () => ({
  default: {
    _createExerciseEntryWithClient: vi.fn(),
    _updateExerciseEntryWithClient: vi.fn(),
    _deleteExerciseEntryWithClient: vi.fn(),
    _reconcileExerciseEntrySetsWithClient: vi.fn(),
    deleteExerciseEntriesByPresetEntryIdWithClient: vi.fn(),
    updateExerciseEntriesDateByPresetEntryIdWithClient: vi.fn(),
    getWorkoutPlanAssignmentIdByPresetEntryIdWithClient: vi.fn(),
  },
}));
vi.mock('../models/activityDetailsRepository', () => ({
  default: {
    _deleteActivityDetailsByEntryIdAndProviderWithClient: vi.fn(),
    _createActivityDetailWithClient: vi.fn(),
  },
}));
vi.mock('../models/exercisePresetEntryRepository.js', () => ({
  default: {
    createExercisePresetEntryWithClient: vi.fn(),
    updateExercisePresetEntryWithClient: vi.fn(),
    getExercisePresetEntryById: vi.fn(),
  },
}));
vi.mock('../models/userRepository', () => ({}));
vi.mock('../models/preferenceRepository', () => ({}));
vi.mock('../models/workoutPresetRepository', () => ({
  default: {
    getWorkoutPresetById: vi.fn(),
  },
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));
vi.mock('../integrations/wger/wgerService', () => ({}));
vi.mock('../integrations/nutritionix/nutritionixService', () => ({}));
vi.mock('../integrations/freeexercisedb/FreeExerciseDBService', () => ({}));
vi.mock('../models/measurementRepository', () => ({}));
vi.mock('../utils/imageDownloader', () => ({
  downloadImage: vi.fn(),
}));
vi.mock('../services/CalorieCalculationService', () => ({
  default: {
    estimateCaloriesBurnedPerHour: vi.fn(),
  },
}));
vi.mock('../utils/uuidUtils', () => ({
  isValidUuid: vi.fn(),
  resolveExerciseIdToUuid: vi.fn(),
}));
vi.mock('../models/familyAccessRepository', () => ({
  checkFamilyAccessPermission: vi.fn(),
}));
vi.mock('../services/exerciseEntryHistoryService', () => ({
  getGroupedExerciseSessionById: vi.fn(),
  getGroupedExerciseSessionByIdWithClient: vi.fn(),
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  getHrZonesForExerciseEntryWithClient: vi.fn().mockResolvedValue([]),
  _bulkInsertExerciseEntryHrZonesWithClient: vi.fn().mockResolvedValue([]),
}));
describe('exerciseService grouped workouts', () => {
  const client = {
    query: vi.fn(),
    release: vi.fn(),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    getClient.mockResolvedValue(client);
    client.query.mockResolvedValue({});
    // Manual/sparky tests don't care about workout plan assignments; default
    // to "not from a plan" so every existing test keeps passing unchanged.
    // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
    exerciseEntryDb.getWorkoutPlanAssignmentIdByPresetEntryIdWithClient.mockResolvedValue(
      null
    );
    vi.mocked(workoutTelemetryRepository.getHrZonesForExerciseEntryWithClient)
      .mockReset()
      .mockResolvedValue([]);
    vi.mocked(
      workoutTelemetryRepository._bulkInsertExerciseEntryHrZonesWithClient
    )
      .mockReset()
      .mockResolvedValue([]);
  });
  it('rolls back grouped workout creation when a child insert fails', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    workoutPresetRepository.getWorkoutPresetById.mockResolvedValue({
      id: 42,
      name: 'Push Day',
      description: 'Preset',
      exercises: [
        {
          exercise_id: 'exercise-1',
          sort_order: 0,
          sets: [],
        },
      ],
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.createExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    resolveExerciseIdToUuid.mockResolvedValue(
      '11111111-1111-4111-8111-111111111111'
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exerciseDb.getExerciseById.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Bench Press',
      calories_per_hour: 300,
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
      300
    );
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    exerciseEntryDb._createExerciseEntryWithClient.mockRejectedValue(
      new Error('child insert failed')
    );
    await expect(
      exerciseService.createGroupedWorkoutSession('user-1', 'actor-1', {
        workout_preset_id: 42,
        entry_date: '2026-03-12',
        source: 'manual',
      })
    ).rejects.toThrow('child insert failed');
    expect(client.query).toHaveBeenCalledWith('BEGIN');
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query).not.toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });
  describe('create with a client-minted id', () => {
    const sessionId = '22222222-2222-4222-8222-222222222222';
    const storedSession = { id: sessionId, name: 'Stored', exercises: [] };
    const request = {
      id: sessionId,
      name: 'Offline Workout',
      entry_date: '2026-03-12',
      source: 'sparky',
      exercises: [],
    };

    it('returns the stored session and creates nothing when the id was already created', async () => {
      vi.mocked(getGroupedExerciseSessionById).mockResolvedValue(
        storedSession as never
      );
      const result = await exerciseService.createOrReplayGroupedWorkoutSession(
        'user-1',
        'actor-1',
        request
      );
      expect(result).toEqual({ session: storedSession, replayed: true });
      expect(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).not.toHaveBeenCalled();
      expect(client.query).not.toHaveBeenCalledWith('BEGIN');
    });

    it('creates the session with the supplied id when it is new', async () => {
      vi.mocked(getGroupedExerciseSessionById).mockResolvedValue(null);
      vi.mocked(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).mockResolvedValue({ id: sessionId } as never);
      vi.mocked(getGroupedExerciseSessionByIdWithClient).mockResolvedValue(
        storedSession as never
      );
      const result = await exerciseService.createOrReplayGroupedWorkoutSession(
        'user-1',
        'actor-1',
        request
      );
      expect(result).toEqual({ session: storedSession, replayed: false });
      const createArgs = vi.mocked(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).mock.calls[0];
      expect(createArgs[2]).toMatchObject({ id: sessionId });
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it('returns the stored session when two copies of the create race', async () => {
      vi.mocked(getGroupedExerciseSessionById)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(storedSession as never);
      vi.mocked(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).mockRejectedValue(
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'exercise_preset_entries_pkey',
        })
      );
      const result = await exerciseService.createOrReplayGroupedWorkoutSession(
        'user-1',
        'actor-1',
        request
      );
      expect(result).toEqual({ session: storedSession, replayed: true });
      expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    });

    it('refuses with 409 when the id belongs to someone else', async () => {
      vi.mocked(getGroupedExerciseSessionById).mockResolvedValue(null);
      vi.mocked(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).mockRejectedValue(
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'exercise_preset_entries_pkey',
        })
      );
      await expect(
        exerciseService.createOrReplayGroupedWorkoutSession(
          'user-1',
          'actor-1',
          request
        )
      ).rejects.toMatchObject({ status: 409 });
    });

    it('does not look anything up when the request carries no id', async () => {
      vi.mocked(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).mockResolvedValue({ id: 'preset-entry-1' } as never);
      vi.mocked(getGroupedExerciseSessionByIdWithClient).mockResolvedValue(
        storedSession as never
      );
      const result = await exerciseService.createOrReplayGroupedWorkoutSession(
        'user-1',
        'actor-1',
        {
          name: 'Plain',
          entry_date: '2026-03-12',
          source: 'manual',
          exercises: [],
        }
      );
      expect(result.replayed).toBe(false);
      expect(getGroupedExerciseSessionById).not.toHaveBeenCalled();
      const createArgs = vi.mocked(
        exercisePresetEntryRepository.createExercisePresetEntryWithClient
      ).mock.calls[0];
      expect(createArgs[2]).toMatchObject({ id: null });
    });
  });
  it('persists superset_group on freeform grouped workout creation', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.createExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
      id,
      name: 'Test Exercise',
      calories_per_hour: 300,
    }));
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
      300
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
      entry: { id: 'new-entry' },
      operation: 'created',
    });

    await exerciseService.createGroupedWorkoutSession('user-1', 'actor-1', {
      name: 'Superset Day',
      entry_date: '2026-03-12',
      source: 'manual',
      exercises: [
        {
          exercise_id: '11111111-1111-4111-8111-111111111111',
          sort_order: 0,
          duration_minutes: 0,
          superset_group: 1,
          sets: [],
        },
        {
          exercise_id: '22222222-2222-4222-8222-222222222222',
          sort_order: 1,
          duration_minutes: 0,
          sets: [],
        },
      ],
    });

    const createCalls = vi.mocked(
      exerciseEntryDb._createExerciseEntryWithClient
    ).mock.calls;
    expect(createCalls[0][2]).toMatchObject({ superset_group: 1 });
    expect(createCalls[1][2]).toMatchObject({ superset_group: null });
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });
  it('honors client-provided calories_burned on freeform grouped workout creation', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.createExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
      id,
      name: 'Test Exercise',
      calories_per_hour: 300,
    }));
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
      300
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
      entry: { id: 'new-entry' },
      operation: 'created',
    });

    await exerciseService.createGroupedWorkoutSession('user-1', 'actor-1', {
      name: 'Manual Cal Day',
      entry_date: '2026-03-12',
      source: 'manual',
      exercises: [
        {
          exercise_id: '11111111-1111-4111-8111-111111111111',
          sort_order: 0,
          duration_minutes: 0,
          calories_burned: 250,
          sets: [],
        },
        {
          exercise_id: '22222222-2222-4222-8222-222222222222',
          sort_order: 1,
          duration_minutes: 0,
          sets: [],
        },
      ],
    });

    const createCalls = vi.mocked(
      exerciseEntryDb._createExerciseEntryWithClient
    ).mock.calls;
    expect(createCalls[0][2]).toMatchObject({ calories_burned: 250 });
    expect(createCalls[1][2]).toMatchObject({ calories_burned: 0 });
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });
  it('copies superset_group from preset exercises when starting from a preset', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    workoutPresetRepository.getWorkoutPresetById.mockResolvedValue({
      id: 42,
      name: 'Push Day',
      description: 'Preset',
      exercises: [
        {
          exercise_id: '11111111-1111-4111-8111-111111111111',
          sort_order: 0,
          superset_group: 1,
          sets: [],
        },
        {
          exercise_id: '22222222-2222-4222-8222-222222222222',
          sort_order: 1,
          superset_group: null,
          sets: [],
        },
      ],
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.createExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
      id,
      name: 'Test Exercise',
      calories_per_hour: 300,
    }));
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
      300
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
      entry: { id: 'new-entry' },
      operation: 'created',
    });

    await exerciseService.createGroupedWorkoutSession('user-1', 'actor-1', {
      workout_preset_id: 42,
      entry_date: '2026-03-12',
      source: 'manual',
    });

    const createCalls = vi.mocked(
      exerciseEntryDb._createExerciseEntryWithClient
    ).mock.calls;
    expect(createCalls[0][2]).toMatchObject({ superset_group: 1 });
    expect(createCalls[1][2]).toMatchObject({ superset_group: null });
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('tags the entry to the preset but uses client-supplied exercises when both are given', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    workoutPresetRepository.getWorkoutPresetById.mockResolvedValue({
      id: 42,
      name: 'Push Day',
      description: 'Preset',
      // The preset's own stored structure — must NOT be what gets created.
      exercises: [
        {
          exercise_id: '11111111-1111-4111-8111-111111111111',
          sort_order: 0,
          superset_group: 1,
          sets: [],
        },
      ],
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.createExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
    // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist on ty... Remove this comment to see the full error message
    exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
      id,
      name: 'Test Exercise',
      calories_per_hour: 300,
    }));
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
      300
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
      entry: { id: 'new-entry' },
      operation: 'created',
    });

    // The client (e.g. a live workout) supplies its own single exercise,
    // distinct from the preset's stored two-exercise structure.
    await exerciseService.createGroupedWorkoutSession('user-1', 'actor-1', {
      workout_preset_id: 42,
      entry_date: '2026-03-12',
      source: 'sparky',
      name: 'Live Workout',
      exercises: [
        {
          exercise_id: '33333333-3333-4333-8333-333333333333',
          sort_order: 0,
          superset_group: null,
          duration_minutes: 5,
          sets: [],
        },
      ],
    });

    // The entry is tagged to the preset for stats scoping...
    expect(
      exercisePresetEntryRepository.createExercisePresetEntryWithClient
    ).toHaveBeenCalledWith(
      client,
      'user-1',
      expect.objectContaining({ workout_preset_id: 42 }),
      'actor-1'
    );

    // ...but the created child entry is the client-supplied exercise, not the
    // preset's stored one, and keeps the client's own source ('sparky', not
    // 'Workout Preset') so the session stays nested-edit-able afterward.
    const taggedCreateCalls = vi.mocked(
      exerciseEntryDb._createExerciseEntryWithClient
    ).mock.calls;
    expect(taggedCreateCalls).toHaveLength(1);
    expect(taggedCreateCalls[0][2]).toMatchObject({
      exercise_id: '33333333-3333-4333-8333-333333333333',
      superset_group: null,
    });
    expect(taggedCreateCalls[0][4]).toBe('sparky');
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('propagates entry_date changes to existing child entries on header-only updates', async () => {
    getGroupedExerciseSessionByIdWithClient
      // @ts-expect-error TS(2339): Property 'mockResolvedValueOnce' does not exist on... Remove this comment to see the full error message
      .mockResolvedValueOnce({
        type: 'preset',
        id: 'preset-entry-1',
        entry_date: '2026-03-12',
        workout_preset_id: null,
        name: 'Morning Workout',
        description: null,
        notes: null,
        source: 'manual',
        total_duration_minutes: 0,
        exercises: [],
        activity_details: [],
      })
      .mockResolvedValueOnce({
        type: 'preset',
        id: 'preset-entry-1',
        entry_date: '2026-03-13',
        workout_preset_id: null,
        name: 'Morning Workout',
        description: null,
        notes: null,
        source: 'manual',
        total_duration_minutes: 0,
        exercises: [],
        activity_details: [],
      });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    const result = await exerciseService.updateGroupedWorkoutSession(
      'user-1',
      'actor-1',
      'preset-entry-1',
      { entry_date: '2026-03-13' }
    );
    expect(
      exerciseEntryDb.updateExerciseEntriesDateByPresetEntryIdWithClient
    ).toHaveBeenCalledWith(
      client,
      'user-1',
      'preset-entry-1',
      '2026-03-13',
      'actor-1'
    );
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    // @ts-expect-error
    expect(result.entry_date).toBe('2026-03-13');
  });
  it('rejects nested child edits for synced grouped workouts and rolls back', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    getGroupedExerciseSessionByIdWithClient.mockResolvedValue({
      type: 'preset',
      id: 'preset-entry-1',
      entry_date: '2026-03-12',
      workout_preset_id: null,
      name: 'Imported Workout',
      description: null,
      notes: null,
      source: 'garmin',
      total_duration_minutes: 0,
      exercises: [],
      activity_details: [],
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
      { id: 'preset-entry-1' }
    );
    await expect(
      exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              exercise_id: '11111111-1111-4111-8111-111111111111',
              sort_order: 0,
              duration_minutes: 0,
              sets: [],
            },
          ],
        }
      )
    ).rejects.toMatchObject({
      status: 409,
      message:
        'Nested exercise editing is only supported for manual, sparky, or workout plan sessions.',
    });
    expect(
      exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
    ).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });

  describe('stable-id reconcile path', () => {
    const exerciseAId = '22222222-2222-4222-8222-222222222222';
    const exerciseBId = '33333333-3333-4333-8333-333333333333';
    const existingSession = {
      type: 'preset' as const,
      id: 'preset-entry-1',
      entry_date: '2026-03-12',
      workout_preset_id: null,
      name: 'Leg Day',
      description: null,
      notes: null,
      source: 'manual',
      total_duration_minutes: 0,
      exercises: [
        {
          id: 'entry-a',
          exercise_id: exerciseAId,
          sort_order: 0,
          sets: [{ id: 1, set_number: 1, reps: 10, weight: 100 }],
        },
        {
          id: 'entry-b',
          exercise_id: exerciseBId,
          sort_order: 1,
          sets: [{ id: 2, set_number: 1, reps: 5, weight: 200 }],
        },
      ],
      activity_details: [],
    };

    const setupExistingSession = () => {
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(existingSession)
        .mockResolvedValueOnce(existingSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
        id,
        name: 'Test Exercise',
        calories_per_hour: 600,
      }));
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
        600
      );
    };

    it('saves an edit to an exercise whose library row has been deleted', async () => {
      setupExistingSession();
      // The library row is gone, so a lookup by id finds nothing. This used to
      // throw 'Exercise not found for snapshot.' from
      // prepareExerciseEntryForCreate, which made a preserved workout readable
      // but permanently uneditable.
      vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(null);

      await expect(
        exerciseService.updateGroupedWorkoutSession(
          'user-1',
          'actor-1',
          'preset-entry-1',
          {
            exercises: [
              {
                id: 'entry-a',
                exercise_id: null,
                sort_order: 0,
                duration_minutes: 30,
                sets: [{ id: 1, set_number: 1, reps: 12, weight: 100 }],
              },
            ],
          }
        )
      ).resolves.toBeDefined();

      const [updateCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(updateCall[3]).toMatchObject({ exercise_id: null });
      // Nothing to re-snapshot from, so the snapshot columns are left absent
      // and the model keeps whatever the entry already stores.
      expect(updateCall[3]).not.toHaveProperty('exercise_name');
      // Calories likewise: undefined preserves the stored value rather than
      // zeroing it out.
      expect(
        (updateCall[3] as { calories_burned?: number }).calories_burned
      ).toBeUndefined();
    });

    it('still rejects an edit naming an exercise id that does not exist', async () => {
      setupExistingSession();
      vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(null);

      // A null id means "preserved entry"; a non-null id that resolves to
      // nothing is a genuine bad request and must not be papered over.
      await expect(
        exerciseService.updateGroupedWorkoutSession(
          'user-1',
          'actor-1',
          'preset-entry-1',
          {
            exercises: [
              {
                id: 'entry-a',
                exercise_id: 'no-such-exercise',
                sort_order: 0,
                duration_minutes: 30,
                sets: [],
              },
            ],
          }
        )
      ).rejects.toMatchObject({ message: 'Exercise not found.', status: 404 });
    });

    it('updates values via reconcile without deleting existing rows', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [{ id: 1, set_number: 1, reps: 10, weight: 110 }],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [{ id: 2, set_number: 1, reps: 5, weight: 200 }],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).not.toHaveBeenCalled();
      expect(
        exerciseEntryDb._deleteExerciseEntryWithClient
      ).not.toHaveBeenCalled();
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledTimes(2);
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenNthCalledWith(
        1,
        client,
        'entry-a',
        'user-1',
        expect.objectContaining({
          exercise_id: exerciseAId,
          entry_date: '2026-03-12',
        }),
        'actor-1',
        'manual'
      );
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-a', [
        { id: 1, set_number: 1, reps: 10, weight: 110 },
      ]);
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-b', [
        { id: 2, set_number: 1, reps: 5, weight: 200 },
      ]);
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it('derives entry distance from set distances via reconcile', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              sets: [{ id: 1, set_number: 1, duration: 1800, distance: 5.2 }],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [{ id: 2, set_number: 1, reps: 5, weight: 200 }],
            },
          ],
        }
      );

      const [firstCall, secondCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({ distance: 5.2 });
      // A distance-less strength entry with no prior distance stays null.
      expect(secondCall[3]).toMatchObject({ distance: null });
    });

    it('preserves existing entry distance when reconcile sets carry none', async () => {
      setupExistingSession();
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      const sessionWithDistance = {
        ...existingSession,
        exercises: [
          { ...existingSession.exercises[0], distance: 7.5 },
          existingSession.exercises[1],
        ],
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(sessionWithDistance)
        .mockResolvedValueOnce(sessionWithDistance);

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [{ id: 1, set_number: 1, reps: 10, weight: 110 }],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [{ id: 2, set_number: 1, reps: 5, weight: 200 }],
            },
          ],
        }
      );

      const [firstCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({ distance: 7.5 });
    });

    it('recomputes calories_burned when duration_minutes changes', async () => {
      setupExistingSession();
      vi.mocked(
        calorieCalculationService.estimateCaloriesBurnedPerHour
      ).mockResolvedValue(600); // 10 cal/min

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 15,
              sets: [],
            },
          ],
        }
      );

      const [firstCall, secondCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({
        duration_minutes: 30,
        calories_burned: 300,
      });
      expect(secondCall[3]).toMatchObject({
        duration_minutes: 15,
        calories_burned: 150,
      });
    });

    it('keeps a watch-measured calorie figure when an edit would recompute it', async () => {
      // entry-a carries active_calories: what a paired watch actually
      // measured, written by the watch-telemetry route. Editing the session
      // must not replace a measurement with the duration-and-sets estimate.
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      const measuredSession = {
        ...existingSession,
        exercises: [
          { ...existingSession.exercises[0], active_calories: '412.00' },
          existingSession.exercises[1],
        ],
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(measuredSession)
        .mockResolvedValueOnce(measuredSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
        id,
        name: 'Test Exercise',
        calories_per_hour: 600,
      }));
      vi.mocked(
        calorieCalculationService.estimateCaloriesBurnedPerHour
      ).mockResolvedValue(600); // would derive 300 / 150

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 15,
              sets: [],
            },
          ],
        }
      );

      const [firstCall, secondCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      // The measurement survives, as a number despite pg returning numeric
      // columns as strings.
      expect(firstCall[3]).toMatchObject({ calories_burned: 412 });
      // entry-b has no measurement, so it still re-derives.
      expect(secondCall[3]).toMatchObject({ calories_burned: 150 });
    });

    it('keeps watch-attached avg_heart_rate when an edit omits it', async () => {
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      const measuredSession = {
        ...existingSession,
        exercises: [
          { ...existingSession.exercises[0], avg_heart_rate: 142 },
          existingSession.exercises[1],
        ],
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(measuredSession)
        .mockResolvedValueOnce(measuredSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
        id,
        name: 'Test Exercise',
        calories_per_hour: 600,
      }));

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 15,
              sets: [],
            },
          ],
        }
      );

      const [firstCall, secondCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({ avg_heart_rate: 142 });
      expect(secondCall[3].avg_heart_rate ?? null).toBeNull();
    });

    it('lets a client-provided calories_burned override even a measurement', async () => {
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      const measuredSession = {
        ...existingSession,
        exercises: [
          { ...existingSession.exercises[0], active_calories: '412.00' },
          existingSession.exercises[1],
        ],
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(measuredSession)
        .mockResolvedValueOnce(measuredSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
        id,
        name: 'Test Exercise',
        calories_per_hour: 600,
      }));
      vi.mocked(
        calorieCalculationService.estimateCaloriesBurnedPerHour
      ).mockResolvedValue(600);

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              calories_burned: 999,
              sets: [],
            },
          ],
        }
      );

      const [firstCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({ calories_burned: 999 });
    });

    it('keeps a saved calorie override when a later edit omits calories_burned', async () => {
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      const overriddenSession = {
        ...existingSession,
        exercises: [
          {
            ...existingSession.exercises[0],
            active_calories: '412.00',
            calories_burned: 999,
          },
          existingSession.exercises[1],
        ],
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(overriddenSession)
        .mockResolvedValueOnce(overriddenSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
        id,
        name: 'Test Exercise',
        calories_per_hour: 600,
      }));
      vi.mocked(
        calorieCalculationService.estimateCaloriesBurnedPerHour
      ).mockResolvedValue(600);

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              sets: [],
            },
          ],
        }
      );

      const [firstCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({ calories_burned: 999 });
      expect(getGroupedExerciseSessionByIdWithClient).toHaveBeenNthCalledWith(
        1,
        client,
        'user-1',
        'preset-entry-1',
        true
      );
    });

    it('honors a client-provided calories_burned instead of recomputing', async () => {
      setupExistingSession();
      vi.mocked(
        calorieCalculationService.estimateCaloriesBurnedPerHour
      ).mockResolvedValue(600);

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 30,
              calories_burned: 123,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 15,
              sets: [],
            },
          ],
        }
      );

      const [firstCall, secondCall] = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(firstCall[3]).toMatchObject({ calories_burned: 123 });
      expect(secondCall[3]).toMatchObject({ calories_burned: 150 });
      // Only the exercise without an override hits the estimator.
      expect(
        calorieCalculationService.estimateCaloriesBurnedPerHour
      ).toHaveBeenCalledTimes(1);
    });

    it('omits sets from the update payload so the model skips its internal sets branch', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [{ id: 2, set_number: 1, reps: 5, weight: 200 }],
            },
          ],
        }
      );

      const updateCalls = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      for (const [, , , updateData] of updateCalls) {
        expect(updateData).not.toHaveProperty('sets');
      }
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-a', []);
    });

    it('deletes exercise entries that are omitted from the reconcile payload', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [{ id: 1, set_number: 1, reps: 10, weight: 100 }],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb._deleteExerciseEntryWithClient
      ).toHaveBeenCalledWith(client, 'user-1', 'entry-b');
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledTimes(1);
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it('creates an unknown exercise id in-reconcile with the client uuid, preserving existing and deleting missing', async () => {
      setupExistingSession();
      const newEntryId = '99999999-9999-4999-8999-999999999999';
      const exerciseCId = '44444444-4444-4444-8444-444444444444';

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            // Existing entry — updated + set-reconciled, not recreated.
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [{ id: 1, set_number: 1, reps: 10, weight: 110 }],
            },
            // Client-added mid-workout entry (a real uuid the session has never
            // seen) — created under the preset entry with that exact id.
            {
              id: newEntryId,
              exercise_id: exerciseCId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [{ set_number: 1, reps: 8, weight: 50 }],
            },
            // entry-b is omitted → deleted.
          ],
        }
      );

      // The new entry is CREATED with the client-provided uuid (asserting the
      // id equals the uuid, not merely that an entry was inserted — this is what
      // catches the pick-list gap that would silently drop the id).
      expect(
        exerciseEntryDb._createExerciseEntryWithClient
      ).toHaveBeenCalledTimes(1);
      expect(
        exerciseEntryDb._createExerciseEntryWithClient
      ).toHaveBeenCalledWith(
        client,
        'user-1',
        expect.objectContaining({ id: newEntryId, exercise_id: exerciseCId }),
        'actor-1',
        'manual',
        'preset-entry-1'
      );

      // The existing entry is updated + set-reconciled, NOT recreated, and the
      // new entry does NOT also go through the update path (no double-insert).
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledTimes(1);
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledWith(
        client,
        'entry-a',
        'user-1',
        expect.objectContaining({ exercise_id: exerciseAId }),
        'actor-1',
        'manual'
      );
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledTimes(1);
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-a', [
        { id: 1, set_number: 1, reps: 10, weight: 110 },
      ]);

      // The omitted entry is deleted; the whole-session recreate path is not used.
      expect(
        exerciseEntryDb._deleteExerciseEntryWithClient
      ).toHaveBeenCalledWith(client, 'user-1', 'entry-b');
      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).not.toHaveBeenCalled();
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it('reconciles existing ids and creates exercises that omit id', async () => {
      setupExistingSession();
      vi.mocked(
        exerciseEntryDb._createExerciseEntryWithClient
      ).mockResolvedValue({
        entry: { id: 'new-entry-c' },
        operation: 'created',
      });

      const exerciseCId = '33333333-3333-4333-8333-333333333333';
      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [],
            },
            {
              exercise_id: exerciseCId,
              sort_order: 2,
              duration_minutes: 0,
              sets: [],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).not.toHaveBeenCalled();
      expect(exerciseEntryDb._updateExerciseEntryWithClient).toHaveBeenCalled();
      expect(
        exerciseEntryDb._createExerciseEntryWithClient
      ).toHaveBeenCalledTimes(1);
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it('round-trips superset_group through the reconcile path', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              superset_group: 1,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              superset_group: 1,
              sets: [],
            },
          ],
        }
      );

      const updateCalls = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(updateCalls[0][3]).toMatchObject({ superset_group: 1 });
      expect(updateCalls[1][3]).toMatchObject({ superset_group: 1 });
    });

    it('clears superset_group when the reconcile payload omits it', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              superset_group: null,
              sets: [],
            },
          ],
        }
      );

      const updateCalls = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(updateCalls[0][3]).toMatchObject({ superset_group: null });
      expect(updateCalls[1][3]).toMatchObject({ superset_group: null });
    });

    it('passes entry_time through the reconcile path', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 12,
              entry_time: '15:59',
              sets: [],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              entry_time: null,
              sets: [],
            },
          ],
        }
      );

      const updateCalls = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(updateCalls[0][3]).toMatchObject({ entry_time: '15:59' });
      expect(updateCalls[1][3]).toMatchObject({ entry_time: null });
    });

    it('leaves entry_time undefined when the reconcile payload omits it', async () => {
      setupExistingSession();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [],
            },
          ],
        }
      );

      // undefined makes _updateExerciseEntryWithClient keep the stored time.
      const updateCalls = vi.mocked(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).mock.calls;
      expect(updateCalls[0][3].entry_time).toBeUndefined();
    });

    it('carries superset_group through the delete-and-recreate path', async () => {
      setupExistingSession();
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
        entry: { id: 'new-entry' },
        operation: 'created',
      });

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              superset_group: 3,
              sets: [],
            },
            {
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [],
            },
          ],
        }
      );

      const createCalls = vi.mocked(
        exerciseEntryDb._createExerciseEntryWithClient
      ).mock.calls;
      expect(createCalls[0][2]).toMatchObject({ superset_group: 3 });
      expect(createCalls[1][2]).toMatchObject({ superset_group: null });
    });

    it('forwards set completed_at through the reconcile path', async () => {
      setupExistingSession();

      const completedAt = '2026-07-06T15:04:05.123Z';
      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [
                {
                  id: 1,
                  set_number: 1,
                  reps: 10,
                  weight: 110,
                  completed_at: completedAt,
                },
              ],
            },
            {
              id: 'entry-b',
              exercise_id: exerciseBId,
              sort_order: 1,
              duration_minutes: 0,
              sets: [
                {
                  id: 2,
                  set_number: 1,
                  reps: 5,
                  weight: 200,
                  completed_at: null,
                },
              ],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-a', [
        expect.objectContaining({ id: 1, completed_at: completedAt }),
      ]);
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-b', [
        expect.objectContaining({ id: 2, completed_at: null }),
      ]);
    });

    it('carries set completed_at through the delete-and-recreate path', async () => {
      setupExistingSession();
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
        entry: { id: 'new-entry' },
        operation: 'created',
      });

      const completedAt = '2026-07-06T15:04:05.123Z';
      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [
                { set_number: 1, reps: 10, completed_at: completedAt },
                { set_number: 2, reps: 8, completed_at: null },
              ],
            },
          ],
        }
      );

      const createCalls = vi.mocked(
        exerciseEntryDb._createExerciseEntryWithClient
      ).mock.calls;
      expect(createCalls[0][2].sets).toEqual([
        expect.objectContaining({ completed_at: completedAt }),
        expect.objectContaining({ completed_at: null }),
      ]);
    });

    it('falls through to the legacy delete-and-recreate path when no ids are provided', async () => {
      setupExistingSession();
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
        entry: { id: 'new-entry' },
        operation: 'created',
      });

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              exercise_id: exerciseAId,
              sort_order: 0,
              duration_minutes: 0,
              sets: [],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).toHaveBeenCalledWith(client, 'user-1', 'preset-entry-1');
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).not.toHaveBeenCalled();
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).not.toHaveBeenCalled();
    });

    it('rejects an id-less edit of a session that already has watch telemetry', async () => {
      const measuredSession = {
        ...existingSession,
        exercises: [
          {
            ...existingSession.exercises[0],
            active_calories: '412.00',
            avg_heart_rate: 142,
            max_heart_rate: 168,
          },
          existingSession.exercises[1],
        ],
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock).mockReset();
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockResolvedValueOnce(measuredSession)
        .mockResolvedValueOnce(measuredSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );

      await expect(
        exerciseService.updateGroupedWorkoutSession(
          'user-1',
          'actor-1',
          'preset-entry-1',
          {
            exercises: [
              {
                exercise_id: exerciseAId,
                sort_order: 0,
                duration_minutes: 30,
                sets: [],
              },
            ],
          }
        )
      ).rejects.toMatchObject({
        status: 409,
        message:
          'Exercise entry ids are required to edit a session with watch telemetry.',
      });

      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).not.toHaveBeenCalled();
      expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    });
  });

  describe('Workout Plan nested updates', () => {
    const exerciseId = '44444444-4444-4444-8444-444444444444';
    const newExerciseId = '55555555-5555-4555-8555-555555555555';
    const newEntryId = '66666666-6666-4666-8666-666666666666';
    const workoutPlanAssignmentId = 987;

    // Parent session: a Workout Plan run. Children generated from the preset
    // carry their own source ('Workout Preset' — confirmed against production
    // data: exercise_entries rows from a plan run have source='Workout Preset'
    // while the exercise_preset_entries parent has source='Workout Plan'). The
    // reconcile path must preserve that child source rather than overwriting it
    // with the session source.
    const existingSession = {
      type: 'preset' as const,
      id: 'preset-entry-1',
      entry_date: '2026-03-12',
      workout_preset_id: null,
      name: 'Plan Day',
      description: null,
      notes: null,
      source: 'Workout Plan',
      total_duration_minutes: 0,
      exercises: [
        {
          id: 'entry-a',
          exercise_id: exerciseId,
          sort_order: 0,
          duration_minutes: 10,
          distance: null,
          avg_heart_rate: null,
          source: 'Workout Preset',
          sets: [{ id: 1, set_number: 1, reps: 10, weight: 60 }],
        },
      ],
      activity_details: [],
    };

    const updatedSession = {
      ...existingSession,
      exercises: [
        {
          ...existingSession.exercises[0],
          duration_minutes: 12,
          sets: [
            {
              id: 1,
              set_number: 1,
              reps: 12,
              weight: 60,
              duration: 45,
              completed_at: '2026-03-12T10:00:00.000Z',
              is_pr: true,
            },
          ],
        },
      ],
    };

    const setupPlanSession = (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      first: any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      second: any
    ) => {
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockReset()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(second);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      resolveExerciseIdToUuid.mockImplementation(async (id: string) => id);
      // @ts-expect-error TS(2339): mockImplementation on mocked fn
      exerciseDb.getExerciseById.mockImplementation(async (id: string) => ({
        id,
        name: 'Test Exercise',
        calories_per_hour: 600,
      }));
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      calorieCalculationService.estimateCaloriesBurnedPerHour.mockResolvedValue(
        600
      );
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exerciseEntryDb.getWorkoutPlanAssignmentIdByPresetEntryIdWithClient.mockResolvedValue(
        workoutPlanAssignmentId
      );
    };

    it('reconciles an existing exercise and keeps its own child source', async () => {
      // Policy: an existing child generated from the preset keeps its own
      // source ('Workout Preset'); the reconcile update must NOT stamp the
      // parent session source ('Workout Plan') onto it.
      setupPlanSession(existingSession, updatedSession);

      const result = await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseId,
              sort_order: 0,
              duration_minutes: 12,
              sets: [
                {
                  id: 1,
                  set_number: 1,
                  reps: 12,
                  weight: 60,
                  duration: 45,
                  completed_at: '2026-03-12T10:00:00.000Z',
                  is_pr: true,
                },
              ],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledWith(
        client,
        'entry-a',
        'user-1',
        expect.objectContaining({
          exercise_id: exerciseId,
          duration_minutes: 12,
        }),
        'actor-1',
        'Workout Preset'
      );
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-a', [
        expect.objectContaining({
          id: 1,
          reps: 12,
          weight: 60,
          duration: 45,
          completed_at: '2026-03-12T10:00:00.000Z',
          is_pr: true,
        }),
      ]);
      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).not.toHaveBeenCalled();
      expect(client.query).toHaveBeenCalledWith('COMMIT');
      expect(result).toEqual(updatedSession);
    });

    it('creates a client-added exercise with the workout plan assignment id', async () => {
      // Policy: an exercise manually added mid-session is new — there is no
      // existing row whose source to preserve, so it is created with the
      // session source ('Workout Plan') plus the recovered
      // workout_plan_assignment_id.
      const afterSession = {
        ...existingSession,
        exercises: [
          existingSession.exercises[0],
          {
            id: newEntryId,
            exercise_id: newExerciseId,
            sort_order: 1,
            duration_minutes: 5,
            sets: [{ id: 21, set_number: 1, reps: 8, weight: 40 }],
          },
        ],
      };
      setupPlanSession(existingSession, afterSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
        entry: { id: newEntryId },
        operation: 'created',
      });

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              id: 'entry-a',
              exercise_id: exerciseId,
              sort_order: 0,
              duration_minutes: 12,
              sets: [
                {
                  id: 1,
                  set_number: 1,
                  reps: 12,
                  weight: 60,
                  duration: 45,
                  completed_at: '2026-03-12T10:00:00.000Z',
                  is_pr: true,
                },
              ],
            },
            {
              id: newEntryId,
              exercise_id: newExerciseId,
              sort_order: 1,
              duration_minutes: 5,
              sets: [{ set_number: 1, reps: 8, weight: 40 }],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb._createExerciseEntryWithClient
      ).toHaveBeenCalledWith(
        client,
        'user-1',
        expect.objectContaining({
          id: newEntryId,
          exercise_id: newExerciseId,
          workout_plan_assignment_id: workoutPlanAssignmentId,
          sets: [
            expect.objectContaining({
              set_number: 1,
              reps: 8,
              weight: 40,
            }),
          ],
        }),
        'actor-1',
        'Workout Plan',
        'preset-entry-1'
      );
      // The new exercise is created, not updated/reconciled; the existing
      // one still goes through update + set reconcile.
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledTimes(1);
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledTimes(1);
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).toHaveBeenCalledWith(
        client,
        'entry-a',
        'user-1',
        expect.objectContaining({
          exercise_id: exerciseId,
          duration_minutes: 12,
        }),
        'actor-1',
        'Workout Preset'
      );
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).toHaveBeenCalledWith(client, 'entry-a', [
        expect.objectContaining({ id: 1, reps: 12, weight: 60 }),
      ]);
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it('preserves the workout plan assignment id on delete-and-recreate', async () => {
      // Policy: with no exercises[].id the server deletes all children and
      // recreates them; the recreated rows carry the session source
      // ('Workout Plan') — the delete removed any per-child source that
      // existed, and the new rows inherit the parent's.
      const afterSession = {
        ...existingSession,
        exercises: [
          {
            id: 'new-entry-1',
            exercise_id: exerciseId,
            sort_order: 0,
            duration_minutes: 12,
            source: 'Workout Plan',
            sets: [
              {
                id: 11,
                set_number: 1,
                reps: 12,
                weight: 60,
                duration: 45,
                completed_at: '2026-03-12T10:00:00.000Z',
                is_pr: true,
              },
            ],
          },
        ],
      };
      setupPlanSession(existingSession, afterSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exerciseEntryDb._createExerciseEntryWithClient.mockResolvedValue({
        entry: { id: 'new-entry-1' },
        operation: 'created',
      });

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          exercises: [
            {
              exercise_id: exerciseId,
              sort_order: 0,
              duration_minutes: 12,
              sets: [
                {
                  set_number: 1,
                  reps: 12,
                  weight: 60,
                  duration: 45,
                  completed_at: '2026-03-12T10:00:00.000Z',
                  is_pr: true,
                },
              ],
            },
          ],
        }
      );

      expect(
        exerciseEntryDb.getWorkoutPlanAssignmentIdByPresetEntryIdWithClient
      ).toHaveBeenCalledWith(client, 'user-1', 'preset-entry-1');
      expect(
        exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
      ).toHaveBeenCalledWith(client, 'user-1', 'preset-entry-1');
      expect(
        exerciseEntryDb._createExerciseEntryWithClient
      ).toHaveBeenCalledWith(
        client,
        'user-1',
        expect.objectContaining({
          workout_plan_assignment_id: workoutPlanAssignmentId,
          exercise_id: exerciseId,
          duration_minutes: 12,
          sets: [
            expect.objectContaining({
              reps: 12,
              weight: 60,
              duration: 45,
              completed_at: '2026-03-12T10:00:00.000Z',
              is_pr: true,
            }),
          ],
        }),
        'actor-1',
        'Workout Plan',
        'preset-entry-1'
      );
      expect(
        exerciseEntryDb._updateExerciseEntryWithClient
      ).not.toHaveBeenCalled();
      expect(
        exerciseEntryDb._reconcileExerciseEntrySetsWithClient
      ).not.toHaveBeenCalled();
      expect(client.query).toHaveBeenCalledWith('COMMIT');
    });

    it.each(['Health Connect', 'garmin'])(
      'rejects nested edits for external source %s with 409',
      async (source) => {
        const externalSession = {
          ...existingSession,
          name: 'External Workout',
          source,
          exercises: [],
        };
        (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
          .mockReset()
          .mockResolvedValue(externalSession);
        // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
        exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
          { id: 'preset-entry-1' }
        );

        await expect(
          exerciseService.updateGroupedWorkoutSession(
            'user-1',
            'actor-1',
            'preset-entry-1',
            {
              exercises: [
                {
                  exercise_id: exerciseId,
                  sort_order: 0,
                  sets: [],
                },
              ],
            }
          )
        ).rejects.toMatchObject({
          status: 409,
          message:
            'Nested exercise editing is only supported for manual, sparky, or workout plan sessions.',
        });

        expect(
          exerciseEntryDb._updateExerciseEntryWithClient
        ).not.toHaveBeenCalled();
        expect(
          exerciseEntryDb._reconcileExerciseEntrySetsWithClient
        ).not.toHaveBeenCalled();
        expect(
          exerciseEntryDb._createExerciseEntryWithClient
        ).not.toHaveBeenCalled();
        expect(
          exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient
        ).not.toHaveBeenCalled();
        expect(client.query).toHaveBeenCalledWith('ROLLBACK');
      }
    );

    it('stamps authoritative committed_revision on mobile autosave mutation receipts and leaves other providers untouched', async () => {
      const rev10Session = {
        ...existingSession,
        revision: 10,
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockReset()
        .mockResolvedValueOnce({ ...existingSession, revision: 9 })
        .mockResolvedValueOnce(rev10Session);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1', revision: 10 }
      );
      (
        activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient as unknown as Mock
      ).mockClear();
      (
        activityDetailsRepository._createActivityDetailWithClient as unknown as Mock
      ).mockClear();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          activity_details: [
            {
              provider_name: 'SparkyFitnessMobile',
              detail_type: 'autosave_mutation_receipt_raw_data',
              detail_data: {
                mutation_id: 'put-abc',
                base_revision: 8,
                committed_revision: 999,
              },
            },
            {
              provider_name: 'SparkyFitness',
              detail_type: 'wod_score',
              detail_data: {
                rounds_completed: 5,
              },
            },
          ],
        }
      );

      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenCalledTimes(2);
      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenNthCalledWith(
        1,
        client,
        expect.objectContaining({
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: 'put-abc',
            base_revision: 8,
            committed_revision: 10,
          },
        })
      );
      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenNthCalledWith(
        2,
        client,
        expect.objectContaining({
          provider_name: 'SparkyFitness',
          detail_type: 'wod_score',
          detail_data: {
            rounds_completed: 5,
          },
        })
      );
    });

    it('normalizes JSON-string autosave receipts before stamping committed_revision and preserves unrelated string payloads', async () => {
      const rev10Session = {
        ...existingSession,
        revision: 10,
      };
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockReset()
        .mockResolvedValueOnce({ ...existingSession, revision: 9 })
        .mockResolvedValueOnce(rev10Session);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1', revision: 10 }
      );
      (
        activityDetailsRepository._createActivityDetailWithClient as unknown as Mock
      ).mockClear();

      const unrelatedStringPayload = JSON.stringify({ rounds_completed: 7 });

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          activity_details: [
            {
              provider_name: 'SparkyFitnessMobile',
              detail_type: 'autosave_mutation_receipt_raw_data',
              detail_data: JSON.stringify({
                mutation_id: 'put-str',
                base_revision: 8,
                committed_revision: 999,
              }),
            },
            {
              provider_name: 'SparkyFitness',
              detail_type: 'wod_score',
              detail_data: unrelatedStringPayload,
            },
          ],
        }
      );

      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenCalledTimes(2);
      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenNthCalledWith(
        1,
        client,
        expect.objectContaining({
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: 'put-str',
            base_revision: 8,
            committed_revision: 10,
          },
        })
      );
      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenNthCalledWith(
        2,
        client,
        expect.objectContaining({
          provider_name: 'SparkyFitness',
          detail_type: 'wod_score',
          detail_data: unrelatedStringPayload,
        })
      );
    });

    it.each([
      [
        'double-encoded JSON string',
        JSON.stringify(
          JSON.stringify({
            mutation_id: 'put-dbl',
            base_revision: 8,
            committed_revision: 999,
          })
        ),
      ],
      ['malformed JSON string', '{not-json'],
      ['JSON array string', '[1,2,3]'],
    ])(
      'rejects %s autosave receipt detail_data with 400 before persistence',
      async (_label, invalidDetailData) => {
        (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
          .mockReset()
          .mockResolvedValueOnce({ ...existingSession, revision: 9 });
        // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
        exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
          { id: 'preset-entry-1', revision: 10 }
        );
        (
          activityDetailsRepository._createActivityDetailWithClient as unknown as Mock
        ).mockClear();

        await expect(
          exerciseService.updateGroupedWorkoutSession(
            'user-1',
            'actor-1',
            'preset-entry-1',
            {
              activity_details: [
                {
                  provider_name: 'SparkyFitnessMobile',
                  detail_type: 'autosave_mutation_receipt_raw_data',
                  detail_data: invalidDetailData,
                },
              ],
            }
          )
        ).rejects.toMatchObject({
          status: 400,
        });

        expect(
          activityDetailsRepository._createActivityDetailWithClient
        ).not.toHaveBeenCalled();
        expect(client.query).toHaveBeenCalledWith('ROLLBACK');
      }
    );

    it('strips client-supplied committed_revision when updated preset entry has no revision', async () => {
      (getGroupedExerciseSessionByIdWithClient as unknown as Mock)
        .mockReset()
        .mockResolvedValueOnce(existingSession)
        .mockResolvedValueOnce(existingSession);
      // @ts-expect-error TS(2339): mockResolvedValue on mocked fn
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient.mockResolvedValue(
        { id: 'preset-entry-1' }
      );
      (
        activityDetailsRepository._createActivityDetailWithClient as unknown as Mock
      ).mockClear();

      await exerciseService.updateGroupedWorkoutSession(
        'user-1',
        'actor-1',
        'preset-entry-1',
        {
          activity_details: [
            {
              provider_name: 'SparkyFitnessMobile',
              detail_type: 'autosave_mutation_receipt_raw_data',
              detail_data: {
                mutation_id: 'put-forged',
                base_revision: 8,
                committed_revision: 10,
              },
            },
          ],
        }
      );

      expect(
        activityDetailsRepository._createActivityDetailWithClient
      ).toHaveBeenCalledWith(
        client,
        expect.objectContaining({
          provider_name: 'SparkyFitnessMobile',
          detail_type: 'autosave_mutation_receipt_raw_data',
          detail_data: {
            mutation_id: 'put-forged',
            base_revision: 8,
          },
        })
      );
    });
  });
});

describe('canEditGroupedWorkout policy', () => {
  it.each([
    ['manual', true],
    ['sparky', true],
    ['Workout Plan', true],
    ['WORKOUT PLAN', true],
    ['  Workout Plan  ', true],
    [null, true],
    [undefined, true],
    ['Health Connect', false],
    ['garmin', false],
    ['Some Unknown Source', false],
  ])('returns %s for source %j', (source, expected) => {
    expect(canEditGroupedWorkout(source)).toBe(expected);
  });
});

describe('_reconcileExerciseEntrySetsWithClient', () => {
  let reconcile: (
    client: unknown,
    entryId: string,
    sets: unknown[]
  ) => Promise<unknown>;

  beforeAll(async () => {
    const mod = (await vi.importActual('../models/exerciseEntry.js')) as {
      default?: Record<string, unknown>;
    } & Record<string, unknown>;
    const exports = (mod.default ?? mod) as Record<string, unknown>;
    reconcile =
      exports._reconcileExerciseEntrySetsWithClient as typeof reconcile;
  });

  function makeClient(existingSetIds: number[]) {
    const calls: { sql: string; params: unknown[] }[] = [];
    return {
      calls,
      query: vi.fn((sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (/^SELECT id FROM exercise_entry_sets/.test(sql)) {
          return Promise.resolve({
            rows: existingSetIds.map((id) => ({ id })),
          });
        }
        return Promise.resolve({ rowCount: 0, rows: [] });
      }),
    };
  }

  it('rejects a set id that is not on the exercise entry', async () => {
    const client = makeClient([1, 2]);
    await expect(
      reconcile(client, 'entry-a', [{ id: 99, set_number: 1, reps: 10 }])
    ).rejects.toMatchObject({
      status: 400,
      message: 'Set does not belong to this exercise entry.',
    });
  });

  it('deletes all sets when passed an empty array', async () => {
    const client = makeClient([1, 2]);
    await reconcile(client, 'entry-a', []);
    const deleteCall = client.calls.find(({ sql }) =>
      /DELETE FROM exercise_entry_sets WHERE id = ANY/.test(sql)
    );
    expect(deleteCall).toBeDefined();
    expect((deleteCall!.params[0] as number[]).sort()).toEqual([1, 2]);
    expect(deleteCall!.params[1]).toBe('entry-a');
  });

  it('updates existing sets, inserts new ones, and leaves untouched siblings alone', async () => {
    const client = makeClient([1, 2]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 10, weight: 100 },
      { id: 2, set_number: 2, reps: 8, weight: 110 },
      { set_number: 3, reps: 6, weight: 120 },
    ]);

    const deletes = client.calls.filter(({ sql }) =>
      /DELETE FROM exercise_entry_sets/.test(sql)
    );
    expect(deletes).toHaveLength(0);

    const updates = client.calls.filter(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(updates).toHaveLength(2);

    const inserts = client.calls.filter(({ sql }) =>
      /INSERT INTO exercise_entry_sets/.test(sql)
    );
    expect(inserts).toHaveLength(1);
  });

  it('writes rir on in-place updates of existing sets', async () => {
    const client = makeClient([1]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 8, weight: 100, rir: 2 },
    ]);

    const update = client.calls.find(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(update).toBeDefined();
    expect(update!.sql).toMatch(/rir = \$12/);
    expect(update!.params[11]).toBe(2);
    // id and entry id follow the new columns.
    expect(update!.params[13]).toBe(1);
    expect(update!.params[14]).toBe('entry-a');
  });

  it('writes side on in-place updates and inserts, defaulting to both sides', async () => {
    const client = makeClient([1, 2]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 10, side: 'left' },
      { id: 2, set_number: 2, reps: 10 },
      { set_number: 3, reps: 10, side: 'right' },
    ]);

    const updates = client.calls.filter(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(updates).toHaveLength(2);
    expect(updates[0].sql).toMatch(/side = CASE WHEN \$18::boolean THEN \$13/);
    expect(updates[0].params[12]).toBe('left');
    // $18: only a set that sends `side` writes it.
    expect(updates[0].params[17]).toBe(true);
    expect(updates[1].params[17]).toBe(false);

    const insert = client.calls.find(({ sql }) =>
      /INSERT INTO exercise_entry_sets/.test(sql)
    );
    expect(insert).toBeDefined();
    expect(insert!.sql).toMatch(/rir, side, completed_at/);
    expect(insert!.sql).toContain("'right'");
  });

  it('keeps the stored side when a client omits it, and clears it for null', async () => {
    const client = makeClient([1, 2]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 10 },
      { id: 2, set_number: 2, reps: 10, side: null },
    ]);

    const updates = client.calls.filter(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(updates[0].sql).toMatch(
      /side = CASE WHEN \$18::boolean THEN \$13 ELSE side END/
    );
    expect(updates[0].params[17]).toBe(false);
    expect(updates[1].params[17]).toBe(true);
    expect(updates[1].params[12]).toBeNull();
  });

  it('removes existing sets that are not referenced', async () => {
    const client = makeClient([1, 2, 3]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 10 },
      { id: 3, set_number: 2, reps: 8 },
    ]);

    const deleteCall = client.calls.find(({ sql }) =>
      /DELETE FROM exercise_entry_sets WHERE id = ANY/.test(sql)
    );
    expect(deleteCall).toBeDefined();
    expect(deleteCall!.params[0]).toEqual([2]);
  });

  it('writes completed_at on updates and inserts, clearing it when omitted', async () => {
    const client = makeClient([1, 2]);
    const completedAt = '2026-07-06T15:04:05.123Z';
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 10, completed_at: completedAt },
      { id: 2, set_number: 2, reps: 8 },
      { set_number: 3, reps: 6, completed_at: completedAt },
    ]);

    const updates = client.calls.filter(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(updates).toHaveLength(2);
    expect(updates[0].sql).toMatch(/completed_at = \$9/);
    expect(updates[0].params[8]).toBe(completedAt);
    // Omitted completed_at means "not completed" and must clear the column.
    expect(updates[1].params[8]).toBeNull();

    const insert = client.calls.find(({ sql }) =>
      /INSERT INTO exercise_entry_sets/.test(sql)
    );
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('completed_at');
    expect(insert!.sql).toContain(completedAt);
  });

  it('writes is_pr on updates and inserts, clearing it when omitted', async () => {
    const client = makeClient([1, 2]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, reps: 10, is_pr: true },
      { id: 2, set_number: 2, reps: 8 },
      { set_number: 3, reps: 6, is_pr: true },
    ]);

    const updates = client.calls.filter(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(updates).toHaveLength(2);
    expect(updates[0].sql).toMatch(/is_pr = \$10/);
    expect(updates[0].params[9]).toBe(true);
    // Omitted is_pr means "not a PR" and must clear the column.
    expect(updates[1].params[9]).toBe(false);

    const insert = client.calls.find(({ sql }) =>
      /INSERT INTO exercise_entry_sets/.test(sql)
    );
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('is_pr');
  });

  it('writes distance on updates and inserts, clearing it when omitted', async () => {
    const client = makeClient([1, 2]);
    await reconcile(client, 'entry-a', [
      { id: 1, set_number: 1, duration: 1800, distance: 5.2 },
      { id: 2, set_number: 2, reps: 8 },
      { set_number: 3, duration: 600, distance: 1.5 },
    ]);

    const updates = client.calls.filter(({ sql }) =>
      /UPDATE exercise_entry_sets/.test(sql)
    );
    expect(updates).toHaveLength(2);
    expect(updates[0].sql).toMatch(/distance = \$11/);
    expect(updates[0].params[10]).toBe(5.2);
    // Omitted distance means "no distance recorded" and must clear the column.
    expect(updates[1].params[10]).toBeNull();

    const insert = client.calls.find(({ sql }) =>
      /INSERT INTO exercise_entry_sets/.test(sql)
    );
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('distance');
    expect(insert!.sql).toContain('1.5');
  });
});

describe('_updateExerciseEntryWithClient snapshot round-trip', () => {
  let updateEntry: (
    client: unknown,
    id: string,
    userId: string,
    updateData: Record<string, unknown>,
    updatedByUserId: string,
    entrySource: string
  ) => Promise<unknown>;

  beforeAll(async () => {
    const mod = (await vi.importActual('../models/exerciseEntry.js')) as {
      default?: Record<string, unknown>;
    } & Record<string, unknown>;
    const exports = (mod.default ?? mod) as Record<string, unknown>;
    updateEntry = exports._updateExerciseEntryWithClient as typeof updateEntry;
  });

  // Snapshot list columns come back from `SELECT *` as raw JSON text.
  const currentEntry = {
    id: 'entry-a',
    exercise_id: 'ex-1',
    duration_minutes: 10,
    calories_burned: 100,
    entry_date: '2026-07-06',
    equipment: '["barbell"]',
    primary_muscles: '["quadriceps"]',
    secondary_muscles: null,
    instructions: '["Keep your back straight."]',
    images: '["Leg_Press/0.jpg"]',
  };

  function makeClient() {
    const calls: { sql: string; params: unknown[] }[] = [];
    return {
      calls,
      query: vi.fn((sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (/^SELECT \* FROM exercise_entries/.test(sql)) {
          return Promise.resolve({ rows: [{ ...currentEntry }] });
        }
        if (/^UPDATE exercise_entries/.test(sql)) {
          return Promise.resolve({ rows: [{ id: 'entry-a' }], rowCount: 1 });
        }
        // Trailing refetch via _getExerciseEntryByIdWithClient.
        return Promise.resolve({ rows: [{ id: 'entry-a' }], rowCount: 1 });
      }),
    };
  }

  // Regression for the snapshot-doubling bug: value-only updates (the live
  // autosave shape) carry no snapshot fields, so the merge falls back to the
  // raw text — re-encoding it added an escaping layer per save, roughly
  // doubling the stored columns every autosave.
  it('writes merged raw-text snapshot columns back byte-identical', async () => {
    const client = makeClient();
    await updateEntry(
      client,
      'entry-a',
      'user-1',
      { duration_minutes: 12 },
      'actor-1',
      'manual'
    );

    const update = client.calls.find(({ sql }) =>
      /^UPDATE exercise_entries/.test(sql)
    );
    expect(update).toBeDefined();
    // $19–$23: equipment, primary_muscles, secondary_muscles, instructions, images
    expect(update!.params[18]).toBe('["barbell"]');
    expect(update!.params[19]).toBe('["quadriceps"]');
    expect(update!.params[20]).toBeNull();
    expect(update!.params[21]).toBe('["Keep your back straight."]');
    expect(update!.params[22]).toBe('["Leg_Press/0.jpg"]');
  });

  // #1750: the entry's copy of the Health activity type follows a move to
  // another exercise and is otherwise left as stored.
  const healthActivityTypeParams = (params: unknown[]) => params.slice(-2);

  it("copies the new exercise's activity type when the entry changes exercise", async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValueOnce({
      id: 'ex-2',
      name: 'Walking',
      category: 'Cardio',
      modality: 'duration_distance',
      health_activity_type: 'walking',
    });
    const client = makeClient();
    await updateEntry(
      client,
      'entry-a',
      'user-1',
      { exercise_id: 'ex-2' },
      'actor-1',
      'manual'
    );
    const update = client.calls.find(({ sql }) =>
      /^UPDATE exercise_entries/.test(sql)
    );
    expect(update!.sql).toContain('health_activity_type = CASE');
    expect(healthActivityTypeParams(update!.params)).toEqual([true, 'walking']);
  });

  it('leaves the stored activity type alone on an ordinary edit', async () => {
    const client = makeClient();
    await updateEntry(
      client,
      'entry-a',
      'user-1',
      { duration_minutes: 12 },
      'actor-1',
      'manual'
    );
    const update = client.calls.find(({ sql }) =>
      /^UPDATE exercise_entries/.test(sql)
    );
    expect(healthActivityTypeParams(update!.params)).toEqual([false, null]);
  });

  it('encodes array snapshot values from updateData exactly once', async () => {
    const client = makeClient();
    await updateEntry(
      client,
      'entry-a',
      'user-1',
      { images: ['new.jpg'], equipment: ['dumbbell'] },
      'actor-1',
      'manual'
    );

    const update = client.calls.find(({ sql }) =>
      /^UPDATE exercise_entries/.test(sql)
    );
    expect(update!.params[18]).toBe('["dumbbell"]');
    expect(update!.params[22]).toBe('["new.jpg"]');
  });
});

describe('_createExerciseEntryWithClient id threading', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let create: (...args: any[]) => Promise<unknown>;

  beforeAll(async () => {
    const mod = (await vi.importActual('../models/exerciseEntry.js')) as {
      default?: Record<string, unknown>;
    } & Record<string, unknown>;
    const exports = (mod.default ?? mod) as Record<string, unknown>;
    create = exports._createExerciseEntryWithClient as typeof create;
  });

  function makeClient() {
    const calls: { sql: string; params: unknown[] }[] = [];
    return {
      calls,
      query: vi.fn((sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (/FROM exercises\s+WHERE id = \$1/.test(sql)) {
          // Exercise snapshot lookup.
          return Promise.resolve({
            rows: [
              {
                name: 'Bench Press',
                calories_per_hour: 300,
                category: null,
                source: null,
                source_id: null,
                force: null,
                level: null,
                mechanic: null,
                equipment: null,
                primary_muscles: null,
                secondary_muscles: null,
                instructions: null,
                images: null,
              },
            ],
          });
        }
        // INSERT ... RETURNING id and the final read both return an id row.
        return Promise.resolve({ rows: [{ id: 'server-entry-id' }] });
      }),
    };
  }

  const baseEntry = {
    exercise_id: '11111111-1111-4111-8111-111111111111',
    entry_date: '2026-03-12',
    duration_minutes: 0,
    sets: [],
  };

  // Base columns (31) + telemetry columns (42) + record_timezone,
  // health_activity_type and shoe_id = 76; the id column, when a client uuid
  // is supplied, is appended as the 77th placeholder.
  it('inserts the client-provided uuid into the id column as the last placeholder', async () => {
    const client = makeClient();
    await create(
      client,
      'user-1',
      { ...baseEntry, id: 'client-uuid-1' },
      'actor-1',
      'manual',
      'preset-entry-1'
    );
    const insert = client.calls.find(({ sql }) =>
      /INSERT INTO exercise_entries/.test(sql)
    );
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('$81');
    expect(insert!.sql).toContain('modality');
    expect(insert!.sql).toContain(', id)');
    // $81 is the last param — the client uuid (after shoe_id, bike_id, bodyweight_percentage, planned_set_count).
    expect(insert!.params).toHaveLength(81);
    expect(insert!.params[80]).toBe('client-uuid-1');
  });

  it('omits the id column when no id is provided (defaults to gen_random_uuid)', async () => {
    const client = makeClient();
    await create(
      client,
      'user-1',
      baseEntry,
      'actor-1',
      'manual',
      'preset-entry-1'
    );
    const insert = client.calls.find(({ sql }) =>
      /INSERT INTO exercise_entries/.test(sql)
    );
    expect(insert).toBeDefined();
    expect(insert!.sql).not.toContain('$81');
    expect(insert!.sql).not.toMatch(/planned_set_count, id\)/);
    expect(insert!.params).toHaveLength(80);
  });
});

describe('_createExerciseEntryWithClient default shoe', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let create: (...args: any[]) => Promise<unknown>;

  beforeAll(async () => {
    const mod = (await vi.importActual('../models/exerciseEntry.js')) as {
      default?: Record<string, unknown>;
    } & Record<string, unknown>;
    const exports = (mod.default ?? mod) as Record<string, unknown>;
    create = exports._createExerciseEntryWithClient as typeof create;
  });

  function makeClient(
    exerciseName: string,
    defaultShoe: string | null,
    timezone: string | null = 'Europe/Berlin'
  ) {
    const calls: { sql: string; params: unknown[] }[] = [];
    return {
      calls,
      query: vi.fn((sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (/FROM exercises\s+WHERE id = \$1/.test(sql)) {
          return Promise.resolve({
            rows: [{ name: exerciseName, category: 'Cardio' }],
          });
        }
        if (/FROM user_preferences/.test(sql)) {
          return Promise.resolve({ rows: [{ timezone }] });
        }
        if (/FROM shoes/.test(sql)) {
          return Promise.resolve({
            rows: defaultShoe ? [{ id: defaultShoe }] : [],
          });
        }
        return Promise.resolve({ rows: [{ id: 'server-entry-id' }] });
      }),
    };
  }

  const entry = {
    exercise_id: 'exercise-1',
    entry_date: '2026-11-20',
    duration_minutes: 30,
    sets: [],
  };
  const insertOf = (client: ReturnType<typeof makeClient>) =>
    client.calls.find(({ sql }) => /INSERT INTO exercise_entries/.test(sql))!;
  const shoeQueryOf = (client: ReturnType<typeof makeClient>) =>
    client.calls.find(({ sql }) => /FROM shoes/.test(sql));

  it('links a new run to the default pair', async () => {
    const client = makeClient('Running', 'shoe-1');
    await create(
      client,
      'user-1',
      entry,
      'actor-1',
      'HealthConnect',
      'preset-entry-1'
    );

    expect(insertOf(client).sql).toContain(
      'health_activity_type, shoe_id, bike_id, bodyweight_percentage, planned_set_count)'
    );
    expect(insertOf(client).params[76]).toBe('shoe-1');
    const shoeQuery = shoeQueryOf(client)!;
    // Only a pair the run could have been worn in: on or after its start.
    expect(shoeQuery.sql).toMatch(
      /is_default AND status = 'active'[\s\S]*COALESCE\(purchase_date, \(created_at AT TIME ZONE \$3\)::date\)/
    );
    expect(shoeQuery.params).toEqual(['user-1', '2026-11-20', 'Europe/Berlin']);
    // The timezone is read over the creation's own connection.
    expect(
      client.calls.some(({ sql }) => /FROM user_preferences/.test(sql))
    ).toBe(true);
  });

  it('uses UTC for a missing or invalid stored timezone', async () => {
    const client = makeClient('Running', 'shoe-1', 'Not/AZone');
    await create(
      client,
      'user-1',
      entry,
      'actor-1',
      'HealthConnect',
      'preset-entry-1'
    );

    expect(shoeQueryOf(client)!.params[2]).toBe('UTC');
  });

  it('recognises a run by its provider notes when the name says nothing', async () => {
    const client = makeClient('Lunch tempo', 'shoe-1');
    await create(
      client,
      'user-1',
      { ...entry, notes: 'Synced from Strava. Type: Run. Moving time: 30m' },
      'actor-1',
      'Strava',
      'preset-entry-1'
    );

    expect(insertOf(client).params[76]).toBe('shoe-1');
  });

  it('gives no shoe to an entry that is not a run', async () => {
    const client = makeClient('Bench Press', 'shoe-1');
    await create(
      client,
      'user-1',
      entry,
      'actor-1',
      'manual',
      'preset-entry-1'
    );

    expect(shoeQueryOf(client)).toBeUndefined();
    expect(insertOf(client).params[76]).toBeNull();
  });

  it('keeps the shoe the caller chose, including none', async () => {
    const chosen = makeClient('Running', 'shoe-1');
    await create(
      chosen,
      'user-1',
      { ...entry, shoe_id: 'shoe-2' },
      'actor-1',
      'manual',
      'preset-entry-1'
    );
    expect(shoeQueryOf(chosen)).toBeUndefined();
    expect(insertOf(chosen).params[76]).toBe('shoe-2');

    const none = makeClient('Running', 'shoe-1');
    await create(
      none,
      'user-1',
      { ...entry, shoe_id: null },
      'actor-1',
      'manual',
      'preset-entry-1'
    );
    expect(shoeQueryOf(none)).toBeUndefined();
    expect(insertOf(none).params[76]).toBeNull();
  });

  it('leaves a run without a shoe when there is no eligible default pair', async () => {
    const client = makeClient('Running', null);
    await create(
      client,
      'user-1',
      entry,
      'actor-1',
      'Garmin',
      'preset-entry-1'
    );

    expect(shoeQueryOf(client)).toBeDefined();
    expect(insertOf(client).params[76]).toBeNull();
  });
});
