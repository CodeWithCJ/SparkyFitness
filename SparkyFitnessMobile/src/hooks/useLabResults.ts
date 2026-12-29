import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../services/api/errors';
import {
  deleteBuiltinMarkerResults,
  deleteLabImports,
} from '../services/api/labReportApi';
import type { LabMarkerRef, MergeLabMarkersBody } from '@workspace/shared';
import {
  createLabMarker,
  createLabResult,
  deleteLabMarker,
  deleteLabMarkerName,
  deleteLabResult,
  fetchAllLabResults,
  fetchLabMarkerAliases,
  fetchLabMarkerNames,
  fetchLabMarkers,
  fetchLabResults,
  fetchLatestLabResults,
  mergeLabMarkers,
  moveLabResult,
  renameLabMarker,
  setLabMarkerName,
  type LabMarkerQuery,
  type NewLabMarkerPayload,
  type NewLabResultPayload,
} from '../services/api/labResultsApi';
import {
  labAliasesQueryKey,
  labAllResultsQueryKey,
  labHistoryQueryKey,
  labHistoryRootQueryKey,
  labLatestQueryKey,
  labMarkersQueryKey,
  labNamesQueryKey,
} from './queryKeys';
import { useProfile } from './useProfile';
import { addLog } from '../services/LogService';
import { useLabMarkerLabels } from '../utils/labMarkerLabels';
import {
  builtinMarkerId,
  buildLabMarkers,
  customMarkerId,
  labSexFromGender,
  withLabMarkerNames,
  type LabMarker,
  type LabMarkerLabels,
} from '../utils/labResults';

/**
 * The user's own names for built-in markers. A server older than them answers
 * 404; the catalog names then stay.
 */
export function useLabMarkerNames() {
  return useQuery({
    queryKey: labNamesQueryKey,
    queryFn: fetchLabMarkerNames,
    retry: false,
  });
}

/**
 * The markers to list: built-in ones that have results, and the user's own.
 * `labels` names the built-in markers, with the user's own names for them.
 */
export function useLabMarkers() {
  const markersQuery = useQuery({
    queryKey: labMarkersQueryKey,
    queryFn: fetchLabMarkers,
  });
  const latestQuery = useQuery({
    queryKey: labLatestQueryKey,
    queryFn: fetchLatestLabResults,
  });
  const { profile } = useProfile();
  const catalogLabels = useLabMarkerLabels();
  const names = useLabMarkerNames();
  const labels = useMemo<LabMarkerLabels>(
    () => withLabMarkerNames(catalogLabels, names.data ?? []),
    [catalogLabels, names.data]
  );
  const sex = labSexFromGender(profile?.gender);

  const markers = useMemo<LabMarker[]>(
    () =>
      buildLabMarkers(
        markersQuery.data ?? [],
        latestQuery.data ?? [],
        labels,
        sex
      ),
    [markersQuery.data, latestQuery.data, labels, sex]
  );

  return {
    markers,
    labels,
    catalogLabels,
    isLoading: markersQuery.isLoading || latestQuery.isLoading,
    isError: markersQuery.isError || latestQuery.isError,
    refetch: async () => {
      await Promise.all([markersQuery.refetch(), latestQuery.refetch()]);
    },
  };
}

/** Every result for one marker, newest first. */
export function useLabHistory(marker: LabMarkerQuery | null) {
  const id = !marker
    ? ''
    : 'markerKey' in marker
      ? builtinMarkerId(marker.markerKey)
      : customMarkerId(marker.markerId);
  return useQuery({
    queryKey: labHistoryQueryKey(id),
    queryFn: () => fetchLabResults(marker as LabMarkerQuery),
    enabled: marker !== null,
  });
}

export interface SaveLabResultInput {
  /** A built-in marker key, a custom marker id, or a new custom marker name. */
  target:
    { markerKey: string } | { markerId: string } | { newMarkerName: string };
  value: number;
  unit: string;
  ref_range_low: number | null;
  ref_range_high: number | null;
  /** Test date, `YYYY-MM-DD`. */
  date: string;
  notes?: string;
  /** Whether the sample was taken fasting; null when not recorded. */
  fasting?: boolean | null;
}

/**
 * The 400 a server older than `custom_marker_name` gives: it drops the unknown
 * field and then finds no marker named in the body. A current server's
 * message also names `custom_marker_name`, so it never matches this.
 */
const OLD_SERVER_MARKER_MESSAGE =
  'Provide exactly one of marker_key or custom_marker_id';

const isOlderServerMarkerError = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.statusCode === 400 &&
  (error.body ?? '').includes(OLD_SERVER_MARKER_MESSAGE) &&
  !(error.body ?? '').includes('custom_marker_name');

/**
 * Creates the user's marker, or reuses the one with that name (a retry after
 * a failed result save finds the name it already made). Older servers only.
 */
async function createOrFindLabMarker(payload: NewLabMarkerPayload) {
  try {
    return await createLabMarker(payload);
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 409) {
      const existing = (await fetchLabMarkers()).find(
        (m) => m.name.toLowerCase() === payload.name.toLowerCase()
      );
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * Saves a result for a new marker name. A current server creates the marker
 * with the result in one transaction; an older one is sent the marker first,
 * then the result, as before.
 */
async function createLabResultForNewMarker(
  base: Omit<
    NewLabResultPayload,
    'marker_key' | 'custom_marker_id' | 'custom_marker_name'
  >,
  name: string
) {
  try {
    return await createLabResult({ ...base, custom_marker_name: name });
  } catch (error) {
    if (!isOlderServerMarkerError(error)) throw error;
    const marker = await createOrFindLabMarker({
      name,
      unit: base.unit,
      ref_range_low: base.ref_range_low,
      ref_range_high: base.ref_range_high,
    });
    return createLabResult({ ...base, custom_marker_id: marker.id });
  }
}

function invalidateLabCaches(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: labMarkersQueryKey });
  queryClient.invalidateQueries({ queryKey: labLatestQueryKey });
  queryClient.invalidateQueries({ queryKey: labHistoryRootQueryKey });
  queryClient.invalidateQueries({ queryKey: labAllResultsQueryKey });
  queryClient.invalidateQueries({ queryKey: labAliasesQueryKey });
  queryClient.invalidateQueries({ queryKey: labNamesQueryKey });
}

/** Every result, newest first, for the by-date view. */
export function useAllLabResults(enabled = true) {
  return useQuery({
    queryKey: labAllResultsQueryKey,
    queryFn: fetchAllLabResults,
    enabled,
  });
}

/**
 * The other names saved by merges. A server older than aliases answers 404;
 * the import then works as before, without them.
 */
export function useLabMarkerAliases() {
  return useQuery({
    queryKey: labAliasesQueryKey,
    queryFn: fetchLabMarkerAliases,
    retry: false,
  });
}

/** Whether a rename failed because the user has a marker with that name. */
export const labMarkerNameTaken = (error: unknown): boolean =>
  error instanceof ApiError && error.statusCode === 409;

/** Renames one of the user's own markers. */
export function useRenameLabMarker() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      renameLabMarker(id, name),
    onSuccess: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to rename lab marker: ${err.message}`, 'ERROR');
    },
  });
}

/** Names a built-in marker; `name` null goes back to its catalog name. */
export function useRenameBuiltinLabMarker() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      key,
      name,
    }: {
      key: string;
      name: string | null;
    }): Promise<void> => {
      if (name === null) await deleteLabMarkerName(key);
      else await setLabMarkerName(key, name);
    },
    onSuccess: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to rename built-in lab marker: ${err.message}`, 'ERROR');
    },
  });
}

/** Moves one result to another marker. */
export function useMoveLabResult() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to }: { id: string; to: LabMarkerRef }) =>
      moveLabResult(id, to),
    onSuccess: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to move lab result: ${err.message}`, 'ERROR');
    },
  });
}

/** Previews (`dry_run`) or runs a merge of markers. */
export function useMergeLabMarkers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MergeLabMarkersBody) => mergeLabMarkers(body),
    // A failed merge may still have moved results, so a real merge refreshes
    // the lab data whichever way it ends.
    onSettled: (_data, _error, body) => {
      if (!body.dry_run) invalidateLabCaches(queryClient);
    },
    onError: (err: Error) => {
      addLog(`Failed to merge lab markers: ${err.message}`, 'ERROR');
    },
  });
}

export function useSaveLabResult() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: SaveLabResultInput) => {
      const { target } = input;
      const base = {
        entry_date: input.date,
        value_numeric: input.value,
        unit: input.unit,
        ref_range_low: input.ref_range_low,
        ref_range_high: input.ref_range_high,
        notes: input.notes?.trim() || undefined,
        // Left out when not recorded, so an older server sees the same body.
        ...(input.fasting != null ? { fasting: input.fasting } : {}),
      };
      if ('markerKey' in target) {
        return createLabResult({ ...base, marker_key: target.markerKey });
      }
      if ('markerId' in target) {
        return createLabResult({ ...base, custom_marker_id: target.markerId });
      }
      // The server finds or creates the marker with the result in one
      // transaction, so a failed save leaves no empty marker behind and a
      // retry simply sends the same request again.
      return createLabResultForNewMarker(base, target.newMarkerName);
    },
    onSuccess: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to save lab result: ${err.message}`, 'ERROR');
    },
  });
}

export function useDeleteLabResult() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (resultId: string) => deleteLabResult(resultId),
    onSuccess: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to delete lab result: ${err.message}`, 'ERROR');
    },
  });
}

/** Deletes every imported report with its results; results typed by hand stay. */
export function useDeleteLabImports() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteLabImports,
    onSettled: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to delete imported lab results: ${err.message}`, 'ERROR');
    },
  });
}

/**
 * Deletes a marker with all of its results: one of the user's own markers is
 * removed outright, a built-in one loses its results (it has no row of its own).
 */
export function useDeleteLabMarker() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (marker: LabMarkerQuery) => {
      if ('markerKey' in marker) {
        await deleteBuiltinMarkerResults(marker.markerKey);
      } else {
        await deleteLabMarker(marker.markerId);
      }
    },
    onSettled: () => invalidateLabCaches(queryClient),
    onError: (err: Error) => {
      addLog(`Failed to delete lab marker: ${err.message}`, 'ERROR');
    },
  });
}
