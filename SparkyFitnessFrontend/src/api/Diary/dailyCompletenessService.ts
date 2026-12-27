import { apiCall } from '@/api/api';
import type {
  CompletenessCategory,
  CompletenessStatus,
  DailyCompletenessCategoryState,
  DailyCompletenessResponse,
} from '@workspace/shared';

export const getDailyCompleteness = (
  startDate: string,
  endDate: string,
  ownerUserId?: string
): Promise<DailyCompletenessResponse> =>
  apiCall('/v2/daily-completeness', {
    params: { startDate, endDate },
    headers: ownerUserId
      ? { 'x-on-behalf-of-user-id': ownerUserId }
      : undefined,
  });

export const setDailyCompleteness = (
  input: {
    entryDate: string;
    category: CompletenessCategory;
    status: CompletenessStatus;
  },
  ownerUserId?: string | null
): Promise<DailyCompletenessCategoryState> =>
  apiCall('/v2/daily-completeness', {
    method: 'PUT',
    body: input,
    headers: ownerUserId
      ? { 'x-on-behalf-of-user-id': ownerUserId }
      : undefined,
  });

export const clearDailyCompleteness = (
  input: {
    entryDate: string;
    category: CompletenessCategory;
  },
  ownerUserId?: string | null
): Promise<{ cleared: boolean }> =>
  apiCall('/v2/daily-completeness', {
    method: 'DELETE',
    params: input,
    headers: ownerUserId
      ? { 'x-on-behalf-of-user-id': ownerUserId }
      : undefined,
  });
