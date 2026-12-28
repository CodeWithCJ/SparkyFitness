import i18n from 'i18next';
import type {
  McpServerOptions,
  McpServerToolsRequest,
  McpServerToolsResponse,
} from '@workspace/shared';
import { ExternalDataProvider } from '@/pages/Settings/ExternalProviderSettings';
import { apiCall, HttpApiError } from '@/api/api';
import { DataProvider } from '@/types/settings';
import {
  ExternalProviderTypes,
  isGarminProviderType,
  type CorosSyncResult,
  type GarminManualSyncResponse,
} from '@workspace/shared';
import { postManualSync } from '@/api/manualSyncRequest';

export const getExternalDataProviders = async (): Promise<DataProvider[]> => {
  return apiCall('/external-providers', {
    method: 'GET',
  });
};

export const getExternalProviderTypes = async (): Promise<
  ExternalProviderTypes[]
> => {
  return apiCall('/external-providers/types', {
    method: 'GET',
  });
};

export interface CreateExternalProviderPayload {
  user_id: string;
  provider_name: string;
  provider_type: string;
  app_id?: string | null;
  app_key?: string | null;
  is_active: boolean;
  base_url?: string | null;
  sync_frequency?: string | null;
}

export interface ExternalProviderResponse {
  id: string;
  provider_type: string;
  is_active: boolean;
}

export const createExternalProvider = async (
  payload: CreateExternalProviderPayload
): Promise<ExternalProviderResponse> => {
  return apiCall('/external-providers', {
    method: 'POST',
    body: JSON.stringify({
      user_id: payload.user_id,
      provider_name: payload.provider_name,
      provider_type: payload.provider_type,
      app_id: [
        'mealie',
        'tandoor',
        'free-exercise-db',
        'wger',
        'usda',
        'norish',
        'valhalla',
        'open_meteo',
        'zeppbridge',
      ].includes(payload.provider_type)
        ? null
        : payload.app_id || null,
      app_key: payload.app_key || null,
      is_active: payload.is_active,
      base_url: [
        'mealie',
        'tandoor',
        'free-exercise-db',
        'yazio',
        'norish',
        'valhalla',
        'open_meteo',
        'openfoodfacts',
        'coros_mcp',
        'zeppbridge',
        'dexcom',
      ].includes(payload.provider_type)
        ? payload.base_url || null
        : null,
      sync_frequency: [
        'withings',
        'garmin',
        'garmin_personal',
        'fitbit',
        'oura',
        'huawei',
        'dexcom',
        'googlehealth',
        'strava',
        'polar',
        'coros_mcp',
        'hevy',
      ].includes(payload.provider_type)
        ? payload.sync_frequency
        : null,
    }),
  });
};

export const handleConnectWithings = async () => {
  try {
    const response = await apiCall(`/withings/authorize`, {
      method: 'GET',
    });
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Withings authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Withings:', error);
    throw error;
  }
};

export const handleDisconnectWithings = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Withings? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/withings/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Withings:', error);
    throw error;
  }
};

/**
 * Per-sync troubleshooting options. Only sent when an admin has enabled the
 * mock-data capability; the server ignores them otherwise.
 */
export interface SyncMockOptions {
  saveMockData?: boolean;
  dataSource?: string;
}

export const handleManualSync = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    await postManualSync('withings', undefined, { startDate, endDate, mock });
  } catch (error: unknown) {
    console.error('Error initiating manual sync:', error);
    throw error;
  }
};

export const handleDisconnectGarmin = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Garmin? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    // Call the Garmin unlink endpoint
    await apiCall(`/integrations/garmin/unlink`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Garmin:', error);
    throw error;
  }
};

/**
 * A manual Garmin sync answers 200 even when phases failed; `failedPhases`
 * names them and `serviceUnreachable` says the Garmin microservice was down.
 */
export type { GarminManualSyncResponse };

export const handleManualSyncGarmin = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
): Promise<GarminManualSyncResponse> => {
  try {
    // Call the simplified sync endpoint.
    return await postManualSync<GarminManualSyncResponse>('garmin', undefined, {
      startDate,
      endDate,
      mock,
    });
  } catch (error: unknown) {
    console.error('Error initiating manual Garmin sync:', error);
    throw error;
  }
};

export const handleConnectFitbit = async () => {
  try {
    const response = await apiCall(`/integrations/fitbit/authorize`, {
      method: 'GET',
    });
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Fitbit authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Fitbit:', error);
    throw error;
  }
};

export const handleDisconnectFitbit = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Fitbit? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/fitbit/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Fitbit:', error);
    throw error;
  }
};

export const handleManualSyncFitbit = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    await postManualSync('fitbit', undefined, { startDate, endDate, mock });
  } catch (error: unknown) {
    console.error('Error initiating manual Fitbit sync:', error);
    throw error;
  }
};

export const handleConnectOura = async () => {
  try {
    const redirectUri = `${window.location.origin}/oura/callback`;
    const response = await apiCall(
      `/integrations/oura/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`,
      {
        method: 'GET',
      }
    );
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Oura authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Oura:', error);
    throw error;
  }
};

export const handleDisconnectOura = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Oura? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/oura/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Oura:', error);
    throw error;
  }
};

export const handleManualSyncOura = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    await postManualSync('oura', undefined, { startDate, endDate, mock });
  } catch (error: unknown) {
    console.error('Error initiating manual Oura sync:', error);
    throw error;
  }
};

export const handleConnectHuawei = async () => {
  try {
    const redirectUri = `${window.location.origin}/huawei/callback`;
    const response = await apiCall(
      `/integrations/huawei/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`,
      {
        method: 'GET',
      }
    );
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Huawei authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Huawei:', error);
    throw error;
  }
};

export const handleDisconnectHuawei = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Huawei Health? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/huawei/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Huawei:', error);
    throw error;
  }
};

export const handleManualSyncHuawei = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    await postManualSync('huawei', undefined, { startDate, endDate, mock });
  } catch (error: unknown) {
    console.error('Error initiating manual Huawei sync:', error);
    throw error;
  }
};

export const handleConnectDexcom = async () => {
  try {
    const redirectUri = `${window.location.origin}/dexcom/callback`;
    const response = await apiCall(
      `/integrations/dexcom/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`,
      {
        method: 'GET',
      }
    );
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Dexcom authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Dexcom:', error);
    throw error;
  }
};

export const handleDisconnectDexcom = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Dexcom? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/dexcom/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Dexcom:', error);
    throw error;
  }
};

export const handleManualSyncDexcom = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    await postManualSync('dexcom', undefined, { startDate, endDate, mock });
  } catch (error: unknown) {
    console.error('Error initiating manual Dexcom sync:', error);
    throw error;
  }
};

export const handleConnectPolar = async (providerId: string) => {
  try {
    const response = await apiCall(`/integrations/polar/authorize`, {
      method: 'GET',
      params: { providerId },
    });
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Polar authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Polar:', error);
    throw error;
  }
};

export const handleDisconnectPolar = async (providerId: string) => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Polar? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/polar/disconnect`, {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Polar:', error);
    throw error;
  }
};

export const handleManualSyncPolar = async (
  providerId: string,
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
): Promise<{ warnings?: string[] }> => {
  try {
    return await postManualSync<{ warnings?: string[] }>('polar', providerId, {
      startDate,
      endDate,
      mock,
    });
  } catch (error: unknown) {
    console.error('Error initiating manual Polar sync:', error);
    throw error;
  }
};

export const handleConnectCoros = async (providerId?: string) => {
  try {
    const response = await apiCall<{ authUrl: string }>(
      `/integrations/coros/authorize`,
      {
        method: 'GET',
        params: providerId ? { providerId } : undefined,
      }
    );
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get COROS authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to COROS:', error);
    throw error;
  }
};

export const handleDisconnectCoros = async (providerId?: string) => {
  if (
    !confirm(
      'Are you sure you want to disconnect from COROS? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/coros/disconnect`, {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from COROS:', error);
    throw error;
  }
};

export const handleManualSyncCoros = async (options: {
  providerId?: string;
  startDate?: string;
  endDate?: string;
  mock?: SyncMockOptions;
}): Promise<CorosSyncResult> => {
  try {
    return await postManualSync<CorosSyncResult>(
      'coros_mcp',
      options.providerId,
      {
        startDate: options.startDate,
        endDate: options.endDate,
        mock: options.mock,
      }
    );
  } catch (error: unknown) {
    console.error('Error initiating manual COROS sync:', error);
    throw error;
  }
};

export const fetchCorosStatus = async (providerId?: string) => {
  try {
    return await apiCall<{
      connected: boolean;
      isActive: boolean;
      lastSyncAt: string | null;
      tokenExpiresAt: string | null;
      externalUserId: string | null;
    }>(`/integrations/coros/status`, {
      method: 'GET',
      params: providerId ? { providerId } : undefined,
    });
  } catch (error: unknown) {
    console.error('Error fetching COROS status:', error);
    throw error;
  }
};

export const handleConnectStrava = async () => {
  try {
    const response = await apiCall(`/integrations/strava/authorize`, {
      method: 'GET',
    });
    if (response && response.url) {
      window.location.href = response.url;
    } else {
      throw new Error('Failed to get Strava authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Strava:', error);
    throw error;
  }
};

export const handleDisconnectStrava = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Strava? This will revoke access.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/strava/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Strava:', error);
    throw error;
  }
};

export const handleManualSyncStrava = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    await postManualSync('strava', undefined, { startDate, endDate, mock });
  } catch (error: unknown) {
    console.error('Error initiating manual Strava sync:', error);
    throw error;
  }
};

export const handleConnectGoogleHealth = async () => {
  try {
    const response = await apiCall(`/integrations/googlehealth/authorize`, {
      method: 'GET',
    });
    if (response && response.authUrl) {
      window.location.href = response.authUrl;
    } else {
      throw new Error('Failed to get Google Health authorization URL.');
    }
  } catch (error: unknown) {
    console.error('Error connecting to Google Health:', error);
    throw error;
  }
};

export const handleDisconnectGoogleHealth = async () => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Google Health? This will revoke access and delete all associated tokens.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/googlehealth/disconnect`, {
      method: 'POST',
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Google Health:', error);
    throw error;
  }
};

const fetchGoogleHealthLastSyncAt = async (): Promise<string | null> => {
  const status: { lastSyncAt: string | null } = await apiCall(
    '/integrations/googlehealth/status'
  );
  return status.lastSyncAt;
};

export const GOOGLE_HEALTH_SYNC_POLL_MS = 5000;
export const GOOGLE_HEALTH_SYNC_TIMEOUT_MS = 3 * 60 * 1000;

// The server answers 202 before the sync runs, because a full sync outlasts
// common reverse-proxy timeouts. last_sync_at only moves when a sync succeeds,
// so the call resolves once it changes. A default sync finishes well within
// the limit; a long date range may outlast it, so the timeout message does not
// claim the sync failed.
export const handleManualSyncGoogleHealth = async (
  startDate?: string,
  endDate?: string,
  mock?: SyncMockOptions
) => {
  try {
    const lastSyncBefore = await fetchGoogleHealthLastSyncAt();
    await postManualSync('googlehealth', undefined, {
      startDate,
      endDate,
      mock,
    });
    const deadline = Date.now() + GOOGLE_HEALTH_SYNC_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) =>
        setTimeout(resolve, GOOGLE_HEALTH_SYNC_POLL_MS)
      );
      let lastSyncNow: string | null;
      try {
        lastSyncNow = await fetchGoogleHealthLastSyncAt();
      } catch (error: unknown) {
        // A lost session will not come back by waiting; anything else may be
        // a blip while the server-side sync carries on.
        if (
          error instanceof HttpApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          throw error;
        }
        continue;
      }
      if (lastSyncNow !== lastSyncBefore) {
        return;
      }
    }
    throw new Error(
      'It may still be running, or it failed on the server. Check back in a few minutes.'
    );
  } catch (error: unknown) {
    console.error('Error initiating manual Google Health sync:', error);
    throw error;
  }
};

const fetchBaseProviders = async (): Promise<ExternalDataProvider[]> => {
  return apiCall('/external-providers', {
    method: 'GET',
    suppress404Toast: true,
  });
};

export interface GarminStatusResponse {
  isLinked: boolean;
  /** When the provider row last changed; use lastSyncAt for the last sync. */
  lastUpdated: string;
  /** Last completed sync; null if the account never synced. */
  lastSyncAt?: string | null;
  tokenExpiresAt: string;
  /** Whether the Garmin microservice answered; only sent while linked. */
  serviceReachable?: boolean;
  /** `garmin` (sign-in) or `garmin_personal` (Personal API key). */
  providerType?: string;
  /** Garmin refused the stored Personal API key; a new one is needed. */
  keyRefused?: boolean;
}

export const fetchGarminStatus = async (): Promise<GarminStatusResponse> => {
  return apiCall('/integrations/garmin/status');
};

export interface OAuthStatusResponse {
  lastSyncAt: string;
  tokenExpiresAt: string;
}

const fetchWithingsStatus = async (
  providerId: string
): Promise<OAuthStatusResponse> => {
  return apiCall('/withings/status', {
    method: 'GET',
    params: { providerId },
  });
};

const fetchFitbitStatus = async (): Promise<OAuthStatusResponse> => {
  return apiCall('/integrations/fitbit/status');
};

const fetchOuraStatus = async (): Promise<OAuthStatusResponse> => {
  return apiCall('/integrations/oura/status');
};

const fetchHuaweiStatus = async (): Promise<OAuthStatusResponse> => {
  return apiCall('/integrations/huawei/status');
};

const fetchDexcomStatus = async (): Promise<OAuthStatusResponse> => {
  return apiCall('/integrations/dexcom/status');
};

const fetchPolarStatus = async (
  providerId: string
): Promise<OAuthStatusResponse> => {
  return apiCall('/integrations/polar/status', {
    method: 'GET',
    params: { providerId },
  });
};

export interface HevyStatusResponse {
  connected: boolean;
  lastSyncAt: string;
}

const fetchHevyStatus = async (): Promise<HevyStatusResponse> => {
  return apiCall('/integrations/hevy/status');
};

export interface LiftosaurStatusResponse {
  connected: boolean;
  lastSyncAt: string | null;
}

export const fetchLiftosaurStatus = async (
  providerId?: string
): Promise<LiftosaurStatusResponse> => {
  return apiCall(
    providerId
      ? `/integrations/liftosaur/status?providerId=${encodeURIComponent(providerId)}`
      : '/integrations/liftosaur/status'
  );
};

export const handleDisconnectLiftosaur = async (providerId?: string) => {
  if (
    !confirm(
      'Are you sure you want to disconnect from Liftosaur? This will deactivate the integration until you re-enable it.'
    )
  )
    return;

  try {
    await apiCall(`/integrations/liftosaur/disconnect`, {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Liftosaur:', error);
    throw error;
  }
};

const fetchIntervalsStatus = async (
  providerId: string
): Promise<{
  connected: boolean;
  lastSyncAt: string | null;
  pushNutrition: boolean;
  pushedDays: number;
  pushedSince: string | null;
}> => {
  return apiCall(
    `/integrations/intervals/status?providerId=${encodeURIComponent(providerId)}`
  );
};

export const handleDisconnectIntervals = async (providerId?: string) => {
  if (
    !confirm(
      i18n.t(
        'integrations.intervalsDisconnectConfirm',
        'Are you sure you want to disconnect from Intervals.icu? This will deactivate the integration until you re-enable it.'
      )
    )
  )
    return;

  try {
    await apiCall(`/integrations/intervals/disconnect`, {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    });
  } catch (error: unknown) {
    console.error('Error disconnecting from Intervals.icu:', error);
    throw error;
  }
};

const fetchZeppBridgeStatus = async (
  providerId: string
): Promise<{ connected: boolean; lastSyncAt: string | null }> => {
  return apiCall(
    `/integrations/zeppbridge/status?providerId=${encodeURIComponent(providerId)}`
  );
};

export const handleDisconnectZeppBridge = async (providerId?: string) => {
  if (
    !confirm(
      i18n.t(
        'integrations.zeppbridgeDisconnectConfirm',
        'Are you sure you want to disconnect ZeppBridge? This will deactivate the integration until you re-enable it. Data already imported is kept.'
      )
    )
  )
    return;

  // A failure rejects to the caller, which shows it; nothing to log here.
  await apiCall(`/integrations/zeppbridge/disconnect`, {
    method: 'POST',
    body: JSON.stringify({ providerId }),
  });
};

const fetchStravaStatus = async (): Promise<OAuthStatusResponse> => {
  return apiCall('/integrations/strava/status');
};

export const getEnrichedProviders = async (): Promise<
  ExternalDataProvider[]
> => {
  const baseProviders = await fetchBaseProviders();

  if (!baseProviders || baseProviders.length === 0) {
    return [];
  }

  const enrichedProviders = await Promise.all(
    baseProviders.map(async (provider: ExternalDataProvider) => {
      const enriched = { ...provider };

      try {
        switch (provider.provider_type) {
          case 'garmin':
          case 'garmin_personal': {
            const status = await fetchGarminStatus();
            enriched.garmin_connect_status = status.isLinked
              ? 'linked'
              : 'disconnected';
            enriched.garmin_last_status_check = status.lastSyncAt ?? null;
            enriched.garmin_service_reachable = status.serviceReachable ?? null;
            // A key connection trades its key for a new token by itself, so
            // the token's expiry is nothing the person has to act on.
            enriched.garmin_token_expires =
              provider.provider_type === 'garmin_personal'
                ? null
                : status.tokenExpiresAt;
            enriched.garmin_key_refused = status.keyRefused ?? false;
            enriched.has_token = status.isLinked;
            break;
          }
          case 'withings': {
            if (provider.has_token) {
              const status = await fetchWithingsStatus(provider.id);
              enriched.withings_last_sync_at = status.lastSyncAt;
              enriched.withings_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'fitbit': {
            if (provider.has_token) {
              const status = await fetchFitbitStatus();
              enriched.fitbit_last_sync_at = status.lastSyncAt;
              enriched.fitbit_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'oura': {
            if (provider.has_token) {
              const status = await fetchOuraStatus();
              enriched.oura_last_sync_at = status.lastSyncAt;
              enriched.oura_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'huawei': {
            if (provider.has_token) {
              const status = await fetchHuaweiStatus();
              enriched.huawei_last_sync_at = status.lastSyncAt;
              enriched.huawei_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'dexcom': {
            if (provider.has_token) {
              const status = await fetchDexcomStatus();
              enriched.dexcom_last_sync_at = status.lastSyncAt;
              enriched.dexcom_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'polar': {
            if (provider.has_token) {
              const status = await fetchPolarStatus(provider.id);
              enriched.polar_last_sync_at = status.lastSyncAt;
              enriched.polar_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'hevy': {
            const status = await fetchHevyStatus();
            enriched.hevy_connect_status = status.connected
              ? 'connected'
              : 'disconnected';
            enriched.hevy_last_sync_at = status.lastSyncAt;
            break;
          }
          case 'liftosaur': {
            const status = await fetchLiftosaurStatus(provider.id);
            enriched.liftosaur_connect_status = status.connected
              ? 'connected'
              : 'disconnected';
            enriched.liftosaur_last_sync_at = status.lastSyncAt;
            break;
          }
          case 'intervals': {
            const status = await fetchIntervalsStatus(provider.id);
            enriched.intervals_connect_status = status.connected
              ? 'connected'
              : 'disconnected';
            enriched.intervals_last_sync_at = status.lastSyncAt;
            enriched.intervals_push_nutrition = status.pushNutrition;
            enriched.intervals_pushed_days = status.pushedDays;
            enriched.intervals_pushed_since = status.pushedSince;
            break;
          }
          case 'zeppbridge': {
            const status = await fetchZeppBridgeStatus(provider.id);
            enriched.zeppbridge_connect_status = status.connected
              ? 'connected'
              : 'disconnected';
            enriched.zeppbridge_last_sync_at = status.lastSyncAt;
            break;
          }
          case 'strava': {
            if (provider.has_token) {
              const status = await fetchStravaStatus();
              enriched.strava_last_sync_at = status.lastSyncAt;
              enriched.strava_token_expires = status.tokenExpiresAt;
            }
            break;
          }
          case 'coros_mcp': {
            if (provider.has_token) {
              const status = await fetchCorosStatus(provider.id);
              enriched.coros_last_sync_at = status.lastSyncAt;
              enriched.coros_token_expires = status.tokenExpiresAt;
            }
            break;
          }
        }
      } catch (error) {
        console.error(
          '[getEnrichedProviders] Error enriching provider:',
          provider.provider_name,
          error
        );
        if (isGarminProviderType(provider.provider_type)) {
          enriched.garmin_connect_status = 'disconnected';
          enriched.garmin_last_status_check = null;
          enriched.garmin_service_reachable = null;
          enriched.garmin_token_expires = null;
          enriched.has_token = false;
        }
        if (provider.provider_type === 'hevy') {
          enriched.hevy_connect_status = 'disconnected';
        }
        if (provider.provider_type === 'liftosaur') {
          enriched.liftosaur_connect_status = 'disconnected';
        }
        if (provider.provider_type === 'intervals') {
          enriched.intervals_connect_status = 'disconnected';
        }
        if (provider.provider_type === 'zeppbridge') {
          enriched.zeppbridge_connect_status = 'disconnected';
        }
      }

      return enriched;
    })
  );

  return enrichedProviders;
};

export const updateExternalProvider = async (
  providerId: string,
  providerData: Partial<ExternalDataProvider>
): Promise<ExternalDataProvider> => {
  return apiCall(`/external-providers/${providerId}`, {
    method: 'PUT',
    body: JSON.stringify(providerData),
  });
};

export const toggleProviderActiveStatus = async (
  providerId: string,
  isActive: boolean
): Promise<ExternalDataProvider> => {
  return apiCall(`/external-providers/${providerId}`, {
    method: 'PUT',
    body: JSON.stringify({ is_active: isActive }),
  });
};

export const deleteExternalProvider = async (
  providerId: string
): Promise<void> => {
  return apiCall(`/external-providers/${providerId}`, {
    method: 'DELETE',
  });
};

export interface CreateGlobalProviderPayload {
  provider_name: string;
  provider_type: string;
  app_id?: string | null;
  app_key?: string | null;
  base_url?: string | null;
  is_active: boolean;
  provider_options?: McpServerOptions;
}

export const getGlobalExternalProviders = async (): Promise<
  ExternalDataProvider[]
> => {
  return apiCall('/admin/external-data-providers/global', {
    method: 'GET',
  });
};

export const createGlobalExternalProvider = async (
  payload: CreateGlobalProviderPayload
): Promise<ExternalProviderResponse> => {
  return apiCall('/admin/external-data-providers/global', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
};

export const updateGlobalExternalProvider = async (
  providerId: string,
  providerData: Partial<CreateGlobalProviderPayload>
): Promise<ExternalDataProvider> => {
  return apiCall(`/admin/external-data-providers/global/${providerId}`, {
    method: 'PUT',
    body: JSON.stringify(providerData),
  });
};

// The form shows why the tools could not be loaded, so no toast.
export const listMcpServerTools = async (
  request: McpServerToolsRequest
): Promise<McpServerToolsResponse> => {
  return apiCall('/admin/external-data-providers/mcp-server/tools', {
    method: 'POST',
    body: JSON.stringify(request),
    suppressErrorToast: true,
  });
};

export const deleteGlobalExternalProvider = async (
  providerId: string
): Promise<void> => {
  return apiCall(`/admin/external-data-providers/global/${providerId}`, {
    method: 'DELETE',
  });
};

export interface GarminMfaPayload {
  client_state: string | null;
  mfa_code: string;
}

export interface GarminMfaResponse {
  status: string;
  message?: string;
}

export const resumeGarminLogin = async (
  payload: GarminMfaPayload
): Promise<GarminMfaResponse> => {
  const result = await apiCall('/integrations/garmin/resume_login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (result.status !== 'success') {
    throw new Error(
      result.message || 'Failed to submit MFA code. Please try again.'
    );
  }

  return result;
};
