import type { RoutinesResponse } from '@workspace/shared';
import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import { CACHE_COLLECTIONS } from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';

const SERVICE = 'Routines API';

/** Routines for a day with due/done/streak state; falls back to the saved copy offline. */
export const fetchRoutinesForDay = (date: string): Promise<RoutinesResponse> =>
  withOfflineFallback<RoutinesResponse>({
    fetch: () =>
      apiFetch<RoutinesResponse>({
        endpoint: `/api/measurements/routines?${new URLSearchParams({ date })}`,
        serviceName: SERVICE,
        operation: 'fetch routines',
      }),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.routines, [
        { key: date, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.routines,
        date
      );
      return row ? (row.payload as RoutinesResponse) : null;
    },
  });

/** Tick or untick a routine for a day (online only; idempotent on the server). */
export const setRoutineDone = (
  routineId: string,
  date: string,
  done: boolean
): Promise<{ id: string; date: string; done: boolean }> =>
  apiFetch<{ id: string; date: string; done: boolean }>({
    endpoint: `/api/measurements/routines/${encodeURIComponent(routineId)}/log`,
    method: 'PUT',
    body: { date, done },
    serviceName: SERVICE,
    operation: 'set routine done',
  });
