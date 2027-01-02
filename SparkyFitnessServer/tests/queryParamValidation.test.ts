import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import exerciseRoutes from '../routes/exerciseRoutes.js';
import exerciseStatsRoutes from '../routes/exerciseStatsRoutes.js';
import mealRoutes from '../routes/mealRoutes.js';
import measurementRoutes from '../routes/measurementRoutes.js';
import workoutPresetRoutes from '../routes/workoutPresetRoutes.js';
import exerciseService from '../services/exerciseService.js';
import errorHandler from '../middleware/errorHandler.js';
import { listQueryParam, textQueryParam } from '../utils/queryParams.js';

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
  default: {
    getExercisesWithPagination: vi.fn(),
    searchExercises: vi.fn(),
  },
}));
vi.mock('../services/exerciseStatsService.js', () => ({ default: {} }));
vi.mock('../services/mealService.js', () => ({ default: {} }));
vi.mock('../services/measurementService.js', () => ({ default: {} }));
vi.mock('../services/workoutPresetService.js', () => ({ default: {} }));

const app = express();
app.use(express.json());
app.use('/exercises', exerciseRoutes);
app.use('/exercise-stats', exerciseStatsRoutes);
app.use('/meals', mealRoutes);
app.use('/measurements', measurementRoutes);
app.use('/workout-presets', workoutPresetRoutes);
app.use(errorHandler);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('repeated query parameters', () => {
  it.each([
    ['/exercises', 'searchTerm'],
    ['/exercises', 'equipmentFilter'],
    ['/exercises', 'muscleGroupFilter'],
    ['/exercises/search', 'searchTerm'],
    ['/exercises/search', 'equipmentFilter'],
    ['/exercises/search', 'muscleGroupFilter'],
    ['/meals', 'search'],
    ['/meals/search', 'searchTerm'],
    ['/workout-presets/search', 'searchTerm'],
    ['/measurements/custom-entries', 'orderBy'],
  ])('GET %s refuses a repeated %s', async (path, name) => {
    const res = await request(app).get(`${path}?${name}=a&${name}=b`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(`${name} must be a single text value.`);
  });

  it('still passes single values and comma-separated filters on', async () => {
    vi.mocked(exerciseService.searchExercises).mockResolvedValue([] as never);
    const res = await request(app).get(
      '/exercises/search?searchTerm=row&equipmentFilter=barbell,cable'
    );
    expect(res.status).toBe(200);
    expect(exerciseService.searchExercises).toHaveBeenCalledWith(
      'user-1',
      'row',
      'user-1',
      ['barbell', 'cable'],
      []
    );
  });
});

describe('query parameter helpers', () => {
  it('keeps absent and empty values apart from invalid ones', () => {
    expect(textQueryParam({}, 'q')).toBeUndefined();
    expect(textQueryParam({ q: '' }, 'q')).toBe('');
    expect(listQueryParam({}, 'q')).toEqual([]);
    expect(listQueryParam({ q: '' }, 'q')).toEqual([]);
    expect(() => textQueryParam({ q: { x: 'a' } }, 'q')).toThrow(
      'q must be a single text value.'
    );
  });
});

describe('exercise stats input', () => {
  it.each([
    ['/exercise-stats/summary?interval=bogus', 'interval'],
    ['/exercise-stats/query?sortBy=bogus', 'sortBy'],
  ])('GET %s answers 400 with a readable message', async (path, field) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(400);
    expect(res.body.error.startsWith(`${field}: `)).toBe(true);
  });

  it('POST /exercise-stats/query answers 400 for an invalid body', async () => {
    const res = await request(app)
      .post('/exercise-stats/query')
      .send({ sortBy: 'bogus' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/^sortBy: /);
  });
});
