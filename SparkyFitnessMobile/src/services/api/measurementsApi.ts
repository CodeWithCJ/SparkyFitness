import { getActiveServerConfig, type ServerConfig } from '../storage';
import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { readSavedSingle } from '../../offline/foodLibrary';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { ApiError } from './errors';
import { getTodayDate } from '../../utils/dateUtils';

import type {
  CheckInMeasurement,
  CheckInMeasurementRange,
  WaterIntake,
  WaterContainer,
  WaterIntakeResponse,
} from '../../types/measurements';
import type {
  CustomCategoryDeleteMode,
  CreateWaterContainerBody,
  UpdateWaterContainerBody,
  DrinkPresetCatalogEntry,
  WaterIntakeLogEntry,
} from '@workspace/shared';
import type {
  CustomCategory,
  CustomMeasurementEntry,
  CustomMeasurementRangeRow,
  LatestManualCustomEntry,
  SaveCustomCategoryPayload,
  UpdateCustomCategoryPayload,
  SaveCustomMeasurementPayload,
} from '../../types/customMeasurements';
import { reduceLatestManualEntries } from '../../utils/measurementHistory';
import { isManualSource } from '../../utils/customMeasurementsForm';

/**
 * Fetches measurements for a given date.
 *
 * The `/check-in/:date` endpoint carries forward the latest value per field
 * (intentional server behavior for the web editor). The mobile diary/editor
 * need exactly what was recorded on this day, so query the range endpoint for
 * a single day — a plain `WHERE entry_date = date` with no carry-forward.
 */
export const fetchMeasurements = async (
  date: string
): Promise<CheckInMeasurement> => {
  const rows = await fetchMeasurementsRange(date, date);
  return (rows?.[0] ?? {}) as CheckInMeasurement;
};

/**
 * Live server-backed water intake total read without offline cache fallback.
 * Used by direct-sync acknowledgement gates that must prove fresh server state
 * rather than an offline `dailySummary` fallback.
 */
export const fetchWaterIntakeLive = async (
  date: string,
  serverConfig?: ServerConfig
): Promise<WaterIntake> => {
  return apiFetch<WaterIntake>({
    endpoint: `/api/measurements/water-intake/${encodeURIComponent(date)}`,
    serviceName: 'Measurements API',
    operation: 'fetch water intake',
    serverConfig,
  });
};

/**
 * Fetches water intake for a given date.
 */
const fetchWaterIntake = async (date: string): Promise<WaterIntake> =>
  fetchWaterIntakeLive(date);

let lastPerRecordWaterSupport: boolean | null = null;

/**
 * Whether the active server accepts per-record water sync (upsert by
 * source_id). Older servers instead SET the day total per incoming record, so
 * sending individual drinks against one would leave the day at the last
 * drink's volume — callers fall back to a single day-aggregate record there.
 *
 * Feature detection, not a version check: the same server release that added
 * per-record ingestion also added the `manual_ml` breakdown to the day-totals
 * endpoint, so its presence identifies exactly the right deploy. On probe
 * failure the last successful answer is reused (the sync that needed it is
 * about to fail on the same network anyway); first-ever probe failures assume
 * support, matching current-release servers.
 */
export const serverSupportsPerRecordWater = async (): Promise<boolean> => {
  try {
    const totals = await fetchWaterIntake(getTodayDate());
    lastPerRecordWaterSupport =
      totals != null && typeof totals === 'object' && 'manual_ml' in totals;
  } catch {
    if (lastPerRecordWaterSupport === null) return true;
  }
  return lastPerRecordWaterSupport;
};

/**
 * Fetches available water containers.
 */
export const fetchWaterContainers = async (): Promise<WaterContainer[]> => {
  return withOfflineFallback<WaterContainer[]>({
    fetch: () =>
      apiFetch<WaterContainer[]>({
        endpoint: '/api/water-containers',
        serviceName: 'Measurements API',
        operation: 'fetch water containers',
      }),
    store: (db, serverConfigId, containers) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.waterContainers, [
        { key: SINGLE_DOCUMENT_KEY, payload: containers },
      ]),
    read: (db, serverConfigId) =>
      readSavedSingle<WaterContainer[]>(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.waterContainers
      ),
  });
};

/** Creates a water container, optionally linked to a food (#2115). */
export const createWaterContainer = async (
  body: CreateWaterContainerBody
): Promise<WaterContainer> => {
  return apiFetch<WaterContainer>({
    endpoint: '/api/water-containers',
    serviceName: 'Measurements API',
    operation: 'create water container',
    method: 'POST',
    body,
  });
};

/**
 * Updates a water container. An explicit `null` on a link field unlinks it;
 * an omitted field leaves it unchanged (see waterContainerRepository.ts on
 * the server for the same present-vs-omitted distinction).
 */
export const updateWaterContainer = async (
  id: number,
  body: UpdateWaterContainerBody
): Promise<WaterContainer> => {
  return apiFetch<WaterContainer>({
    endpoint: `/api/water-containers/${id}`,
    serviceName: 'Measurements API',
    operation: 'update water container',
    method: 'PUT',
    body,
  });
};

export const deleteWaterContainer = async (id: number): Promise<void> => {
  return apiFetch<void>({
    endpoint: `/api/water-containers/${id}`,
    serviceName: 'Measurements API',
    operation: 'delete water container',
    method: 'DELETE',
  });
};

export const setPrimaryWaterContainer = async (
  id: number
): Promise<WaterContainer> => {
  return apiFetch<WaterContainer>({
    endpoint: `/api/water-containers/${id}/set-primary`,
    serviceName: 'Measurements API',
    operation: 'set primary water container',
    method: 'PUT',
  });
};

export const reorderWaterContainers = async (
  containerIds: number[]
): Promise<void> => {
  return apiFetch<void>({
    endpoint: '/api/water-containers/reorder',
    serviceName: 'Measurements API',
    operation: 'reorder water containers',
    method: 'PUT',
    body: { container_ids: containerIds },
  });
};

export const fetchDrinkPresetCatalog = async (): Promise<
  DrinkPresetCatalogEntry[]
> => {
  return apiFetch<DrinkPresetCatalogEntry[]>({
    endpoint: '/api/water-containers/catalog',
    serviceName: 'Measurements API',
    operation: 'fetch drink preset catalog',
  });
};

/** Materializes a catalog preset into a per-user food + linked container. */
export const addDrinkPreset = async (
  catalogId: string
): Promise<WaterContainer> => {
  return apiFetch<WaterContainer>({
    endpoint: '/api/water-containers/presets',
    serviceName: 'Measurements API',
    operation: 'add drink preset',
    method: 'POST',
    body: { catalog_id: catalogId },
  });
};

/**
 * Fetches measurements for a date range.
 */
export const fetchMeasurementsRange = async (
  startDate: string,
  endDate: string
): Promise<CheckInMeasurementRange[]> => {
  return apiFetch<CheckInMeasurementRange[]>({
    endpoint: `/api/measurements/check-in-measurements-range/${startDate}/${endDate}`,
    serviceName: 'Measurements API',
    operation: 'fetch measurements range',
  });
};

export type WaterIntakeRangeEntry = {
  entry_date: string;
  water_ml: number;
};

/**
 * Fetches one water total per day that has logged water in the range. Days with no
 * intake are absent from the response, not returned as zero.
 */
export const fetchWaterIntakeRange = async (
  startDate: string,
  endDate: string
): Promise<WaterIntakeRangeEntry[]> => {
  return apiFetch<WaterIntakeRangeEntry[]>({
    endpoint: `/api/measurements/water-intake-range/${startDate}/${endDate}`,
    serviceName: 'Measurements API',
    operation: 'fetch water intake range',
  });
};

/**
 * Per-field carry-forward lookup: the newest recorded value on or before the
 * given day, one entry per standard field.
 *
 * The plain `/check-in/:date` endpoint carries forward too, but this one answers
 * `null` rather than `{}` when the user has no history at all, and it is not
 * shared with the read path the diary uses for a single day's real values.
 * `steps` and `bmr` are deliberately same-day only on the server.
 */
export const fetchLatestCheckInMeasurementsOnOrBefore = async (
  date: string
): Promise<CheckInMeasurement | null> => {
  const result = await apiFetch<CheckInMeasurement | null>({
    endpoint: `/api/measurements/check-in/latest-on-or-before-date?date=${encodeURIComponent(date)}`,
    serviceName: 'Measurements API',
    operation: 'fetch latest check-in measurements on or before date',
  });
  if (!result || Object.keys(result).length === 0) return null;
  return result;
};

/**
 * Page size for the legacy list fallback. The bulk endpoint needs no bound, so
 * this only applies to a server that predates it.
 *
 * A sync-heavy account accumulates one custom row per metric per day, so the
 * page has to be generous: every category whose newest eligible value falls
 * outside it comes back without a suggestion. It stays bounded, and the bulk
 * endpoint does not use it at all.
 */
const CUSTOM_ENTRY_HINT_FALLBACK_LIMIT = 2000;

/**
 * Latest manual value per custom category on or before the given day.
 *
 * The preferred path is one bulk request that resolves every category
 * server-side. A server that predates that endpoint cannot serve it, and the
 * failure mode is deceptive: `/custom-entries/:date` also matches this literal
 * path, accepts `latest-manual-on-or-before-date` as its date parameter, and
 * only fails once Postgres rejects the value — so the client sees a 500, not a
 * 404. Rather than surface that as "no history", fall back to the long-standing
 * list endpoint and narrow it here.
 *
 * The legacy endpoint cannot express this query: it accepts `limit` but no
 * offset and no date bound, and the per-category range endpoint does not return
 * `source`, so it cannot separate a manual value from a health-sync sample.
 * Paging is therefore impossible, so the fallback asks for one generous page and
 * returns whatever it proves. See the note on the reduction below for what a
 * truncated page can and cannot answer.
 *
 * Both consequences only affect servers without the bulk endpoint.
 */
export const fetchLatestManualCustomEntriesOnOrBefore = async (
  date: string
): Promise<LatestManualCustomEntry[]> => {
  try {
    return await apiFetch<LatestManualCustomEntry[]>({
      endpoint: `/api/measurements/custom-entries/latest-manual-on-or-before-date?date=${encodeURIComponent(date)}`,
      serviceName: 'Measurements API',
      operation: 'fetch latest manual custom entries on or before date',
    });
  } catch (error) {
    // Any HTTP failure from the bulk request means this server cannot serve it,
    // so the list fallback is worth one request. The exact status is not a
    // reliable signal: it depends on the server version, ranging from 404 (no
    // route), through the 500 a shadowing `/custom-entries/:date` produces when
    // it reads the literal path as a date, to a 400 if a newer server validates
    // that parameter. Pinning the set to 404/500 once silently disabled the
    // fallback on a server that answered 400.
    //
    // Two cases must not retry. A 401/403 is an auth answer, and `apiFetch`
    // already called `notifySessionExpired` for a 401, so retrying would notify
    // the user twice. A non-HTTP failure (network, timeout) would just spend a
    // second request on a connection that is already struggling.
    if (!(error instanceof ApiError)) throw error;
    if (error.statusCode === 401 || error.statusCode === 403) throw error;

    // Kept outside the request's own try/catch so a truncation failure
    // propagates as-is instead of being replaced by the bulk error.
    let entries: CustomMeasurementEntry[];
    try {
      entries = await apiFetch<CustomMeasurementEntry[]>({
        endpoint: `/api/measurements/custom-entries?limit=${CUSTOM_ENTRY_HINT_FALLBACK_LIMIT}&orderBy=entry_timestamp.desc`,
        serviceName: 'Measurements API',
        operation: 'fetch custom entries for previous-value hints',
      });
    } catch {
      // Both paths failed: report the original failure, which describes the
      // preferred request rather than the fallback.
      throw error;
    }

    // Reduce the page and return what it proves. The page is ordered newest
    // first, so for any category with an eligible entry inside it, that entry is
    // also the newest overall: everything left outside is older.
    //
    // A full page means some categories may have their only eligible value
    // further back, and those categories simply come back without a suggestion.
    // That is a missing hint, never a wrong one, and it is the honest limit of
    // this endpoint: it takes `limit` but no offset, so the client cannot page
    // further, and the per-category range endpoint omits `source`, so it cannot
    // tell a manual value from a health-sync sample.
    //
    // Refusing the whole page instead is not an acceptable alternative. It was
    // tried and it removes hints for every category as soon as a heavy sync
    // history fills one page, which is far worse than one category quietly
    // lacking a suggestion. Only a server without the bulk endpoint reaches here.
    return reduceLatestManualEntries(entries, date, isManualSource);
  }
};

/**
 * Upserts a check-in measurement record for a given date.
 *
 * `undefined` fields are stripped by `JSON.stringify` and left unchanged
 * server-side. Pass `null` to explicitly clear a previously-saved value.
 */
export const upsertCheckIn = async (
  params: {
    entryDate: string;
    weight?: number | null;
    neck?: number | null;
    waist?: number | null;
    hips?: number | null;
    steps?: number | null;
    height?: number | null;
    bodyFatPercentage?: number | null;
    muscleMassKg?: number | null;
    boneMassKg?: number | null;
    bodyWaterPercentage?: number | null;
    bmr?: number | null;
  },
  serverConfig?: ServerConfig
): Promise<CheckInMeasurement> => {
  return apiFetch<CheckInMeasurement>({
    serverConfig,
    endpoint: '/api/measurements/check-in',
    serviceName: 'Measurements API',
    operation: 'upsert check-in',
    method: 'POST',
    body: {
      entry_date: params.entryDate,
      weight: params.weight,
      neck: params.neck,
      waist: params.waist,
      hips: params.hips,
      steps: params.steps,
      height: params.height,
      body_fat_percentage: params.bodyFatPercentage,
      muscle_mass_kg: params.muscleMassKg,
      bone_mass_kg: params.boneMassKg,
      body_water_percentage: params.bodyWaterPercentage,
      bmr: params.bmr,
    },
  });
};

export const fetchCustomCategories = async (
  serverConfig?: ServerConfig
): Promise<CustomCategory[]> => {
  return apiFetch<CustomCategory[]>({
    endpoint: '/api/measurements/custom-categories',
    serverConfig,
    serviceName: 'Measurements API',
    operation: 'fetch custom categories',
  });
};

export const createCustomCategory = async (
  payload: SaveCustomCategoryPayload,
  serverConfig?: ServerConfig
): Promise<CustomCategory> => {
  return apiFetch<CustomCategory>({
    endpoint: '/api/measurements/custom-categories',
    serverConfig,
    serviceName: 'Measurements API',
    operation: 'create custom category',
    method: 'POST',
    body: payload,
  });
};

export const updateCustomCategory = async (
  id: string,
  payload: UpdateCustomCategoryPayload
): Promise<CustomCategory> => {
  return apiFetch<CustomCategory>({
    endpoint: `/api/measurements/custom-categories/${id}`,
    serviceName: 'Measurements API',
    operation: 'update custom category',
    method: 'PUT',
    body: payload,
  });
};

export class CustomCategoryArchiveUnsupportedError extends Error {
  constructor() {
    super(
      'Update the server before hiding custom categories so logged history is kept.'
    );
    this.name = 'CustomCategoryArchiveUnsupportedError';
  }
}

const serverSupportsCategoryArchive = (
  categories: CustomCategory[] | undefined,
  id: string
): boolean => {
  if (!Array.isArray(categories) || categories.length === 0) return false;
  const target = categories.find((cat) => cat?.id === id);
  if (target) return typeof target.is_archived === 'boolean';
  return categories.every((cat) => typeof cat?.is_archived === 'boolean');
};

export const deleteCustomCategory = async (
  id: string,
  mode: CustomCategoryDeleteMode = 'hide',
  serverConfig?: ServerConfig
): Promise<void> => {
  const config = serverConfig ?? (await getActiveServerConfig());
  if (!config) {
    throw new Error('Server configuration not found.');
  }
  // Pre-archive servers ignore ?mode=hide and permanently delete the category
  // and its history. Check the live category payload before sending DELETE.
  if (mode === 'hide') {
    const categories = await fetchCustomCategories(config);
    if (!serverSupportsCategoryArchive(categories, id)) {
      throw new CustomCategoryArchiveUnsupportedError();
    }
  }
  return apiFetch<void>({
    endpoint: `/api/measurements/custom-categories/${encodeURIComponent(id)}?mode=${mode}`,
    serviceName: 'Measurements API',
    operation: 'delete custom category',
    method: 'DELETE',
    serverConfig: config,
  });
};

/**
 * One category's entries between two days, oldest first. Health-synced values
 * such as VO2 max are custom measurements, so a trend reads them here.
 */
export const fetchCustomMeasurementsRange = async (
  categoryId: string,
  startDate: string,
  endDate: string
): Promise<CustomMeasurementRangeRow[]> => {
  return apiFetch<CustomMeasurementRangeRow[]>({
    endpoint: `/api/measurements/custom-measurements-range/${encodeURIComponent(categoryId)}/${startDate}/${endDate}`,
    serviceName: 'Measurements API',
    operation: 'fetch custom measurements range',
  });
};

/**
 * VO2 max from the daily health metrics, where providers such as Garmin file
 * it. The server carries the latest earlier reading onto a day that has a row
 * but no reading of its own.
 */
export const fetchDailyVo2Max = async (
  startDate: string,
  endDate: string
): Promise<
  { entry_date: string; vo2_max: number | null; source_provider?: string }[]
> => {
  const response = await apiFetch<{
    data: {
      entry_date: string;
      vo2_max: number | null;
      source_provider?: string;
    }[];
  }>({
    endpoint: `/api/generic-health/metrics?startDate=${startDate}&endDate=${endDate}`,
    serviceName: 'Measurements API',
    operation: 'fetch daily VO2 max',
  });
  return response?.data ?? [];
};

/**
 * Daily heart rate metrics from /api/generic-health/metrics.
 */
export const fetchDailyHeartRateMetrics = async (
  startDate: string,
  endDate: string
): Promise<
  {
    entry_date: string;
    resting_heart_rate: number | null;
    heart_rate_recovery_1min?: number | null;
  }[]
> => {
  const response = await apiFetch<{
    data: {
      entry_date: string;
      resting_heart_rate: number | null;
      heart_rate_recovery_1min?: number | null;
    }[];
  }>({
    endpoint: `/api/generic-health/metrics?startDate=${startDate}&endDate=${endDate}`,
    serviceName: 'Measurements API',
    operation: 'fetch daily heart rate metrics',
  });
  return response?.data ?? [];
};

/** The watch training figures in one day's health metrics row. */
export interface DailyWatchMetricsRow {
  entry_date: string;
  source_provider?: string;
  recovery_time_hours?: number | null;
  endurance_score?: number | null;
  hill_score?: number | null;
  /** Garmin's intensity minutes for the day (vigorous minutes count twice). */
  exercise_minutes?: number | null;
}

/**
 * Recovery time, endurance score, hill score and intensity minutes from the
 * daily health metrics, which Garmin fills on each sync. The server carries
 * the latest earlier endurance and hill score onto a day that has a row but
 * no reading of its own.
 */
export const fetchDailyWatchMetrics = async (
  startDate: string,
  endDate: string
): Promise<DailyWatchMetricsRow[]> => {
  const response = await apiFetch<{ data: DailyWatchMetricsRow[] }>({
    endpoint: `/api/generic-health/metrics?startDate=${startDate}&endDate=${endDate}`,
    serviceName: 'Measurements API',
    operation: 'fetch daily watch training metrics',
  });
  return response?.data ?? [];
};

export const fetchCustomMeasurementsByDate = async (
  date: string,
  byTimestamp = false,
  serverConfig?: ServerConfig
): Promise<CustomMeasurementEntry[]> => {
  return apiFetch<CustomMeasurementEntry[]>({
    serverConfig,
    endpoint: `/api/measurements/custom-entries/${date}${byTimestamp ? '?byTimestamp=true' : ''}`,
    serviceName: 'Measurements API',
    operation: 'fetch custom measurements by date',
  });
};

export const saveCustomMeasurement = async (
  payload: SaveCustomMeasurementPayload,
  serverConfig?: ServerConfig
): Promise<CustomMeasurementEntry> => {
  return apiFetch<CustomMeasurementEntry>({
    serverConfig,
    endpoint: '/api/measurements/custom-entries',
    serviceName: 'Measurements API',
    operation: 'save custom measurement',
    method: 'POST',
    body: {
      category_id: payload.category_id,
      value: payload.value,
      entry_date: payload.entry_date,
      entry_hour: payload.entry_hour,
      entry_timestamp: payload.entry_timestamp,
      notes: payload.notes,
      source: payload.source,
      ...(payload.expected_unit !== undefined && {
        expected_unit: payload.expected_unit,
      }),
    },
  });
};

export const deleteCustomMeasurement = async (
  id: string,
  serverConfig?: ServerConfig
): Promise<void> => {
  return apiFetch<void>({
    serverConfig,
    endpoint: `/api/measurements/custom-entries/${id}`,
    serviceName: 'Measurements API',
    operation: 'delete custom measurement',
    method: 'DELETE',
  });
};

/**
 * Live server-backed itemized water ledger read without offline cache fallback.
 * Used by direct-sync acknowledgement gates that must prove the phone has read
 * fresh server state rather than a cached SQLite copy.
 */
export const fetchWaterIntakeLogLive = async (
  date: string,
  serverConfig?: ServerConfig
): Promise<WaterIntakeLogEntry[]> => {
  return apiFetch<WaterIntakeLogEntry[]>({
    endpoint: `/api/v2/measurements/water-intake/${encodeURIComponent(date)}/log`,
    serviceName: 'Measurements API',
    operation: 'fetch water intake log',
    serverConfig,
  });
};

/**
 * Fetches the day's itemized water ledger (#1939): one row per logged drink,
 * each carrying its real `logged_at` timestamp and `source`. Used by
 * per-entry health writeback so each drink exports at the time it was
 * actually logged instead of one noon-anchored day total.
 */
export const fetchWaterIntakeLog = async (
  date: string
): Promise<WaterIntakeLogEntry[]> => {
  return withOfflineFallback<WaterIntakeLogEntry[]>({
    fetch: () => fetchWaterIntakeLogLive(date),
    store: (db, serverConfigId, log) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.waterLog, [
        { key: date, payload: log },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.waterLog,
        date
      );
      return row ? (row.payload as WaterIntakeLogEntry[]) : null;
    },
  });
};

/**
 * Changes water intake by adding or removing a drink.
 */
export const changeWaterIntake = async (params: {
  entryDate: string;
  changeDrinks: number;
  containerId: number;
  /**
   * Replay key for one "+" press (only valid with `changeDrinks` of 1). The
   * server answers a repeat of the same key without logging another drink.
   */
  clientId?: string;
  /** Send to this server, not whichever is active when the request goes out. */
  serverConfig?: ServerConfig;
}): Promise<WaterIntakeResponse> => {
  return apiFetch<WaterIntakeResponse>({
    endpoint: '/api/measurements/water-intake',
    serviceName: 'Measurements API',
    operation: 'change water intake',
    method: 'POST',
    serverConfig: params.serverConfig,
    body: {
      entry_date: params.entryDate,
      change_drinks: params.changeDrinks,
      container_id: params.containerId,
      ...(params.clientId ? { client_id: params.clientId } : {}),
    },
  });
};

/** Logs a one-off amount with no container (#3734). */
export const logCustomWaterAmount = async (params: {
  entryDate: string;
  waterMl: number;
  /** Replay key from the mobile offline queue. */
  clientId?: string;
  /** Send to this server, not whichever is active when the request goes out. */
  serverConfig?: ServerConfig;
}): Promise<WaterIntakeResponse> => {
  return apiFetch<WaterIntakeResponse>({
    endpoint: '/api/v2/measurements/water-intake/custom',
    serviceName: 'Measurements API',
    operation: 'log custom water amount',
    method: 'POST',
    serverConfig: params.serverConfig,
    body: {
      entry_date: params.entryDate,
      water_ml: params.waterMl,
      ...(params.clientId ? { client_id: params.clientId } : {}),
    },
  });
};

/**
 * Deletes one logged drink. The server also decrements the day's total, so
 * callers only need to refresh — no separate total adjustment.
 */
export const deleteWaterIntakeLogEntry = async (
  id: string,
  serverConfig?: ServerConfig
): Promise<void> => {
  await apiFetch<unknown>({
    endpoint: `/api/v2/measurements/water-intake/log/${encodeURIComponent(id)}`,
    serviceName: 'Measurements API',
    operation: 'delete water intake log entry',
    method: 'DELETE',
    serverConfig,
  });
};

/**
 * Updates the logged timestamp of one drink. The server also moves any linked
 * food entry's `entry_time` inside the same transaction.
 */
export const updateWaterIntakeLogTime = async (
  id: string,
  loggedAt: string,
  serverConfig?: ServerConfig
): Promise<WaterIntakeLogEntry> => {
  return apiFetch<WaterIntakeLogEntry>({
    endpoint: `/api/v2/measurements/water-intake/log/${encodeURIComponent(id)}`,
    serviceName: 'Measurements API',
    operation: 'update water intake log time',
    method: 'PATCH',
    body: { loggedAt },
    serverConfig,
  });
};
