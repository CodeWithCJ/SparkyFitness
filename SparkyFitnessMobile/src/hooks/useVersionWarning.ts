import { useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { apiFetch } from '../services/api/apiClient';
import {
  versionWarningStorageKey,
  type ServerConfig,
} from '../services/storage';
import { normalizeUrl } from '../utils/serverUrl';
import { useRefetchOnForeground } from './useRefetchOnForeground';
import { serverVersionQueryKey } from './queryKeys';

// Release tooling also accepts a fourth numeric component (e.g. 1.7.3.1).
// Don't suggest an upgrade when either build can't be ordered reliably.
function release(value: unknown) {
  if (typeof value !== 'string') return null;
  const match = /^v?(\d{1,9}\.\d{1,9}\.\d{1,9}(?:\.\d{1,9})?)$/.exec(
    value.trim()
  );
  return match?.[1] ?? null;
}

export function versionWarning(app: unknown, server: unknown) {
  const appVersion = release(app);
  const serverVersion = release(server);
  if (!appVersion || !serverVersion) return null;
  const installed = appVersion.split('.').map(Number);
  const remote = serverVersion.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (installed[i] ?? 0) - (remote[i] ?? 0);
    if (difference !== 0) {
      return { appVersion, serverVersion, updateApp: difference < 0 };
    }
  }
  return null;
}

export function useVersionWarning(activeConfig?: ServerConfig) {
  const client = useQueryClient();
  const dismissed = useRef<{ storageKey: string; pair: string } | null>(null);
  const appVersion = Application.nativeApplicationVersion;
  const url = activeConfig && normalizeUrl(activeConfig.url);
  const key = serverVersionQueryKey(activeConfig?.id, url, appVersion);
  const enabled = !!url && !!release(appVersion);
  const { data, refetch } = useQuery({
    queryKey: key,
    enabled,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      if (!activeConfig) return null;
      try {
        const result = await apiFetch<{ version?: unknown }>({
          endpoint: '/api/version/current',
          serviceName: 'Version',
          operation: 'getCurrent',
          serverConfig: activeConfig,
          publicEndpoint: true,
          logResponseBody: false,
          signal,
        });
        const warning = versionWarning(appVersion, result?.version);
        if (!warning) return null;
        const storageKey = versionWarningStorageKey(activeConfig.id);
        // Editing a saved server can change its URL without changing its ID.
        const pair = JSON.stringify([
          url,
          warning.appVersion,
          warning.serverVersion,
        ]);
        const stored = await AsyncStorage.getItem(storageKey);
        // A foreground refresh can finish reading an old value after Dismiss.
        if (
          stored === pair ||
          (dismissed.current?.storageKey === storageKey &&
            dismissed.current.pair === pair)
        ) {
          return null;
        }
        return { ...warning, storageKey, pair };
      } catch {
        // Older servers and failed checks must leave the diary usable.
        return null;
      }
    },
  });
  useRefetchOnForeground(refetch, enabled);

  if (!enabled || !data) return null;
  return {
    appVersion: data.appVersion,
    serverVersion: data.serverVersion,
    updateApp: data.updateApp,
    dismiss: () => {
      dismissed.current = { storageKey: data.storageKey, pair: data.pair };
      client.setQueryData(key, null);
      void AsyncStorage.setItem(data.storageKey, data.pair).catch(() => {});
    },
  };
}
