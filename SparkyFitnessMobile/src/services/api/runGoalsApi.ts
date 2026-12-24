import type {
  GetRunGoalsResponse,
  UpsertRunGoalsBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { cachedRead } from '../../offline/cachedRead';
import { accountGeneration } from '../../offline/accountGeneration';
import { writeCacheDocument } from '../../offline/writeThrough';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';

const SERVICE = 'Run Goals API';

/** The weekly distance target and race, with this week's running and the days to the race. */
export const fetchRunGoalsFromServer = (): Promise<GetRunGoalsResponse> =>
  apiFetch<GetRunGoalsResponse>({
    endpoint: '/api/v2/run-goals',
    serviceName: SERVICE,
    operation: 'fetch run goals',
  });

export const fetchRunGoals = (): Promise<GetRunGoalsResponse> =>
  cachedRead(
    CACHE_COLLECTIONS.runGoals,
    SINGLE_DOCUMENT_KEY,
    fetchRunGoalsFromServer
  );

/** Sets the fields sent and clears the ones sent as null. */
export const saveRunGoals = async (
  body: UpsertRunGoalsBody
): Promise<GetRunGoalsResponse> => {
  const askedUnder = accountGeneration();
  const saved = await apiFetch<GetRunGoalsResponse>({
    endpoint: '/api/v2/run-goals',
    serviceName: SERVICE,
    operation: 'save run goals',
    method: 'PUT',
    body,
  });
  // The saved copy follows what the server accepted, so an offline read does
  // not bring the older goal back.
  await writeCacheDocument(
    askedUnder,
    CACHE_COLLECTIONS.runGoals,
    SINGLE_DOCUMENT_KEY,
    saved
  );
  return saved;
};
