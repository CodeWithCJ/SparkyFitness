import { apiCall } from '@/api/api';

export interface GarminWeightPushStatus {
  pushWeight: boolean;
  pushedDays: number;
  pushedSince: string | null;
}

export const getGarminWeightPush = async (): Promise<GarminWeightPushStatus> =>
  apiCall('/integrations/garmin/weight-push', { method: 'GET' });

export const setGarminWeightPush = async (
  enabled: boolean
): Promise<{ pushWeight: boolean }> =>
  apiCall('/integrations/garmin/weight-push', {
    method: 'PUT',
    body: { enabled },
    suppressErrorToast: true,
  });

export const runGarminWeightPush = async (): Promise<{
  sent: number;
  alreadyOnGarmin: number;
}> =>
  apiCall('/integrations/garmin/weight-push/run', {
    method: 'POST',
    suppressErrorToast: true,
  });
