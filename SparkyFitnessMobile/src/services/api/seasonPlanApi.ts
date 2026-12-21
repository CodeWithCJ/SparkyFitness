import type {
  CreateSeasonPlanBody,
  SeasonPlanResponse,
  StartSeasonBlockBody,
  StartSeasonBlockResponse,
  UpdateSeasonBlockBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const ENDPOINT = '/api/v2/season-plan';
const SERVICE_NAME = 'Season Plan API';

/** The blocks that lead up to the person's race, and what to plan one from. */
export const fetchSeasonPlan = (): Promise<SeasonPlanResponse> =>
  apiFetch<SeasonPlanResponse>({
    endpoint: ENDPOINT,
    serviceName: SERVICE_NAME,
    operation: 'fetch season plan',
  });

/** Saves a season in place of the one there is. Starts nothing. */
export const createSeasonPlan = (
  body: CreateSeasonPlanBody
): Promise<SeasonPlanResponse> =>
  apiFetch<SeasonPlanResponse>({
    endpoint: ENDPOINT,
    serviceName: SERVICE_NAME,
    operation: 'create season plan',
    method: 'POST',
    body,
  });

export const deleteSeasonPlan = (): Promise<SeasonPlanResponse> =>
  apiFetch<SeasonPlanResponse>({
    endpoint: ENDPOINT,
    serviceName: SERVICE_NAME,
    operation: 'delete season plan',
    method: 'DELETE',
  });

/** Changes the days of a block that has not started. */
export const updateSeasonBlock = (
  id: string,
  body: UpdateSeasonBlockBody
): Promise<SeasonPlanResponse> =>
  apiFetch<SeasonPlanResponse>({
    endpoint: `${ENDPOINT}/blocks/${id}`,
    serviceName: SERVICE_NAME,
    operation: 'update season block',
    method: 'PATCH',
    body,
  });

/** Starts the next block, in place of the program being followed. */
export const startSeasonBlock = (
  id: string,
  body: StartSeasonBlockBody
): Promise<StartSeasonBlockResponse> =>
  apiFetch<StartSeasonBlockResponse>({
    endpoint: `${ENDPOINT}/blocks/${id}/start`,
    serviceName: SERVICE_NAME,
    operation: 'start season block',
    method: 'POST',
    body,
  });

export const skipSeasonBlock = (id: string): Promise<SeasonPlanResponse> =>
  apiFetch<SeasonPlanResponse>({
    endpoint: `${ENDPOINT}/blocks/${id}/skip`,
    serviceName: SERVICE_NAME,
    operation: 'skip season block',
    method: 'POST',
    body: {},
  });
