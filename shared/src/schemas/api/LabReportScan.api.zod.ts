import { z } from 'zod';

/**
 * What an AI reads off a lab report. One entry per numeric result line; lines
 * without a number (such as "Negative") are left out. `ref_low`/`ref_high` are
 * the reference interval the lab printed beside the result, which already
 * accounts for the lab, age and sex.
 */
export const labReportResultSchema = z.object({
  name: z.string().trim().min(1).max(200),
  value: z.number().nonnegative(),
  unit: z.string().trim().max(40).nullable(),
  ref_low: z.number().nonnegative().nullable(),
  ref_high: z.number().nonnegative().nullable(),
  /**
   * Whether the report marks this result as fasting (for example "Glucose,
   * Fasting" or an "F" flag). Null or missing when it does not say.
   */
  fasting: z.boolean().nullable().optional(),
});

export const labReportExtractionSchema = z.object({
  lab_name: z.string().trim().max(200).nullable(),
  /** The date the sample was collected, `YYYY-MM-DD`. */
  collected_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /**
   * Whether the whole report says the patient was fasting ("Fasting: Yes").
   * Null or missing when it does not say.
   */
  fasting: z.boolean().nullable().optional(),
  results: z.array(labReportResultSchema).max(200),
});

/** POST /api/v2/lab-reports/scan */
export const labReportScanRequestSchema = z.object({
  /**
   * Base64 of the PDF or image. The server's own limits are tighter (a PDF up
   * to 20M characters, a photo up to 8M); this keeps an absurd body out early.
   */
  document: z.string().min(1).max(20_000_000),
  mime_type: z.string().min(1),
});

/** A scanned result, with the preset the server matched it to (if any). */
export const labReportScanResultSchema = labReportResultSchema.extend({
  /** `LAB_MARKER_PRESETS` key when the name matched a known marker. */
  marker_key: z.string().nullable(),
});

export const labReportScanResponseSchema = z.object({
  report: z.object({
    lab_name: z.string().nullable(),
    collected_on: z.string().nullable(),
    /** Missing from servers that do not read it; treat as not recorded. */
    fasting: z.boolean().nullable().optional(),
    results: z.array(labReportScanResultSchema),
  }),
});

/**
 * POST /api/v2/lab-reports/scan-jobs answers 202 with this; the scan runs on
 * the server so a slow model is not cut off by a proxy's request timeout.
 */
export const labReportScanJobStartSchema = z.object({
  job_id: z.string().uuid(),
});

/** GET /api/v2/lab-reports/scan-jobs/:id */
export const labReportScanJobStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('running') }),
  z.object({
    status: z.literal('done'),
    report: labReportScanResponseSchema.shape.report,
  }),
  z.object({
    status: z.literal('failed'),
    /** What the synchronous route would have answered with. */
    http_status: z.number().int().min(400).max(599),
    error: z.string(),
  }),
]);

export type LabReportScanJobStart = z.infer<typeof labReportScanJobStartSchema>;
export type LabReportScanJobStatus = z.infer<
  typeof labReportScanJobStatusSchema
>;
export type LabReportResult = z.infer<typeof labReportResultSchema>;
export type LabReportExtraction = z.infer<typeof labReportExtractionSchema>;
export type LabReportScanRequest = z.infer<typeof labReportScanRequestSchema>;
export type LabReportScanResult = z.infer<typeof labReportScanResultSchema>;
export type LabReportScanResponse = z.infer<typeof labReportScanResponseSchema>;
