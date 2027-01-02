import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import exerciseRoutes from '../routes/exerciseRoutes.js';
import foodIntegrationRoutes from '../routes/foodIntegrationRoutes.js';
import exerciseService from '../services/exerciseService.js';
import foodService from '../services/foodService.js';
import { searchFatSecretByBarcode } from '../integrations/fatsecret/fatsecretService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'user-1';
    req.authenticatedUserId = 'user-1';
    next();
  },
  isAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/exerciseService.js', () => ({
  default: { getActivityDetailsByExerciseEntryIdAndProvider: vi.fn() },
}));
vi.mock('../services/foodService.js', () => ({
  default: { getFoodDataProviderDetails: vi.fn() },
}));
vi.mock('../integrations/fatsecret/fatsecretService.js', async (original) => ({
  ...(await original<
    typeof import('../integrations/fatsecret/fatsecretService.js')
  >()),
  searchFatSecretByBarcode: vi.fn(),
}));

const app = express();
app.use('/exercises', exerciseRoutes);
app.use('/foods', foodIntegrationRoutes);
app.use(errorHandler);

const entryId = '11111111-1111-4111-8111-111111111111';
const details = vi.mocked(
  exerciseService.getActivityDetailsByExerciseEntryIdAndProvider
);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /exercises/garmin-activity-details/:exerciseEntryId', () => {
  it('returns the stored Garmin details of the entry', async () => {
    const stored = { activity: { id: 1 }, workout: null };
    details.mockResolvedValue(stored);
    const res = await request(app).get(
      `/exercises/garmin-activity-details/${entryId}`
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual(stored);
    expect(details).toHaveBeenCalledWith('user-1', entryId, 'garmin');
  });

  it('answers 404 when the entry has no Garmin details', async () => {
    details.mockResolvedValue(null);
    const res = await request(app).get(
      `/exercises/garmin-activity-details/${entryId}`
    );
    expect(res.status).toBe(404);
  });
});

describe('GET /foods/fatsecret/barcode/:barcode', () => {
  beforeEach(() => {
    vi.mocked(foodService.getFoodDataProviderDetails).mockResolvedValue({
      provider_type: 'fatsecret',
      app_id: 'id',
      app_key: 'key',
    } as never);
  });

  it('looks the barcode up with the stored credentials', async () => {
    const found = { food: { food_id: '1' } };
    vi.mocked(searchFatSecretByBarcode).mockResolvedValue(found as never);
    const res = await request(app)
      .get('/foods/fatsecret/barcode/0123456789012')
      .set('x-provider-id', 'provider-1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(found);
    expect(searchFatSecretByBarcode).toHaveBeenCalledWith(
      '0123456789012',
      'id',
      'key'
    );
  });

  it('answers 404 for an unknown barcode', async () => {
    vi.mocked(searchFatSecretByBarcode).mockResolvedValue(null as never);
    const res = await request(app)
      .get('/foods/fatsecret/barcode/0123456789012')
      .set('x-provider-id', 'provider-1');
    expect(res.status).toBe(404);
  });
});
