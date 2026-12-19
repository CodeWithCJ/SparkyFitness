import { useEffect, useRef } from 'react';
import {
  useQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  fetchBlsStatus,
  triggerBlsBulkImport,
  deleteBlsCatalog,
  setBlsCatalogVisibility,
  type TriggerBlsBulkImportParams,
} from '@/api/Foods/bls';
import { useToast } from '@/hooks/use-toast';
import { v2FoodKeys } from '@/hooks/Foods/useFoodsV2';
import { externalProviderKeys } from '@/api/keys/settings';

export const blsKeys = {
  status: ['bls', 'status'] as const,
};

// The food-search caches a BLS import or visibility change can affect: the
// v2 food search reads the catalog through the provider registry, and the
// local library caches can hold saved copies of catalog foods. (A catalog
// import never touches diary data, so no dailySummary/foodEntries keys.)
// The external-providers list also changes: the first import activates the
// seeded provider row and the visibility switch flips it, and that list feeds
// the food-search source dropdown (24h staleTime, so it must be invalidated
// explicitly or the source stays missing from the dropdown).
const invalidateFoodSearchCaches = (queryClient: QueryClient) => {
  queryClient.invalidateQueries({ queryKey: v2FoodKeys.all });
  queryClient.invalidateQueries({ queryKey: ['foods'] });
  queryClient.invalidateQueries({ queryKey: externalProviderKeys.all });
};

export function useBlsStatusQuery(options?: { enabled?: boolean }) {
  const queryClient = useQueryClient();
  const prevIsRunningRef = useRef<boolean | undefined>(undefined);
  const lastInvalidatedRunRef = useRef<string | undefined>(undefined);

  const query = useQuery({
    queryKey: blsKeys.status,
    queryFn: fetchBlsStatus,
    refetchInterval: (q) => {
      const isRunning = q.state.data?.import?.isRunning;
      return isRunning ? 2000 : false;
    },
    enabled: options?.enabled,
  });

  // When a running import finishes, the catalog now feeds food search, so the
  // search caches refresh once rather than on every poll.
  useEffect(() => {
    const importStatus = query.data?.import;
    if (!importStatus) return;
    const { isRunning, status, lastRunAt } = importStatus;

    const finishedNow =
      prevIsRunningRef.current === true &&
      isRunning === false &&
      status === 'completed';
    // A mount that first observes an already-completed import (navigated away
    // mid-import and back afterwards) must invalidate as well: the search
    // caches can predate the catalog change. Tracked per lastRunAt so one
    // completion invalidates once per mount, not on every poll.
    const finishedEarlier =
      status === 'completed' &&
      !!lastRunAt &&
      lastInvalidatedRunRef.current !== lastRunAt;

    if (finishedNow || finishedEarlier) {
      invalidateFoodSearchCaches(queryClient);
      if (lastRunAt) lastInvalidatedRunRef.current = lastRunAt;
    }
    prevIsRunningRef.current = isRunning;
  }, [query.data?.import, queryClient]);

  return query;
}

export function useBlsBulkImportMutation() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (params: TriggerBlsBulkImportParams) =>
      triggerBlsBulkImport(params),
    onSuccess: () => {
      toast({
        title: t('hooks.useBls.blsImport', 'BLS Import'),
        description: t(
          'hooks.useBls.importStartedSuccessfully',
          'Import started successfully.'
        ),
      });
      queryClient.invalidateQueries({ queryKey: blsKeys.status });
    },
    onError: (error) => {
      // The server's message (e.g. the 409 while an import runs) surfaces
      // through the thrown HttpApiError; the fallback is for network errors.
      const message =
        error instanceof Error
          ? error.message
          : t('settings.bls.importFailedToStart', 'Import failed to start.');
      toast({
        title: t('hooks.useBls.importError', 'Import Error'),
        description: message,
        variant: 'destructive',
      });
    },
  });
}

export function useDeleteBlsCatalogMutation() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: deleteBlsCatalog,
    onSuccess: () => {
      toast({
        title: t('hooks.useBls.blsCatalogDeleted', 'BLS Catalog Deleted'),
        description: t(
          'hooks.useBls.catalogRemovedSuccessfully',
          'The BLS catalog was removed from this instance.'
        ),
      });
      invalidateFoodSearchCaches(queryClient);
      queryClient.invalidateQueries({ queryKey: blsKeys.status });
    },
    onError: (error) => {
      const message =
        error instanceof Error
          ? error.message
          : t('settings.bls.deleteFailed', 'Failed to delete the catalog.');
      toast({
        title: t('hooks.useBls.deletionError', 'Deletion Error'),
        description: message,
        variant: 'destructive',
      });
    },
  });
}

export function useSetBlsVisibilityMutation() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (active: boolean) => setBlsCatalogVisibility(active),
    onSuccess: () => {
      invalidateFoodSearchCaches(queryClient);
      queryClient.invalidateQueries({ queryKey: blsKeys.status });
    },
    onError: (error) => {
      const message =
        error instanceof Error
          ? error.message
          : t(
              'settings.bls.visibilityUpdateFailed',
              'Failed to update catalog visibility.'
            );
      toast({
        title: t('hooks.useBls.visibilityError', 'Visibility Error'),
        description: message,
        variant: 'destructive',
      });
    },
  });
}
