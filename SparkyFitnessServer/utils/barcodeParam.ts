import { parseBarcode, type BarcodeKind } from '@workspace/shared';

export const INVALID_BARCODE_MESSAGE =
  'Invalid barcode format. Use 8 to 14 digits, or 4 to 48 letters and digits.';

/**
 * Reads a barcode from a route parameter. A GTIN keeps the digits as sent (the
 * providers handle the UPC-A / EAN-13 forms); any other code is uppercased.
 * Returns null when the value is neither.
 */
export function parseBarcodeParam(
  raw: string
): { barcode: string; kind: BarcodeKind } | null {
  const parsed = parseBarcode(raw);
  if (!parsed) return null;
  return {
    barcode: parsed.kind === 'gtin' ? raw.trim() : parsed.value,
    kind: parsed.kind,
  };
}
