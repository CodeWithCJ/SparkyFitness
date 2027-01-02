import { z } from 'zod';
import {
  dateStringSchema,
  rangeBoundSchema,
  unitSchema,
} from './LabResults.api.zod.ts';

export const clinicalVitalKindSchema = z.enum([
  'systolic',
  'diastolic',
  'heart_rate',
  'weight',
  'height',
  'spo2',
  'temperature',
]);
export type ClinicalVitalKind = z.infer<typeof clinicalVitalKindSchema>;

export const parsedVitalSchema = z.object({
  kind: clinicalVitalKindSchema,
  sparkyType: z.string().trim().min(1).max(100),
  value: z.number().finite(),
  unit: z.string().trim().max(50),
  rawDate: z.string().optional(),
  isoDate: dateStringSchema,
  recordedAt: z.string().datetime({ offset: true }),
});
export type ParsedVital = z.infer<typeof parsedVitalSchema>;

export const parsedLabSchema = z
  .object({
    markerName: z.string().trim().min(1).max(120),
    loinc: z.string().trim().max(50).optional(),
    entryDate: dateStringSchema,
    recordedAt: z.string().datetime({ offset: true }),
    // Opaque source and timestamp fingerprint from preview. Older clients
    // can still submit a parsed lab without it.
    sourceObservationKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    valueNumeric: z.number().finite().optional(),
    valueText: z.string().trim().max(200).optional(),
    unit: unitSchema.optional(),
    refRangeLow: rangeBoundSchema,
    refRangeHigh: rangeBoundSchema,
    labName: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine(
    (lab) =>
      lab.refRangeLow == null ||
      lab.refRangeHigh == null ||
      lab.refRangeLow <= lab.refRangeHigh,
    {
      message: 'refRangeLow must not exceed refRangeHigh',
      path: ['refRangeLow'],
    }
  );
export type ParsedLab = z.infer<typeof parsedLabSchema>;

/**
 * One vaccine from a C-CDA Immunizations section. `vaccineCode` is the code
 * the record carries (usually CVX), kept as free text.
 */
export const parsedImmunizationSchema = z.object({
  vaccineName: z.string().trim().min(1).max(200),
  vaccineCode: z.string().trim().min(1).max(40).optional(),
  administeredOn: dateStringSchema,
  doseNumber: z.number().int().min(1).max(20).optional(),
  lotNumber: z.string().trim().min(1).max(80).optional(),
  administeredBy: z.string().trim().min(1).max(200).optional(),
  site: z.string().trim().min(1).max(80).optional(),
});
export type ParsedImmunization = z.infer<typeof parsedImmunizationSchema>;

export const clinicalImportPreviewResponseSchema = z.object({
  vitalsCount: z.number().int().nonnegative(),
  labsCount: z.number().int().nonnegative(),
  sourceDocuments: z.array(z.string()),
  vitals: z.array(parsedVitalSchema),
  labs: z.array(parsedLabSchema),
  /** Absent from a server older than the vaccine import. */
  immunizationsCount: z.number().int().nonnegative().optional(),
  immunizations: z.array(parsedImmunizationSchema).optional(),
});
export type ClinicalImportPreviewResponse = z.infer<
  typeof clinicalImportPreviewResponseSchema
>;

export const clinicalImportVitalInputSchema = parsedVitalSchema.omit({
  sparkyType: true,
  unit: true,
});
export type ClinicalImportVitalInput = z.infer<
  typeof clinicalImportVitalInputSchema
>;

export const clinicalImportExecuteRequestSchema = z.object({
  vitals: z.array(clinicalImportVitalInputSchema).max(50000).optional(),
  labs: z.array(parsedLabSchema).max(50000).optional(),
  immunizations: z.array(parsedImmunizationSchema).max(5000).optional(),
  clientRequestId: z.string().uuid().optional(),
  // Older web clients used this file ID as their retry ID.
  labFileId: z.string().uuid().optional(),
});
export type ClinicalImportExecuteRequest = z.infer<
  typeof clinicalImportExecuteRequestSchema
>;

export const clinicalImportExecuteResponseSchema = z.object({
  vitalsImported: z.number().int().nonnegative(),
  vitalsSkipped: z.number().int().nonnegative(),
  labsImported: z.number().int().nonnegative(),
  labsSkipped: z.number().int().nonnegative(),
  labsDuplicateSkipped: z.number().int().nonnegative().optional(),
  immunizationsImported: z.number().int().nonnegative().optional(),
  /** Already recorded the same day (same vaccine, any case). Not future-dated ones, see `immunizationsFutureSkipped`. */
  immunizationsSkipped: z.number().int().nonnegative().optional(),
  /** Dated after today in the person's timezone, so not saved. */
  immunizationsFutureSkipped: z.number().int().nonnegative().optional(),
  labReportId: z.string().uuid().optional(),
  errors: z.array(z.string()),
});
export type ClinicalImportExecuteResponse = z.infer<
  typeof clinicalImportExecuteResponseSchema
>;
