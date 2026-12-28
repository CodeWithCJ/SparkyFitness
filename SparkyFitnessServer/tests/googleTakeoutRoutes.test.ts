import { beforeEach, describe, it, expect, vi } from 'vitest';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
// @ts-expect-error TS(7016): supertest does not publish declarations in this workspace
import request from 'supertest';
import googleTakeoutRoutes, {
  GOOGLE_TAKEOUT_RATE_LIMIT_MAX,
  googleTakeoutRateLimiter,
} from '../routes/v2/googleTakeoutRoutes.js';
import {
  previewGoogleTakeout,
  executeGoogleTakeoutImport,
} from '../services/googleTakeoutIngestionService.js';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'test-user-123';
    req.authenticatedUserId = 'test-user-123';
    next();
  },
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn().mockResolvedValue(true),
}));

vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

vi.mock('../services/googleTakeoutIngestionService.js', () => ({
  previewGoogleTakeout: vi.fn().mockReturnValue({}),
  executeGoogleTakeoutImport: vi.fn().mockResolvedValue({}),
}));

describe('Google Takeout routes (/api/v2/google-takeout)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v2/google-takeout', googleTakeoutRoutes);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res
      .status(err.name === 'ValidationError' ? 400 : 500)
      .json({ error: err.message });
  });
  const files = [{ path: 'Takeout/Fit/2026-12-27.csv', content: 'a\n1' }];

  beforeEach(() => {
    googleTakeoutRateLimiter.reset();
    vi.clearAllMocks();
  });

  it('rejects an invalid preview body', async () => {
    const res = await request(app)
      .post('/api/v2/google-takeout/preview')
      .send({ files: [] });
    expect(res.status).toBe(400);
    expect(previewGoogleTakeout).not.toHaveBeenCalled();
  });

  it('rejects an invalid import body', async () => {
    const res = await request(app)
      .post('/api/v2/google-takeout/import')
      .send({ files, categories: [] });
    expect(res.status).toBe(400);
    expect(executeGoogleTakeoutImport).not.toHaveBeenCalled();
  });

  it('lets a 150-batch archive finish its preview and import in one window', async () => {
    const statuses = new Set<number>();
    for (let i = 0; i < 150; i++) {
      const res = await request(app)
        .post('/api/v2/google-takeout/preview')
        .send({ files });
      statuses.add(res.status);
    }
    for (let i = 0; i < 150; i++) {
      const res = await request(app)
        .post('/api/v2/google-takeout/import')
        .send({ files, categories: ['steps'] });
      statuses.add(res.status);
    }
    expect([...statuses]).toEqual([200]);
  });

  it('still limits a user who exceeds the window', async () => {
    for (let i = 0; i < GOOGLE_TAKEOUT_RATE_LIMIT_MAX; i++) {
      googleTakeoutRateLimiter.hit('test-user-123');
    }
    const res = await request(app)
      .post('/api/v2/google-takeout/preview')
      .send({ files });
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
