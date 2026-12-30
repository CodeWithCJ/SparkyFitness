import {
  activityTrimStateResponseSchema,
  type ActivityTrimState,
  type TrimActivityRequest,
} from '@workspace/shared';
import { apiCall } from '../api';

const path = (entryId: string) => `/v2/exercise-entries/${entryId}/trim`;

export const getTrimState = async (
  entryId: string
): Promise<ActivityTrimState> =>
  activityTrimStateResponseSchema.parse(
    await apiCall(path(entryId), { method: 'GET' })
  );

export const trimActivity = (
  entryId: string,
  body: TrimActivityRequest
): Promise<void> => apiCall(path(entryId), { method: 'POST', body });

export const undoTrim = (entryId: string): Promise<void> =>
  apiCall(path(entryId), { method: 'DELETE' });
