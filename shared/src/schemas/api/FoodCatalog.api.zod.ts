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
  url: z.string().url().optional(),
  language: z.enum(['de']).optional().default('de'),
});

export type BlsBulkImportRequest = z.infer<typeof blsBulkImportRequestSchema>;

/** Owner-only switch that hides or shows the BLS catalog as a food source. */
export const blsCatalogVisibilitySchema = z.object({
  active: z.boolean(),
});

export type BlsCatalogVisibility = z.infer<typeof blsCatalogVisibilitySchema>;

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
});

export type BlsBulkImportStatus = z.infer<typeof blsBulkImportStatusSchema>;

/** The BLS release currently held in the catalog, null when none is imported. */
export const blsCatalogSummarySchema = z.object({
  version: z.string(),
  foodCount: z.number(),
  isActive: z.boolean(),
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

/** The DELETE /foods/bls answer. */
export const blsCatalogDeleteResponseSchema = z.object({
  message: z.string(),
  deletedCount: z.number(),
});

export type BlsCatalogDeleteResponse = z.infer<
  typeof blsCatalogDeleteResponseSchema
>;

/** The PUT /foods/bls/visibility answer. */
export const blsCatalogVisibilityResponseSchema = z.object({
  message: z.string(),
  active: z.boolean(),
});

export type BlsCatalogVisibilityResponse = z.infer<
  typeof blsCatalogVisibilityResponseSchema
>;
