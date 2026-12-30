import { z } from 'zod';

/**
 * Admin request to import a Bundeslebensmittelschlüssel (BLS) release into the
 * instance-wide food catalog (system.food_catalog_sources / food_catalog_items).
 * The release is either the official download or an uploaded ZIP: no link can
 * be supplied, and the object is strict so a `url` is refused rather than
 * silently swapped for the official source. The catalog is instance-wide rather than
 * a per-user library, so there is no past-entry sync field. A partial (sample)
 * import is deliberately not part of this contract: an import either goes live
 * as a whole release or not at all.
 */
export const blsBulkImportRequestSchema = z
  .object({
    language: z.enum(['de']).optional().default('de'),
  })
  .strict();

export type BlsBulkImportRequest = z.infer<typeof blsBulkImportRequestSchema>;

/** Fineli is imported from an uploaded ZIP only, so the request has no body. */
export const fineliBulkImportRequestSchema = z.object({}).strict();

export type FineliBulkImportRequest = z.infer<
  typeof fineliBulkImportRequestSchema
>;

/** Matvaretabellen is only downloaded from its publisher: nothing to choose. */
export const matvaretabellenBulkImportRequestSchema = z.object({}).strict();

export type MatvaretabellenBulkImportRequest = z.infer<
  typeof matvaretabellenBulkImportRequestSchema
>;

/** CoFID is either the official GOV.UK download or an uploaded XLSX: no body fields. */
export const cofidBulkImportRequestSchema = z.object({}).strict();

export type CofidBulkImportRequest = z.infer<
  typeof cofidBulkImportRequestSchema
>;

/** Frida is either the official DTU Data download or an uploaded XLSX: no body fields. */
export const fridaBulkImportRequestSchema = z.object({}).strict();

export type FridaBulkImportRequest = z.infer<
  typeof fridaBulkImportRequestSchema
>;

/** AUSNUT is either the official FSANZ download or an uploaded XLSX: no body fields. */
export const ausnutBulkImportRequestSchema = z.object({}).strict();

export type AusnutBulkImportRequest = z.infer<
  typeof ausnutBulkImportRequestSchema
>;

/** Ciqual is either the official XML ZIP download or an uploaded XML ZIP: no body fields. */
export const ciqualBulkImportRequestSchema = z.object({}).strict();

export type CiqualBulkImportRequest = z.infer<
  typeof ciqualBulkImportRequestSchema
>;

/** OpenNutrition is either the official dataset download or an uploaded ZIP/TSV: no body fields. */
export const openNutritionBulkImportRequestSchema = z.object({}).strict();

export type OpenNutritionBulkImportRequest = z.infer<
  typeof openNutritionBulkImportRequestSchema
>;

/**
 * The progress of the running or latest catalog import, kept in system.bulk_imports
 * (services/bulkImports.ts) so any instance answers it. Same shape as
 * cnfBulkImportStatusSchema / livsmedelsverketBulkImportStatusSchema.
 */
export const catalogBulkImportStatusSchema = z.object({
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

export type CatalogBulkImportStatus = z.infer<
  typeof catalogBulkImportStatusSchema
>;

/** The release currently held in the catalog, null when none is imported. */
export const catalogSummarySchema = z.object({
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

export type CatalogSummary = z.infer<typeof catalogSummarySchema>;

export const catalogStatusResponseSchema = z.object({
  import: catalogBulkImportStatusSchema,
  catalog: catalogSummarySchema.nullable(),
});

export type CatalogStatusResponse = z.infer<typeof catalogStatusResponseSchema>;

/**
 * The 202 answer of POST /foods/<source>/bulk-import: the import started in the
 * background, with its current status next to the message.
 */
export const catalogBulkImportStartedResponseSchema = z.object({
  message: z.string(),
  status: catalogBulkImportStatusSchema,
});

export type CatalogBulkImportStartedResponse = z.infer<
  typeof catalogBulkImportStartedResponseSchema
>;

/**
 * The ?wait=true answer of POST /foods/<source>/bulk-import: the final import
 * status spread next to the message.
 */
export const catalogBulkImportCompletedResponseSchema =
  catalogBulkImportStatusSchema.extend({
    message: z.string(),
  });

export type CatalogBulkImportCompletedResponse = z.infer<
  typeof catalogBulkImportCompletedResponseSchema
>;

/**
 * The query of DELETE /foods/<source>: the release the administrator confirmed. The
 * server checks it under the catalog lock and refuses (409) when the live
 * release is another one. Not needed while no release is live.
 */
export const catalogDeleteRequestSchema = z.object({
  releaseId: z.string().min(1).optional(),
});

export type CatalogDeleteRequest = z.infer<typeof catalogDeleteRequestSchema>;

/** The DELETE /foods/<source> answer. */
export const catalogDeleteResponseSchema = z.object({
  message: z.string(),
  deletedCount: z.number(),
});

export type CatalogDeleteResponse = z.infer<typeof catalogDeleteResponseSchema>;

// The BLS names of the catalog contracts, which predate a second source.
export const blsBulkImportStatusSchema = catalogBulkImportStatusSchema;
export type BlsBulkImportStatus = CatalogBulkImportStatus;
export const blsCatalogSummarySchema = catalogSummarySchema;
export type BlsCatalogSummary = CatalogSummary;
export const blsCatalogStatusResponseSchema = catalogStatusResponseSchema;
export type BlsCatalogStatusResponse = CatalogStatusResponse;
export const blsBulkImportStartedResponseSchema =
  catalogBulkImportStartedResponseSchema;
export type BlsBulkImportStartedResponse = CatalogBulkImportStartedResponse;
export const blsBulkImportCompletedResponseSchema =
  catalogBulkImportCompletedResponseSchema;
export type BlsBulkImportCompletedResponse = CatalogBulkImportCompletedResponse;
export const blsCatalogDeleteRequestSchema = catalogDeleteRequestSchema;
export type BlsCatalogDeleteRequest = CatalogDeleteRequest;
export const blsCatalogDeleteResponseSchema = catalogDeleteResponseSchema;
export type BlsCatalogDeleteResponse = CatalogDeleteResponse;
