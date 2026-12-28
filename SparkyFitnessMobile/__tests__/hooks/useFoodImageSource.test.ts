import { renderHook, act } from '@testing-library/react-native';
import { useFoodImageSource } from '../../src/hooks/useFoodImageSource';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  subscribeSessionTokenSaved,
} from '../../src/services/storage';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
  proxyHeadersToRecord: jest.fn(),
  subscribeSessionTokenSaved: jest.fn(() => jest.fn()),
}));

jest.mock('../../src/services/api/authService', () => ({
  getAuthHeaders: (config: {
    authType?: string;
    sessionToken?: string;
    apiKey?: string;
  }) => ({
    Authorization: `Bearer ${
      config.authType === 'session' && config.sessionToken
        ? config.sessionToken
        : config.apiKey
    }`,
  }),
}));

jest.mock('../../src/offline/events', () => ({
  subscribeAccountChanged: jest.fn(() => jest.fn()),
}));

jest.mock('../../src/services/api/apiClient', () => ({
  normalizeUrl: (url: string) => url.replace(/\/$/, ''),
}));

// The hook deliberately avoids navigation context, so there is nothing from
// @react-navigation to mock here — that is the point of the design.
import { AppState } from 'react-native';
import { subscribeAccountChanged } from '../../src/offline/events';

const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;
const mockProxyHeadersToRecord = proxyHeadersToRecord as jest.MockedFunction<
  typeof proxyHeadersToRecord
>;

const CONFIG = {
  id: 'test',
  url: 'https://example.com',
  apiKey: 'key',
};

async function renderResolver() {
  const { result, rerender } = renderHook(() => useFoodImageSource());
  await act(async () => {});
  return { result, rerender };
}

/** Fires the AppState listeners the hook registered, as a foreground return. */
async function returnToForeground() {
  const addEventListener = AppState.addEventListener as jest.MockedFunction<
    typeof AppState.addEventListener
  >;
  const handlers = addEventListener.mock.calls
    .filter(([event]) => event === 'change')
    .map(([, handler]) => handler);

  await act(async () => {
    handlers.forEach((handler) => handler('active'));
  });
}

describe('useFoodImageSource', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(AppState, 'addEventListener').mockReturnValue({
      remove: jest.fn(),
    } as unknown as ReturnType<typeof AppState.addEventListener>);
    mockProxyHeadersToRecord.mockReturnValue({});
    mockGetActiveServerConfig.mockResolvedValue(CONFIG);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns null for an empty path', async () => {
    const { result } = await renderResolver();
    expect(result.current.getImageSource('')).toBeNull();
  });

  it('prefixes server-relative upload paths with the API origin', async () => {
    // Food images are stored already server-relative, unlike exercise images
    // which are bare filenames — the hook must not double the directory.
    const { result } = await renderResolver();

    expect(result.current.getImageSource('/uploads/foods/abc/1.jpg')?.uri).toBe(
      'https://example.com/api/uploads/foods/abc/1.jpg'
    );
  });

  it('treats a bare filename as a legacy upload', async () => {
    const { result } = await renderResolver();

    expect(result.current.getImageSource('1.jpg')?.uri).toBe(
      'https://example.com/api/uploads/foods/1.jpg'
    );
  });

  it('uses an absolute provider URL directly, with no headers', async () => {
    // A provider image that failed to localize stays hotlinked; sending the
    // server's proxy headers to a third-party CDN would leak them.
    const { result } = await renderResolver();

    const source = result.current.getImageSource('https://cdn.example/x.jpg');
    expect(source).toEqual({ uri: 'https://cdn.example/x.jpg', headers: {} });
  });

  it('attaches proxy headers to server-hosted images', async () => {
    mockProxyHeadersToRecord.mockReturnValue({ 'X-Auth': 'token' });
    const { result } = await renderResolver();

    expect(
      result.current.getImageSource('/uploads/foods/abc/1.jpg')?.headers
    ).toEqual({ 'X-Auth': 'token' });
  });

  it('returns a referentially stable source for the same path', async () => {
    // Regression guard: without the cache, every render builds a fresh
    // { uri, headers } literal, which <SafeImage> reads as a new source — so
    // every thumbnail in a list reloads and visibly flashes on re-render.
    const { result } = await renderResolver();

    const first = result.current.getImageSource('/uploads/foods/abc/1.jpg');
    const second = result.current.getImageSource('/uploads/foods/abc/1.jpg');

    expect(first).toBe(second);
  });

  it('does not resolve server-relative paths before config loads', async () => {
    let resolveConfig: (c: typeof CONFIG) => void = () => {};
    mockGetActiveServerConfig.mockReturnValue(
      new Promise((resolve) => {
        resolveConfig = resolve;
      }) as ReturnType<typeof getActiveServerConfig>
    );

    const { result } = renderHook(() => useFoodImageSource());

    // Nothing to build a URL from yet — and crucially this must not be cached,
    // or the path would stay unresolved after the config arrives.
    expect(
      result.current.getImageSource('/uploads/foods/abc/1.jpg')
    ).toBeNull();

    await act(async () => {
      resolveConfig(CONFIG);
    });

    expect(result.current.getImageSource('/uploads/foods/abc/1.jpg')?.uri).toBe(
      'https://example.com/api/uploads/foods/abc/1.jpg'
    );
  });

  it('rebuilds sources after the active server changes', async () => {
    // Switching servers must not leave thumbnails pointing at the old origin.
    const { result } = await renderResolver();

    expect(result.current.getImageSource('/uploads/foods/abc/1.jpg')?.uri).toBe(
      'https://example.com/api/uploads/foods/abc/1.jpg'
    );

    mockGetActiveServerConfig.mockResolvedValue({
      ...CONFIG,
      id: 'other',
      url: 'https://other.example',
    });

    await returnToForeground();

    expect(result.current.getImageSource('/uploads/foods/abc/1.jpg')?.uri).toBe(
      'https://other.example/api/uploads/foods/abc/1.jpg'
    );
  });

  describe('self-hosted provider pictures', () => {
    const PROXY_PATH =
      '/api/v2/food-provider-images/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d?src=%2Fmedia%2Frecipes%2Fx.jpg&sig=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

    it('serves them from the API origin with the session token and proxy headers', async () => {
      mockProxyHeadersToRecord.mockReturnValue({ 'X-Auth': 'token' });
      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'sess',
      });
      const { result } = await renderResolver();

      expect(result.current.getImageSource(PROXY_PATH)).toEqual({
        uri: `https://example.com${PROXY_PATH}`,
        headers: { 'X-Auth': 'token', Authorization: 'Bearer sess' },
        cacheKey: expect.stringMatching(
          new RegExp(`^https://example\\.com.*#[0-9a-f]{16}$`)
        ),
      });
    });

    it('drops the previous account at once when the account changes', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'leaving',
      });
      const { result } = await renderResolver();
      expect(result.current.getImageSource(PROXY_PATH)).not.toBeNull();

      // The next account's config cannot be read.
      mockGetActiveServerConfig.mockRejectedValue(new Error('storage'));
      const subscribe = subscribeAccountChanged as jest.Mock;
      await act(async () => {
        subscribe.mock.calls.forEach(([listener]) => listener());
      });

      expect(result.current.getImageSource(PROXY_PATH)).toBeNull();
      expect(
        result.current.getImageSource('/uploads/foods/abc/1.jpg')
      ).toBeNull();
    });

    it('keeps uploads when the credential scope cannot be made', async () => {
      const crypto = jest.requireMock('expo-crypto') as {
        digestStringAsync: jest.Mock | ((...args: unknown[]) => unknown);
      };
      const original = crypto.digestStringAsync;
      crypto.digestStringAsync = jest.fn(async () => {
        throw new Error('no digest');
      });
      try {
        const { result } = await renderResolver();
        expect(result.current.getImageSource(PROXY_PATH)).toBeNull();
        expect(
          result.current.getImageSource('/uploads/foods/abc/1.jpg')?.uri
        ).toBe('https://example.com/api/uploads/foods/abc/1.jpg');
      } finally {
        crypto.digestStringAsync = original;
      }
    });

    it('applies only the newest config read', async () => {
      let finishOld: (config: typeof CONFIG) => void = () => {};
      mockGetActiveServerConfig
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishOld = resolve;
            })
        )
        .mockResolvedValueOnce({
          ...CONFIG,
          authType: 'session',
          sessionToken: 'newest',
        } as typeof CONFIG);
      const { result } = renderHook(() => useFoodImageSource());
      // A token change starts a second read while the first is still open.
      const subscribe = subscribeSessionTokenSaved as jest.Mock;
      await act(async () => {
        subscribe.mock.calls.forEach(([listener]) => listener());
      });
      await act(async () => {
        finishOld({ ...CONFIG, apiKey: 'stale' });
      });
      expect(result.current.getImageSource(PROXY_PATH)?.headers).toEqual({
        Authorization: 'Bearer newest',
      });
    });

    it('caches them per credential, never by the URL alone', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'first-account-token',
      });
      const first = await renderResolver();
      const firstKey =
        first.result.current.getImageSource(PROXY_PATH)?.cacheKey;

      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'second-account-token',
      });
      const second = await renderResolver();
      const secondKey =
        second.result.current.getImageSource(PROXY_PATH)?.cacheKey;

      expect(firstKey).toBeDefined();
      expect(secondKey).toBeDefined();
      expect(firstKey).not.toEqual(secondKey);
      // The key is stored with the cached file, so it never holds the token.
      expect(firstKey).not.toContain('first-account-token');
      // Uploads are unique per file, so they keep the URL as their key.
      expect(
        second.result.current.getImageSource('/uploads/foods/abc/1.jpg')
          ?.cacheKey
      ).toBeUndefined();
    });

    it('uses the API key for an API-key config', async () => {
      const { result } = await renderResolver();

      expect(result.current.getImageSource(PROXY_PATH)?.headers).toEqual({
        Authorization: 'Bearer key',
      });
    });

    it('returns no source for a plain http server outside development', async () => {
      const dev = (global as { __DEV__?: boolean }).__DEV__;
      (global as { __DEV__?: boolean }).__DEV__ = false;
      try {
        mockGetActiveServerConfig.mockResolvedValue({
          ...CONFIG,
          url: 'http://example.com',
        });
        const { result } = await renderResolver();

        expect(result.current.getImageSource(PROXY_PATH)).toBeNull();
        // Uploads carry no token, so they still resolve.
        expect(
          result.current.getImageSource('/uploads/foods/abc/1.jpg')?.headers
        ).toEqual({});
      } finally {
        (global as { __DEV__?: boolean }).__DEV__ = dev;
      }
    });

    it('sends no Authorization with uploads or absolute URLs', async () => {
      const { result } = await renderResolver();

      expect(
        result.current.getImageSource('/uploads/foods/abc/1.jpg')?.headers
      ).toEqual({});
      expect(
        result.current.getImageSource('https://cdn.example/x.jpg')?.headers
      ).toEqual({});
    });

    it('re-reads the config when the account changes', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'old',
      });
      const { result } = await renderResolver();
      expect(result.current.getImageSource(PROXY_PATH)?.headers).toEqual({
        Authorization: 'Bearer old',
      });

      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'new',
      });
      const subscribe = subscribeAccountChanged as jest.Mock;
      await act(async () => {
        subscribe.mock.calls.forEach(([listener]) => listener());
      });

      expect(result.current.getImageSource(PROXY_PATH)?.headers).toEqual({
        Authorization: 'Bearer new',
      });
    });

    it('re-reads the config when the session token is replaced (password change)', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'before',
      });
      const { result } = await renderResolver();
      const before = result.current.getImageSource(PROXY_PATH);
      expect(before?.headers).toEqual({ Authorization: 'Bearer before' });

      mockGetActiveServerConfig.mockResolvedValue({
        ...CONFIG,
        authType: 'session',
        sessionToken: 'after',
      });
      const subscribe = subscribeSessionTokenSaved as jest.Mock;
      expect(subscribe).toHaveBeenCalledTimes(1);
      await act(async () => {
        subscribe.mock.calls.forEach(([listener]) => listener());
      });

      const after = result.current.getImageSource(PROXY_PATH);
      expect(after).not.toBe(before);
      expect(after?.headers).toEqual({ Authorization: 'Bearer after' });
    });

    it('stops listening for token changes on unmount', async () => {
      const unsubscribe = jest.fn();
      (subscribeSessionTokenSaved as jest.Mock).mockReturnValueOnce(
        unsubscribe
      );
      const { unmount } = renderHook(() => useFoodImageSource());
      await act(async () => {});
      unmount();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
  });
});
