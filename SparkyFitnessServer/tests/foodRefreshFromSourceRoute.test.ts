import { vi, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supe... Remove this comment to see the full error message
import request from 'supertest';
import foodService from '../services/foodService.js';
import foodSourceSyncService from '../services/foodSourceSyncService.js';
import foodCrudRoutes from '../routes/foodCrudRoutes.js';

const authState = vi.hoisted(() => ({
  userId: 'user-123',
  authenticatedUserId: 'user-123',
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticate: (req: any, _res: any, next: any) => {
    req.userId = authState.userId;
    req.authenticatedUserId = authState.authenticatedUserId;
    next();
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: vi.fn(() => (_req: any, _res: any, next: any) => next()),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/foodService.js', () => ({
  default: { getFoodById: vi.fn() },
}));
vi.mock('../services/foodSourceSyncService.js', () => ({
  default: { refreshFoodFromSourceNow: vi.fn() },
}));

const app = express();
app.use(express.json());
app.use('/foods', foodCrudRoutes);

const ownFood = {
  id: 'food-1',
  name: 'Pecans, salted',
  user_id: 'user-123',
  provider_type: 'usda',
  provider_external_id: '2707523',
};

const synced = {
  outcome: 'updated' as const,
  reason: null,
  warnings: [],
  servings_updated: 4,
  servings_added: 1,
  diary_entries_updated: 0,
};

describe('POST /foods/:id/refresh-from-source', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.userId = 'user-123';
    authState.authenticatedUserId = 'user-123';
    vi.mocked(foodService.getFoodById).mockResolvedValue(ownFood);
    vi.mocked(foodSourceSyncService.refreshFoodFromSourceNow).mockResolvedValue(
      synced
    );
  });

  it('syncs the food now and reports what changed', async () => {
    const res = await request(app)
      .post('/foods/food-1/refresh-from-source')
      .send({ update_diary_entries: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(synced);
    expect(foodSourceSyncService.refreshFoodFromSourceNow).toHaveBeenCalledWith(
      'user-123',
      'food-1',
      { updateDiaryEntries: true, syncDiaryPhotos: false }
    );
  });

  it('leaves diary entries alone unless asked', async () => {
    await request(app).post('/foods/food-1/refresh-from-source');

    expect(foodSourceSyncService.refreshFoodFromSourceNow).toHaveBeenCalledWith(
      'user-123',
      'food-1',
      { updateDiaryEntries: false, syncDiaryPhotos: false }
    );
  });

  it('returns a skipped outcome with its reason', async () => {
    vi.mocked(foodSourceSyncService.refreshFoodFromSourceNow).mockResolvedValue(
      { ...synced, outcome: 'skipped', reason: 'no_active_provider' }
    );

    const res = await request(app).post('/foods/food-1/refresh-from-source');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      outcome: 'skipped',
      reason: 'no_active_provider',
    });
  });

  it('rejects invalid options', async () => {
    const res = await request(app)
      .post('/foods/food-1/refresh-from-source')
      .send({ update_diary_entries: 'yes' });

    expect(res.status).toBe(400);
    expect(
      foodSourceSyncService.refreshFoodFromSourceNow
    ).not.toHaveBeenCalled();
  });

  it('responds 404 when the food is invisible to the data context', async () => {
    vi.mocked(foodService.getFoodById).mockResolvedValue(null);

    const res = await request(app).post('/foods/food-1/refresh-from-source');

    expect(res.status).toBe(404);
    expect(
      foodSourceSyncService.refreshFoodFromSourceNow
    ).not.toHaveBeenCalled();
  });

  it('responds 403 when the food is owned by another user', async () => {
    vi.mocked(foodService.getFoodById).mockResolvedValue({
      ...ownFood,
      user_id: 'someone-else',
    });

    const res = await request(app).post('/foods/food-1/refresh-from-source');

    expect(res.status).toBe(403);
    expect(
      foodSourceSyncService.refreshFoodFromSourceNow
    ).not.toHaveBeenCalled();
  });

  it('rejects a switched-profile delegate before reading the food', async () => {
    authState.userId = 'owner-1';

    const res = await request(app).post('/foods/food-1/refresh-from-source');

    expect(res.status).toBe(403);
    expect(foodService.getFoodById).not.toHaveBeenCalled();
  });

  it('passes a timeout or rate limit through with its status', async () => {
    vi.mocked(
      foodSourceSyncService.refreshFoodFromSourceNow
    ).mockRejectedValueOnce(
      Object.assign(new Error('The source took too long to answer.'), {
        status: 504,
      })
    );

    const res = await request(app).post('/foods/food-1/refresh-from-source');

    expect(res.status).toBe(504);
    expect(res.body.error).toBe('The source took too long to answer.');
  });
});
