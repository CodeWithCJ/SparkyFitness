import type { NextFunction, Request, Response } from 'express';

/**
 * Error handler for the path-scoped JSON parser of the BLS import route
 * (`SparkyFitnessServer.ts`). That parser is capped at 64 KiB, far below the
 * global one, because the route's only JSON body is a download link. The
 * shared error handler answers every 413 with an image-size message (it exists
 * for photo uploads), which would be misleading here and is what the import
 * dialog would show, so an oversized body is answered with a message about
 * what this route accepts. Everything else goes on to the shared handler.
 */
/**
 * Builds a 413 error handler for a path-scoped 64 KiB JSON parser on a catalog
 * bulk-import route (`SparkyFitnessServer.ts`).
 */
export function createCatalogImportJsonTooLarge(
  label: string,
  code: string
): (error: unknown, _req: Request, res: Response, next: NextFunction) => void {
  return (error, _req, res, next) => {
    const failure = error as { type?: unknown; status?: unknown } | null;
    if (failure?.type === 'entity.too.large' || failure?.status === 413) {
      res.status(413).json({
        error: `The request is too large. A ${label} import takes an empty or small request (up to 64 KiB) or a ZIP file upload.`,
        code,
      });
      return;
    }
    next(error);
  };
}

export const blsImportJsonTooLarge = createCatalogImportJsonTooLarge(
  'BLS',
  'BLS_IMPORT_REQUEST_TOO_LARGE'
);

export const openNutritionImportJsonTooLarge = createCatalogImportJsonTooLarge(
  'OpenNutrition',
  'OPENNUTRITION_IMPORT_REQUEST_TOO_LARGE'
);
