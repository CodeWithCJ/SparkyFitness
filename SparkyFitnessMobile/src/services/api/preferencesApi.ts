import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { accountGeneration } from '../../offline/accountGeneration';
import { getOfflineDb } from '../../offline/db';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { apiFetch } from './apiClient';
import type { ServerConfig } from '../storage';
import { UserPreferences } from '../../types/preferences';
import type { ServerConfig } from '../storage';
import { isValidTimeZone } from '@workspace/shared';
import { addLog } from '../LogService';

/** Mirrors the server's nutrient display preference record shape. */
export interface NutrientDisplayPreference {
  view_group: string;
  platform: string;
  visible_nutrients: string[];
}

/**
 * Fetches all nutrient display preferences for the current user.
 * GET /api/preferences/nutrient-display
 */
export const fetchNutrientDisplayPreferences = (): Promise<
  NutrientDisplayPreference[]
> =>
  apiFetch<NutrientDisplayPreference[]>({
    endpoint: '/api/preferences/nutrient-display',
    serviceName: 'Preferences API',
    operation: 'fetch nutrient display preferences',
  });

/**
 * Updates the visible nutrients for a single view group / platform.
 * PUT /api/preferences/nutrient-display/:viewGroup/:platform — full-array
 * upsert (the server replaces the row's list rather than merging).
 */
export const updateNutrientDisplayPreference = (
  viewGroup: string,
  platform: string,
  visibleNutrients: string[]
): Promise<NutrientDisplayPreference> =>
  apiFetch<NutrientDisplayPreference>({
    endpoint: `/api/preferences/nutrient-display/${viewGroup}/${platform}`,
    serviceName: 'Preferences API',
    operation: 'update nutrient display preference',
    method: 'PUT',
    body: { visible_nutrients: visibleNutrients },
  });

/**
 * Resets a view group / platform to the server default.
 * DELETE /api/preferences/nutrient-display/:viewGroup/:platform
 */
export const resetNutrientDisplayPreference = (
  viewGroup: string,
  platform: string
): Promise<NutrientDisplayPreference> =>
  apiFetch<NutrientDisplayPreference>({
    endpoint: `/api/preferences/nutrient-display/${viewGroup}/${platform}`,
    serviceName: 'Preferences API',
    operation: 'reset nutrient display preference',
    method: 'DELETE',
  });

interface EnsureTimezoneBootstrappedOptions {
  throwOnFailure?: boolean;
}

interface TimezoneBootstrapResult {
  timezone?: string;
  error?: Error;
}

let timezoneBootstrapPromise: Promise<TimezoneBootstrapResult> | null = null;

/**
 * Fetches user preferences.
 */
const requestPreferences = (): Promise<UserPreferences> =>
  apiFetch<UserPreferences>({
    endpoint: '/api/user-preferences',
    serviceName: 'Preferences API',
    operation: 'fetch preferences',
  });

export const fetchPreferences = async (): Promise<UserPreferences> =>
  withOfflineFallback<UserPreferences>({
    fetch: requestPreferences,
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.preferences, [
        { key: SINGLE_DOCUMENT_KEY, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.preferences,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as UserPreferences) : null;
    },
  });

/**
 * Whether the account reads iPhone active calories from the Move ring. Read on each
 * sync so a change on another device applies. A failed fetch throws, so the calorie
 * read fails and is retried rather than sending the other figure; an older server
 * without the field reads as off.
 */
export const fetchMoveRingActiveCaloriesSetting = async (): Promise<boolean> =>
  // Straight from the server, never the phone's saved copy: a saved value
  // could be out of date and would send the wrong figure.
  (await requestPreferences()).use_move_ring_active_calories === true;

/**
 * Updates user preferences (partial — only provided fields are changed).
 * Uses PUT to update an existing row; omitted fields keep their current values
 * via server-side COALESCE. POST would be an upsert that resets omitted fields
 * to defaults on INSERT.
 */
/**
 * Keeps a preferences answer the server just gave as the phone's saved copy,
 * so an offline read right after a save does not bring back an older one.
 * Failures are ignored: the save itself succeeded.
 */
export const rememberPreferences = async (
  value: UserPreferences,
  serverConfigId: string | null,
  generation: number
): Promise<void> => {
  try {
    if (!serverConfigId || accountGeneration() !== generation) return;
    const db = await getOfflineDb();
    // The account can change while the file opens; checked again at the write.
    if (accountGeneration() !== generation) return;
    await putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.preferences, [
      { key: SINGLE_DOCUMENT_KEY, payload: value },
    ]);
  } catch {
    // Saving for later is a bonus.
  }
};

export const updatePreferences = async (
  data: Partial<UserPreferences>,
  serverConfig?: ServerConfig
): Promise<UserPreferences> => {
  return apiFetch<UserPreferences>({
    serverConfig,
    endpoint: '/api/user-preferences',
    serviceName: 'Preferences API',
    operation: 'update preferences',
    method: 'PUT',
    body: data,
    serverConfig,
  });
};

/**
 * Ensures the server has a timezone for this user by sending the current
 * device timezone to a server-side atomic bootstrap endpoint. The server
 * only fills timezone when it is currently NULL and otherwise returns the
 * existing explicit preference unchanged.
 */
export async function ensureTimezoneBootstrapped({
  throwOnFailure = false,
}: EnsureTimezoneBootstrappedOptions = {}): Promise<string | undefined> {
  if (timezoneBootstrapPromise) {
    const result = await timezoneBootstrapPromise;
    if (result.error) {
      if (throwOnFailure) throw result.error;
      return undefined;
    }
    return result.timezone;
  }

  timezoneBootstrapPromise = (async () => {
    const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!deviceTz || !isValidTimeZone(deviceTz)) {
      const error = new Error(
        `Device timezone invalid or unavailable: ${deviceTz}`
      );
      addLog(`[Preferences] ${error.message}`, 'WARNING');
      return { error };
    }

    try {
      const prefs = await apiFetch<UserPreferences>({
        endpoint: '/api/user-preferences/bootstrap-timezone',
        serviceName: 'Preferences API',
        operation: 'bootstrap timezone',
        method: 'POST',
        body: { timezone: deviceTz },
      });

      if (!prefs.timezone) {
        const error = new Error(
          'Server did not return a timezone after bootstrap'
        );
        addLog(`[Preferences] ${error.message}`, 'WARNING');
        return { error };
      }

      return { timezone: prefs.timezone };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      addLog(
        `[Preferences] Timezone bootstrap failed: ${error.message}`,
        'WARNING'
      );
      return { error };
    }
  })();

  try {
    const result = await timezoneBootstrapPromise;
    if (result.error) {
      if (throwOnFailure) throw result.error;
      return undefined;
    }
    return result.timezone;
  } finally {
    timezoneBootstrapPromise = null;
  }
}
