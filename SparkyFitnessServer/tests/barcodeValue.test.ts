import { describe, expect, it } from 'vitest';
import {
  barcodeValueSchema,
  isGtinBarcode,
  normalizeBarcodeValue,
  parseBarcode,
} from '@workspace/shared';

describe('parseBarcode', () => {
  it('sorts an Amazon FNSKU into other', () => {
    expect(parseBarcode('X00157JH7R')).toEqual({
      value: 'X00157JH7R',
      kind: 'other',
    });
  });

  it('uppercases a typed label code', () => {
    expect(parseBarcode('  x00157jh7r ')).toEqual({
      value: 'X00157JH7R',
      kind: 'other',
    });
  });

  it('pads a 12-digit UPC-A to EAN-13 and keeps it a GTIN', () => {
    expect(parseBarcode('012345678905')).toEqual({
      value: '0012345678905',
      kind: 'gtin',
    });
  });

  it('never pads a 12-character label', () => {
    expect(normalizeBarcodeValue('abcdef123456')).toBe('ABCDEF123456');
  });

  it.each(['12345678', '3017620422003', '12345678901234'])(
    'treats %s as a GTIN',
    (code) => {
      expect(parseBarcode(code)?.kind).toBe('gtin');
      expect(isGtinBarcode(code)).toBe(true);
    }
  );

  it('treats 4 to 7 and 15+ digit codes as other (local only)', () => {
    expect(parseBarcode('1234')?.kind).toBe('other');
    expect(parseBarcode('1234567')?.kind).toBe('other');
    expect(parseBarcode('123456789012345')?.kind).toBe('other');
  });

  it.each(['', 'ab', '123', 'X 1', 'A/B123', 'A+B123', 'A'.repeat(49)])(
    'rejects %j',
    (code) => {
      expect(parseBarcode(code)).toBeNull();
    }
  );

  it('accepts the 4 and 48 character limits and - and .', () => {
    expect(parseBarcode('AB-1')?.kind).toBe('other');
    expect(parseBarcode('A.B-' + 'C'.repeat(44))?.kind).toBe('other');
  });
});

describe('barcodeValueSchema', () => {
  it('accepts both kinds and rejects the rest', () => {
    expect(barcodeValueSchema.safeParse('X00157JH7R').success).toBe(true);
    expect(barcodeValueSchema.safeParse('3017620422003').success).toBe(true);
    expect(barcodeValueSchema.safeParse('X 1').success).toBe(false);
  });
});
