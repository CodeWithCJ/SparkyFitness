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
  OFFICIAL_BLS_ARCHIVE_URL:
    'https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip',
}));

const authState = vi.hoisted(() => ({
  isAdmin: true,
  // The profile the signed-in admin is acting in, when it is not their own.
  actingUserId: undefined as string | undefined,
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = authState.actingUserId ?? 'test-user-id';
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
    authState.actingUserId = undefined;
  });

  describe('GET /api/foods/bls/status', () => {
    it('returns the import status and the catalog summary', async () => {
      vi.mocked(getBlsCatalogStatus).mockResolvedValueOnce({
        import: COMPLETED_STATUS,
        catalog: {
          releaseId: 'release-abc',
          version: '4.0 (2025)',
          foodCount: 7141,
          importedAt: '2026-12-19T10:00:00.000Z',
          displayName: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
        },
      });

      const res = await request(app).get('/api/foods/bls/status');
      expect(res.statusCode).toBe(200);
      expect(res.body.import.status).toBe('completed');
      expect(res.body.catalog).toEqual({
        releaseId: 'release-abc',
        version: '4.0 (2025)',
        foodCount: 7141,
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
        status: RUNNING_STATUS,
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
        status: RUNNING_STATUS,
      });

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

    it('imports as the signed-in administrator, not as the profile they are acting in', async () => {
      // An admin working in a family member's profile: req.userId is the member.
      authState.actingUserId = 'family-member-id';
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
        status: RUNNING_STATUS,
      });

      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({});

      expect(res.statusCode).toBe(202);
      // The import can create the instance-wide provider row, which must
      // belong to an administrator account.
      expect(startBlsImport).toHaveBeenCalledWith(
        'test-user-id',
        expect.anything()
      );
      expect(startBlsImport).not.toHaveBeenCalledWith(
        'family-member-id',
        expect.anything()
      );
    });

    it('answers 202 with the admitted run, without a second status read that could fail or describe another run', async () => {
      const admitted = {
        ...RUNNING_STATUS,
        lastRunAt: '2026-12-20T10:00:00.000Z',
      };
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
        status: admitted,
      });
      // A read that would fail, or return another administrator's later run.
      vi.mocked(getBlsImportStatus).mockRejectedValue(new Error('db down'));

      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({ url: 'https://example.com/bls.zip' });

      expect(res.statusCode).toBe(202);
      expect(res.body.status).toEqual(admitted);
      expect(getBlsImportStatus).not.toHaveBeenCalled();
    });

    it('falls back to the official archive URL', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
        status: RUNNING_STATUS,
      });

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
        status: RUNNING_STATUS,
      });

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

    it('returns 400 for a url that is not a string instead of importing the official source', async () => {
      for (const url of [42, true, ['https://example.com/a.zip'], {}]) {
        const res = await request(app)
          .post('/api/foods/bls/bulk-import')
          .send({ url });
        expect(res.statusCode).toBe(400);
      }
      expect(startBlsImport).not.toHaveBeenCalled();
    });

    it('returns 400 for a url that is not https, so no token travels in the clear', async () => {
      for (const url of [
        'http://example.com/bls.zip',
        'http://example.com/bls.zip?token=SECRET',
        'ftp://example.com/bls.zip',
      ]) {
        const res = await request(app)
          .post('/api/foods/bls/bulk-import')
          .send({ url });
        expect(res.statusCode).toBe(400);
      }
      expect(startBlsImport).not.toHaveBeenCalled();
    });

    it('treats a blank url like an absent one (official source)', async () => {
      vi.mocked(startBlsImport).mockResolvedValueOnce({
        done: Promise.resolve(COMPLETED_STATUS),
        status: RUNNING_STATUS,
      });
      const res = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({ url: '   ' });
      expect(res.statusCode).toBe(202);
      expect(startBlsImport).toHaveBeenCalledWith('test-user-id', {
        url: OFFICIAL_BLS_ARCHIVE_URL,
      });
    });
  });

  describe('DELETE /api/foods/bls', () => {
    it('deletes the catalog', async () => {
      vi.mocked(deleteBlsCatalog).mockResolvedValueOnce({ deletedCount: 7141 });

      const res = await request(app).delete(
        '/api/foods/bls?releaseId=release-abc'
      );
      expect(res.statusCode).toBe(200);
      expect(res.body.deletedCount).toBe(7141);
      // The release the administrator confirmed travels with the delete.
      expect(deleteBlsCatalog).toHaveBeenCalledWith(
        'test-user-id',
        'release-abc'
      );
    });

    it('returns 409 and deletes nothing when the live release is not the confirmed one', async () => {
      vi.mocked(deleteBlsCatalog).mockResolvedValueOnce({ changed: true });

      const res = await request(app).delete(
        '/api/foods/bls?releaseId=release-old'
      );
      expect(res.statusCode).toBe(409);
      expect(res.body.error).toMatch(/not the release you confirmed/);
    });

    it('returns 409 while an import holds the catalog lock', async () => {
      vi.mocked(deleteBlsCatalog).mockResolvedValueOnce({ busy: true });

      const res = await request(app).delete(
        '/api/foods/bls?releaseId=release-abc'
      );
      expect(res.statusCode).toBe(409);
      expect(res.body.error).toMatch(/import is currently running/);
    });
  });

  describe('non-admin access', () => {
    beforeEach(() => {
      authState.isAdmin = false;
    });

    it('refuses all three /api/foods/bls/* routes with 403', async () => {
      const getStatus = await request(app).get('/api/foods/bls/status');
      expect(getStatus.statusCode).toBe(403);

      const postImport = await request(app)
        .post('/api/foods/bls/bulk-import')
        .send({});
      expect(postImport.statusCode).toBe(403);

      const deleteCatalog = await request(app).delete('/api/foods/bls');
      expect(deleteCatalog.statusCode).toBe(403);

      expect(getBlsCatalogStatus).not.toHaveBeenCalled();
      expect(startBlsImport).not.toHaveBeenCalled();
      expect(deleteBlsCatalog).not.toHaveBeenCalled();
    });
  });
});
