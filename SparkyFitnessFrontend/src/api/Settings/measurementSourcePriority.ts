import { apiCall } from '@/api/api';
import type {
  MeasurementSourcePriorityResponse,
  UpdateMeasurementSourcePriorityBody,
} from '@workspace/shared';

const ENDPOINT = '/user-preferences/measurement-source-priority';

export const getMeasurementSourcePriority =
  async (): Promise<MeasurementSourcePriorityResponse> =>
    apiCall(ENDPOINT, { method: 'GET' });

export const updateMeasurementSourcePriority = async (
  body: UpdateMeasurementSourcePriorityBody
): Promise<MeasurementSourcePriorityResponse> =>
  apiCall(ENDPOINT, { method: 'PUT', body });
