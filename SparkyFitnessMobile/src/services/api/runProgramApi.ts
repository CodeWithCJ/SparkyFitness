import type {
  AdjustRunProgramBody,
  CustomRunProgramInput,
  CustomRunProgramResponse,
  ListCustomRunProgramsResponse,
  CompleteRunProgramWorkoutBody,
  RateRunProgramWorkoutBody,
  GetRunProgramResponse,
  RealignRunProgramBody,
  RealignRunProgramResponse,
  UpsertRunProgramBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { accountGeneration } from '../../offline/accountGeneration';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import {
  removeCacheDocuments,
  writeCacheDocument,
} from '../../offline/writeThrough';

const SERVICE = 'Run Program API';

/** The person's run program and place in it, or `{ program: null }`. */
export const fetchRunProgramFromServer = (): Promise<GetRunProgramResponse> =>
  apiFetch<GetRunProgramResponse>({
    // `rides=1`: this app can show ride programs.
    endpoint: '/api/v2/run-program?rides=1',
    serviceName: SERVICE,
    operation: 'fetch run program',
  });

/**
 * Counts the answers kept after a change. A read that began before one and
 * ends after it carries the older state and must not replace the kept copy.
 */
let programWrites = 0;
let customProgramWrites = 0;

/** Answers from the phone's copy when the server cannot be reached. */
export const fetchRunProgram = (): Promise<GetRunProgramResponse> => {
  const seen = programWrites;
  return withOfflineFallback<GetRunProgramResponse>({
    fetch: fetchRunProgramFromServer,
    // Not after a change was kept meanwhile: this answer is the older one.
    store: (db, serverConfigId, value) =>
      programWrites !== seen
        ? Promise.resolve()
        : putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.runProgram, [
            { key: SINGLE_DOCUMENT_KEY, payload: value },
          ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.runProgram,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as GetRunProgramResponse) : null;
    },
  });
};

/** Keeps the phone's copy at the state the server just answered with. */
const rememberProgram =
  (askedUnder: number) =>
  async (response: GetRunProgramResponse): Promise<GetRunProgramResponse> => {
    programWrites += 1;
    await writeCacheDocument(
      askedUnder,
      CACHE_COLLECTIONS.runProgram,
      SINGLE_DOCUMENT_KEY,
      response
    );
    return response;
  };

/** The saved list of the person's own programs is stale after a change. */
const forgetCustomPrograms =
  (askedUnder: number) =>
  async <T>(value: T): Promise<T> => {
    customProgramWrites += 1;
    await removeCacheDocuments(
      askedUnder,
      CACHE_COLLECTIONS.customRunPrograms,
      [SINGLE_DOCUMENT_KEY]
    );
    return value;
  };

/** Starts the program, switches it on or off, or moves within it. */
export const saveRunProgram = (
  body: UpsertRunProgramBody
): Promise<GetRunProgramResponse> =>
  apiFetch<GetRunProgramResponse>({
    endpoint: '/api/v2/run-program',
    serviceName: SERVICE,
    operation: 'save run program',
    method: 'PUT',
    body,
  }).then(rememberProgram(accountGeneration()));

/** Marks workout `index` done; the server only moves on if it was due. */
export const markRunProgramWorkoutDone = (
  body: CompleteRunProgramWorkoutBody
): Promise<GetRunProgramResponse> =>
  apiFetch<GetRunProgramResponse>({
    endpoint: '/api/v2/run-program/complete?rides=1',
    serviceName: SERVICE,
    operation: 'complete run program workout',
    method: 'POST',
    body,
  }).then(rememberProgram(accountGeneration()));

/** Records how hard a finished workout felt (1 to 10). */
export const rateRunProgramWorkout = (
  body: RateRunProgramWorkoutBody
): Promise<GetRunProgramResponse> =>
  apiFetch<GetRunProgramResponse>({
    endpoint: '/api/v2/run-program/effort',
    serviceName: SERVICE,
    operation: 'rate run program workout',
    method: 'POST',
    body,
  }).then(rememberProgram(accountGeneration()));

/** Eases or lengthens the running in the next few workouts. */
export const adjustRunProgramRunning = (
  body: AdjustRunProgramBody
): Promise<GetRunProgramResponse> =>
  apiFetch<GetRunProgramResponse>({
    endpoint: '/api/v2/run-program/adjust',
    serviceName: SERVICE,
    operation: 'adjust run program',
    method: 'POST',
    body,
  }).then(rememberProgram(accountGeneration()));
/** Previews (or, with `confirmed`, applies) rebuilding the rest of the plan to finish on the goal day. */
export const realignRunProgram = (
  body: RealignRunProgramBody
): Promise<RealignRunProgramResponse> =>
  apiFetch<RealignRunProgramResponse>({
    endpoint: '/api/v2/run-program/realign',
    serviceName: SERVICE,
    operation: 'realign run program',
    method: 'POST',
    body,
  });

/** The person's own programs, newest first. */
export const fetchCustomRunProgramsFromServer =
  (): Promise<ListCustomRunProgramsResponse> =>
    apiFetch<ListCustomRunProgramsResponse>({
      endpoint: '/api/v2/run-program/custom',
      serviceName: SERVICE,
      operation: 'fetch custom run programs',
    });

export const fetchCustomRunPrograms =
  (): Promise<ListCustomRunProgramsResponse> => {
    const seen = customProgramWrites;
    return withOfflineFallback<ListCustomRunProgramsResponse>({
      fetch: fetchCustomRunProgramsFromServer,
      // Not after a change meanwhile: this answer is the older list.
      store: (db, serverConfigId, value) =>
        customProgramWrites !== seen
          ? Promise.resolve()
          : putCacheRows(
              db,
              serverConfigId,
              CACHE_COLLECTIONS.customRunPrograms,
              [{ key: SINGLE_DOCUMENT_KEY, payload: value }]
            ),
      read: async (db, serverConfigId) => {
        const row = await getCacheRow(
          db,
          serverConfigId,
          CACHE_COLLECTIONS.customRunPrograms,
          SINGLE_DOCUMENT_KEY
        );
        return row ? (row.payload as ListCustomRunProgramsResponse) : null;
      },
    });
  };

export const createCustomRunProgram = (
  body: CustomRunProgramInput
): Promise<{ program: CustomRunProgramResponse }> =>
  apiFetch<{ program: CustomRunProgramResponse }>({
    endpoint: '/api/v2/run-program/custom',
    serviceName: SERVICE,
    operation: 'create custom run program',
    method: 'POST',
    body,
  }).then(forgetCustomPrograms(accountGeneration()));

export const updateCustomRunProgram = (
  id: string,
  body: CustomRunProgramInput
): Promise<{ program: CustomRunProgramResponse }> =>
  apiFetch<{ program: CustomRunProgramResponse }>({
    endpoint: `/api/v2/run-program/custom/${id}`,
    serviceName: SERVICE,
    operation: 'update custom run program',
    method: 'PUT',
    body,
  }).then(forgetCustomPrograms(accountGeneration()));

export const deleteCustomRunProgram = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/run-program/custom/${id}`,
    serviceName: SERVICE,
    operation: 'delete custom run program',
    method: 'DELETE',
  }).then(forgetCustomPrograms(accountGeneration()));
