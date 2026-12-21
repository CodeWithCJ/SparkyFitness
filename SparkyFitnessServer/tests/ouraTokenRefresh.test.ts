import { vi, beforeEach, describe, expect, it } from 'vitest';
import axios from 'axios';
import { getSystemClient } from '../db/poolManager.js';
import { encrypt, decrypt } from '../security/encryption.js';
import ouraService from '../integrations/oura/ouraService.js';
import { OAuthStateError } from '../utils/oauthState.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/diagnosticLogger.js', () => ({ logRawResponse: vi.fn() }));
vi.mock('axios', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
vi.mock('../db/poolManager.js', () => ({ getSystemClient: vi.fn() }));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(),
  decrypt: vi.fn(),
}));

function mockClient() {
  const client = {
    // Values are irrelevant because decrypt is stubbed, but the refresh
    // requires a stored refresh token.
    query: vi.fn().mockResolvedValue({
      rows: [{ encrypted_refresh_token: 'g' }],
      rowCount: 1,
    }),
    release: vi.fn(),
  };
  vi.mocked(getSystemClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof getSystemClient>>
  );
  return client;
}

// First keyword of each statement the refresh sent, e.g. ['BEGIN', 'SELECT', 'COMMIT'].
function statements(client: ReturnType<typeof mockClient>) {
  return client.query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(decrypt).mockResolvedValue('decrypted-value');
  vi.mocked(encrypt).mockResolvedValue({
    encryptedText: 'enc',
    iv: 'iv',
    tag: 'tag',
  });
});

describe('Oura token refresh', () => {
  it('locks the provider row and saves the new tokens in one transaction', async () => {
    const client = mockClient();
    vi.mocked(axios.post).mockResolvedValue({
      data: {
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 86400,
        scope: 'daily',
      },
    });

    await expect(ouraService.refreshAccessToken('user-1')).resolves.toBe(
      'new-access'
    );

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']);
    expect(client.query.mock.calls[1][0]).toMatch(/FOR UPDATE/);
    expect(client.release).toHaveBeenCalled();
  });

  it('releases the lock when Oura rejects the refresh', async () => {
    const client = mockClient();
    vi.mocked(axios.post).mockRejectedValue(new Error('invalid_grant'));

    await expect(ouraService.refreshAccessToken('user-1')).rejects.toThrow(
      'invalid_grant'
    );

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    expect(client.release).toHaveBeenCalled();
  });
});

// One provider row whose oauth_state behaves like the real column: the issue
// statement stamps it, the claim statement clears it only on an exact match.
function statefulClient() {
  const row: Record<string, string | null> = {
    id: 'row-1',
    user_id: 'user-1',
    oauth_state: null,
    encrypted_app_id: 'a',
    app_id_iv: 'b',
    app_id_tag: 'c',
    encrypted_app_key: 'd',
    app_key_iv: 'e',
    app_key_tag: 'f',
  };
  const client = {
    query: vi.fn(async (sql: string, values: unknown[] = []) => {
      if (sql.includes('SET oauth_state = $1')) {
        row.oauth_state = values[0] as string;
        return { rows: [row], rowCount: 1 };
      }
      if (sql.includes('WHERE oauth_state = $1')) {
        if (row.oauth_state !== values[0] || row.user_id !== values[2]) {
          return { rows: [], rowCount: 0 };
        }
        row.oauth_state = null;
        return { rows: [{ ...row }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  };
  vi.mocked(getSystemClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof getSystemClient>>
  );
  return client;
}

describe('Oura linking state', () => {
  const REDIRECT = 'https://app.test/oura/callback';

  it('exchanges a code once per issued state and refuses the repeat', async () => {
    statefulClient();
    vi.mocked(axios.post).mockResolvedValue({
      data: {
        access_token: 'access',
        refresh_token: 'refresh',
        expires_in: 86400,
        scope: 'daily',
      },
    });
    vi.mocked(axios.get).mockResolvedValue({ data: { id: 'oura-user' } });

    const url = new URL(
      await ouraService.getAuthorizationUrl('user-1', REDIRECT)
    );
    const state = url.searchParams.get('state');
    expect(state).toMatch(/^[0-9a-f]{64}\.\d+$/);

    await expect(
      ouraService.exchangeCodeForTokens(state, 'code', REDIRECT, 'user-1')
    ).resolves.toMatchObject({ success: true, ownerUserId: 'user-1' });

    await expect(
      ouraService.exchangeCodeForTokens(state, 'code', REDIRECT, 'user-1')
    ).rejects.toMatchObject({ reason: 'unknown' });
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('refuses a state issued to another user without calling Oura', async () => {
    statefulClient();
    const url = new URL(
      await ouraService.getAuthorizationUrl('user-1', REDIRECT)
    );

    await expect(
      ouraService.exchangeCodeForTokens(
        url.searchParams.get('state'),
        'code',
        REDIRECT,
        'user-2'
      )
    ).rejects.toBeInstanceOf(OAuthStateError);
    expect(axios.post).not.toHaveBeenCalled();
  });
});
