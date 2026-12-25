import { apiCall } from '@/api/api';
import {
  yearInReviewResponseSchema,
  type YearInReviewResponse,
} from '@workspace/shared';

export const getYearInReview = async (
  year: number
): Promise<YearInReviewResponse> => {
  const response = await apiCall('/v2/reports/year-in-review', {
    method: 'GET',
    params: { year },
    // The dialog shows its own error with a retry.
    suppressErrorToast: true,
  });
  return yearInReviewResponseSchema.parse(response);
};
