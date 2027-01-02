import {
  BODY_SCAN_FIELDS,
  bodyCompositionScanSchema,
  readPrintedTestDate,
  type BodyCompositionScanResponse,
  type BodyScanField,
  type BodyScanMassUnit,
} from '@workspace/shared';
import {
  extractDocumentJson,
  type DocumentScanErrorCategory,
} from './documentScanService.js';

const BODY_COMPOSITION_PROMPT =
  'Read this body composition result sheet (from a device such as InBody or Tanita) and return a JSON object. ' +
  'Fields: test_date_printed (string, the date of this test exactly as printed, without the time), ' +
  'test_date (string YYYY-MM-DD, your reading of that date), ' +
  'mass_unit ("kg" or "lb", the unit the sheet uses for weights), ' +
  'weight, body_fat_percentage, body_fat_mass, skeletal_muscle_mass, total_body_water, ' +
  'visceral_fat_level, visceral_fat_area (in cm²), bmr (basal metabolic rate in kcal), ' +
  'lean_body_mass, dry_lean_mass, intracellular_water, extracellular_water, ' +
  'ecw_tbw_ratio and smi (skeletal muscle index in kg/m²), each a number or null. ' +
  'Give masses in the unit printed; total body water printed in litres counts as kg. ' +
  'Read only the current test. Ignore history or progress charts of earlier tests, ' +
  'target, goal or "control" sections (how much to gain or lose), normal ranges, segmental results, ' +
  'and pages that only explain how to read the sheet. None of these values is ever negative. ' +
  'Use skeletal muscle mass only when the sheet labels it so; never put total muscle mass or lean mass there. ' +
  'Leave out patient details. Use null for anything not printed or not readable; never guess or work a value out. ' +
  'Return only the JSON object, no other text.';

export type ScanBodyCompositionResult =
  | ({ success: true } & BodyCompositionScanResponse)
  | {
      success: false;
      category: DocumentScanErrorCategory;
      error: string;
    };

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** A positive number, also from "71,7" or "29.9 %". */
function asPositive(value: unknown): number | null {
  let n = value;
  if (typeof value === 'string') {
    // Trimmed first: whitespace on both sides of the optional unit would
    // backtrack quadratically.
    const match = /^(\d+(?:[.,]\d+)?)(?:\s*[a-z%²]+[0-9]?)?$/i.exec(
      value.trim()
    );
    n = match?.[1] ? Number(match[1].replace(',', '.')) : null;
  }
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

function asMassUnit(value: unknown): BodyScanMassUnit | null {
  const unit = asText(value)?.toLowerCase();
  if (unit === 'kg') return 'kg';
  return unit === 'lb' || unit === 'lbs' ? 'lb' : null;
}

export function normalizeBodyCompositionScan(
  json: unknown,
  today: string
): BodyCompositionScanResponse['scan'] {
  const raw = asRecord(json);
  const values: Partial<Record<BodyScanField, number>> = {};
  for (const field of BODY_SCAN_FIELDS) {
    const value = asPositive(raw[field]);
    if (value !== null) values[field] = value;
  }
  const { date, alternative } = readPrintedTestDate(
    asText(raw['test_date_printed']),
    asText(raw['test_date']),
    today
  );
  return bodyCompositionScanSchema.parse({
    test_date: date,
    alternative_date: alternative,
    mass_unit: asMassUnit(raw['mass_unit']),
    values,
  });
}

/** Reads a sheet with the person's AI provider. Nothing is stored. */
export async function scanBodyCompositionSheet(options: {
  base64Document: string;
  mimeType: string;
  userId: string;
  actorIsAdmin: boolean;
  today: string;
}): Promise<ScanBodyCompositionResult> {
  const { today, ...document } = options;
  const result = await extractDocumentJson({
    ...document,
    prompt: BODY_COMPOSITION_PROMPT,
    textHeading: 'Result sheet text:',
    noun: 'result sheet',
    items: 'your results',
    logLabel: 'Body composition scan',
    sendScannedPages: true,
    scannedPagesNeedImages: true,
  });
  if (!result.success) return result;
  const scan = normalizeBodyCompositionScan(result.json, today);
  if (Object.keys(scan.values).length === 0) {
    return {
      success: false,
      category: 'no_content',
      error: 'No body composition values were found on this sheet',
    };
  }
  return {
    success: true,
    scan,
    page_image: result.pageImage
      ? { data: result.pageImage.base64, mime_type: 'image/jpeg' }
      : null,
  };
}
