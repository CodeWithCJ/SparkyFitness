import { vi, beforeEach, describe, expect, it } from 'vitest';
import externalProviderRepository from '../models/externalProviderRepository.js';

// A Garmin connection made with a Personal API key: the server trades the key
// for a 24-hour token, keeps it until it is nearly spent, trades again when
// Garmin refuses it, and never offers the key for sending to Garmin.

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('axios', () => ({
  default: {
    create: () => ({ post }),
    isAxiosError: (error: unknown) =>
      Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(),
  decrypt: vi.fn(),
}));
vi.mock('../models/externalProviderRepository.js', () => ({
  default: {
    getExternalDataProviderByUserIdAndProviderName: vi.fn(),
    replaceGarminTokensIfUnchanged: vi.fn(),
    updateExternalDataProvider: vi.fn(),
    createExternalDataProvider: vi.fn(),
  },
}));
vi.mock('../models/garminWaterPushRepository.js', () => ({
  setPushSetting: vi.fn(),
  clearPushes: vi.fn(),
}));
vi.mock('../models/garminPersonalApiRepository.js', () => ({
  PersonalApiKeyRefusedError: class PersonalApiKeyRefusedError extends Error {},
  getGarminConnection: vi.fn(),
  refreshPersonalApiToken: vi.fn(),
  saveGarminPersonalApiConnection: vi.fn(),
  clearGarminPersonalApiCredentials: vi.fn(),
}));

const {
  getGarminConnection,
  PersonalApiKeyRefusedError,
  refreshPersonalApiToken,
  saveGarminPersonalApiConnection,
} = await import('../models/garminPersonalApiRepository.js');
const garminWaterPushRepository =
  await import('../models/garminWaterPushRepository.js');
const { default: garminConnectService } =
  await import('../integrations/garminconnect/garminConnectService.js');

const HOUR = 60 * 60 * 1000;
const NEW_TOKEN = {
  access_token: 'new-token',
  expires_at: '2030-01-01T00:00:00+00:00',
};

function personalConnection(expiresInMs: number | null) {
  return {
    providerType: 'garmin_personal',
    garthDump: null,
    apiKey: 'the-key',
    accessToken: expiresInMs === null ? null : 'stored-token',
    tokenExpiresAt:
      expiresInMs === null ? null : new Date(Date.now() + expiresInMs),
  };
}

// Runs the exchange the way the repository does, with the given stored row,
// and hands back what it would store.
function storedConnection(expiresInMs: number | null) {
  const stored = personalConnection(expiresInMs);
  vi.mocked(getGarminConnection).mockResolvedValue(stored);
  vi.mocked(refreshPersonalApiToken).mockImplementation(
    async (_userId, exchange) => {
      const token = await exchange(stored);
      return (
        token ?? {
          accessToken: stored.accessToken!,
          expiresAt: stored.tokenExpiresAt!,
        }
      );
    }
  );
}

function refused(status: number) {
  return Object.assign(new Error(`status ${status}`), {
    isAxiosError: true,
    response: { status, data: {} },
  });
}

const dataCalls = () =>
  post.mock.calls.filter(([url]) => String(url).includes('/data/'));
const tokenCalls = () =>
  post.mock.calls.filter(([url]) =>
    String(url).includes('/auth/garmin/personal/token')
  );

beforeEach(() => {
  vi.clearAllMocks();
  post.mockImplementation(async (url: string) =>
    url.includes('/auth/garmin/personal/token')
      ? { data: NEW_TOKEN }
      : { data: { data: {} } }
  );
});

describe('reading Garmin data with a Personal API key', () => {
  it('reports a key Garmin refuses as refused, so the token is cleared', async () => {
    storedConnection(null);
    post.mockImplementation(async (url: string) => {
      if (url.includes('/auth/garmin/personal/token')) throw refused(401);
      return { data: { data: {} } };
    });

    const attempt = garminConnectService.fetchGarminHealthAndWellnessChunk(
      'user-1',
      '2026-09-01',
      '2026-09-07'
    );

    const error = await attempt.catch((caught: unknown) => caught);
    expect((error as Error).cause).toBeInstanceOf(PersonalApiKeyRefusedError);
    expect(dataCalls()).toHaveLength(0);
  });

  it('does not treat a Garmin outage as a refused key', async () => {
    storedConnection(null);
    post.mockImplementation(async (url: string) => {
      if (url.includes('/auth/garmin/personal/token')) throw refused(502);
      return { data: { data: {} } };
    });

    const error = await garminConnectService
      .fetchGarminHealthAndWellnessChunk('user-1', '2026-09-01', '2026-09-07')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).cause).not.toBeInstanceOf(
      PersonalApiKeyRefusedError
    );
  });

  it('sends the stored token while it has more than an hour left', async () => {
    storedConnection(5 * HOUR);

    await garminConnectService.fetchGarminHealthAndWellnessChunk(
      'user-1',
      '2026-09-01',
      '2026-09-07'
    );

    expect(tokenCalls()).toHaveLength(0);
    expect(dataCalls()).toHaveLength(1);
    expect(dataCalls()[0][1]).toMatchObject({
      user_id: 'user-1',
      personal_api_token: 'stored-token',
    });
    expect(dataCalls()[0][1]).not.toHaveProperty('tokens');
  });

  it('trades the key again when the token is nearly spent', async () => {
    storedConnection(10 * 60 * 1000);

    await garminConnectService.fetchGarminHealthAndWellnessChunk(
      'user-1',
      '2026-09-01',
      '2026-09-07'
    );

    expect(tokenCalls()).toHaveLength(1);
    expect(tokenCalls()[0][1]).toEqual({
      user_id: 'user-1',
      api_key: 'the-key',
    });
    expect(dataCalls()[0][1]).toMatchObject({
      personal_api_token: 'new-token',
    });
  });

  it('trades the key once more when Garmin refuses the token', async () => {
    storedConnection(5 * HOUR);
    let dataAttempts = 0;
    post.mockImplementation(async (url: string) => {
      if (url.includes('/auth/garmin/personal/token')) {
        return { data: NEW_TOKEN };
      }
      dataAttempts += 1;
      if (dataAttempts === 1) throw refused(401);
      return { data: { data: { ok: true } } };
    });

    await expect(
      garminConnectService.fetchGarminHealthAndWellnessChunk(
        'user-1',
        '2026-09-01',
        '2026-09-07'
      )
    ).resolves.toMatchObject({ data: { ok: true } });

    expect(tokenCalls()).toHaveLength(1);
    expect(dataCalls().map(([, body]) => body.personal_api_token)).toEqual([
      'stored-token',
      'new-token',
    ]);
  });

  it('does not loop when the new token is refused too', async () => {
    storedConnection(5 * HOUR);
    post.mockImplementation(async (url: string) => {
      if (url.includes('/auth/garmin/personal/token')) {
        return { data: NEW_TOKEN };
      }
      throw refused(401);
    });

    await expect(
      garminConnectService.fetchGarminHealthAndWellnessChunk(
        'user-1',
        '2026-09-01',
        '2026-09-07'
      )
    ).rejects.toThrow();
    expect(dataCalls()).toHaveLength(2);
    expect(tokenCalls()).toHaveLength(1);
  });

  it('never saves sign-in tokens for a key connection', async () => {
    storedConnection(5 * HOUR);
    post.mockResolvedValue({
      data: { data: {}, new_tokens: { di_token: 'x', di_client_id: 'c' } },
    });

    await garminConnectService.fetchGarminHealthAndWellnessChunk(
      'user-1',
      '2026-09-01',
      '2026-09-07'
    );

    expect(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).not.toHaveBeenCalled();
  });
});

describe('connecting with a Personal API key', () => {
  it('checks the key with Garmin before saving it', async () => {
    vi.mocked(saveGarminPersonalApiConnection).mockResolvedValue({
      id: 'provider-1',
    } as never);

    await expect(
      garminConnectService.connectGarminPersonalApi('user-1', 'the-key')
    ).resolves.toEqual({ id: 'provider-1' });

    expect(saveGarminPersonalApiConnection).toHaveBeenCalledWith(
      'user-1',
      'the-key',
      {
        accessToken: 'new-token',
        expiresAt: new Date('2030-01-01T00:00:00Z'),
      }
    );
    expect(garminWaterPushRepository.setPushSetting).toHaveBeenCalledWith(
      'user-1',
      false
    );
    expect(garminWaterPushRepository.clearPushes).toHaveBeenCalledWith(
      'user-1'
    );
  });

  it('resets the water-push state before saving the connection', async () => {
    vi.mocked(saveGarminPersonalApiConnection).mockResolvedValue({
      id: 'provider-1',
    } as never);

    await garminConnectService.connectGarminPersonalApi('user-1', 'the-key');

    const resetOrder = vi.mocked(garminWaterPushRepository.clearPushes).mock
      .invocationCallOrder[0]!;
    const saveOrder = vi.mocked(saveGarminPersonalApiConnection).mock
      .invocationCallOrder[0]!;
    expect(resetOrder).toBeLessThan(saveOrder);
  });

  it('saves nothing when the water-push reset fails', async () => {
    vi.mocked(garminWaterPushRepository.clearPushes).mockRejectedValueOnce(
      new Error('db down')
    );

    await expect(
      garminConnectService.connectGarminPersonalApi('user-1', 'the-key')
    ).rejects.toThrow('db down');
    expect(saveGarminPersonalApiConnection).not.toHaveBeenCalled();
  });

  it('saves nothing when Garmin refuses the key', async () => {
    post.mockRejectedValue(refused(401));

    await expect(
      garminConnectService.connectGarminPersonalApi('user-1', 'bad-key')
    ).rejects.toThrow(/Personal API key/);
    expect(saveGarminPersonalApiConnection).not.toHaveBeenCalled();
  });

  it('saves nothing when the service returns no usable token', async () => {
    post.mockResolvedValue({ data: { access_token: 'x' } });

    await expect(
      garminConnectService.connectGarminPersonalApi('user-1', 'the-key')
    ).rejects.toThrow();
    expect(saveGarminPersonalApiConnection).not.toHaveBeenCalled();
  });
});

describe('sending to Garmin with a Personal API key', () => {
  it('is refused with 409, since the key can only read', async () => {
    vi.mocked(
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName
    ).mockResolvedValue({
      id: 'provider-1',
      provider_type: 'garmin_personal',
      garth_dump: null,
    } as never);

    const error = await garminConnectService
      .pushCourse('user-1', {} as never)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ statusCode: 409 });
    expect(post).not.toHaveBeenCalled();
  });
});
