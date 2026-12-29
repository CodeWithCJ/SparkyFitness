import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, release } = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn().mockResolvedValue({ query, release }),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'key',
  encrypt: vi.fn().mockResolvedValue({
    encryptedText: 'enc',
    iv: 'iv',
    tag: 'tag',
  }),
  decrypt: vi.fn(),
}));

import { saveGarminPersonalApiConnection } from '../models/garminPersonalApiRepository.js';

const TOKEN = { accessToken: 'token', expiresAt: new Date('2030-01-01') };
const statements = () => query.mock.calls.map(([sql]) => String(sql).trim());

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [{ id: 'provider-1' }] });
});

describe('saveGarminPersonalApiConnection', () => {
  it('resets the water push and inserts a new connection under an owner advisory lock', async () => {
    query.mockImplementation(async (sql: string) => {
      const normalized = String(sql).trim();
      if (normalized.startsWith('SELECT id')) return { rows: [] };
      if (normalized.startsWith('SELECT provider_name')) return { rows: [] };
      if (normalized.startsWith('INSERT INTO external_data_providers')) {
        return { rows: [{ id: 'provider-1', provider_name: 'garmin' }] };
      }
      return { rows: [] };
    });

    await expect(
      saveGarminPersonalApiConnection('user-1', 'the-key', TOKEN)
    ).resolves.toEqual({ id: 'provider-1', provider_name: 'garmin' });

    const sql = statements();
    expect(sql[0]).toBe('BEGIN');
    expect(sql[1]).toContain('pg_advisory_xact_lock');
    expect(sql[2]).toContain('INSERT INTO user_preferences');
    expect(sql[2]).toContain('garmin_push_water = FALSE');
    expect(sql[3]).toContain('DELETE FROM garmin_water_pushes');
    expect(sql[4]).toContain('FOR UPDATE');
    expect(sql[5]).toContain(
      'SELECT provider_name FROM external_data_providers'
    );
    expect(sql[6]).toContain('INSERT INTO external_data_providers');
    expect(sql[7]).toBe('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('updates an existing renamed Garmin connection in place inside the transaction', async () => {
    query.mockImplementation(async (sql: string) => {
      const normalized = String(sql).trim();
      if (normalized.startsWith('SELECT id'))
        return { rows: [{ id: 'prov-1' }] };
      if (normalized.startsWith('UPDATE external_data_providers')) {
        return { rows: [{ id: 'prov-1', provider_name: 'My Garmin Watch' }] };
      }
      return { rows: [] };
    });

    await expect(
      saveGarminPersonalApiConnection('user-1', 'the-key', TOKEN)
    ).resolves.toEqual({ id: 'prov-1', provider_name: 'My Garmin Watch' });

    const sql = statements();
    expect(sql[0]).toBe('BEGIN');
    expect(sql[1]).toContain('pg_advisory_xact_lock');
    expect(sql[2]).toContain('INSERT INTO user_preferences');
    expect(sql[3]).toContain('DELETE FROM garmin_water_pushes');
    expect(sql[4]).toContain('FOR UPDATE');
    expect(sql[5]).toContain('UPDATE external_data_providers');
    expect(sql[5]).toContain('provider_type = ANY($11::text[])');
    expect(sql[6]).toBe('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls everything back when saving the connection fails, keeping the old ledger', async () => {
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO external_data_providers')) {
        throw new Error('save failed');
      }
      return { rows: [] };
    });

    await expect(
      saveGarminPersonalApiConnection('user-1', 'the-key', TOKEN)
    ).rejects.toThrow('save failed');

    const sql = statements();
    expect(sql).toContain('ROLLBACK');
    expect(sql).not.toContain('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });
});
