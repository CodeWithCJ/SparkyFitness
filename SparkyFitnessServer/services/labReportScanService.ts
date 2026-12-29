import {
  extractDocumentJson,
  type DocumentScanErrorCategory,
} from './documentScanService.js';
import {
  findLabMarkerPreset,
  isDayString,
  labReportExtractionSchema,
  type LabReportExtraction,
  type LabReportScanResult,
} from '@workspace/shared';

export { MAX_IMAGE_PIXELS, MAX_PDF_PAGES } from './documentScanService.js';

const LAB_REPORT_PROMPT =
  'Read this lab report and return a JSON object with these fields: ' +
  'lab_name (string, the lab or clinic that ran the tests), ' +
  'collected_on (string YYYY-MM-DD, the date the sample was COLLECTED, not the date it was reported or printed; null when not shown), ' +
  'fasting (boolean, true when the report says the patient was fasting, e.g. "Fasting: Yes" or "Fasting: Y", false when it says not fasting, e.g. "Fasting: No" or "Non-fasting"; null when it does not say), ' +
  'results (array, one entry for every test line that has a NUMERIC result, in the order printed). ' +
  'Each result has name (string, the test name as printed, without the value), ' +
  'value (number, the result), unit (string, as printed, e.g. "mg/dL", "%", "ng/mL"), ' +
  'ref_low (number, the lower bound of the printed reference range), ' +
  'ref_high (number, the upper bound of the printed reference range), ' +
  'fasting (boolean, true when the report marks this test as fasting, e.g. "Glucose, Fasting" or an "F" fasting flag beside it, false when it marks it non-fasting or random; null otherwise). ' +
  'For a range written "<200" use ref_low null and ref_high 200; for ">40" use ref_low 40 and ref_high null; ' +
  'for "4.0 - 5.6" use ref_low 4.0 and ref_high 5.6. ' +
  'Use the reference range printed on the report, never one from your own knowledge: use null when none is printed. ' +
  'Leave out lines without a number (such as "Negative" or "Normal"), flags, comments and patient details. ' +
  'Return only the JSON object, no other text.';

export type LabReportScanErrorCategory = DocumentScanErrorCategory;

export type ExtractLabReportResult =
  | { success: true; report: LabReportExtraction }
  | {
      success: false;
      category: LabReportScanErrorCategory;
      error: string;
    };

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/**
 * Reads a number the model wrote as a string. A comma is a decimal separator
 * when it is the only one, unless it is a thousands separator: three digits
 * follow it and the whole part is one to three digits without a leading zero
 * ("1,130" is 1130, but "5,4", "0,007" and "1234,567" are decimals). Several
 * commas are all thousands separators ("1,234,567"). With both a comma and a dot, whichever comes last is the
 * decimal separator ("1.234,5" is 1234.5, "1,234.5" is 1234.5).
 */
function parseNumberText(value: string): number | null {
  const text = value.replace(/[\s\u00A0\u202F]/g, '');
  // Number('') is 0, so a blank must not become a measured zero.
  if (text === '') return null;
  const commas = text.split(',').length - 1;
  let normalized = text;
  if (commas > 0 && text.includes('.')) {
    normalized =
      text.lastIndexOf(',') > text.lastIndexOf('.')
        ? text.replace(/\./g, '').replace(',', '.')
        : text.replace(/,/g, '');
  } else if (commas === 1) {
    const at = text.indexOf(',');
    const whole = text.slice(0, at);
    const digitsAfter = text.length - at - 1;
    // Thousands groups follow a whole part of one to three digits that does
    // not start with a zero, so "0,007" and ",007" are decimals.
    const thousands = digitsAfter === 3 && /^[1-9]\d{0,2}$/.test(whole);
    normalized = thousands ? text.replace(',', '') : text.replace(',', '.');
  } else if (commas > 1) {
    normalized = text.replace(/,/g, '');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function asNumber(value: unknown): number | null {
  const n = typeof value === 'string' ? parseNumberText(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

/** A yes/no the model may write as a boolean, a word or a letter; null when unsure. */
function asFasting(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  const text = asText(value)?.toLowerCase();
  if (!text) return null;
  if (['true', 'yes', 'y', 'fasting'].includes(text)) return true;
  if (
    ['false', 'no', 'n', 'non-fasting', 'nonfasting', 'random'].includes(text)
  )
    return false;
  return null;
}

const calendarDay = (year: number, month: number, day: number) => {
  const text = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isDayString(text) ? text : null;
};

/**
 * The collection date as `YYYY-MM-DD`. Models often copy the date as printed
 * instead of converting it, so a numeric date with the year last is read when
 * only one order is possible ("12/20/2026" and "20/12/2026", but not
 * "04/05/2026", which could be April or May). Null when unsure: the person is
 * then asked for the date.
 */
function asDate(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\d{1,2}:.*)?$/.exec(
    text
  );
  if (iso) return calendarDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const printed = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?:,? \d{1,2}:.*)?$/.exec(
    text
  );
  if (!printed) return null;
  const [first, second, year] = [printed[1], printed[3], printed[4]].map(
    Number
  ) as [number, number, number];
  const monthFirst = calendarDay(year, first, second);
  const dayFirst = calendarDay(year, second, first);
  if (monthFirst && dayFirst && monthFirst !== dayFirst) return null;
  return monthFirst ?? dayFirst;
}

/**
 * Shapes a model's JSON into the extraction contract: loose values are
 * coerced, and a result without a name or a numeric value is dropped. A range
 * whose bounds are reversed is discarded rather than trusted. Returns null when
 * nothing usable is left.
 */
export function normalizeLabReport(raw: unknown): LabReportExtraction | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const source = raw as Record<string, unknown>;
  const results = (Array.isArray(source.results) ? source.results : []).flatMap(
    (row: unknown) => {
      if (typeof row !== 'object' || row === null) return [];
      const item = row as Record<string, unknown>;
      const name = asText(item.name);
      const value = asNumber(item.value);
      if (!name || value === null) return [];
      let low = asNumber(item.ref_low);
      let high = asNumber(item.ref_high);
      if (low !== null && high !== null && low > high) {
        low = null;
        high = null;
      }
      return [
        {
          name,
          value,
          unit: asText(item.unit),
          ref_low: low,
          ref_high: high,
          fasting: asFasting(item.fasting),
        },
      ];
    }
  );
  const parsed = labReportExtractionSchema.safeParse({
    lab_name: asText(source.lab_name),
    collected_on: asDate(source.collected_on),
    fasting: asFasting(source.fasting),
    results,
  });
  return parsed.success && parsed.data.results.length > 0 ? parsed.data : null;
}

/** Adds the known marker each result's name refers to. */
export function matchLabReportResults(
  report: LabReportExtraction
): LabReportScanResult[] {
  return report.results.map((result) => ({
    ...result,
    marker_key: findLabMarkerPreset(result.name)?.key ?? null,
  }));
}

async function extractLabReport(
  base64Document: string,
  mimeType: string,
  userId: string,
  actorIsAdmin = false
): Promise<ExtractLabReportResult> {
  const read = await extractDocumentJson({
    base64Document,
    mimeType,
    userId,
    actorIsAdmin,
    prompt: LAB_REPORT_PROMPT,
    textHeading: 'Lab report text:',
    noun: 'report',
    items: 'results',
    logLabel: 'Lab report scan',
  });
  if (!read.success) return read;
  const report = normalizeLabReport(read.json);
  if (!report) {
    return {
      success: false,
      category: 'parse_error',
      error: 'No lab results could be read from the report',
    };
  }
  return { success: true, report };
}

export { extractLabReport };
export default { extractLabReport };
