import { vi, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { addDays, entryOneRepMaxKg, todayInZone } from '@workspace/shared';
import { buildExerciseTools } from '../ai/tools/exerciseTools.js';
import exerciseService from '../services/exerciseService.js';
import { createLoggedWorkoutForEntry } from '../services/loggedWorkoutForEntryService.js';
import { CalorieLinkError } from '../services/exerciseCalorieLinkService.js';
import workoutPresetService from '../services/workoutPresetService.js';
import exerciseDb from '../models/exercise.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { getResolvedExerciseCaloriesRange } from '../services/exerciseCalorieRangeService.js';
import { getExerciseAlternatives } from '../services/exerciseAlternativesService.js';
import { setWorkoutFeedbackForEntry } from '../services/workoutCoachingService.js';
import { getWorkoutCoachingSignals } from '../services/adaptiveWorkoutService.js';
import { getWorkoutCoachingSettings } from '../services/workoutCoachingService.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';
import { manageExerciseInput } from '../ai/tools/schemas/exercise.js';
import { withFixedActor } from '../db/poolManager.js';
import { ValidationError } from '../utils/errors.js';
import {
  fillEmptyEntryMusclesForUser,
  findOwnExercisesNamed,
  hasAssistedPlannedSets,
  mergeExercises,
  MergeExercisesError,
} from '../models/exerciseMerge.js';

vi.mock('../services/loggedWorkoutForEntryService', () => ({
  createLoggedWorkoutForEntry: vi.fn(),
}));
vi.mock('../services/exerciseService', () => ({
  default: {
    searchExercises: vi.fn(),
    searchExercisesPaginated: vi.fn(),
    createExercise: vi.fn(),
    createExerciseEntry: vi.fn(),
    updateExerciseEntry: vi.fn(),
    deleteExerciseEntry: vi.fn(),
    getExerciseById: vi.fn(),
    updateExercise: vi.fn(),
    getExerciseProgressData: vi.fn(),
    searchExternalExercises: vi.fn(),
    logWorkoutPresetGrouped: vi.fn(),
    createGroupedWorkoutSession: vi.fn(),
    deleteExercise: vi.fn(),
  },
}));
vi.mock('../services/workoutPresetService', () => ({
  default: {
    getWorkoutPresets: vi.fn(),
    getWorkoutPresetById: vi.fn(),
    createWorkoutPreset: vi.fn(),
    updateWorkoutPreset: vi.fn(),
    deleteWorkoutPreset: vi.fn(),
  },
}));
vi.mock('../models/exercise', () => ({
  default: {
    getExerciseById: vi.fn(),
    getExerciseDeletionImpact: vi.fn(),
    getExercisesWithPagination: vi.fn(),
    countExercises: vi.fn(),
  },
}));
vi.mock('../models/exerciseEntry', () => ({
  default: {
    getExerciseDiaryRange: vi.fn(),
    getExerciseDiaryPage: vi.fn(),
    getDailyExerciseTotalsRange: vi.fn(),
    getRecentExerciseEntries: vi.fn(),
    getExerciseUsage: vi.fn(),
  },
}));
vi.mock('../models/workoutPresetRepository', () => ({
  default: {
    getWorkoutPresetByName: vi.fn(),
  },
}));
vi.mock('../models/externalProviderRepository', () => ({
  default: {
    getActiveProvidersByTypes: vi.fn(),
  },
}));
vi.mock('../models/exerciseMerge', () => {
  class MergeExercisesError extends Error {
    constructor(
      public readonly code: string,
      message: string
    ) {
      super(message);
    }
  }
  return {
    ACTIVE_CALORIES: 'Active Calories',
    mergeExercises: vi.fn(),
    findOwnExercisesNamed: vi.fn().mockResolvedValue([]),
    hasAssistedPlannedSets: vi.fn().mockResolvedValue(false),
    fillEmptyEntryMusclesForUser: vi.fn(),
    MergeExercisesError,
  };
});
vi.mock('../services/exerciseCalorieRangeService', () => ({
  getResolvedExerciseCaloriesRange: vi.fn(),
  getResolvedExerciseCaloriesTotal: vi.fn(),
}));
vi.mock('../services/exerciseAlternativesService', () => ({
  getExerciseAlternatives: vi.fn(),
}));
vi.mock('../services/workoutCoachingService', () => {
  class WorkoutEntryNotInSessionError extends Error {
    constructor() {
      super('This exercise entry is not part of a logged workout session');
    }
  }
  class WorkoutSessionNotFoundError extends Error {}
  return {
    setWorkoutFeedbackForEntry: vi.fn(),
    getWorkoutCoachingSettings: vi.fn(),
    WorkoutEntryNotInSessionError,
    WorkoutSessionNotFoundError,
  };
});
vi.mock('../services/adaptiveWorkoutService', () => ({
  getWorkoutCoachingSignals: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const opts = toolOpts;
const DB_ERROR_TEXT =
  'Error [DB_ERROR]: A database error occurred.\n\nSuggestion: Do NOT retry the same call — it will fail the same way. Tell the user what failed and stop.';
const NOT_FOUND_RESOURCE_TEXT =
  "Error [NOT_FOUND]: Resource with ID 'unknown' not found.\n\nSuggestion: Check the ID and try again.";

const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const EXERCISE_ID = '22222222-2222-4222-8222-222222222222';
const EXERCISE_ID_2 = '33333333-3333-4333-8333-333333333333';
const PRESET_ID = 4;

let tools: ReturnType<typeof buildExerciseTools>;

beforeEach(() => {
  // Default: no resolved rows, so the tool falls back to the raw per-day totals and the
  // projection goldens below stay meaningful. Resolution itself is covered separately.
  vi.mocked(getResolvedExerciseCaloriesRange).mockResolvedValue(new Map());
  vi.clearAllMocks();
  tools = buildExerciseTools('user-1', 'UTC');
});

describe('sparky_manage_exercise validation', () => {
  it('rejects oversized JSON-string sets on log_exercise', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-01',
        sets: JSON.stringify(Array.from({ length: 201 }, () => ({ reps: 10 }))),
      },
      opts
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(exerciseService.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('rejects an oversized exercise list on log_workout', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout',
        entry_date: '2026-06-01',
        exercises: Array.from({ length: 101 }, () => ({
          exercise_id: EXERCISE_ID,
        })),
      },
      opts
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('infers action when missing from input parameters', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [],
      totalCount: 0,
    });
    // A search term alone still means a search, which is its own tool now.
    const result = await tools.sparky_manage_exercise.execute!(
      { searchTerm: 'pushups' },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({ total_count: 0 });
    expect(
      vi.mocked(exerciseService.searchExercisesPaginated).mock.calls[0]?.[1]
    ).toBe('pushups');
  });

  it('answers a call with an exercise and a start date from its progress', async () => {
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue([
      { entry_date: '2026-06-02', sets: [{ reps: 5, weight: 80 }] },
    ]);
    const result = await tools.sparky_manage_exercise.execute!(
      { exercise_id: EXERCISE_ID, start_date: '2026-06-01' },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({
      data: [{ entry_date: '2026-06-02', max_weight: 80 }],
    });
  });

  it('asks for an action when the fields fit no read', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      { entry_date: '2026-06-10', notes: 'felt strong' },
      opts
    );
    expect(result).toContain('The fields do not say what to do.');
    expect(exerciseEntryDb.getExerciseDiaryPage).not.toHaveBeenCalled();
  });
});

describe('sparky_search_exercises filters and errors', () => {
  it('rejects an equipment filter array longer than 20 items', async () => {
    const result = await tools.sparky_search_exercises.execute!(
      {
        query: 'row',
        equipment: Array.from({ length: 21 }, (_, index) => `eq-${index}`),
      },
      opts
    );
    expect(String(result)).toMatch(/equipment/);
    expect(exerciseService.searchExercisesPaginated).not.toHaveBeenCalled();
  });

  it('passes each listed equipment name as a filter of its own', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [],
      totalCount: 0,
    });
    await tools.sparky_search_exercises.execute!(
      { query: 'row', equipment: ['barbell', 'dumbbell'] },
      opts
    );
    expect(
      vi.mocked(exerciseService.searchExercisesPaginated).mock.calls[0]?.[3]
    ).toEqual(['barbell', 'dumbbell']);
  });

  it('maps service failures to DB_ERROR', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockRejectedValue(
      new Error('boom')
    );
    const result = await tools.sparky_search_exercises.execute!(
      { query: 'bench' },
      opts
    );
    expect(result).toBe(DB_ERROR_TEXT);
  });

  // A deterministic constraint violation used to reach the chat as a bare
  // "a database error occurred", so the only way to see what broke was to grep
  // the server log. Surface the constraint name (schema metadata, not row data).
  it('names the violated constraint instead of a bare DB error', async () => {
    const pgError = Object.assign(new Error('insert failed'), {
      code: '23514',
      constraint: 'food_variants_source_check',
    });
    vi.mocked(exerciseService.searchExercisesPaginated).mockRejectedValue(
      pgError
    );

    const result = await tools.sparky_search_exercises.execute!(
      { query: 'bench' },
      opts
    );

    expect(result).toContain('check constraint food_variants_source_check');
    // And it must never invite the blind identical retry that a deterministic
    // failure guarantees will fail again.
    expect(result).not.toContain('try again');
    expect(result).toContain('Do NOT retry');
  });
});

describe('create_exercise', () => {
  it('reuses an existing exercise matched case-insensitively', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Running' },
    ]);

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'create_exercise', name: 'running' },
      opts
    );

    expect(result).toBe(
      `✅ Exercise "Running" already exists (ID: ${EXERCISE_ID}); nothing was created.`
    );
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
  });

  it("creates with MCP's defaults when no exercise matches", async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Jump Rope',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'create_exercise', name: 'Jump Rope' },
      opts
    );

    expect(result).toBe(
      `✅ Exercise "Jump Rope" created (ID: ${EXERCISE_ID}). No primary muscles set, so its sets don't count toward muscle coverage in training_review and suggest_alternatives can't match on it until update_exercise sets primary_muscles.`
    );
    expect(exerciseService.createExercise).toHaveBeenCalledWith('user-1', {
      name: 'Jump Rope',
      category: 'custom',
      calories_per_hour: 300,
      description: null,
      is_custom: true,
      shared_with_public: false,
      source: 'manual',
    });
  });

  it('passes provided category, calories and description through', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Rowing',
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_exercise',
        name: 'Rowing',
        category: 'Cardio',
        calories_per_hour: 550,
        description: 'Indoor rower',
      },
      opts
    );

    expect(exerciseService.createExercise).toHaveBeenCalledWith('user-1', {
      name: 'Rowing',
      category: 'Cardio',
      calories_per_hour: 550,
      description: 'Indoor rower',
      modality: undefined,
      is_custom: true,
      shared_with_public: false,
      source: 'manual',
    });
  });

  it('passes an explicit modality through to the service', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Plank',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_exercise',
        name: 'Plank',
        category: 'Isometric',
        modality: 'duration',
      },
      opts
    );

    expect(result).toContain(
      `✅ Exercise "Plank" created (ID: ${EXERCISE_ID}).`
    );
    expect(exerciseService.createExercise).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'Plank', modality: 'duration' })
    );
  });

  it('stores muscles and equipment as the exercise editors resolve them', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Chin Up',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_exercise',
        name: 'Chin Up',
        primary_muscles: 'Lats, Biceps, lats',
        secondary_muscles: ['rear delts', 'Grip'],
        equipment: ['Pull-up bar', 'Olympic Bar 20kg'],
      },
      opts
    );

    expect(exerciseService.createExercise).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        primary_muscles: ['lats', 'biceps'],
        secondary_muscles: ['shoulders', 'Grip'],
        equipment: ['body only', 'Olympic Bar 20kg'],
      })
    );
    expect(result).toBe(
      `✅ Exercise "Chin Up" created (ID: ${EXERCISE_ID}). Kept as written, not a known muscle: Grip. training_review and suggest_alternatives only count the known muscle names. Kept as written, not standard equipment: Olympic Bar 20kg (fine for the user's own named bar or machine).`
    );
  });

  it('names close exercises with muscles when none were given', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      {
        id: EXERCISE_ID_2,
        name: 'Deadlift (Barbell)',
        primary_muscles: ['hamstrings', 'glutes'],
      },
      { id: 'no-muscles', name: 'Deadlift Wide Grip', primary_muscles: [] },
    ]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Deadlift',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'create_exercise', name: 'Deadlift' },
      opts
    );

    expect(result).toBe(
      `✅ Exercise "Deadlift" created (ID: ${EXERCISE_ID}). No primary muscles set, so its sets don't count toward muscle coverage in training_review and suggest_alternatives can't match on it until update_exercise sets primary_muscles. Similar exercises: "Deadlift (Barbell)" (ID: ${EXERCISE_ID_2}): hamstrings, glutes.`
    );
  });

  it('searches word by word when the full name finds only the new exercise', async () => {
    vi.mocked(exerciseService.searchExercises).mockImplementation(
      async (_u, term) =>
        // The new exercise is found only once it exists.
        term === 'Row (Plate Loaded)'
          ? vi.mocked(exerciseService.createExercise).mock.calls.length > 0
            ? [
                {
                  id: EXERCISE_ID,
                  name: 'Row (Plate Loaded)',
                  primary_muscles: [],
                },
                // A legacy `[null]` list holds no muscles.
                {
                  id: 'legacy-row',
                  name: 'Row (Plate Loaded) Legacy',
                  // Stored data the row type does not allow.
                  primary_muscles: [null] as unknown as string[],
                },
              ]
            : []
          : term === 'row'
            ? [
                {
                  id: EXERCISE_ID_2,
                  name: 'Barbell Row',
                  primary_muscles: ['lats'],
                },
              ]
            : []
    );
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Row (Plate Loaded)',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'create_exercise', name: 'Row (Plate Loaded)' },
      opts
    );

    expect(result).toContain(
      `Similar exercises: "Barbell Row" (ID: ${EXERCISE_ID_2}): lats.`
    );
  });

  it('leaves an existing exercise unchanged and says how to set its muscles', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Chin Up', user_id: 'user-1' },
    ]);
    const own = await tools.sparky_manage_exercise.execute!(
      { action: 'create_exercise', name: 'chin up', primary_muscles: ['lats'] },
      opts
    );
    expect(own).toBe(
      `✅ Exercise "Chin Up" already exists (ID: ${EXERCISE_ID}); nothing was created. Nothing was changed on it: use update_exercise to set its muscles or equipment.`
    );
    // A family delegate can't use update_exercise, so isn't sent there.
    const delegate = await withFixedActor('family-delegate', () =>
      tools.sparky_manage_exercise.execute!(
        {
          action: 'create_exercise',
          name: 'chin up',
          primary_muscles: ['lats'],
        },
        opts
      )
    );
    expect(delegate).toBe(
      `✅ Exercise "Chin Up" already exists (ID: ${EXERCISE_ID}); nothing was created. Nothing was changed on it: only the account owner can edit its muscles or equipment.`
    );

    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Chin Up', user_id: null },
    ]);
    const library = await tools.sparky_manage_exercise.execute!(
      { action: 'create_exercise', name: 'Chin Up', equipment: 'barbell' },
      opts
    );
    expect(library).toContain("It is not the user's own");
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
  });

  it('rejects a modality outside the enum', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_exercise',
        name: 'Plank',
        modality: 'time_only',
      } as never,
      opts
    );

    expect(result).toContain('modality');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
  });
});

describe('log_exercise', () => {
  it('defaults to General Exercise when exercise_id and exercise_name are missing', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'General Exercise',
    } as any);
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'log_exercise', entry_date: '2026-06-10' },
      opts
    );
    expect(result).toBe(
      '✅ Exercise logged for 2026-06-10.\nentry_id: 11111111-1111-4111-8111-111111111111'
    );
    expect(exerciseService.createExercise).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'General Exercise' })
    );
  });

  // Matches the web's entry_time contract; without it a chatbot-logged workout
  // had a NULL time and sorted differently in the diary than a web-logged one.
  it('persists entry_time when the user states a time', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        entry_time: '19:45',
        duration_minutes: 30,
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_time: '19:45' }),
      expect.anything()
    );
  });

  it('remaps a single misfiled start_date to entry_date instead of defaulting to today', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        // Cross-action key from get_exercise_progress; for a logging action
        // the intended date is unambiguous, so it must land on the entry.
        start_date: '2026-06-10',
        duration_minutes: 30,
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_date: '2026-06-10' }),
      expect.anything()
    );
  });

  it('does not default entry_date to today when both start_date and end_date are misfiled onto a log action', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        start_date: '2026-06-10',
        end_date: '2026-06-12',
        duration_minutes: 30,
      },
      opts
    );

    // The meaning is ambiguous, so the call must fail validation instead of
    // silently filing the entry on today's date.
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain('entry_date');
    expect(exerciseService.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('passes a negative (assisted) weight on to the insert', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: [{ reps: 8, weight: -20 }],
      },
      opts
    );
    expect(result).toContain('Exercise logged');
    const [, , data] = vi.mocked(exerciseService.createExerciseEntry).mock
      .calls[0];
    expect(data.sets?.[0]).toMatchObject({ reps: 8, weight: -20 });
  });

  it('refuses a negative weight before creating a new exercise for it', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_name: 'Assisted Dips',
        entry_date: '2026-06-10',
        sets: [{ reps: 8, weight: -20 }],
      },
      opts
    );
    expect(result).toContain('Nothing was logged');
    expect(result).toContain('modality: bodyweight_reps');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('says why when the exercise is not a bodyweight one', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockRejectedValue(
      new ValidationError(
        'Negative weight is only valid on a bodyweight exercise.'
      )
    );
    const logged = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: [{ reps: 8, weight: -20 }],
      },
      opts
    );
    expect(logged).toContain(
      'Nothing was logged. Negative weight is only valid on a bodyweight exercise.'
    );

    vi.mocked(exerciseService.updateExerciseEntry).mockRejectedValue(
      new ValidationError(
        'Negative weight is only valid on a bodyweight exercise.'
      )
    );
    const updated = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise_entry',
        entry_id: ENTRY_ID,
        sets: [{ reps: 8, weight: -20 }],
      },
      opts
    );
    expect(updated).toContain(
      'Nothing was changed. Negative weight is only valid on a bodyweight exercise.'
    );
  });

  it('removes the exercise it created when the insert is refused', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Sled Push',
    } as any);
    vi.mocked(exerciseDb.getExerciseDeletionImpact).mockResolvedValue({
      totalReferences: 0,
    } as any);
    vi.mocked(exerciseService.createExerciseEntry).mockRejectedValue(
      new ValidationError('Some rule the insert checks.')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_name: 'Sled Push',
        entry_date: '2026-06-10',
        sets: [{ reps: 8, weight: 40 }],
      },
      opts
    );
    expect(result).toContain(
      'Nothing was logged. Some rule the insert checks.'
    );
    expect(exerciseService.deleteExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID
    );
  });

  it('update_exercise_entry passes a negative weight on, and still caps it', async () => {
    vi.mocked(exerciseService.updateExerciseEntry).mockResolvedValue(
      undefined as never
    );
    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise_entry',
        entry_id: ENTRY_ID,
        sets: [{ reps: 8, weight: -12.5 }],
      },
      opts
    );
    const [, , , data] = vi.mocked(exerciseService.updateExerciseEntry).mock
      .calls[0];
    expect(data.sets?.[0]).toMatchObject({ weight: -12.5 });

    vi.mocked(exerciseService.updateExerciseEntry).mockClear();
    const tooBig = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise_entry',
        entry_id: ENTRY_ID,
        sets: [{ reps: 8, weight: -100_000_000 }],
      },
      opts
    );
    expect(String(tooBig)).toContain('weight');
    expect(exerciseService.updateExerciseEntry).not.toHaveBeenCalled();
  });

  it('update_exercise_entry remaps a single misfiled start_date to entry_date and moves the entry', async () => {
    vi.mocked(exerciseService.updateExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise_entry',
        entry_id: ENTRY_ID,
        // Cross-action key from get_exercise_progress; for an entry update
        // the intended date is unambiguous, so the entry must move.
        start_date: '2026-06-15',
      },
      opts
    );

    expect(exerciseService.updateExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      expect.objectContaining({ entry_date: '2026-06-15' })
    );
  });

  it('update_exercise_entry errors (does not silently skip the date) when both start_date and end_date are misfiled', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise_entry',
        entry_id: ENTRY_ID,
        start_date: '2026-06-15',
        end_date: '2026-06-20',
      },
      opts
    );

    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(exerciseService.updateExerciseEntry).not.toHaveBeenCalled();
  });

  it('logs by exercise_id with repository-shaped sets', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        duration_minutes: 40,
        sets: [
          { reps: 10, weight: 60 },
          { reps: 8, weight: 65, set_type: 'Drop Set' },
        ],
      },
      opts
    );

    expect(result).toBe(
      '✅ Exercise logged for 2026-06-10.\nentry_id: 11111111-1111-4111-8111-111111111111'
    );
    expect(exerciseService.searchExercises).not.toHaveBeenCalled();
    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        duration_minutes: 40,
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            reps: 10,
            weight: 60,
            duration: null,
            distance: null,
            target_pace: null,
            target_rpe: null,
            rest_time: null,
            rpe: null,
            rir: null,
            notes: null,
          },
          {
            set_number: 2,
            set_type: 'Drop Set',
            reps: 8,
            weight: 65,
            duration: null,
            distance: null,
            target_pace: null,
            target_rpe: null,
            rest_time: null,
            rpe: null,
            rir: null,
            notes: null,
          },
        ],
      },
      { skipDuplicateCheck: true }
    );
  });

  it('prefers the case-insensitive exact name match over substring matches', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID_2, name: 'Running Intervals' },
      { id: EXERCISE_ID, name: 'Running' },
    ]);
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_name: 'running',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ exercise_id: EXERCISE_ID }),
      { skipDuplicateCheck: true }
    );
  });

  it('falls back to the first fuzzy match', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID_2, name: 'Running Intervals' },
    ]);
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_name: 'running',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ exercise_id: EXERCISE_ID_2 }),
      { skipDuplicateCheck: true }
    );
  });

  it('auto-creates a custom 300 kcal/h exercise when nothing matches', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Underwater Hockey',
    });
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_name: 'Underwater Hockey',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Exercise logged for 2026-06-10.\nentry_id: 11111111-1111-4111-8111-111111111111'
    );
    expect(exerciseService.createExercise).toHaveBeenCalledWith('user-1', {
      name: 'Underwater Hockey',
      category: 'custom',
      calories_per_hour: 300,
      is_custom: true,
      shared_with_public: false,
      source: 'manual',
    });
    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ exercise_id: EXERCISE_ID }),
      { skipDuplicateCheck: true }
    );
  });

  it('parses sets passed as a JSON string', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: '[{"reps":5,"weight":100}]',
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            reps: 5,
            weight: 100,
            duration: null,
            distance: null,
            target_pace: null,
            target_rpe: null,
            rest_time: null,
            rpe: null,
            rir: null,
            notes: null,
          },
        ],
      }),
      { skipDuplicateCheck: true }
    );
  });

  it('records RIR per set and clamps it when a JSON-string set skips the schema', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: '[{"reps":8,"weight":100,"rir":2},{"reps":6,"weight":100,"rir":15}]',
      },
      opts
    );

    const call = vi.mocked(exerciseService.createExerciseEntry).mock
      .calls[0]![2] as { sets: { rir: number | null }[] };
    expect(call.sets.map((set) => set.rir)).toEqual([2, 10]);
  });

  it('keeps a null set field as not set instead of 0', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    // The published schema runs first, as in the MCP and chat paths.
    const args = manageExerciseInput.parse({
      action: 'log_exercise',
      exercise_id: EXERCISE_ID,
      entry_date: '2026-06-10',
      sets: [
        {
          reps: 5,
          weight: 100,
          duration: null,
          distance: null,
          rest_time: null,
          rpe: null,
          rir: null,
          notes: null,
        },
      ],
    });

    await tools.sparky_manage_exercise.execute!(args, opts);

    const call = vi.mocked(exerciseService.createExerciseEntry).mock
      .calls[0]![2] as { sets: Record<string, unknown>[] };
    // rir 0 would mean "to failure".
    expect(call.sets[0]).toMatchObject({
      reps: 5,
      weight: 100,
      duration: null,
      distance: null,
      rest_time: null,
      rpe: null,
      notes: null,
    });
    expect(call.sets[0].rir).toBeNull();
  });

  it('keeps a blank set field as not set and an explicit 0 as 0', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    const args = manageExerciseInput.parse({
      action: 'log_exercise',
      exercise_id: EXERCISE_ID,
      entry_date: '2026-06-10',
      sets: [
        { reps: 5, weight: '', rpe: ' ', rir: '', set_type: null, notes: '' },
        { reps: 0, weight: 0, rir: 0 },
      ],
    });

    await tools.sparky_manage_exercise.execute!(args, opts);

    const call = vi.mocked(exerciseService.createExerciseEntry).mock
      .calls[0]![2] as { sets: Record<string, unknown>[] };
    expect(call.sets[0]).toMatchObject({
      reps: 5,
      weight: null,
      rpe: null,
      set_type: 'Working Set',
      notes: null,
    });
    expect(call.sets[0].rir).toBeNull();
    expect(call.sets[1]).toMatchObject({ reps: 0, weight: 0, rir: 0 });
  });

  it('keeps a blank field as not set in JSON-string sets', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: '[{"reps":5,"weight":"","rpe":"","rir":null,"distance":" ","notes":"","set_type":" "},{"reps":0,"weight":0}]',
      },
      opts
    );

    const call = vi.mocked(exerciseService.createExerciseEntry).mock
      .calls[0]![2] as { sets: Record<string, unknown>[] };
    expect(call.sets[0]).toMatchObject({
      reps: 5,
      weight: null,
      rpe: null,
      rir: null,
      distance: null,
      notes: null,
      set_type: 'Working Set',
    });
    expect(call.sets[1]).toMatchObject({ reps: 0, weight: 0 });
  });

  it('logs without sets when sets is null', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    const args = manageExerciseInput.parse({
      action: 'log_exercise',
      exercise_id: EXERCISE_ID,
      entry_date: '2026-06-10',
      duration_minutes: 30,
      sets: null,
    });

    const result = await tools.sparky_manage_exercise.execute!(args, opts);

    expect(result).toContain('Exercise logged');
    const call = vi.mocked(exerciseService.createExerciseEntry).mock
      .calls[0]![2] as { sets?: unknown[] };
    expect(call.sets ?? []).toEqual([]);
  });

  it('persists per-set distance for cardio sets', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        duration_minutes: 30,
        sets: [{ duration: 1800, distance: 5.2 }],
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        sets: [expect.objectContaining({ duration: 1800, distance: 5.2 })],
      }),
      { skipDuplicateCheck: true }
    );
  });

  it('rejects a fractional set duration (per-set duration is integer seconds)', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: [{ reps: 5, duration: 90.5 }],
      },
      opts
    );

    // The sets union collapses inner paths, so the issue is reported on 'sets'.
    expect(result).toBe('Error [VALIDATION]: sets: Invalid input');
    expect(exerciseService.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('rounds fractional durations arriving through the JSON-string sets branch', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: '[{"reps":5,"duration":90.6}]',
      },
      opts
    );

    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        sets: [expect.objectContaining({ duration: 91 })],
      }),
      { skipDuplicateCheck: true }
    );
  });

  it('ignores an unparseable sets string and still logs', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_date: '2026-06-10',
        sets: '{not json',
      },
      opts
    );

    expect(result).toBe(
      '✅ Exercise logged for 2026-06-10.\nentry_id: 11111111-1111-4111-8111-111111111111'
    );
    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ sets: undefined }),
      { skipDuplicateCheck: true }
    );
  });
});

describe('log_workout', () => {
  const LIBRARY = [
    'Deadlift (Barbell)',
    'Leg Press',
    'Lying Leg Curl',
    'Row (Plate Loaded One Hand)',
    'Chin Up',
    'Face Pull',
    'Bicep Curl (Dumbbell)',
    'Plank',
  ].map((name, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    name,
  }));

  // Substring search, like the real one.
  function mockLibrary(rows = LIBRARY) {
    vi.mocked(exerciseService.searchExercises).mockImplementation(
      async (_user, term) =>
        rows.filter((r) =>
          r.name.toLowerCase().includes(String(term).toLowerCase())
        )
    );
  }

  // Echoes the session the service would build, entries in sort_order.
  function mockSession() {
    vi.mocked(exerciseService.createGroupedWorkoutSession).mockImplementation(
      async (_user, _actor, data) =>
        ({
          id: 'session-1',
          name: data.name,
          exercises: data.exercises.map(
            (e: { exercise_id: string; sets: unknown[] }, i: number) => ({
              id: `entry-${i + 1}`,
              exercise_id: e.exercise_id,
              exercise_snapshot: {
                name:
                  LIBRARY.find((r) => r.id === e.exercise_id)?.name ??
                  'Created',
              },
              sets: e.sets,
            })
          ),
        }) as never
    );
  }

  function logWorkout(args: Record<string, unknown>) {
    return tools.sparky_manage_exercise.execute!(
      { action: 'log_workout', entry_date: '2026-11-24', ...args },
      opts
    ) as Promise<string>;
  }

  it('adds exercises to a synced workout instead of logging them alone', async () => {
    mockLibrary();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({ id: 'x' });
    vi.mocked(createLoggedWorkoutForEntry).mockResolvedValue({
      replayed: false,
      session: {
        id: 'session-1',
        name: 'Watch strength',
        entry_date: '2026-11-20',
        exercises: [
          {
            id: 'entry-1',
            exercise_id: LIBRARY[0].id,
            exercise_snapshot: { name: LIBRARY[0].name },
            sets: [],
          },
        ],
      } as never,
    });

    const result = await logWorkout({
      synced_entry_id: EXERCISE_ID,
      exercises: [{ exercise_id: LIBRARY[0].id, sets: [{ reps: 5 }] }],
    });

    expect(result).toContain('for 2026-11-20');
    expect(vi.mocked(createLoggedWorkoutForEntry).mock.calls[0]?.[2]).toBe(
      EXERCISE_ID
    );
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('logs nothing when the synced workout is already linked', async () => {
    mockLibrary();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({ id: 'x' });
    vi.mocked(createLoggedWorkoutForEntry).mockRejectedValue(
      new CalorieLinkError('This workout is already linked.', 409)
    );

    const result = await logWorkout({
      synced_entry_id: EXERCISE_ID,
      exercises: [{ exercise_id: LIBRARY[0].id, sets: [{ reps: 5 }] }],
    });

    expect(result).toContain(
      'Nothing was logged. This workout is already linked.'
    );
  });

  it('logs eight exercises in one session and returns their entry IDs in order', async () => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({ id: 'x' });

    const exercises = LIBRARY.map((row, i) =>
      i === 4
        ? { exercise_id: row.id, sets: [{ reps: 4 }, { reps: 3 }] }
        : {
            exercise_name: row.name.toUpperCase(),
            sets: [{ reps: 10, weight: 40, rpe: 8 }],
          }
    );
    const result = await logWorkout({
      name: 'Pull day',
      notes: 'Felt strong',
      entry_time: '13:30',
      exercises,
    });

    expect(result.split('\n')).toEqual([
      '✅ Logged workout "Pull day" for 2026-11-24 with 8 exercises. session_id: session-1',
      ...LIBRARY.map(
        (row, i) =>
          `${i + 1}. ${row.name} — ${i === 4 ? '2 sets' : '1 set'}, entry_id: entry-${i + 1}, exercise_id: ${row.id}`
      ),
    ]);
    expect(exerciseService.createGroupedWorkoutSession).toHaveBeenCalledTimes(
      1
    );
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data).toMatchObject({
      entry_date: '2026-11-24',
      name: 'Pull day',
      notes: 'Felt strong',
      source: 'manual',
    });
    // Like a web form log: no live timing, so no finished_at (status derives
    // as completed), and never the current time for a past day.
    expect(data).not.toHaveProperty('finished_at');
    expect(
      data.exercises.map((e: { sort_order: number }) => e.sort_order)
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(data.exercises[0]).toMatchObject({
      exercise_id: LIBRARY[0].id,
      entry_time: '13:30',
      sets: [
        {
          set_number: 1,
          set_type: 'Working Set',
          reps: 10,
          weight: 40,
          rpe: 8,
        },
      ],
    });
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
  });

  it('logs nothing when a name has no exact match and lists close matches', async () => {
    mockLibrary();
    const result = await logWorkout({
      exercises: [
        { exercise_name: 'Leg Press' },
        { exercise_name: 'Row (Plate Loaded)' },
        { exercise_name: 'Zercher Squat' },
      ],
    });

    expect(result).toBe(
      [
        'Error [NOT_FOUND]: Nothing was logged.',
        '2. No exercise matches "Row (Plate Loaded)". Close matches:',
        `   - "Row (Plate Loaded One Hand)", exercise_id: ${LIBRARY[3].id}`,
        '3. No exercise is named "Zercher Squat", and none is close.',
        '',
        'Suggestion: Ask the user which exercise they mean, then retry with its exercise_id, or set create_if_missing=true to create the missing names as custom exercises.',
      ].join('\n')
    );
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('logs nothing for an exercise_id that does not exist', async () => {
    mockLibrary();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(undefined);
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Plank' }, { exercise_id: EXERCISE_ID }],
    });

    expect(result).toContain(`2. No exercise has exercise_id ${EXERCISE_ID}.`);
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('creates a missing name once with create_if_missing and logs it', async () => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: 'new-exercise',
    });
    const result = await logWorkout({
      create_if_missing: 'true',
      exercises: [
        { exercise_name: 'Zercher Squat', sets: [{ reps: 5, weight: 60 }] },
        { exercise_name: 'Plank' },
        { exercise_name: 'zercher squat ' },
      ],
    });

    expect(exerciseService.createExercise).toHaveBeenCalledTimes(1);
    expect(exerciseService.createExercise).toHaveBeenCalledWith('user-1', {
      name: 'Zercher Squat',
      category: 'custom',
      calories_per_hour: 300,
      is_custom: true,
      shared_with_public: false,
      source: 'manual',
    });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.name).toBe('Workout');
    expect(
      data.exercises.map((e: { exercise_id: string }) => e.exercise_id)
    ).toEqual(['new-exercise', LIBRARY[7].id, 'new-exercise']);
    expect(result).toContain(
      'Created as custom exercises: "Zercher Squat" (exercise_id: new-exercise)'
    );
  });

  it.each([
    ['Squats', 'Squat'],
    ['squat', 'Squats'],
    ['Deadlifts (Barbell)', 'Deadlift (Barbell)'],
    ['Lunges', 'Lunge'],
    ['Pull Ups', 'Pull-Up'],
    ['Fly', 'Flies'],
    ['Barbell Squats', 'Barbell Squat'],
    ['Glute Squeezes', 'Glute Squeeze'],
    ['Dumbbell Fly', 'Dumbbell Flies'],
    ['Cable Flyes', 'Cable Fly'],
    ['Farmers Walk', "Farmer's Walk"],
    ['Farmer’s Walk', 'Farmers Walk'],
  ])(
    'matches %s to the library exercise %s instead of creating a copy',
    async (given, stored) => {
      mockLibrary([{ id: EXERCISE_ID, name: stored }]);
      mockSession();
      const result = await logWorkout({
        create_if_missing: true,
        exercises: [{ exercise_name: given }],
      });
      expect(result).toContain('with 1 exercise');
      expect(exerciseService.createExercise).not.toHaveBeenCalled();
      const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
        .mock.calls[0];
      expect(data.exercises[0].exercise_id).toBe(EXERCISE_ID);
    }
  );

  it("prefers the user's own plural match over a System one", async () => {
    mockLibrary([
      { id: 'system', name: 'Fly', user_id: null } as never,
      { id: 'own', name: 'Flies', user_id: 'user-1' } as never,
    ]);
    mockSession();
    await logWorkout({ exercises: [{ exercise_name: 'Flys' }] });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].exercise_id).toBe('own');
  });

  it('prefers an exact name over a plural match', async () => {
    mockLibrary([
      { id: 'plural', name: 'Squats' },
      { id: EXERCISE_ID, name: 'Squat' },
    ]);
    mockSession();
    await logWorkout({ exercises: [{ exercise_name: 'Squat' }] });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].exercise_id).toBe(EXERCISE_ID);
  });

  it('creates "Zercher Squats" and "zercher squat" only once', async () => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: 'new-exercise',
    });
    await logWorkout({
      create_if_missing: true,
      exercises: [
        { exercise_name: 'Zercher Squats' },
        { exercise_name: 'zercher squat' },
      ],
    });
    expect(exerciseService.createExercise).toHaveBeenCalledTimes(1);
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(
      data.exercises.map((e: { exercise_id: string }) => e.exercise_id)
    ).toEqual(['new-exercise', 'new-exercise']);
  });

  it('rejects an assisted weight on a new exercise before creating it', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [
        { exercise_name: 'Assisted Dips', sets: [{ reps: 8, weight: -20 }] },
      ],
    });
    expect(result).toContain('Nothing was logged');
    expect(result).toContain('modality: bodyweight_reps');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('keeps the library searches for a long name bounded', async () => {
    mockLibrary();
    mockSession();
    const name = Array.from(
      { length: 40 },
      (_, i) => `${String.fromCharCode(97 + (i % 26))}${i}y`
    ).join(' ');
    vi.mocked(exerciseService.searchExercises).mockClear();
    const result = await logWorkout({ exercises: [{ exercise_name: name }] });
    expect(result).toContain('Nothing was logged');
    expect(
      vi.mocked(exerciseService.searchExercises).mock.calls.length
    ).toBeLessThanOrEqual(12);
  });

  it('creates a multi-line exercise name on one line', async () => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: 'new-exercise',
    });
    await logWorkout({
      create_if_missing: true,
      exercises: [{ exercise_name: 'Zercher\n  Squat' }],
    });
    expect(
      vi.mocked(exerciseService.createExercise).mock.calls[0][1]
    ).toMatchObject({ name: 'Zercher Squat' });
  });

  it('refuses create_if_missing for a family member and writes nothing', async () => {
    mockLibrary();
    mockSession();
    const result = await withFixedActor('family-delegate', () =>
      logWorkout({
        create_if_missing: true,
        exercises: [
          { exercise_name: 'Plank' },
          { exercise_name: 'Zercher Squat' },
        ],
      })
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('"Zercher Squat"');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('logs existing exercises for a family member', async () => {
    mockLibrary();
    mockSession();
    const result = await withFixedActor('family-delegate', () =>
      logWorkout({
        create_if_missing: true,
        exercises: [{ exercise_name: 'Plank' }],
      })
    );
    expect(result).toContain('with 1 exercise');
    const [, actor] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(actor).toBe('family-delegate');
  });

  it('treats null fields on items and sets as not set', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      exercises: [
        {
          exercise_name: 'Plank',
          exercise_id: null,
          notes: null,
          duration_minutes: null,
          sets: [{ reps: 5, weight: 20, rir: null, rpe: null, notes: null }],
        },
      ],
    });
    expect(result).toContain('with 1 exercise');
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].notes).toBeNull();
    // A null rir must not become 0 (to failure).
    expect(data.exercises[0].sets[0].rir).toBeNull();
    expect(data.exercises[0].sets[0].rpe).toBeNull();
  });

  it('treats empty strings as not set', async () => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Squat',
    });
    const result = await logWorkout({
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: '',
          notes: ' ',
          calories_burned: '',
          sets: [{ reps: 5, rir: '', rpe: '' }],
        },
      ],
    });
    expect(result).toContain('with 1 exercise');
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    // "" must not become 0 (to failure, or a 0 kcal override).
    expect(data.exercises[0].sets[0].rir).toBeNull();
    expect(data.exercises[0].sets[0].rpe).toBeNull();
    expect(data.exercises[0].calories_burned).toBeUndefined();
  });

  it('rejects an unknown item or set key from an array instead of dropping it', async () => {
    mockLibrary();
    mockSession();
    for (const item of [
      { exercise_name: 'Plank', sets: [{ reps: 5, weigth: 20 }] },
      { exercise_name: 'Plank', reps: 10 },
    ]) {
      const args = manageExerciseInput.parse({
        action: 'log_workout',
        entry_date: '2026-11-24',
        exercises: [item],
      });
      const result = (await tools.sparky_manage_exercise.execute!(
        args,
        opts
      )) as string;
      expect(result).toContain('Unrecognized key');
    }
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('accepts a blank exercise_id and set_type from an array', async () => {
    mockLibrary();
    mockSession();
    const args = manageExerciseInput.parse({
      action: 'log_workout',
      entry_date: '2026-11-24',
      exercises: [
        {
          exercise_id: '',
          exercise_name: 'Plank',
          sets: [{ duration: 60, set_type: '' }],
        },
      ],
    });
    const result = (await tools.sparky_manage_exercise.execute!(
      args,
      opts
    )) as string;
    expect(result).toContain('with 1 exercise');
  });

  it.each([null, ''])(
    'logs an array item with sets: %j and no sets',
    async (sets) => {
      mockLibrary();
      mockSession();
      const args = manageExerciseInput.parse({
        action: 'log_workout',
        entry_date: '2026-11-24',
        exercises: [{ exercise_name: 'Plank', duration_minutes: 2, sets }],
      });
      const result = (await tools.sparky_manage_exercise.execute!(
        args,
        opts
      )) as string;
      expect(result).toContain('with 1 exercise');
      const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
        .mock.calls[0];
      expect(data.exercises[0].sets).toEqual([]);
    }
  );

  it('rejects a blank unknown set key instead of dropping it', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Plank', sets: [{ reps: 5, weigth: ' ' }] }],
    });
    expect(result).toContain('Unrecognized key');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('rejects a deeply nested set as invalid input, not a database error', async () => {
    mockLibrary();
    mockSession();
    // Built as text: JSON.stringify recurses and overflows the stack at this
    // depth on some platforms, before the code under test is reached.
    const depth = 20000;
    const nestedSet =
      '{"sets":['.repeat(depth) + '{"reps":1}' + ']}'.repeat(depth);
    const result = await logWorkout({
      exercises: `[{"exercise_name":"Plank","sets":[${nestedSet}]}]`,
    });
    expect(result).toContain('Unrecognized key');
    expect(result).not.toContain('DB_ERROR');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('treats a whitespace-only set note as not set in both encodings', async () => {
    const exercises = [
      {
        exercise_name: 'Plank',
        sets: [{ duration: 60, notes: ' '.repeat(1001) }],
      },
    ];
    for (const encoded of [exercises, JSON.stringify(exercises)]) {
      mockLibrary();
      mockSession();
      vi.mocked(exerciseService.createGroupedWorkoutSession).mockClear();
      const args = manageExerciseInput.parse({
        action: 'log_workout',
        entry_date: '2026-11-24',
        exercises: encoded,
      });
      const result = (await tools.sparky_manage_exercise.execute!(
        args,
        opts
      )) as string;
      expect(result).toContain('with 1 exercise');
      const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
        .mock.calls[0];
      expect(data.exercises[0].sets[0].notes ?? null).toBeNull();
    }
  });

  it('rejects a fractional rest_time before writing anything', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      exercises: [
        { exercise_name: 'Plank', sets: [{ reps: 5, rest_time: 7.5 }] },
      ],
    });
    expect(result).toContain('rest_time');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
    vi.mocked(exerciseService.createGroupedWorkoutSession).mockClear();
    mockSession();
    const ok = await logWorkout({
      exercises: [
        { exercise_name: 'Plank', sets: [{ reps: 5, rest_time: 8 }] },
      ],
    });
    expect(ok).toContain('with 1 exercise');
  });

  it('keeps a boolean superset_group for an array preset', async () => {
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Push',
      exercises: [{ exercise_id: EXERCISE_ID, superset_group: true }],
    });
    expect(args.exercises).toEqual([
      { exercise_id: EXERCISE_ID, superset_group: true },
    ]);
  });

  it.each(['reps', 'duration', 'rest_time'])(
    'rejects a %s above the integer column range before writing',
    async (field) => {
      mockLibrary();
      mockSession();
      const result = await logWorkout({
        exercises: [
          { exercise_name: 'Plank', sets: [{ reps: 5, [field]: 2147483648 }] },
        ],
      });
      expect(result).toContain(field);
      expect(
        exerciseService.createGroupedWorkoutSession
      ).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['weight', { reps: 5, weight: 100_000_000 }, undefined],
    ['weight', { reps: 5, weight: -100_000_000 }, undefined],
    ['superset_group', { reps: 5 }, 2147483648],
  ])(
    'rejects a %s outside its column range before writing',
    async (field, set, group) => {
      mockLibrary();
      mockSession();
      const result = await logWorkout({
        exercises: [
          { exercise_name: 'Plank', sets: [set], superset_group: group },
        ],
      });
      expect(result).toContain(field);
      expect(
        exerciseService.createGroupedWorkoutSession
      ).not.toHaveBeenCalled();
    }
  );

  it('keeps boolean set metrics for an array preset and coerces them', async () => {
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Push',
      exercises: [{ exercise_id: EXERCISE_ID, sets: [{ reps: true }] }],
    });
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 'preset-1',
      name: 'Push',
      exercises: [],
    } as never);
    const result = await tools.sparky_manage_exercise.execute!(args, opts);
    expect(String(result)).not.toMatch(/error/i);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].sets[0].reps).toBe(1);
  });

  it('accepts a boolean rpe on an array preset, as main did', async () => {
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Push',
      exercises: [{ exercise_id: EXERCISE_ID, sets: [{ reps: 5, rpe: true }] }],
    });
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 'preset-1',
      name: 'Push',
      exercises: [],
    } as never);
    const result = await tools.sparky_manage_exercise.execute!(args, opts);
    expect(String(result)).not.toMatch(/error/i);
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledOnce();
  });

  it('rejects a boolean set metric on log_workout', async () => {
    mockLibrary();
    mockSession();
    const args = manageExerciseInput.parse({
      action: 'log_workout',
      entry_date: '2026-11-24',
      exercises: [{ exercise_name: 'Plank', sets: [{ reps: true }] }],
    });
    const result = (await tools.sparky_manage_exercise.execute!(
      args,
      opts
    )) as string;
    expect(result).toContain('reps');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('rejects a boolean superset_group on log_workout', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Plank', superset_group: true }],
    });
    expect(result).toContain('superset_group');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('still rejects a set note over 1000 characters', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      exercises: [
        {
          exercise_name: 'Plank',
          sets: [{ duration: 60, notes: 'x'.repeat(1001) }],
        },
      ],
    });
    expect(result).toContain('<=1000 characters');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('passes a negative (assisted) weight on to the insert', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Plank', sets: [{ reps: 8, weight: -20 }] }],
    });
    expect(result).toContain('with 1 exercise');
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].sets[0].weight).toBe(-20);
  });

  it('searches the library once per term when a name repeats', async () => {
    mockLibrary();
    await logWorkout({
      exercises: [{ exercise_name: 'Station Incline Press' }],
    });
    const once = vi.mocked(exerciseService.searchExercises).mock.calls.length;
    vi.mocked(exerciseService.searchExercises).mockClear();
    const result = await logWorkout({
      exercises: Array.from({ length: 5 }, () => ({
        exercise_name: 'Station Incline Press',
      })),
    });
    // Every item still gets its own numbered problem.
    expect(result).toContain('5. No exercise matches "Station Incline Press"');
    expect(vi.mocked(exerciseService.searchExercises).mock.calls.length).toBe(
      once
    );
  });

  it.each([
    { calories_burned: false },
    { duration_minutes: true },
    { sets: [{ reps: true }] },
    { sets: [{ weight: [20] }] },
  ])(
    'rejects a non-numeric metric in a JSON-string list: %j',
    async (extra) => {
      mockLibrary();
      mockSession();
      const result = await logWorkout({
        exercises: JSON.stringify([{ exercise_name: 'Plank', ...extra }]),
      });
      expect(result).toMatch(/^Error \[VALIDATION\]/);
      expect(
        exerciseService.createGroupedWorkoutSession
      ).not.toHaveBeenCalled();
    }
  );

  it('does not suggest create_if_missing when only an exercise_id is wrong', async () => {
    mockLibrary();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(undefined);
    const result = await logWorkout({
      exercises: [{ exercise_id: EXERCISE_ID }],
    });
    expect(result).toContain('No exercise has exercise_id');
    expect(result).not.toContain('create_if_missing');
    expect(result).toContain('sparky_search_exercises');
  });

  it('keeps a multi-line exercise name on one result line', async () => {
    mockLibrary();
    vi.mocked(exerciseService.createGroupedWorkoutSession).mockResolvedValue({
      id: 'session-1',
      name: 'Workout',
      exercises: [
        {
          id: 'entry-1',
          exercise_id: EXERCISE_ID,
          exercise_snapshot: { name: 'Leg\nPress' },
          sets: [],
        },
      ],
    } as never);
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Leg Press',
    });
    const result = await logWorkout({
      exercises: [{ exercise_id: EXERCISE_ID }],
    });
    expect(result).toContain('1. Leg Press — 0 sets, entry_id: entry-1');
  });

  it('keeps null set metrics unset through the published schema', async () => {
    mockLibrary();
    mockSession();
    // The model's call goes through the flat schema first, as on MCP.
    const args = manageExerciseInput.parse({
      action: 'log_workout',
      entry_date: '2026-11-24',
      exercises: [
        {
          exercise_id: null,
          exercise_name: 'Plank',
          superset_group: null,
          sets: [
            {
              duration: 60,
              reps: null,
              weight: null,
              distance: null,
              rest_time: null,
              set_type: null,
              notes: null,
            },
            { reps: 0, weight: '20' },
          ],
        },
      ],
    });
    const result = (await tools.sparky_manage_exercise.execute!(
      args,
      opts
    )) as string;
    expect(result).toContain('with 1 exercise');
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    const [unset, zero] = data.exercises[0].sets;
    expect(unset.duration).toBe(60);
    expect(unset.reps).toBeNull();
    expect(unset.weight).toBeNull();
    expect(unset.distance).toBeNull();
    // An explicit 0 stays 0.
    expect(zero.reps).toBe(0);
    expect(zero.weight).toBe(20);
  });

  it("finds the user's own -ies plural when a System plural matches first", async () => {
    mockLibrary([
      { id: 'system', name: 'Chest Flys', user_id: null } as never,
      { id: 'own', name: 'Chest Flies', user_id: 'user-1' } as never,
    ]);
    mockSession();
    await logWorkout({ exercises: [{ exercise_name: 'Chest Fly' }] });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].exercise_id).toBe('own');
  });

  it('rejects a name with no letters or digits instead of creating it', async () => {
    mockLibrary();
    mockSession();
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [{ exercise_name: '???' }],
    });
    expect(result).toContain('"???" is not an exercise name');
    expect(result).not.toContain('create_if_missing');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('does not suggest create_if_missing when logging for a family member', async () => {
    mockLibrary();
    const result = await withFixedActor('family-delegate', () =>
      logWorkout({ exercises: [{ exercise_name: 'Zercher Squat' }] })
    );
    expect(result).toContain('Nothing was logged');
    expect(result).toContain(
      'create_if_missing is not available when logging for a family member'
    );
    expect(result).not.toContain('set create_if_missing=true');
  });

  it('accepts exercises as a JSON string and rejects broken JSON', async () => {
    mockLibrary();
    mockSession();
    const ok = await logWorkout({
      exercises: JSON.stringify([{ exercise_name: 'Plank' }]),
    });
    expect(ok).toContain('with 1 exercise. session_id: session-1');

    const broken = await logWorkout({ exercises: '[{"exercise_name":' });
    expect(broken).toBe(
      'Error [VALIDATION]: Invalid JSON format for exercises'
    );
  });

  it('names the field of a bad set', async () => {
    const result = await logWorkout({
      exercises: [
        { exercise_name: 'Plank' },
        {
          exercise_name: 'Leg Press',
          sets: [{ reps: 5, set_type: 'Warm-up' }],
        },
      ],
    });
    expect(result).toContain('1.sets.0.set_type');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('rejects an exercise with neither exercise_id nor exercise_name', async () => {
    const result = await logWorkout({ exercises: [{ notes: 'what?' }] });
    expect(result).toContain(
      'Each exercise needs exercise_id or exercise_name'
    );
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('creates nothing with create_if_missing when another item fails', async () => {
    mockLibrary();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(undefined);
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [
        { exercise_name: 'Zercher Squat' },
        { exercise_id: EXERCISE_ID },
      ],
    });
    expect(result).toContain('Nothing was logged.');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('removes the exercises it created when the session write fails', async () => {
    mockLibrary();
    vi.mocked(exerciseService.createExercise)
      .mockResolvedValueOnce({ id: 'new-1' })
      .mockResolvedValueOnce({ id: 'new-2' });
    vi.mocked(exerciseDb.getExerciseDeletionImpact).mockImplementation(
      async (id) => ({ totalReferences: id === 'new-2' ? 1 : 0 }) as never
    );
    vi.mocked(exerciseService.deleteExercise).mockRejectedValueOnce(
      new Error('cleanup failed')
    );
    vi.mocked(exerciseService.createGroupedWorkoutSession).mockRejectedValue(
      Object.assign(new Error('boom'), { code: '23514', constraint: 'x' })
    );
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [
        { exercise_name: 'Zercher Squat' },
        { exercise_name: 'Nordic Curl' },
      ],
    });
    // The session's error is reported, not the cleanup's.
    expect(result).toMatch(/^Error \[/);
    expect(result).toContain('check constraint x');
    expect(result).not.toContain('cleanup failed');
    // An exercise something already points at is kept.
    expect(exerciseService.deleteExercise).toHaveBeenCalledTimes(1);
    expect(exerciseService.deleteExercise).toHaveBeenCalledWith(
      'user-1',
      'new-1'
    );
  });

  it('removes earlier created exercises when a later create fails', async () => {
    mockLibrary();
    vi.mocked(exerciseService.createExercise)
      .mockResolvedValueOnce({ id: 'new-1' })
      .mockRejectedValueOnce(new Error('create failed'));
    vi.mocked(exerciseDb.getExerciseDeletionImpact).mockResolvedValue({
      totalReferences: 0,
    } as never);
    vi.mocked(exerciseService.deleteExercise).mockResolvedValue(
      undefined as never
    );
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [
        { exercise_name: 'Zercher Squat' },
        { exercise_name: 'Nordic Curl' },
      ],
    });
    expect(result).toMatch(/^Error \[/);
    expect(exerciseService.deleteExercise).toHaveBeenCalledWith(
      'user-1',
      'new-1'
    );
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('says so when the session was saved but not read back, and keeps created exercises', async () => {
    mockLibrary();
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: 'new-1',
    });
    vi.mocked(exerciseService.createGroupedWorkoutSession).mockResolvedValue(
      null as never
    );
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [{ exercise_name: 'Zercher Squat' }],
    });
    expect(result).toContain(
      '✅ Workout logged for 2026-11-24, but it could not be read back. Check sparky_get_exercise_diary for 2026-11-24 before logging it again.'
    );
    expect(result).toContain('"Zercher Squat" (exercise_id: new-1)');
    expect(exerciseService.createExercise).toHaveBeenCalledTimes(1);
    expect(exerciseDb.getExerciseDeletionImpact).not.toHaveBeenCalled();
    expect(exerciseService.deleteExercise).not.toHaveBeenCalled();
  });

  it('rejects a blank exercise_name and creates nothing', async () => {
    const result = await logWorkout({
      create_if_missing: true,
      exercises: [{ exercise_name: '   ' }],
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain('exercise_name');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('treats blank session fields as not set', async () => {
    mockLibrary();
    mockSession();
    const args = manageExerciseInput.parse({
      action: 'log_workout',
      entry_date: '2026-11-24',
      name: '  ',
      notes: '  ',
      location: '',
      exercises: [{ exercise_name: 'Plank', sets: [{ duration: 60 }] }],
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);
    expect(result).toContain('with 1 exercise');
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.name).toBe('Workout');
    expect(data.notes ?? null).toBeNull();
    expect(data.location ?? null).toBeNull();
  });

  it.each(['2026-02-30', '2026-13-01'])(
    'rejects %s before creating anything',
    async (entry_date) => {
      mockLibrary();
      mockSession();
      const result = await logWorkout({
        entry_date,
        create_if_missing: true,
        exercises: [{ exercise_name: 'Zercher Squat' }],
      });
      expect(result).toContain('Date is not a real day');
      expect(exerciseService.createExercise).not.toHaveBeenCalled();
      expect(
        exerciseService.createGroupedWorkoutSession
      ).not.toHaveBeenCalled();
    }
  );

  it('takes 1 to 30 exercises', async () => {
    const none = await logWorkout({ exercises: [] });
    const tooMany = await logWorkout({
      exercises: Array.from({ length: 31 }, () => ({ exercise_name: 'Plank' })),
    });
    expect(none).toMatch(/^Error \[VALIDATION\]/);
    expect(tooMany).toMatch(/^Error \[VALIDATION\]/);
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();

    mockLibrary();
    mockSession();
    const thirty = await logWorkout({
      exercises: Array.from({ length: 30 }, () => ({ exercise_name: 'Plank' })),
    });
    expect(thirty).toContain('with 30 exercises');
  });

  it('refuses an exercise_id whose name does not match the given name', async () => {
    mockLibrary();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Leg Press',
    });
    const result = await logWorkout({
      exercises: [{ exercise_id: EXERCISE_ID, exercise_name: 'Chin Up' }],
    });
    expect(result).toContain(
      `1. exercise_id ${EXERCISE_ID} is "Leg Press", not "Chin Up".`
    );
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it("prefers the user's own exercise when several have the exact name", async () => {
    mockLibrary([
      { id: 'system-bench', name: 'Bench Press', user_id: null },
      { id: 'own-bench', name: 'bench press', user_id: 'user-1' },
    ] as never);
    mockSession();
    await logWorkout({ exercises: [{ exercise_name: 'Bench Press' }] });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].exercise_id).toBe('own-bench');
  });

  it('passes cardio fields through to the entry', async () => {
    mockLibrary();
    mockSession();
    await logWorkout({
      location: 'Home gym',
      exercises: [
        {
          exercise_name: 'Plank',
          distance: 2.8,
          avg_heart_rate: 150,
          duration_minutes: 25,
          calories_burned: 200,
          superset_group: 1,
        },
        { exercise_name: 'Leg Press', superset_group: 1 },
      ],
    });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.location).toBe('Home gym');
    expect(data.exercises[0]).toMatchObject({
      distance: 2.8,
      avg_heart_rate: 150,
      duration_minutes: 25,
      calories_burned: 200,
      superset_group: 1,
    });
    expect(data.exercises[1].superset_group).toBe(1);
    expect(data.exercises[1]).not.toHaveProperty('calories_burned');
  });

  it('keeps preset inference for an undated list of IDs and for preset fields', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });
    const undated = await tools.sparky_manage_exercise.execute!(
      { name: 'Leg Day', exercises: [{ exercise_id: EXERCISE_ID }] },
      opts
    );
    expect(undated).toContain('Workout preset "Leg Day" created');
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledTimes(1);
    // Preset fields win over a date: still a preset call, so entry_date is
    // rejected rather than logged as a session.
    const amrap = await tools.sparky_manage_exercise.execute!(
      {
        name: 'Leg Day',
        entry_date: '2026-11-24',
        workout_format: 'amrap',
        time_cap_seconds: 600,
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
      opts
    );
    expect(amrap).toContain('Unrecognized key: "entry_date"');
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledTimes(1);
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it.each([
    ['no date, names only', { exercises: [{ exercise_name: 'Plank' }] }],
    [
      'is_public',
      {
        entry_date: '2026-11-24',
        is_public: false,
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
    ],
    [
      'description',
      {
        entry_date: '2026-11-24',
        description: 'x',
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
    ],
    [
      'workout_format alone',
      {
        entry_date: '2026-11-24',
        workout_format: 'emom',
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
    ],
    [
      'an item with progression',
      {
        entry_date: '2026-11-24',
        exercises: [{ exercise_id: EXERCISE_ID, progression_mode: 'fixed' }],
      },
    ],
    [
      'a JSON list with progression',
      {
        entry_date: '2026-11-24',
        exercises: JSON.stringify([
          { exercise_id: EXERCISE_ID, progression_mode: 'fixed' },
        ]),
      },
    ],
  ])('is not inferred for %s', async (_label, args) => {
    const result = await tools.sparky_manage_exercise.execute!(
      { name: 'Leg Day', ...args } as never,
      opts
    );
    // The preset schemas reject what log_workout would accept: an
    // exercise_name without an ID, or an entry_date.
    expect(result).toContain(
      'entry_date' in args
        ? 'Unrecognized key: "entry_date"'
        : 'exercises: Invalid input'
    );
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('accepts a shorter name echoed next to an exercise_id', async () => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Bench Press (Barbell)',
    });
    const result = await logWorkout({
      exercises: [{ exercise_id: EXERCISE_ID, exercise_name: ' bench press ' }],
    });
    expect(result).toContain('with 1 exercise');
  });

  it.each([
    ['Row', 'Barbell Row', true],
    ['Dip', 'Dip (Weighted)', true],
    ['Row', 'Arrow Drill', false],
    ['Leg', 'Bench Press', false],
    ['Press', 'Compression Drill', false],
    ['Barbell Bench Press', 'Bench Press (Barbell)', true],
    ['Up', 'Up', true],
    ['Cable Row', 'Row Row', false],
    ['Row', 'Row Row', true],
    ['Bench Press', 'Bench Press (Barbell)', true],
    ['Up', 'Pull Up', false],
    ['Жим', 'Жим лёжа', true],
    ['Squats', 'Squat', true],
    ['Bicep Curls', 'Bicep Curl (Dumbbell)', true],
    ['Lunge', 'Walking Lunges', true],
    ['Bench Presses', 'Bench Press', true],
    ['Crunches', 'Crunch', true],
    ['Chest Flies', 'Chest Fly', true],
    ['Squats', 'Front Raise', false],
    // A name that adds a variant is a different exercise.
    ['Incline Bench Press', 'Bench Press', false],
    ['Walking Lunges', 'Lunge', false],
  ])('short name %s next to %s accepted: %s', async (given, stored, ok) => {
    mockLibrary();
    mockSession();
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: stored,
    });
    const result = await logWorkout({
      exercises: [{ exercise_id: EXERCISE_ID, exercise_name: given }],
    });
    if (ok) expect(result).toContain('with 1 exercise');
    else expect(result).toContain('Nothing was logged');
  });

  it.each([
    { duration_minutes: -1 },
    { avg_heart_rate: 301 },
    { calories_burned: -1 },
    { distance: -1 },
    { sets: [{ reps: 5, rir: -99 }] },
    { sets: [{ reps: 5, rpe: 11 }] },
    { sets: [{ reps: 5, rir: 99 }] },
  ])('rejects an out-of-range value: %j', async (item) => {
    const result = await logWorkout({
      exercises: [{ exercise_id: EXERCISE_ID, ...item }],
    });
    const field =
      'sets' in item && item.sets
        ? Object.keys(item.sets[0]).find((key) => key !== 'reps')!
        : Object.keys(item)[0];
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain(field);
    expect(exerciseDb.getExerciseById).not.toHaveBeenCalled();
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('takes the preset path for a JSON list with progression, like an array', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        name: 'Leg Day',
        entry_date: '2026-11-24',
        exercises: JSON.stringify([
          { exercise_id: EXERCISE_ID, progression_mode: 'fixed' },
        ]),
      } as never,
      opts
    );
    // The preset schema has no entry_date, so it names that key, not the
    // progression field log_workout would reject.
    expect(result).toContain('Unrecognized key: "entry_date"');
    expect(exerciseService.createGroupedWorkoutSession).not.toHaveBeenCalled();
  });

  it('lists an exercise that shares one word when none has them all', async () => {
    mockLibrary([{ id: 'row', name: 'Row' }] as never);
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Row (Plate Loaded One Hand)' }],
    });
    expect(result).toContain('"Row", exercise_id: row');
  });

  it('ranks close matches by how many words they share', async () => {
    // "station" is searched first and finds only Leg Station; Incline Press
    // matches two words and must still come first.
    mockLibrary([
      { id: 'leg', name: 'Leg Station' },
      { id: 'incline', name: 'Incline Press' },
    ] as never);
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Station Incline Press' }],
    });
    const incline = result.indexOf('exercise_id: incline');
    const leg = result.indexOf('exercise_id: leg');
    expect(incline).toBeGreaterThanOrEqual(0);
    expect(leg).toBeGreaterThanOrEqual(0);
    expect(incline).toBeLessThan(leg);
  });

  it('finds close matches by the longest word and lists at most five', async () => {
    mockLibrary([
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `row-${i}`,
        name: `Row Variation ${i}`,
      })),
    ] as never);
    const result = await logWorkout({
      exercises: [{ exercise_name: 'Heavy Variation Rows' }],
    });
    expect(result).toContain('Close matches:');
    expect(result.match(/^ {3}- /gm)).toHaveLength(5);
  });

  it('prefers a System exercise over a family-shared one of the same name', async () => {
    mockLibrary([
      { id: 'family-bench', name: 'Bench Press', user_id: 'someone-else' },
      { id: 'system-bench', name: 'Bench Press', user_id: null },
    ] as never);
    mockSession();
    await logWorkout({ exercises: [{ exercise_name: 'Bench Press' }] });
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[0];
    expect(data.exercises[0].exercise_id).toBe('system-bench');
  });

  it('is inferred from a dated JSON-string list with a null preset key', async () => {
    mockLibrary();
    mockSession();
    const result = await tools.sparky_manage_exercise.execute!(
      {
        entry_date: '2026-11-24',
        exercises: JSON.stringify([{ exercise_name: 'Plank', rep_goal: null }]),
      },
      opts
    );
    expect(result).toContain('for 2026-11-24 with 1 exercise');
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('is inferred from a dated exercise list and defaults the date to today', async () => {
    // Fixed clock, so the call and the assertion can't straddle midnight.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-11-28T12:00:00Z'),
    });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    mockLibrary();
    mockSession();
    const inferred = await tools.sparky_manage_exercise.execute!(
      { entry_date: '2026-11-24', exercises: [{ exercise_name: 'Plank' }] },
      opts
    );
    expect(inferred).toContain('for 2026-11-24 with 1 exercise');

    await tools.sparky_manage_exercise.execute!(
      { action: 'log_workout', exercises: [{ exercise_name: 'Plank' }] },
      opts
    );
    const [, , data] = vi.mocked(exerciseService.createGroupedWorkoutSession)
      .mock.calls[1];
    expect(data.entry_date).toBe('2026-11-28');
  });
});

describe('workout presets', () => {
  it('get_workout_presets lists presets with exercise counts', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresets).mockResolvedValue({
      presets: [{ id: 7, name: 'Push Day', exercises: [{}, {}, {}] }],
      total: 1,
      page: 1,
      limit: 1000,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_presets' },
      opts
    );

    expect(result).toBe(
      '# Workout Presets\n\n**Push Day** — 3 exercises\n  ID: 7'
    );
    expect(workoutPresetService.getWorkoutPresets).toHaveBeenCalledWith(
      'user-1',
      1,
      1000
    );
  });

  it('get_workout_preset renders exercise ids, sets, and superset groups', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Push Day',
      description: 'Chest focused',
      is_public: true,
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: 'Bench Press',
          superset_group: 1,
          sets: [
            {
              set_number: 1,
              set_type: 'Working Set',
              reps: 10,
              weight: 60,
              duration: null,
              distance: null,
              rest_time: null,
              notes: null,
            },
          ],
        },
        {
          exercise_id: EXERCISE_ID_2,
          exercise_name: 'Incline Fly',
          superset_group: 1,
          sets: [],
        },
      ],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset', preset_id: PRESET_ID },
      opts
    );

    expect(result).toBe(
      `### Push Day (ID: ${PRESET_ID})\n\n` +
        'Chest focused\n\n' +
        'Public: yes\n\n' +
        `1. **Bench Press** [superset group 1]\n   exercise_id: ${EXERCISE_ID}\n` +
        '   Set 1 (Working Set): 10 reps, 60kg\n' +
        `2. **Incline Fly** [superset group 1]\n   exercise_id: ${EXERCISE_ID_2}\n` +
        '   No sets recorded\n'
    );
    expect(workoutPresetService.getWorkoutPresetById).toHaveBeenCalledWith(
      'user-1',
      PRESET_ID
    );
  });

  it('get_workout_preset resolves the preset by name', async () => {
    vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
      { id: PRESET_ID, name: 'Push Day' }
    );
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Push Day',
      description: null,
      is_public: false,
      exercises: [],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset', preset_name: 'Push Day' },
      opts
    );

    expect(result).toBe(
      `### Push Day (ID: ${PRESET_ID})\n\nPublic: no\n\n_No exercises in this preset._`
    );
    expect(workoutPresetService.getWorkoutPresetById).toHaveBeenCalledWith(
      'user-1',
      PRESET_ID
    );
  });

  it('get_workout_preset requires preset_id or preset_name', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset' },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: Either preset_id or preset_name must be provided'
    );
  });

  it('get_workout_preset maps a missing preset to not found', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockRejectedValue(
      new Error('Workout preset not found.')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset', preset_id: PRESET_ID },
      opts
    );
    expect(result).toBe(
      `Error [NOT_FOUND]: Workout preset with ID '${PRESET_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('log_workout_preset requires preset_id or preset_name', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'log_workout_preset', entry_date: '2026-06-10' },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: Either preset_id or preset_name must be provided'
    );
  });

  it('log_workout_preset resolves the preset by name and logs a grouped session', async () => {
    vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
      { id: 7, name: 'Push Day' }
    );
    vi.mocked(exerciseService.logWorkoutPresetGrouped).mockResolvedValue({
      id: 'pe-1',
      exercises: [{}, {}],
      // The full PresetSessionResponse shape isn't needed by the handler.
    } as never);

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_name: 'Push Day',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Workout preset logged for 2026-06-10. 2 exercises added.'
    );
    expect(workoutPresetRepository.getWorkoutPresetByName).toHaveBeenCalledWith(
      'user-1',
      'Push Day'
    );
    expect(exerciseService.logWorkoutPresetGrouped).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      7,
      '2026-06-10',
      {}
    );
  });

  it('log_workout_preset reports an unknown preset name as not found', async () => {
    vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
      null
    );
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_name: 'Nope',
        entry_date: '2026-06-10',
      },
      opts
    );
    expect(result).toBe(NOT_FOUND_RESOURCE_TEXT);
    expect(exerciseService.logWorkoutPresetGrouped).not.toHaveBeenCalled();
  });

  it('log_workout_preset maps a missing preset_id to not found', async () => {
    vi.mocked(exerciseService.logWorkoutPresetGrouped).mockRejectedValue(
      new Error('Workout preset not found.')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_id: PRESET_ID,
        entry_date: '2026-06-10',
      },
      opts
    );
    expect(result).toBe(NOT_FOUND_RESOURCE_TEXT);
  });

  it('create_workout_preset drops log-only keys the flat schema lets through', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Leg Day',
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: 'Leg Press',
          notes: 'from the diary',
          // Out of range for log_workout, but ignored on a preset.
          duration_minutes: -5,
          calories_burned: null,
          sets: [{ reps: 10, weight: 80, rpe: 11, rir: 2 }],
        },
      ],
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);

    expect(result).toBe(
      '✅ Workout preset "Leg Day" created with 1 exercises.'
    );
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].exercise_id).toBe(EXERCISE_ID);
    // Presets have no rpe column; the set is stored without it, as before.
    expect(data.exercises[0].sets[0]).toMatchObject({
      reps: 10,
      weight: 80,
      rpe: null,
    });
    expect(data.exercises[0]).not.toHaveProperty('notes');
  });

  it('create_workout_preset still drops unknown keys from an array', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Leg Day',
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          bogus_field: 1,
          sets: [{ reps: 5, weigth: 2 }],
        },
      ],
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);
    expect(result).toBe(
      '✅ Workout preset "Leg Day" created with 1 exercises.'
    );
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).not.toHaveProperty('bogus_field');
    expect(data.exercises[0].sets[0]).not.toHaveProperty('weigth');
  });

  it('update_workout_preset rejects an out-of-range number in a JSON string instead of clearing it', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [],
    });
    const args = manageExerciseInput.parse({
      action: 'update_workout_preset',
      preset_id: PRESET_ID,
      confirmed: true,
      exercises: `[{"exercise_id":"${EXERCISE_ID}","rep_goal":1e400}]`,
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);
    expect(result).toMatch(/^Error \[/);
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset still rejects sets: null', async () => {
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Leg Day',
      exercises: [{ exercise_id: EXERCISE_ID, sets: null }],
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);
    expect(result).toMatch(/^Error \[/);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset drops log-only keys from a JSON-string list too', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });
    const args = manageExerciseInput.parse({
      action: 'create_workout_preset',
      name: 'Leg Day',
      exercises: JSON.stringify([
        {
          exercise_id: EXERCISE_ID,
          duration_minutes: 20,
          sets: [{ reps: 10, weight: 80, rpe: 8 }],
        },
      ]),
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);

    expect(result).toBe(
      '✅ Workout preset "Leg Day" created with 1 exercises.'
    );
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].sets[0]).toMatchObject({ reps: 10, rpe: null });
    expect(data.exercises[0]).not.toHaveProperty('duration_minutes');
  });

  it.each([
    ['[{"exercise_id": ', 'Invalid JSON format for exercises'],
    ['{}', 'exercises must be a JSON array'],
    ['5', 'exercises must be a JSON array'],
  ])(
    'create_workout_preset rejects the JSON string %s',
    async (exercises, message) => {
      const result = await tools.sparky_manage_exercise.execute!(
        manageExerciseInput.parse({
          action: 'create_workout_preset',
          name: 'Leg Day',
          exercises,
        }),
        opts
      );
      expect(result).toContain(message);
      expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
    }
  );

  it('create_workout_preset still rejects unknown keys in a JSON-string list', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      manageExerciseInput.parse({
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: JSON.stringify([
          { exercise_id: EXERCISE_ID, bogus_field: 1 },
        ]),
      }),
      opts
    );
    expect(result).toContain('Unrecognized key: "bogus_field"');
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('update_workout_preset drops log-only keys from a JSON-string list', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [],
    });
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [{}],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      manageExerciseInput.parse({
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: JSON.stringify([
          {
            exercise_id: EXERCISE_ID,
            notes: 'from the diary',
            sets: [{ reps: 8, rir: 2 }],
          },
        ]),
      }),
      opts
    );
    expect(result).toBe('✅ Workout preset "Leg Day" updated.');
    const [, , data] = vi.mocked(workoutPresetService.updateWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].exercise_id).toBe(EXERCISE_ID);
    expect(data.exercises[0]).not.toHaveProperty('notes');
  });

  it('update_workout_preset drops log-only keys the flat schema lets through', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [],
    });
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [{}],
    });
    const args = manageExerciseInput.parse({
      action: 'update_workout_preset',
      preset_id: PRESET_ID,
      confirmed: true,
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: 'Leg Press',
          notes: 'from the diary',
          sets: [{ reps: 10, rpe: 8, rir: 2 }],
        },
      ],
    });
    const result = await tools.sparky_manage_exercise.execute!(args, opts);

    expect(result).toBe('✅ Workout preset "Leg Day" updated.');
    const [, , data] = vi.mocked(workoutPresetService.updateWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).not.toHaveProperty('notes');
    expect(data.exercises[0].sets[0]).toMatchObject({ reps: 10, rpe: null });
  });

  it('create_workout_preset builds ordered exercises and confirms', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}, {}],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: [
          { exercise_id: EXERCISE_ID },
          { exercise_id: EXERCISE_ID_2 },
        ],
      },
      opts
    );

    expect(result).toBe(
      '✅ Workout preset "Leg Day" created with 2 exercises.'
    );
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      {
        user_id: 'user-1',
        name: 'Leg Day',
        description: null,
        is_public: false,
        workout_format: 'standard',
        time_cap_seconds: null,
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            sort_order: 0,
            superset_group: null,
            ramp_increment: null,
            sets: undefined,
          },
          {
            exercise_id: EXERCISE_ID_2,
            sort_order: 1,
            superset_group: null,
            ramp_increment: null,
            sets: undefined,
          },
        ],
      }
    );
  });

  it('create_workout_preset drops cross-action keys (confirmed/start_date/end_date) and succeeds', async () => {
    // Models echo shared flat-schema parameters (confirmed, start_date,
    // end_date) onto create_workout_preset even though they belong to
    // update/delete_workout_preset and get_exercise_progress.
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: [{ exercise_id: EXERCISE_ID }],
        confirmed: true,
        start_date: '2026-11-01',
        end_date: '2026-11-30',
      },
      opts
    );

    expect(result).toBe(
      '✅ Workout preset "Leg Day" created with 1 exercises.'
    );
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'Leg Day' })
    );
  });

  it('create_workout_preset still rejects a data-bearing cross-action key (top-level sets) instead of dropping it', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: [{ exercise_id: EXERCISE_ID }],
        confirmed: true,
        // Data-bearing: the strict preset schema only accepts sets nested
        // inside exercises, so a top-level sets must NOT be silently dropped.
        sets: [{ reps: 10 }],
      },
      opts
    );

    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset drops an echoed entry_id (per-action discard)', async () => {
    // entry_id belongs to update/delete_exercise_entry / rate_workout; a
    // model can echo it onto a preset create. It is dropped ONLY for
    // create_workout_preset — not globally (on log_exercise that would turn
    // an intended update into a duplicate new entry).
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: [{ exercise_id: EXERCISE_ID }],
        entry_id: ENTRY_ID,
      },
      opts
    );

    expect(result).toBe(
      '✅ Workout preset "Leg Day" created with 1 exercises.'
    );
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        name: 'Leg Day',
        exercises: [expect.objectContaining({ exercise_id: EXERCISE_ID })],
      })
    );
  });

  it('log_exercise does NOT drop an echoed entry_id (update intent must not become a new entry)', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_exercise',
        exercise_id: EXERCISE_ID,
        entry_id: ENTRY_ID,
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain('entry_id');
    // Validation must prevent entry creation outright — a dropped entry_id
    // here would have logged a NEW entry instead of updating.
    expect(exerciseService.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('create_workout_preset builds sets and superset groups', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Push/Pull Superset',
      exercises: [{}, {}],
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Push/Pull Superset',
        description: 'Chest + back superset',
        is_public: true,
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            superset_group: 1,
            sets: [
              { reps: 10, weight: 60 },
              { reps: 8, weight: 65, set_type: 'Drop Set' },
            ],
          },
          {
            exercise_id: EXERCISE_ID_2,
            superset_group: 1,
            sets: [{ reps: 12, weight: 20 }],
          },
        ],
      },
      opts
    );

    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      {
        user_id: 'user-1',
        name: 'Push/Pull Superset',
        description: 'Chest + back superset',
        is_public: true,
        workout_format: 'standard',
        time_cap_seconds: null,
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            sort_order: 0,
            superset_group: 1,
            ramp_increment: null,
            sets: [
              {
                set_number: 1,
                set_type: 'Working Set',
                reps: 10,
                weight: 60,
                duration: null,
                distance: null,
                target_pace: null,
                target_rpe: null,
                rest_time: null,
                rpe: null,
                rir: null,
                notes: null,
              },
              {
                set_number: 2,
                set_type: 'Drop Set',
                reps: 8,
                weight: 65,
                duration: null,
                distance: null,
                target_pace: null,
                target_rpe: null,
                rest_time: null,
                rpe: null,
                rir: null,
                notes: null,
              },
            ],
          },
          {
            exercise_id: EXERCISE_ID_2,
            sort_order: 1,
            superset_group: 1,
            ramp_increment: null,
            sets: [
              {
                set_number: 1,
                set_type: 'Working Set',
                reps: 12,
                weight: 20,
                duration: null,
                distance: null,
                target_pace: null,
                target_rpe: null,
                rest_time: null,
                rpe: null,
                rir: null,
                notes: null,
              },
            ],
          },
        ],
      }
    );
  });

  it('create_workout_preset accepts exercises as a JSON string', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Leg Day',
      exercises: [{}],
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: JSON.stringify([{ exercise_id: EXERCISE_ID }]),
      },
      opts
    );

    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            sort_order: 0,
            superset_group: null,
            ramp_increment: null,
            sets: undefined,
          },
        ],
      })
    );
  });

  it('create_workout_preset rejects a fractional rep increment', async () => {
    for (const exercise of [
      {
        exercise_id: EXERCISE_ID,
        increment_type: 'reps' as const,
        increment_value: 1.5,
      },
      {
        exercise_id: EXERCISE_ID,
        progression_mode: 'step_load' as const,
        increment_value: 2.5,
      },
    ]) {
      const result = await tools.sparky_manage_exercise.execute!(
        {
          action: 'create_workout_preset',
          name: 'Bench',
          exercises: [exercise],
        },
        opts
      );
      expect(String(result)).toContain('Rep increment must be a whole number');
    }
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset accepts a fractional weight increment', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Bench',
      exercises: [{}],
    });
    await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Bench',
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            increment_type: 'weight',
            increment_value: 2.5,
          },
        ],
      },
      opts
    );
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalled();
  });

  it('create_workout_preset passes ramp_increment (kg, negative allowed) through', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 9,
      name: 'Bench',
      exercises: [{}, {}],
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Bench',
        exercises: [
          { exercise_id: EXERCISE_ID, ramp_increment: 4.54 },
          { exercise_id: EXERCISE_ID_2, ramp_increment: -2.5 },
        ],
      },
      opts
    );

    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(
      data.exercises.map(
        (e: { ramp_increment?: number | null }) => e.ramp_increment
      )
    ).toEqual([4.54, -2.5]);
  });

  it('get_workout_preset renders a ramp_increment so updates can round-trip it', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Bench',
      description: null,
      is_public: false,
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: 'Bench Press',
          superset_group: null,
          ramp_increment: 4.54,
          sets: [],
        },
      ],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset', preset_id: PRESET_ID },
      opts
    );

    expect(result).toContain('   ramp_increment: +4.54kg per working set\n');
  });

  it('create_workout_preset rejects malformed JSON exercises', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: '{not json',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Invalid JSON format for exercises'
    );
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset rejects non-array JSON exercises', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: JSON.stringify({ exercise_id: EXERCISE_ID }),
      },
      opts
    );

    expect(result).toBe('Error [VALIDATION]: exercises must be a JSON array');
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset rejects decoded exercises that fail the preset schema', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Leg Day',
        exercises: JSON.stringify([null]),
      },
      opts
    );

    expect(String(result)).toMatch(/^Error \[VALIDATION\]:/);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('create_workout_preset creates preset with workout_format and time_cap_seconds', async () => {
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 10,
      name: 'Cindy',
      exercises: [{}],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Cindy',
        workout_format: 'amrap',
        time_cap_seconds: 1200,
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
      opts
    );

    expect(result).toBe('✅ Workout preset "Cindy" created with 1 exercises.');
    expect(workoutPresetService.createWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        workout_format: 'amrap',
        time_cap_seconds: 1200,
      })
    );
  });

  it('create_workout_preset rejects AMRAP preset without time_cap_seconds', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'create_workout_preset',
        name: 'Invalid AMRAP',
        workout_format: 'amrap',
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: AMRAP workout presets require time_cap_seconds to be specified.'
    );
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('get_workout_preset renders workout format and time cap', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      name: 'Fight Gone Bad',
      workout_format: 'interval',
      time_cap_seconds: 1020,
      is_public: false,
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: 'Wall Ball',
          sets: [{ reps: 20, set_type: 'Working Set' }],
        },
      ],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset', preset_id: PRESET_ID },
      opts
    );

    expect(result).toContain('### Fight Gone Bad (ID: 4)');
    expect(result).toContain('Format: **interval** (Cap: 17:00)');
    expect(result).toContain('Wall Ball');
  });

  it('log_workout_preset logs preset with wod_score activity details', async () => {
    vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
      {
        id: 7,
        name: 'Fran',
        workout_format: 'for_time',
        time_cap_seconds: 600,
      }
    );
    vi.mocked(exerciseService.logWorkoutPresetGrouped).mockResolvedValue({
      id: 'pe-2',
      exercises: [{}, {}],
    } as never);

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_name: 'Fran',
        entry_date: '2026-06-10',
        wod_score: {
          score_type: 'time',
          elapsed_seconds: 245,
          status: 'rx',
        },
      },
      opts
    );

    expect(result).toBe(
      '✅ Workout preset logged for 2026-06-10. 2 exercises added.'
    );
    expect(exerciseService.logWorkoutPresetGrouped).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      7,
      '2026-06-10',
      {
        activity_details: [
          {
            provider_name: 'SparkyFitness',
            detail_type: 'wod_score',
            detail_data: {
              workout_format: 'for_time',
              time_cap_seconds: 600,
              score_type: 'time',
              rounds_completed: null,
              reps_completed: null,
              elapsed_seconds: 245,
              status: 'rx',
              scaling_notes: null,
            },
          },
        ],
      }
    );
  });

  it('duplicate_exercise copies library fields into a private custom exercise', async () => {
    vi.mocked(exerciseService.getExerciseById).mockResolvedValue({
      id: 'ex-1',
      name: 'Bench Press',
      category: 'strength',
      modality: 'weight_reps',
      health_activity_type: 'weightlifting',
      calories_per_hour: 300,
      description: 'Flat bench',
      level: 'intermediate',
      force: 'push',
      mechanic: 'compound',
      equipment: '["Barbell"]',
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps'],
      instructions: ['Lower the bar', 'Press'],
      images: ['Bench_Press/0.jpg'],
      source: 'free-exercise-db',
      source_id: 'Bench_Press',
      shared_with_public: true,
    } as never);
    vi.mocked(exerciseService.createExercise).mockResolvedValue({
      id: 'ex-2',
      name: 'Bench Press (copy)',
    } as never);

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'duplicate_exercise',
        exercise_id: '11111111-1111-4111-8111-111111111111',
      },
      opts
    );

    expect(result).toContain(
      'Exercise "Bench Press (copy)" created as a copy of "Bench Press"'
    );
    expect(exerciseService.createExercise).toHaveBeenCalledWith('user-1', {
      name: 'Bench Press (copy)',
      category: 'strength',
      modality: 'weight_reps',
      health_activity_type: 'weightlifting',
      distance_unit: null,
      movement_type: null,
      calories_per_hour: 300,
      description: 'Flat bench',
      level: 'intermediate',
      force: 'push',
      mechanic: 'compound',
      equipment: ['Barbell'],
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps'],
      instructions: ['Lower the bar', 'Press'],
      images: ['Bench_Press/0.jpg'],
      source: 'custom',
      source_id: null,
      is_custom: true,
      shared_with_public: false,
    });
  });

  it('duplicate_exercise returns NOT_FOUND for an unknown exercise', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([] as never);

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'duplicate_exercise', exercise_name: 'Nope', name: 'X' },
      opts
    );

    expect(result).toContain('Error [NOT_FOUND]');
    expect(exerciseService.createExercise).not.toHaveBeenCalled();
  });

  it('log_workout_preset passes a gym location through to the session', async () => {
    vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
      { id: 5, name: 'Push Day', workout_format: 'standard' }
    );
    vi.mocked(exerciseService.logWorkoutPresetGrouped).mockResolvedValue({
      id: 'pe-9',
      exercises: [{}],
    } as never);

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_name: 'Push Day',
        entry_date: '2026-06-10',
        location: '  Home Gym ',
      },
      opts
    );

    expect(exerciseService.logWorkoutPresetGrouped).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      5,
      '2026-06-10',
      { location: 'Home Gym' }
    );
  });

  it('log_workout_preset rejects wod_score on a standard-format preset', async () => {
    vi.mocked(workoutPresetRepository.getWorkoutPresetByName).mockResolvedValue(
      { id: 8, name: 'Push Day', workout_format: 'standard' }
    );

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_name: 'Push Day',
        entry_date: '2026-06-10',
        wod_score: { score_type: 'completion' },
      },
      opts
    );

    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('wod_score only applies to interval/WOD presets');
    expect(exerciseService.logWorkoutPresetGrouped).not.toHaveBeenCalled();
  });

  it('log_workout_preset validates a wod_score sent as a JSON string', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_id: 7,
        entry_date: '2026-06-10',
        wod_score: JSON.stringify({ score_type: 'fastest' }),
      },
      opts
    );

    expect(result).toContain('Error [VALIDATION]');
    expect(exerciseService.logWorkoutPresetGrouped).not.toHaveBeenCalled();
  });

  it('log_workout_preset by preset_id reads the preset format for the score', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: 9,
      name: 'Cindy',
      workout_format: 'amrap',
      time_cap_seconds: 1200,
    } as never);
    vi.mocked(exerciseService.logWorkoutPresetGrouped).mockResolvedValue({
      id: 'pe-3',
      exercises: [{}],
    } as never);

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'log_workout_preset',
        preset_id: 9,
        entry_date: '2026-06-10',
        wod_score: JSON.stringify({
          score_type: 'rounds_reps',
          rounds_completed: 18,
          reps_completed: 7,
        }),
      },
      opts
    );

    const options = vi.mocked(exerciseService.logWorkoutPresetGrouped).mock
      .calls[0][4] as {
      activity_details: { detail_data: Record<string, unknown> }[];
    };
    expect(options.activity_details[0].detail_data).toMatchObject({
      workout_format: 'amrap',
      time_cap_seconds: 1200,
      rounds_completed: 18,
    });
  });

  it('update_workout_preset updates only the provided fields and confirms', async () => {
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day (updated)',
      exercises: [{}],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        name: 'Leg Day (updated)',
        confirmed: true,
      },
      opts
    );

    expect(result).toBe('✅ Workout preset "Leg Day (updated)" updated.');
    expect(workoutPresetService.updateWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      PRESET_ID,
      {
        name: 'Leg Day (updated)',
        description: undefined,
        is_public: undefined,
        exercises: undefined,
      }
    );
  });

  it('update_workout_preset keeps progression and ramp settings the model left out', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValueOnce({
      id: PRESET_ID,
      name: 'Bench',
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          progression_mode: 'fixed',
          rep_goal: 8,
          increment_type: 'weight',
          increment_value: 2.5,
          equipment_brand: 'Rogue',
          ramp_increment: 4.54,
          sets: [],
        },
        {
          exercise_id: EXERCISE_ID_2,
          progression_mode: 'rep_goal',
          rep_goal: 30,
          ramp_increment: -2.5,
          sets: [],
        },
      ],
    });
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Bench',
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: [
          // Only sets change: settings carry over.
          { exercise_id: EXERCISE_ID, sets: [{ reps: 5, weight: 100 }] },
          // Explicit values win; an explicit null clears the ramp.
          { exercise_id: EXERCISE_ID_2, rep_goal: 36, ramp_increment: null },
        ],
      },
      opts
    );

    const [, , data] = vi.mocked(workoutPresetService.updateWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).toMatchObject({
      progression_mode: 'fixed',
      rep_goal: 8,
      increment_type: 'weight',
      increment_value: 2.5,
      equipment_brand: 'Rogue',
      ramp_increment: 4.54,
    });
    expect(data.exercises[1]).toMatchObject({
      progression_mode: 'rep_goal',
      rep_goal: 36,
      ramp_increment: null,
    });
  });

  it('update_workout_preset does not carry a rep increment into double progression', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValueOnce({
      id: PRESET_ID,
      name: 'Bench',
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          progression_mode: 'fixed',
          rep_goal: 10,
          increment_type: 'reps',
          increment_value: 2,
          sets: [],
        },
        {
          exercise_id: EXERCISE_ID_2,
          progression_mode: 'fixed',
          rep_goal: 10,
          increment_type: 'reps',
          increment_value: 2,
          sets: [],
        },
      ],
    });
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Bench',
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: [
          // Only the mode changes: the kept 2 reps would become 2 kg.
          {
            exercise_id: EXERCISE_ID,
            progression_mode: 'double_progression',
          },
          // A step sent with the new mode is meant as weight.
          {
            exercise_id: EXERCISE_ID_2,
            progression_mode: 'double_progression',
            increment_value: 5,
          },
        ],
      },
      opts
    );

    const [, , data] = vi.mocked(workoutPresetService.updateWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).toMatchObject({
      progression_mode: 'double_progression',
      increment_type: 'weight',
      increment_value: null,
    });
    expect(data.exercises[1]).toMatchObject({
      progression_mode: 'double_progression',
      increment_type: 'weight',
      increment_value: 5,
    });
  });

  it('get_workout_preset renders an active progression configuration', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValueOnce({
      id: PRESET_ID,
      name: 'Bench',
      description: null,
      is_public: false,
      exercises: [
        {
          exercise_id: EXERCISE_ID,
          exercise_name: 'Bench Press',
          progression_mode: 'fixed',
          rep_goal: 8,
          increment_type: 'weight',
          increment_value: 2.5,
          equipment_brand: 'Rogue',
          sets: [],
        },
        {
          // Stored defaults with no rep goal never fire: not rendered.
          exercise_id: EXERCISE_ID_2,
          exercise_name: 'Row',
          progression_mode: 'rep_goal',
          rep_goal: null,
          increment_type: 'weight',
          increment_value: 5,
          sets: [],
        },
      ],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_preset', preset_id: PRESET_ID },
      opts
    );

    expect(result).toContain(
      '   progression: progression_mode fixed, rep_goal 8, increment_type weight, increment_value 2.5kg\n   equipment_brand: Rogue\n'
    );
    expect(String(result).match(/progression:/g)).toHaveLength(1);
  });

  it('update_workout_preset replaces the exercise list, sets, and superset groups when exercises is provided', async () => {
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [{}, {}],
    });

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            superset_group: 2,
            sets: [{ reps: 5, weight: 100 }],
          },
          { exercise_id: EXERCISE_ID_2 },
        ],
      },
      opts
    );

    expect(workoutPresetService.updateWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      PRESET_ID,
      {
        name: undefined,
        description: undefined,
        is_public: undefined,
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            sort_order: 0,
            superset_group: 2,
            ramp_increment: null,
            sets: [
              {
                set_number: 1,
                set_type: 'Working Set',
                reps: 5,
                weight: 100,
                duration: null,
                distance: null,
                target_pace: null,
                target_rpe: null,
                rest_time: null,
                rpe: null,
                rir: null,
                notes: null,
              },
            ],
          },
          {
            exercise_id: EXERCISE_ID_2,
            sort_order: 1,
            superset_group: null,
            ramp_increment: null,
            sets: undefined,
          },
        ],
      }
    );
  });

  it('update_workout_preset rejects malformed JSON exercises', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: '{not json',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Invalid JSON format for exercises'
    );
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('update_workout_preset rejects non-array JSON exercises', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: JSON.stringify({ exercise_id: EXERCISE_ID }),
      },
      opts
    );

    expect(result).toBe('Error [VALIDATION]: exercises must be a JSON array');
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('update_workout_preset rejects decoded exercises that fail the preset schema', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: JSON.stringify([null]),
      },
      opts
    );

    expect(String(result)).toMatch(/^Error \[VALIDATION\]:/);
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('infers update_workout_preset from exercises plus preset_id, not from preset_name', async () => {
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: PRESET_ID,
      name: 'Leg Day',
      exercises: [{}],
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        preset_id: PRESET_ID,
        confirmed: true,
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
      opts
    );

    expect(result).toBe('✅ Workout preset "Leg Day" updated.');
    expect(workoutPresetService.updateWorkoutPreset).toHaveBeenCalled();
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('does not infer update_workout_preset from exercises plus preset_name', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        preset_name: 'Push Day',
        exercises: [{ exercise_id: EXERCISE_ID }],
      },
      opts
    );

    expect(String(result)).toMatch(/Error \[VALIDATION\]/);
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('update_workout_preset maps a forbidden/missing preset to not found', async () => {
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockRejectedValue(
      new Error(
        'Forbidden: You do not have permission to update this workout preset.'
      )
    );

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        name: 'X',
        confirmed: true,
      },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Workout preset with ID '${PRESET_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('delete_workout_preset deletes and confirms', async () => {
    vi.mocked(workoutPresetService.deleteWorkoutPreset).mockResolvedValue({
      message: 'Workout preset deleted successfully.',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'delete_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
      },
      opts
    );

    expect(result).toBe('✅ Workout preset deleted.');
    expect(workoutPresetService.deleteWorkoutPreset).toHaveBeenCalledWith(
      'user-1',
      PRESET_ID
    );
  });

  it('delete_workout_preset maps a forbidden/missing preset to not found', async () => {
    vi.mocked(workoutPresetService.deleteWorkoutPreset).mockRejectedValue(
      new Error(
        'Forbidden: You do not have permission to delete this workout preset.'
      )
    );

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'delete_workout_preset',
        preset_id: PRESET_ID,
        confirmed: true,
      },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Workout preset with ID '${PRESET_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('update_workout_preset does not mutate without confirmed=true', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_workout_preset',
        preset_id: PRESET_ID,
        name: 'Leg Day (updated)',
      },
      opts
    );

    expect(result).toBe(
      `Updating workout preset ${PRESET_ID} can overwrite its exercise list. Confirm with the user first. If they agree, call update_workout_preset again with the same fields and confirmed=true. Nothing was changed.`
    );
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('delete_workout_preset does not mutate without confirmed=true', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'delete_workout_preset', preset_id: PRESET_ID },
      opts
    );

    expect(result).toBe(
      `Deleting workout preset ${PRESET_ID} is permanent. Confirm with the user first. If they agree, call delete_workout_preset again with preset_id=${PRESET_ID} and confirmed=true. Nothing was deleted.`
    );
    expect(workoutPresetService.deleteWorkoutPreset).not.toHaveBeenCalled();
  });
});

describe('update_exercise_entry / delete_exercise_entry', () => {
  it('keeps a null set field as not set when it replaces sets', async () => {
    vi.mocked(exerciseService.updateExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    const args = manageExerciseInput.parse({
      action: 'update_exercise_entry',
      entry_id: ENTRY_ID,
      sets: [{ reps: null, weight: null, rpe: null, rir: null }],
    });

    await tools.sparky_manage_exercise.execute!(args, opts);

    const [, , , data] = vi.mocked(exerciseService.updateExerciseEntry).mock
      .calls[0]!;
    expect((data as { sets: Record<string, unknown>[] }).sets[0]).toMatchObject(
      { reps: null, weight: null, rpe: null, rir: null }
    );
  });

  it('updates only the provided fields and replaces sets', async () => {
    vi.mocked(exerciseService.updateExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise_entry',
        entry_id: ENTRY_ID,
        duration_minutes: 45,
        steps: 1234,
        sets: '[{"reps":12}]',
      },
      opts
    );

    expect(result).toBe('✅ Exercise entry updated.');
    expect(exerciseService.updateExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      {
        duration_minutes: 45,
        steps: 1234,
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            reps: 12,
            weight: null,
            duration: null,
            distance: null,
            target_pace: null,
            target_rpe: null,
            rest_time: null,
            rpe: null,
            rir: null,
            notes: null,
          },
        ],
      }
    );
  });

  it('rejects an unparseable sets string', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'update_exercise_entry', entry_id: ENTRY_ID, sets: '{bad' },
      opts
    );
    expect(result).toBe('Error [VALIDATION]: Invalid JSON format for sets');
    expect(exerciseService.updateExerciseEntry).not.toHaveBeenCalled();
  });

  it('maps a missing entry to NOT_FOUND with the entry id', async () => {
    vi.mocked(exerciseService.updateExerciseEntry).mockRejectedValue(
      new Error('Exercise entry not found.')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'update_exercise_entry', entry_id: ENTRY_ID, notes: 'x' },
      opts
    );
    expect(result).toBe(
      `Error [NOT_FOUND]: Exercise Entry with ID '${ENTRY_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('deletes an entry', async () => {
    vi.mocked(exerciseService.deleteExerciseEntry).mockResolvedValue({
      message: 'Exercise entry deleted successfully.',
    });
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'delete_exercise_entry', entry_id: ENTRY_ID },
      opts
    );
    expect(result).toBe('✅ Exercise entry deleted.');
    expect(exerciseService.deleteExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      ENTRY_ID
    );
  });

  it('maps a missing entry on delete to NOT_FOUND with the entry id', async () => {
    vi.mocked(exerciseService.deleteExerciseEntry).mockRejectedValue(
      new Error('Exercise entry not found.')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'delete_exercise_entry', entry_id: ENTRY_ID },
      opts
    );
    expect(result).toBe(
      `Error [NOT_FOUND]: Exercise Entry with ID '${ENTRY_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });
});

describe('update_exercise', () => {
  const ownRow = {
    id: EXERCISE_ID,
    name: 'Chin Up',
    user_id: 'user-1',
    primary_muscles: null,
    secondary_muscles: null,
    equipment: null,
  };

  it('changes only the given fields and fills empty muscles on logged entries', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue({
      ...ownRow,
      primary_muscles: '["lats","biceps"]',
      secondary_muscles: null,
      equipment: '["body only"]',
    });
    vi.mocked(fillEmptyEntryMusclesForUser).mockResolvedValue(3);

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        primary_muscles: ['Lats', 'biceps'],
        equipment: 'pull-up bar',
      },
      opts
    );

    expect(exerciseService.updateExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      { primary_muscles: ['lats', 'biceps'], equipment: ['body only'] }
    );
    expect(fillEmptyEntryMusclesForUser).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID
    );
    expect(result).toBe(
      `✅ Exercise "Chin Up" updated (ID: ${EXERCISE_ID}). Primary muscles: lats, biceps; secondary: none; equipment: body only. 3 logged entries without muscles took these.`
    );
  });

  it('does not touch entries when no muscles change', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue({
      ...ownRow,
      name: 'Chin-Up',
      category: 'Strength',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        name: 'Chin-Up',
        category: 'Strength',
        description: '',
      },
      opts
    );

    expect(exerciseService.updateExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      { name: 'Chin-Up', category: 'Strength', description: '' }
    );
    expect(fillEmptyEntryMusclesForUser).not.toHaveBeenCalled();
    expect(result).toContain('✅ Exercise "Chin-Up" updated');
  });

  it('sets the activity type back to Automatic with null', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue(ownRow);

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        health_activity_type: null,
      },
      opts
    );

    expect(exerciseService.updateExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      { health_activity_type: null }
    );
  });

  it("prefers the user's own exercise when looked up by name, hidden or not", async () => {
    vi.mocked(findOwnExercisesNamed).mockResolvedValueOnce([
      { id: EXERCISE_ID, name: 'chin up', is_quick_exercise: true },
    ]);
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue(ownRow);

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_name: 'Chin Up',
        calories_per_hour: 400,
      },
      opts
    );

    expect(findOwnExercisesNamed).toHaveBeenCalledWith('user-1', 'Chin Up');
    expect(exerciseDb.getExerciseById).toHaveBeenCalledWith(
      EXERCISE_ID,
      'user-1'
    );
    expect(exerciseService.updateExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      { calories_per_hour: 400 }
    );
  });

  it('refuses a library exercise found by name', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID_2, name: 'Chin Up', user_id: null },
    ]);
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_name: 'chin up',
        calories_per_hour: 400,
      },
      opts
    );
    expect(result).toContain('FORBIDDEN');
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it('asks for an ID when several own exercises have the name', async () => {
    vi.mocked(findOwnExercisesNamed).mockResolvedValueOnce([
      { id: EXERCISE_ID, name: 'Deadlift', is_quick_exercise: false },
      { id: EXERCISE_ID_2, name: 'deadlift', is_quick_exercise: true },
    ]);
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_name: 'Deadlift',
        primary_muscles: ['hamstrings'],
      },
      opts
    );
    expect(result).toContain(`${EXERCISE_ID}, ${EXERCISE_ID_2}`);
    expect(result).toContain('merge_exercises');
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it('refuses a modality an assisted preset or plan set cannot take', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(hasAssistedPlannedSets).mockResolvedValueOnce(true);
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        modality: 'weight_reps',
      },
      opts
    );
    expect(hasAssistedPlannedSets).toHaveBeenCalledWith('user-1', EXERCISE_ID);
    expect(result).toContain('negative (assisted) weight');
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it('allows a bodyweight modality without checking assisted sets', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue(ownRow);
    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        modality: 'bodyweight_reps',
      },
      opts
    );
    expect(hasAssistedPlannedSets).not.toHaveBeenCalled();
    expect(exerciseService.updateExercise).toHaveBeenCalled();
  });

  it.each([
    [false, 'an exercise'],
    [true, 'a hidden exercise'],
  ])(
    'refuses a rename to the name of another own exercise (hidden: %s)',
    async (hidden, what) => {
      vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
      vi.mocked(findOwnExercisesNamed).mockResolvedValueOnce([
        { id: EXERCISE_ID, name: 'Chin Up', is_quick_exercise: false },
        { id: EXERCISE_ID_2, name: 'Pull Up', is_quick_exercise: hidden },
      ]);
      const result = await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: EXERCISE_ID,
          name: 'pull up',
        },
        opts
      );
      expect(findOwnExercisesNamed).toHaveBeenCalledWith('user-1', 'pull up');
      expect(result).toBe(
        `Error [VALIDATION]: The user already has ${what} named "Pull Up" (ID: ${EXERCISE_ID_2}). Nothing was changed; to combine the two, use merge_exercises.`
      );
      expect(exerciseService.updateExercise).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['Active Calories', 'Walking'],
    ['Walk', 'Active Calories'],
  ])('refuses renaming %s to %s', async (from, to) => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      ...ownRow,
      name: from,
    });
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'update_exercise', exercise_id: EXERCISE_ID, name: to },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: "Active Calories" holds the calories health data imports; it can\'t be renamed, and no other exercise can take its name.'
    );
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it('reports a saved update whose entry fill failed, and a rename', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue({
      ...ownRow,
      name: 'Chin-Up',
      primary_muscles: '["lats"]',
    });
    vi.mocked(fillEmptyEntryMusclesForUser).mockRejectedValue(
      new Error('timeout')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        name: 'Chin-Up',
        primary_muscles: ['lats'],
      },
      opts
    );
    expect(result).toBe(
      `✅ Exercise "Chin-Up" updated (ID: ${EXERCISE_ID}). Primary muscles: lats; secondary: none; equipment: none. The logged entries without muscles could not be given them this time. To retry, read the muscles now saved with sparky_get_exercise_details and send those to update_exercise (muscle_groups there is primary_muscles here) with exercise_id=${EXERCISE_ID}. Entries logged before keep the name "Chin Up".`
    );
  });

  it('refuses a library exercise', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      ...ownRow,
      user_id: null,
    });
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        primary_muscles: ['lats'],
      },
      opts
    );
    expect(result).toContain('Error [FORBIDDEN]');
    expect(result).toContain('duplicate_exercise');
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it('says when the exercise is not found or nothing would change', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(undefined);
    expect(
      await tools.sparky_manage_exercise.execute!(
        { action: 'update_exercise', exercise_id: EXERCISE_ID, name: 'X' },
        opts
      )
    ).toContain('Error [NOT_FOUND]');
    expect(
      await tools.sparky_manage_exercise.execute!(
        { action: 'update_exercise', exercise_id: EXERCISE_ID },
        opts
      )
    ).toContain('Error [VALIDATION]: Nothing to update');
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it("refuses update_exercise in a family member's account", async () => {
    const result = await withFixedActor('family-delegate', () =>
      tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: EXERCISE_ID,
          primary_muscles: ['lats'],
        },
        opts
      )
    );
    expect(result).toContain('Error [FORBIDDEN]');
    expect(exerciseService.updateExercise).not.toHaveBeenCalled();
  });

  it('changes force, level, mechanic, instructions, images and sharing', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue({
      ...ownRow,
      force: 'push',
      level: 'beginner',
      mechanic: 'compound',
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        force: 'push',
        level: 'beginner',
        mechanic: 'compound',
        instructions: ['Set up', 'Press'],
        images: ['https://example.test/bench.png'],
        shared_with_public: true,
      },
      opts
    );

    expect(exerciseService.updateExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      {
        force: 'push',
        level: 'beginner',
        mechanic: 'compound',
        instructions: ['Set up', 'Press'],
        images: ['https://example.test/bench.png'],
        shared_with_public: true,
      }
    );
    expect(result).toContain('Exercise "Chin Up" updated');
    // These say nothing about muscles, so logged entries are left alone.
    expect(fillEmptyEntryMusclesForUser).not.toHaveBeenCalled();
  });

  it('clears instructions and images with an empty list, and keeps shared false', async () => {
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue(ownRow);
    vi.mocked(exerciseService.updateExercise).mockResolvedValue(ownRow);

    await tools.sparky_manage_exercise.execute!(
      {
        action: 'update_exercise',
        exercise_id: EXERCISE_ID,
        instructions: [],
        images: [],
        shared_with_public: false,
      },
      opts
    );

    expect(exerciseService.updateExercise).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      { instructions: [], images: [], shared_with_public: false }
    );
  });
});

describe('search_free_exercise_db', () => {
  const provider = { id: 'provider-1', provider_type: 'free-exercise-db' };
  /** A page of the catalog, named by the offset each item sits at. */
  const pageOf = (from: number, count: number) => ({
    items: Array.from({ length: count }, (_, i) => ({
      id: `at-${from + i}`,
      name: `at-${from + i}`,
      category: 'strength',
    })),
    pagination: { page: 1, pageSize: count, totalCount: 100, hasMore: true },
  });

  beforeEach(() => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([provider] as never);
  });

  it('reads one page when the offset is a page boundary', async () => {
    // limit 2, offset 4: page 3 covers offsets 4 and 5, nothing to slice.
    vi.mocked(exerciseService.searchExternalExercises).mockResolvedValueOnce(
      pageOf(4, 2) as never
    );

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'search_free_exercise_db',
        searchTerm: 'press',
        limit: 2,
        offset: 4,
      },
      opts
    );

    expect(exerciseService.searchExternalExercises).toHaveBeenCalledTimes(1);
    expect(exerciseService.searchExternalExercises).toHaveBeenCalledWith(
      'user-1',
      'press',
      'provider-1',
      'free-exercise-db',
      [],
      [],
      'en',
      3,
      2
    );
    expect(result).toContain('at-4');
    expect(result).toContain('at-5');
    expect(result).not.toContain('at-6');
  });

  it('honours an offset that is not a page boundary', async () => {
    // limit 3, offset 4: page 2 holds offsets 3-5, so offset 4 starts one item
    // in and the window has to continue onto page 3 to fill the 3 asked for.
    vi.mocked(exerciseService.searchExternalExercises)
      .mockResolvedValueOnce(pageOf(3, 3) as never)
      .mockResolvedValueOnce(pageOf(6, 3) as never);

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'search_free_exercise_db',
        searchTerm: 'press',
        limit: 3,
        offset: 4,
      },
      opts
    );

    expect(exerciseService.searchExternalExercises).toHaveBeenCalledTimes(2);
    expect(exerciseService.searchExternalExercises).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'press',
      'provider-1',
      'free-exercise-db',
      [],
      [],
      'en',
      2,
      3
    );
    expect(exerciseService.searchExternalExercises).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'press',
      'provider-1',
      'free-exercise-db',
      [],
      [],
      'en',
      3,
      3
    );
    // Offsets 4, 5, 6 exactly: the item before the offset is skipped and the
    // one past the window is dropped.
    expect(result).toContain('at-4');
    expect(result).toContain('at-6');
    expect(result).not.toContain('at-3');
    expect(result).not.toContain('at-7');
  });

  it('says there is nothing more once the last page is shown', async () => {
    const last = {
      items: [{ id: 'at-98', name: 'at-98', category: 'strength' }],
      pagination: { page: 50, pageSize: 2, totalCount: 99, hasMore: false },
    };
    vi.mocked(exerciseService.searchExternalExercises).mockResolvedValueOnce(
      last as never
    );

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'search_free_exercise_db',
        searchTerm: 'press',
        limit: 2,
        offset: 98,
      },
      opts
    );

    expect(result).toContain('at-98');
    expect(result).not.toContain('Use offset=');
  });
});

describe('merge_exercises', () => {
  const merged = {
    keep_exercise_id: EXERCISE_ID,
    keep_name: 'Deadlift (Barbell)',
    removed_exercise_ids: [EXERCISE_ID_2],
    moved_diary_entries: 12,
    moved_preset_items: 1,
    moved_plan_items: 0,
    filled_entry_muscles: 12,
    other_modality_entries: 2,
  };

  it('says nothing about renamed entries when no diary entry moved', async () => {
    vi.mocked(mergeExercises).mockResolvedValue({
      ...merged,
      moved_diary_entries: 0,
      filled_entry_muscles: 0,
      other_modality_entries: 0,
    });
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'merge_exercises',
        keep_exercise_id: EXERCISE_ID,
        remove_exercise_ids: `${EXERCISE_ID_2}`,
      },
      opts
    );
    expect(result).toBe(
      `✅ Merged 1 exercise into "Deadlift (Barbell)" (${EXERCISE_ID}) and deleted it. Moved: 1 workout preset item.`
    );
  });

  it('merges and reports what moved', async () => {
    vi.mocked(mergeExercises).mockResolvedValue(merged);
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'merge_exercises',
        keep_exercise_id: EXERCISE_ID,
        remove_exercise_ids: `${EXERCISE_ID_2}`,
      },
      opts
    );
    expect(mergeExercises).toHaveBeenCalledWith('user-1', EXERCISE_ID, [
      EXERCISE_ID_2,
    ]);
    expect(result).toBe(
      `✅ Merged 1 exercise into "Deadlift (Barbell)" (${EXERCISE_ID}) and deleted it. Moved: 12 diary entries, 1 workout preset item. The moved entries now carry the name "Deadlift (Barbell)", so progress shows one series and personal records count them with the kept exercise's entries of that name; their sets are as logged. 12 entries without muscles took the kept exercise's. 2 moved entries were logged with another modality than the kept exercise's and keep it.`
    );
  });

  it('never infers the merge from its ids alone', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        keep_exercise_id: EXERCISE_ID,
        remove_exercise_ids: [EXERCISE_ID_2],
      },
      opts
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(mergeExercises).not.toHaveBeenCalled();
  });

  it('turns merge refusals into tool errors', async () => {
    vi.mocked(mergeExercises).mockRejectedValue(
      new MergeExercisesError('FORBIDDEN', 'Another account uses x')
    );
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'merge_exercises',
        keep_exercise_id: EXERCISE_ID,
        remove_exercise_ids: [EXERCISE_ID_2],
      },
      opts
    );
    expect(result).toBe('Error [FORBIDDEN]: Another account uses x');
  });

  it("refuses merge_exercises in a family member's account", async () => {
    const result = await withFixedActor('family-delegate', () =>
      tools.sparky_manage_exercise.execute!(
        {
          action: 'merge_exercises',
          keep_exercise_id: EXERCISE_ID,
          remove_exercise_ids: [EXERCISE_ID_2],
        },
        opts
      )
    );
    expect(result).toContain('Error [FORBIDDEN]');
    expect(mergeExercises).not.toHaveBeenCalled();
  });

  it('rejects merge_exercises without remove_exercise_ids', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'merge_exercises', keep_exercise_id: EXERCISE_ID },
      opts
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(mergeExercises).not.toHaveBeenCalled();
  });
});

describe('sparky_get_exercise_progress by name and range', () => {
  it('aggregates per-day set stats, skipping days without sets', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Bench Press' },
    ]);
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue([
      {
        entry_date: '2026-06-01',
        sets: [
          { reps: 10, weight: 60 },
          { reps: 8, weight: 70 },
        ],
      },
      { entry_date: '2026-06-01', sets: [{ reps: 5, weight: 80 }] },
      { entry_date: '2026-06-03', sets: [] },
      {
        entry_date: '2026-06-05',
        sets: [
          { reps: null, weight: 50 },
          { reps: 12, weight: null },
        ],
      },
    ]);

    const result = await tools.sparky_get_exercise_progress.execute!(
      { exercise_name: 'bench press' },
      opts
    );

    expect(JSON.parse(result as string)).toMatchObject({
      data: [
        { entry_date: '2026-06-01', max_weight: 80, max_reps: 10 },
        { entry_date: '2026-06-05', max_weight: 50, max_reps: 12 },
      ],
      total_count: 2,
    });
    expect(exerciseService.getExerciseProgressData).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      addDays(todayInZone('UTC'), -365),
      todayInZone('UTC')
    );
  });

  it('rejects a wide date range before reading progress', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Bench Press' },
    ]);
    const result = await tools.sparky_get_exercise_progress.execute!(
      {
        exercise_name: 'bench press',
        start_date: '2020-01-01',
        end_date: '2026-12-31',
      },
      opts
    );
    expect(result).toContain(
      'Error [VALIDATION]: end_date: Date range too large'
    );
    expect(exerciseService.getExerciseProgressData).not.toHaveBeenCalled();
  });

  it('rejects a reversed date range before reading progress', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Bench Press' },
    ]);
    const result = await tools.sparky_get_exercise_progress.execute!(
      {
        exercise_name: 'bench press',
        start_date: '2026-06-10',
        end_date: '2026-06-01',
      },
      opts
    );
    expect(result).toContain(
      'Error [VALIDATION]: end_date: start_date must be on or before end_date.'
    );
    expect(exerciseService.getExerciseProgressData).not.toHaveBeenCalled();
  });

  it('bounds a partial range to the given start date', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Bench Press' },
    ]);
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue([]);
    await tools.sparky_get_exercise_progress.execute!(
      {
        exercise_name: 'bench press',
        start_date: '2026-06-01',
      },
      opts
    );
    expect(exerciseService.getExerciseProgressData).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      '2026-06-01',
      '2026-06-01'
    );
  });

  it('names an unknown exercise', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    const result = await tools.sparky_get_exercise_progress.execute!(
      { exercise_name: 'nope' },
      opts
    );
    expect(result).toContain(
      "Error [NOT_FOUND]: Exercise with ID 'nope' not found."
    );
  });
});

describe('sparky_get_exercise_details', () => {
  it('returns the projected exercise as JSON', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      {
        id: EXERCISE_ID,
        name: 'Bench Press',
        category: 'Strength',
        primary_muscles: ['Chest', 'Triceps'],
        equipment: ['Barbell'],
        level: 'intermediate',
        calories_per_hour: 400,
        description: null,
        is_custom: false,
        instructions: ['Lie on the bench.'],
        images: [],
        user_id: 'user-1',
      },
    ]);

    const result = await tools.sparky_get_exercise_details.execute!(
      { exercise_name: 'Bench Press' },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        id: EXERCISE_ID,
        name: 'Bench Press',
        category: 'Strength',
        muscle_groups: ['Chest', 'Triceps'],
        secondary_muscles: [],
        equipment: ['Barbell'],
        level: 'intermediate',
        calories_per_hour: 400,
        description: null,
        is_custom: false,
        own: true,
        instructions: ['Lie on the bench.'],
        images: [],
      })
    );
  });

  it('returns every catalog attribute', async () => {
    const attributes = {
      secondary_muscles: ['Triceps'],
      force: 'push',
      mechanic: 'compound',
      modality: 'weight_reps',
      load_convention: 'total',
      health_activity_type: 'strength',
      source: 'free-exercise-db',
      source_id: 'Bench_Press',
      shared_with_public: true,
    };
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Bench Press', ...attributes },
    ]);
    const result = await tools.sparky_get_exercise_details.execute!(
      { exercise_name: 'Bench Press' },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject(attributes);
  });

  it('marks an exercise the user cannot change as not their own', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([
      { id: EXERCISE_ID, name: 'Bench Press', user_id: null },
    ]);
    const result = await tools.sparky_get_exercise_details.execute!(
      { exercise_name: 'Bench Press' },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({ own: false });
  });

  it('says what is missing without an id or name', async () => {
    expect(
      await tools.sparky_get_exercise_details.execute!({}, opts)
    ).toContain('Error [MISSING_PARAMS]');
  });

  it('names the missing exercise in the NOT_FOUND error', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    const result = await tools.sparky_get_exercise_details.execute!(
      { exercise_name: 'Benchh' },
      opts
    );
    expect(result).toBe(
      "Error [NOT_FOUND]: Exercise with ID 'Benchh' not found.\n\nSuggestion: Check the ID and try again."
    );
  });
});

describe('sparky_search_exercises', () => {
  it('browses every exercise without a query', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [{ id: EXERCISE_ID, name: 'Cable Fly', force: 'push' }],
      totalCount: 41,
    });
    const result = await tools.sparky_search_exercises.execute!(
      { limit: '1' as unknown as number },
      opts
    );
    expect(JSON.parse(result as string)).toEqual({
      data: [{ id: EXERCISE_ID, name: 'Cable Fly', force: 'push' }],
      has_more: true,
      next_offset: 1,
      total_count: 41,
    });
    expect(exerciseService.searchExercisesPaginated).toHaveBeenCalledWith(
      'user-1',
      undefined,
      'user-1',
      undefined,
      undefined,
      1,
      0
    );
  });

  it('looks up filters as written and by their library name', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [],
      totalCount: 0,
    });
    await tools.sparky_search_exercises.execute!(
      { muscle_group: 'Chest', equipment: 'Dumbbells' as never },
      opts
    );
    const [call] = vi.mocked(exerciseService.searchExercisesPaginated).mock
      .calls;
    expect(call[3]).toEqual(['Dumbbells', 'dumbbell']);
    expect(call[4]).toEqual(['Chest', 'chest']);
  });

  it('takes a name longer than 200 characters, as before', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [],
      totalCount: 0,
    });
    const result = await tools.sparky_search_exercises.execute!(
      { query: 'x'.repeat(300) },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({ total_count: 0 });
    expect(
      vi.mocked(exerciseService.searchExercisesPaginated).mock.lastCall?.[1]
    ).toBe('x'.repeat(300));
  });

  it('splits listed equipment and ignores blank filters', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [],
      totalCount: 0,
    });
    const filtersOf = async (args: Record<string, unknown>) => {
      await tools.sparky_search_exercises.execute!(args as never, opts);
      return vi
        .mocked(exerciseService.searchExercisesPaginated)
        .mock.lastCall?.slice(3, 5);
    };
    expect(await filtersOf({ equipment: 'barbell, dumbbell' })).toEqual([
      ['barbell', 'dumbbell'],
      undefined,
    ]);
    expect(await filtersOf({ muscle_group: 'chest, triceps' })).toEqual([
      undefined,
      ['chest', 'triceps'],
    ]);
    expect(await filtersOf({ muscle_group: '', equipment: ' ' })).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('leaves instructions and images to the details and cuts a long description', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [
        {
          id: EXERCISE_ID,
          name: 'Bench Press',
          secondary_muscles: ['Triceps'],
          description: 'd'.repeat(1000),
          instructions: ['Lie on the bench.'],
          images: ['bench.jpg'],
        },
      ],
      totalCount: 1,
    });
    const result = await tools.sparky_search_exercises.execute!(
      { query: 'bench' },
      opts
    );
    const [row] = JSON.parse(result as string).data;
    expect(row).toMatchObject({ secondary_muscles: ['Triceps'] });
    expect(row).not.toHaveProperty('instructions');
    expect(row).not.toHaveProperty('images');
    expect(row.description.length).toBeLessThan(500);
  });

  it('returns projected matches as JSON', async () => {
    vi.mocked(exerciseService.searchExercisesPaginated).mockResolvedValue({
      exercises: [
        {
          id: EXERCISE_ID,
          name: 'Bench Press',
          category: 'Strength',
          primary_muscles: ['Chest'],
          equipment: ['Barbell'],
          level: 'intermediate',
          calories_per_hour: 400,
          description: null,
          is_custom: false,
          user_id: 'user-1',
          tags: ['private'],
        },
      ],
      totalCount: 1,
    });

    const result = await tools.sparky_search_exercises.execute!(
      { query: 'bench', muscle_group: 'Chest' },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        data: [
          {
            id: EXERCISE_ID,
            name: 'Bench Press',
            category: 'Strength',
            muscle_groups: ['Chest'],
            equipment: ['Barbell'],
            level: 'intermediate',
            calories_per_hour: 400,
            is_custom: false,
          },
        ],
        has_more: false,
        next_offset: null,
        total_count: 1,
      })
    );
    expect(exerciseService.searchExercisesPaginated).toHaveBeenCalledWith(
      'user-1',
      'bench',
      'user-1',
      undefined,
      ['Chest', 'chest'],
      20,
      0
    );
  });
});

describe('sparky_get_exercise_diary', () => {
  it('lets a single date override the range and wraps entries plus sets', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      sessions: [],
      scores: [],
      entries: [{ id: 'ee-1' }],
      sets: [{ id: 's-1' }],
      totalCount: 1,
    });

    const result = await tools.sparky_get_exercise_diary.execute!(
      { date: '2026-06-10', start_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        start_date: '2026-06-10',
        end_date: '2026-06-10',
        total_count: 1,
        has_more: false,
        next_offset: null,
        entries: [{ id: 'ee-1' }],
        sets: [{ id: 's-1' }],
      })
    );
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      '2026-06-10',
      { limit: 20, offset: 0, includeDailyEnergy: false, latest: false }
    );
  });

  it('defaults to today (UTC) when no dates are given', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      sessions: [],
      scores: [],
      entries: [],
      sets: [],
      totalCount: 0,
    });
    await tools.sparky_get_exercise_diary.execute!({}, opts);
    const today = todayInZone('UTC');
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenCalledWith(
      'user-1',
      today,
      today,
      { limit: 20, offset: 0, includeDailyEnergy: false, latest: false }
    );
  });

  it('reads limit and offset sent as strings, and clamps a limit over the maximum', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      sessions: [],
      scores: [],
      entries: [],
      sets: [],
      totalCount: 0,
    });
    await tools.sparky_get_exercise_diary.execute!(
      {
        date: '2026-06-10',
        limit: '5' as unknown as number,
        offset: null as unknown as number,
      },
      opts
    );
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      '2026-06-10',
      { limit: 5, offset: 0, includeDailyEnergy: false, latest: false }
    );

    await tools.sparky_get_exercise_diary.execute!(
      { date: '2026-06-10', limit: 200 },
      opts
    );
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenLastCalledWith(
      'user-1',
      '2026-06-10',
      '2026-06-10',
      { limit: 50, offset: 0, includeDailyEnergy: false, latest: false }
    );

    // Only whole numbers are read from strings.
    const hex = await tools.sparky_get_exercise_diary.execute!(
      { date: '2026-06-10', offset: '0x10' as unknown as number },
      opts
    );
    expect(String(hex)).toContain('offset');
    // A digit string too big for the database is refused here as well.
    const huge = await tools.sparky_get_exercise_diary.execute!(
      {
        date: '2026-06-10',
        offset: '99999999999999999999' as unknown as number,
      },
      opts
    );
    expect(String(huge)).toContain('offset');
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenCalledTimes(2);
  });

  it('refuses latest with the dates in the wrong order', async () => {
    const result = await buildExerciseTools('user-1', 'UTC')
      .sparky_get_exercise_diary.execute!(
      { latest: true, start_date: '2026-06-02', end_date: '2026-06-01' },
      opts
    );
    expect(result).toContain('start_date must be on or before end_date.');
  });

  it('returns the newest entries of any date with latest', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      entries: [{ id: 'ee-1' }],
      sets: [],
      sessions: [],
      scores: [],
      totalCount: 1,
    });
    const result = await tools.sparky_get_exercise_diary.execute!(
      { latest: true },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({
      start_date: null,
      end_date: null,
      entries: [{ id: 'ee-1' }],
    });
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenCalledWith(
      'user-1',
      null,
      null,
      { limit: 20, offset: 0, includeDailyEnergy: false, latest: true }
    );

    await tools.sparky_get_exercise_diary.execute!(
      { latest: true, start_date: '2026-06-01' },
      opts
    );
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenLastCalledWith(
      'user-1',
      '2026-06-01',
      null,
      expect.objectContaining({ latest: true })
    );
    await tools.sparky_get_exercise_diary.execute!(
      { latest: true, date: '2026-06-10' },
      opts
    );
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenLastCalledWith(
      'user-1',
      '2026-06-10',
      '2026-06-10',
      expect.objectContaining({ latest: true })
    );
    // One page, however long the range.
    await tools.sparky_get_exercise_diary.execute!(
      { latest: true, start_date: '2020-01-01', end_date: '2026-06-01' },
      opts
    );
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenLastCalledWith(
      'user-1',
      '2020-01-01',
      '2026-06-01',
      expect.objectContaining({ latest: true })
    );
  });

  it('shows the session once and scores where they belong', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      entries: [
        { id: 'ee-1', exercise_preset_entry_id: 'pe-1' },
        { id: 'ee-2', exercise_preset_entry_id: 'pe-1' },
        { id: 'ee-3', exercise_preset_entry_id: null },
      ],
      sets: [],
      sessions: [
        { id: 'pe-1', name: 'Cindy', notes: null, location: 'Home Gym' },
      ],
      scores: [
        {
          exercise_entry_id: null,
          exercise_preset_entry_id: 'pe-1',
          detail_type: 'wod_score',
          detail_data: {
            workout_format: 'amrap',
            time_cap_seconds: 1200,
            score_type: 'rounds_reps',
            rounds_completed: 18,
            reps_completed: 7,
            status: 'rx',
          },
        },
        {
          // Logged by the mobile app, with its older keys.
          exercise_entry_id: 'ee-3',
          exercise_preset_entry_id: null,
          detail_type: 'wod_score',
          detail_data: {
            format: 'amrap',
            rounds_completed: 5,
            reps_completed: 3,
            status: 'rx',
          },
        },
      ],
      totalCount: 3,
    });
    const result = JSON.parse(
      (await tools.sparky_get_exercise_diary.execute!(
        { date: '2026-06-10' },
        opts
      )) as string
    );
    expect(result.entries).toEqual([
      {
        id: 'ee-1',
        session_id: 'pe-1',
        session: {
          name: 'Cindy',
          location: 'Home Gym',
          score: 'AMRAP 20:00 cap — 18 rounds + 7 reps (Rx)',
        },
      },
      { id: 'ee-2', session_id: 'pe-1' },
      { id: 'ee-3', score: 'AMRAP — 5 rounds + 3 reps (Rx)' },
    ]);
  });

  it('pages a range and says where the next page starts', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      sessions: [],
      scores: [],
      entries: [{ id: 'ee-21' }, { id: 'ee-22' }],
      sets: [],
      totalCount: 45,
    });

    const result = JSON.parse(
      (await tools.sparky_get_exercise_diary.execute!(
        {
          start_date: '2026-06-01',
          end_date: '2026-06-14',
          limit: 2,
          offset: 20,
          include_daily_energy: 'true' as unknown as boolean, // as models send it
        },
        opts
      )) as string
    );

    expect(result).toMatchObject({
      total_count: 45,
      has_more: true,
      next_offset: 22,
    });
    expect(exerciseEntryDb.getExerciseDiaryPage).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-14',
      { limit: 2, offset: 20, includeDailyEnergy: true, latest: false }
    );
  });

  it('drops catalog fields that repeat the entry and rounds long fractions to four digits', async () => {
    vi.mocked(exerciseEntryDb.getExerciseDiaryPage).mockResolvedValue({
      sessions: [],
      scores: [],
      entries: [
        {
          id: 'ee-1',
          exercise_name: 'Running',
          category: 'Cardio',
          exercise_name_from_catalog: 'Running',
          exercise_category_from_catalog: 'Cardio',
          duration_minutes: 25.001942133903505,
          calories_burned: 209.16179544985798,
          distance: 2.82,
          avg_heart_rate: 148,
          avg_speed_mps: 0.004321987,
          elevation_gain_meters: 12345.678,
        },
        {
          id: 'ee-2',
          exercise_name: 'Morning run',
          category: 'custom',
          exercise_name_from_catalog: 'Running',
          exercise_category_from_catalog: 'Cardio',
        },
      ],
      sets: [],
      totalCount: 2,
    });

    const result = JSON.parse(
      (await tools.sparky_get_exercise_diary.execute!(
        { date: '2026-06-10' },
        opts
      )) as string
    );

    expect(result.entries).toEqual([
      {
        id: 'ee-1',
        exercise_name: 'Running',
        category: 'Cardio',
        duration_minutes: 25,
        calories_burned: 209.2,
        distance: 2.82,
        avg_heart_rate: 148,
        avg_speed_mps: 0.004322,
        elevation_gain_meters: 12345.7,
      },
      {
        id: 'ee-2',
        exercise_name: 'Morning run',
        category: 'custom',
        exercise_name_from_catalog: 'Running',
        exercise_category_from_catalog: 'Cardio',
      },
    ]);
  });
});

describe('sparky_get_daily_exercise_totals', () => {
  it('uses start_date as the end of an open range and wraps the rows', async () => {
    vi.mocked(exerciseEntryDb.getDailyExerciseTotalsRange).mockResolvedValue([
      { entry_date: '2026-06-01', entry_count: 2 },
    ]);

    const result = await tools.sparky_get_daily_exercise_totals.execute!(
      { start_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        start_date: '2026-06-01',
        end_date: '2026-06-01',
        rows: [{ entry_date: '2026-06-01', entry_count: 2 }],
      })
    );
    expect(exerciseEntryDb.getDailyExerciseTotalsRange).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-01'
    );
  });
});

describe('sparky_get_exercise_usage', () => {
  it('returns paginated usage rows as JSON', async () => {
    vi.mocked(exerciseEntryDb.getExerciseUsage).mockResolvedValue({
      rows: [{ id: 'ee-1' }, { id: 'ee-2' }],
      totalCount: 12,
    });

    const result = await tools.sparky_get_exercise_usage.execute!(
      {
        exercise_id: EXERCISE_ID,
        start_date: '2026-06-01',
        end_date: '2026-06-07',
        limit: 2,
      },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        data: [{ id: 'ee-1' }, { id: 'ee-2' }],
        has_more: true,
        next_offset: 2,
        total_count: 12,
      })
    );
    expect(exerciseEntryDb.getExerciseUsage).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      '2026-06-01',
      '2026-06-07',
      2,
      0
    );
  });
});

describe('sparky_get_exercise_progress', () => {
  it('rejects a wide date range', async () => {
    const result = await tools.sparky_get_exercise_progress.execute!(
      {
        exercise_id: EXERCISE_ID,
        start_date: '2020-01-01',
        end_date: '2026-12-31',
      },
      opts
    );
    expect(result).toContain('Date range too large');
    expect(exerciseService.getExerciseProgressData).not.toHaveBeenCalled();
  });

  it('says what is missing without an id or name', async () => {
    expect(
      await tools.sparky_get_exercise_progress.execute!({}, opts)
    ).toContain('Error [MISSING_PARAMS]');
  });

  it('takes limit and offset as strings', async () => {
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue([
      { entry_date: '2026-06-01', sets: [{ reps: 10, weight: 60 }] },
      { entry_date: '2026-06-02', sets: [{ reps: 10, weight: 65 }] },
    ]);
    const result = await tools.sparky_get_exercise_progress.execute!(
      { exercise_id: EXERCISE_ID, limit: '1', offset: '1' } as never,
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({
      data: [{ entry_date: '2026-06-02' }],
      total_count: 2,
    });
  });

  it('returns the aggregated days as JSON and forwards the date range', async () => {
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue([
      { entry_date: '2026-06-01', sets: [{ reps: 10, weight: 60 }] },
    ]);

    const result = await tools.sparky_get_exercise_progress.execute!(
      {
        exercise_id: EXERCISE_ID,
        start_date: '2026-06-01',
        end_date: '2026-06-07',
      },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        data: [
          {
            entry_date: '2026-06-01',
            max_weight: 60,
            max_reps: 10,
            total_volume: 600,
            working_sets: 1,
            working_volume: 600,
            top_set: { weight: 60, reps: 10 },
            e1rm: 80,
          },
        ],
        has_more: false,
        next_offset: null,
        total_count: 1,
      })
    );
    expect(exerciseService.getExerciseProgressData).toHaveBeenCalledWith(
      'user-1',
      EXERCISE_ID,
      '2026-06-01',
      '2026-06-07'
    );
  });

  it('collapses two same-day pg Date entries into one calendar-day group', async () => {
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue([
      { entry_date: new Date(2026, 5, 10), sets: [{ reps: 10, weight: 60 }] },
      { entry_date: new Date(2026, 5, 10), sets: [{ reps: 8, weight: 70 }] },
    ]);

    const result = await tools.sparky_get_exercise_progress.execute!(
      { exercise_id: EXERCISE_ID },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        data: [
          {
            entry_date: '2026-06-10',
            max_weight: 70,
            max_reps: 10,
            total_volume: 10 * 60 + 8 * 70,
            working_sets: 2,
            working_volume: 10 * 60 + 8 * 70,
            top_set: { weight: 70, reps: 8 },
            e1rm: 88.7,
          },
        ],
        has_more: false,
        next_offset: null,
        total_count: 1,
      })
    );
  });
});

describe('get_exercise_progress e1rm parity with training_review', () => {
  type Row = {
    entry_date: string;
    entry_modality: string | null;
    modality: string | null;
    exercise_name: string;
    sets: { reps?: number; weight?: number | null; set_type?: string }[];
  };
  const row = (over: Partial<Row>): Row => ({
    entry_date: '2026-06-01',
    entry_modality: 'weight_reps',
    modality: 'weight_reps',
    exercise_name: 'Bench Press',
    sets: [{ reps: 5, weight: 100 }],
    ...over,
  });
  const check = async (rows: Row[], expected: number | undefined) => {
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue(
      rows as never
    );
    const result = await tools.sparky_get_exercise_progress.execute!(
      { exercise_id: EXERCISE_ID },
      opts
    );
    const [day] = JSON.parse(result as string).data;
    // What training_review's per-entry estimate says for the same rows.
    const review = Math.max(
      0,
      ...rows.map((r) =>
        entryOneRepMaxKg({
          exercise_name: r.exercise_name,
          exercise_modality: r.entry_modality,
          sets: r.sets,
        })
      )
    );
    expect(day.e1rm).toBe(
      review > 0 ? Math.round(review * 10) / 10 : undefined
    );
    expect(day.e1rm).toBe(expected);
  };

  it('plain weighted day', () =>
    check(
      [
        row({
          sets: [
            { reps: 5, weight: 100 },
            { reps: 3, weight: 110 },
          ],
        }),
      ],
      121
    ));

  it('mixed day: the weighted entry supplies the estimate', () =>
    check(
      [
        row({
          entry_modality: 'bodyweight_reps',
          modality: 'bodyweight_reps',
          sets: [{ reps: 10, weight: 50 }],
        }),
        row({ sets: [{ reps: 3, weight: 100 }] }),
      ],
      110
    ));

  it('NULL entry modality still gets an estimate', () =>
    check([row({ entry_modality: null, modality: 'weight_reps' })], 116.7));

  it('12 reps count, 13 do not', async () => {
    await check([row({ sets: [{ reps: 12, weight: 60 }] })], 84);
    await check([row({ sets: [{ reps: 13, weight: 60 }] })], undefined);
  });

  it('an Active Calories row with weighted reps has no estimate', () =>
    check([row({ exercise_name: 'Active Calories' })], undefined));

  it('a duration_distance entry with reps has no estimate', () =>
    check(
      [
        row({
          entry_modality: 'duration_distance',
          modality: 'duration_distance',
          sets: [{ reps: 5, weight: 100 }],
        }),
      ],
      undefined
    ));
});

describe('sparky_get_exercise_progress top set', () => {
  const run = async (rows: unknown[]) => {
    vi.mocked(exerciseService.getExerciseProgressData).mockResolvedValue(
      rows as never
    );
    const result = await tools.sparky_get_exercise_progress.execute!(
      { exercise_id: EXERCISE_ID },
      opts
    );
    return JSON.parse(result as string).data;
  };

  it('picks the heaviest working set, not a warm-up, with matching e1rm', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        notes: 'different machine',
        sets: [
          { reps: 5, weight: 60, set_type: 'warmup' },
          { reps: 1, weight: 100, set_type: 'Working Set' },
          { reps: 3, weight: 110, set_type: 'Working Set', rpe: 9 },
        ],
      },
    ]);
    expect(day.top_set).toEqual({ weight: 110, reps: 3, rpe: 9 });
    // Epley, as personal_records: 110 * (1 + 3/30)
    expect(day.e1rm).toBe(121);
    expect(day.max_reps).toBe(5);
    expect(day.total_volume).toBe(300 + 100 + 330);
    expect(day.working_sets).toBe(2);
    expect(day.working_volume).toBe(430);
    expect(day.notes).toBe('different machine');
  });

  it('breaks weight ties by reps and treats Warm-up labels as warm-ups', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        sets: [
          { reps: 8, weight: 120, set_type: 'Warm-up' },
          { reps: 3, weight: 100 },
          { reps: 5, weight: 100 },
        ],
      },
    ]);
    expect(day.top_set).toEqual({ weight: 100, reps: 5 });
  });

  it('falls back to all sets when a day only has warm-ups', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        sets: [
          { reps: 5, weight: 40, set_type: 'warmup' },
          { reps: 5, weight: 60, set_type: 'warmup' },
        ],
      },
    ]);
    expect(day.top_set).toEqual({ weight: 60, reps: 5 });
    expect(day.e1rm).toBeUndefined();
    expect(day.working_sets).toBe(0);
    expect(day.working_volume).toBe(0);
  });

  it('takes e1rm from the best estimate, not from the top set', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        sets: [
          { reps: 1, weight: 100 },
          { reps: 8, weight: 90 },
        ],
      },
    ]);
    expect(day.top_set).toEqual({ weight: 100, reps: 1 });
    expect(day.e1rm).toBe(114); // 90 * (1 + 8/30)
  });

  it('gives no e1rm when every working set is above 12 reps', async () => {
    const [day] = await run([
      { entry_date: '2026-06-01', sets: [{ reps: 15, weight: 40 }] },
    ]);
    expect(day.top_set).toEqual({ weight: 40, reps: 15 });
    expect(day.e1rm).toBeUndefined();
    expect(day.working_sets).toBe(1);
  });

  it('gives no e1rm for a bodyweight_reps day and uses the raw weight', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        modality: 'bodyweight_reps',
        entry_modality: 'bodyweight_reps',
        body_weight_kg: 80,
        sets: [{ reps: 5, weight: 20 }],
      },
    ]);
    expect(day.e1rm).toBeUndefined();
    expect(day.top_set).toEqual({ weight: 20, reps: 5 });
    expect(day.working_volume).toBe(100);
    expect(day.total_volume).toBe(100);
  });

  it('counts a performed plan row (edited) and a started session', async () => {
    const days = await run([
      {
        entry_date: '2026-06-01',
        provider_name: 'Workout Plan',
        edited: true,
        session: null,
        sets: [{ reps: 5, weight: 100 }],
      },
      {
        entry_date: '2026-06-02',
        provider_name: 'Workout Plan',
        edited: false,
        session: {
          source: 'Workout Plan',
          finished_at: null,
          edited: false,
          has_plan_assignment: true,
          sets: [{ started_at: '2026-06-02T10:00:00Z', completed_at: null }],
        },
        sets: [{ reps: 5, weight: 100 }],
      },
    ]);
    for (const day of days) {
      expect(day.top_set).toEqual({ weight: 100, reps: 5 });
      expect(day.working_sets).toBe(1);
    }
  });

  it('ignores notes of planned rows and treats an empty workout_format as standard', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        provider_name: 'Workout Plan',
        edited: false,
        session: null,
        notes: 'planned note',
        sets: [{ reps: 5, weight: 100 }],
      },
      {
        entry_date: '2026-06-01',
        workout_format: '',
        notes: 'real note',
        sets: [{ reps: 5, weight: 60 }],
      },
    ]);
    expect(day.notes).toBe('real note');
    expect(day.working_sets).toBe(1);
  });

  it('merges two entries on one date and joins their notes', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        notes: 'machine  A',
        sets: [{ reps: 5, weight: 60 }],
      },
      {
        entry_date: '2026-06-01',
        notes: 'machine A\n',
        sets: [{ reps: 5, weight: 80 }],
      },
      {
        entry_date: '2026-06-01',
        notes: 'second',
        sets: [{ reps: 1, weight: 90 }],
      },
    ]);
    expect(day.working_sets).toBe(3);
    expect(day.top_set).toEqual({ weight: 90, reps: 1 });
    expect(day.notes).toBe('machine A | second');
  });

  it('normalises workout_format: " Standard " counts, "AMRAP" does not', async () => {
    const [std, amrap] = await run([
      {
        entry_date: '2026-06-01',
        workout_format: ' Standard ',
        sets: [{ reps: 5, weight: 100 }],
      },
      {
        entry_date: '2026-06-02',
        workout_format: 'AMRAP',
        sets: [{ reps: 5, weight: 100 }],
      },
    ]);
    expect(std.working_sets).toBeGreaterThan(0);
    expect(std.e1rm).toBeDefined();
    expect(amrap.working_sets).toBe(0);
    expect(amrap.e1rm).toBeUndefined();
  });

  it.each([[null], [''], ['STANDARD']])(
    'counts workout_format %j as standard',
    async (workout_format) => {
      const [day] = await run([
        {
          entry_date: '2026-06-01',
          workout_format,
          sets: [{ reps: 5, weight: 100 }],
        },
      ]);
      expect(day.working_sets).toBeGreaterThan(0);
    }
  );

  it('treats a non-numeric weight as 0 everywhere', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        sets: [
          { reps: 5, weight: 'abc' as never },
          { reps: 3, weight: 80 },
        ],
      },
    ]);
    for (const value of [
      day.max_weight,
      day.total_volume,
      day.working_volume,
      day.top_set.weight,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(day.top_set).toEqual({ weight: 80, reps: 3 });
  });

  it('keys the bodyweight skip on the raw entry modality', async () => {
    // Matches training_review, which reads the entry's own stored modality:
    // an entry_modality of null is not bodyweight even if the exercise is.
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        modality: 'bodyweight_reps',
        entry_modality: null,
        sets: [{ reps: 5, weight: 20 }],
      },
    ]);
    expect(day.e1rm).toBe(23.3);
  });

  it('has no top set for a duration-only day', async () => {
    const [day] = await run([
      { entry_date: '2026-06-01', sets: [{ duration: 60 }] },
    ]);
    expect(day.top_set).toBeUndefined();
    expect(day.e1rm).toBeUndefined();
    expect(day.working_sets).toBe(0);
  });

  it('keeps a heavier warm-up in max_weight but not in top_set', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        sets: [
          { reps: 1, weight: 120, set_type: 'warmup' },
          { reps: 5, weight: 100, set_type: 'Working Set' },
        ],
      },
    ]);
    expect(day.max_weight).toBe(120);
    expect(day.top_set).toEqual({ weight: 100, reps: 5 });
  });

  it('ignores planned rows and interval sessions for top_set but not max_*', async () => {
    const days = await run([
      {
        entry_date: '2026-06-01',
        provider_name: 'Workout Plan',
        edited: false,
        session: null,
        sets: [{ reps: 5, weight: 100 }],
      },
      {
        entry_date: '2026-06-02',
        workout_format: 'amrap',
        sets: [{ reps: 5, weight: 100 }],
      },
    ]);
    for (const day of days) {
      expect(day.max_weight).toBe(100);
      expect(day.top_set).toBeUndefined();
      expect(day.e1rm).toBeUndefined();
      expect(day.working_sets).toBe(0);
    }
  });

  it('truncates long notes to 80 characters', async () => {
    const [day] = await run([
      {
        entry_date: '2026-06-01',
        notes: 'x'.repeat(200),
        sets: [{ reps: 5, weight: 60 }],
      },
    ]);
    expect(day.notes).toHaveLength(80);
    expect(day.notes.endsWith('…')).toBe(true);
  });
});

describe('suggest_alternatives (manage action)', () => {
  const benchRow = {
    id: EXERCISE_ID,
    name: 'Bench Press',
    category: 'Strength',
    equipment: '["barbell"]',
    primary_muscles: '["chest"]',
  };
  const alternative = {
    origin: 'library' as const,
    id: EXERCISE_ID_2,
    name: 'Dumbbell Bench Press',
    source: 'custom',
    category: 'strength',
    modality: 'weight_reps' as const,
    level: null,
    mechanic: null,
    force: null,
    equipment: ['dumbbell'],
    primary_muscles: ['chest'],
    secondary_muscles: [],
    images: [],
    instructions: [],
    description: null,
    calories_per_hour: 300,
    score: 70,
    reasons: ['same_primary_muscles' as const, 'recently_performed' as const],
    last_performed_date: '2026-09-20',
  };

  it('resolves by name and passes filters through', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([benchRow]);
    vi.mocked(getExerciseAlternatives).mockResolvedValue({
      source: {
        id: EXERCISE_ID,
        name: 'Bench Press',
        primary_muscles: ['chest'],
        equipment: ['barbell'],
      },
      alternatives: [
        alternative,
        {
          ...alternative,
          origin: 'catalog',
          id: 'Cable_Crossover',
          name: 'Cable Crossover',
          equipment: ['cable'],
          reasons: ['same_primary_muscles', 'different_equipment'],
          last_performed_date: null,
        },
      ],
      rankable: true,
      catalog_available: false,
    });

    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'suggest_alternatives',
        exercise_name: 'bench press',
        alternative_mode: 'different_equipment',
        equipment: 'dumbbell, cable',
        avoid_muscles: 'shoulders',
        limit: 5,
      },
      opts
    );

    expect(getExerciseAlternatives).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      EXERCISE_ID,
      {
        mode: 'different_equipment',
        equipment: ['dumbbell', 'cable'],
        excludeMuscles: ['shoulders'],
        excludeIds: [],
        includeCatalog: true,
        limit: 5,
      }
    );
    expect(result).toBe(
      '### Alternatives to Bench Press\n\n' +
        '1. **Dumbbell Bench Press**\n' +
        '   Muscles: chest | Equipment: dumbbell | Last done: 2026-09-20\n' +
        '   Why: same primary muscles, done recently\n' +
        `   ID: ${EXERCISE_ID_2}\n` +
        '2. **Cable Crossover**\n' +
        '   Muscles: chest | Equipment: cable\n' +
        '   Why: same primary muscles, different equipment\n' +
        '   Free Exercise DB (not in library yet), catalog ID: Cable_Crossover\n\n' +
        '_Free Exercise DB is unavailable right now, so only library exercises are listed._'
    );
  });

  it('explains when the exercise has no muscles to rank against', async () => {
    vi.mocked(exerciseService.getExerciseById).mockResolvedValue(benchRow);
    vi.mocked(getExerciseAlternatives).mockResolvedValue({
      source: {
        id: EXERCISE_ID,
        name: 'Bench Press',
        primary_muscles: [],
        equipment: [],
      },
      alternatives: [],
      rankable: false,
      catalog_available: true,
    });
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'suggest_alternatives', exercise_id: EXERCISE_ID },
      opts
    );
    expect(result).toBe(
      '### Alternatives to Bench Press\n\nBench Press has no primary muscles recorded, so alternatives cannot be ranked. Use sparky_search_exercises instead.'
    );
    expect(vi.mocked(getExerciseAlternatives).mock.calls[0][3]).toMatchObject({
      mode: 'similar',
      limit: 10,
    });
  });

  it('maps an unknown exercise to the generic not-found text', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([]);
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'suggest_alternatives', exercise_name: 'Nope' },
      opts
    );
    expect(result).toBe(NOT_FOUND_RESOURCE_TEXT);
  });
});

describe('rate_workout (manage action)', () => {
  it('rates the whole session and confirms what was saved', async () => {
    vi.mocked(setWorkoutFeedbackForEntry).mockResolvedValue({
      exercise_preset_entry_id: 'session-1',
      session: {
        difficulty: 'too_hard',
        pain: true,
        pain_note: 'left knee',
        updated_at: 'x',
      },
      exercises: [],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'rate_workout',
        entry_id: ENTRY_ID,
        difficulty: 'too_hard',
        pain: true,
        pain_note: 'left knee',
      },
      opts
    );
    expect(setWorkoutFeedbackForEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      'session',
      { difficulty: 'too_hard', pain: true, pain_note: 'left knee' }
    );
    expect(result).toContain(
      'Workout feedback saved (too hard, pain: left knee). Adaptive suggestions will use it next time.'
    );
  });

  it('rates a single exercise', async () => {
    vi.mocked(setWorkoutFeedbackForEntry).mockResolvedValue({
      exercise_preset_entry_id: 'session-1',
      session: null,
      exercises: [
        {
          exercise_entry_id: ENTRY_ID,
          difficulty: 'too_easy',
          pain: false,
          pain_note: null,
          updated_at: 'x',
        },
      ],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'rate_workout',
        entry_id: ENTRY_ID,
        scope: 'exercise',
        difficulty: 'too_easy',
      },
      opts
    );
    expect(vi.mocked(setWorkoutFeedbackForEntry).mock.calls[0][3]).toBe(
      'exercise'
    );
    expect(result).toContain('Exercise feedback saved (too easy).');
  });

  it('rejects a note together with pain=false', async () => {
    const result = await tools.sparky_manage_exercise.execute!(
      {
        action: 'rate_workout',
        entry_id: ENTRY_ID,
        pain: false,
        pain_note: 'sore',
      },
      opts
    );
    expect(result).toContain('pain_note cannot be combined with pain=false');
    expect(setWorkoutFeedbackForEntry).not.toHaveBeenCalled();
  });

  it('passes omitted fields through so saved pain is kept', async () => {
    vi.mocked(setWorkoutFeedbackForEntry).mockResolvedValue({
      exercise_preset_entry_id: 'session-1',
      session: {
        difficulty: 'too_hard',
        pain: true,
        pain_note: 'knee',
        updated_at: 'x',
      },
      exercises: [],
    });
    await tools.sparky_manage_exercise.execute!(
      { action: 'rate_workout', entry_id: ENTRY_ID, difficulty: 'too_hard' },
      opts
    );
    expect(vi.mocked(setWorkoutFeedbackForEntry).mock.calls[0][4]).toEqual({
      difficulty: 'too_hard',
      pain: undefined,
      pain_note: undefined,
    });
  });

  it('explains when the entry is not part of a session', async () => {
    const { WorkoutEntryNotInSessionError } =
      await import('../services/workoutCoachingService.js');
    vi.mocked(setWorkoutFeedbackForEntry).mockRejectedValue(
      new WorkoutEntryNotInSessionError()
    );
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'rate_workout', entry_id: ENTRY_ID, difficulty: 'just_right' },
      opts
    );
    expect(result).toContain(
      'This exercise entry is not part of a logged workout session'
    );
  });
});

describe('get_workout_coaching (manage action)', () => {
  beforeEach(() => {
    vi.mocked(getWorkoutCoachingSettings).mockResolvedValue({
      adaptive_suggestions: true,
      variation_suggestions: true,
    });
  });

  const baseSignal = {
    exercise_id: EXERCISE_ID,
    last_performed_date: '2026-09-24',
    days_since_last_performed: 2,
    last_difficulty: null,
    last_pain: null,
    too_easy_streak: 0,
    too_hard_streak: 0,
    pain_streak: 0,
    avg_rpe: null,
    avg_rir: null,
    sessions_in_variation_window: 1,
  };

  it('explains the adjustment for each exercise of a preset', async () => {
    vi.mocked(workoutPresetService.getWorkoutPresetById).mockResolvedValue({
      id: PRESET_ID,
      exercises: [
        { exercise_id: EXERCISE_ID, exercise_name: 'Bench Press' },
        {
          exercise_id: EXERCISE_ID_2,
          exercise_name: 'Cable Fly',
          exercise: { mechanic: 'isolation' },
        },
      ],
    } as never);
    vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
      adaptive_suggestions: true,
      signals: [
        { ...baseSignal, last_pain: 'exercise', pain_streak: 1 },
        {
          ...baseSignal,
          exercise_id: EXERCISE_ID_2,
          sessions_in_variation_window: 7,
        },
      ],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_coaching', preset_id: PRESET_ID },
      opts
    );
    expect(getWorkoutCoachingSignals).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      [EXERCISE_ID, EXERCISE_ID_2],
      null
    );
    expect(result).toBe(
      '### Adaptive coaching\n\n' +
        '- **Bench Press** (last done 2026-09-24): lighter (-10%): pain was reported in this exercise last time\n' +
        '- **Cable Fly** (last done 2026-09-24): done in most recent workouts; consider a variation (suggest_alternatives)\n\n' +
        'The user can decline any change in the app ("Use my usual").'
    );
  });

  it('leaves the variation hint out when it is turned off', async () => {
    vi.mocked(exerciseService.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Cable Fly',
    });
    vi.mocked(getWorkoutCoachingSettings).mockResolvedValue({
      adaptive_suggestions: true,
      variation_suggestions: false,
    });
    vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
      adaptive_suggestions: true,
      signals: [{ ...baseSignal, sessions_in_variation_window: 7 }],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_coaching', exercise_id: EXERCISE_ID },
      opts
    );
    expect(result).not.toContain('consider a variation');
    expect(result).toContain('no change: normal progression');
  });

  it('says when adaptive suggestions are off', async () => {
    vi.mocked(exerciseService.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Bench Press',
    });
    vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
      adaptive_suggestions: false,
      signals: [],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_coaching', exercise_id: EXERCISE_ID },
      opts
    );
    expect(result).toContain('Adaptive suggestions are turned off');
  });

  it('reports normal progression without recent history', async () => {
    vi.mocked(exerciseService.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Bench Press',
    });
    vi.mocked(getWorkoutCoachingSignals).mockResolvedValue({
      adaptive_suggestions: true,
      signals: [],
    });
    const result = await tools.sparky_manage_exercise.execute!(
      { action: 'get_workout_coaching', exercise_id: EXERCISE_ID },
      opts
    );
    expect(result).toContain(
      '- **Bench Press**: no recent history: normal progression'
    );
  });
});

describe('days sent under another name', () => {
  // Through the published schema, which drops fields it does not know.
  const manage = (args: Record<string, unknown>) =>
    tools.sparky_manage_exercise.execute!(
      manageExerciseInput.parse(args) as never,
      opts
    );
  const DAY = '2026-06-10';

  it('log_exercise takes date as entry_date', async () => {
    vi.mocked(exerciseService.createExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    await manage({
      action: 'log_exercise',
      exercise_id: EXERCISE_ID,
      duration_minutes: 30,
      date: DAY,
    });
    expect(exerciseService.createExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_date: DAY }),
      expect.anything()
    );
  });

  it.each([{ action: 'log_workout' }, {}])(
    'logs a workout on date (%o)',
    async (action) => {
      vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
        id: EXERCISE_ID,
        name: 'Bench Press',
      });
      await manage({
        ...action,
        exercises: [{ exercise_id: EXERCISE_ID, sets: [{ reps: 5 }] }],
        date: DAY,
      });
      expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
      expect(
        JSON.stringify(
          vi.mocked(exerciseService.createGroupedWorkoutSession).mock.calls
        )
      ).toContain(`"entry_date":"${DAY}"`);
    }
  );

  it('update_exercise_entry moves the entry to date', async () => {
    vi.mocked(exerciseService.updateExerciseEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    await manage({
      action: 'update_exercise_entry',
      entry_id: ENTRY_ID,
      date: DAY,
    });
    expect(exerciseService.updateExerciseEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      expect.objectContaining({ entry_date: DAY })
    );
  });

  it('refuses two different days', async () => {
    const result = await manage({
      action: 'log_exercise',
      exercise_id: EXERCISE_ID,
      duration_minutes: 30,
      date: DAY,
      start_date: '2026-06-12',
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain('entry_date');
    expect(exerciseService.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('still deletes by entry_id when a date comes along', async () => {
    vi.mocked(exerciseService.deleteExerciseEntry).mockResolvedValue({
      message: 'ok',
    } as never);
    await manage({
      action: 'delete_exercise_entry',
      entry_id: ENTRY_ID,
      date: DAY,
    });
    expect(exerciseService.deleteExerciseEntry).toHaveBeenCalled();
  });

  it('refuses date on a preset, as it does entry_date', async () => {
    const result = await manage({
      name: 'Leg Day',
      workout_format: 'amrap',
      time_cap_seconds: 600,
      exercises: [{ exercise_id: EXERCISE_ID }],
      date: DAY,
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('still searches without an action when a date comes along', async () => {
    const result = await manage({
      searchTerm: 'squat',
      date: DAY,
    });
    expect(result).not.toContain('do not say what to do');
  });
});
