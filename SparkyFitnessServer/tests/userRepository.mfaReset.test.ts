import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getSystemClient } from '../db/poolManager.js';
import userRepository from '../models/userRepository.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

const USER_ID = '11111111-2222-3333-4444-555555555555';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockClient(): any {
  return {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
    release: vi.fn(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function twoFactorQueries(client: any): string[] {
  return client.query.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .filter((sql: string) => sql.includes('"two_factor"'));
}

describe('updateUserMfaSettings and the two_factor row', () => {
  let client: ReturnType<typeof mockClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    client = mockClient();
    vi.mocked(getSystemClient).mockResolvedValue(client);
  });

  it('deletes the whole row when the secret is cleared (admin MFA reset)', async () => {
    await userRepository.updateUserMfaSettings(
      USER_ID,
      null,
      false,
      false,
      [],
      false
    );

    const queries = twoFactorQueries(client);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('DELETE FROM "two_factor"');
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM "two_factor"'),
      [USER_ID]
    );
    expect(client.release).toHaveBeenCalled();
  });

  it('leaves the row alone when no secret or codes are given (email codes switch)', async () => {
    await userRepository.updateUserMfaSettings(
      USER_ID,
      undefined,
      false,
      true,
      undefined,
      undefined
    );

    expect(twoFactorQueries(client)).toHaveLength(0);
  });

  it('still writes a secret and recovery codes', async () => {
    await userRepository.updateUserMfaSettings(
      USER_ID,
      'SECRET',
      true,
      false,
      ['code-1'],
      undefined
    );

    const queries = twoFactorQueries(client);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('INSERT INTO "two_factor"');
  });
});
