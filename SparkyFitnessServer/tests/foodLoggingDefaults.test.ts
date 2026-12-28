import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FOOD_QUANTITY_MODES,
  NUTRIENT_DISPLAY_MODES,
  caloriesFromMacros,
  userPreferencesMutatorSchema,
} from '@workspace/shared';
import errorHandler from '../middleware/errorHandler.js';
import foodEntryRoutes from '../routes/foodEntryRoutes.js';
import foodEntryService from '../services/foodEntryService.js';

vi.mock('../services/foodEntryService.js');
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
    req.userId = 'diary-owner';
    next();
  },
}));

const app = express();
app.use('/food-entries', foodEntryRoutes);
app.use(errorHandler);

const FOOD_ID = '44444444-4444-4444-8444-444444444444';

describe('caloriesFromMacros (#2365)', () => {
  it('works out 4 kcal per gram of protein and carbs and 9 per gram of fat', () => {
    expect(caloriesFromMacros({ protein: 10, carbs: 20, fat: 5 })).toBe(
      10 * 4 + 20 * 4 + 5 * 9
    );
  });

  it('adds 7 kcal per gram of alcohol', () => {
    expect(
      caloriesFromMacros({ protein: 0, carbs: 0, fat: 0, alcohol: 10 })
    ).toBe(70);
  });

  it('counts a missing macro as 0 when another has a value', () => {
    expect(caloriesFromMacros({ fat: 10 })).toBe(90);
    expect(caloriesFromMacros({ protein: null, carbs: 5 })).toBe(20);
  });

  it('returns null when no macro has a value, so a blank form is not set to 0', () => {
    expect(caloriesFromMacros({})).toBeNull();
    expect(caloriesFromMacros({ protein: null, carbs: undefined })).toBeNull();
  });

  it('ignores negative and non-numeric values', () => {
    expect(caloriesFromMacros({ protein: -5, carbs: Number.NaN, fat: 2 })).toBe(
      18
    );
  });
});

describe('food logging preferences schema', () => {
  it.each(FOOD_QUANTITY_MODES)('accepts the quantity mode %s', (mode) => {
    expect(
      userPreferencesMutatorSchema.shape.default_food_quantity_mode.safeParse(
        mode
      ).success
    ).toBe(true);
  });

  it.each(NUTRIENT_DISPLAY_MODES)('accepts the nutrient display %s', (mode) => {
    expect(
      userPreferencesMutatorSchema.shape.nutrient_display_mode.safeParse(mode)
        .success
    ).toBe(true);
  });

  it('refuses an unknown quantity mode or display', () => {
    const { shape } = userPreferencesMutatorSchema;
    expect(shape.default_food_quantity_mode.safeParse('half').success).toBe(
      false
    );
    expect(shape.nutrient_display_mode.safeParse('all').success).toBe(false);
  });
});

describe('GET /food-entries/last-portion/:foodId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers with the amount and unit last logged for the food', async () => {
    vi.mocked(foodEntryService.getLastLoggedPortion).mockResolvedValue({
      quantity: 34,
      unit: 'g',
      variant_id: 'variant-1',
    });

    const response = await request(app).get(
      `/food-entries/last-portion/${FOOD_ID}`
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      quantity: 34,
      unit: 'g',
      variant_id: 'variant-1',
    });
    expect(foodEntryService.getLastLoggedPortion).toHaveBeenCalledWith(
      'diary-owner',
      FOOD_ID
    );
  });

  it('answers null for a food that was never logged on its own', async () => {
    vi.mocked(foodEntryService.getLastLoggedPortion).mockResolvedValue(null);

    const response = await request(app).get(
      `/food-entries/last-portion/${FOOD_ID}`
    );

    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
  });

  it('refuses a food id that is not a UUID', async () => {
    const response = await request(app).get('/food-entries/last-portion/abc');

    expect(response.status).toBe(400);
    expect(foodEntryService.getLastLoggedPortion).not.toHaveBeenCalled();
  });
});
