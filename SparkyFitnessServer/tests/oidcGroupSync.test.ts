import { vi, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { syncUserGroups, type GroupSyncDeps } from '../utils/oidcGroupSync.js';

vi.mock('jose', () => ({
  decodeJwt: vi.fn((token: string) => {
    const parts = token.split('.');
    if (parts.length < 2) throw new Error('not a jwt');
    return JSON.parse(Buffer.from(parts[1], 'base64').toString());
  }),
}));

type AccountRow = {
  provider_id: string;
  id_token?: string | null;
  access_token?: string | null;
};

const createIdToken = (payload: Record<string, unknown>) => {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT' })
  ).toString('base64');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64');
  return `${header}.${body}.signature`;
};

describe('oidcGroupSync', () => {
  const userId = 'user-1';
  let accounts: AccountRow[];
  type Deps = Required<GroupSyncDeps>;
  let query: ReturnType<typeof vi.fn<Deps['pool']['query']>>;
  let getUserRole: ReturnType<
    typeof vi.fn<Deps['userRepository']['getUserRole']>
  >;
  let updateUserRole: ReturnType<
    typeof vi.fn<Deps['userRepository']['updateUserRole']>
  >;
  let getOidcProviderById: ReturnType<
    typeof vi.fn<Deps['oidcProviderRepository']['getOidcProviderById']>
  >;
  let deps: GroupSyncDeps;

  beforeEach(() => {
    accounts = [];
    // Behaves like the real query: only the account of the provider asked for.
    query = vi.fn<Deps['pool']['query']>(async (_text, values) => ({
      rows: accounts.filter(
        (a) => values?.[0] === userId && a.provider_id === values?.[1]
      ),
    }));
    getUserRole = vi
      .fn<Deps['userRepository']['getUserRole']>()
      .mockResolvedValue('user');
    updateUserRole = vi.fn<Deps['userRepository']['updateUserRole']>();
    getOidcProviderById = vi
      .fn<Deps['oidcProviderRepository']['getOidcProviderById']>()
      .mockResolvedValue(null);
    deps = {
      pool: { query },
      userRepository: { getUserRole, updateUserRole },
      oidcProviderRepository: { getOidcProviderById },
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('promotes when the provider grants its own admin group', async () => {
    accounts = [
      {
        provider_id: 'oidc-authentik',
        id_token: createIdToken({ groups: ['Admins', 'Users'] }),
      },
    ];
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authentik', adminGroup: 'Admins' },
    ]);
    expect(updateUserRole).toHaveBeenCalledWith(userId, 'admin');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('provider_id = $2'),
      [userId, 'oidc-authentik']
    );
  });

  it('revokes when the provider answers without the admin group', async () => {
    accounts = [
      {
        provider_id: 'oidc-authentik',
        id_token: createIdToken({ groups: ['Users'] }),
      },
    ];
    getUserRole.mockResolvedValue('admin');
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authentik', adminGroup: 'Admins' },
    ]);
    expect(updateUserRole).toHaveBeenCalledWith(userId, 'user');
  });

  it('does nothing when the role already matches', async () => {
    accounts = [
      {
        provider_id: 'oidc-authentik',
        id_token: createIdToken({ groups: ['Admins'] }),
      },
    ];
    getUserRole.mockResolvedValue('admin');
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authentik', adminGroup: 'Admins' },
    ]);
    expect(updateUserRole).not.toHaveBeenCalled();
  });

  it('treats a token without groups as an answer without the admin group', async () => {
    accounts = [
      {
        provider_id: 'oidc-authentik',
        id_token: createIdToken({ email: 'test@test.com' }),
      },
    ];
    getUserRole.mockResolvedValue('admin');
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authentik', adminGroup: 'Admins' },
    ]);
    expect(updateUserRole).toHaveBeenCalledWith(userId, 'user');
  });

  it("ignores another provider's groups for a provider's admin group", async () => {
    // The most recently used account is B, whose groups name A's admin group;
    // A's own account does not have it.
    accounts = [
      {
        provider_id: 'oidc-b',
        id_token: createIdToken({ groups: ['sparky-admins'] }),
      },
      {
        provider_id: 'oidc-a',
        id_token: createIdToken({ groups: ['Users'] }),
      },
    ];
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-a', adminGroup: 'sparky-admins' },
    ]);
    expect(updateUserRole).not.toHaveBeenCalledWith(userId, 'admin');
  });

  it('leaves the role alone when the provider has no linked account', async () => {
    accounts = [
      {
        provider_id: 'oidc-b',
        id_token: createIdToken({ groups: ['sparky-admins'] }),
      },
    ];
    getUserRole.mockResolvedValue('admin');
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-a', adminGroup: 'sparky-admins' },
    ]);
    expect(updateUserRole).not.toHaveBeenCalled();
  });

  it('keeps admin when any provider grants it', async () => {
    accounts = [
      {
        provider_id: 'oidc-a',
        id_token: createIdToken({ groups: ['Users'] }),
      },
      {
        provider_id: 'oidc-b',
        id_token: createIdToken({ groups: ['b-admins'] }),
      },
    ];
    getUserRole.mockResolvedValue('admin');
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-a', adminGroup: 'a-admins' },
      { accountProviderId: 'oidc-b', adminGroup: 'b-admins' },
    ]);
    expect(updateUserRole).not.toHaveBeenCalled();
  });

  it('does not match a group name by substring', async () => {
    accounts = [
      {
        provider_id: 'oidc-authentik',
        id_token: createIdToken({ groups: 'superadmin' }),
      },
    ];
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authentik', adminGroup: 'admin' },
    ]);
    expect(updateUserRole).not.toHaveBeenCalled();
  });

  it('skips a provider whose token has expired', async () => {
    const now = Math.floor(Date.now() / 1000);
    accounts = [
      {
        provider_id: 'oidc-authentik',
        id_token: createIdToken({ groups: ['Users'], exp: now - 3600 }),
      },
    ];
    getUserRole.mockResolvedValue('admin');
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authentik', adminGroup: 'Admins' },
    ]);
    expect(updateUserRole).not.toHaveBeenCalled();
  });

  it("asks the provider's own UserInfo with its own access token", async () => {
    accounts = [
      {
        provider_id: 'oidc-b',
        id_token: createIdToken({ email: 'b@test.com' }),
        access_token: 'token-of-b',
      },
      {
        provider_id: 'oidc-authelia',
        id_token: createIdToken({ email: 'test@test.com' }),
        access_token: 'token-of-authelia',
      },
    ];
    getOidcProviderById.mockResolvedValue({
      userInfoEndpoint: 'https://issuer.com/userinfo',
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ groups: ['Admins'] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    await syncUserGroups(deps, userId, [
      { accountProviderId: 'oidc-authelia', adminGroup: 'Admins' },
    ]);
    expect(updateUserRole).toHaveBeenCalledWith(userId, 'admin');
    expect(getOidcProviderById).toHaveBeenCalledWith('oidc-authelia');
    expect(fetchMock).toHaveBeenCalledWith('https://issuer.com/userinfo', {
      headers: { Authorization: 'Bearer token-of-authelia' },
    });
  });

  it('does nothing when no provider has an admin group to check', async () => {
    await syncUserGroups(deps, userId, []);
    expect(query).not.toHaveBeenCalled();
    expect(updateUserRole).not.toHaveBeenCalled();
  });
});
