import {
  buildFoodProviderImagePath,
  isFoodProviderImageSrc,
} from '@workspace/shared';
import { signProviderImageSrc } from './foodProviderImageSignature.js';

/** The provider's base URL as the provider services read it: https by default. */
export function parseProviderOrigin(
  baseUrl: string | null | undefined
): string | null {
  const trimmed = baseUrl?.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * Same host, and the same port or both on their scheme's default port (URL
 * drops an explicit `:80` / `:443`), ignoring the scheme: Tandoor behind a
 * TLS-terminating proxy often answers `http://host/media/...` for a provider
 * at `https://host`. Only the path is kept; the server fetches it from the
 * provider's own origin, so this never widens what is fetched.
 */
function isOnProviderHost(url: URL, provider: URL): boolean {
  if (url.hostname !== provider.hostname) return false;
  return url.port === provider.port;
}

/**
 * The signed server route path that serves `imageUrl` when it is a picture on
 * the provider's own origin; anything else (another host, a CDN, no provider, an
 * unparsable value) comes back unchanged so it stays a plain URL. A picture on
 * the provider's own host whose path the route would refuse comes back as
 * null, so no client is ever handed a URL on the provider's host.
 */
export function toProviderImagePath(
  imageUrl: string | null | undefined,
  providerId: string | null | undefined,
  baseUrl: string | null | undefined
): string | null {
  if (!imageUrl) return null;
  if (!providerId) return imageUrl;
  const providerOrigin = parseProviderOrigin(baseUrl);
  if (!providerOrigin) return imageUrl;
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    return imageUrl;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return imageUrl;
  if (!isOnProviderHost(url, new URL(providerOrigin))) return imageUrl;
  const src = `${url.pathname}${url.search}`;
  if (!isFoodProviderImageSrc(src)) return null;
  return buildFoodProviderImagePath(
    providerId,
    src,
    signProviderImageSrc(providerId, providerOrigin, src)
  );
}
