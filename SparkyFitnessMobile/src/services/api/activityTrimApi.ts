import {
  activityTrimStateResponseSchema,
  type ActivityTrimState,
  type TrimActivityRequest,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const SERVICE = 'Activity Trim API';
const endpoint = (entryId: string) =>
  `/api/v2/exercise-entries/${encodeURIComponent(entryId)}/trim`;

export const fetchTrimState = async (
  entryId: string
): Promise<ActivityTrimState> =>
  activityTrimStateResponseSchema.parse(
    await apiFetch<unknown>({
      endpoint: endpoint(entryId),
      serviceName: SERVICE,
      operation: 'fetch trim state',
    })
  );

export const trimActivity = (
  entryId: string,
  body: TrimActivityRequest
): Promise<void> =>
  apiFetch<void>({
    endpoint: endpoint(entryId),
    method: 'POST',
    body,
    serviceName: SERVICE,
    operation: 'trim activity',
  });

export const undoTrim = (entryId: string): Promise<void> =>
  apiFetch<void>({
    endpoint: endpoint(entryId),
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'undo trim',
  });
