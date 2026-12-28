import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error supertest has no bundled types in this project
import request from 'supertest';
import express from 'express';
import { getSleepNight } from '../services/sleepNightService.js';
import sleepRoutes from '../routes/sleepRoutes.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'user-1';
    req.originalUserId = 'carer-1';
    next();
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default:
    () =>
    (
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) =>
      next(),
}));
vi.mock('../services/measurementService.js', () => ({ default: {} }));
vi.mock('../services/sleepAnalyticsService.js', () => ({ default: {} }));
vi.mock('../services/sleepNightService.js', () => ({
  getSleepNight: vi.fn(),
}));

const app = express();
app.use('/api/sleep', sleepRoutes);
const ID = '414de773-e253-45ee-a266-2861d56dc74e';

describe('GET /api/sleep/:id/night', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the night for the signed-in person, acting as the carer', async () => {
    vi.mocked(getSleepNight).mockResolvedValue({
      entry_id: ID,
    } as Awaited<ReturnType<typeof getSleepNight>>);
    const res = await request(app).get(`/api/sleep/${ID}/night`);
    expect(res.statusCode).toBe(200);
    expect(res.body.entry_id).toBe(ID);
    expect(getSleepNight).toHaveBeenCalledWith('user-1', 'carer-1', ID);
  });

  it('is 404 for a night that is not there', async () => {
    vi.mocked(getSleepNight).mockResolvedValue(null);
    const res = await request(app).get(`/api/sleep/${ID}/night`);
    expect(res.statusCode).toBe(404);
  });

  it('refuses an id that is not a uuid', async () => {
    const res = await request(app).get('/api/sleep/nope/night');
    expect(res.statusCode).toBe(400);
    expect(getSleepNight).not.toHaveBeenCalled();
  });
});
