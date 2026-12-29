import { describe, expect, it } from 'vitest';
import {
  manageCheckinInput,
  manageCheckinSchema,
} from '../ai/tools/schemas/checkin.js';
import {
  UpsertCheckInBodySchema,
  UpdateCheckInBodySchema,
} from '../schemas/measurementSchemas.js';

// The check-in body schemas are .loose(), so an undeclared field still reaches
// the repository — it just skips coercion on the way. That is how the
// smart-scale columns originally shipped: writes worked, but a bad value
// surfaced as a 500 from the numeric(5,2) column instead of a 400 from the
// route. These assert the three are declared and coerced like their siblings.
const SMART_SCALE_FIELDS = [
  'muscle_mass_kg',
  'bone_mass_kg',
  'body_water_percentage',
  'bmr',
] as const;

describe('check-in body schemas cover smart-scale composition', () => {
  it.each(SMART_SCALE_FIELDS)('accepts a numeric %s on upsert', (field) => {
    const testValue = field === 'bmr' ? 1650.5 : 34.2;
    const result = UpsertCheckInBodySchema.safeParse({
      entry_date: '2026-07-31',
      [field]: testValue,
    });

    expect(result.success).toBe(true);
    expect(result.data?.[field]).toBe(testValue);
  });

  it.each(SMART_SCALE_FIELDS)(
    'coerces a numeric string %s rather than passing it through raw',
    (field) => {
      const testValue = field === 'bmr' ? 1650.5 : 34.2;
      const result = UpsertCheckInBodySchema.safeParse({
        entry_date: '2026-07-31',
        [field]: testValue.toString(),
      });

      expect(result.success).toBe(true);
      expect(result.data?.[field]).toBe(testValue);
    }
  );

  it.each(SMART_SCALE_FIELDS)(
    'rejects a non-numeric %s at the route boundary',
    (field) => {
      const result = UpsertCheckInBodySchema.safeParse({
        entry_date: '2026-07-31',
        [field]: 'abc',
      });

      expect(result.success).toBe(false);
    }
  );

  it.each(SMART_SCALE_FIELDS)(
    'allows null for %s so a recorded value can be cleared',
    (field) => {
      const result = UpsertCheckInBodySchema.safeParse({
        entry_date: '2026-07-31',
        [field]: null,
      });

      expect(result.success).toBe(true);
      expect(result.data?.[field]).toBeNull();
    }
  );

  it.each(SMART_SCALE_FIELDS)(
    'declares %s on the update schema too',
    (field) => {
      const result = UpdateCheckInBodySchema.safeParse({ [field]: 'abc' });

      expect(result.success).toBe(false);
    }
  );

  // Coercion alone let a direct API call store a negative mass or a body-water
  // percentage above 100 in the numeric(5,2) column. The other two write paths
  // already bound these, so the route has to as well.
  it.each(SMART_SCALE_FIELDS)('rejects a negative %s', (field) => {
    const result = UpsertCheckInBodySchema.safeParse({
      entry_date: '2026-07-31',
      [field]: -1,
    });

    expect(result.success).toBe(false);
  });

  it.each([
    ['muscle_mass_kg', 1000],
    ['bone_mass_kg', 1000],
    ['body_water_percentage', 101],
    ['bmr', 599],
    ['bmr', 6001],
    ['bmr', 350],
  ] as const)('rejects an out-of-range %s of %s', (field, value) => {
    expect(
      UpsertCheckInBodySchema.safeParse({
        entry_date: '2026-07-31',
        [field]: value,
      }).success
    ).toBe(false);
    expect(UpdateCheckInBodySchema.safeParse({ [field]: value }).success).toBe(
      false
    );
  });

  it('still accepts the boundary values', () => {
    const result = UpsertCheckInBodySchema.safeParse({
      entry_date: '2026-07-31',
      muscle_mass_kg: 999.99,
      bone_mass_kg: 0,
      body_water_percentage: 100,
      bmr: 600,
    });

    expect(result.success).toBe(true);
  });
});

describe.each([
  ['POST', UpsertCheckInBodySchema],
  ['PUT', UpdateCheckInBodySchema],
] as const)('%s check-in input', (_, schema) => {
  const entry_date = '2026-07-31';
  it.each([
    { weight: -1 },
    { weight: '0' },
    { body_fat_percentage: 101 },
    { body_fat_percentage: '-2' },
    { body_fat_percentage: 0 },
  ])('rejects values outside the health import bounds %o', (values) => {
    expect(schema.safeParse({ entry_date, ...values }).success).toBe(false);
  });
  it('preserves a queued edit without overwriting readings with legacy zeros', () => {
    expect(
      schema.parse({
        entry_date,
        weight: '0',
        body_fat_percentage: 0,
        waist: '82',
      })
    ).toStrictEqual({ entry_date, waist: 82 });
  });
  it('rejects empty updates and omits blank resting heart rates', () => {
    expect(
      schema.safeParse({ entry_date, resting_heart_rate: ' ', weight: '' })
        .success
    ).toBe(false);
    expect(
      schema.parse({ entry_date, resting_heart_rate: ' ', waist: null })
    ).toStrictEqual({ entry_date, waist: null });
    expect(
      schema.parse({ entry_date, resting_heart_rate: '60' })
    ).toStrictEqual({ entry_date, resting_heart_rate: 60 });
    for (const pulse of [24, 251, 70.5])
      expect(
        schema.safeParse({ entry_date, resting_heart_rate: pulse }).success
      ).toBe(false);
  });
  it('preserves numeric strings, explicit null and omitted fields', () => {
    expect(
      schema.parse({
        entry_date,
        weight: ' 80.05 ',
        body_fat_percentage: '100',
        waist: null,
      })
    ).toStrictEqual({
      entry_date,
      weight: 80.05,
      body_fat_percentage: 100,
      waist: null,
    });
  });
  it('removes blank keys before the repository can bind them as SQL NULL', () => {
    expect(
      schema.parse({
        entry_date,
        weight: '',
        body_water_percentage: '',
        body_fat_percentage: '  ',
        steps: '',
        waist: '86',
      })
    ).toStrictEqual({ entry_date, waist: 86 });
  });
});

describe('biometric tool validation', () => {
  it.each([{ weight: 0 }, { body_fat: 101 }, { body_fat: 0 }])(
    'applies the check-in bounds to %o',
    (values) => {
      for (const schema of [manageCheckinInput, manageCheckinSchema]) {
        const entry = { action: 'log_biometrics', entry_date: '2026-07-31' };
        expect(
          schema.safeParse({ ...entry, weight: 80, body_fat: 20 }).success
        ).toBe(true);
        expect(schema.safeParse({ ...entry, ...values }).success).toBe(false);
      }
    }
  );
});
