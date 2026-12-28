import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  connectedManualSyncTypes,
  type ManualSyncProviderType,
} from '@workspace/shared';
import { fetchExternalProviders } from '../services/api/externalProvidersApi';
import { externalProvidersQueryKey } from './queryKeys';
import type { ExternalProvider } from '../types/externalProviders';

const NO_PROVIDERS: ExternalProvider[] = [];

/**
 * The provider rows and the sync types among them that are connected right now.
 * It reads the same list as `useExternalProviders` without that hook's food
 * category filter, and from the phone's copy when the server is away.
 */
export function useManualSyncProviders(): {
  rows: ExternalProvider[];
  types: ManualSyncProviderType[];
  isLoading: boolean;
  refetch: () => Promise<unknown>;
} {
  const query = useQuery({
    queryKey: externalProvidersQueryKey,
    queryFn: fetchExternalProviders,
    staleTime: 1000 * 60 * 5,
  });
  const rows = query.data ?? NO_PROVIDERS;
  const types = useMemo(() => connectedManualSyncTypes(rows), [rows]);
  return {
    rows,
    types,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}
