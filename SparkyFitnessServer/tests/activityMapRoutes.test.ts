import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import activityMapRoutes from '../routes/v2/activityMapRoutes.js';
import { getActivityMap } from '../services/activityMapService.js';

vi.mock('../services/activityMapService.js', () => ({
  getActivityMap: vi.fn(),
}));

let actingAs = 'owner-id';
const app = express();
app.use(
  (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'owner-id';
    req.authenticatedUserId = actingAs;
    req.originalUserId = actingAs;
    next();
  }
);
app.use('/api/v2/activity-map', activityMapRoutes);
app.use(errorHandler);

const page = { activities: [], next_cursor: null, pending_count: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  actingAs = 'owner-id';
  vi.mocked(getActivityMap).mockResolvedValue(page);
});

describe('activity map route', () => {
  it('returns the owner a page with their filters', async () => {
    const cursor = '2026-05-01_00000000-0000-4000-c000-0000000000e1';
    const res = await request(app).get('/api/v2/activity-map').query({
      from: '2026-01-01',
      to: '2026-12-31',
      sport: 'running',
      cursor,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(page);
    expect(getActivityMap).toHaveBeenCalledWith('owner-id', {
      from: '2026-01-01',
      to: '2026-12-31',
      sport: 'running',
      cursor,
    });
  });

  it('refuses someone acting for the owner, whatever they may see', async () => {
    actingAs = 'helper-id';
    const res = await request(app).get('/api/v2/activity-map');
    expect(res.status).toBe(403);
    expect(getActivityMap).not.toHaveBeenCalled();
  });

  it.each([
    { from: '2026-02-31' },
    { sport: 'chess' },
    { cursor: 'nonsense' },
    { cursor: '2026-13-01_00000000-0000-4000-c000-0000000000e1' },
    { cursor: '2026-05-01_not-an-id' },
  ])('refuses %o', async (query) => {
    const res = await request(app).get('/api/v2/activity-map').query(query);
    expect(res.status).toBe(400);
    expect(getActivityMap).not.toHaveBeenCalled();
  });
});
