import {
  activityTrimStateResponseSchema,
  type ActivityTrimState,
  type TrimActivityRequest,
} from '@workspace/shared';
import { apiCall } from '../api';

const path = (entryId: string) => `/v2/exercise-entries/${entryId}/trim`;

/** Null for an activity the viewer cannot trim (the server answers 404). */
export const getTrimState = async (
  entryId: string
): Promise<ActivityTrimState | null> => {
  const body = await apiCall(path(entryId), {
    method: 'GET',
    suppress404Toast: true,
  });
  return body === null || body === undefined
    ? null
    : activityTrimStateResponseSchema.parse(body);
};

export const trimActivity = (
  entryId: string,
  body: TrimActivityRequest
): Promise<void> => apiCall(path(entryId), { method: 'POST', body });

export const undoTrim = (entryId: string): Promise<void> =>
  apiCall(path(entryId), { method: 'DELETE' });
