import { z } from 'zod';

/**
 * Admin request to import a Bundeslebensmittelschlüssel (BLS) release into the
 * instance-wide food catalog (system.food_catalog_sources / food_catalog_items).
 * Mirrors cnfBulkImportRequestSchema; the catalog is instance-wide rather than
 * a per-user library, so there is no past-entry sync field. A partial (sample)
 * import is deliberately not part of this contract: an import either goes live
 * as a whole release or not at all.
 */
export const blsBulkImportRequestSchema = z.object({
  // https only: a download over plain http exposes a link's token to anyone on
  // the path, and lets the archive itself be altered on the way.
  url: z
    .string()
    .url()
    .refine(
      (value) => {
        try {
          return new URL(value).protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'The download URL must use https' }
    )
    .optional(),
  language: z.enum(['de']).optional().default('de'),
});

export type BlsBulkImportRequest = z.infer<typeof blsBulkImportRequestSchema>;

/**
 * The progress of the running or latest BLS import, kept in system.bulk_imports
 * (services/bulkImports.ts) so any instance answers it. Same shape as
 * cnfBulkImportStatusSchema / livsmedelsverketBulkImportStatusSchema.
 */
export const blsBulkImportStatusSchema = z.object({
  userId: z.string(),
  isRunning: z.boolean(),
  status: z.enum(['idle', 'running', 'completed', 'failed']),
  progress: z.number(),
  total: z.number(),
  processed: z.number(),
  imported: z.number(),
  updated: z.number(),
  error: z.string().optional(),
  lastRunAt: z.string().optional(),
  /**
   * Only on a status read: the shared catalog lock is held right now, by this
   * import's cleanup after its final status was saved or by a catalog delete.
   * Start and delete are refused (409) until it clears, so clients keep both
   * disabled and keep polling while it is set.
   */
  lockHeld: z.boolean().optional(),
});

export type BlsBulkImportStatus = z.infer<typeof blsBulkImportStatusSchema>;

/** The BLS release currently held in the catalog, null when none is imported. */
export const blsCatalogSummarySchema = z.object({
  /**
   * Identifies this publication of the release (a new one for every import,
   * also of an unchanged version label). A delete names the release the
   * administrator saw, so a confirmation that went stale cannot delete a
   * replacement imported meanwhile.
   */
  releaseId: z.string(),
  version: z.string(),
  foodCount: z.number(),
  importedAt: z.string().datetime().optional(),
  displayName: z.string(),
});

export type BlsCatalogSummary = z.infer<typeof blsCatalogSummarySchema>;

export const blsCatalogStatusResponseSchema = z.object({
  import: blsBulkImportStatusSchema,
  catalog: blsCatalogSummarySchema.nullable(),
});

export type BlsCatalogStatusResponse = z.infer<
  typeof blsCatalogStatusResponseSchema
>;

/**
 * The 202 answer of POST /foods/bls/bulk-import: the import started in the
 * background, with its current status next to the message.
 */
export const blsBulkImportStartedResponseSchema = z.object({
  message: z.string(),
  status: blsBulkImportStatusSchema,
});

export type BlsBulkImportStartedResponse = z.infer<
  typeof blsBulkImportStartedResponseSchema
>;

/**
 * The ?wait=true answer of POST /foods/bls/bulk-import: the final import
 * status spread next to the message.
 */
export const blsBulkImportCompletedResponseSchema =
  blsBulkImportStatusSchema.extend({
    message: z.string(),
  });

export type BlsBulkImportCompletedResponse = z.infer<
  typeof blsBulkImportCompletedResponseSchema
>;

/**
 * The query of DELETE /foods/bls: the release the administrator confirmed. The
 * server checks it under the catalog lock and refuses (409) when the live
 * release is another one. Not needed while no release is live.
 */
export const blsCatalogDeleteRequestSchema = z.object({
  releaseId: z.string().min(1).optional(),
});

export type BlsCatalogDeleteRequest = z.infer<
  typeof blsCatalogDeleteRequestSchema
>;

/** The DELETE /foods/bls answer. */
export const blsCatalogDeleteResponseSchema = z.object({
  message: z.string(),
  deletedCount: z.number(),
});

export type BlsCatalogDeleteResponse = z.infer<
  typeof blsCatalogDeleteResponseSchema
>;
