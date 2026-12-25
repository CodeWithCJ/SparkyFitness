import { vi, beforeEach, describe, expect, it } from 'vitest';
import axios from 'axios';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { encrypt, decrypt } from '../security/encryption.js';
import dexcomService, {
  DexcomLinkSupersededError,
  DexcomReauthRequiredError,
} from '../integrations/dexcom/dexcomService.js';
import { OAuthStateError } from '../utils/oauthState.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('axios', () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
    isAxiosError: (error: unknown) =>
      !!(error as { isAxiosError?: boolean })?.isAxiosError,
  },
}));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(),
  decrypt: vi.fn(),
}));

const EXPIRED = new Date(Date.now() - 60_000);

function mockClient(row: Record<string, unknown> = {}) {
  const client = {
    query: vi.fn().mockResolvedValue({
      rows: [
        {
          id: 'provider-1',
          base_url: 'eu',
          encrypted_refresh_token: 'stored-refresh',
          encrypted_access_token: 'stored-access',
          token_expires_at: EXPIRED,
          ...row,
        },
      ],
      rowCount: 1,
    }),
    release: vi.fn(),
  };
  const pooled = client as unknown as Awaited<
    ReturnType<typeof getSystemClient>
  >;
  vi.mocked(getSystemClient).mockResolvedValue(pooled);
  vi.mocked(getClient).mockResolvedValue(pooled);
  return client;
}

// First keyword of each statement, e.g. ['BEGIN', 'SELECT', 'COMMIT'].
function statements(client: ReturnType<typeof mockClient>) {
  return client.query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0]);
}

function httpError(status: number, data: unknown = {}) {
  return Object.assign(new Error(`HTTP ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(decrypt).mockImplementation(async (value) => `plain:${value}`);
  vi.mocked(encrypt).mockImplementation(async (value) => ({
    encryptedText: `enc:${value}`,
    iv: 'iv',
    tag: 'tag',
  }));
});

describe('Dexcom token refresh', () => {
  it('spends the refresh token under the row lock and stores the new pair before commit', async () => {
    const client = mockClient();
    vi.mocked(axios.post).mockResolvedValue({
      data: {
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 7200,
      },
    });

    await expect(dexcomService.refreshAccessToken('user-1')).resolves.toEqual({
      accessToken: 'new-access',
      host: 'https://api.dexcom.eu',
    });

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']);
    expect(client.query.mock.calls[1][0]).toMatch(/FOR UPDATE/);
    const [url, body] = vi.mocked(axios.post).mock.calls[0];
    expect(url).toBe('https://api.dexcom.eu/v3/oauth2/token');
    const form = new URLSearchParams(body as string);
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('plain:stored-refresh');
    const updateParams = client.query.mock.calls[2][1] as unknown[];
    expect(updateParams).toContain('enc:new-refresh');
    expect(client.release).toHaveBeenCalled();
  });

  it('does not spend the refresh token when another sync refreshed while it waited', async () => {
    const client = mockClient({
      token_expires_at: new Date(Date.now() + 60 * 60 * 1000),
    });

    await expect(dexcomService.refreshAccessToken('user-1')).resolves.toEqual({
      accessToken: 'plain:stored-access',
      host: 'https://api.dexcom.eu',
    });

    expect(axios.post).not.toHaveBeenCalled();
    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
  });

  it('clears the tokens and asks for a reconnect when Dexcom rejects the refresh token', async () => {
    const client = mockClient();
    vi.mocked(axios.post).mockRejectedValue(
      httpError(400, { error: 'invalid_grant' })
    );

    await expect(
      dexcomService.refreshAccessToken('user-1')
    ).rejects.toBeInstanceOf(DexcomReauthRequiredError);

    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']);
    expect(client.query.mock.calls[2][0]).toMatch(
      /encrypted_refresh_token = NULL/
    );
  });

  it('keeps the stored refresh token on a client authentication failure', async () => {
    const client = mockClient();
    vi.mocked(axios.post).mockRejectedValue(httpError(401));

    await expect(dexcomService.refreshAccessToken('user-1')).rejects.toThrow(
      'HTTP 401'
    );

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
  });

  it('refuses a refresh answer without a new refresh token', async () => {
    const client = mockClient();
    vi.mocked(axios.post).mockResolvedValue({
      data: { access_token: 'new-access', expires_in: 7200 },
    });

    await expect(dexcomService.refreshAccessToken('user-1')).rejects.toThrow(
      /refresh_token/
    );
    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
  });
});

describe('Dexcom link callback', () => {
  it('stores nothing when a disconnect or newer Connect replaced the link while it ran', async () => {
    const client = mockClient();
    const issued = `${'a'.repeat(64)}.${Date.now()}`;
    client.query
      .mockResolvedValueOnce({ rows: [], rowCount: null }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'provider-1',
            user_id: 'user-1',
            encrypted_app_id: 'app-id',
            app_id_iv: 'iv',
            app_id_tag: 'tag',
            encrypted_app_key: 'app-key',
            app_key_iv: 'iv',
            app_key_tag: 'tag',
          },
        ],
        rowCount: 1,
      }) // claim
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // marker
      .mockResolvedValueOnce({ rows: [], rowCount: null }) // COMMIT
      .mockResolvedValueOnce({ rows: [{ base_url: 'us' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // token write
    vi.mocked(axios.post).mockResolvedValue({
      data: { access_token: 'new-access', refresh_token: 'new-refresh' },
    });
    vi.mocked(axios.get).mockResolvedValue({ data: {} });

    await expect(
      dexcomService.exchangeCodeForTokens(
        issued,
        'auth-code-1',
        'http://localhost:8080/dexcom/callback',
        'user-1'
      )
    ).rejects.toBeInstanceOf(DexcomLinkSupersededError);

    const marker = client.query.mock.calls[2][1]?.[0];
    expect(marker).toBe(`linking:${issued}`);
    const [tokenWrite, params] = client.query.mock.calls[5];
    expect(tokenWrite).toMatch(/WHERE id = \$10 AND oauth_state = \$11/);
    expect(params?.[10]).toBe(marker);
  });

  it.each([
    ['a repeated callback', 1, OAuthStateError],
    ['a link that ended before the callback', 0, DexcomLinkSupersededError],
  ])('tells %s apart', async (_name, held, expected) => {
    const client = mockClient();
    client.query
      .mockResolvedValueOnce({ rows: [], rowCount: null }) // BEGIN
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // claim
      .mockResolvedValueOnce({ rows: [], rowCount: null }) // COMMIT
      .mockResolvedValueOnce({ rows: [], rowCount: held }); // linking or linked

    await expect(
      dexcomService.exchangeCodeForTokens(
        `${'a'.repeat(64)}.${Date.now()}`,
        'auth-code-1',
        'http://localhost:8080/dexcom/callback',
        'user-1'
      )
    ).rejects.toBeInstanceOf(expected);
    // A repeat must leave the first callback's marker alone.
    expect(statements(client)).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'SELECT']);
  });
});

describe('Dexcom readings request', () => {
  const session = {
    accessToken: 'plain:stored-access',
    host: 'https://api.dexcom.com',
  };

  it('clears the pair Dexcom refused twice', async () => {
    const client = mockClient({ encrypted_access_token: 'enc-new' });
    vi.mocked(axios.get).mockRejectedValue(httpError(401));
    vi.mocked(axios.post).mockResolvedValue({
      data: { access_token: 'plain:enc-new', refresh_token: 'new-refresh' },
    });

    await expect(
      dexcomService.fetchEgvs('user-1', session, 0, 1000)
    ).rejects.toBeInstanceOf(DexcomReauthRequiredError);
    expect(client.query.mock.calls.at(-2)?.[0]).toMatch(
      /encrypted_refresh_token = NULL/
    );
  });

  it('keeps a pair stored by a reconnect while the request ran', async () => {
    const client = mockClient();
    vi.mocked(axios.get).mockRejectedValue(httpError(401));
    vi.mocked(axios.post).mockResolvedValue({
      data: { access_token: 'refreshed', refresh_token: 'new-refresh' },
    });

    await expect(
      dexcomService.fetchEgvs('user-1', session, 0, 1000)
    ).rejects.toThrow('HTTP 401');
    expect(statements(client).slice(-3)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
  });

  it('refuses an answer without a records list but accepts an empty one', async () => {
    mockClient();
    vi.mocked(axios.get).mockResolvedValueOnce({ data: {} });
    await expect(
      dexcomService.fetchEgvs('user-1', session, 0, 1000)
    ).rejects.toThrow(/list of readings/);

    vi.mocked(axios.get).mockResolvedValueOnce({ data: { records: [] } });
    await expect(
      dexcomService.fetchEgvs('user-1', session, 0, 1000)
    ).resolves.toEqual({ records: [], session });
  });
});

describe('Dexcom provider edit', () => {
  const stored = {
    provider_type: 'dexcom',
    base_url: 'us',
    encrypted_app_id: 'app-1',
  };

  it.each([
    ['a new region', { base_url: 'sandbox' }, true],
    ['a new client id', { app_id: 'app-2' }, true],
    ['another type', { provider_type: 'oura' }, true],
    [
      'only a name and secret',
      {
        provider_name: 'CGM',
        provider_type: 'dexcom',
        base_url: 'us',
        app_id: 'plain:app-1',
        app_key: 'fixed',
      },
      false,
    ],
  ])('%s: ends the link only when it must', async (_name, update, ends) => {
    const client = mockClient(stored);
    await dexcomService.updateDexcomProvider('provider-1', 'user-1', update);
    expect(statements(client)).toEqual(
      ends
        ? ['BEGIN', 'SELECT', 'UPDATE', 'UPDATE', 'COMMIT']
        : ['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']
    );
    if (ends) {
      expect(client.query.mock.calls[3][0]).toMatch(/oauth_state = NULL/);
    }
  });
});
