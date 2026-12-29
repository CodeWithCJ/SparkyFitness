import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS7016: supertest ships no type declarations
import request from 'supertest';

vi.mock('../services/matvaretabellenBulkImportService.js', () => ({
  startMatvaretabellenImport: vi.fn(),
  getMatvaretabellenCatalogStatus: vi.fn(),
  deleteMatvaretabellenCatalog: vi.fn(),
  MATVARETABELLEN_API_URL: 'https://www.matvaretabellen.no/en/api/',
}));

const authState = vi.hoisted(() => ({ isAdmin: true }));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    next();
  },
  isAdmin: (_req: Request, res: Response, next: NextFunction) => {
    if (authState.isAdmin) {
      next();
      return;
    }
    res.status(403).json({ error: 'Admin access required.' });
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  deleteMatvaretabellenCatalog,
  startMatvaretabellenImport,
} from '../services/matvaretabellenBulkImportService.js';
import foodIntegrationRoutes from '../routes/foodIntegrationRoutes.js';

const app = express();
app.use('/api/foods', foodIntegrationRoutes);

describe('foodIntegrationRoutes - Matvaretabellen endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.isAdmin = true;
  });

  it('refuses a non-admin import', async () => {
    authState.isAdmin = false;

    const res = await request(app).post(
      '/api/foods/matvaretabellen/bulk-import'
    );

    expect(res.statusCode).toBe(403);
    expect(startMatvaretabellenImport).not.toHaveBeenCalled();
  });

  it('downloads from the publisher only', async () => {
    vi.mocked(startMatvaretabellenImport).mockResolvedValueOnce(null);

    const res = await request(app)
      .post('/api/foods/matvaretabellen/bulk-import')
      .send({});

    expect(res.statusCode).toBe(409);
    expect(startMatvaretabellenImport).toHaveBeenCalledWith('test-user-id', {
      url: 'https://www.matvaretabellen.no/en/api/',
    });
  });

  it('refuses a link chosen by the caller', async () => {
    const res = await request(app)
      .post('/api/foods/matvaretabellen/bulk-import')
      .send({ url: 'https://example.com/foods.json' });

    expect(res.statusCode).toBe(400);
    expect(startMatvaretabellenImport).not.toHaveBeenCalled();
  });

  it('refuses a delete of a release that was replaced', async () => {
    vi.mocked(deleteMatvaretabellenCatalog).mockResolvedValueOnce({
      changed: true,
    });

    const res = await request(app).delete(
      '/api/foods/matvaretabellen?releaseId=old'
    );

    expect(res.statusCode).toBe(409);
    expect(deleteMatvaretabellenCatalog).toHaveBeenCalledWith(
      'test-user-id',
      'old'
    );
  });
});
