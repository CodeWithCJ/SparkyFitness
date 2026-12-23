import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import foodEntryRoutes from '../routes/foodEntryRoutes.js';
import errorHandler from '../middleware/errorHandler.js';
import mealTypeRepository from '../models/mealType.js';
import foodRepository from '../models/foodRepository.js';
import { clearUserTdeeCache } from '../services/AdaptiveTdeeService.js';

vi.mock('../models/mealType.js');
vi.mock('../models/foodRepository.js');
vi.mock('../services/AdaptiveTdeeService.js', () => ({
  clearUserTdeeCache: vi.fn(),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'owner';
    next();
  },
}));

const app = express();
app.use(foodEntryRoutes);
app.use(errorHandler);

const breakfast = '601b65e1-b3f8-46a6-820f-bff70437d32b';
const deleted = '9bf1be75-afcb-4254-9f2f-799cb48ccad2';
const targetDate = '2026-06-10';
const copy = {
  sourceDate: '2026-06-09',
  sourceMealType: 'breakfast',
  targetDate,
  targetMealType: breakfast,
};

describe('same-diary meal copy validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      { id: breakfast, name: 'breakfast', user_id: null },
    ]);
    vi.mocked(foodRepository.getFoodEntriesByDateAndMealType).mockResolvedValue(
      []
    );
  });

  it.each([
    [
      '/copy',
      { ...copy, sourceMealType: deleted },
      'Invalid source meal type.',
    ],
    [
      '/copy',
      { ...copy, targetMealType: deleted },
      'Invalid target meal type.',
    ],
    [
      '/copy-yesterday',
      { targetDate, mealType: deleted },
      'Invalid source meal type.',
    ],
  ] as const)(
    'returns 400 for a stale category on %s (%s)',
    async (path, body, message) => {
      const response = await request(app).post(path).send(body);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe(message);
      expect(
        foodRepository.getFoodEntriesByDateAndMealType
      ).not.toHaveBeenCalled();
      expect(clearUserTdeeCache).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['/copy', { ...copy, sourceMealType: ['breakfast'] }],
    ['/copy', { ...copy, targetMealType: 42 }],
    ['/copy-yesterday', { targetDate, mealType: {} }],
    ['/copy-yesterday', { targetDate, mealType: '   ' }],
  ] as const)(
    'rejects malformed selectors before lookup on %s (%s)',
    async (path, body) => {
      await request(app).post(path).send(body).expect(400);
      expect(mealTypeRepository.getAllMealTypes).not.toHaveBeenCalled();
    }
  );

  it('still accepts names and IDs for an empty meal', async () => {
    await request(app).post('/copy').send(copy).expect(201, []);
    expect(foodRepository.getFoodEntriesByDateAndMealType).toHaveBeenCalledWith(
      'owner',
      copy.sourceDate,
      breakfast
    );
  });

  it('keeps a failed category lookup distinct from a missing category', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockRejectedValueOnce(
      new Error('Lookup failed')
    );
    await request(app).post('/copy').send(copy).expect(500);
  });
});
