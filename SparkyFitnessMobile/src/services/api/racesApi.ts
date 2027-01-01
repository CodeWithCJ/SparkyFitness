import type {
  CreateRaceBody,
  ListRaceRunsResponse,
  ListRacesResponse,
  Race,
  RaceRun,
  UpdateRaceBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { accountGeneration } from '../../offline/accountGeneration';
import { cachedRead } from '../../offline/cachedRead';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { removeCacheDocuments } from '../../offline/writeThrough';

const SERVICE = 'Races API';

/** The saved race list is stale once a change is accepted. */
const forgetRaces =
  (askedUnder: number) =>
  async <T>(value: T): Promise<T> => {
    await removeCacheDocuments(askedUnder, CACHE_COLLECTIONS.races, [
      SINGLE_DOCUMENT_KEY,
    ]);
    return value;
  };

export const fetchRacesFromServer = (): Promise<ListRacesResponse> =>
  apiFetch<ListRacesResponse>({
    endpoint: '/api/v2/races',
    serviceName: SERVICE,
    operation: 'fetch races',
  });

/** Kept on the phone: race day is often spent away from a home server. */
export const fetchRaces = (): Promise<ListRacesResponse> =>
  cachedRead(
    CACHE_COLLECTIONS.races,
    SINGLE_DOCUMENT_KEY,
    fetchRacesFromServer
  );

export const fetchRaceRuns = async (date: string): Promise<RaceRun[]> =>
  (
    await apiFetch<ListRaceRunsResponse>({
      endpoint: `/api/v2/races/runs?date=${encodeURIComponent(date)}`,
      serviceName: SERVICE,
      operation: 'fetch race day runs',
    })
  ).runs;

export const createRace = (body: CreateRaceBody): Promise<Race> =>
  apiFetch<Race>({
    endpoint: '/api/v2/races',
    serviceName: SERVICE,
    operation: 'add race',
    method: 'POST',
    body,
  }).then(forgetRaces(accountGeneration()));

export const updateRace = (id: string, body: UpdateRaceBody): Promise<Race> =>
  apiFetch<Race>({
    endpoint: `/api/v2/races/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'save race',
    method: 'PATCH',
    body,
  }).then(forgetRaces(accountGeneration()));

export const deleteRace = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/races/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete race',
    method: 'DELETE',
  }).then(forgetRaces(accountGeneration()));

export const dismissRacePrompt = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/races/${encodeURIComponent(id)}/dismiss-prompt`,
    serviceName: SERVICE,
    operation: 'dismiss race prompt',
    method: 'POST',
  }).then(forgetRaces(accountGeneration()));
