import {
  insightsResponseSchema,
  type InsightsResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

/** What seems to go with better or worse sleep, HRV, mood and energy. */
export async function fetchInsights(): Promise<InsightsResponse> {
  const raw = await apiFetch<unknown>({
    endpoint: '/api/v2/reports/insights?platform=mobile',
    serviceName: 'insightsApi',
    operation: 'load what affects you',
  });
  return insightsResponseSchema.parse(raw);
}
