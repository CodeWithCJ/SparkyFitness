import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';
import { deriveExerciseModality } from '@workspace/shared';
import { addRunnerRoutine } from '../services/runnerRoutineService.js';
import runnerRoutineRoutes from '../routes/v2/runnerRoutineRoutes.js';

vi.mock('../services/runnerRoutineService.js', () => ({
  addRunnerRoutine: vi.fn(),
  listRunnerRoutines: vi.fn(),
  UnknownRunnerRoutineError: class extends Error {},
}));
vi.mock('../services/workoutProgramService.js', () => ({
  WorkoutProgramExercisesUnavailableError: class extends Error {},
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

let actorId = 'owner-1';
const app = express();
app.use(express.json());
app.use((req: Request, _res: Response, next: NextFunction) => {
  req.userId = 'owner-1';
  req.authenticatedUserId = actorId;
  next();
});
app.use('/v2/runner-routines', runnerRoutineRoutes);

const post = (body: unknown) =>
  request(app).post('/v2/runner-routines/after_run').send(body);

describe('POST /v2/runner-routines/:routineId', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    actorId = 'owner-1';
  });

  it('answers 201 when made and 200 when the person had it', async () => {
    vi.mocked(addRunnerRoutine).mockResolvedValueOnce({
      presetId: 1,
      created: true,
      addedExerciseCount: 4,
    });
    expect((await post({ name: 'After' })).status).toBe(201);
    vi.mocked(addRunnerRoutine).mockResolvedValueOnce({
      presetId: 1,
      created: false,
      addedExerciseCount: 0,
    });
    expect((await post({ name: 'After' })).status).toBe(200);
  });

  it('refuses a body with no name, and someone acting for the owner', async () => {
    expect((await post({})).status).toBe(400);
    actorId = 'delegate-1';
    expect((await post({ name: 'After' })).status).toBe(403);
    expect(addRunnerRoutine).not.toHaveBeenCalled();
  });
});

describe('side plank modality', () => {
  it('times "Side Bridge" as a hold', () => {
    expect(deriveExerciseModality('strength', 'body only', 'Side Bridge')).toBe(
      'duration'
    );
  });
});
