import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import foodEntryRoutes from '../routes/foodEntryRoutes.js';
import foodEntryService from '../services/foodEntryService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../services/foodEntryService.js');
vi.mock('../services/AdaptiveTdeeService.js', () => ({
  clearUserTdeeCache: vi.fn(),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () => (_req: unknown, _res: unknown, next: () => void) => next()
  ),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: vi.fn(
    (
      req: express.Request & { userId?: string; authenticatedUserId?: string },
      _res: express.Response,
      next: express.NextFunction
    ) => {
      req.userId = 'user-1';
      req.authenticatedUserId = 'user-1';
      next();
    }
  ),
}));

const app = express();
app.use(express.json());
app.use('/', foodEntryRoutes);
app.use(errorHandler);

const row = {
  date: '2026-07-21',
  meal_type: 'breakfast',
  food_name: 'Oatmeal',
  quantity: '200',
  unit: 'g',
};

describe('POST /import-from-csv row_indexes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodEntryService.importFoodDiaryEntriesInBulk).mockResolvedValue({
      message: 'ok',
      processed: [],
      errors: [],
      skipped: [],
    } as never);
  });

  it('passes distinct file positions to the service', async () => {
    const res = await request(app)
      .post('/import-from-csv')
      .send({ entries: [row, row], row_indexes: [5000, 5001] });

    expect(res.status).toBe(200);
    expect(foodEntryService.importFoodDiaryEntriesInBulk).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      [row, row],
      {},
      false,
      'per_portion',
      [5000, 5001]
    );
  });

  it.each([
    ['a repeated position', [0, 0]],
    ['too few positions', [0]],
    ['a negative position', [0, -1]],
    ['a fraction', [0, 1.5]],
  ])('refuses %s', async (_label, rowIndexes) => {
    const res = await request(app)
      .post('/import-from-csv')
      .send({ entries: [row, row], row_indexes: rowIndexes });

    expect(res.status).toBe(400);
    expect(
      foodEntryService.importFoodDiaryEntriesInBulk
    ).not.toHaveBeenCalled();
  });
});
