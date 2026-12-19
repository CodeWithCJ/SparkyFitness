import { apiCall } from '@/api/api';
import {
  adaptiveTdeeRangeResponseSchema,
  type AdaptiveTdeeRangeResponse,
} from '@workspace/shared';

/**
 * The adaptive TDEE estimate across a range, for the expenditure chart: one row per day
 * up to six months, one per week beyond. Nothing is stored; the server works each day
 * out from the logs and the calorie settings in force on it.
 */
export const getAdaptiveTdeeRange = async (
  startDate: string,
  endDate: string
): Promise<AdaptiveTdeeRangeResponse> => {
  const response = await apiCall('/adaptive-tdee/range', {
    method: 'GET',
    params: { startDate, endDate },
  });
  return adaptiveTdeeRangeResponseSchema.parse(response);
};
