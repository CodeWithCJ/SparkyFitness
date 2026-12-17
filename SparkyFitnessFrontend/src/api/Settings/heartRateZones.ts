import { apiCall } from '@/api/api';
import type {
  GarminHeartRateZonesResponse,
  HeartRateZonesResponse,
  UpdateHeartRateZonesBody,
} from '@workspace/shared';

export const getHeartRateZones = async (): Promise<HeartRateZonesResponse> =>
  apiCall('/v2/heart-rate-zones', { method: 'GET' });

export const updateHeartRateZones = async (
  body: UpdateHeartRateZonesBody
): Promise<HeartRateZonesResponse> =>
  apiCall('/v2/heart-rate-zones', {
    method: 'PUT',
    body: JSON.stringify(body),
  });

/** The zones set on the linked Garmin account. Nothing is saved by reading them. */
export const getGarminHeartRateZones =
  async (): Promise<GarminHeartRateZonesResponse> =>
    apiCall('/v2/heart-rate-zones/garmin', { method: 'GET' });
