import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import { getSystemClient } from '../db/poolManager.js';
import { decrypt, encrypt } from '../security/encryption.js';
import huaweiIntegration from '../integrations/huawei/huaweiService.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('axios', () => ({ default: { post: vi.fn(), delete: vi.fn() } }));
vi.mock('../db/poolManager.js', () => ({ getSystemClient: vi.fn() }));
vi.mock('../models/externalProviderRepository.js', () => ({
  withProviderTokenLock: vi.fn(
    async (_client: unknown, work: () => Promise<unknown>) => work()
  ),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(),
  decrypt: vi.fn(),
}));

const query = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({
    rows: [
      {
        encrypted_refresh_token: 'stored',
        encrypted_app_id: 'e',
        app_id_iv: 'i',
        app_id_tag: 't',
      },
    ],
    rowCount: 1,
  });
  vi.mocked(getSystemClient).mockResolvedValue({
    query,
    release: vi.fn(),
  } as unknown as Awaited<ReturnType<typeof getSystemClient>>);
  vi.mocked(decrypt).mockResolvedValue('secret');
  vi.mocked(encrypt).mockImplementation(async (text: string) => ({
    encryptedText: `enc:${text}`,
    iv: 'iv',
    tag: 'tag',
  }));
});

describe('Huawei OAuth', () => {
  it('asks for offline access and only the individual-developer scopes', async () => {
    const url = new URL(
      await huaweiIntegration.getAuthorizationUrl(
        'user',
        'https://host/huawei/callback'
      )
    );
    expect(url.host).toBe('oauth-login.cloud.huawei.com');
    expect(url.searchParams.get('access_type')).toBe('offline');
    const scopes = url.searchParams.get('scope')!.split(' ');
    expect(scopes).toContain('openid');
    expect(scopes.join()).not.toMatch(/heartrate|sleep|heightweight/);
  });

  it('keeps the stored refresh token when Huawei sends none', async () => {
    vi.mocked(axios.post).mockResolvedValue({
      data: { access_token: 'new', expires_in: 3600 },
    });
    await expect(huaweiIntegration.refreshAccessToken('user')).resolves.toBe(
      'new'
    );
    const update = query.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE external_data_providers')
    )!;
    expect(update[0]).toContain('COALESCE($4, encrypted_refresh_token)');
    expect(update[1].slice(3, 6)).toEqual([null, null, null]);
  });

  it('asks the person to reconnect when the refresh token is dead', async () => {
    vi.mocked(axios.post).mockRejectedValue({
      response: { data: { error: 1203, sub_error: 11205 } },
    });
    await expect(huaweiIntegration.refreshAccessToken('user')).rejects.toThrow(
      /connect it again/
    );
  });
});
