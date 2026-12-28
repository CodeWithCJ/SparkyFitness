import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import movementGuideRoutes from '../routes/v2/movementGuideRoutes.js';
import * as repo from '../models/movementGuideRepository.js';

vi.mock('../models/movementGuideRepository.js', () => ({
  listMovementGuides: vi.fn(),
  saveMovementGuide: vi.fn(),
  deleteMovementGuide: vi.fn(),
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    next();
  },
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const EXERCISE = '3f8b6f0e-3b1a-4b53-9c59-0e8b7a1f2a11';
const BASE = '/api/v2/exercise-movement-guides';
const body = {
  exercise_id: EXERCISE,
  source: 'watch',
  view: 'wrist',
  guide: { kind: 'watch', version: 1, periodMs: 2400, reps: 10 },
};

function makeApp(delegate = false) {
  const app = express();
  app.use(express.json());
  if (delegate) {
    app.use((req, _res, next) => {
      req.originalUserId = 'delegate-user-id';
      next();
    });
  }
  app.use(BASE, movementGuideRoutes);
  app.use(errorHandler);
  return app;
}

describe('movement guide routes', () => {
  const app = makeApp();

  beforeEach(() => vi.clearAllMocks());

  it('saves a guide for the signed-in person', async () => {
    vi.mocked(repo.saveMovementGuide).mockResolvedValue({
      ...body,
      id: EXERCISE,
      reps_taught: 10,
      updated_at: new Date().toISOString(),
    } as Awaited<ReturnType<typeof repo.saveMovementGuide>>);
    const res = await request(app).put(BASE).send(body);
    expect(res.status).toBe(200);
    expect(repo.saveMovementGuide).toHaveBeenCalledWith(
      'test-user-id',
      body,
      'test-user-id'
    );
  });

  it('answers 404 for an exercise the person cannot see', async () => {
    vi.mocked(repo.saveMovementGuide).mockResolvedValue(null);
    expect((await request(app).put(BASE).send(body)).status).toBe(404);
  });

  it('refuses extra fields such as video frames', async () => {
    const res = await request(app)
      .put(BASE)
      .send({ ...body, guide: { ...body.guide, frames: [1, 2, 3] } });
    expect(res.status).toBe(400);
    expect(repo.saveMovementGuide).not.toHaveBeenCalled();
  });

  it('is closed to someone acting for the owner', async () => {
    const res = await request(makeApp(true)).get(BASE);
    expect(res.status).toBe(403);
    expect(repo.listMovementGuides).not.toHaveBeenCalled();
  });

  it('answers 404 for a guide that is not there', async () => {
    vi.mocked(repo.deleteMovementGuide).mockResolvedValue(false);
    expect((await request(app).delete(`${BASE}/${EXERCISE}`)).status).toBe(404);
    expect((await request(app).delete(`${BASE}/nope`)).status).toBe(404);
  });
});
