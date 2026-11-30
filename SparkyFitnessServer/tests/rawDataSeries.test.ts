import { describe, expect, it } from 'vitest';
import {
  RAW_STRESS_DATA_CATEGORY_NAME,
  isRawSeriesCategory,
  isRawSeriesValue,
} from '@workspace/shared';

// What Garmin stores today: a JS array written straight into a text column,
// which PostgreSQL turns into an array literal of quoted JSON objects.
const postgresArrayLiteral = `{${Array.from(
  { length: 20 },
  (_, i) => `"{\\"timestamp\\":${1780000000000 + i * 180000},\\"value\\":30}"`
).join(',')}}`;
const jsonSeries = JSON.stringify(
  Array.from({ length: 20 }, (_, i) => [1780000000000 + i * 180000, 30])
);

describe('isRawSeriesCategory', () => {
  it('matches the Garmin category by name, whatever its unit', () => {
    expect(isRawSeriesCategory({ name: RAW_STRESS_DATA_CATEGORY_NAME })).toBe(
      true
    );
    expect(
      isRawSeriesCategory({ name: 'Raw Stress Data', measurement_type: 'text' })
    ).toBe(true);
  });

  it('matches any category with the JSON unit, in any case', () => {
    expect(
      isRawSeriesCategory({ name: 'Other series', measurement_type: ' json ' })
    ).toBe(true);
  });

  it('leaves ordinary categories alone', () => {
    expect(isRawSeriesCategory({ name: 'HRV', measurement_type: 'ms' })).toBe(
      false
    );
    expect(
      isRawSeriesCategory({ name: 'Notes', measurement_type: 'N/A' })
    ).toBe(false);
    expect(isRawSeriesCategory({ name: 'raw stress data' })).toBe(false);
    expect(isRawSeriesCategory(null)).toBe(false);
    expect(isRawSeriesCategory(undefined)).toBe(false);
  });
});

describe('isRawSeriesValue', () => {
  it('is true for any value of a raw series category', () => {
    expect(
      isRawSeriesValue('[]', {
        name: 'Raw Stress Data',
        measurement_type: 'JSON',
      })
    ).toBe(true);
  });

  it('recognises a long series stored under an ordinary category', () => {
    expect(postgresArrayLiteral.length).toBeGreaterThan(200);
    expect(isRawSeriesValue(postgresArrayLiteral, { name: 'Renamed' })).toBe(
      true
    );
    expect(isRawSeriesValue(`  ${jsonSeries}`, null)).toBe(true);
  });

  it('keeps short or ordinary text and numbers', () => {
    expect(isRawSeriesValue('[1,2,3]', { name: 'Notes' })).toBe(false);
    expect(isRawSeriesValue('x'.repeat(300), { name: 'Notes' })).toBe(false);
    expect(
      isRawSeriesValue('42.5', { name: 'HRV', measurement_type: 'ms' })
    ).toBe(false);
    expect(isRawSeriesValue(42, undefined)).toBe(false);
    expect(isRawSeriesValue(null, undefined)).toBe(false);
  });
});
