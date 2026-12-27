import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../integrations/fatsecret/fatsecretService.js', () => ({
  getFatSecretAccessToken: vi.fn(),
  assertNoFatSecretApiError: vi.fn(),
  // Created inside the factory: vi.mock is hoisted above module scope.
  foodNutrientCache: new Map(),
  CACHE_DURATION_MS: 60_000,
  FOOD_CACHE_MAX_ENTRIES: 100,
  FATSECRET_API_BASE_URL: 'https://platform.fatsecret.com/rest',
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../integrations/mealie/mealieService.js', () => ({
  default: class {},
}));
vi.mock('../integrations/tandoor/tandoorService.js', () => ({
  default: class {},
}));
vi.mock('../integrations/norish/norishService.js', () => ({
  default: class {},
}));

import { getFatSecretNutrients } from '../services/foodIntegrationService.js';
import {
  getFatSecretAccessToken,
  assertNoFatSecretApiError,
  foodNutrientCache,
} from '../integrations/fatsecret/fatsecretService.js';

const mockToken = vi.mocked(getFatSecretAccessToken);
const cache = foodNutrientCache as Map<
  string,
  { data: unknown; expiry: number }
>;
const realFetch = globalThis.fetch;

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** A payload distinguishable by whether the premier image block is present. */
function payload(withImages: boolean) {
  return {
    food: {
      food_id: '1',
      ...(withImages
        ? { food_images: { food_image: [{ image_url: 'u' }] } }
        : {}),
    },
  };
}

beforeEach(() => {
  cache.clear();
  vi.clearAllMocks();
  mockToken.mockResolvedValue('token');
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('getFatSecretNutrients caching and premier fallback', () => {
  // Keyed on foodId alone, one tenant's basic (image-less) response was served
  // to another tenant's premier request, and vice versa.
  it('does not serve one client cached nutrients to another client', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ food: { food_id: 'a' } }))
      .mockResolvedValueOnce(jsonResponse({ food: { food_id: 'b' } }));

    const first = await getFatSecretNutrients('1', 'client-a', 'secret');
    const second = await getFatSecretNutrients('1', 'client-b', 'secret');

    expect(first).toEqual({ food: { food_id: 'a' } });
    expect(second).toEqual({ food: { food_id: 'b' } });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('reuses the cached entry for the same client and food', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(payload(true)));

    await getFatSecretNutrients('1', 'client-a', 'secret');
    await getFatSecretNutrients('1', 'client-a', 'secret');

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  // A transient failure (rate limit, timeout) must not disable images for an
  // hour; only a real entitlement failure should start the cooldown.
  it('does not start the premier cooldown after a transient failure', async () => {
    globalThis.fetch = vi
      .fn()
      // premier attempt fails transiently, basic fallback succeeds
      .mockResolvedValueOnce(
        new Response('rate limited', { status: 429, statusText: 'Too Many' })
      )
      .mockResolvedValueOnce(jsonResponse(payload(false)))
      // next food: premier must be attempted again, not skipped
      .mockResolvedValueOnce(jsonResponse(payload(true)));

    await getFatSecretNutrients('1', 'client-t', 'secret');
    await getFatSecretNutrients('2', 'client-t', 'secret');

    const urls = vi
      .mocked(globalThis.fetch)
      .mock.calls.map((c) => String(c[0]));
    // The third call is for food 2 and still asks for images.
    expect(urls[2]).toContain('food_id=2');
    expect(urls[2]).toContain('include_food_images=true');
  });

  it('starts the premier cooldown on an entitlement failure', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('{"error":{"code":14,"message":"Missing scope"}}', {
          status: 403,
          statusText: 'Forbidden',
        })
      )
      .mockResolvedValueOnce(jsonResponse(payload(false)))
      .mockResolvedValueOnce(jsonResponse(payload(false)));

    await getFatSecretNutrients('1', 'client-e', 'secret');
    await getFatSecretNutrients('2', 'client-e', 'secret');

    const urls = vi
      .mocked(globalThis.fetch)
      .mock.calls.map((c) => String(c[0]));
    // Food 2 goes straight to basic — no wasted premier handshake.
    expect(urls[2]).toContain('food_id=2');
    expect(urls[2]).not.toContain('include_food_images=true');
  });

  // Uses the real token function: the cooldown depends on the OAuth error code
  // surviving from the token request to the entitlement check.
  it('starts the premier cooldown when the premier token is rejected', async () => {
    const actual = await vi.importActual<
      typeof import('../integrations/fatsecret/fatsecretService.js')
    >('../integrations/fatsecret/fatsecretService.js');
    mockToken.mockImplementation(actual.getFatSecretAccessToken);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('{"error":"invalid_scope"}', {
          status: 400,
          statusText: 'Bad Request',
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({ access_token: 'basic', expires_in: 3600 })
      )
      .mockResolvedValueOnce(jsonResponse(payload(false)))
      .mockResolvedValueOnce(jsonResponse(payload(false)));

    await getFatSecretNutrients('1', 'client-o', 'secret');
    await getFatSecretNutrients('2', 'client-o', 'secret');

    const urls = vi
      .mocked(globalThis.fetch)
      .mock.calls.map((c) => String(c[0]));
    // Food 2 reuses the basic token and skips the premier token request.
    expect(urls[3]).toContain('food_id=2');
    expect(urls[3]).not.toContain('include_food_images=true');
  });

  it('keeps the original expiry when the basic fallback is reused', async () => {
    const expiry = Date.now() + 1_000;
    cache.set('client-r:basic:1', { data: payload(false), expiry });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response('down', { status: 503 }));

    const result = await getFatSecretNutrients('1', 'client-r', 'secret');

    expect(result).toEqual(payload(false));
    expect(cache.get('client-r:basic:1')?.expiry).toBe(expiry);
  });

  it('puts the status on a non-JSON rate limit error only', async () => {
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () => new Response('slow', { status: 429 }));
    await expect(
      getFatSecretNutrients('1', 'client-l', 'secret')
    ).rejects.toMatchObject({ status: 429 });

    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () => new Response('no', { status: 401 }));
    await expect(
      getFatSecretNutrients('2', 'client-l', 'secret')
    ).rejects.not.toHaveProperty('status');
  });

  it('evicts nothing when a full cache rewrites an existing entry', async () => {
    cache.set('oldest', { data: {}, expiry: 0 });
    cache.set('client-f:premier:1', { data: {}, expiry: 0 });
    for (let i = cache.size; i < 100; i++) {
      cache.set(`filler-${i}`, { data: {}, expiry: 0 });
    }
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () => jsonResponse(payload(true)));

    await getFatSecretNutrients('1', 'client-f', 'secret');
    expect(cache.has('oldest')).toBe(true);

    await getFatSecretNutrients('2', 'client-f', 'secret');
    expect(cache.has('oldest')).toBe(false);
    expect(cache.size).toBe(100);
  });

  it('keeps the 429 status on a parsed FatSecret error', async () => {
    vi.mocked(assertNoFatSecretApiError).mockImplementation(() => {
      throw Object.assign(new Error('Too many requests'), { status: 502 });
    });
    globalThis.fetch = vi.fn().mockImplementation(
      async () =>
        new Response('{"error":{"message":"Too many requests"}}', {
          status: 429,
        })
    );

    await expect(
      getFatSecretNutrients('1', 'client-j', 'secret')
    ).rejects.toMatchObject({ status: 429 });
    vi.mocked(assertNoFatSecretApiError).mockReset();
  });

  it('gives each detail request a time limit', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(payload(true)));

    await getFatSecretNutrients('1', 'client-s', 'secret');

    expect(
      vi.mocked(globalThis.fetch).mock.calls[0]?.[1]?.signal
    ).toBeDefined();
  });
});
