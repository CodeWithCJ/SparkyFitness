import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import measurementRepository from '../models/measurementRepository.js';
import { customMeasurementHandler } from '../services/healthDataHandlers.js';
import { processWithingsMeasures } from '../integrations/withings/withingsDataProcessor.js';
import { upsertCustomMeasurementLogic as upsertProviderCustomMeasurement } from '../utils/providerCustomMeasurement.js';
import {
  processGoogleDistance,
  processGoogleCoreTemperature,
} from '../integrations/googlehealth/googleHealthDataProcessor.js';
import { processFitbitCoreTemperature } from '../integrations/fitbit/fitbitDataProcessor.js';
import {
  areSameScaleCustomUnits,
  canonicalCustomStorageUnit,
  convertCustomMeasurement,
  isMetricStoredCustomUnit,
  isMetricStoredLengthUnit,
  isMetricStoredWeightUnit,
  isUnitLockedCustomCategory,
  isValidNumericMeasurementValue,
  isWebCanonicalMetricAlias,
} from '@workspace/shared';

const capturedBulkInsertRows: unknown[][][] = [];
vi.mock('pg-format', async (importOriginal) => {
  const actual = await importOriginal<{
    default: (...args: unknown[]) => string;
  }>();
  return {
    default: (sql: string, ...args: unknown[]) => {
      if (
        typeof sql === 'string' &&
        sql.includes('INSERT INTO custom_measurements') &&
        Array.isArray(args[0])
      ) {
        capturedBulkInsertRows.push(args[0] as unknown[][]);
      }
      return actual.default(sql, ...args);
    },
  };
});
vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

describe('Withings custom category unit changes (#4703)', () => {
  let category: {
    id: string;
    name: string;
    measurement_type: string;
    data_type: string;
    frequency: string;
    display_name: null;
  };
  let rows: Array<{
    id: string;
    category_id: string;
    value: string;
    date: string;
    source: string;
  }>;

  beforeEach(() => {
    vi.clearAllMocks();
    capturedBulkInsertRows.length = 0;
    category = {
      id: 'category',
      name: 'Fat Free Mass',
      measurement_type: 'kg',
      data_type: 'numeric',
      frequency: 'Daily',
      display_name: null,
    };
    rows = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('SELECT id, name, display_name'))
        return { rows: [category] };
      if (sql.startsWith('SELECT id FROM custom_categories')) {
        if (sql.includes('ANY($2::uuid[])')) {
          const ids = params[1] as string[];
          const matched = ids.includes(category.id)
            ? [{ id: category.id }]
            : [];
          return { rows: matched, rowCount: matched.length };
        }
        const matched = params[0] === category.id ? [{ id: category.id }] : [];
        return { rows: matched, rowCount: matched.length };
      }
      if (sql.startsWith('SELECT id, name, measurement_type, data_type'))
        return {
          rows: [
            {
              id: category.id,
              name: category.name,
              measurement_type: category.measurement_type,
              data_type: category.data_type,
            },
          ],
        };
      if (sql.startsWith('SELECT name, measurement_type, data_type')) {
        if (params[0] && params[0] !== category.id) return { rows: [] };
        return {
          rows: [
            {
              name: category.name,
              measurement_type: category.measurement_type,
              data_type: category.data_type,
            },
          ],
        };
      }
      if (sql.startsWith('SELECT measurement_type')) {
        if (params[0] && params[0] !== category.id) return { rows: [] };
        return {
          rows: [
            {
              measurement_type: category.measurement_type,
              data_type: category.data_type,
            },
          ],
        };
      }
      if (sql.startsWith('SELECT id, value FROM custom_measurements'))
        return {
          rows: rows
            .filter((row) => row.category_id === params[1])
            .map(({ id, value }) => ({ id, value })),
        };
      if (sql.startsWith('UPDATE custom_measurements cm')) {
        const ids = params[0] as string[];
        const values = params[1] as string[];
        rows.forEach((row) => {
          const i = ids.indexOf(row.id);
          if (i >= 0) row.value = values[i];
        });
        return { rows: [], rowCount: ids.length };
      }
      if (sql.startsWith('UPDATE custom_categories SET')) {
        if (typeof params[3] === 'string') {
          category.measurement_type = params[3];
        }
        return { rows: [category], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM custom_measurements')) {
        return {
          rows: rows
            .filter(
              (row) =>
                row.category_id === params[1] &&
                row.date === params[2] &&
                row.source === params[3]
            )
            .map(({ id }) => ({ id })),
        };
      }
      if (sql.includes('INSERT INTO custom_measurements')) {
        if (params.length === 0) {
          const batch = capturedBulkInsertRows.shift() ?? [];
          const inserted = batch.map((cols) => {
            const row = {
              id: String(rows.length + 1),
              category_id: String(cols[1] ?? ''),
              value: String(cols[2] ?? ''),
              date: String(cols[3] ?? ''),
              source: String(cols[11] ?? ''),
            };
            rows.push(row);
            return row;
          });
          return { rows: inserted, rowCount: inserted.length };
        }
        const row = {
          id: String(rows.length + 1),
          category_id: String(params[1]),
          value: String(params[2]),
          date: String(params[3]),
          source: String(params[8]),
        };
        rows.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (
        sql.includes('UPDATE custom_measurements') &&
        sql.includes('entry_timestamp')
      ) {
        const row = rows.find((item) => item.id === params[5])!;
        row.value = String(params[0]);
        return { rows: [row], rowCount: 1 };
      }
      return { rows: [], rowCount: 0, command: sql };
    });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);
  });

  const importMass = (value: number, date: number) =>
    processWithingsMeasures('user', 'user', [
      { category: 1, date, measures: [{ type: 5, value, unit: 0 }] },
    ]);

  it('converts readings and later Withings imports when editing kg to literal lb', async () => {
    await importMass(60, 1750000000);
    const updated = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'lb' }
    );
    expect(updated?.measurement_type).toBe('lb');
    expect(category.measurement_type).toBe('lb');
    expect(Number(rows[0].value)).toBeCloseTo(132.277, 2);

    await importMass(61, 1750086400);
    expect(rows).toHaveLength(2);
    expect(Number(rows[1].value)).toBeCloseTo(134.482, 2);
  });

  it.each(['lbs', 'st_lbs'])(
    'normalizes %s edits to canonical kg storage so Withings and manual Check-In readings stay consistent without double conversion',
    async (alias) => {
      await importMass(60, 1750000000);
      const updated = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { measurement_type: alias }
      );
      expect(updated?.measurement_type).toBe('kg');
      expect(category.measurement_type).toBe('kg');
      expect(Number(rows[0].value)).toBe(60);

      await importMass(61, 1750086400);
      expect(rows).toHaveLength(2);
      expect(Number(rows[1].value)).toBe(61);

      // Manual Check-In saves submit canonical kilograms on the same day.
      await measurementRepository.upsertCustomMeasurement(
        'user',
        'user',
        'category',
        60,
        '2025-06-15',
        0,
        '2025-06-15T00:00:00Z',
        null,
        'Daily',
        'manual',
        undefined,
        undefined,
        'kg'
      );
      expect(rows).toHaveLength(3);
      expect(Number(rows[2].value)).toBe(60);
    }
  );

  it('converts readings and later Withings imports when editing to a non-preference compatible unit like g', async () => {
    await importMass(60, 1750000000);
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'g' }
    );
    expect(category.measurement_type).toBe('g');
    expect(Number(rows[0].value)).toBe(60000);

    await importMass(61, 1750086400);
    expect(rows).toHaveLength(2);
    expect(Number(rows[1].value)).toBe(61000);
  });

  it.each(['lb', 'lbs'])(
    'preserves unchanged %s unit and existing values during display-name edits',
    async (existingUnit) => {
      category.measurement_type = existingUnit;
      rows = [
        {
          id: 'row-1',
          category_id: 'category',
          value: '150',
          date: '2025-06-15',
          source: 'manual',
        },
      ];
      const updated = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { display_name: 'Renamed Mass', measurement_type: existingUnit }
      );
      expect(updated?.measurement_type).toBe(existingUnit);
      expect(rows[0].value).toBe('150');
    }
  );

  it.each([
    ['lbs', 'kg', 60, 61],
    ['st_lbs', 'kg', 60, 61],
  ])(
    'keeps Withings metric imports working on web-relabeled %s categories and allows relabeling back to %s without converting',
    async (legacyUnit, canonicalUnit, initialKg, importedKg) => {
      category.measurement_type = legacyUnit;
      rows = [
        {
          id: 'web-1',
          category_id: 'category',
          value: String(initialKg),
          date: '2025-06-15',
          source: 'manual',
        },
      ];

      await importMass(importedKg, 1750086400);
      expect(rows).toHaveLength(2);
      expect(Number(rows[1].value)).toBe(importedKg);
      expect(log).not.toHaveBeenCalledWith(
        'warn',
        expect.stringContaining('incompatible')
      );

      const relabeled = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { measurement_type: canonicalUnit }
      );
      expect(relabeled?.measurement_type).toBe(canonicalUnit);
      expect(category.measurement_type).toBe(canonicalUnit);
      expect(rows[0].value).toBe(String(initialKg));
      expect(rows[1].value).toBe(String(importedKg));
    }
  );

  it.each(['inches', 'ft_in'])(
    'relabels metric-stored %s categories back to cm without converting and refuses converting to literal in while readings exist',
    async (legacyUnit) => {
      category.measurement_type = legacyUnit;
      rows = [
        {
          id: 'bicep-1',
          category_id: 'category',
          value: '38.1',
          date: '2025-06-15',
          source: 'manual',
        },
      ];

      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: 'in',
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
      expect(category.measurement_type).toBe(legacyUnit);
      expect(rows[0].value).toBe('38.1');

      const toCm = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { measurement_type: 'cm' }
      );
      expect(toCm?.measurement_type).toBe('cm');
      expect(rows[0].value).toBe('38.1');

      // Once empty, editing a legacy inches category to literal `in` is allowed.
      category.measurement_type = legacyUnit;
      rows = [];
      const emptyToIn = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { measurement_type: 'in' }
      );
      expect(emptyToIn?.measurement_type).toBe('in');
    }
  );

  it.each([
    ['lbs', 'lb'],
    ['lbs', 'g'],
    ['st_lbs', 'lb'],
    ['inches', 'in'],
    ['ft_in', 'ft'],
  ])(
    'refuses converting legacy %s category to non-canonical %s while readings exist',
    async (legacyUnit, target) => {
      category.measurement_type = legacyUnit;
      rows = [
        {
          id: 'legacy-1',
          category_id: 'category',
          value: '132',
          date: '2025-06-15',
          source: 'manual',
        },
      ];

      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: target,
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
      expect(category.measurement_type).toBe(legacyUnit);
      expect(rows[0].value).toBe('132');
    }
  );

  it.each([
    ['pounds', 'lbs'],
    ['N/A', 'lbs'],
    ['pounds', 'st_lbs'],
    ['N/A', 'inches'],
    ['length_label', 'ft_in'],
  ])(
    'refuses changing unknown unit %s to web metric-stored alias %s while readings exist, and allows when empty',
    async (unknownUnit, aliasUnit) => {
      category.measurement_type = unknownUnit;
      rows = [
        {
          id: 'u-1',
          category_id: 'category',
          value: '150',
          date: '2025-06-15',
          source: 'manual',
        },
      ];

      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: aliasUnit,
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
      expect(category.measurement_type).toBe(unknownUnit);
      expect(rows[0].value).toBe('150');

      rows = [];
      const updated = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { measurement_type: aliasUnit }
      );
      expect(updated?.measurement_type).toBe(
        canonicalCustomStorageUnit(aliasUnit)
      );
    }
  );

  it.each([
    ['basal_body_temperature', '°C', '°F'],
    ['Skin Temperature Variation', '°C', '°F'],
    ['skin temperature variation', 'health', '°F'],
  ])(
    'locks measurement unit edits for built-in server-read category "%s" while allowing display-name edits',
    async (lockedName, initialUnit, attemptedUnit) => {
      category.name = lockedName;
      category.measurement_type = initialUnit;
      rows = [];

      // Even when empty, changing the stored unit is refused.
      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: attemptedUnit,
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
      expect(category.measurement_type).toBe(initialUnit);

      // Display-name edits with the same unit still succeed.
      const renamed = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { display_name: 'Custom Label', measurement_type: initialUnit }
      );
      expect(renamed?.measurement_type).toBe(initialUnit);
    }
  );

  it('blocks locked-category creation/rename bypasses and prevents affine +32 conversion on Skin Temperature Variation deltas', async () => {
    // Creating a locked category with °F is refused.
    await expect(
      measurementRepository.createCustomCategory({
        user_id: 'user',
        name: 'Skin Temperature Variation',
        frequency: 'Daily',
        measurement_type: '°F',
        data_type: 'numeric',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });

    await expect(
      measurementRepository.createCustomCategory({
        user_id: 'user',
        name: 'basal_body_temperature',
        frequency: 'Daily',
        measurement_type: '°F',
        data_type: 'numeric',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });

    // Renaming a locked category away is refused.
    category.name = 'Skin Temperature Variation';
    category.measurement_type = '°C';
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        name: 'something_else',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });

    // Renaming a non-Celsius category to a locked name is refused (even when omitting measurement_type).
    category.name = 'my_temp';
    category.measurement_type = '°F';
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        name: 'Skin Temperature Variation',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });

    // Pre-existing DB row already set to °F for Skin Temperature Variation:
    // never apply affine +32 conversion (-0.5 °C must NOT become +31.1 °F).
    category.name = 'Skin Temperature Variation';
    category.measurement_type = '°F';
    rows = [];
    const single = await measurementRepository.upsertCustomMeasurement(
      'user',
      'user',
      'category',
      -0.5,
      '2025-06-15',
      0,
      '2025-06-15T00:00:00Z',
      null,
      'Daily',
      'Oura',
      undefined,
      '°C'
    );
    expect(single).toBeNull();
    expect(rows).toHaveLength(0);

    const bulk = await measurementRepository.bulkUpsertCustomMeasurements(
      'user',
      'user',
      [
        {
          categoryId: 'category',
          value: -0.5,
          entryDate: '2025-06-15',
          frequency: 'Daily',
          source: 'Oura',
          incomingUnit: '°C',
        },
      ]
    );
    expect(bulk).toEqual([null]);
    expect(rows).toHaveLength(0);

    // Repairing a broken empty pre-existing locked category back to °C is allowed.
    const repaired = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: '°C' }
    );
    expect(repaired?.measurement_type).toBe('°C');

    // Absolute locked temperature (basal_body_temperature in celsius) still converts
    // incoming °F -> °C cleanly on both single and bulk imports.
    category.name = 'basal_body_temperature';
    category.measurement_type = 'celsius';
    rows = [];
    const bbtBulk = await measurementRepository.bulkUpsertCustomMeasurements(
      'user',
      'user',
      [
        {
          categoryId: 'category',
          value: 97.7,
          entryDate: '2025-06-15',
          frequency: 'Daily',
          source: 'health_connect',
          incomingUnit: '°F',
        },
      ]
    );
    expect(Number((bbtBulk[0] as { value: string }).value)).toBeCloseTo(
      36.5,
      2
    );
  });

  it.each([
    ['basal_body_temperature', '°F', '°C', ['36.5', '36.7']],
    ['Skin Temperature Variation', '°F', '°C', ['-0.4', '0.3']],
    ['basal_body_temperature', 'fahrenheit', 'celsius', ['36.8']],
  ])(
    'allows locked temperature category "%s" to relabel from "%s" back to "%s" while readings exist without converting values',
    async (lockedName, brokenUnit, targetCelsius, existingValues) => {
      category.name = lockedName;
      category.measurement_type = brokenUnit;
      category.data_type = 'numeric';
      rows = existingValues.map((value, idx) => ({
        id: `row-${idx + 1}`,
        category_id: 'category',
        value,
        date: `2025-06-${String(10 + idx).padStart(2, '0')}`,
        source: 'health_connect',
      }));

      // Switching from broken °F back to °C succeeds as a relabel without touching values.
      const relabeled = await measurementRepository.updateCustomCategory(
        'category',
        'user',
        'user',
        { measurement_type: targetCelsius }
      );
      expect(relabeled?.measurement_type).toBe(targetCelsius);
      expect(rows.map((r) => r.value)).toEqual(existingValues);

      // Previously skipped syncs resume storing readings once relabeled back to °C.
      const synced = await measurementRepository.upsertCustomMeasurement(
        'user',
        'user',
        'category',
        lockedName === 'Skin Temperature Variation' ? -0.25 : 98.6,
        '2025-06-20',
        0,
        '2025-06-20T00:00:00Z',
        null,
        'Daily',
        'health_connect',
        undefined,
        lockedName === 'Skin Temperature Variation' ? '°C' : '°F'
      );
      expect(synced).not.toBeNull();
      expect(Number((synced as { value: string }).value)).toBeCloseTo(
        lockedName === 'Skin Temperature Variation' ? -0.25 : 37,
        2
      );

      // Once back on °C, changing away to °F is still refused.
      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: '°F',
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
      expect(category.measurement_type).toBe(targetCelsius);
    }
  );

  it('keeps non-Celsius targets, data-type changes, and unrelated category renames blocked for locked temperature categories with readings', async () => {
    // Switching a broken °F locked category to 'health' or 'K' is refused even when empty.
    category.name = 'basal_body_temperature';
    category.measurement_type = '°F';
    rows = [];
    for (const invalidTarget of ['health', 'K', 'kg']) {
      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: invalidTarget,
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
    }

    // Legacy 'health' locked category can be relabeled to °C without converting values.
    category.measurement_type = 'health';
    rows = [
      {
        id: 'bbt-1',
        category_id: 'category',
        value: '36.6',
        date: '2025-06-15',
        source: 'manual',
      },
    ];
    const fromHealth = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: '°C' }
    );
    expect(fromHealth?.measurement_type).toBe('°C');
    expect(rows[0].value).toBe('36.6');

    // Changing data_type alongside °F -> °C relabel while readings exist is still refused.
    category.measurement_type = '°F';
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        measurement_type: '°C',
        data_type: 'text',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });

    // Renaming an unrelated °F category with readings into a locked name while switching to °C is refused.
    category.name = 'my_temp';
    category.measurement_type = '°F';
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        name: 'basal_body_temperature',
        measurement_type: '°C',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(rows[0].value).toBe('36.6');
  });

  it('preserves requireArchived undefined return on concurrent restore and enforces 42501/403 for read-only delegates on skipped or mismatched unit writes', async () => {
    // Concurrent restore: FOR UPDATE sees the row, UPDATE ... AND is_archived = true returns 0 rows -> must return undefined.
    const concurrentClient = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT name, measurement_type, data_type')) {
          return {
            rows: [
              {
                name: 'Fat Free Mass',
                measurement_type: 'kg',
                data_type: 'numeric',
              },
            ],
          };
        }
        if (sql.startsWith('UPDATE custom_categories SET')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValueOnce(concurrentClient as never);
    const concurrentResult = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { name: 'Fat Free Mass', measurement_type: 'kg', is_archived: false },
      { requireArchived: true }
    );
    expect(concurrentResult).toBeUndefined();

    // Read-only delegate can plain-SELECT custom_categories, but FOR SHARE returns 0 rows -> 42501/403.
    const makeReadOnlyClient = () => ({
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM custom_categories') && sql.includes('FOR SHARE'))
          return { rows: [], rowCount: 0 };
        if (sql.startsWith('SELECT id, name, measurement_type, data_type'))
          return {
            rows: [
              {
                id: 'category',
                name: 'Fat Free Mass',
                measurement_type: 'kg',
                data_type: 'numeric',
              },
            ],
            rowCount: 1,
          };
        if (sql.startsWith('SELECT name, measurement_type, data_type'))
          return {
            rows: [
              {
                name: 'Fat Free Mass',
                measurement_type: 'kg',
                data_type: 'numeric',
              },
            ],
            rowCount: 1,
          };
        if (sql.startsWith('SELECT id FROM custom_categories'))
          return { rows: [{ id: 'category' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    });

    vi.mocked(getClient).mockResolvedValueOnce(makeReadOnlyClient() as never);
    await expect(
      measurementRepository.upsertCustomMeasurement(
        'user',
        'delegate-readonly',
        'category',
        100,
        '2025-06-15',
        0,
        '2025-06-15T00:00:00Z',
        null,
        'Daily',
        'Withings',
        undefined,
        'cm'
      )
    ).rejects.toMatchObject({ code: '42501', statusCode: 403 });

    vi.mocked(getClient).mockResolvedValueOnce(makeReadOnlyClient() as never);
    await expect(
      measurementRepository.upsertCustomMeasurement(
        'user',
        'delegate-readonly',
        'category',
        100,
        '2025-06-15',
        0,
        '2025-06-15T00:00:00Z',
        null,
        'Daily',
        'manual',
        undefined,
        undefined,
        'lb'
      )
    ).rejects.toMatchObject({ code: '42501', statusCode: 403 });

    vi.mocked(getClient).mockResolvedValueOnce(makeReadOnlyClient() as never);
    await expect(
      measurementRepository.bulkUpsertCustomMeasurements(
        'user',
        'delegate-readonly',
        [
          {
            categoryId: 'category',
            value: 100,
            entryDate: '2025-06-15',
            frequency: 'Daily',
            source: 'Withings',
            incomingUnit: 'cm',
          },
        ]
      )
    ).rejects.toMatchObject({ code: '42501', statusCode: 403 });

    vi.mocked(getClient).mockResolvedValueOnce(makeReadOnlyClient() as never);
    await expect(
      measurementRepository.bulkUpsertCustomMeasurements(
        'user',
        'delegate-readonly',
        [
          {
            categoryId: 'category',
            value: 100,
            entryDate: '2025-06-15',
            frequency: 'Daily',
            source: 'manual',
            expectedCategoryUnit: 'lb',
          },
        ]
      )
    ).rejects.toMatchObject({ code: '42501', statusCode: 403 });
  });

  it('converts provider imports (Google Health, Fitbit, and shared Oura/Huawei helper) after category unit edits', async () => {
    // Google Health Distance: user switches km -> miles, next sync converts km to miles.
    category.name = 'Distance';
    category.measurement_type = 'km';
    rows = [
      {
        id: 'gh-1',
        category_id: 'category',
        value: '10',
        date: '2025-06-15',
        source: 'Google Health',
      },
    ];
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'miles' }
    );
    expect(Number(rows[0].value)).toBeCloseTo(6.21371, 4);

    await processGoogleDistance(
      'user',
      'user',
      {
        rollupDataPoints: [
          {
            distance: { millimetersSum: 5_000_000 },
            civilStartTime: { date: { year: 2025, month: 6, day: 16 } },
          },
        ],
      },
      'UTC'
    );
    expect(rows).toHaveLength(2);
    expect(Number(rows[1].value)).toBeCloseTo(3.10686, 4);

    // Google Health Core Temperature & Fitbit Core Temperature: °C -> °F conversion.
    category.name = 'Core Temperature';
    category.measurement_type = '°F';
    rows = [];
    await processGoogleCoreTemperature(
      'user',
      'user',
      {
        dataPoints: [
          {
            coreBodyTemperature: {
              temperatureCelsius: 37,
              sampleTime: { physicalTime: '2025-06-16T08:00:00Z' },
            },
          },
        ],
      },
      'UTC'
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].value)).toBeCloseTo(98.6, 2);

    await processFitbitCoreTemperature('user', 'user', {
      tempCore: [{ dateTime: '2025-06-17', value: 37.5 }],
    });
    expect(rows).toHaveLength(2);
    expect(Number(rows[1].value)).toBeCloseTo(99.5, 2);

    // Shared providerCustomMeasurement helper (Oura / Huawei): passes incomingUnit.
    category.name = 'Provider Mass';
    category.measurement_type = 'lb';
    rows = [];
    await upsertProviderCustomMeasurement(
      'user',
      'user',
      {
        categoryName: 'Provider Mass',
        value: 60,
        unit: 'kg',
        entryDate: '2025-06-18',
        entryHour: 8,
        entryTimestamp: '2025-06-18T08:00:00Z',
        frequency: 'Daily',
      },
      'Oura',
      [{ id: 'category', name: 'Provider Mass' }]
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].value)).toBeCloseTo(132.277, 2);
  });

  it('converts distance (km/miles/ft) and volume (ml/L) readings on category unit edits', async () => {
    category.measurement_type = 'km';
    rows = [
      {
        id: 'run-1',
        category_id: 'category',
        value: '10',
        date: '2025-06-15',
        source: 'manual',
      },
    ];
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'miles' }
    );
    expect(category.measurement_type).toBe('miles');
    expect(Number(rows[0].value)).toBeCloseTo(6.21371, 4);

    // Same-scale relabel (`miles` -> `mi`) preserves exact value without float drift.
    rows[0].value = '0.3';
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'mi' }
    );
    expect(category.measurement_type).toBe('mi');
    expect(rows[0].value).toBe('0.3');

    // Volume conversion (`ml` <-> `L`).
    category.measurement_type = 'ml';
    rows[0].value = '1500';
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'L' }
    );
    expect(category.measurement_type).toBe('L');
    expect(Number(rows[0].value)).toBe(1.5);

    // Converting literal `lb` -> web metric-stored `lbs` converts values to canonical `kg`.
    category.measurement_type = 'lb';
    rows[0].value = '132.277357';
    const toCanonicalKg = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'lbs' }
    );
    expect(toCanonicalKg?.measurement_type).toBe('kg');
    expect(category.measurement_type).toBe('kg');
    expect(Number(rows[0].value)).toBeCloseTo(60, 2);

    // Case-only unit fixes (e.g. `mmhg` -> `mmHg`) persist updated casing without converting rows.
    category.measurement_type = 'mmhg';
    rows[0].value = '120';
    const fixedCasing = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'mmHg' }
    );
    expect(fixedCasing?.measurement_type).toBe('mmHg');
    expect(category.measurement_type).toBe('mmHg');
    expect(rows[0].value).toBe('120');
  });

  it('allows relabeling unknown custom units without converting while readings exist', async () => {
    category.measurement_type = 'rep';
    rows = [
      {
        id: 'rep-1',
        category_id: 'category',
        value: '12',
        date: '2025-06-15',
        source: 'manual',
      },
    ];
    const updated = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'reps' }
    );
    expect(updated?.measurement_type).toBe('reps');
    expect(rows[0].value).toBe('12');

    // Relabeling an unknown unit to a known unit (or known to unknown) keeps readings untouched.
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'kg' }
    );
    expect(category.measurement_type).toBe('kg');
    expect(rows[0].value).toBe('12');

    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'score' }
    );
    expect(category.measurement_type).toBe('score');
    expect(rows[0].value).toBe('12');
  });

  it('converts Withings kg imports into lb for pre-existing literal lb categories', async () => {
    category.measurement_type = 'lb';
    await importMass(61, 1750000000);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].value)).toBeCloseTo(134.482, 2);
  });

  it('rejects stale-unit and non-numeric manual writes under the category unit lock', async () => {
    category.measurement_type = 'lb';
    await expect(
      measurementRepository.upsertCustomMeasurement(
        'user',
        'user',
        'category',
        61,
        '2025-06-15',
        0,
        '2025-06-15T00:00:00Z',
        null,
        'Daily',
        'manual',
        undefined,
        undefined,
        'kg'
      )
    ).rejects.toMatchObject({ name: 'ValidationError' });

    await expect(
      measurementRepository.upsertCustomMeasurement(
        'user',
        'user',
        'category',
        '1,234',
        '2025-06-15',
        0,
        '2025-06-15T00:00:00Z',
        null,
        'Daily',
        'manual',
        undefined,
        undefined,
        'lb'
      )
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(rows).toHaveLength(0);
  });

  it('skips non-finite incoming measurements and validates units on bulk writes', async () => {
    const writtenNan = await measurementRepository.upsertCustomMeasurement(
      'user',
      'user',
      'category',
      Number.NaN,
      '2025-06-15',
      0,
      '2025-06-15T00:00:00Z',
      null,
      'Daily',
      'Withings',
      undefined,
      'kg'
    );
    expect(writtenNan).toBeNull();
    expect(rows).toHaveLength(0);

    category.measurement_type = 'lb';
    const bulkResult = await measurementRepository.bulkUpsertCustomMeasurements(
      'user',
      'user',
      [
        {
          categoryId: 'category',
          value: 60,
          entryDate: '2025-06-15',
          frequency: 'Daily',
          source: 'Withings',
          incomingUnit: 'kg',
        },
        {
          categoryId: 'category',
          value: Number.POSITIVE_INFINITY,
          entryDate: '2025-06-16',
          frequency: 'Daily',
          source: 'Withings',
          incomingUnit: 'kg',
        },
      ]
    );
    expect(bulkResult[0]).toBeTruthy();
    expect(Number((bulkResult[0] as { value: string }).value)).toBeCloseTo(
      132.28,
      2
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].value)).toBeCloseTo(132.28, 2);
    expect(bulkResult[1]).toBeNull();

    await expect(
      measurementRepository.bulkUpsertCustomMeasurements('user', 'user', [
        {
          categoryId: 'category',
          value: 61,
          entryDate: '2025-06-17',
          frequency: 'Daily',
          source: 'manual',
          expectedCategoryUnit: 'kg',
        },
      ])
    ).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('does not convert or reject text categories when changing unit labels', async () => {
    category.data_type = 'text';
    category.measurement_type = 'kg';
    rows.push({
      id: 'text-1',
      category_id: 'category',
      value: '001.00',
      date: '2025-06-15',
      source: 'manual',
    });

    const toGrams = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'g' }
    );
    expect(toGrams?.measurement_type).toBe('g');
    expect(rows[0].value).toBe('001.00');

    const toCustomLabel = await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'foo' }
    );
    expect(toCustomLabel?.measurement_type).toBe('foo');
    expect(rows[0].value).toBe('001.00');

    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        data_type: 'numeric',
        measurement_type: 'g',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(rows[0].value).toBe('001.00');
  });

  it('rejects changing a populated numeric category to text with a different unit', async () => {
    await importMass(60, 1750000000);
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        data_type: 'text',
        measurement_type: 'lb',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(category.measurement_type).toBe('kg');
    expect(Number(rows[0].value)).toBeCloseTo(60, 2);
  });

  it('forwards payload units on generic health sync and reports incompatible units as errors', async () => {
    await importMass(60, 1750000000);
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      {
        measurement_type: 'lb',
      }
    );

    const outcomes = await customMeasurementHandler.handleBatch!(
      [
        {
          entry: {
            type: 'LeanBodyMass',
            value: 61,
            unit: 'kg',
            source: 'Health Connect',
          },
          parsedDate: '2025-06-16',
          entryTimestamp: '2025-06-16T08:00:00Z',
          entryHour: 8,
        },
        {
          entry: {
            type: 'LeanBodyMass',
            value: 180,
            unit: 'cm',
            source: 'Health Connect',
          },
          parsedDate: '2025-06-17',
          entryTimestamp: '2025-06-17T08:00:00Z',
          entryHour: 8,
        },
      ],
      {
        userId: 'user',
        actingUserId: 'user',
        resolveCategory: async () => category,
      } as never
    );

    expect(outcomes[0]).toMatchObject({ status: 'success' });
    expect(
      Number((outcomes[0] as { data: { value: string } }).data.value)
    ).toBeCloseTo(134.48, 2);
    expect(outcomes[1]).toMatchObject({ status: 'error' });
    expect(rows.find((r) => r.date === '2025-06-17')).toBeUndefined();
  });

  it('forwards known default units for unitless numeric imports after kg-to-lb edit', async () => {
    await importMass(60, 1750000000);
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      {
        measurement_type: 'lb',
      }
    );

    const outcomes = await customMeasurementHandler.handleBatch!(
      [
        {
          entry: {
            type: 'LeanBodyMass',
            value: 61,
            source: 'Health Connect',
          },
          parsedDate: '2025-06-16',
          entryTimestamp: '2025-06-16T08:00:00Z',
          entryHour: 8,
        },
        {
          entry: {
            type: 'LeanBodyMass',
            value: 61,
            unit: 'kg',
            source: 'Health Connect',
          },
          parsedDate: '2025-06-17',
          entryTimestamp: '2025-06-17T08:00:00Z',
          entryHour: 8,
        },
      ],
      {
        userId: 'user',
        actingUserId: 'user',
        resolveCategory: async () => category,
      } as never
    );

    expect(outcomes[0]).toMatchObject({ status: 'success' });
    expect(outcomes[1]).toMatchObject({ status: 'success' });
    expect(
      Number((outcomes[0] as { data: { value: string } }).data.value)
    ).toBeCloseTo(134.48, 2);
    expect(
      Number((outcomes[1] as { data: { value: string } }).data.value)
    ).toBeCloseTo(134.48, 2);
  });

  it('allows a compatible clinical_import candidate after an earlier incompatible unit fails conversion', async () => {
    await importMass(60, 1750000000);
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      {
        measurement_type: 'lb',
      }
    );

    const outcomes = await customMeasurementHandler.handleBatch!(
      [
        {
          entry: {
            type: 'LeanBodyMass',
            value: 180,
            unit: 'cm',
            source: 'clinical_import',
          },
          parsedDate: '2025-06-16',
          entryTimestamp: '2025-06-16T08:00:00Z',
          entryHour: 8,
        },
        {
          entry: {
            type: 'LeanBodyMass',
            value: 61,
            unit: 'kg',
            source: 'clinical_import',
          },
          parsedDate: '2025-06-16',
          entryTimestamp: '2025-06-16T08:00:00Z',
          entryHour: 8,
        },
        {
          entry: {
            type: 'LeanBodyMass',
            value: 62,
            unit: 'kg',
            source: 'clinical_import',
          },
          parsedDate: '2025-06-16',
          entryTimestamp: '2025-06-16T08:00:00Z',
          entryHour: 8,
        },
      ],
      {
        userId: 'user',
        actingUserId: 'user',
        resolveCategory: async () => category,
      } as never
    );

    expect(outcomes[0]).toMatchObject({ status: 'error' });
    expect(outcomes[1]).toMatchObject({ status: 'success' });
    expect(
      Number((outcomes[1] as { data: { value: string } }).data.value)
    ).toBeCloseTo(134.48, 2);
    expect(outcomes[2]).toMatchObject({ status: 'skipped' });
  });

  it.each([
    ['N/A', 'bpm', 72],
    ['N/A', 'kg', 61],
    ['%', 'percent', 98],
    ['my_custom_label', 'kg', 61],
    ['lb', 'percent', 98],
    ['lb', 'lb', 150],
    ['in', 'in', 32],
    ['lbs', 'percent', 98],
  ])(
    'stores generic health sync readings unchanged when stored unit "%s" and incoming unit "%s" match or are non-convertible',
    async (storedUnit, incomingUnit, value) => {
      category.measurement_type = storedUnit;
      const outcomes = await customMeasurementHandler.handleBatch!(
        [
          {
            entry: {
              type: 'OxygenSaturation',
              value,
              unit: incomingUnit,
              source: 'health_connect',
            },
            parsedDate: '2025-06-16',
            entryTimestamp: '2025-06-16T08:00:00Z',
            entryHour: 8,
          },
        ],
        {
          userId: 'user',
          actingUserId: 'user',
          resolveCategory: async () => category,
        } as never
      );

      expect(outcomes[0]).toMatchObject({ status: 'success' });
      expect(
        Number((outcomes[0] as { data: { value: string } }).data.value)
      ).toBe(value);
    }
  );

  it.each([
    ['lbs', 'kg', 61, 61],
    ['st_lbs', 'kg', 61, 61],
    ['lbs', 'lbs', 150, 68.0389],
    ['inches', 'cm', 38.1, 38.1],
    ['ft_in', 'cm', 180, 180],
    ['inches', 'inches', 15, 38.1],
  ])(
    'stores canonical metric values on generic health sync for web metric-stored "%s" categories (incoming "%s")',
    async (storedUnit, incomingUnit, incomingValue, expectedStored) => {
      category.measurement_type = storedUnit;
      const outcomes = await customMeasurementHandler.handleBatch!(
        [
          {
            entry: {
              type: 'LeanBodyMass',
              value: incomingValue,
              unit: incomingUnit,
              source: 'health_connect',
            },
            parsedDate: '2025-06-16',
            entryTimestamp: '2025-06-16T08:00:00Z',
            entryHour: 8,
          },
        ],
        {
          userId: 'user',
          actingUserId: 'user',
          resolveCategory: async () => category,
        } as never
      );

      expect(outcomes[0]).toMatchObject({ status: 'success' });
      expect(
        Number((outcomes[0] as { data: { value: string } }).data.value)
      ).toBeCloseTo(expectedStored, 2);
    }
  );

  it('rejects incompatible generic health sync units into web metric-stored lbs categories', async () => {
    category.measurement_type = 'lbs';
    const outcomes = await customMeasurementHandler.handleBatch!(
      [
        {
          entry: {
            type: 'LeanBodyMass',
            value: 180,
            unit: 'cm',
            source: 'health_connect',
          },
          parsedDate: '2025-06-16',
          entryTimestamp: '2025-06-16T08:00:00Z',
          entryHour: 8,
        },
      ],
      {
        userId: 'user',
        actingUserId: 'user',
        resolveCategory: async () => category,
      } as never
    );

    expect(outcomes[0]).toMatchObject({ status: 'error' });
    expect(rows).toHaveLength(0);
  });

  it('skips missing categories on bulk upsert with incomingUnit instead of inserting an orphan row', async () => {
    const bulkResult = await measurementRepository.bulkUpsertCustomMeasurements(
      'user',
      'user',
      [
        {
          categoryId: 'deleted-category',
          value: 61,
          entryDate: '2025-06-16',
          frequency: 'Daily',
          source: 'health_connect',
          incomingUnit: 'kg',
        },
      ]
    );

    expect(bulkResult).toEqual([null]);
    expect(rows).toHaveLength(0);
  });

  it('validates and converts string values when incomingUnit is provided', async () => {
    category.measurement_type = 'lb';
    const converted = await measurementRepository.upsertCustomMeasurement(
      'user',
      'user',
      'category',
      '60',
      '2025-06-15',
      0,
      '2025-06-15T00:00:00Z',
      null,
      'Daily',
      'Withings',
      undefined,
      'kg'
    );
    expect(Number((converted as { value: string }).value)).toBeCloseTo(
      132.28,
      2
    );

    await expect(
      measurementRepository.upsertCustomMeasurement(
        'user',
        'user',
        'category',
        'oops',
        '2025-06-16',
        0,
        '2025-06-16T00:00:00Z',
        null,
        'Daily',
        'Withings',
        undefined,
        'kg'
      )
    ).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('rejects known-but-incompatible edits with readings but allows empty categories', async () => {
    await importMass(60, 1750000000);
    for (const [fromUnit, toUnit] of [
      ['kg', 'cm'],
      ['km', 'kg'],
      ['ml', 'g'],
      ['lbs', 'cm'],
      ['inches', 'kg'],
    ]) {
      category.measurement_type = fromUnit;
      await expect(
        measurementRepository.updateCustomCategory('category', 'user', 'user', {
          measurement_type: toUnit,
        })
      ).rejects.toMatchObject({ name: 'ValidationError' });
      expect(category.measurement_type).toBe(fromUnit);
      expect(rows[0].value).toBe('60');
    }
    category.measurement_type = 'kg';
    rows = [];
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'cm' }
    );
    expect(category.measurement_type).toBe('cm');
  });

  it('skips and warns when an import unit is incompatible', async () => {
    category.measurement_type = 'cm';
    await importMass(61, 1750000000);
    expect(rows).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('incompatible')
    );
  });

  it('preserves non-convertible single-row imports and skips missing categories on upsertCustomMeasurement', async () => {
    category.measurement_type = 'percent';
    const spo2 = await measurementRepository.upsertCustomMeasurement(
      'user',
      'user',
      'category',
      98,
      '2025-06-15',
      0,
      '2025-06-15T00:00:00Z',
      null,
      'Daily',
      'Withings',
      undefined,
      '%'
    );
    expect(Number((spo2 as { value: string }).value)).toBe(98);

    category.measurement_type = 'N/A';
    const naRow = await measurementRepository.upsertCustomMeasurement(
      'user',
      'user',
      'category',
      61,
      '2025-06-16',
      0,
      '2025-06-16T00:00:00Z',
      null,
      'Daily',
      'Withings',
      undefined,
      'kg'
    );
    expect(Number((naRow as { value: string }).value)).toBe(61);

    const missing = await measurementRepository.upsertCustomMeasurement(
      'user',
      'user',
      'deleted-category',
      61,
      '2025-06-17',
      0,
      '2025-06-17T00:00:00Z',
      null,
      'Daily',
      'Withings',
      undefined,
      'kg'
    );
    expect(missing).toBeNull();
  });

  it('preserves imports into legacy health categories without skipping', async () => {
    category.measurement_type = 'health';
    await importMass(60, 1750000000);
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe('60');
  });

  it('rejects unit edit when a numeric category contains an unparseable value', async () => {
    rows = [
      {
        id: 'bad-1',
        category_id: 'category',
        value: '1,234',
        date: '2025-06-15',
        source: 'manual',
      },
    ];
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        measurement_type: 'g',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(category.measurement_type).toBe('kg');
    expect(rows[0].value).toBe('1,234');
  });

  it('normalizes web-canonical storage units and supports physical unit conversions', () => {
    expect(canonicalCustomStorageUnit('lb')).toBe('lb');
    expect(canonicalCustomStorageUnit('lbs')).toBe('kg');
    expect(canonicalCustomStorageUnit('st_lbs')).toBe('kg');
    expect(canonicalCustomStorageUnit('inches')).toBe('cm');
    expect(canonicalCustomStorageUnit('ft_in')).toBe('cm');
    expect(canonicalCustomStorageUnit('mg/dL')).toBe('mg/dL');
    expect(isMetricStoredWeightUnit('lbs')).toBe(true);
    expect(isMetricStoredWeightUnit('lb')).toBe(false);
    expect(isMetricStoredLengthUnit('inches')).toBe(true);
    expect(isMetricStoredLengthUnit('in')).toBe(false);
    expect(isMetricStoredCustomUnit('ft_in')).toBe(true);
    expect(isMetricStoredCustomUnit('km')).toBe(false);
    expect(isWebCanonicalMetricAlias('lbs')).toBe(true);
    expect(isWebCanonicalMetricAlias('lb')).toBe(false);
    expect(isUnitLockedCustomCategory('basal_body_temperature')).toBe(true);
    expect(isUnitLockedCustomCategory('Skin Temperature Variation')).toBe(true);
    expect(isUnitLockedCustomCategory('Fat Free Mass')).toBe(false);
    expect(areSameScaleCustomUnits('mi', 'miles')).toBe(true);
    expect(areSameScaleCustomUnits('°C', 'c')).toBe(true);
    expect(areSameScaleCustomUnits('km', 'miles')).toBe(false);
    expect(isValidNumericMeasurementValue('60.5')).toBe(true);
    expect(isValidNumericMeasurementValue('1,234')).toBe(false);
    expect(convertCustomMeasurement(1, 'LB', 'kg')).toBeCloseTo(0.45359237);
    expect(convertCustomMeasurement(1000, 'g', 'kg')).toBe(1);
    expect(convertCustomMeasurement(1, 'm', 'in')).toBeCloseTo(39.3701, 3);
    expect(convertCustomMeasurement(10, 'km', 'miles')).toBeCloseTo(6.21371, 4);
    expect(convertCustomMeasurement(1, 'ft', 'cm')).toBeCloseTo(30.48, 4);
    expect(convertCustomMeasurement(2500, 'ml', 'L')).toBeCloseTo(2.5, 4);
    expect(convertCustomMeasurement(32, '\u00b0F', '\u00b0C')).toBe(0);
    expect(convertCustomMeasurement(100, 'C', 'F')).toBe(212);
    expect(convertCustomMeasurement(1, 'kg', 'ms')).toBeNull();
  });
});
