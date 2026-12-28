import { useCallback, useEffect, useRef } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  CreateAiServiceSettingsRequest,
  TestAiServiceConnectionRequest,
  UpdateAiServiceSettingsRequest,
} from '@workspace/shared';
import {
  deleteAiService,
  fetchAiServices,
  saveAiService,
  testAiServiceConnection,
} from '../services/api/aiServicesApi';
import { updatePreferences } from '../services/api/preferencesApi';
import type { ServerConfig } from '../services/storage';
import type { UserPreferences } from '../types/preferences';
import {
  aiServicesQueryKey,
  aiServiceSettingsRootQueryKey,
  preferencesQueryKey,
} from './queryKeys';
import { serverOnScreen } from './serverOnScreen';

export function useAiServices({ enabled = true } = {}) {
  return useQuery({
    queryKey: aiServicesQueryKey,
    queryFn: () => fetchAiServices(),
    enabled,
  });
}

function accountIdentity(queryClient: QueryClient): string {
  const config = serverOnScreen(queryClient);
  return config ? `${config.id}:${config.sessionToken ?? ''}` : '';
}

/**
 * Tells a form when the account or server it was opened for is gone. An
 * identity change clears the query cache but leaves the screen mounted, so
 * `onChange` (reset the draft) runs from the cache itself, and the returned
 * check is true only while the account is unknown (the cache was just
 * cleared): a typed secret is never saved or tested then. Once the new
 * account is known the form is treated as its own, so the reset and the
 * parent's identity key (which remounts the form) are what keep the old
 * account's draft from reaching it.
 */
export function useAccountChangeGuard(onChange: () => void): () => boolean {
  const queryClient = useQueryClient();
  const opened = useRef(accountIdentity(queryClient));
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe(() => {
        const now = accountIdentity(queryClient);
        if (now === opened.current) return;
        // Once the new account is known the form belongs to it.
        if (now !== '') opened.current = now;
        onChangeRef.current();
      }),
    [queryClient]
  );
  return () => accountIdentity(queryClient) !== opened.current;
}

/** A stable callback that marks every AI read and the preferences stale. */
export function useRefreshAiServices() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: aiServiceSettingsRootQueryKey,
    });
    void queryClient.invalidateQueries({ queryKey: preferencesQueryKey });
  }, [queryClient]);
}

/**
 * Every AI read (the list, the active service, voice options, the per-user
 * switch) and the preferences that point at a service go stale together.
 */
function useInvalidateAiServices() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: aiServiceSettingsRootQueryKey });
    queryClient.invalidateQueries({ queryKey: preferencesQueryKey });
  };
}

/** The account a change belongs to: the one on screen when it was made. */
function useAccount(): () => ServerConfig {
  const queryClient = useQueryClient();
  return () => {
    const config = serverOnScreen(queryClient);
    if (!config) throw new Error('No server on screen');
    return config;
  };
}

export type SaveAiServiceInput =
  | CreateAiServiceSettingsRequest
  | (UpdateAiServiceSettingsRequest & { id: string });

export function useSaveAiService() {
  const invalidate = useInvalidateAiServices();
  const account = useAccount();
  return useMutation({
    mutationFn: (data: SaveAiServiceInput) => saveAiService(data, account()),
    onSettled: invalidate,
  });
}

export function useDeleteAiService() {
  const invalidate = useInvalidateAiServices();
  const account = useAccount();
  return useMutation({
    mutationFn: (serviceId: string) => deleteAiService(serviceId, account()),
    onSettled: invalidate,
  });
}

/** Picks the AI service in use, or the one for photos and labels. */
export function useSetActiveAiService() {
  const invalidate = useInvalidateAiServices();
  const account = useAccount();
  return useMutation({
    mutationFn: (
      patch: Pick<
        UserPreferences,
        'active_ai_service_id' | 'active_vision_ai_service_id'
      >
    ) => updatePreferences(patch, account()),
    onSettled: invalidate,
  });
}

/** A test changes nothing, so nothing is invalidated. */
export function useTestAiService() {
  const account = useAccount();
  return useMutation({
    mutationFn: (payload: TestAiServiceConnectionRequest) =>
      testAiServiceConnection(payload, account()),
  });
}
