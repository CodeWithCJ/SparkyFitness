import type { Request, RequestHandler, Response, Router } from 'express';
import { catalogDeleteRequestSchema } from '@workspace/shared';
import type { CatalogStatusResponse } from '@workspace/shared';
import { authenticate, isAdmin } from '../middleware/authMiddleware.js';
import { log } from '../config/logging.js';
import { trackBackgroundWork } from '../utils/shutdownHooks.js';
import type {
  CatalogArchiveSource,
  CatalogImporter,
} from '../services/catalogImportService.js';

export interface CatalogAdminRoutes {
  /** URL segment, e.g. 'bls' for /bls/bulk-import. */
  path: string;
  /** Short name used in messages and logs. */
  label: string;
  /** Left out for a source that is only downloaded, never uploaded. */
  upload?: { single: (field: string) => RequestHandler };
  /**
   * What to import, from the request. Answers the response itself and returns
   * null when the request is not acceptable.
   */
  readSource: (
    req: Request,
    res: Response,
    file: Buffer | undefined
  ) => CatalogArchiveSource | null;
  startImport: CatalogImporter['startImport'];
  getCatalogStatus: (userId: string) => Promise<CatalogStatusResponse>;
  deleteCatalog: CatalogImporter['deleteCatalog'];
}

/**
 * The admin routes of one mass-imported food catalog (#3478): start an import,
 * read its status, delete the catalog.
 */
export function registerCatalogAdminRoutes(
  router: Router,
  source: CatalogAdminRoutes
): void {
  const { path, label } = source;

  router.post(
    `/${path}/bulk-import`,
    authenticate,
    isAdmin,
    ...(source.upload ? [source.upload.single('file')] : []),
    async (req, res, next) => {
      try {
        // The signed-in administrator, not the profile they may be acting in
        // (`req.userId`): the import can create the instance-wide provider
        // row, and that row must belong to an admin account. isAdmin has
        // already refused a request with no authenticated user.
        const userId = req.authenticatedUserId;
        if (!userId) {
          return res.status(401).json({ error: 'Authentication required.' });
        }

        const uploadedFile = (req as unknown as { file?: { buffer: Buffer } })
          .file;
        const archive = source.readSource(req, res, uploadedFile?.buffer);
        if (!archive) return;

        const runWait = req.query['wait'] === 'true';

        const started = await source.startImport(userId, archive);
        if (!started) {
          return res.status(409).json({
            error: `A ${label} import is already running.`,
          });
        }

        if (runWait) {
          const status = await started.done;
          return res.json({
            message: 'Bulk import completed successfully',
            ...status,
          });
        }

        trackBackgroundWork(started.done).catch((err) => {
          log(
            'error',
            `Background ${label} import failed for user ${userId}:`,
            err
          );
        });

        return res.status(202).json({
          message: 'Bulk import started',
          // The admitted run's own status. A second read here could fail after
          // the job is already running (an error for an import that started),
          // or describe another administrator's later run.
          status: started.status,
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    `/${path}/status`,
    authenticate,
    isAdmin,
    async (req, res, next) => {
      try {
        res.json(await source.getCatalogStatus(req.userId));
      } catch (error) {
        next(error);
      }
    }
  );

  router.delete(`/${path}`, authenticate, isAdmin, async (req, res, next) => {
    try {
      const validation = catalogDeleteRequestSchema.safeParse(req.query);
      if (!validation.success) {
        return res.status(400).json({
          error: 'Invalid request',
          details: validation.error.issues,
        });
      }
      const result = await source.deleteCatalog(
        req.userId,
        validation.data.releaseId
      );
      if ('busy' in result) {
        return res.status(409).json({
          error: `A ${label} import is currently running. Try again when it finishes.`,
        });
      }
      if ('changed' in result) {
        return res.status(409).json({
          error: `The ${label} catalog is not the release you confirmed (it was replaced, or no releaseId was given). Reload the status and confirm again.`,
        });
      }
      res.json({
        message: `Deleted the ${label} catalog (${result.deletedCount} foods).`,
        ...result,
      });
    } catch (error) {
      next(error);
    }
  });
}
