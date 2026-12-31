import type { BodyCompositionImportItem } from '@workspace/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => ({ query, release: vi.fn() })),
}));
vi.mock('../models/measurementRepository.js', () => ({
  createCustomCategoryWithClient: vi.fn(async () => ({
    id: 'new-category',
    created: true,
  })),
  lockCustomMeasurementDaysWithClient: vi.fn(),
  upsertCheckInMeasurementsWithClient: vi.fn(),
  upsertCustomMeasurementWithClient: vi.fn(),
}));
vi.mock('../models/measurementSourceRepository.js', () => ({
  lockCheckInSourcesWithClient: vi.fn(),
}));
vi.mock('../services/webhookService.js', () => ({
  emitWebhookEvent: vi.fn(),
  resolveWebhookInterface: vi.fn(() => 'web'),
}));

import * as repo from '../models/measurementRepository.js';
import { emitWebhookEvent } from '../services/webhookService.js';
import { importBodyComposition } from '../services/bodyCompositionImportService.js';

const items = [
  { field: 'weight' as const, value: 108.9, replace: false },
  { field: 'skeletal_muscle_mass' as const, value: 43.8, replace: false },
];
const run = (list: BodyCompositionImportItem[] = items) =>
  importBodyComposition('user', 'actor', {
    entry_date: '2025-05-02',
    items: list,
  });

/** What the day holds: its check-in row. No typed custom values. */
const day = (checkIn: object | null) => {
  query.mockImplementation(async (sql: string) => ({
    rows:
      sql.includes('FROM check_in_measurements') && checkIn ? [checkIn] : [],
  }));
};

const statements = () => query.mock.calls.map(([sql]) => sql);

describe('importBodyComposition', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.mockReset();
  });

  it('saves to the check-in and creates the custom measurement', async () => {
    day(null);
    expect(await run()).toEqual({
      saved: ['weight', 'skeletal_muscle_mass'],
      kept: [],
    });
    expect(repo.createCustomCategoryWithClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: 'skeletal_muscle_mass',
        display_name: 'Skeletal Muscle Mass',
        measurement_type: 'kg',
        frequency: 'Daily',
      })
    );
    expect(repo.upsertCheckInMeasurementsWithClient).toHaveBeenCalledWith(
      expect.anything(),
      'user',
      'actor',
      '2025-05-02',
      { weight: 108.9 },
      'manual'
    );
    expect(emitWebhookEvent).toHaveBeenCalledOnce();
  });

  it('keeps a value the day already has, unless told to replace it', async () => {
    day({ weight: '100' });
    expect(await run([items[0]!])).toEqual({ saved: [], kept: ['weight'] });
    expect(repo.upsertCheckInMeasurementsWithClient).not.toHaveBeenCalled();
    expect(emitWebhookEvent).not.toHaveBeenCalled();

    day({ weight: '100' });
    expect(await run([{ ...items[0]!, replace: true }])).toEqual({
      saved: ['weight'],
      kept: [],
    });
  });

  it('saves nothing when a value is out of range', async () => {
    await expect(run([{ ...items[0]!, value: 9000 }])).rejects.toThrow(
      'Out of range'
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('lets a failed save fail the whole transaction', async () => {
    day(null);
    vi.mocked(repo.upsertCheckInMeasurementsWithClient).mockRejectedValueOnce(
      new Error('boom')
    );
    await expect(run()).rejects.toThrow('boom');
    expect(statements()).toContain('ROLLBACK');
    expect(statements()).not.toContain('COMMIT');
    expect(emitWebhookEvent).not.toHaveBeenCalled();
  });

  it('saves to the measurement the person picked', async () => {
    const mine = {
      id: '0b6f5a3e-1111-4222-8333-444455556666',
      name: 'InBody SMM',
      display_name: null,
      measurement_type: 'kg',
      data_type: 'numeric',
    };
    query.mockImplementation(async (sql: string) => ({
      rows: sql.includes('FROM custom_categories') ? [mine] : [],
    }));
    await run([{ ...items[1]!, destination: { category_id: mine.id } }]);
    expect(repo.createCustomCategoryWithClient).not.toHaveBeenCalled();
    expect(repo.upsertCustomMeasurementWithClient).toHaveBeenCalledWith(
      expect.anything(),
      'user',
      'actor',
      mine.id,
      43.8,
      '2025-05-02',
      null,
      null,
      null,
      'Daily',
      'manual'
    );
  });

  it('creates a measurement under a typed name', async () => {
    day(null);
    await run([{ ...items[1]!, destination: { name: 'Muscle' } }]);
    expect(repo.createCustomCategoryWithClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'Muscle', measurement_type: 'kg' })
    );
  });

  it('refuses two values for one measurement', async () => {
    day(null);
    await expect(
      run([
        { ...items[1]!, destination: { name: 'Muscle' } },
        {
          field: 'lean_body_mass',
          value: 70,
          replace: false,
          destination: { name: 'Muscle' },
        },
      ])
    ).rejects.toThrow('same custom measurement');
    expect(statements()).toContain('ROLLBACK');
  });

  it('refuses a measurement someone else just made with other settings', async () => {
    day(null);
    vi.mocked(repo.createCustomCategoryWithClient).mockResolvedValueOnce({
      id: 'theirs',
      created: false,
      category: {
        id: 'theirs',
        name: 'skeletal_muscle_mass',
        display_name: null,
        measurement_type: 'lbs',
        data_type: 'numeric',
        frequency: 'Daily',
      },
    } as never);
    await expect(run([items[1]!])).rejects.toThrow('cannot take a daily');
    expect(statements()).toContain('ROLLBACK');
  });

  it('excludes archived categories when loading destinations and rejects picking a hidden id', async () => {
    day(null);
    await expect(
      run([
        {
          ...items[1]!,
          destination: {
            category_id: '0b6f5a3e-1111-4222-8333-444455556666',
          },
        },
      ])
    ).rejects.toThrow('no longer exists');
    const selectCategoriesSql = statements().find((sql) =>
      sql.includes('FROM custom_categories')
    );
    expect(selectCategoriesSql).toContain('AND NOT is_archived');
    expect(statements()).toContain('ROLLBACK');
  });

  it('restores a compatible archived category instead of saving into a hidden one', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE custom_categories')) {
        return { rows: [{ id: 'archived-smm' }], rowCount: 1 };
      }
      return { rows: [] };
    });
    vi.mocked(repo.createCustomCategoryWithClient).mockResolvedValueOnce({
      id: 'archived-smm',
      created: false,
      category: {
        id: 'archived-smm',
        name: 'skeletal_muscle_mass',
        display_name: 'Skeletal Muscle Mass',
        measurement_type: 'kg',
        data_type: 'numeric',
        frequency: 'Daily',
        is_archived: true,
      },
    } as never);

    expect(await run([items[1]!])).toEqual({
      saved: ['skeletal_muscle_mass'],
      kept: [],
    });
    const restoreCall = query.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE custom_categories')
    );
    expect(restoreCall?.[0]).toContain('is_archived = false');
    expect(restoreCall?.[1]).toEqual(['actor', 'archived-smm', 'user']);
    expect(repo.upsertCustomMeasurementWithClient).toHaveBeenCalledWith(
      expect.anything(),
      'user',
      'actor',
      'archived-smm',
      43.8,
      '2025-05-02',
      null,
      null,
      null,
      'Daily',
      'manual'
    );
    expect(statements()).toContain('COMMIT');
  });

  it('refuses an incompatible archived category with a clear error', async () => {
    day(null);
    vi.mocked(repo.createCustomCategoryWithClient).mockResolvedValueOnce({
      id: 'archived-bad',
      created: false,
      category: {
        id: 'archived-bad',
        name: 'skeletal_muscle_mass',
        display_name: 'Skeletal Muscle Mass',
        measurement_type: 'lbs',
        data_type: 'numeric',
        frequency: 'Daily',
        is_archived: true,
      },
    } as never);

    await expect(run([items[1]!])).rejects.toThrow(
      /hidden custom measurement.*cannot take a daily number/i
    );
    expect(statements()).toContain('ROLLBACK');
    expect(repo.upsertCustomMeasurementWithClient).not.toHaveBeenCalled();
  });

  it('keeps an existing historical entry on the same day when restoring a hidden category with replace=false', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE custom_categories')) {
        return { rows: [{ id: 'archived-smm' }], rowCount: 1 };
      }
      if (sql.includes('FROM custom_measurements')) {
        return {
          rows: [
            { category_id: 'archived-smm', value: '41.2', source: 'manual' },
          ],
        };
      }
      return { rows: [] };
    });
    vi.mocked(repo.createCustomCategoryWithClient).mockResolvedValueOnce({
      id: 'archived-smm',
      created: false,
      category: {
        id: 'archived-smm',
        name: 'skeletal_muscle_mass',
        display_name: 'Skeletal Muscle Mass',
        measurement_type: 'kg',
        data_type: 'numeric',
        frequency: 'Daily',
        is_archived: true,
      },
    } as never);

    expect(await run([items[1]!])).toEqual({
      saved: [],
      kept: ['skeletal_muscle_mass'],
    });
    expect(repo.upsertCustomMeasurementWithClient).not.toHaveBeenCalled();
  });

  it('rejects a second item colliding with a restored archived category display_name', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE custom_categories')) {
        return { rows: [{ id: 'archived-smm' }], rowCount: 1 };
      }
      return { rows: [] };
    });
    vi.mocked(repo.createCustomCategoryWithClient).mockResolvedValueOnce({
      id: 'archived-smm',
      created: false,
      category: {
        id: 'archived-smm',
        name: 'skeletal_muscle_mass',
        display_name: 'Muscle',
        measurement_type: 'kg',
        data_type: 'numeric',
        frequency: 'Daily',
        is_archived: true,
      },
    } as never);

    await expect(
      run([
        items[1]!,
        {
          field: 'lean_body_mass',
          value: 70,
          replace: false,
          destination: { name: 'muscle' },
        },
      ])
    ).rejects.toThrow('same custom measurement');
    expect(statements()).toContain('ROLLBACK');
  });

  it('retries creation if a concurrent delete removes the archived row before restore, and surfaces 403 on RLS denial', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE custom_categories')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [] };
    });
    vi.mocked(repo.createCustomCategoryWithClient)
      .mockResolvedValueOnce({
        id: 'archived-smm',
        created: false,
        category: {
          id: 'archived-smm',
          name: 'skeletal_muscle_mass',
          display_name: 'Skeletal Muscle Mass',
          measurement_type: 'kg',
          data_type: 'numeric',
          frequency: 'Daily',
          is_archived: true,
        },
      } as never)
      .mockResolvedValueOnce({
        id: 'recreated-smm',
        created: true,
        category: {
          id: 'recreated-smm',
          name: 'skeletal_muscle_mass',
          display_name: 'Skeletal Muscle Mass',
          measurement_type: 'kg',
          data_type: 'numeric',
          frequency: 'Daily',
          is_archived: false,
        },
      } as never);

    expect(await run([items[1]!])).toEqual({
      saved: ['skeletal_muscle_mass'],
      kept: [],
    });
    expect(repo.upsertCustomMeasurementWithClient).toHaveBeenCalledWith(
      expect.anything(),
      'user',
      'actor',
      'recreated-smm',
      43.8,
      '2025-05-02',
      null,
      null,
      null,
      'Daily',
      'manual'
    );

    // RLS UPDATE denial: UPDATE returns 0 rows while SELECT still sees is_archived = true.
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE custom_categories')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('WHERE id = $1 AND user_id = $2')) {
        return {
          rows: [
            {
              id: 'archived-smm',
              name: 'skeletal_muscle_mass',
              display_name: 'Skeletal Muscle Mass',
              measurement_type: 'kg',
              data_type: 'numeric',
              frequency: 'Daily',
              is_archived: true,
            },
          ],
        };
      }
      return { rows: [] };
    });
    vi.mocked(repo.createCustomCategoryWithClient).mockResolvedValueOnce({
      id: 'archived-smm',
      created: false,
      category: {
        id: 'archived-smm',
        name: 'skeletal_muscle_mass',
        display_name: 'Skeletal Muscle Mass',
        measurement_type: 'kg',
        data_type: 'numeric',
        frequency: 'Daily',
        is_archived: true,
      },
    } as never);

    await expect(run([items[1]!])).rejects.toMatchObject({
      code: '42501',
      statusCode: 403,
    });
  });
});
