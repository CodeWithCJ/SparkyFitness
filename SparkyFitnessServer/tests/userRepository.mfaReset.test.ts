import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getSystemClient } from '../db/poolManager.js';
import userRepository from '../models/userRepository.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

const USER_ID = '11111111-2222-3333-4444-555555555555';

function mockClient() {
  return {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
    release: vi.fn(),
  };
}

function twoFactorQueries(client: ReturnType<typeof mockClient>): string[] {
  return client.query.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .filter(
      (sql: string) =>
        sql.includes('"two_factor"') && !sql.includes('UPDATE "user"')
    );
}

describe('markTwoFactorEnabled', () => {
  it('only turns the flag on while a verified authenticator setup exists', async () => {
    const client = mockClient();
    vi.mocked(getSystemClient).mockResolvedValue(client as never);
    await userRepository.markTwoFactorEnabled(USER_ID);
    const sqls = client.query.mock.calls.map((call) => String(call[0]));
    // The row lock comes before the check, inside one transaction.
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls[1]).toContain('FOR UPDATE');
    expect(sqls[2]).toContain('tf.verified IS TRUE');
    expect(sqls[3]).toBe('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });
});

describe('updateUserMfaSettings and the two_factor row', () => {
  it('counts only a verified authenticator setup toward the global flag', async () => {
    const client = mockClient();
    vi.mocked(getSystemClient).mockResolvedValue(client as never);
    await userRepository.updateUserMfaSettings(
      USER_ID,
      undefined,
      undefined,
      false,
      undefined,
      undefined
    );
    const sql = String(
      client.query.mock.calls.find((call) =>
        String(call[0]).includes('UPDATE "user"')
      )?.[0]
    );
    expect(sql).toContain('tf.verified IS TRUE');
    expect(sql).not.toMatch(/two_factor_enabled = \(COALESCE\(\$2/);
  });

  let client: ReturnType<typeof mockClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    client = mockClient();
    vi.mocked(getSystemClient).mockResolvedValue(client as never);
  });

  it('runs a reset in one transaction, so it is seen whole', async () => {
    await userRepository.updateUserMfaSettings(
      USER_ID,
      null,
      false,
      false,
      [],
      false
    );
    const sqls = client.query.mock.calls.map((call) => String(call[0]));
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls[sqls.length - 1]).toBe('COMMIT');
  });

  it('rolls back when a step fails', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockRejectedValueOnce(new Error('boom'));
    await expect(
      userRepository.updateUserMfaSettings(
        USER_ID,
        null,
        false,
        false,
        [],
        false
      )
    ).rejects.toThrow('boom');
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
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
