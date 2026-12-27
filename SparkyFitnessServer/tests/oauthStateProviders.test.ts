import { beforeEach, describe, expect, it, vi } from 'vitest';

// Strava, Oura, Fitbit and Google Health tie a callback to the link the person
// started: the state is single-use, bound to the signed-in user, and consumed
// before anything is decrypted or sent to the provider.

const { query, release, post, get, decrypt } = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
  post: vi.fn(),
  get: vi.fn(),
  decrypt: vi.fn(),
}));

vi.mock('axios', () => ({ default: { post, get } }));
vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(async () => ({ query, release })),
  getClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/diagnosticLogger.js', () => ({ logRawResponse: vi.fn() }));
vi.mock('../models/externalProviderRepository.js', () => ({
  withProviderTokenLock: vi.fn(),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'key',
  decrypt,
  encrypt: vi.fn(async (text: string) => ({
    encryptedText: `enc:${text}`,
    iv: 'iv',
    tag: 'tag',
  })),
}));

import stravaService from '../integrations/strava/stravaService.js';
import ouraService from '../integrations/oura/ouraService.js';
import fitbitService from '../integrations/fitbit/fitbitService.js';
import googleHealthService from '../integrations/googlehealth/googleHealthService.js';
import huaweiService from '../integrations/huawei/huaweiService.js';
import { OAuthStateError } from '../utils/oauthState.js';

const ACTOR = 'user-1';
const ROW_ID = 'row-1';
const freshState = (ageMs = 0) => `${'a'.repeat(64)}.${Date.now() - ageMs}`;

const credentialRow = {
  id: ROW_ID,
  user_id: ACTOR,
  encrypted_app_id: 'e1',
  app_id_iv: 'i1',
  app_id_tag: 't1',
  encrypted_app_key: 'e2',
  app_key_iv: 'i2',
  app_key_tag: 't2',
};

const tokenResponse = {
  data: {
    access_token: 'access',
    refresh_token: 'refresh',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    scope: 'read',
    athlete: { id: 7 },
  },
};

type Exchange = (
  state: unknown,
  actor: string
) => Promise<{ success: boolean }>;

const providers: Array<[string, string, Exchange]> = [
  [
    'strava',
    'strava',
    (state, actor) => stravaService.exchangeCodeForTokens(state, 'code', actor),
  ],
  [
    'oura',
    'oura',
    (state, actor) =>
      ouraService.exchangeCodeForTokens(state, 'code', 'https://x/cb', actor),
  ],
  [
    'huawei',
    'huawei',
    (state, actor) =>
      huaweiService.exchangeCodeForTokens(state, 'code', 'https://x/cb', actor),
  ],
  [
    'fitbit',
    'fitbit',
    (state, actor) =>
      fitbitService.exchangeCodeForTokens(state, 'code', 'https://x/cb', actor),
  ],
  [
    'googlehealth',
    'googlehealth',
    (state, actor) =>
      googleHealthService.exchangeCodeForTokens(
        state,
        'code',
        'https://x/cb',
        actor
      ),
  ],
];

/** The claim UPDATE matches only the row that holds this exact state for this user. */
function holdState(heldState: string, ownerId: string) {
  query.mockImplementation(async (sql: string, values: unknown[] = []) => {
    if (sql.includes('SET oauth_state = NULL')) {
      const [state, , actor] = values as string[];
      return state === heldState && actor === ownerId
        ? { rows: [credentialRow], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 1 };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  decrypt.mockResolvedValue('plain');
  post.mockResolvedValue(tokenResponse);
  get.mockResolvedValue({ data: { id: 'oura-user' } });
});

describe.each(providers)('%s OAuth state', (_name, providerType, exchange) => {
  it('links the account and saves the tokens on the claimed row', async () => {
    const state = freshState();
    holdState(state, ACTOR);

    await expect(exchange(state, ACTOR)).resolves.toMatchObject({
      success: true,
    });

    const save = query.mock.calls.find(([sql]) =>
      String(sql).includes('SET encrypted_access_token')
    );
    expect(save).toBeDefined();
    expect(String(save?.[0])).toMatch(/WHERE id = \$\d+ AND user_id = \$\d+/);
    // The type is kept as a guard: a row edited to another provider while the
    // token request was pending is not written.
    expect(String(save?.[0])).toContain(`provider_type = '${providerType}'`);
    expect((save?.[1] as unknown[]).slice(-2)).toEqual([ROW_ID, ACTOR]);
    expect(release).toHaveBeenCalled();
  });

  it('refuses to report success when the row changed provider meanwhile', async () => {
    const state = freshState();
    query.mockImplementation(async (sql: string, values: unknown[] = []) => {
      if (sql.includes('SET oauth_state = NULL')) {
        return values[0] === state
          ? { rows: [credentialRow], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      // The save matches no row: it was changed to another provider.
      return { rows: [], rowCount: 0 };
    });
    await expect(exchange(state, ACTOR)).rejects.toThrow(/could not be linked/);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['malformed', 'not-a-state'],
    ['a legacy user id', ACTOR],
  ])(
    'refuses %s state without touching the provider',
    async (_label, state) => {
      holdState(freshState(), ACTOR);
      await expect(exchange(state, ACTOR)).rejects.toBeInstanceOf(
        OAuthStateError
      );
      expect(post).not.toHaveBeenCalled();
      expect(decrypt).not.toHaveBeenCalled();
    }
  );

  it('refuses an expired state and burns it', async () => {
    const state = freshState(11 * 60 * 1000);
    holdState(state, ACTOR);
    await expect(exchange(state, ACTOR)).rejects.toMatchObject({
      reason: 'expired',
    });
    expect(post).not.toHaveBeenCalled();
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('refuses a state used twice', async () => {
    const state = freshState();
    holdState(state, ACTOR);
    await exchange(state, ACTOR);
    // The first claim cleared the state; nothing holds it any more.
    holdState('x'.repeat(64) + '.1', ACTOR);
    post.mockClear();
    await expect(exchange(state, ACTOR)).rejects.toMatchObject({
      reason: 'unknown',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("refuses another user's state", async () => {
    const state = freshState();
    holdState(state, 'someone-else');
    await expect(exchange(state, ACTOR)).rejects.toMatchObject({
      reason: 'unknown',
    });
    expect(post).not.toHaveBeenCalled();
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('scopes the claim to its own provider type', async () => {
    const state = freshState();
    holdState(state, ACTOR);
    await exchange(state, ACTOR);
    const claim = query.mock.calls.find(([sql]) =>
      String(sql).includes('SET oauth_state = NULL')
    );
    expect(claim?.[1]).toEqual([state, providerType, ACTOR]);
  });
});

describe('authorization URLs carry a server-issued state', () => {
  const issue = () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('SET oauth_state = $1')
        ? {
            rows: [
              {
                id: ROW_ID,
                encrypted_app_id: 'e1',
                app_id_iv: 'i1',
                app_id_tag: 't1',
              },
            ],
            rowCount: 1,
          }
        : { rows: [], rowCount: 0 }
    );
  };

  it.each([
    ['strava', () => stravaService.getAuthorizationUrl(ACTOR, 'https://x/cb')],
    ['oura', () => ouraService.getAuthorizationUrl(ACTOR, 'https://x/cb')],
    ['fitbit', () => fitbitService.getAuthorizationUrl(ACTOR, 'https://x/cb')],
    [
      'googlehealth',
      () => googleHealthService.getAuthorizationUrl(ACTOR, 'https://x/cb'),
    ],
  ])('%s sends the issued state, never the user id', async (type, build) => {
    issue();
    const url = new URL(await build());
    const state = url.searchParams.get('state') ?? '';
    expect(state).toMatch(/^[0-9a-f]{64}\.\d+$/);
    expect(url.toString()).not.toContain(ACTOR);
    const stamp = query.mock.calls.find(([sql]) =>
      String(sql).includes('SET oauth_state = $1')
    );
    expect(stamp?.[1]).toEqual([state, ACTOR, type, null]);
  });

  it('keeps the Google Health offline-access parameters', async () => {
    issue();
    const url = new URL(
      await googleHealthService.getAuthorizationUrl(ACTOR, 'https://x/cb')
    );
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
  });
});
