import { useCallback, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ActiveFoodSourceSyncResponse,
  FoodSourceSyncJobResponse,
} from '@workspace/shared';
import { foodKeys, foodVariantKeys, mealPlanKeys } from '@/api/keys/meals';
import {
  cancelFoodSourceSync,
  getActiveFoodSourceSync,
  getFoodSourceSyncJob,
  startFoodSourceSync,
  syncFoodFromSource,
  type StartFoodSourceSyncPayload,
  type SyncFoodFromSourcePayload,
} from '@/api/Foods/foodSourceSyncService';
import { useFoodEntryInvalidation } from '../useInvalidateKeys';

export const FOOD_SOURCE_SYNC_POLL_MS = 1500;

export const foodSourceSyncKeys = {
  all: ['foodSourceSync'] as const,
  active: () => [...foodSourceSyncKeys.all, 'active'] as const,
  job: (jobId: string) => [...foodSourceSyncKeys.all, 'job', jobId] as const,
};

/** True while a job is queued or running. */
export function isFoodSourceSyncActive(status: string | undefined): boolean {
  return status === 'queued' || status === 'running';
}

/**
 * Fetches the active job once when the dialog opens. The dialog then polls that
 * job by id with useFoodSourceSyncJobQuery until it finishes, so the final
 * result stays on screen after the active endpoint returns null.
 */
export const useActiveFoodSourceSyncQuery = (enabled: boolean) =>
  useQuery({
    queryKey: foodSourceSyncKeys.active(),
    queryFn: getActiveFoodSourceSync,
    enabled,
    staleTime: 0,
    refetchInterval: false,
  });

export const useFoodSourceSyncJobQuery = (jobId: string | null) =>
  useQuery({
    queryKey: foodSourceSyncKeys.job(jobId ?? ''),
    queryFn: () => getFoodSourceSyncJob(jobId ?? ''),
    enabled: Boolean(jobId),
    staleTime: 0,
    refetchInterval: (query) => {
      if (!jobId) return false;
      const job = query.state.data?.job;
      // A known job keeps polling until a terminal response arrives, including
      // after a failed first by-id fetch that left no data in the cache.
      if (!job) return FOOD_SOURCE_SYNC_POLL_MS;
      return isFoodSourceSyncActive(job.status)
        ? FOOD_SOURCE_SYNC_POLL_MS
        : false;
    },
  });

export const useStartFoodSourceSyncMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: StartFoodSourceSyncPayload) =>
      startFoodSourceSync(payload),
    onSuccess: (data) => {
      queryClient.setQueryData(foodSourceSyncKeys.job(data.job.id), data);
      queryClient.setQueryData(
        foodSourceSyncKeys.active(),
        isFoodSourceSyncActive(data.job.status)
          ? { job: data.job }
          : { job: null }
      );
    },
  });
};

export const useCancelFoodSourceSyncMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => cancelFoodSourceSync(jobId),
    onSuccess: (data: FoodSourceSyncJobResponse) => {
      queryClient.setQueryData(foodSourceSyncKeys.job(data.job.id), data);
      queryClient.setQueryData(
        foodSourceSyncKeys.active(),
        isFoodSourceSyncActive(data.job.status)
          ? { job: data.job }
          : { job: null }
      );
    },
  });
};

/** Invalidates library, variants, meal plans and diary views after a sync. */
export const useInvalidateAfterFoodSourceSync = () => {
  const queryClient = useQueryClient();
  const invalidateFoodEntries = useFoodEntryInvalidation();
  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: foodKeys.all });
    queryClient.invalidateQueries({ queryKey: foodVariantKeys.all });
    queryClient.invalidateQueries({ queryKey: mealPlanKeys.all });
    invalidateFoodEntries();
  }, [invalidateFoodEntries, queryClient]);
};

/**
 * The single-food "Sync from source" on the food form: saves on the server,
 * then invalidates everything a bulk sync would.
 */
export const useSyncFoodFromSourceMutation = () => {
  const invalidate = useInvalidateAfterFoodSourceSync();
  return useMutation({
    mutationFn: (payload: SyncFoodFromSourcePayload) =>
      syncFoodFromSource(payload),
    onSuccess: () => invalidate(),
  });
};

/** Invalidates once each time a job reaches a terminal state. */
export const useInvalidateOnSyncFinished = (
  jobId: string | null,
  status: string | undefined,
  onFinished: () => void
) => {
  const invalidate = useInvalidateAfterFoodSourceSync();
  const queryClient = useQueryClient();
  const finished =
    Boolean(jobId) && Boolean(status) && !isFoodSourceSyncActive(status);
  useEffect(() => {
    if (!finished || !jobId) return;
    queryClient.setQueryData<ActiveFoodSourceSyncResponse>(
      foodSourceSyncKeys.active(),
      (current) => {
        // Keep a different active job discovered through /active while this one
        // was finishing, so the dialog can take it over after completion.
        if (current?.job && current.job.id !== jobId) return current;
        return { job: null };
      }
    );
    invalidate();
    onFinished();
    // Only run when a job finishes, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, jobId]);
};
