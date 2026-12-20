import type { RoutinesResponse } from '@workspace/shared';
import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  accountGeneration,
  savedCopyReadable,
} from '../../offline/accountGeneration';
import { getOfflineDb } from '../../offline/db';
import { getActiveServerConfigId } from '../storage';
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

/**
 * After a tick the server took, the phone's saved copy of that day gets it
 * too, so a later read that falls back to the saved copy does not bring back
 * the state from before the tick. Skipped when another account took over
 * meanwhile; a failure here never fails the tick.
 */
async function keepSavedTick(
  routineId: string,
  date: string,
  done: boolean,
  askedUnder: number
): Promise<void> {
  try {
    if (accountGeneration() !== askedUnder) return;
    if (!(await savedCopyReadable())) return;
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return;
    const db = await getOfflineDb();
    const row = await getCacheRow(
      db,
      serverConfigId,
      CACHE_COLLECTIONS.routines,
      date
    );
    if (!row || accountGeneration() !== askedUnder) return;
    const saved = row.payload as RoutinesResponse;
    await putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.routines, [
      {
        key: date,
        payload: {
          ...saved,
          routines: saved.routines.map((routine) =>
            routine.id === routineId ? { ...routine, done } : routine
          ),
        },
      },
    ]);
  } catch {
    // The saved copy is a convenience; the next successful read replaces it.
  }
}

/** Tick or untick a routine for a day (online only; idempotent on the server). */
export const setRoutineDone = async (
  routineId: string,
  date: string,
  done: boolean
): Promise<{ id: string; date: string; done: boolean }> => {
  const askedUnder = accountGeneration();
  const result = await apiFetch<{ id: string; date: string; done: boolean }>({
    endpoint: `/api/measurements/routines/${encodeURIComponent(routineId)}/log`,
    method: 'PUT',
    body: { date, done },
    serviceName: SERVICE,
    operation: 'set routine done',
  });
  await keepSavedTick(routineId, date, done, askedUnder);
  return result;
};
