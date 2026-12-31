import type {
  CreateTrainingBreakBody,
  TrainingBreakReturnChoice,
  TrainingBreaksResponse,
  UpdateTrainingBreakBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { accountGeneration } from '../../offline/accountGeneration';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { writeCacheDocument } from '../../offline/writeThrough';

const SERVICE = 'Training Breaks API';
const ENDPOINT = '/api/v2/training-breaks';

/** A read that began before a change must not replace what the change left. */
let writes = 0;

/** Time off from training. Answers from the phone's copy with no connection. */
export const fetchTrainingBreaks = (): Promise<TrainingBreaksResponse> => {
  const seen = writes;
  return withOfflineFallback<TrainingBreaksResponse>({
    fetch: () =>
      apiFetch<TrainingBreaksResponse>({
        endpoint: ENDPOINT,
        serviceName: SERVICE,
        operation: 'fetch time off',
      }),
    store: (db, serverConfigId, value) =>
      writes !== seen
        ? Promise.resolve()
        : putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.trainingBreaks, [
            { key: SINGLE_DOCUMENT_KEY, payload: value },
          ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.trainingBreaks,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as TrainingBreaksResponse) : null;
    },
  });
};

export type TrainingBreakChange =
  | { type: 'start'; body: CreateTrainingBreakBody }
  | { type: 'update'; id: string; body: UpdateTrainingBreakBody }
  | { type: 'delete'; id: string }
  /** Still off, or (`false`) back and, after being sick, feeling better. */
  | { type: 'checkIn'; id: string; stillOff: boolean }
  | { type: 'return'; id: string; choice: TrainingBreakReturnChoice };

const request = (
  change: TrainingBreakChange
): { path: string; method: 'POST' | 'PUT' | 'DELETE'; body?: object } => {
  switch (change.type) {
    case 'start':
      return { path: '', method: 'POST', body: change.body };
    case 'update':
      return { path: `/${change.id}`, method: 'PUT', body: change.body };
    case 'delete':
      return { path: `/${change.id}`, method: 'DELETE' };
    case 'checkIn':
      return {
        path: `/${change.id}/check-in`,
        method: 'POST',
        body: { still_off: change.stillOff },
      };
    case 'return':
      return {
        path: `/${change.id}/return`,
        method: 'POST',
        body: { choice: change.choice },
      };
  }
};

export const changeTrainingBreak = async (
  change: TrainingBreakChange
): Promise<TrainingBreaksResponse> => {
  const askedUnder = accountGeneration();
  const { path, method, body } = request(change);
  const response = await apiFetch<TrainingBreaksResponse>({
    endpoint: `${ENDPOINT}${path}`,
    serviceName: SERVICE,
    operation: 'change time off',
    method,
    body,
  });
  writes += 1;
  await writeCacheDocument(
    askedUnder,
    CACHE_COLLECTIONS.trainingBreaks,
    SINGLE_DOCUMENT_KEY,
    response
  );
  return response;
};
