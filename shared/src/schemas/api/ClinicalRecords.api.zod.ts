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

export const clinicalImportPreviewResponseSchema = z.object({
  vitalsCount: z.number().int().nonnegative(),
  labsCount: z.number().int().nonnegative(),
  sourceDocuments: z.array(z.string()),
  vitals: z.array(parsedVitalSchema),
  labs: z.array(parsedLabSchema),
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
  clientRequestId: z.string().uuid().optional(),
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
  labReportId: z.string().uuid().optional(),
  errors: z.array(z.string()),
});
export type ClinicalImportExecuteResponse = z.infer<
  typeof clinicalImportExecuteResponseSchema
>;
