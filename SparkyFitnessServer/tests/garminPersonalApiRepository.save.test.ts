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
  it('resets the water push and replaces the connection in one transaction', async () => {
    await expect(
      saveGarminPersonalApiConnection('user-1', 'the-key', TOKEN)
    ).resolves.toEqual({ id: 'provider-1' });

    const sql = statements();
    expect(sql[0]).toBe('BEGIN');
    expect(sql[1]).toContain('INSERT INTO user_preferences');
    expect(sql[1]).toContain('garmin_push_water = FALSE');
    expect(sql[2]).toContain('DELETE FROM garmin_water_pushes');
    expect(sql[3]).toContain('INSERT INTO external_data_providers');
    expect(sql[4]).toBe('COMMIT');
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
