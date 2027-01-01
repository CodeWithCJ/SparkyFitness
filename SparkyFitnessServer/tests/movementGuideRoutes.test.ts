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

  it('saves a camera guide with form reference and rejects invalid form', async () => {
    const cameraBody = {
      exercise_id: EXERCISE,
      source: 'camera' as const,
      view: 'side' as const,
      guide: {
        kind: 'camera' as const,
        version: 1 as const,
        joint: 'knee' as const,
        sideRule: 'together' as const,
        startsAt: 'straight' as const,
        minSwing: 30,
        view: 'side' as const,
        range: { low: 85, high: 175 },
        repMs: 2500,
        reps: 5,
        form: {
          version: 1 as const,
          reps: 5,
          timing: { lowerMs: 1200, liftMs: 1100 },
          checks: {
            depth: { usual: 0.58, spread: 0.03 },
            lean: { usual: 35, spread: 3 },
          },
        },
      },
    };
    vi.mocked(repo.saveMovementGuide).mockResolvedValue({
      ...cameraBody,
      id: EXERCISE,
      reps_taught: 5,
      updated_at: new Date().toISOString(),
    } as Awaited<ReturnType<typeof repo.saveMovementGuide>>);

    const ok = await request(app).put(BASE).send(cameraBody);
    expect(ok.status).toBe(200);

    const bad = await request(app)
      .put(BASE)
      .send({
        ...cameraBody,
        guide: {
          ...cameraBody.guide,
          form: { ...cameraBody.guide.form, unknownKey: true },
        },
      });
    expect(bad.status).toBe(400);

    const badDepth = await request(app)
      .put(BASE)
      .send({
        ...cameraBody,
        guide: {
          ...cameraBody.guide,
          form: {
            ...cameraBody.guide.form,
            checks: { depth: { usual: 45, spread: 0.03 } },
          },
        },
      });
    expect(badDepth.status).toBe(400);

    const badLean = await request(app)
      .put(BASE)
      .send({
        ...cameraBody,
        guide: {
          ...cameraBody.guide,
          form: {
            ...cameraBody.guide.form,
            checks: { lean: { usual: 250, spread: 3 } },
          },
        },
      });
    expect(badLean.status).toBe(400);
    expect(repo.saveMovementGuide).toHaveBeenCalledTimes(1);
  });
});
