import type {
  RoutineItem,
  RoutineLogResponse,
  RoutinesResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  accountGeneration,
  savedCopyReadable,
} from '../../offline/accountGeneration';
import { getOfflineDb } from '../../offline/db';
import type { ServerConfig } from '../storage';
import { CACHE_COLLECTIONS } from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';

const SERVICE = 'Routines API';

/**
 * Per-day tick version bumped when a tick succeeds so an older GET that
 * started before the tick cannot overwrite the saved copy with pre-tick state.
 */
const tickVersions = new Map<string, number>();

/**
 * Sum of tick versions for `targetDate` and any earlier day: a tick on an
 * earlier day changes `targetDate`'s streak, so an in-flight GET for
 * `targetDate` must not write over or recreate the invalidated cache row.
 */
function tickVersionSnapshot(targetDate: string): number {
  let total = 0;
  for (const [day, count] of tickVersions) {
    if (day <= targetDate) total += count;
  }
  return total;
}

/** Routines for a day with due/done/streak state; falls back to the saved copy offline. */
export const fetchRoutinesForDay = (
  date: string
): Promise<RoutinesResponse> => {
  const askedUnder = accountGeneration();
  let versionAtFetch = tickVersionSnapshot(date);
  return withOfflineFallback<RoutinesResponse>({
    fetch: () => {
      versionAtFetch = tickVersionSnapshot(date);
      return apiFetch<RoutinesResponse>({
        endpoint: `/api/measurements/routines?${new URLSearchParams({ date })}`,
        serviceName: SERVICE,
        operation: 'fetch routines',
      });
    },
    store: (db, serverConfigId, value) =>
      queuedSavedTickWrite(async () => {
        if (
          tickVersionSnapshot(date) !== versionAtFetch ||
          accountGeneration() !== askedUnder
        ) {
          return;
        }
        // Check generation inside the exclusive transaction so an account-change
        // cleanup running concurrently cannot be followed by a stale insert.
        await db.transaction(async (tx) => {
          if (
            tickVersionSnapshot(date) !== versionAtFetch ||
            accountGeneration() !== askedUnder
          ) {
            return;
          }
          await putCacheRows(tx, serverConfigId, CACHE_COLLECTIONS.routines, [
            { key: date, payload: value },
          ]);
        });
      }),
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
};

/**
 * Runs one saved-tick update at a time in this process. The offline database
 * opens a deferred transaction, so two overlapping read-then-write updates can
 * both read the same snapshot and the later write is dropped as busy; queuing
 * them lets each update see the one before it.
 */
let savedTickChain: Promise<unknown> = Promise.resolve();

function queuedSavedTickWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = savedTickChain.then(task, task);
  savedTickChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * After a tick the server took, the phone's saved copy of that day gets it
 * too, so a later read that falls back to the saved copy does not bring back
 * the state from before the tick. The server's confirmed routine carries the
 * recomputed streak. Skipped when another account took over meanwhile; a
 * failure here never fails the tick.
 */
async function keepSavedTick(
  routineId: string,
  date: string,
  done: boolean,
  askedUnder: number,
  serverConfigId: string,
  routine: RoutineItem | null | undefined
): Promise<void> {
  try {
    if (accountGeneration() !== askedUnder) return;
    if (!(await savedCopyReadable())) return;
    await queuedSavedTickWrite(async () => {
      if (accountGeneration() !== askedUnder) return;
      const db = await getOfflineDb();
      // Read and write in one transaction, so a read that saves the day
      // meanwhile is not overwritten with the copy from before it.
      await db.transaction(async (tx) => {
        if (accountGeneration() !== askedUnder) return;
        // Later cached days carry streaks that depend on this day; drop them
        // so an offline read does not serve a stale streak.
        await tx.run(
          `DELETE FROM cache
           WHERE server_config_id = ? AND collection = ? AND key > ?`,
          [serverConfigId, CACHE_COLLECTIONS.routines, date]
        );
        const row = await getCacheRow(
          tx,
          serverConfigId,
          CACHE_COLLECTIONS.routines,
          date
        );
        if (!row) return;
        const saved = row.payload as RoutinesResponse;
        await putCacheRows(tx, serverConfigId, CACHE_COLLECTIONS.routines, [
          {
            key: date,
            payload: {
              ...saved,
              routines: saved.routines.map((item) =>
                item.id === routineId ? (routine ?? { ...item, done }) : item
              ),
            },
          },
        ]);
      });
    });
  } catch {
    // The saved copy is a convenience; the next successful read replaces it.
  }
}

/**
 * Tick or untick a routine for a day (online only; idempotent on the server),
 * on the given server: the one on screen when the tick was made. The answer
 * carries the updated routine (its due state and recomputed streak).
 */
export const setRoutineDone = async (
  routineId: string,
  date: string,
  done: boolean,
  serverConfig: ServerConfig
): Promise<RoutineLogResponse> => {
  const askedUnder = accountGeneration();
  const result = await apiFetch<RoutineLogResponse>({
    endpoint: `/api/measurements/routines/${encodeURIComponent(routineId)}/log`,
    method: 'PUT',
    body: { date, done },
    serverConfig,
    serviceName: SERVICE,
    operation: 'set routine done',
  });
  tickVersions.set(date, (tickVersions.get(date) ?? 0) + 1);
  await keepSavedTick(
    routineId,
    date,
    done,
    askedUnder,
    serverConfig.id,
    result.routine
  );
  return result;
};
