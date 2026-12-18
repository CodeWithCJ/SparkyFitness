import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';
import {
  SuggestedTargetsPresetNotFoundError,
  SuggestedTargetsPresetTooLargeError,
  getSuggestedSetTargets,
} from '../services/suggestedSetTargetsService.js';
import workoutPresetRoutes from '../routes/v2/workoutPresetRoutes.js';

vi.mock('../services/suggestedSetTargetsService.js', () => {
  class SuggestedTargetsPresetNotFoundError extends Error {
    constructor() {
      super('Workout preset not found.');
    }
  }
  class SuggestedTargetsPresetTooLargeError extends Error {}
  return {
    SuggestedTargetsPresetNotFoundError,
    SuggestedTargetsPresetTooLargeError,
    getSuggestedSetTargets: vi.fn(),
  };
});
const permissionCalls: string[] = [];
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default:
    (permission: string) =>
    (_req: Request, _res: Response, next: NextFunction) => {
      permissionCalls.push(permission);
      next();
    },
}));
const actor = { userId: 'owner-1', authenticatedUserId: 'owner-1' };
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = actor.userId;
    req.authenticatedUserId = actor.authenticatedUserId;
    next();
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const app = express();
app.use('/v2/workout-presets', workoutPresetRoutes);
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({ error: err.message });
});

const SESSION = '33333333-3333-4333-8333-333333333333';
const targets = {
  preset_id: 7,
  workout_format: 'standard',
  weight_unit: 'kg',
  settings: {
    source: 'defaults',
    planned_values_first: false,
    warmup_plate_rounding: 2.5,
    warmup_dumbbell_rounding: 1,
  },
  exercises: [
    {
      preset_exercise_id: 1,
      exercise_id: '11111111-1111-4111-8111-111111111111',
      progression: {
        status: 'PROGRESSION_WEIGHT_INCREASE',
        consecutive_failures: null,
      },
      adaptive: { kind: 'none', reason: null, load_factor: 1 },
      increment_kg: 2.5,
      deload_factor: null,
      sets: [
        {
          set_number: 1,
          set_type: 'normal',
          weight_kg: 42.5,
          weight: 42.5,
          reps: 15,
          duration: null,
          distance: null,
        },
      ],
    },
  ],
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  permissionCalls.length = 0;
  actor.userId = 'owner-1';
  actor.authenticatedUserId = 'owner-1';
  vi.mocked(getSuggestedSetTargets).mockResolvedValue(
    targets as unknown as Awaited<ReturnType<typeof getSuggestedSetTargets>>
  );
});

describe('GET /v2/workout-presets/:id/suggested-targets', () => {
  it('answers the targets for the active user under diary access', async () => {
    const res = await request(app).get(
      '/v2/workout-presets/7/suggested-targets'
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual(targets);
    expect(permissionCalls).toEqual(['diary']);
    expect(getSuggestedSetTargets).toHaveBeenCalledWith(
      'owner-1',
      'owner-1',
      7,
      null
    );
  });

  it('reads another account as the signed-in person and passes the workout to leave out', async () => {
    actor.userId = 'member-1';
    const res = await request(app).get(
      `/v2/workout-presets/7/suggested-targets?excludePresetEntryId=${SESSION}`
    );

    expect(res.status).toBe(200);
    expect(getSuggestedSetTargets).toHaveBeenCalledWith(
      'member-1',
      'owner-1',
      7,
      SESSION
    );
  });

  it.each(['0', 'abc', '1.5'])('refuses the preset id %s', async (id) => {
    const res = await request(app).get(
      `/v2/workout-presets/${id}/suggested-targets`
    );

    expect(res.status).toBe(400);
    expect(getSuggestedSetTargets).not.toHaveBeenCalled();
  });

  it('refuses an excludePresetEntryId that is not a uuid and unknown query keys', async () => {
    for (const query of ['excludePresetEntryId=abc', 'presetId=7']) {
      const res = await request(app).get(
        `/v2/workout-presets/7/suggested-targets?${query}`
      );
      expect(res.status).toBe(400);
    }
    expect(getSuggestedSetTargets).not.toHaveBeenCalled();
  });

  it('answers 404 for a preset the reader cannot see', async () => {
    vi.mocked(getSuggestedSetTargets).mockRejectedValue(
      new SuggestedTargetsPresetNotFoundError()
    );

    const res = await request(app).get(
      '/v2/workout-presets/7/suggested-targets'
    );

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Workout preset not found.' });
  });

  it('answers 400 for a preset too large to work out', async () => {
    vi.mocked(getSuggestedSetTargets).mockRejectedValue(
      new SuggestedTargetsPresetTooLargeError('Too many sets.')
    );

    const res = await request(app).get(
      '/v2/workout-presets/7/suggested-targets'
    );

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Too many sets.' });
  });

  it('answers 500 rather than an answer outside the contract', async () => {
    vi.mocked(getSuggestedSetTargets).mockResolvedValue({
      ...targets,
      weight_unit: 'stone',
    } as unknown as Awaited<ReturnType<typeof getSuggestedSetTargets>>);

    const res = await request(app).get(
      '/v2/workout-presets/7/suggested-targets'
    );

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal response validation failed' });
  });
});
