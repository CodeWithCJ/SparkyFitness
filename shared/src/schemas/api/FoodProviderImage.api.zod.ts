import { z } from 'zod';

/**
 * Recipe pictures from a self-hosted food provider (Mealie, Tandoor, Norish),
 * served through the SparkyFitness server (#4031).
 *
 * A search result, food detail or recipe import from one of these providers
 * carries `/api/v2/food-provider-images/<providerId>?src=<path>` instead of the
 * picture's URL on the provider host, so the picture shows wherever the app can
 * reach SparkyFitness: away from the home network, behind an auth proxy, or
 * from an https page when the provider only speaks http. The server fetches it
 * on demand with the provider's base URL and credentials and streams it back
 * without storing it. Saving the recipe as a food or meal downloads the picture
 * once into `uploads/` through the same fetch, so the saved copy no longer
 * depends on the provider.
 *
 * `src` is the picture's path (and query) on the provider's own origin. A
 * picture on another host (a CDN, S3) is left as its plain URL.
 */
export const FOOD_PROVIDER_IMAGE_ROUTE = '/api/v2/food-provider-images';

/** Provider types whose pictures go through the route. */
export const FOOD_PROVIDER_IMAGE_PROVIDER_TYPES = [
  'mealie',
  'tandoor',
  'norish',
] as const;

export type FoodProviderImageProviderType =
  (typeof FOOD_PROVIDER_IMAGE_PROVIDER_TYPES)[number];

export function isFoodProviderImageProviderType(
  value: unknown
): value is FoodProviderImageProviderType {
  return (
    typeof value === 'string' &&
    (FOOD_PROVIDER_IMAGE_PROVIDER_TYPES as readonly string[]).includes(value)
  );
}

export const FOOD_PROVIDER_IMAGE_SRC_MAX_LENGTH = 2048;

// Control characters (C0 and DEL), which no real media path contains.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * A path on the provider's origin: starts with one `/` (never `//`, which
 * would name another host), has no backslash (some parsers read it as `/`),
 * no fragment and no control characters.
 */
export function isFoodProviderImageSrc(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= FOOD_PROVIDER_IMAGE_SRC_MAX_LENGTH &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !value.includes('#') &&
    !CONTROL_CHARACTERS.test(value)
  );
}

export const foodProviderImageSrcSchema = z
  .string()
  .refine(isFoodProviderImageSrc, {
    message: 'src must be a path on the provider host',
  });

export const foodProviderImageParamsSchema = z.object({
  providerId: z.string().uuid(),
});

export const foodProviderImageQuerySchema = z.object({
  src: foodProviderImageSrcSchema,
});

export type FoodProviderImageParams = z.infer<
  typeof foodProviderImageParamsSchema
>;
export type FoodProviderImageQuery = z.infer<
  typeof foodProviderImageQuerySchema
>;

export interface FoodProviderImageRef {
  providerId: string;
  src: string;
}

/** The server-relative path that serves `src` from the given provider. */
export function buildFoodProviderImagePath(
  providerId: string,
  src: string
): string {
  return `${FOOD_PROVIDER_IMAGE_ROUTE}/${encodeURIComponent(providerId)}?src=${encodeURIComponent(src)}`;
}

/**
 * Reads a value built by `buildFoodProviderImagePath`, or null for anything
 * else (a plain URL, an `/uploads/...` path, a malformed id or `src`).
 */
export function parseFoodProviderImagePath(
  value: unknown
): FoodProviderImageRef | null {
  if (typeof value !== 'string') return null;
  const prefix = `${FOOD_PROVIDER_IMAGE_ROUTE}/`;
  if (!value.startsWith(prefix)) return null;
  const queryStart = value.indexOf('?');
  if (queryStart === -1) return null;
  let providerId: string;
  try {
    providerId = decodeURIComponent(value.slice(prefix.length, queryStart));
  } catch {
    return null;
  }
  const params = new URLSearchParams(value.slice(queryStart + 1));
  const sources = params.getAll('src');
  if (sources.length !== 1 || [...params.keys()].length !== 1) return null;
  const parsed = foodProviderImageParamsSchema
    .extend(foodProviderImageQuerySchema.shape)
    .safeParse({ providerId, src: sources[0] });
  return parsed.success
    ? { providerId: parsed.data.providerId, src: parsed.data.src }
    : null;
}

/** True when the value is a picture served through the provider image route. */
export function isFoodProviderImagePath(value: unknown): boolean {
  return parseFoodProviderImagePath(value) !== null;
}
