import {
  immunizationExtractionSchema,
  type ImmunizationExtraction,
  type ImmunizationReviewReason,
  type ImmunizationScanRecord,
  type ImmunizationResponse,
} from '@workspace/shared';
import { isShotRecorded } from '../utils/immunizationSameShot.js';
import {
  extractDocumentJson,
  type DocumentScanErrorCategory,
} from './documentScanService.js';

const IMMUNIZATION_PROMPT =
  'Read this vaccine or immunization record and return a JSON object with one field: ' +
  'records (array, one entry for every vaccine that was GIVEN, in the order printed). ' +
  'Each record has vaccine_name (string, the vaccine as printed, e.g. "Influenza", "Tdap", "COVID-19"), ' +
  'administered_on (string YYYY-MM-DD, the date it was given; null when no date is shown or it cannot be read), ' +
  'dose_number (integer, which dose of a series it was; null when not shown), ' +
  'lot_number (string, null when not shown), ' +
  'administered_by (string, the pharmacy, clinic or person who gave it; null when not shown), ' +
  'site (string, such as "Left arm"; null when not shown), ' +
  'hard_to_read (boolean, true when you are not sure you read the vaccine name or the date correctly, as with unclear handwriting). ' +
  'Leave out vaccines that are only recommended, declined or due in the future, and leave out patient details. ' +
  'Never invent a value that is not printed. Return only the JSON object, no other text.';

// A one-line vaccine record is about 70 characters, so the lab report minimum
// (80) would reject it as a scan.
const MIN_VACCINE_PDF_TEXT_CHARS = 20;

export type ImmunizationScanErrorCategory = DocumentScanErrorCategory;

export type ExtractImmunizationsResult =
  | { success: true; extraction: ImmunizationExtraction; textOnly?: true }
  | {
      success: false;
      category: ImmunizationScanErrorCategory;
      error: string;
    };

const asText = (value: unknown, max?: number): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  // Over the contract's length: null, so one long field never fails the list.
  return text === '' || (max !== undefined && text.length > max) ? null : text;
};

function asDate(value: unknown): string | null {
  const text = asText(value);
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== text
    ? null
    : text;
}

function asDose(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 20
    ? n
    : null;
}

/**
 * Which dates do not fit between the dated records printed just before and
 * after. Records mostly run oldest to newest or the other way round, but a
 * booklet starts over with each section, so a date is only suspect when its
 * neighbors run in the document's direction and it lies outside them. The
 * first and last date have one neighbor, so they are suspect when they go
 * against the direction the next two dates run in.
 */
function outOfOrder(dates: (string | null)[]): Set<number> {
  const dated = dates.flatMap((date, index) => (date ? [{ date, index }] : []));
  const steps = dated
    .slice(1)
    .map(({ date }, i) => date.localeCompare(dated[i]!.date));
  const rises = steps.filter((step) => step > 0).length;
  const falls = steps.filter((step) => step < 0).length;
  // Oldest first, whichever way the document runs.
  const run = falls > rises ? [...dated].reverse() : dated;
  const suspects = new Set<number>();
  for (let i = 1; i < run.length - 1; i += 1) {
    const before = run[i - 1]!.date;
    const after = run[i + 1]!.date;
    const { date, index } = run[i]!;
    if (before <= after && (date < before || date > after)) suspects.add(index);
  }
  if (run.length >= 3) {
    const [first, second, third] = run as [Dated, Dated, Dated];
    if (
      first.date > second.date &&
      second.date <= third.date &&
      !suspects.has(second.index)
    ) {
      suspects.add(first.index);
    }
    const [last, previous, beforePrevious] = run.slice(-3).reverse() as [
      Dated,
      Dated,
      Dated,
    ];
    if (
      last.date < previous.date &&
      beforePrevious.date <= previous.date &&
      !suspects.has(previous.index)
    ) {
      suspects.add(last.index);
    }
  }
  return suspects;
}

interface Dated {
  date: string;
  index: number;
}

/**
 * Shapes a model's JSON into the extraction contract. A record without a name
 * is dropped, and so is one dated after `today` (the person's day, when
 * given); one without a real date is kept only when `includeUndated` is set.
 * Loose optional values become null. Returns null when nothing usable is left.
 */
export function normalizeImmunizations(
  raw: unknown,
  today?: string,
  includeUndated = false
): ImmunizationExtraction | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const source = raw as Record<string, unknown>;
  const records = (Array.isArray(source.records) ? source.records : []).flatMap(
    (row: unknown) => {
      if (typeof row !== 'object' || row === null) return [];
      const item = row as Record<string, unknown>;
      const vaccine_name = asText(item.vaccine_name, 200);
      const administered_on = asDate(item.administered_on);
      if (!vaccine_name || (!administered_on && !includeUndated)) return [];
      // A vaccine not given yet (a booked appointment) is not a record.
      if (today && administered_on && administered_on > today) return [];
      return [
        {
          vaccine_name,
          administered_on,
          dose_number: asDose(item.dose_number),
          lot_number: asText(item.lot_number, 80),
          administered_by: asText(item.administered_by, 200),
          site: asText(item.site, 80),
          hard_to_read: item.hard_to_read === true,
        },
      ];
    }
  );
  const suspects = outOfOrder(records.map((record) => record.administered_on));
  const parsed = immunizationExtractionSchema.safeParse({
    records: records.map(({ hard_to_read, ...record }, index) => {
      const review_reasons: ImmunizationReviewReason[] = [
        ...(hard_to_read ? (['hard_to_read'] as const) : []),
        ...(suspects.has(index) ? (['out_of_order'] as const) : []),
      ];
      return review_reasons.length > 0 ? { ...record, review_reasons } : record;
    }),
  });
  return parsed.success && parsed.data.records.length > 0 ? parsed.data : null;
}

/**
 * Marks each record the person already has: the same shot as one on file (see
 * `isSameImmunizationShot`), so a second shot of one vaccine on a day with a
 * different lot or dose is not flagged.
 */
export function flagAlreadyRecorded(
  extraction: ImmunizationExtraction,
  existing: (Pick<ImmunizationResponse, 'vaccine_name' | 'administered_on'> &
    Partial<Pick<ImmunizationResponse, 'dose_number' | 'lot_number'>>)[]
): ImmunizationScanRecord[] {
  return extraction.records.map((record) => ({
    ...record,
    already_recorded:
      record.administered_on !== null &&
      isShotRecorded(existing, {
        ...record,
        administered_on: record.administered_on,
      }),
  }));
}

export async function extractImmunizations(
  base64Document: string,
  mimeType: string,
  userId: string,
  actorIsAdmin = false,
  today?: string,
  includeUndated = false
): Promise<ExtractImmunizationsResult> {
  const read = await extractDocumentJson({
    base64Document,
    mimeType,
    userId,
    actorIsAdmin,
    prompt: IMMUNIZATION_PROMPT,
    textHeading: 'Vaccine record text:',
    noun: 'record',
    items: 'vaccines',
    logLabel: 'Immunization scan',
    minPdfTextChars: MIN_VACCINE_PDF_TEXT_CHARS,
    // Vaccination booklets are often scans with handwritten dates.
    sendScannedPages: true,
  });
  if (!read.success) return read;
  const extraction = normalizeImmunizations(read.json, today, includeUndated);
  if (!extraction) {
    return {
      success: false,
      category: 'parse_error',
      error: 'No vaccines could be read from the record',
    };
  }
  return {
    success: true,
    extraction,
    ...(read.textOnly && { textOnly: true }),
  };
}
