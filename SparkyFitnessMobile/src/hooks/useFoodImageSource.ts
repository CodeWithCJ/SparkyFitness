import { useState, useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { isFoodProviderImagePath } from '@workspace/shared';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  subscribeSessionTokenSaved,
} from '../services/storage';
import { normalizeUrl } from '../services/api/apiClient';
import { subscribeAccountChanged } from '../offline/events';
import {
  buildAuthedImageSource,
  credentialCacheScope,
} from '../utils/authedImageSource';
import { addLog } from '../services/LogService';
import type { ServerConfig } from '../services/storage';

type ImageSource = {
  uri: string;
  headers: Record<string, string>;
  cacheKey?: string;
};

type LoadedConfig = {
  config: ServerConfig | null;
  /** credentialCacheScope of the config, made when it was read. */
  cacheScope: string | null;
};

export type GetFoodImageSource = (imagePath: string) => ImageSource | null;

/**
 * Resolves stored food/meal image paths to loadable `<Image>` sources.
 *
 * Mirrors `useExerciseImageSource`, with one difference: exercises store bare
 * filenames and the hook supplies the whole directory, whereas food images are
 * stored already server-relative (`/uploads/foods/<id>/...`) and only need the
 * server origin. Bare filenames are still handled for legacy rows, matching
 * web's `resolveFoodImageSrc`.
 *
 * No Authorization header is sent for `/uploads` — it is served statically and
 * the web app loads the same paths with a plain `<img>`. Proxy headers are still
 * needed so reverse-proxy-authenticated servers let the request through.
 *
 * The exception is a self-hosted recipe provider's picture
 * (`/api/v2/food-provider-images/...`, #4031): the server streams it only to a
 * signed-in caller, so it carries the session token or API key too, and gets no
 * source at all on a plain `http://` server outside development. Its URL is the
 * same for every account, so it is cached under a key tied to the credential
 * (`credentialCacheScope`): another account, or a new token, asks the server
 * again instead of reading the previous picture from expo-image's cache.
 */
export function useFoodImageSource() {
  const [{ config, cacheScope }, setLoaded] = useState<LoadedConfig>({
    config: null,
    cacheScope: null,
  });

  // Deliberately not useFocusEffect (which the exercise equivalent uses): it
  // requires a navigation context, and this hook backs an app-root provider
  // that sits above the navigator. Re-reading on mount and on foreground
  // return covers the moments the active server can have changed underneath
  // us, without coupling an image URL to the navigation tree.
  useEffect(() => {
    let cancelled = false;
    // Only the newest read is applied: a foreground return and a token change
    // can overlap, and an older read finishing last must not win.
    let latestLoad = 0;
    const load = () => {
      const thisLoad = ++latestLoad;
      // getActiveServerConfig rethrows storage failures. This hook backs an
      // app-root provider, so an uncaught rejection here has nowhere to land —
      // keep the last good config and log instead.
      getActiveServerConfig()
        .then(async (next) => ({
          config: next,
          // Without a scope only provider pictures go without a source;
          // uploads and plain URLs still resolve.
          cacheScope: next
            ? await credentialCacheScope(next).catch((error: unknown) => {
                addLog(
                  '[Food Images] Failed to scope provider pictures',
                  'WARNING',
                  [String(error)]
                );
                return null;
              })
            : null,
        }))
        .then((next) => {
          if (!cancelled && thisLoad === latestLoad) setLoaded(next);
        })
        .catch((error) => {
          addLog('[Food Images] Failed to read active server config', 'ERROR', [
            String(error),
          ]);
        });
    };

    load();

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
    });

    // The provider picture route needs a valid session token, so a re-login
    // without leaving the app must not keep the previous token, and neither
    // must a password change, which replaces the token of the same account.
    // A new config object also rebuilds the source cache below.
    // On an account change the previous account's config (its token, and the
    // cache key made from it) goes at once, not when the new read finishes or
    // never if it fails, so nothing on screen meanwhile loads a picture as the
    // account that just left.
    const unsubscribeAccount = subscribeAccountChanged(() => {
      latestLoad += 1;
      setLoaded({ config: null, cacheScope: null });
      load();
    });
    const unsubscribeToken = subscribeSessionTokenSaved(load);

    return () => {
      cancelled = true;
      subscription.remove();
      unsubscribeAccount();
      unsubscribeToken();
    };
  }, []);

  // Cache resolved sources by image path so the same path yields a
  // referentially-stable object across renders. Without this, each render
  // builds a fresh { uri, headers } literal, which makes <Image>/<SafeImage>
  // treat it as a new source and reload — every food thumbnail in a list
  // flashes whenever the list re-renders.
  //
  // The map is tagged with the config it was built for and rebuilt on the first
  // lookup after a server switch, rather than cleared from an effect. An effect
  // only runs after descendants have already rendered against the new config,
  // so they would read the previous server's URIs and proxy headers out of the
  // stale map — and clearing it later triggers no re-render to correct them.
  const cacheRef = useRef<{
    config: ServerConfig | null;
    map: Map<string, ImageSource>;
  }>({ config, map: new Map() });

  const getImageSource = useCallback<GetFoodImageSource>(
    (imagePath: string) => {
      if (!imagePath) return null;

      if (cacheRef.current.config !== config) {
        cacheRef.current = { config, map: new Map() };
      }
      const sourceCache = cacheRef.current.map;

      const cached = sourceCache.get(imagePath);
      if (cached) return cached;

      let source: ImageSource | null;
      // Absolute URLs (provider images that never localized) — use directly.
      if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
        source = { uri: imagePath, headers: {} };
      } else if (!config) {
        // Don't cache until config resolves, so the path resolves once ready.
        return null;
      } else if (isFoodProviderImagePath(imagePath)) {
        // The path already starts with /api/, so it is appended as-is.
        const authed = buildAuthedImageSource(config, imagePath);
        if (!authed || !cacheScope) return null;
        source = { ...authed, cacheKey: `${authed.uri}#${cacheScope}` };
      } else {
        const base = normalizeUrl(config.url);
        // The server mounts uploads at both /uploads and /api/uploads; use the
        // /api prefix so a single reverse-proxy rule covers every request.
        const uri = imagePath.startsWith('/uploads/')
          ? `${base}/api${imagePath}`
          : `${base}/api/uploads/foods/${imagePath}`;
        source = {
          uri,
          headers: proxyHeadersToRecord(config.proxyHeaders),
        };
      }

      sourceCache.set(imagePath, source);
      return source;
    },
    [config, cacheScope]
  );

  return { getImageSource };
}
