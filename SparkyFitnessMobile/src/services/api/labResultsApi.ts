import type {
  LabMarkerAliasResponse,
  LabMarkerResponse,
  LabResultResponse,
  MergeLabMarkersBody,
  MergeLabMarkersResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

/** Which marker a result belongs to: a built-in key or a custom marker id. */
export type LabMarkerQuery = { markerKey: string } | { markerId: string };

export interface NewLabMarkerPayload {
  name: string;
  unit: string;
  ref_range_low: number | null;
  ref_range_high: number | null;
}

export interface NewLabResultPayload {
  marker_key?: string;
  custom_marker_id?: string;
  /** One of the user's own markers by name, created with the result if new. */
  custom_marker_name?: string;
  entry_date: string;
  value_numeric: number;
  unit: string;
  ref_range_low: number | null;
  ref_range_high: number | null;
  notes?: string;
  /** Whether the sample was taken fasting; null when not recorded. */
  fasting?: boolean | null;
}

const SERVICE = 'Lab Results API';

export const fetchLabMarkers = (): Promise<LabMarkerResponse[]> =>
  apiFetch<LabMarkerResponse[]>({
    endpoint: '/api/v2/lab-results/markers',
    serviceName: SERVICE,
    operation: 'fetch lab markers',
  });

export const fetchLatestLabResults = (): Promise<LabResultResponse[]> =>
  apiFetch<LabResultResponse[]>({
    endpoint: '/api/v2/lab-results/latest',
    serviceName: SERVICE,
    operation: 'fetch latest lab results',
  });

/** Every result of one marker, newest first. */
export const fetchLabResults = (
  marker: LabMarkerQuery
): Promise<LabResultResponse[]> => {
  const filter =
    'markerKey' in marker
      ? `markerKey=${encodeURIComponent(marker.markerKey)}`
      : `markerId=${encodeURIComponent(marker.markerId)}`;
  return apiFetch<LabResultResponse[]>({
    endpoint: `/api/v2/lab-results/entries?${filter}&limit=1000`,
    serviceName: SERVICE,
    operation: 'fetch lab results',
  });
};

/** Only for servers older than `custom_marker_name` on `POST /entries`. */
export const createLabMarker = (
  body: NewLabMarkerPayload
): Promise<LabMarkerResponse> =>
  apiFetch<LabMarkerResponse>({
    endpoint: '/api/v2/lab-results/markers',
    serviceName: SERVICE,
    operation: 'create lab marker',
    method: 'POST',
    body,
  });

export const createLabResult = (
  body: NewLabResultPayload
): Promise<LabResultResponse> =>
  apiFetch<LabResultResponse>({
    endpoint: '/api/v2/lab-results/entries',
    serviceName: SERVICE,
    operation: 'create lab result',
    method: 'POST',
    body,
  });

export const deleteLabResult = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/lab-results/entries/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete lab result',
    method: 'DELETE',
  });

/**
 * Deletes one of the user's own markers and all of its results.
 * DELETE /api/v2/lab-results/markers/:id
 */
export const deleteLabMarker = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/lab-results/markers/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete lab marker',
    method: 'DELETE',
  });

/** Every result, newest first, for the by-date view. */
export const fetchAllLabResults = (): Promise<LabResultResponse[]> =>
  apiFetch<LabResultResponse[]>({
    endpoint: '/api/v2/lab-results/entries?limit=5000',
    serviceName: SERVICE,
    operation: 'fetch all lab results',
  });

/**
 * Renames one of the user's own markers. A name the user already has is a 409.
 * PUT /api/v2/lab-results/markers/:id
 */
export const renameLabMarker = (
  id: string,
  name: string
): Promise<LabMarkerResponse> =>
  apiFetch<LabMarkerResponse>({
    endpoint: `/api/v2/lab-results/markers/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'rename lab marker',
    method: 'PUT',
    body: { name },
  });

/**
 * Moves every result of the sources onto the target, or with `dry_run` only
 * reports what that would do.
 * POST /api/v2/lab-results/markers/merge
 */
export const mergeLabMarkers = (
  body: MergeLabMarkersBody
): Promise<MergeLabMarkersResponse> =>
  apiFetch<MergeLabMarkersResponse>({
    endpoint: '/api/v2/lab-results/markers/merge',
    serviceName: SERVICE,
    operation: 'merge lab markers',
    method: 'POST',
    body,
  });

/** The other names saved by merges; the import uses them to pick a marker. */
export const fetchLabMarkerAliases = (): Promise<LabMarkerAliasResponse[]> =>
  apiFetch<LabMarkerAliasResponse[]>({
    endpoint: '/api/v2/lab-results/markers/aliases',
    serviceName: SERVICE,
    operation: 'fetch lab marker aliases',
  });
