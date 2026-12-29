import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';

// A plain list: the router asks once, on import, and mocks are cleared per test.
const permissions = vi.hoisted((): string[] => []);

vi.mock('../services/bodyCompositionImportService.js', () => ({
  importBodyComposition: vi.fn().mockResolvedValue({ saved: [], kept: [] }),
}));
vi.mock('../services/AdaptiveTdeeService.js', () => ({
  clearUserTdeeCache: vi.fn(),
}));
vi.mock('../services/bodyCompositionScanService.js', () => ({
  scanBodyCompositionSheet: vi.fn(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: vi.fn().mockResolvedValue(false),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'owner';
    req.originalUserId = 'helper';
    next();
  },
}));
vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: (name: string) => {
    permissions.push(name);
    return (
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) => next();
  },
}));

import routes from '../routes/v2/bodyCompositionRoutes.js';
import { clearUserTdeeCache } from '../services/AdaptiveTdeeService.js';
import { importBodyComposition } from '../services/bodyCompositionImportService.js';
import { scanBodyCompositionSheet } from '../services/bodyCompositionScanService.js';

const app = express();
app.use(express.json());
app.use('/api/v2/body-composition', routes);

const body = (entry_date: string) => ({
  entry_date,
  items: [{ field: 'weight', value: 80 }],
});

describe('body composition routes', () => {
  beforeEach(() => {
    vi.mocked(importBodyComposition).mockClear();
  });

  it('asks for the check-in permission', () => {
    expect(permissions).toContain('checkin');
  });

  it('imports into the open profile as the signed-in person', async () => {
    await request(app)
      .post('/api/v2/body-composition/import')
      .send(body('2025-05-02'))
      .expect(200);
    expect(importBodyComposition).toHaveBeenCalledWith('owner', 'helper', {
      entry_date: '2025-05-02',
      items: [{ field: 'weight', value: 80, replace: false }],
    });
  });

  it('refuses a date after today', async () => {
    await request(app)
      .post('/api/v2/body-composition/import')
      .send(body('2999-01-01'))
      .expect(400);
    expect(importBodyComposition).not.toHaveBeenCalled();
  });

  it('answers 422 when no AI service is set up', async () => {
    vi.mocked(scanBodyCompositionSheet).mockResolvedValue({
      success: false,
      category: 'no_ai_configured',
      error: 'No AI service configured',
    });
    await request(app)
      .post('/api/v2/body-composition/scan')
      .send({ document: 'x', mime_type: 'image/png' })
      .expect(422);
  });

  it('clears the adaptive TDEE cache after an import', async () => {
    const res = await request(app)
      .post('/api/v2/body-composition/import')
      .send(body('2025-05-02'));
    expect(res.status).toBe(200);
    expect(clearUserTdeeCache).toHaveBeenCalledWith('owner');
  });
});
