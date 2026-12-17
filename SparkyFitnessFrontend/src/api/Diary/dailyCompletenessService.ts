import { apiCall } from '@/api/api';
import type {
  CompletenessCategory,
  CompletenessStatus,
  DailyCompletenessCategoryState,
  DailyCompletenessResponse,
} from '@workspace/shared';

export const getDailyCompleteness = (
  startDate: string,
  endDate: string
): Promise<DailyCompletenessResponse> =>
  apiCall('/v2/daily-completeness', {
    params: { startDate, endDate },
  });

export const setDailyCompleteness = (input: {
  entryDate: string;
  category: CompletenessCategory;
  status: CompletenessStatus;
}): Promise<DailyCompletenessCategoryState> =>
  apiCall('/v2/daily-completeness', {
    method: 'PUT',
    body: input,
  });

export const clearDailyCompleteness = (input: {
  entryDate: string;
  category: CompletenessCategory;
}): Promise<{ cleared: boolean }> =>
  apiCall('/v2/daily-completeness', {
    method: 'DELETE',
    params: input,
  });
