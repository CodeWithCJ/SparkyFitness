import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getDetails: vi.fn(),
  fetch: vi.fn(),
  createGuardedFetch: vi.fn(),
  policyFor: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/externalProviderService.js', () => ({
  default: { getExternalDataProviderDetails: m.getDetails },
}));
vi.mock('../utils/foodProviderPolicy.js', () => ({
  foodProviderPolicyFor: m.policyFor,
}));
vi.mock('../utils/outboundUrlPolicy.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/outboundUrlPolicy.js')>()),
  createGuardedFetch: m.createGuardedFetch,
}));

const { openProviderImage, ProviderImageError } =
  await import('../services/foodProviderImageService.js');
const { toProviderImagePath } =
  await import('../utils/foodProviderImagePath.js');
const { OutboundUrlBlockedError } =
  await import('../utils/outboundUrlPolicy.js');
const { MAX_IMAGE_BYTES } = await import('../utils/imageDownloader.js');
const { signProviderImageSrc } =
  await import('../utils/foodProviderImageSignature.js');

const PROVIDER = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'user-1';
const ORIGIN = 'https://mealie.lan';
const sign = (src: string, origin = ORIGIN) =>
  signProviderImageSrc(PROVIDER, origin, src);

function provider(overrides: Record<string, unknown> = {}) {
  return {
    id: PROVIDER,
    provider_type: 'mealie',
    is_active: true,
    base_url: 'https://mealie.lan',
    app_key: 'secret-key',
    ...overrides,
  };
}

function imageResponse(
  init: { status?: number; headers?: Record<string, string> } = {}
) {
  return new Response(new Uint8Array([1, 2, 3]), {
    status: init.status ?? 200,
    headers: { 'content-type': 'image/webp', ...(init.headers ?? {}) },
  });
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderImageError);
    return error as InstanceType<typeof ProviderImageError>;
  }
  throw new Error('expected a ProviderImageError');
}

beforeEach(() => {
  vi.clearAllMocks();
  m.getDetails.mockResolvedValue(provider());
  m.policyFor.mockResolvedValue({
    allowPrivateNetwork: true,
    reason: 'admin',
  });
  m.createGuardedFetch.mockReturnValue(m.fetch);
  m.fetch.mockImplementation(async () => imageResponse());
});

describe('toProviderImagePath', () => {
  const path = (src: string, origin = ORIGIN) =>
    `/api/v2/food-provider-images/${PROVIDER}?src=${encodeURIComponent(src)}&sig=${sign(src, origin)}`;

  it('routes a picture on the provider origin, keeping the query', () => {
    expect(
      toProviderImagePath(
        'https://mealie.lan/api/media/recipes/1/images/original.webp?v=2',
        PROVIDER,
        'https://mealie.lan'
      )
    ).toBe(path('/api/media/recipes/1/images/original.webp?v=2'));
  });

  it('matches a base URL with a sub-path or no scheme', () => {
    expect(
      toProviderImagePath(
        'https://host.lan/mealie/media/a.jpg',
        PROVIDER,
        'https://host.lan/mealie/'
      )
    ).toBe(path('/mealie/media/a.jpg', 'https://host.lan'));
    expect(
      toProviderImagePath('https://mealie.lan/a.png', PROVIDER, 'mealie.lan')
    ).toBe(path('/a.png'));
    expect(
      toProviderImagePath(
        'http://10.0.0.5:9925/a.png',
        PROVIDER,
        'http://10.0.0.5:9925/api/v1'
      )
    ).toBe(path('/a.png', 'http://10.0.0.5:9925'));
  });

  it('leaves other origins, schemes and ports alone', () => {
    const cdn = 'https://cdn.example.com/a.png';
    expect(toProviderImagePath(cdn, PROVIDER, 'https://mealie.lan')).toBe(cdn);
    const port = 'https://mealie.lan:8443/a.png';
    expect(toProviderImagePath(port, PROVIDER, 'https://mealie.lan')).toBe(
      port
    );
  });

  it('routes the same host over another scheme on the default port', () => {
    expect(
      toProviderImagePath(
        'http://mealie.lan/a.png',
        PROVIDER,
        'https://mealie.lan'
      )
    ).toBe(path('/a.png'));
    expect(
      toProviderImagePath(
        'http://mealie.lan:80/a.png',
        PROVIDER,
        'https://mealie.lan:443'
      )
    ).toBe(path('/a.png'));
    const other = 'http://mealie.lan:8080/a.png';
    expect(toProviderImagePath(other, PROVIDER, 'https://mealie.lan')).toBe(
      other
    );
    const host = 'http://other.lan/a.png';
    expect(toProviderImagePath(host, PROVIDER, 'https://mealie.lan')).toBe(
      host
    );
  });

  it('returns null for empty input and the URL when no provider is known', () => {
    expect(toProviderImagePath(null, PROVIDER, 'https://x')).toBeNull();
    expect(toProviderImagePath(undefined, PROVIDER, 'https://x')).toBeNull();
    expect(toProviderImagePath('', PROVIDER, 'https://x')).toBeNull();
    expect(toProviderImagePath('https://x/a.png', undefined, 'https://x')).toBe(
      'https://x/a.png'
    );
    expect(toProviderImagePath('https://x/a.png', PROVIDER, null)).toBe(
      'https://x/a.png'
    );
  });

  it('hands out nothing for a same-host picture the route would refuse', () => {
    expect(
      toProviderImagePath(
        'https://mealie.lan//a.png',
        PROVIDER,
        'https://mealie.lan'
      )
    ).toBeNull();
    const long = `https://mealie.lan/${'a'.repeat(2100)}.png`;
    expect(
      toProviderImagePath(long, PROVIDER, 'https://mealie.lan')
    ).toBeNull();
    // Off-host pictures are never routed, so they stay plain URLs.
    const offHost = 'https://cdn.example//a.png';
    expect(toProviderImagePath(offHost, PROVIDER, 'https://mealie.lan')).toBe(
      offHost
    );
  });

  it('leaves unparsable and relative values unchanged', () => {
    expect(toProviderImagePath('not a url', PROVIDER, 'https://x')).toBe(
      'not a url'
    );
    expect(toProviderImagePath('//x/a.png', PROVIDER, 'https://x')).toBe(
      '//x/a.png'
    );
  });
});

describe('openProviderImage', () => {
  it('asks for an unencoded body', async () => {
    await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
    expect(m.fetch.mock.calls[0][1].headers).toMatchObject({
      'Accept-Encoding': 'identity',
    });
  });

  describe('network policy for a provider of someone else', () => {
    const admin = { allowPrivateNetwork: true, reason: 'admin' };
    const publicOnly = { allowPrivateNetwork: false, reason: 'public-only' };
    const policyOf = (byUser: Record<string, unknown>) =>
      m.policyFor.mockImplementation(async (id: string) => byUser[id]);

    it('uses the stricter of a non-admin owner and an admin requester', async () => {
      m.getDetails.mockResolvedValue(provider({ user_id: 'owner' }));
      policyOf({ [ACTOR]: admin, owner: publicOnly });
      await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
      expect(m.createGuardedFetch).toHaveBeenCalledWith(publicOnly);
      expect(m.policyFor).toHaveBeenCalledWith('owner');
    });

    it('allows private addresses when both allow them', async () => {
      m.getDetails.mockResolvedValue(provider({ user_id: 'owner' }));
      policyOf({ [ACTOR]: admin, owner: admin });
      await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
      expect(m.createGuardedFetch).toHaveBeenCalledWith(admin);
    });

    it('looks the person up once when they own the provider', async () => {
      m.getDetails.mockResolvedValue(provider({ user_id: ACTOR }));
      policyOf({ [ACTOR]: admin });
      await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
      expect(m.policyFor).toHaveBeenCalledTimes(1);
      expect(m.createGuardedFetch).toHaveBeenCalledWith(admin);
    });

    it('keeps a non-admin requester restricted for an admin-owned provider', async () => {
      m.getDetails.mockResolvedValue(provider({ user_id: 'owner' }));
      policyOf({ [ACTOR]: publicOnly, owner: admin });
      await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
      expect(m.createGuardedFetch).toHaveBeenCalledWith(publicOnly);
    });
  });

  it('fetches with the provider credentials and returns the unread body', async () => {
    const opened = await openProviderImage(
      ACTOR,
      PROVIDER,
      '/media/a.webp?v=1',
      sign('/media/a.webp?v=1')
    );
    expect(m.getDetails).toHaveBeenCalledWith(ACTOR, PROVIDER);
    expect(m.policyFor).toHaveBeenCalledWith(ACTOR);
    const [url, init] = m.fetch.mock.calls[0];
    expect(url).toBe('https://mealie.lan/media/a.webp?v=1');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer secret-key',
      Accept: 'image/png,image/jpeg,image/gif,image/webp',
    });
    expect(opened.contentType).toBe('image/webp');
    expect(opened.sourceUrl).toBe('https://mealie.lan/media/a.webp?v=1');
    expect(opened.response.bodyUsed).toBe(false);
  });

  it.each([
    ['tandoor', 'plain', { Authorization: 'Bearer plain' }],
    ['tandoor', 'Token abc', { Authorization: 'Token abc' }],
    ['norish', 'plain', { 'x-api-key': 'plain' }],
    ['norish', 'Bearer abc', { Authorization: 'Bearer abc' }],
  ])('sends the %s credential for key %s', async (type, key, expected) => {
    m.getDetails.mockResolvedValue(
      provider({ provider_type: type, app_key: key })
    );
    await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
    expect(m.fetch.mock.calls[0][1].headers).toMatchObject(expected);
  });

  it('sends no credential header for a provider without a key', async () => {
    m.getDetails.mockResolvedValue(provider({ app_key: null }));
    await openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'));
    const headers = m.fetch.mock.calls[0][1].headers as Record<string, string>;
    expect(Object.keys(headers).sort()).toEqual(['Accept', 'Accept-Encoding']);
  });

  it.each([
    ['forbidden', () => m.getDetails.mockRejectedValue(new Error('Forbidden'))],
    ['missing', () => m.getDetails.mockResolvedValue(null)],
    [
      'inactive',
      () => m.getDetails.mockResolvedValue(provider({ is_active: false })),
    ],
    [
      'a public provider type',
      () => m.getDetails.mockResolvedValue(provider({ provider_type: 'usda' })),
    ],
    [
      'no base url',
      () => m.getDetails.mockResolvedValue(provider({ base_url: null })),
    ],
  ])('answers 404 for %s providers', async (_name, arrange) => {
    arrange();
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
    );
    expect(error.status).toBe(404);
    expect(error.code).toBe('provider_not_found');
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it('answers 404 for a provider id that is not a uuid, 400 for a bad src', async () => {
    expect(
      (
        await failure(
          openProviderImage(ACTOR, 'nope', '/a.png', sign('/a.png'))
        )
      ).status
    ).toBe(404);
    for (const src of [
      '//evil.test/a.png',
      'http://evil.test/a.png',
      'a.png',
    ]) {
      expect(
        (await failure(openProviderImage(ACTOR, PROVIDER, src, sign(src))))
          .status
      ).toBe(400);
    }
    expect(m.fetch).not.toHaveBeenCalled();
  });

  describe('signature', () => {
    it('refuses a path the server did not sign, before any fetch', async () => {
      const forged = 'A'.repeat(43);
      const error = await failure(
        openProviderImage(ACTOR, PROVIDER, '/a.png', forged)
      );
      expect(error).toMatchObject({ status: 403, code: 'invalid_signature' });
      expect(m.fetch).not.toHaveBeenCalled();
    });

    it('refuses a signature made for another path or provider', async () => {
      const other = await failure(
        openProviderImage(ACTOR, PROVIDER, '/users/1.png', sign('/a.png'))
      );
      expect(other.code).toBe('invalid_signature');
      const otherProvider = signProviderImageSrc(
        '22222222-2222-4222-8222-222222222222',
        ORIGIN,
        '/a.png'
      );
      const moved = await failure(
        openProviderImage(ACTOR, PROVIDER, '/a.png', otherProvider)
      );
      expect(moved.code).toBe('invalid_signature');
      expect(m.fetch).not.toHaveBeenCalled();
    });

    it('stops honouring a path once the provider points at another instance', async () => {
      const sig = sign('/a.png');
      m.getDetails.mockResolvedValue(
        provider({ base_url: 'https://new-mealie.lan' })
      );
      const error = await failure(
        openProviderImage(ACTOR, PROVIDER, '/a.png', sig)
      );
      expect(error).toMatchObject({ status: 403, code: 'invalid_signature' });
      expect(m.fetch).not.toHaveBeenCalled();
    });

    it('accepts the path toProviderImagePath built', async () => {
      const built = toProviderImagePath(
        'https://mealie.lan/media/a.webp?v=1',
        PROVIDER,
        'https://mealie.lan'
      );
      const params = new URL(built ?? '', 'https://sparky.test').searchParams;
      await openProviderImage(
        ACTOR,
        PROVIDER,
        params.get('src') ?? '',
        params.get('sig') ?? ''
      );
      expect(m.fetch.mock.calls[0][0]).toBe(
        'https://mealie.lan/media/a.webp?v=1'
      );
    });
  });

  it('follows a same-origin redirect with the credentials', async () => {
    m.fetch
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: '/media/final.webp' },
        })
      )
      .mockResolvedValueOnce(imageResponse());
    const opened = await openProviderImage(
      ACTOR,
      PROVIDER,
      '/a.png',
      sign('/a.png')
    );
    expect(m.fetch).toHaveBeenCalledTimes(2);
    expect(m.fetch.mock.calls[1][0]).toBe(
      'https://mealie.lan/media/final.webp'
    );
    expect(m.fetch.mock.calls[1][1].headers).toMatchObject({
      Authorization: 'Bearer secret-key',
    });
    expect(opened.sourceUrl).toBe('https://mealie.lan/media/final.webp');
  });

  it('refuses a redirect off the provider origin and never sends credentials there', async () => {
    m.fetch.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.test/steal.png' },
      })
    );
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
    );
    expect(error).toMatchObject({ status: 502, code: 'redirect_off_host' });
    expect(m.fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after too many redirects', async () => {
    m.fetch.mockImplementation(
      async () =>
        new Response(null, { status: 302, headers: { location: '/loop.png' } })
    );
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
    );
    expect(error.status).toBe(502);
  });

  it('refuses a response that is not a raster image', async () => {
    m.fetch.mockResolvedValue(
      imageResponse({ headers: { 'content-type': 'image/svg+xml' } })
    );
    expect(
      (
        await failure(
          openProviderImage(ACTOR, PROVIDER, '/a.svg', sign('/a.svg'))
        )
      ).code
    ).toBe('not_an_image');
  });

  it('refuses a declared size above the limit', async () => {
    m.fetch.mockResolvedValue(
      imageResponse({
        headers: { 'content-length': String(MAX_IMAGE_BYTES + 1) },
      })
    );
    expect(
      (
        await failure(
          openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
        )
      ).code
    ).toBe('too_large');
  });

  it('answers 502 for an upstream error status', async () => {
    m.fetch.mockResolvedValue(new Response('boom', { status: 500 }));
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
    );
    expect(error).toMatchObject({ status: 502, code: 'upstream_status' });
  });

  it('answers 502 blocked when the network policy denies the address', async () => {
    m.fetch.mockRejectedValue(
      new TypeError('fetch failed', { cause: new OutboundUrlBlockedError() })
    );
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
    );
    expect(error).toMatchObject({ status: 502, code: 'blocked' });
  });

  it('answers 502 for any other network failure without leaking details', async () => {
    m.fetch.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:9925'));
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'))
    );
    expect(error).toMatchObject({ status: 502, code: 'upstream_unreachable' });
    expect(error.message).not.toContain('10.0.0.5');
    expect(error.message).not.toContain('secret-key');
  });

  it('answers 504 when the deadline passes', async () => {
    m.fetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new Error('aborted'))
          );
        })
    );
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'), {
        deadlineAt: Date.now() + 20,
      })
    );
    expect(error).toMatchObject({ status: 504, code: 'timeout' });
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    m.fetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new Error('aborted'))
          );
          controller.abort();
        })
    );
    const error = await failure(
      openProviderImage(ACTOR, PROVIDER, '/a.png', sign('/a.png'), {
        signal: controller.signal,
      })
    );
    expect(error.code).toBe('aborted');
  });
});
