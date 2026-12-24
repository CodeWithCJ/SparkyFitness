import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { decrypt } from '../security/encryption.js';
import {
  pinOwnGarminProviderSnapshot,
  replaceGarminTokensIfUnchanged,
} from '../models/externalProviderRepository.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(),
  decrypt: vi.fn(),
}));

const UPDATE = {
  encrypted_garth_dump: 'enc-new',
  garth_dump_iv: 'iv',
  garth_dump_tag: 'tag',
  token_expires_at: null,
  external_user_id: 'garmin-guid',
};

function mockClient(rows: Array<Record<string, string>>) {
  const client = {
    query: vi
      .fn()
      .mockImplementation(async (sql: string) =>
        sql.trim().startsWith('SELECT') ? { rows } : { rows: [] }
      ),
    release: vi.fn(),
  };
  vi.mocked(getClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof getClient>>
  );
  return client;
}

// First keyword of each statement sent, e.g. ['BEGIN', 'SELECT', 'COMMIT'].
function statements(client: ReturnType<typeof mockClient>) {
  return client.query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0]);
}

const STORED_ROW = {
  id: 'provider-1',
  encrypted_garth_dump: 'enc-old',
  garth_dump_iv: 'iv-old',
  garth_dump_tag: 'tag-old',
};

beforeEach(() => vi.clearAllMocks());

describe('replaceGarminTokensIfUnchanged', () => {
  it('saves the refreshed tokens while the stored ones are those the request sent', async () => {
    const client = mockClient([STORED_ROW]);
    vi.mocked(decrypt).mockResolvedValue('sent-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', UPDATE)
    ).resolves.toBe(true);

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']);
    expect(client.query.mock.calls[1][0]).toMatch(/FOR UPDATE/);
    expect(client.query.mock.calls[2][1]).toEqual([
      'enc-new',
      'iv',
      'tag',
      null,
      'garmin-guid',
      'provider-1',
    ]);
    expect(client.release).toHaveBeenCalled();
  });

  it('keeps newer tokens that were saved after the request was sent', async () => {
    const client = mockClient([STORED_ROW]);
    vi.mocked(decrypt).mockResolvedValue('newer-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', UPDATE)
    ).resolves.toBe(false);

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    expect(client.release).toHaveBeenCalled();
  });

  it('saves nothing when no Garmin tokens are stored', async () => {
    const client = mockClient([]);

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', UPDATE)
    ).resolves.toBe(false);

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('scopes the lock and save to the pinned provider row and external_user_id', async () => {
    const client = mockClient([
      { ...STORED_ROW, external_user_id: 'garmin-guid' },
    ]);
    vi.mocked(decrypt).mockResolvedValue('sent-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', UPDATE, {
        providerId: 'provider-1',
        externalUserId: 'garmin-guid',
      })
    ).resolves.toBe(true);

    expect(client.query.mock.calls[1][0]).toMatch(/AND id = \$2/);
    expect(client.query.mock.calls[1][1]).toEqual(['user-1', 'provider-1']);
    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']);
  });

  it('refuses to overwrite when the row external_user_id changed in place', async () => {
    const client = mockClient([
      { ...STORED_ROW, external_user_id: 'garmin-guid-b' },
    ]);
    vi.mocked(decrypt).mockResolvedValue('sent-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', UPDATE, {
        providerId: 'provider-1',
        externalUserId: 'garmin-guid-a',
      })
    ).resolves.toBe(false);

    expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('preserves a verified external_user_id if a refreshed token falls back to the synthetic id', async () => {
    const client = mockClient([
      { ...STORED_ROW, external_user_id: 'garmin-guid-a' },
    ]);
    vi.mocked(decrypt).mockResolvedValue('sent-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', {
        ...UPDATE,
        external_user_id: 'garmin_user_user-1',
      })
    ).resolves.toBe(true);

    expect(client.query.mock.calls[2][1]).toEqual([
      'enc-new',
      'iv',
      'tag',
      null,
      'garmin-guid-a',
      'provider-1',
    ]);
  });

  it('preserves a per-link synthetic external_user_id on a generic fallback refresh', async () => {
    const client = mockClient([
      { ...STORED_ROW, external_user_id: 'garmin_user_user-1_link-uuid-1' },
    ]);
    vi.mocked(decrypt).mockResolvedValue('sent-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', {
        ...UPDATE,
        external_user_id: 'garmin_user_user-1',
      })
    ).resolves.toBe(true);

    expect(client.query.mock.calls[2][1]).toEqual([
      'enc-new',
      'iv',
      'tag',
      null,
      'garmin_user_user-1_link-uuid-1',
      'provider-1',
    ]);
  });

  it('preserves a per-link synthetic external_user_id even when a refresh learns a verified GUID', async () => {
    const client = mockClient([
      { ...STORED_ROW, external_user_id: 'garmin_user_user-1_link-uuid-1' },
    ]);
    vi.mocked(decrypt).mockResolvedValue('sent-tokens');

    await expect(
      replaceGarminTokensIfUnchanged('user-1', 'sent-tokens', {
        ...UPDATE,
        external_user_id: 'garmin-guid-a',
      })
    ).resolves.toBe(true);

    expect(client.query.mock.calls[2][1]).toEqual([
      'enc-new',
      'iv',
      'tag',
      null,
      'garmin_user_user-1_link-uuid-1',
      'provider-1',
    ]);
  });
});

describe('pinOwnGarminProviderSnapshot', () => {
  it('reads and promotes generic, null, or empty external_user_id under the same row lock', async () => {
    for (const initial of ['garmin_user_user-1', null, '']) {
      vi.clearAllMocks();
      const client = mockClient([
        {
          ...STORED_ROW,
          user_id: 'user-1',
          external_user_id: initial as unknown as string,
        },
      ]);
      vi.mocked(decrypt).mockResolvedValue('sent-tokens');

      await expect(
        pinOwnGarminProviderSnapshot(
          'user-1',
          'garmin_user_user-1_gen-1',
          () => true
        )
      ).resolves.toEqual({
        id: 'provider-1',
        user_id: 'user-1',
        external_user_id: 'garmin_user_user-1_gen-1',
        garth_dump: 'sent-tokens',
      });

      expect(statements(client)).toEqual([
        'BEGIN',
        'SELECT',
        'UPDATE',
        'COMMIT',
      ]);
      expect(client.query.mock.calls[1][0]).toMatch(/FOR UPDATE/);
      expect(client.query.mock.calls[2][1]).toEqual([
        'garmin_user_user-1_gen-1',
        'provider-1',
      ]);
      expect(client.release).toHaveBeenCalled();
    }
  });

  it('returns verified or per-link synthetic rows unchanged without updating', async () => {
    for (const existing of ['garmin-guid-a', 'garmin_user_user-1_gen-0']) {
      vi.clearAllMocks();
      const client = mockClient([
        {
          ...STORED_ROW,
          user_id: 'user-1',
          external_user_id: existing,
        },
      ]);
      vi.mocked(decrypt).mockResolvedValue('sent-tokens');

      await expect(
        pinOwnGarminProviderSnapshot(
          'user-1',
          'garmin_user_user-1_gen-1',
          () => true
        )
      ).resolves.toEqual({
        id: 'provider-1',
        user_id: 'user-1',
        external_user_id: existing,
        garth_dump: 'sent-tokens',
      });

      expect(statements(client)).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
      expect(client.release).toHaveBeenCalled();
    }
  });

  it('returns null when the row is missing, lacks tokens, or decrypt fails', async () => {
    mockClient([]);
    await expect(
      pinOwnGarminProviderSnapshot(
        'user-1',
        'garmin_user_user-1_gen-1',
        () => true
      )
    ).resolves.toBeNull();

    mockClient([
      {
        id: 'provider-1',
        user_id: 'user-1',
        external_user_id: null as unknown as string,
        encrypted_garth_dump: null as unknown as string,
      },
    ]);
    await expect(
      pinOwnGarminProviderSnapshot(
        'user-1',
        'garmin_user_user-1_gen-1',
        () => true
      )
    ).resolves.toBeNull();

    mockClient([
      {
        ...STORED_ROW,
        user_id: 'user-1',
        external_user_id: 'garmin_user_user-1',
      },
    ]);
    vi.mocked(decrypt).mockRejectedValueOnce(new Error('bad key'));
    await expect(
      pinOwnGarminProviderSnapshot(
        'user-1',
        'garmin_user_user-1_gen-1',
        () => true
      )
    ).resolves.toBeNull();
  });
});
