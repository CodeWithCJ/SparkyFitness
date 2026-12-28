import * as Crypto from 'expo-crypto';
import { getAuthHeaders } from '../services/api/authService';
import { normalizeUrl } from '../services/api/apiClient';
import { proxyHeadersToRecord } from '../services/storage';
import type { ServerConfig } from '../services/storage';

export type AuthedImageSource = {
  uri: string;
  headers: Record<string, string>;
};

/**
 * Builds a `<SafeImage>` source for an image the server only serves to a
 * signed-in caller: the reverse-proxy headers plus the session token or API key.
 *
 * `serverRelativePath` is appended to the server origin and must already start
 * with `/` (and carry `/api` when the route needs it).
 *
 * Returns null when the server URL is plain `http://` outside development,
 * because the token would travel in the clear; callers render their fallback.
 */
export function buildAuthedImageSource(
  config: ServerConfig,
  serverRelativePath: string
): AuthedImageSource | null {
  const base = normalizeUrl(config.url);
  if (!__DEV__ && base.toLowerCase().startsWith('http://')) return null;
  return {
    uri: `${base}${serverRelativePath}`,
    headers: {
      ...proxyHeadersToRecord(config.proxyHeaders),
      ...getAuthHeaders(config),
    },
  };
}

/**
 * A short, one-way tag of the credential a source is sent with, for images
 * whose URL is the same for every account (a self-hosted recipe picture,
 * `/api/v2/food-provider-images/...`). expo-image caches by URL unless it is
 * given a `cacheKey`, so a picture loaded by one account could otherwise be
 * shown to the next one from the cache, without the server checking that
 * account's access to the provider. Never the credential itself: the key is
 * stored with the cached file.
 */
export async function credentialCacheScope(
  config: ServerConfig
): Promise<string> {
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    JSON.stringify([config.id, getAuthHeaders(config)])
  );
  return digest.slice(0, 16);
}
