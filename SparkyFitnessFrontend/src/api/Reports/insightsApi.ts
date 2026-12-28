import { apiCall } from '@/api/api';
import {
  insightsResponseSchema,
  type InsightsResponse,
} from '@workspace/shared';

/** What seems to go with better or worse sleep, HRV, mood and energy. A failure is left to the caller, with no toast. */
export const getInsights = async (): Promise<InsightsResponse> => {
  const response = await apiCall('/v2/reports/insights', {
    method: 'GET',
    params: { platform: 'web' },
    suppressErrorToast: true,
  });
  return insightsResponseSchema.parse(response);
};
