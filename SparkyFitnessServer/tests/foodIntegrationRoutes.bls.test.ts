import { vi, beforeEach, describe, expect, it } from 'vitest';
import type { BlsBulkImportStatus } from '@workspace/shared';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';

vi.mock('../services/blsBulkImportService.js', () => ({
  startBlsImport: vi.fn(),
  getBlsImportStatus: vi.fn(),
  getBlsCatalogStatus: vi.fn(),
  deleteBlsCatalog: vi.fn(),
  setBlsCatalogVisibility: vi.fn(),
  OFFICIAL_BLS_ARCHIVE_URL:
    'https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip',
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
    // Mirrors the real middleware's refusal (middleware/authMiddleware.ts).
    res.status(403).json({ error: 'Admin access required.' });
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

import {
  startBlsImport,
  getBlsImportStatus,
  getBlsCatalogStatus,
  deleteBlsCatalog,
  setBlsCatalogVisibility,
  OFFICIAL_BLS_ARCHIVE_URL,
} from '../services/blsBulkImportService.js';
import foodIntegrationRoutes from '../routes/foodIntegrationRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/foods', foodIntegrationRoutes);
app.use(
  (
    err: { status?: number; message?: string },
    _req: Request,
    res: Response,
    _next: NextFunction
  ) => {
    res.status(err.status || 500).json({ error: err.message });
  }
);

const RUNNING_STATUS: BlsBulkImportStatus = {
  userId: 'test-user-id',
  isRunning: true,
  status: 'running',
  progress: 0,
  total: 0,
  processed: 0,
  imported: 0,
  updated: 0,
};

const COMPLETED_STATUS: BlsBulkImportStatus = {
  userId: 'test-user-id',
  isRunning: false,
  status: 'completed',
  progress: 100,
  total: 7141,
  processed: 7141,
  imported: 7141,
  updated: 0,
};

describe('foodIntegrationRoutes - BLS endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.isAdmin = true;
  });

  describe('GET /api/foods/bls/status', () => {
    it('returns the import status and the catalog summary', async () => {
      vi.mocked(getBlsCatalogStatus).mockResolvedValueOnce({
        import: COMPLETED_STATUS,
        catalog: {
          version: '4.0 (2025)',
          foodCount: 7141,
          isActive: true,
          importedAt: '2026-12-19T10:00:00.000Z',
          displayName: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
        },
      });

      const res = await request(app).get('/api/foods/bls/status');
      expect(res.statusCode).toBe(200);
      expect(res.body.import.status).toBe('completed');
      expect(res.body.catalog).toEqual({
        version: '4.0 (2025)',
        foodCount: 7141,
        isActive: true,
        importedAt: '2026-12-19T10:00:00.000Z',
        displayName: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      });
      expect(getBlsCatalogStatus).toHaveBeenCalledWith('test-user-id');
    });

    it('returns a null catalog when no release is imported', async () => {
      vi.mocked(getBlsCatalogStatus).mockResolvedValueOnce({
        import: { ...RUNNING_STATUS, isRunning: false, status: 'idle' },
        catalog: null,
      });

      const res = await request(app).get('/api/foods/bls/status');
      expect(res.statusCode).toBe(200);
      expect(res.body.catalog).toBeNull();
    });
  });

  describe('POST /api/foods/bls/bulk-import', () => {
    it('handles file upload with wait=true', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
      });

      const res = await request(app)
        .post('/api/foods/bls/bulk-import?wait=true')
        .attach('file', Buffer.from('mock-zip-content'), 'bls.zip');

      expect(res.statusCode).toBe(200);
      expect(res.body.message).toBe('Bulk import completed successfully');
      expect(res.body.imported).toBe(7141);
      // No maxFoods option is ever passed: a partial import is not part of
      // the route contract.
      expect(startBlsImport).toHaveBeenCalledWith('test-user-id', {
        zip: expect.any(Buffer),
      });
    });

    it('handles URL import asynchronously by default', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
      });
      vi.mocked(getBlsImportStatus).mockResolvedValueOnce(RUNNING_STATUS);

      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({ url: 'https://example.com/bls.zip' });

      expect(res.statusCode).toBe(202);
      expect(res.body.message).toBe('Bulk import started');
      expect(res.body.status.isRunning).toBe(true);
      expect(startBlsImport).toHaveBeenCalledWith('test-user-id', {
        url: 'https://example.com/bls.zip',
      });
    });

    it('falls back to the official archive URL', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
      });
      vi.mocked(getBlsImportStatus).mockResolvedValueOnce(RUNNING_STATUS);

      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({});

      expect(res.statusCode).toBe(202);
      expect(startBlsImport).toHaveBeenCalledWith('test-user-id', {
        url: OFFICIAL_BLS_ARCHIVE_URL,
      });
    });

    it('returns 409 while an import runs on any instance', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce(null);

      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({});

      expect(res.statusCode).toBe(409);
    });

    it('ignores a maxFoods field instead of passing it to the service', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
      });
      vi.mocked(getBlsImportStatus).mockResolvedValueOnce(RUNNING_STATUS);

      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({ maxFoods: 10 });

      expect(res.statusCode).toBe(202);
      expect(startBlsImport).toHaveBeenCalledWith('test-user-id', {
        url: OFFICIAL_BLS_ARCHIVE_URL,
      });
    });

    it('returns 400 for an invalid url', async () => {
      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({ url: 'not-a-url' });

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Invalid request body');
    });
  });

  describe('DELETE /api/foods/bls', () => {
    it('deletes the catalog', async () => {
      vi.mocked(deleteBlsCatalog).mockResolvedValueOnce({ deletedCount: 7141 });

      const res = await request(app).delete('/api/foods/bls');
      expect(res.statusCode).toBe(200);
      expect(res.body.deletedCount).toBe(7141);
      expect(deleteBlsCatalog).toHaveBeenCalledWith('test-user-id');
    });

    it('returns 409 while an import holds the catalog lock', async () => {
      vi.mocked(deleteBlsCatalog).mockResolvedValueOnce({ busy: true });

      const res = await request(app).delete('/api/foods/bls');
      expect(res.statusCode).toBe(409);
      expect(res.body.error).toMatch(/import is currently running/);
    });
  });

  describe('PUT /api/foods/bls/visibility', () => {
    it('hides the catalog', async () => {
      vi.mocked(setBlsCatalogVisibility).mockResolvedValueOnce({
        active: false,
      });

      const res = await request(app)
        .put('/api/foods/bls/visibility')
        .send({ active: false });

      expect(res.statusCode).toBe(200);
      expect(res.body.active).toBe(false);
      expect(setBlsCatalogVisibility).toHaveBeenCalledWith(
        false,
        'test-user-id'
      );
    });

    it('shows the catalog', async () => {
      vi.mocked(setBlsCatalogVisibility).mockResolvedValueOnce({
        active: true,
      });

      const res = await request(app)
        .put('/api/foods/bls/visibility')
        .send({ active: true });

      expect(res.statusCode).toBe(200);
      expect(setBlsCatalogVisibility).toHaveBeenCalledWith(
        true,
        'test-user-id'
      );
    });

    it('returns 409 while an import holds the catalog lock', async () => {
      vi.mocked(setBlsCatalogVisibility).mockResolvedValueOnce({ busy: true });

      const res = await request(app)
        .put('/api/foods/bls/visibility')
        .send({ active: false });

      expect(res.statusCode).toBe(409);
      expect(res.body.error).toMatch(/import is currently running/);
    });

    it('returns 409 when showing is requested with no catalog imported', async () => {
      vi.mocked(setBlsCatalogVisibility).mockResolvedValueOnce({
        noCatalog: true,
      });

      const res = await request(app)
        .put('/api/foods/bls/visibility')
        .send({ active: true });

      expect(res.statusCode).toBe(409);
      expect(res.body.error).toMatch(/No BLS catalog is imported/);
    });

    it('returns 400 for an invalid body', async () => {
      const res = await request(app).put('/api/foods/bls/visibility').send({});

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Invalid request body');
      expect(setBlsCatalogVisibility).not.toHaveBeenCalled();
    });
  });

  describe('non-admin access', () => {
    beforeEach(() => {
      authState.isAdmin = false;
    });

    it('refuses all four /api/foods/bls/* routes with 403', async () => {
      const getStatus = await request(app).get('/api/foods/bls/status');
      expect(getStatus.statusCode).toBe(403);

      const postImport = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({});
      expect(postImport.statusCode).toBe(403);

      const deleteCatalog = await request(app).delete('/api/foods/bls');
      expect(deleteCatalog.statusCode).toBe(403);

      const putVisibility = await request(app)
        .put('/api/foods/bls/visibility')
        .send({ active: true });
      expect(putVisibility.statusCode).toBe(403);

      expect(getBlsCatalogStatus).not.toHaveBeenCalled();
      expect(startBlsImport).not.toHaveBeenCalled();
      expect(deleteBlsCatalog).not.toHaveBeenCalled();
      expect(setBlsCatalogVisibility).not.toHaveBeenCalled();
    });
  });
});
