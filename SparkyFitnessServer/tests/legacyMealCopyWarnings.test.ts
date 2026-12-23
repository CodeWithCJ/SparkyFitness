import express from 'express';
// @ts-expect-error No types for supertest in this package
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../services/foodEntryService.js', () => ({
  default: {
    copyFoodEntries: async () => [],
    copyFoodEntriesFromYesterday: async () => [],
    copyAllFoodEntries: async () => [],
    copyAllFoodEntriesFromYesterday: async () => [],
  },
}));
vi.mock('../services/AdaptiveTdeeService.js', () => ({
  clearUserTdeeCache: vi.fn(),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => (req.headers.authorization ? next() : res.sendStatus(401)),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default:
    () =>
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) =>
      req.headers.authorization === 'blocked' ? res.sendStatus(403) : next(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it.each(['WARN', 'ERROR'])(
  'limits successful legacy copy warnings independently at %s',
  async (level) => {
    vi.resetModules();
    vi.stubEnv('SPARKY_FITNESS_LOG_LEVEL', level);
    const app = express();
    app.use((await import('../routes/foodEntryRoutes.js')).default);
    vi.useFakeTimers({ toFake: ['Date'] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const body = {
      sourceDate: '2026-12-20',
      targetDate: '2026-12-21',
      mealType: 'private',
      sourceMealType: 'private',
      targetMealType: 'private',
    };
    const post = (path: string) =>
      request(app)
        .post(path)
        .set('Authorization', 'private token')
        .send(body)
        .expect(201);
    await request(app).post('/copy').send(body).expect(401);
    await request(app)
      .post('/copy')
      .set('Authorization', 'blocked')
      .send(body)
      .expect(403);
    await request(app)
      .post('/copy')
      .set('Authorization', 'private')
      .send({})
      .expect(400);
    expect(warn).not.toHaveBeenCalled();
    const routes = [
      '/copy',
      '/copy-all',
      '/copy-yesterday',
      '/copy-all-yesterday',
    ];
    for (const route of routes) await post(route);
    vi.setSystemTime(Date.now() + 3599999);
    for (const route of routes) await post(route);
    expect(warn).toHaveBeenCalledTimes(level === 'WARN' ? 4 : 0);
    vi.setSystemTime(Date.now() + 1);
    await post('/copy');
    expect(warn).toHaveBeenCalledTimes(level === 'WARN' ? 5 : 0);
    if (level === 'WARN') {
      for (const route of routes)
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `POST /api/food-entries${route}. Upgrade the client to use POST /api/v2/meal-copies.`
          )
        );
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private|2026-12-20/);
    }
  }
);
