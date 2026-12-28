import { z } from 'zod';

/** Retail product codes (UPC-A, EAN-8, EAN-13, GTIN-14): 8 to 14 digits. */
export const GTIN_PATTERN = /^\d{8,14}$/;

/**
 * Store labels such as Amazon FNSKU (`X00157JH7R`, Code 128) or Code 39:
 * 4 to 48 characters after uppercasing, letters and digits plus `-` and `.`.
 * No spaces, `/`, `$`, `%` or `+`, so the value is always safe in a URL path.
 */
export const OTHER_BARCODE_PATTERN = /^[A-Z0-9][A-Z0-9.-]{3,47}$/;

export type BarcodeKind = 'gtin' | 'other';

/**
 * Trim and uppercase a barcode; a 12-digit UPC-A becomes its 13-digit EAN-13
 * form so both spellings find the same food. Letters are never padded.
 */
export function normalizeBarcodeValue(raw: string): string {
  const value = raw.trim().toUpperCase();
  return /^\d{12}$/.test(value) ? `0${value}` : value;
}

export function isGtinBarcode(value: string): boolean {
  return GTIN_PATTERN.test(value);
}

/**
 * Sorts a typed or scanned code into a GTIN (8 to 14 digits, looked up in the
 * local library and with providers) or an other code (looked up only among
 * foods the person can see). Returns null when it is neither.
 */
export function parseBarcode(
  raw: string
): { value: string; kind: BarcodeKind } | null {
  const value = normalizeBarcodeValue(raw);
  if (GTIN_PATTERN.test(value)) return { value, kind: 'gtin' };
  if (OTHER_BARCODE_PATTERN.test(value)) return { value, kind: 'other' };
  return null;
}

/** A GTIN or an other code; the value is left as typed (callers normalise). */
export const barcodeValueSchema = z
  .string()
  .trim()
  .refine((raw) => parseBarcode(raw) !== null, {
    message: 'Barcode must be 8 to 14 digits, or 4 to 48 letters and digits', // i18n-ignore
  });
