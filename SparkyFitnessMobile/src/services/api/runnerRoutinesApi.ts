import type {
  AddRunnerRoutineRequest,
  AddRunnerRoutineResponse,
  RunnerRoutineId,
  RunnerRoutinesResponse,
} from '@workspace/shared';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { apiFetch } from './apiClient';

export const fetchRunnerRoutines = (): Promise<RunnerRoutinesResponse> =>
  withOfflineFallback<RunnerRoutinesResponse>({
    fetch: () =>
      apiFetch<RunnerRoutinesResponse>({
        endpoint: '/api/v2/runner-routines',
        serviceName: 'Runner Routines API',
        operation: 'fetch runner routines',
      }),
    store: (db, serverConfigId, response) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.runnerRoutines, [
        { key: SINGLE_DOCUMENT_KEY, name: '', payload: response },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.runnerRoutines,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as RunnerRoutinesResponse) : null;
    },
  });

/** Makes the person's own preset for a routine, or returns the one they have. */
export const addRunnerRoutine = (
  routineId: RunnerRoutineId,
  body: AddRunnerRoutineRequest
): Promise<AddRunnerRoutineResponse> =>
  apiFetch<AddRunnerRoutineResponse>({
    endpoint: `/api/v2/runner-routines/${routineId}`,
    serviceName: 'Runner Routines API',
    operation: 'add runner routine',
    method: 'POST',
    body,
  });
