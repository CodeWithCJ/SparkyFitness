import type {
  CreateRaceBody,
  ListRaceRunsResponse,
  ListRacesResponse,
  Race,
  RaceRun,
  UpdateRaceBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const SERVICE = 'Races API';

export const fetchRaces = (): Promise<ListRacesResponse> =>
  apiFetch<ListRacesResponse>({
    endpoint: '/api/v2/races',
    serviceName: SERVICE,
    operation: 'fetch races',
  });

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
  });

export const updateRace = (id: string, body: UpdateRaceBody): Promise<Race> =>
  apiFetch<Race>({
    endpoint: `/api/v2/races/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'save race',
    method: 'PATCH',
    body,
  });

export const deleteRace = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/races/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete race',
    method: 'DELETE',
  });

export const dismissRacePrompt = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/races/${encodeURIComponent(id)}/dismiss-prompt`,
    serviceName: SERVICE,
    operation: 'dismiss race prompt',
    method: 'POST',
  });
