import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import measurementRepository from '../models/measurementRepository.js';
import { processWithingsMeasures } from '../integrations/withings/withingsDataProcessor.js';
import { convertCustomMeasurement } from '../utils/customMeasurementUnits.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

describe('Withings custom category unit changes', () => {
  let category: {
    id: string;
    name: string;
    measurement_type: string;
    frequency: string;
    display_name: null;
  };
  let rows: Array<{ id: string; value: string; date: string }>;

  beforeEach(() => {
    vi.clearAllMocks();
    category = {
      id: 'category',
      name: 'Fat Free Mass',
      measurement_type: 'kg',
      frequency: 'Daily',
      display_name: null,
    };
    rows = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('SELECT id, name, display_name'))
        return { rows: [category] };
      if (sql.startsWith('SELECT measurement_type'))
        return {
          rows: [
            {
              measurement_type: category.measurement_type,
              data_type: 'numeric',
            },
          ],
        };
      if (sql.startsWith('SELECT id, value FROM custom_measurements'))
        return { rows: rows.map(({ id, value }) => ({ id, value })) };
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
        category.measurement_type = String(params[3]);
        return { rows: [category], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM custom_measurements')) {
        return {
          rows: rows
            .filter((row) => row.date === params[2])
            .map(({ id }) => ({ id })),
        };
      }
      if (sql.includes('INSERT INTO custom_measurements')) {
        const row = {
          id: String(rows.length + 1),
          value: String(params[2]),
          date: String(params[3]),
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
  it('converts the old reading and a later import after kg becomes lb', async () => {
    await importMass(60, 1750000000);
    await measurementRepository.updateCustomCategory(
      'category',
      'user',
      'user',
      { measurement_type: 'lb' }
    );
    expect(Number(rows[0].value)).toBeCloseTo(132.277, 2);
    await importMass(61, 1750086400);
    expect(rows).toHaveLength(2);
    expect(Number(rows[1].value)).toBeCloseTo(134.482, 2);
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
  it('supports both directions and temperature offsets', () => {
    expect(convertCustomMeasurement(1, 'LB', 'kg')).toBeCloseTo(0.45359237);
    expect(convertCustomMeasurement(1000, 'g', 'kg')).toBe(1);
    expect(convertCustomMeasurement(1, 'm', 'in')).toBeCloseTo(39.3701, 3);
    expect(convertCustomMeasurement(32, '\u00b0F', '\u00b0C')).toBe(0);
    expect(convertCustomMeasurement(100, 'C', 'F')).toBe(212);
    expect(convertCustomMeasurement(1, 'kg', 'ms')).toBeNull();
  });
  it('preserves imports into legacy health categories without skipping', async () => {
    category.measurement_type = 'health';
    await importMass(60, 1750000000);
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe('60');
  });
  it('rejects unit edit when a numeric category contains an unparseable value', async () => {
    rows = [{ id: 'bad-1', value: '1,234', date: '2025-06-15' }];
    await expect(
      measurementRepository.updateCustomCategory('category', 'user', 'user', {
        measurement_type: 'lb',
      })
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(category.measurement_type).toBe('kg');
    expect(rows[0].value).toBe('1,234');
  });
});
