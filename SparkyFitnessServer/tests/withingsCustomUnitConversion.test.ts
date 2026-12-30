import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import measurementRepository from '../models/measurementRepository.js';
import { customMeasurementHandler } from '../services/healthDataHandlers.js';
import { processWithingsMeasures } from '../integrations/withings/withingsDataProcessor.js';
import {
  canonicalEditTargetUnit,
  convertCustomMeasurement,
  isAmbiguousLegacyWebUnit,
  isValidNumericMeasurementValue,
} from '../utils/customMeasurementUnits.js';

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
      if (sql.startsWith('SELECT id, measurement_type, data_type'))
        return {
          rows: [
            {
              id: category.id,
              measurement_type: category.measurement_type,
              data_type: category.data_type,
            },
          ],
        };
      if (sql.startsWith('SELECT measurement_type'))
        return {
          rows: [
            {
              measurement_type: category.measurement_type,
              data_type: category.data_type,
            },
          ],
        };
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

  it('blocks automatic migration and metric imports on ambiguous legacy lbs histories with readings', async () => {
    category.measurement_type = 'lbs';
    rows = [
      {
        id: 'mobile-1',
        category_id: 'category',
        value: '150',
        date: '2025-06-15',
        source: 'manual',
      },
    ];
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        measurement_type: 'kg',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(category.measurement_type).toBe('lbs');
    expect(rows[0].value).toBe('150');

    await importMass(61, 1750086400);
    expect(rows).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('incompatible')
    );

    // Once empty, editing a legacy lbs category to kg is allowed.
    rows = [];
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'kg' }
    );
    expect(category.measurement_type).toBe('kg');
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
    ['lbs', 'lbs', 150],
    ['inches', 'inches', 32],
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

  it.each(['lbs', 'st_lbs'])(
    'rejects generic health sync conversion from convertible kg into ambiguous legacy unit "%s"',
    async (storedUnit) => {
      category.measurement_type = storedUnit;
      const outcomes = await customMeasurementHandler.handleBatch!(
        [
          {
            entry: {
              type: 'LeanBodyMass',
              value: 61,
              unit: 'kg',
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
    }
  );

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

  it('rejects incompatible edits with readings but allows empty categories', async () => {
    await importMass(60, 1750000000);
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        measurement_type: 'bpm',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(category.measurement_type).toBe('kg');
    expect(rows[0].value).toBe('60');
    rows = [];
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'bpm' }
    );
    expect(category.measurement_type).toBe('bpm');
  });

  it('skips and warns when an import unit is incompatible', async () => {
    category.measurement_type = 'ms';
    await importMass(61, 1750000000);
    expect(rows).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('incompatible')
    );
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

  it('normalizes web-canonical edit targets and supports physical unit conversions', () => {
    expect(canonicalEditTargetUnit('lb')).toBe('lb');
    expect(canonicalEditTargetUnit('lbs')).toBe('kg');
    expect(canonicalEditTargetUnit('st_lbs')).toBe('kg');
    expect(canonicalEditTargetUnit('inches')).toBe('cm');
    expect(canonicalEditTargetUnit('ft_in')).toBe('cm');
    expect(canonicalEditTargetUnit('mg/dL')).toBe('mg/dL');
    expect(isAmbiguousLegacyWebUnit('lbs')).toBe(true);
    expect(isAmbiguousLegacyWebUnit('lb')).toBe(false);
    expect(isValidNumericMeasurementValue('60.5')).toBe(true);
    expect(isValidNumericMeasurementValue('1,234')).toBe(false);
    expect(convertCustomMeasurement(1, 'LB', 'kg')).toBeCloseTo(0.45359237);
    expect(convertCustomMeasurement(1000, 'g', 'kg')).toBe(1);
    expect(convertCustomMeasurement(1, 'm', 'in')).toBeCloseTo(39.3701, 3);
    expect(convertCustomMeasurement(32, '\u00b0F', '\u00b0C')).toBe(0);
    expect(convertCustomMeasurement(100, 'C', 'F')).toBe(212);
    expect(convertCustomMeasurement(1, 'kg', 'ms')).toBeNull();
  });
});
