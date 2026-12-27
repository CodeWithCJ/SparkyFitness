import {
  yearInReviewResponseSchema,
  type YearInReviewResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

export const fetchYearInReview = async (
  year: number
): Promise<YearInReviewResponse> =>
  yearInReviewResponseSchema.parse(
    await apiFetch<unknown>({
      endpoint: `/api/v2/reports/year-in-review?year=${year}`,
      serviceName: 'Year in Review API',
      operation: 'fetch year',
    })
  );
