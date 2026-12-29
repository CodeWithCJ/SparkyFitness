import { z } from 'zod';
import { calendarDaySchema } from './calendarDay.zod.ts';

/** Every value read from a body composition result sheet, in display order. */
export const BODY_SCAN_FIELDS = [
  'weight',
  'body_fat_percentage',
  'body_fat_mass',
  'skeletal_muscle_mass',
  'total_body_water',
  'visceral_fat_level',
  'visceral_fat_area',
  'bmr',
  'lean_body_mass',
  'dry_lean_mass',
  'intracellular_water',
  'extracellular_water',
  'ecw_tbw_ratio',
  'smi',
] as const;

export const bodyScanFieldSchema = z.enum(BODY_SCAN_FIELDS);
export type BodyScanField = z.infer<typeof bodyScanFieldSchema>;

export const bodyScanMassUnitSchema = z.enum(['kg', 'lb']);
export type BodyScanMassUnit = z.infer<typeof bodyScanMassUnitSchema>;

/** POST /api/v2/body-composition/scan */
export const bodyCompositionScanRequestSchema = z.object({
  /** Base64 of the PDF or image; the server's own limits are tighter. */
  document: z.string().min(1).max(20_000_000),
  mime_type: z.string().min(1),
});

export const bodyCompositionScanSchema = z.object({
  /** The day of the test, or null when the sheet does not show one. */
  test_date: calendarDaySchema.nullable(),
  /**
   * Set when the printed date can be read two ways ("05.02.2025" is 5 February
   * or May 2), so the person has to say which one is right.
   */
  alternative_date: calendarDaySchema.nullable(),
  /** The unit of every mass on the sheet, or null when it could not be read. */
  mass_unit: bodyScanMassUnitSchema.nullable(),
  /** Numbers as printed; masses are in `mass_unit`. */
  values: z.partialRecord(bodyScanFieldSchema, z.number().positive()),
});

export const bodyCompositionScanResponseSchema = z.object({
  scan: bodyCompositionScanSchema,
  /** A PDF's first scanned page, to compare with. Never stored. */
  page_image: z
    .object({ data: z.string(), mime_type: z.literal('image/jpeg') })
    .nullable(),
});

/** The custom measurement a value goes to: one that exists, or a new one. */
export const bodyScanDestinationSchema = z.union([
  z.object({ category_id: z.uuid() }),
  // custom_categories.name is VARCHAR(50).
  z.object({ name: z.string().trim().min(1).max(50) }),
]);
export type BodyScanDestination = z.infer<typeof bodyScanDestinationSchema>;

/** One reviewed value. Masses are in kg, whatever the sheet printed. */
export const bodyCompositionImportItemSchema = z.object({
  field: bodyScanFieldSchema,
  value: z.number().positive(),
  /** Replace a different value already logged that day; otherwise it is kept. */
  replace: z.boolean().default(false),
  /**
   * For values kept as custom measurements. Left out, the one remembered from
   * an earlier scan or with the usual name is used.
   */
  destination: bodyScanDestinationSchema.optional(),
});

/** POST /api/v2/body-composition/import */
export const importBodyCompositionBodySchema = z.object({
  entry_date: calendarDaySchema,
  items: z
    .array(bodyCompositionImportItemSchema)
    .min(1)
    .max(BODY_SCAN_FIELDS.length)
    .refine(
      (items) => new Set(items.map((i) => i.field)).size === items.length,
      { message: 'Each field can be sent once' }
    ),
});

export const importBodyCompositionResponseSchema = z.object({
  saved: z.array(bodyScanFieldSchema),
  /** Fields left alone because the day already holds a different value. */
  kept: z.array(bodyScanFieldSchema),
});

export type BodyCompositionScan = z.infer<typeof bodyCompositionScanSchema>;
export type BodyCompositionScanResponse = z.infer<
  typeof bodyCompositionScanResponseSchema
>;
export type BodyCompositionImportItem = z.infer<
  typeof bodyCompositionImportItemSchema
>;
export type ImportBodyCompositionBody = z.infer<
  typeof importBodyCompositionBodySchema
>;
export type ImportBodyCompositionResponse = z.infer<
  typeof importBodyCompositionResponseSchema
>;
