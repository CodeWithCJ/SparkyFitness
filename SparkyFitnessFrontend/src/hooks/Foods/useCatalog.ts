import { useEffect, useRef } from 'react';
import {
  useQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type { CatalogStatusResponse } from '@workspace/shared';
import { useToast } from '@/hooks/use-toast';
import { v2FoodKeys } from '@/hooks/Foods/useFoodsV2';
import { externalProviderKeys } from '@/api/keys/settings';

/** ['<source>', 'status'] */
export type CatalogStatusKey = readonly [string, 'status'];

/**
 * The last live release each QueryClient has seen, kept outside the hook so
 * it survives the hook unmounting: a catalog change made while no admin
 * screen was mounted is noticed on the next mount instead of being taken
 * for the baseline. (Not query data: that is dropped after its gcTime, an
 * hour here, and the provider list it protects stays fresh for a day.)
 */
const lastSeenReleaseIds = new WeakMap<
  QueryClient,
  Map<string, string | null>
>();

// The food-search caches a catalog import or delete can affect: the
// v2 food search reads the catalog through the provider registry, and the
// local library caches can hold saved copies of catalog foods. (A catalog
// import never touches diary data, so no dailySummary/foodEntries keys.)
// The external-providers list also changes: the first import activates the
// seeded provider row and a delete deactivates it, and that list feeds
// the food-search source dropdown (24h staleTime, so it must be invalidated
// explicitly or the source stays missing from the dropdown).
const invalidateFoodSearchCaches = (queryClient: QueryClient) => {
  queryClient.invalidateQueries({ queryKey: v2FoodKeys.all });
  queryClient.invalidateQueries({ queryKey: ['foods'] });
  queryClient.invalidateQueries({ queryKey: externalProviderKeys.all });
};

export function useCatalogStatusQuery(
  statusKey: CatalogStatusKey,
  fetchStatus: () => Promise<CatalogStatusResponse>,
  options?: { enabled?: boolean }
) {
  const queryClient = useQueryClient();
  const source = statusKey[0];
  const prevIsRunningRef = useRef<boolean | undefined>(undefined);
  const lastInvalidatedRunRef = useRef<string | undefined>(undefined);

  const query = useQuery({
    queryKey: statusKey,
    queryFn: fetchStatus,
    refetchInterval: (q) => {
      // Also while the catalog lock is held after the final status was saved
      // (cleanup) or by a delete: Start Import and Delete are refused until it
      // clears, so the dialog has to see it clear.
      const importStatus = q.state.data?.import;
      return importStatus?.isRunning || importStatus?.lockHeld ? 2000 : false;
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

  // The caches hold what the live release contains, so they also follow its
  // identity, not only the latest job: the status shows the latest job of any
  // administrator, so a release another administrator put live can be followed
  // by a failed or stopped attempt that replaces "completed" before this tab
  // ever sees it. The first observation this session is the baseline; a
  // different release (or none, after a delete elsewhere) on a later one, in
  // this mount or a later one, means the cached search results and provider
  // list are stale.
  useEffect(() => {
    if (!query.data) return;
    const current = query.data.catalog?.releaseId ?? null;
    const releases =
      lastSeenReleaseIds.get(queryClient) ?? new Map<string, string | null>();
    lastSeenReleaseIds.set(queryClient, releases);
    const previous = releases.get(source);
    releases.set(source, current);
    if (previous !== undefined && previous !== current) {
      invalidateFoodSearchCaches(queryClient);
    }
  }, [query.data, queryClient, source]);

  return query;
}

/** The toast texts of a mutation, translated by the source's own hook. */
export interface CatalogMutationTexts {
  successTitle: string;
  successDescription: string;
  errorTitle: string;
  /** Used when the error carries no message of its own. */
  errorFallback: string;
}

export function useCatalogImportMutation<TParams>(
  statusKey: CatalogStatusKey,
  importCatalog: (params: TParams) => Promise<unknown>,
  texts: CatalogMutationTexts
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: (params: TParams) => importCatalog(params),
    onSuccess: () => {
      toast({
        title: texts.successTitle,
        description: texts.successDescription,
      });
      queryClient.invalidateQueries({ queryKey: statusKey });
    },
    onError: (error) => {
      // The server's message (e.g. the 409 while an import runs) surfaces
      // through the thrown HttpApiError; the fallback is for network errors.
      toast({
        title: texts.errorTitle,
        description:
          error instanceof Error ? error.message : texts.errorFallback,
        variant: 'destructive',
      });
    },
  });
}

export function useCatalogDeleteMutation(
  statusKey: CatalogStatusKey,
  deleteCatalog: (releaseId: string) => Promise<unknown>,
  texts: CatalogMutationTexts
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: (releaseId: string) => deleteCatalog(releaseId),
    onSuccess: () => {
      toast({
        title: texts.successTitle,
        description: texts.successDescription,
      });
      invalidateFoodSearchCaches(queryClient);
      queryClient.invalidateQueries({ queryKey: statusKey });
    },
    onError: (error) => {
      // A refused delete (the release changed meanwhile) means the dialog is
      // showing a stale release: reload it.
      queryClient.invalidateQueries({ queryKey: statusKey });
      toast({
        title: texts.errorTitle,
        description:
          error instanceof Error ? error.message : texts.errorFallback,
        variant: 'destructive',
      });
    },
  });
}
