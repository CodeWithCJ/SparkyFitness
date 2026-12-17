import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import exerciseEquipmentLinkRoutes from '../routes/v2/exerciseEquipmentLinkRoutes.js';
import * as linkRepo from '../models/exerciseEquipmentLinkRepository.js';
import { ValidationError } from '../utils/errors.js';

vi.mock('../models/exerciseEquipmentLinkRepository.js', () => ({
  getExerciseEquipmentLinks: vi.fn(),
  setExerciseEquipmentLink: vi.fn(),
  deleteExerciseEquipmentLink: vi.fn(),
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

const BASE = '/api/v2/exercise-equipment-links';
const EXERCISE = '11111111-1111-4111-8111-111111111111';
const MACHINE = '22222222-2222-4222-8222-222222222222';

const app = express();
app.use(express.json());
app.use(BASE, exerciseEquipmentLinkRoutes);
app.use(errorHandler);

const delegateApp = express();
delegateApp.use(express.json());
delegateApp.use((req, _res, next) => {
  req.originalUserId = 'delegate-user-id';
  next();
});
delegateApp.use(BASE, exerciseEquipmentLinkRoutes);
delegateApp.use(errorHandler);

describe('Exercise equipment link routes (v2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('refuses someone acting for the owner', async () => {
    const res = await request(delegateApp).get(BASE);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/plates and bars/);
    expect(linkRepo.getExerciseEquipmentLinks).not.toHaveBeenCalled();
  });

  it('lists the links', async () => {
    const links = [
      { exercise_id: EXERCISE, bar_id: 'b1', gym_machine_id: null },
    ];
    vi.mocked(linkRepo.getExerciseEquipmentLinks).mockResolvedValue(links);
    const res = await request(app).get(BASE);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ links });
    expect(linkRepo.getExerciseEquipmentLinks).toHaveBeenCalledWith(
      'test-user-id',
      'test-user-id'
    );
  });

  it('links a bar or a machine', async () => {
    vi.mocked(linkRepo.setExerciseEquipmentLink).mockResolvedValue({
      exercise_id: EXERCISE,
      bar_id: 'b1',
      gym_machine_id: null,
    });
    let res = await request(app)
      .put(`${BASE}/${EXERCISE}`)
      .send({ bar_id: 'b1' });
    expect(res.status).toBe(200);
    expect(linkRepo.setExerciseEquipmentLink).toHaveBeenLastCalledWith(
      'test-user-id',
      EXERCISE,
      { bar_id: 'b1' },
      'test-user-id'
    );
    res = await request(app)
      .put(`${BASE}/${EXERCISE}`)
      .send({ gym_machine_id: MACHINE });
    expect(res.status).toBe(200);
    expect(linkRepo.setExerciseEquipmentLink).toHaveBeenLastCalledWith(
      'test-user-id',
      EXERCISE,
      { gym_machine_id: MACHINE },
      'test-user-id'
    );
  });

  it.each([
    ['both a bar and a machine', { bar_id: 'b1', gym_machine_id: MACHINE }],
    ['neither', {}],
    ['a machine id that is not a uuid', { gym_machine_id: 'leg-press' }],
    ['an empty bar id', { bar_id: '' }],
  ])('rejects %s', async (_label, body) => {
    const res = await request(app).put(`${BASE}/${EXERCISE}`).send(body);
    expect(res.status).toBe(400);
    expect(linkRepo.setExerciseEquipmentLink).not.toHaveBeenCalled();
  });

  it('answers 404 for an exercise that is not visible or not a uuid', async () => {
    vi.mocked(linkRepo.setExerciseEquipmentLink).mockResolvedValue(null);
    let res = await request(app)
      .put(`${BASE}/${EXERCISE}`)
      .send({ bar_id: 'b1' });
    expect(res.status).toBe(404);
    res = await request(app).put(`${BASE}/not-a-uuid`).send({ bar_id: 'b1' });
    expect(res.status).toBe(404);
  });

  it('answers 400 for a bar or machine that is not the person’s', async () => {
    vi.mocked(linkRepo.setExerciseEquipmentLink).mockRejectedValue(
      new ValidationError('That bar is not in your plate inventory')
    );
    const res = await request(app)
      .put(`${BASE}/${EXERCISE}`)
      .send({ bar_id: 'nope' });
    expect(res.status).toBe(400);
  });

  it('removes a link, and 404s when there was none', async () => {
    vi.mocked(linkRepo.deleteExerciseEquipmentLink).mockResolvedValueOnce(true);
    let res = await request(app).delete(`${BASE}/${EXERCISE}`);
    expect(res.status).toBe(200);
    vi.mocked(linkRepo.deleteExerciseEquipmentLink).mockResolvedValueOnce(
      false
    );
    res = await request(app).delete(`${BASE}/${EXERCISE}`);
    expect(res.status).toBe(404);
  });
});
