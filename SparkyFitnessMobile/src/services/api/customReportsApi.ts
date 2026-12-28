import {
  customReportDataResponseSchema,
  customReportResponseSchema,
  type CustomReportDataResponse,
  type CustomReportMetricKey,
  type CustomReportResponse,
  type SaveCustomReportBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { addLog } from '../LogService';
import { putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { readSavedSingle } from '../../offline/foodLibrary';
import { getOfflineDb } from '../../offline/db';
import {
  accountGeneration,
  savedCopyReadable,
} from '../../offline/accountGeneration';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { getActiveServerConfigId } from '../storage';

const SERVICE = 'Custom Reports API';

/**
 * Keeps the reports that still read. One a later version changed (a metric it dropped,
 * say) is left out so it cannot fail the whole list, as on the web.
 */
export function parseCustomReports(raw: unknown): CustomReportResponse[] {
  const items: unknown[] =
    typeof raw === 'object' &&
    raw !== null &&
    'reports' in raw &&
    Array.isArray(raw.reports)
      ? raw.reports
      : [];
  const reports: CustomReportResponse[] = [];
  for (const item of items) {
    const parsed = customReportResponseSchema.safeParse(item);
    if (parsed.success) reports.push(parsed.data);
    else
      addLog('Skipped a saved custom report that no longer reads', 'WARNING');
  }
  return reports;
}

/** Counts saves and deletes, so an older list request cannot overwrite what they stored. */
let savedListEpoch = 0;

/**
 * The person's saved reports. With no connection the copy the phone kept from the last
 * answer is used (#1983).
 */
export const fetchCustomReports = (): Promise<CustomReportResponse[]> => {
  // A list request that started before a save or delete must not overwrite the saved
  // copy that save or delete just updated.
  const startedAt = savedListEpoch;
  return withOfflineFallback<CustomReportResponse[]>({
    fetch: async () =>
      parseCustomReports(
        await apiFetch<unknown>({
          endpoint: '/api/v2/custom-reports',
          serviceName: SERVICE,
          operation: 'fetch custom reports',
        })
      ),
    store: async (db, serverConfigId, reports) => {
      if (savedListEpoch !== startedAt) return;
      await putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.customReports, [
        { key: SINGLE_DOCUMENT_KEY, payload: reports },
      ]);
    },
    read: (db, serverConfigId) =>
      readSavedSingle<CustomReportResponse[]>(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.customReports
      ),
  });
};

/**
 * Updates the copy the phone keeps of the saved list after a save or delete the server
 * confirmed, so a list read that falls back to it does not show the old state. Best
 * effort: the next successful list fetch replaces it anyway.
 */
async function updateSavedReports(
  generation: number,
  change: (reports: CustomReportResponse[]) => CustomReportResponse[]
): Promise<void> {
  savedListEpoch += 1;
  try {
    // The request was made by an earlier account, or a clean-up of the saved copy
    // is pending: that copy is not this request's to change.
    if (accountGeneration() !== generation || !(await savedCopyReadable())) {
      return;
    }
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId || accountGeneration() !== generation) return;
    const db = await getOfflineDb();
    const saved = await readSavedSingle<CustomReportResponse[]>(
      db,
      serverConfigId,
      CACHE_COLLECTIONS.customReports
    );
    if (saved === null || accountGeneration() !== generation) return;
    await putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.customReports, [
      { key: SINGLE_DOCUMENT_KEY, payload: change(saved) },
    ]);
  } catch {
    // The saved copy is a bonus; the save or delete itself succeeded.
  }
}

/** Each metric's stored value by day over the range (mood 10-100, energy in kcal, weights in kg). */
export async function fetchCustomReportData(
  metrics: readonly CustomReportMetricKey[],
  startDate: string,
  endDate: string,
  categories: readonly string[] = []
): Promise<CustomReportDataResponse> {
  const search = [
    `metrics=${encodeURIComponent(metrics.join(','))}`,
    ...(categories.length > 0
      ? [`categories=${encodeURIComponent(categories.join(','))}`]
      : []),
    `startDate=${startDate}`,
    `endDate=${endDate}`,
  ].join('&');
  const raw = await apiFetch<unknown>({
    endpoint: `/api/v2/custom-reports/data?${search}`,
    serviceName: SERVICE,
    operation: 'fetch custom report data',
  });
  return customReportDataResponseSchema.parse(raw);
}

/**
 * Saves a new report, or replaces the one `id` names (POST, or PUT with the whole
 * definition). Needs a connection: it is not queued in the offline outbox.
 */
export async function saveCustomReport(
  body: SaveCustomReportBody,
  id?: string
): Promise<CustomReportResponse> {
  const generation = accountGeneration();
  const raw = await apiFetch<unknown>({
    endpoint: id
      ? `/api/v2/custom-reports/${encodeURIComponent(id)}`
      : '/api/v2/custom-reports',
    serviceName: SERVICE,
    operation: id ? 'update custom report' : 'create custom report',
    method: id ? 'PUT' : 'POST',
    body,
  });
  const saved = customReportResponseSchema.parse(raw);
  await updateSavedReports(generation, (reports) =>
    reports.some((report) => report.id === saved.id)
      ? reports.map((report) => (report.id === saved.id ? saved : report))
      : [...reports, saved]
  );
  return saved;
}

export async function deleteCustomReport(id: string): Promise<void> {
  const generation = accountGeneration();
  await apiFetch<void>({
    endpoint: `/api/v2/custom-reports/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete custom report',
    method: 'DELETE',
  });
  await updateSavedReports(generation, (reports) =>
    reports.filter((report) => report.id !== id)
  );
}
