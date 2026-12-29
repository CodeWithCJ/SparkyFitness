import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS7016: supertest ships no type declarations
import request from 'supertest';

vi.mock('../services/fineliBulkImportService.js', () => ({
  startFineliImport: vi.fn(),
  getFineliCatalogStatus: vi.fn(),
  deleteFineliCatalog: vi.fn(),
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
  deleteFineliCatalog,
  startFineliImport,
} from '../services/fineliBulkImportService.js';
import foodIntegrationRoutes from '../routes/foodIntegrationRoutes.js';

const app = express();
app.use('/api/foods', foodIntegrationRoutes);

describe('foodIntegrationRoutes - Fineli endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.isAdmin = true;
  });

  it('refuses a non-admin upload', async () => {
    authState.isAdmin = false;

    const res = await request(app)
      .post('/api/foods/fineli/bulk-import')
      .attach('file', Buffer.from('zip'), 'fineli.zip');

    expect(res.statusCode).toBe(403);
    expect(startFineliImport).not.toHaveBeenCalled();
  });

  it('needs a file, since the server never downloads Fineli', async () => {
    const res = await request(app).post('/api/foods/fineli/bulk-import');

    expect(res.statusCode).toBe(400);
    expect(startFineliImport).not.toHaveBeenCalled();
  });

  it('hands the uploaded ZIP to the importer', async () => {
    vi.mocked(startFineliImport).mockResolvedValueOnce(null);

    const res = await request(app)
      .post('/api/foods/fineli/bulk-import')
      .attach('file', Buffer.from('zip'), 'fineli.zip');

    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('A Fineli import is already running.');
    expect(startFineliImport).toHaveBeenCalledWith('test-user-id', {
      zip: Buffer.from('zip'),
    });
  });

  it('refuses a delete of a release that was replaced', async () => {
    vi.mocked(deleteFineliCatalog).mockResolvedValueOnce({ changed: true });

    const res = await request(app).delete('/api/foods/fineli?releaseId=old');

    expect(res.statusCode).toBe(409);
    expect(deleteFineliCatalog).toHaveBeenCalledWith('test-user-id', 'old');
  });
});
