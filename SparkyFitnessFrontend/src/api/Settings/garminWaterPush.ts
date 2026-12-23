import { apiCall } from '@/api/api';

export interface GarminWaterPushStatus {
  pushWater: boolean;
  pushedDays: number;
  pushedSince: string | null;
}

export const getGarminWaterPush = async (): Promise<GarminWaterPushStatus> =>
  apiCall('/integrations/garmin/water-push', { method: 'GET' });

export const setGarminWaterPush = async (
  enabled: boolean
): Promise<{ pushWater: boolean }> =>
  apiCall('/integrations/garmin/water-push', {
    method: 'PUT',
    body: { enabled },
    suppressErrorToast: true,
  });

export const runGarminWaterPush = async (): Promise<{ sent: number }> =>
  apiCall('/integrations/garmin/water-push/run', {
    method: 'POST',
    suppressErrorToast: true,
  });
