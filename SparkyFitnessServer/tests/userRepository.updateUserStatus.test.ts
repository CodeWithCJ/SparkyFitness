import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getSystemClient } from '../db/poolManager.js';
import userRepository from '../models/userRepository.js';

const { mockClearApiKeySessionCache } = vi.hoisted(() => ({
  mockClearApiKeySessionCache: vi.fn(),
}));

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock('../utils/apiKeySessionCache.js', () => ({
  clearApiKeySessionCache: mockClearApiKeySessionCache,
}));

const USER_ID = '11111111-2222-3333-4444-555555555555';

interface QueryCall {
  sql: string;
  params: unknown[] | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockClient(updateRowCount = 1): any {
  return {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.startsWith('UPDATE "user"')) {
        return {
          rows: updateRowCount > 0 ? [{ id: USER_ID }] : [],
          rowCount: updateRowCount,
        };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  };
}

function callsOf(client: {
  query: { mock: { calls: [string, unknown[]?][] } };
}): QueryCall[] {
  return client.query.mock.calls.map(([sql, params]) => ({ sql, params }));
}

describe('userRepository.updateUserStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('deactivating clears ban expiry, revokes sessions and API keys and clears the cache', async () => {
    const client = mockClient();
    vi.mocked(getSystemClient).mockResolvedValue(client);

    const result = await userRepository.updateUserStatus(USER_ID, false);

    expect(result).toBe(true);
    const calls = callsOf(client);
    expect(calls.map((call) => call.sql)).toEqual([
      'BEGIN',
      'UPDATE "user" SET banned = $1, ban_expires = NULL, updated_at = now() WHERE id = $2 RETURNING id',
      'DELETE FROM "session" WHERE user_id = $1 OR impersonated_by = $1',
      'DELETE FROM public.api_key WHERE reference_id = $1',
      'COMMIT',
    ]);
    expect(calls[1].params).toEqual([true, USER_ID]);
    expect(calls[2].params).toEqual([USER_ID]);
    expect(calls[3].params).toEqual([USER_ID]);
    expect(mockClearApiKeySessionCache).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('reactivating clears the cache without deleting credentials', async () => {
    const client = mockClient();
    vi.mocked(getSystemClient).mockResolvedValue(client);

    const result = await userRepository.updateUserStatus(USER_ID, true);

    expect(result).toBe(true);
    const calls = callsOf(client);
    expect(calls.map((call) => call.sql)).toEqual([
      'BEGIN',
      'UPDATE "user" SET banned = $1, ban_expires = NULL, updated_at = now() WHERE id = $2 RETURNING id',
      'COMMIT',
    ]);
    expect(calls[1].params).toEqual([false, USER_ID]);
    expect(mockClearApiKeySessionCache).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('does not clear the cache when the user does not exist', async () => {
    const client = mockClient(0);
    vi.mocked(getSystemClient).mockResolvedValue(client);

    const result = await userRepository.updateUserStatus(USER_ID, false);

    expect(result).toBe(false);
    expect(mockClearApiKeySessionCache).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledOnce();
  });
});
