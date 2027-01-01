import type { CustomCategoryDeleteMode } from '@workspace/shared';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

import {
  createCustomCategory,
  updateCustomCategory,
  deleteCustomCategory,
} from '../services/api/measurementsApi';
import {
  readCustomCategories,
  readCustomDay,
  readLatestCustomEntries,
} from '../offline/wellnessReads';
import {
  clearDailyCustomMeasurement,
  saveDailyCustomMeasurement,
} from '../offline/wellnessWrites';
import {
  customCategoriesQueryKey,
  customReportDataQueryKeyRoot,
  customMeasurementsRootQueryKey,
  customMeasurementsByDateQueryKey,
  latestManualCustomEntriesRootQueryKey,
  routinesQueryKeyRoot,
  latestManualCustomEntriesQueryKey,
} from './queryKeys';
import { refreshHealthSyncCache } from './refreshHealthSyncCache';
import { addLog } from '../services/LogService';
import type {
  SaveCustomCategoryPayload,
  UpdateCustomCategoryPayload,
  SaveCustomMeasurementPayload,
} from '../types/customMeasurements';

export function useCustomCategories() {
  return useQuery({
    queryKey: customCategoriesQueryKey,
    queryFn: readCustomCategories,
    staleTime: 1000 * 60 * 5,
  });
}

/**
 * Every category mutation refreshes the category list and every cached day of
 * entries: each entry row embeds its category's name and unit, and a delete
 * changes which entries exist. Needed because `staleTime` is Infinity app-wide.
 */
function useInvalidateCustomCategories() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: customCategoriesQueryKey });
    queryClient.invalidateQueries({ queryKey: customMeasurementsRootQueryKey });
    queryClient.invalidateQueries({
      queryKey: latestManualCustomEntriesRootQueryKey,
    });
    // A category edit can add, change or remove a routine.
    queryClient.invalidateQueries({ queryKey: routinesQueryKeyRoot });
    queryClient.invalidateQueries({ queryKey: customReportDataQueryKeyRoot });
    refreshHealthSyncCache(queryClient);
  };
}

export function useCreateCustomCategory() {
  const invalidate = useInvalidateCustomCategories();
  return useMutation({
    mutationFn: (payload: SaveCustomCategoryPayload) =>
      createCustomCategory(payload),
    onSuccess: invalidate,
    onError: (err: Error) => {
      addLog(`Failed to create custom category: ${err.message}`, 'ERROR');
    },
  });
}

export function useUpdateCustomCategory() {
  const invalidate = useInvalidateCustomCategories();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateCustomCategoryPayload;
    }) => updateCustomCategory(id, payload),
    onSuccess: invalidate,
    onError: (err: Error) => {
      addLog(`Failed to update custom category: ${err.message}`, 'ERROR');
    },
  });
}

export function useDeleteCustomCategory() {
  const invalidate = useInvalidateCustomCategories();
  return useMutation({
    mutationFn: (
      input: string | { id: string; mode?: CustomCategoryDeleteMode }
    ) =>
      typeof input === 'string'
        ? deleteCustomCategory(input)
        : deleteCustomCategory(input.id, input.mode),
    onSuccess: invalidate,
    onError: (err: Error) => {
      addLog(`Failed to delete custom category: ${err.message}`, 'ERROR');
    },
  });
}

export function useCustomMeasurementsByDate(
  date: string,
  options?: { enabled?: boolean; byTimestamp?: boolean }
) {
  return useQuery({
    queryKey: options?.byTimestamp
      ? [...customMeasurementsByDateQueryKey(date), 'timestamp']
      : customMeasurementsByDateQueryKey(date),
    queryFn: () => readCustomDay(date, options?.byTimestamp),
    enabled: !!date && (options?.enabled ?? true),
    staleTime: 1000 * 60 * 1,
  });
}

/**
 * Latest manual value per custom category on or before `date` — the source of
 * the Daily editor's previous-value suggestions.
 *
 * One request covers every category, so the editor never fans out per category.
 * Separate from `useCustomMeasurementsByDate`, which answers what is recorded on
 * the day itself, so a suggestion can never be mistaken for an actual entry.
 */
export function useLatestManualCustomEntriesOnOrBefore(
  date: string,
  options?: { enabled?: boolean }
) {
  // Returns the whole query so a caller can tell "no earlier value" apart from
  // "the lookup itself failed" — the two look identical on screen otherwise.
  return useQuery({
    queryKey: latestManualCustomEntriesQueryKey(date),
    // A failure here only costs the hint, so it must never surface as the
    // screen's load error or block the form. It is logged rather than swallowed
    // because the visible symptom is otherwise indistinguishable from "this
    // category genuinely has no earlier value": a server without the endpoint
    // answers 404 and every field quietly falls back to its empty placeholder.
    // The error is rethrown so React Query still records the failure.
    queryFn: async () => {
      try {
        return await readLatestCustomEntries(date);
      } catch (error) {
        addLog(
          `Failed to load previous custom measurement values: ${
            error instanceof Error ? error.message : String(error)
          }`,
          'WARNING'
        );
        throw error;
      }
    },
    enabled: !!date && (options?.enabled ?? true),
    retry: false,
  });
}

export function useSaveCustomMeasurement() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: SaveCustomMeasurementPayload) =>
      saveDailyCustomMeasurement(payload),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({
        queryKey: customMeasurementsByDateQueryKey(vars.entry_date),
      });
      // The saved row can now be the newest value on or before ANY cached day at
      // or after it, not just its own. Invalidating the whole family is required
      // because `staleTime` is Infinity app-wide: a later day already cached
      // would otherwise keep serving the pre-save suggestion.
      queryClient.invalidateQueries({
        queryKey: latestManualCustomEntriesRootQueryKey,
      });
      refreshHealthSyncCache(queryClient);
    },
    onError: (err: Error) => {
      addLog(`Failed to save custom measurement: ${err.message}`, 'ERROR');
    },
  });
}

export function useDeleteCustomMeasurement() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: clearDailyCustomMeasurement,
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({
        queryKey: customMeasurementsByDateQueryKey(vars.entryDate),
      });
      // A deleted entry must stop being the suggestion for every cached day that
      // could have been resolving to it, for the same `staleTime` reason.
      queryClient.invalidateQueries({
        queryKey: latestManualCustomEntriesRootQueryKey,
      });
      refreshHealthSyncCache(queryClient);
    },
    onError: (err: Error) => {
      addLog(`Failed to delete custom measurement: ${err.message}`, 'ERROR');
    },
  });
}
