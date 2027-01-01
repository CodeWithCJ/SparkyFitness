import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import {
  FORM_CHECK_DETAIL_TYPE,
  FORM_CHECK_PROVIDER_NAME,
  buildCameraGuide,
  mergeCameraGuides,
  type CameraGuide,
  type PoseFrame,
} from '@workspace/shared';
import exerciseService from '../services/exerciseService.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import exerciseRepository from '../models/exerciseRepository.js';
import exerciseDb from '../models/exercise.js';
import * as historyService from '../services/exerciseEntryHistoryService.js';

const { mockClient } = vi.hoisted(() => ({
  mockClient: {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  } as unknown as PoolClient,
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => mockClient),
  getPool: vi.fn(() => ({ query: vi.fn() })),
  getSystemPool: vi.fn(() => ({ query: vi.fn() })),
}));

vi.mock('../models/exerciseRepository.js', () => ({
  default: {
    getExerciseById: vi.fn(),
  },
}));

vi.mock('../models/exercise.js', () => ({
  default: {
    getExerciseById: vi.fn(),
  },
}));

vi.mock('../models/exercisePresetEntryRepository.js', () => ({
  default: {
    createExercisePresetEntryWithClient: vi.fn(),
    getExercisePresetEntryById: vi.fn(),
    updateExercisePresetEntryWithClient: vi.fn(),
  },
}));

vi.mock('../models/exerciseEntry.js', () => ({
  default: {
    _createExerciseEntryWithClient: vi.fn(),
    createExerciseEntrySetsWithClient: vi.fn(),
    _reconcileExerciseEntrySetsWithClient: vi.fn(),
    _updateExerciseEntryWithClient: vi.fn(),
    _deleteExerciseEntryWithClient: vi.fn(),
    deleteExerciseEntriesByPresetEntryIdWithClient: vi.fn(),
    updateExerciseEntriesDateByPresetEntryIdWithClient: vi.fn(),
  },
}));

vi.mock('../models/activityDetailsRepository.js', () => ({
  default: {
    _createActivityDetailWithClient: vi.fn(),
    _deleteActivityDetailsByEntryIdAndProviderWithClient: vi.fn(),
    getActivityDetailsByEntryOrPresetId: vi.fn(),
  },
}));

vi.mock('../services/exerciseEntryHistoryService.js', () => ({
  getGroupedExerciseSessionById: vi.fn(),
  getGroupedExerciseSessionByIdWithClient: vi.fn(),
  getActivitySportsByEntryId: vi.fn().mockResolvedValue(new Map()),
}));

vi.mock('../services/exerciseCalorieLinkService.js', () => ({
  captureSessionCalorieLinkWithClient: vi.fn().mockResolvedValue(null),
  clearCalorieLinksForPresetEntryWithClient: vi.fn(),
  restoreSessionCalorieLinkWithClient: vi.fn(),
}));

vi.mock('../services/CalorieCalculationService.js', () => ({
  default: {
    prepareEstimator: vi.fn(),
    estimateCaloriesBurnedPerHour: vi.fn().mockResolvedValue(300),
    calculateCaloriesBurned: vi.fn().mockResolvedValue(100),
  },
}));

vi.mock('../services/webhookService.js', () => ({
  emitWebhookEvent: vi.fn(),
  isUserInitiatedWebhookSource: vi.fn().mockReturnValue(false),
  resolveWebhookInterface: vi.fn().mockReturnValue('api'),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PRESET_ENTRY_ID = '22222222-2222-4222-8222-222222222222';
const ENTRY_ID = '33333333-3333-4333-8333-333333333333';
const EXERCISE_ID = '44444444-4444-4444-8444-444444444444';

describe('form_check activity_details in exerciseService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(exerciseRepository.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Barbell Squat',
      category: 'strength',
      calories_per_hour: 300,
    } as never);
    vi.mocked(exerciseDb.getExerciseById).mockResolvedValue({
      id: EXERCISE_ID,
      name: 'Barbell Squat',
      category: 'strength',
      calories_per_hour: 300,
    } as never);
    vi.mocked(
      exercisePresetEntryRepository.createExercisePresetEntryWithClient
    ).mockResolvedValue({
      id: PRESET_ENTRY_ID,
      revision: 1,
      entry_date: '2026-12-31',
      source: 'manual',
    } as never);
    vi.mocked(
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient
    ).mockResolvedValue({
      id: PRESET_ENTRY_ID,
      revision: 2,
      entry_date: '2026-12-31',
      source: 'manual',
    } as never);
    vi.mocked(exerciseEntryDb._createExerciseEntryWithClient).mockResolvedValue(
      {
        entry: { id: ENTRY_ID },
      } as never
    );
    vi.mocked(
      historyService.getGroupedExerciseSessionByIdWithClient
    ).mockResolvedValue({
      id: PRESET_ENTRY_ID,
      entry_date: '2026-12-31',
      source: 'manual',
      exercises: [
        {
          id: ENTRY_ID,
          exercise_id: EXERCISE_ID,
          sets: [
            { id: 101, set_number: 1 },
            { id: 102, set_number: 2 },
          ],
        },
      ],
    } as never);
  });

  const validFormPayload = {
    version: 1,
    exercises: [
      {
        exercise_entry_id: ENTRY_ID,
        exercise: 'squat',
        view: 'side',
        sets: [
          {
            set_id: null,
            set_number: 1,
            reference: 'none',
            reps: [
              {
                lower_ms: 1000,
                lift_ms: 900,
                depth: 0.6,
                speed_vs_first: 1,
                off: [],
              },
            ],
            cues: [],
          },
          {
            set_id: null,
            set_number: 2,
            reference: 'first_reps',
            reps: [],
            cues: [],
          },
        ],
      },
    ],
  };

  it('fills set_id on create and rejects malformed form_check with 400', async () => {
    await exerciseService.createGroupedWorkoutSession(USER_ID, USER_ID, {
      name: 'Leg Day',
      entry_date: '2026-12-31',
      exercises: [
        {
          id: ENTRY_ID,
          exercise_id: EXERCISE_ID,
          sets: [
            { set_number: 1, reps: 5, weight: 60 },
            { set_number: 2, reps: 5, weight: 60 },
          ],
        },
      ],
      activity_details: [
        {
          provider_name: FORM_CHECK_PROVIDER_NAME,
          detail_type: FORM_CHECK_DETAIL_TYPE,
          detail_data: validFormPayload,
        },
      ],
    });

    const createdCall = vi.mocked(
      activityDetailsRepository._createActivityDetailWithClient
    ).mock.calls[0]?.[1];
    expect(createdCall?.detail_type).toBe(FORM_CHECK_DETAIL_TYPE);
    expect(createdCall?.detail_data).toMatchObject({
      version: 1,
      exercises: [
        {
          exercise_entry_id: ENTRY_ID,
          sets: [
            { set_id: 101, set_number: 1 },
            { set_id: 102, set_number: 2 },
          ],
        },
      ],
    });

    await expect(
      exerciseService.createGroupedWorkoutSession(USER_ID, USER_ID, {
        name: 'Bad Form',
        entry_date: '2026-12-31',
        exercises: [
          {
            id: ENTRY_ID,
            exercise_id: EXERCISE_ID,
            sets: [{ set_number: 1, reps: 5, weight: 60 }],
          },
        ],
        activity_details: [
          {
            provider_name: FORM_CHECK_PROVIDER_NAME,
            detail_type: FORM_CHECK_DETAIL_TYPE,
            detail_data: { version: 1, bad: true },
          },
        ],
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('fills set_id on update and leaves wod_score or form_check untouched when omitted', async () => {
    vi.mocked(historyService.getGroupedExerciseSessionById).mockResolvedValue({
      id: PRESET_ENTRY_ID,
      user_id: USER_ID,
      entry_date: '2026-12-31',
      source: 'manual',
      exercises: [
        {
          id: ENTRY_ID,
          exercise_id: EXERCISE_ID,
          sets: [
            { id: 101, set_number: 1 },
            { id: 102, set_number: 2 },
          ],
        },
      ],
    } as never);

    // Update sending only form_check must not delete wod_score.
    await exerciseService.updateGroupedWorkoutSession(
      USER_ID,
      USER_ID,
      PRESET_ENTRY_ID,
      {
        activity_details: [
          {
            provider_name: FORM_CHECK_PROVIDER_NAME,
            detail_type: FORM_CHECK_DETAIL_TYPE,
            detail_data: validFormPayload,
          },
        ],
      }
    );

    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledTimes(1);
    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledWith(
      mockClient,
      USER_ID,
      PRESET_ENTRY_ID,
      FORM_CHECK_PROVIDER_NAME,
      FORM_CHECK_DETAIL_TYPE
    );

    vi.clearAllMocks();
    vi.mocked(historyService.getGroupedExerciseSessionById).mockResolvedValue({
      id: PRESET_ENTRY_ID,
      user_id: USER_ID,
      entry_date: '2026-12-31',
      source: 'manual',
      exercises: [],
    } as never);
    vi.mocked(
      exercisePresetEntryRepository.updateExercisePresetEntryWithClient
    ).mockResolvedValue({ id: PRESET_ENTRY_ID, revision: 3 } as never);

    // Update sending only wod_score must not delete form_check.
    await exerciseService.updateGroupedWorkoutSession(
      USER_ID,
      USER_ID,
      PRESET_ENTRY_ID,
      {
        activity_details: [
          {
            provider_name: 'SparkyFitness',
            detail_type: 'wod_score',
            detail_data: { rounds: 3 },
          },
        ],
      }
    );
    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledTimes(1);
    expect(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).toHaveBeenCalledWith(
      mockClient,
      USER_ID,
      PRESET_ENTRY_ID,
      'SparkyFitness',
      'wod_score'
    );
  });
});

describe('guide form merging', () => {
  it('combines two guides of the same view and flags depth differences > 15%', () => {
    const g1: CameraGuide = {
      kind: 'camera',
      version: 1,
      joint: 'knee',
      sideRule: 'together',
      startsAt: 'straight',
      minSwing: 30,
      view: 'side',
      range: { low: 85, high: 175 },
      repMs: 2400,
      reps: 5,
      form: {
        version: 1,
        reps: 5,
        timing: { lowerMs: 1200, liftMs: 1100 },
        checks: { depth: { usual: 0.6, spread: 0.02 } },
      },
    };
    const g2: CameraGuide = {
      ...g1,
      reps: 5,
      form: {
        version: 1,
        reps: 5,
        timing: null, // slow motion
        checks: { depth: { usual: 0.4, spread: 0.02 } },
      },
    };

    const merged = mergeCameraGuides(g1, g2);
    expect(merged.depthDiffers).toBe(true);
    expect(merged.guide.reps).toBe(10);
    expect(merged.guide.form?.timing).toEqual({ lowerMs: 1200, liftMs: 1100 });
    expect(merged.guide.form?.checks.depth?.usual).toBeCloseTo(0.5, 2);
    expect(merged.guide.form?.checks.depth?.spread).toBeGreaterThanOrEqual(0.1);
  });

  it('omits form from buildCameraGuide for unsupported exercises', () => {
    const frames: PoseFrame[] = [];
    const built = buildCameraGuide(frames, [], {
      joint: 'elbow',
      sideRule: 'eachSide',
      startsAt: 'straight',
      minSwing: 30,
      view: 'front',
      formExercise: null,
    });
    expect(built.ok).toBe(false);
  });

  it('clears form_check with exercises: [] without deleting wod_score on update', async () => {
    vi.mocked(
      activityDetailsRepository._createActivityDetailWithClient
    ).mockClear();
    vi.mocked(
      activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
    ).mockClear();

    await exerciseService.updateGroupedWorkoutSession(
      USER_ID,
      USER_ID,
      PRESET_ENTRY_ID,
      {
        activity_details: [
          {
            provider_name: FORM_CHECK_PROVIDER_NAME,
            detail_type: FORM_CHECK_DETAIL_TYPE,
            detail_data: { version: 1, exercises: [] },
          },
        ],
      }
    );

    const deletedProviders = vi
      .mocked(
        activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient
      )
      .mock.calls.map((c) => c[3]);
    expect(deletedProviders).toEqual([FORM_CHECK_PROVIDER_NAME]);
    const created = vi
      .mocked(activityDetailsRepository._createActivityDetailWithClient)
      .mock.calls.map((c) => c[1]?.detail_type);
    expect(created).toEqual([FORM_CHECK_DETAIL_TYPE]);
  });
});

describe('updateExerciseEntry form_check preflight', () => {
  it('rejects a new form_check with null data before any write', async () => {
    await expect(
      exerciseService.updateExerciseEntry('user', 'user', 'entry', {
        activity_details: [
          {
            provider_name: FORM_CHECK_PROVIDER_NAME,
            detail_type: FORM_CHECK_DETAIL_TYPE,
            detail_data: null,
          },
        ],
      })
    ).rejects.toThrow('Invalid form_check');
  });
});
