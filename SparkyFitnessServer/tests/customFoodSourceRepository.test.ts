import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSystemClient } from '../db/poolManager.js';
import customFoodSourceRepository from '../models/customFoodSourceRepository.js';

vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(),
}));

const CONFIG = {
  name: 'Food DB',
  searchUrlTemplate: 'https://93.184.216.34/foods?q={{query}}',
  method: 'GET' as const,
  headersCiphertext: null,
  headersIv: null,
  headersAuthTag: null,
  bodyTemplate: null,
  resultsPath: '',
  fieldMap: {},
  nutritionBasis: 'perServing' as const,
  updatedByUserId: 'admin-1',
};

function mockClient(query: ReturnType<typeof vi.fn>) {
  const release = vi.fn();
  vi.mocked(getSystemClient).mockResolvedValue({ query, release } as never);
  return { release };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('customFoodSourceRepository transactions', () => {
  it('publishes config and global provider in one committed transaction', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith('INSERT INTO custom_food_source_config')) {
        return { rows: [{ id: 1, name: 'Food DB' }] };
      }
      if (sql.includes('SELECT id FROM external_data_providers')) {
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO external_data_providers')) {
        return { rows: [{ id: 'provider-1' }] };
      }
      return { rows: [] };
    });
    const { release } = mockClient(query);

    const row = await customFoodSourceRepository.saveConfigWithGlobalProvider(
      CONFIG,
      { name: 'Food DB', adminUserId: 'admin-1' }
    );

    expect(row).toMatchObject({ id: 1 });
    expect(query.mock.calls.map((call) => call[0])).toEqual(
      expect.arrayContaining([
        'BEGIN',
        'COMMIT',
        expect.stringContaining('INSERT INTO custom_food_source_config'),
        expect.stringContaining('INSERT INTO external_data_providers'),
      ])
    );
    expect(query).not.toHaveBeenCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });

  it('rolls back both writes if the provider upsert fails', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith('INSERT INTO custom_food_source_config')) {
        return { rows: [{ id: 1 }] };
      }
      if (sql.includes('SELECT id FROM external_data_providers')) {
        throw new Error('provider write failed');
      }
      return { rows: [] };
    });
    const { release } = mockClient(query);

    await expect(
      customFoodSourceRepository.saveConfigWithGlobalProvider(CONFIG, {
        name: 'Food DB',
        adminUserId: 'admin-1',
      })
    ).rejects.toThrow('provider write failed');

    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(query).not.toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('updates only when the expected updatedAt still matches', async () => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.startsWith('UPDATE custom_food_source_config')) {
        return { rows: [{ id: 1, name: 'Food DB' }], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM external_data_providers')) {
        return { rows: [{ id: 'provider-1' }] };
      }
      return { rows: [] };
    });
    const { release } = mockClient(query);

    const row = await customFoodSourceRepository.saveConfigWithGlobalProvider(
      CONFIG,
      { name: 'Food DB', adminUserId: 'admin-1' },
      { expectedUpdatedAt: '2026-12-16T12:00:00.123Z' }
    );

    expect(row).toMatchObject({ id: 1 });
    const updateCall = query.mock.calls.find(([sql]) =>
      String(sql).startsWith('UPDATE custom_food_source_config')
    );
    expect(updateCall?.[0]).toContain(
      "date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $12::timestamptz)"
    );
    expect(updateCall?.[1]?.at(-1)).toBe('2026-12-16T12:00:00.123Z');
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('returns a 409 conflict and rolls back when the version changed during the write', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith('UPDATE custom_food_source_config')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [] };
    });
    const { release } = mockClient(query);

    await expect(
      customFoodSourceRepository.saveConfigWithGlobalProvider(
        CONFIG,
        { name: 'Food DB', adminUserId: 'admin-1' },
        { expectedUpdatedAt: '2026-12-16T12:00:00.123Z' }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(query).not.toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('deletes config and global provider in one committed transaction', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith('DELETE FROM')) return { rowCount: 1 };
      return { rows: [] };
    });
    const { release } = mockClient(query);

    await expect(
      customFoodSourceRepository.deleteConfigWithGlobalProvider()
    ).resolves.toBe(true);

    expect(query.mock.calls.map((call) => call[0])).toEqual(
      expect.arrayContaining([
        'BEGIN',
        'COMMIT',
        expect.stringContaining('DELETE FROM custom_food_source_config'),
        expect.stringContaining('DELETE FROM external_data_providers'),
      ])
    );
    expect(release).toHaveBeenCalledOnce();
  });
});
