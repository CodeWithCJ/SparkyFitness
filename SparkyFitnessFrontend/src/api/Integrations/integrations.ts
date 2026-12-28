import { apiCall } from '@/api/api';
import type { ZeppBridgeSyncResult } from '@workspace/shared';
import { postManualSync } from '@/api/manualSyncRequest';

interface IntegrationPayload {
  code: string;
  state: string | null;
  redirect_uri?: string;
}
export const linkFitbitAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/fitbit/callback', {
    method: 'POST',
    body: data,
  });
};
export const linkOuraAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/oura/callback', {
    method: 'POST',
    body: data,
  });
};
export const linkHuaweiAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/huawei/callback', {
    method: 'POST',
    body: data,
  });
};
export const linkDexcomAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/dexcom/callback', {
    method: 'POST',
    body: data,
    // DexcomCallback shows its own error, and none at all for a repeated callback.
    suppressErrorToast: true,
  });
};
export const linkWithingsAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/withings/callback', {
    method: 'POST',
    body: data,
  });
};
export const linkPolarFlowAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/polar/callback', {
    method: 'POST',
    body: data,
  });
};

export const linkCorosAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/coros/callback', {
    method: 'POST',
    body: data,
  });
};

export const linkStravaAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/strava/callback', {
    method: 'POST',
    body: data,
  });
};

export const linkGoogleHealthAccount = async (
  data: IntegrationPayload
): Promise<void> => {
  return apiCall('/integrations/googlehealth/callback', {
    method: 'POST',
    body: data,
  });
};

export const syncHevyData = async (
  fullSync: boolean = false,
  providerId?: string,
  startDate?: string,
  endDate?: string,
  mock?: { saveMockData?: boolean; dataSource?: string }
): Promise<void> => {
  await postManualSync('hevy', providerId, {
    fullSync,
    startDate,
    endDate,
    mock,
  });
};

export interface LiftosaurSyncResult {
  message?: string;
  workoutsImported?: number;
  measurementsImported?: number;
  processedCount?: number;
}

export const syncLiftosaurData = async (
  fullSync: boolean = false,
  providerId?: string,
  startDate?: string,
  endDate?: string
): Promise<LiftosaurSyncResult> => {
  return postManualSync<LiftosaurSyncResult>('liftosaur', providerId, {
    fullSync,
    startDate,
    endDate,
  });
};
export interface IntervalsSyncResult {
  activitiesImported: number;
  activitiesSkipped: number;
  activitiesFailed: number;
  wellnessDays: number;
}

export const syncIntervalsData = async (
  providerId?: string,
  startDate?: string,
  endDate?: string,
  mock?: { saveMockData?: boolean; dataSource?: string }
): Promise<IntervalsSyncResult> => {
  return postManualSync<IntervalsSyncResult>('intervals', providerId, {
    startDate,
    endDate,
    mock,
  });
};
export type { ZeppBridgeSyncResult };

export interface ZeppBridgeTestResult {
  success: boolean;
  version: string | null;
  recordsVersion: string | null;
}

export const syncZeppBridgeData = async (
  providerId?: string,
  startDate?: string,
  endDate?: string
): Promise<ZeppBridgeSyncResult> => {
  return postManualSync<ZeppBridgeSyncResult>('zeppbridge', providerId, {
    startDate,
    endDate,
  });
};

export const testZeppBridge = async (
  providerId?: string
): Promise<ZeppBridgeTestResult> => {
  return apiCall('/integrations/zeppbridge/test', {
    method: 'POST',
    body: JSON.stringify({ providerId }),
  });
};
export interface IntervalsRemoveResult {
  cleared: number;
  kept: number;
  failed: number;
  remaining: number;
}

export const setIntervalsNutritionPush = async (
  enabled: boolean
): Promise<{ pushNutrition: boolean }> => {
  return apiCall('/integrations/intervals/nutrition-push', {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  });
};

export const removeIntervalsPushedData = async (
  providerId?: string
): Promise<IntervalsRemoveResult> => {
  return apiCall('/integrations/intervals/nutrition-push/remove', {
    method: 'POST',
    body: JSON.stringify({ providerId }),
  });
};

export interface GarminLoginPayload {
  email: string;
  password: string;
}
interface GarminProviderData {
  id: string;
  provider_type: string;
}

interface GarminLoginResponse {
  status: string;
  provider?: GarminProviderData;
  client_state?: string;
  error?: string;
  id: string;
}

export const loginGarmin = async (
  payload: GarminLoginPayload
): Promise<GarminLoginResponse> => {
  return apiCall('/integrations/garmin/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
};

/**
 * Connects Garmin with a Personal API key (Garmin Connect, Settings, Personal
 * API Token). The server checks the key with Garmin before saving it, and it
 * replaces a sign-in connection.
 */
export const connectGarminPersonalApi = async (
  apiKey: string
): Promise<GarminLoginResponse> => {
  return apiCall('/integrations/garmin/personal/connect', {
    method: 'POST',
    body: JSON.stringify({ api_key: apiKey }),
  });
};

export type PushRunWorkoutResult =
  | { status: 'no_workout' }
  | {
      status: 'pushed';
      workoutId: number | string;
      date: string;
      name: string;
      steps: number;
    };

/** Sends the run program's next workout to Garmin Connect, scheduled on `date`. */
export const pushRunWorkoutToGarmin = (
  date?: string,
  indoor = false
): Promise<PushRunWorkoutResult> =>
  apiCall('/integrations/garmin/push-run-workout', {
    method: 'POST',
    body: JSON.stringify({
      ...(date ? { date } : {}),
      ...(indoor ? { indoor } : {}),
    }),
  });

export type PushRunWeekResult =
  | { status: 'no_workout' }
  | {
      status: 'pushed';
      workouts: {
        date: string;
        name: string;
        workoutId: number | string;
        replaced: boolean;
      }[];
    };

/**
 * Sends the program's workouts to Garmin Connect: the coming week, or with
 * `scope: 'program'` every workout the program has left.
 */
export const pushRunWeekToGarmin = (
  indoor = false,
  scope: 'week' | 'program' = 'week'
): Promise<PushRunWeekResult> =>
  apiCall('/integrations/garmin/push-run-week', {
    method: 'POST',
    body: JSON.stringify({
      ...(indoor ? { indoor } : {}),
      ...(scope === 'program' ? { scope } : {}),
    }),
  });

export interface PushStrengthWorkoutResult {
  status: 'pushed';
  workoutId: number | string;
  date: string;
  name: string;
  exercises: number;
  /** Exercises Garmin's catalog had no name for; they go up as generic steps. */
  unmatched: string[];
}

/** Sends a saved strength workout to Garmin Connect, scheduled on `date`. */
export const pushStrengthWorkoutToGarmin = (
  presetId: string | number,
  date?: string
): Promise<PushStrengthWorkoutResult> =>
  apiCall('/integrations/garmin/push-strength-workout', {
    method: 'POST',
    body: JSON.stringify({
      preset_id: String(presetId),
      ...(date ? { date } : {}),
    }),
  });

export type PushStrengthPlanResult =
  | { status: 'no_workout' }
  | {
      status: 'pushed';
      from: string;
      to: string;
      workouts: {
        name: string;
        workoutId: number | string;
        days: number;
        replaced: boolean;
        unmatched: string[];
      }[];
      skipped: string[];
    };

/**
 * Sends a weekly workout plan to Garmin Connect, scheduled on its weekdays for
 * the next few weeks (the weekly plans active today when no plan is given).
 */
export const pushStrengthPlanToGarmin = (
  planId?: string | number,
  weeks?: number
): Promise<PushStrengthPlanResult> =>
  apiCall('/integrations/garmin/push-strength-plan', {
    method: 'POST',
    body: JSON.stringify({
      ...(planId !== undefined ? { plan_id: String(planId) } : {}),
      ...(weeks ? { weeks } : {}),
    }),
  });
