import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import errorHandler from '../middleware/errorHandler.js';
import gymRoutes from '../routes/v2/gymRoutes.js';
import * as gymRepo from '../models/gymRepository.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';

vi.mock('../models/gymRepository.js', () => ({
  getGyms: vi.fn(),
  createGym: vi.fn(),
  updateGym: vi.fn(),
  deleteGym: vi.fn(),
  GymLimitError: class GymLimitError extends Error {},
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
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        _req: express.Request,
        _res: express.Response,
        next: express.NextFunction
      ) =>
        next()
  ),
}));
vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const app = express();
app.use(express.json());
app.use('/api/v2/gyms', gymRoutes);
app.use(errorHandler);

const GYM_ID = uuidv4();
// Recorded on import, before beforeEach clears the mocks.
const permissionGuardCalls = vi
  .mocked(checkPermissionMiddleware)
  .mock.calls.slice();

type Gym = Awaited<ReturnType<typeof gymRepo.createGym>>;

describe('Gym routes (v2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is guarded by the diary permission, like machines', () => {
    expect(permissionGuardCalls).toContainEqual(['diary']);
  });

  it('adds a gym with nothing in it', async () => {
    vi.mocked(gymRepo.createGym).mockResolvedValue({ id: GYM_ID } as Gym);
    const res = await request(app)
      .post('/api/v2/gyms')
      .send({ name: ' Hotel ' });
    expect(res.statusCode).toBe(201);
    expect(gymRepo.createGym).toHaveBeenCalledWith(
      'test-user-id',
      { name: 'Hotel', equipment: [], features: [] },
      'test-user-id'
    );
  });

  it('rejects a blank name and equipment it does not know', async () => {
    const blank = await request(app).post('/api/v2/gyms').send({ name: ' ' });
    expect(blank.statusCode).toBe(400);
    const odd = await request(app)
      .post('/api/v2/gyms')
      .send({ name: 'Home', equipment: ['trampoline'] });
    expect(odd.statusCode).toBe(400);
    expect(gymRepo.createGym).not.toHaveBeenCalled();
  });

  it('says when the limit is reached', async () => {
    vi.mocked(gymRepo.createGym).mockRejectedValue(new gymRepo.GymLimitError());
    const res = await request(app).post('/api/v2/gyms').send({ name: 'Home' });
    expect(res.statusCode).toBe(400);
  });

  it('answers 404 for a gym that is not there', async () => {
    vi.mocked(gymRepo.updateGym).mockResolvedValue(null);
    vi.mocked(gymRepo.deleteGym).mockResolvedValue(false);
    const update = await request(app)
      .put(`/api/v2/gyms/${GYM_ID}`)
      .send({ name: 'Work' });
    expect(update.statusCode).toBe(404);
    const remove = await request(app).delete('/api/v2/gyms/not-an-id');
    expect(remove.statusCode).toBe(404);
    expect(gymRepo.deleteGym).not.toHaveBeenCalled();
  });
});
