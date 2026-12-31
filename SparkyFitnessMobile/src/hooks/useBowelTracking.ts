import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BowelMovementResponse,
  CreateBowelMovementBody,
  UpdateBowelMovementBody,
} from '@workspace/shared';
import {
  changeBowelMovement,
  logBowelMovement,
  readBowelDay,
  removeBowelMovement,
} from '../offline/bowelOffline';
import {
  fetchBowelContext,
  fetchBowelHistory,
  markNoBowelMovement,
  unmarkNoBowelMovement,
} from '../services/api/bowelTrackingApi';
import {
  bowelContextQueryKey,
  bowelDayQueryKey,
  bowelHistoryQueryKey,
  bowelTrackingQueryKeyRoot,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export function useBowelDay(date: string, enabled = true) {
  const query = useQuery({
    queryKey: bowelDayQueryKey(date),
    queryFn: () => readBowelDay(date),
    enabled: Boolean(date) && enabled,
  });
  useRefetchOnFocus(query.refetch, Boolean(date) && enabled);
  return query;
}

/** Daily counts, entries and summary for a range (the server allows 366 days). */
export function useBowelHistory(
  startDate: string,
  endDate: string,
  enabled = true
) {
  const query = useQuery({
    queryKey: bowelHistoryQueryKey(startDate, endDate),
    queryFn: () => fetchBowelHistory(startDate, endDate),
    enabled: Boolean(startDate && endDate) && enabled,
  });
  useRefetchOnFocus(query.refetch, Boolean(startDate && endDate) && enabled);
  return query;
}

/** What else was logged around these movements. Needs a connection. */
export function useBowelContext(ids: string[]) {
  return useQuery({
    queryKey: bowelContextQueryKey(ids),
    queryFn: () => fetchBowelContext(ids),
    enabled: ids.length > 0,
  });
}

/** A write changes the day, the week and the history, so all are refreshed. */
export function useBowelMutations() {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: bowelTrackingQueryKeyRoot });

  const create = useMutation({
    mutationFn: (body: CreateBowelMovementBody) => logBowelMovement(body),
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: ({
      entry,
      patch,
    }: {
      entry: BowelMovementResponse;
      patch: UpdateBowelMovementBody;
    }) => changeBowelMovement(entry, patch),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (entry: BowelMovementResponse) => removeBowelMovement(entry),
    onSuccess: invalidate,
  });
  const noMovement = useMutation({
    mutationFn: ({ date, marked }: { date: string; marked: boolean }) =>
      marked ? markNoBowelMovement(date) : unmarkNoBowelMovement(date),
    onSuccess: invalidate,
  });

  return {
    logMovement: create.mutateAsync,
    updateMovement: (
      entry: BowelMovementResponse,
      patch: UpdateBowelMovementBody
    ) => update.mutateAsync({ entry, patch }),
    deleteMovement: remove.mutateAsync,
    setNoMovement: (date: string, marked: boolean) =>
      noMovement.mutateAsync({ date, marked }),
    isLogging: create.isPending,
    isSaving: create.isPending || update.isPending,
  };
}
