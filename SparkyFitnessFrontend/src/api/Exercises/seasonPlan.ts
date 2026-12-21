import { apiCall } from '@/api/api';
import type {
  CreateSeasonPlanBody,
  SeasonPlanResponse,
  StartSeasonBlockBody,
  StartSeasonBlockResponse,
  UpdateSeasonBlockBody,
} from '@workspace/shared';

export const getSeasonPlan = (): Promise<SeasonPlanResponse> =>
  apiCall('/v2/season-plan');

/** Saves a season in place of the one there is. Starts nothing. */
export const createSeasonPlan = (
  body: CreateSeasonPlanBody
): Promise<SeasonPlanResponse> =>
  apiCall('/v2/season-plan', { method: 'POST', body });

export const deleteSeasonPlan = (): Promise<SeasonPlanResponse> =>
  apiCall('/v2/season-plan', { method: 'DELETE' });

/** Changes the days of a block that has not started. */
export const updateSeasonBlock = (
  id: string,
  body: UpdateSeasonBlockBody
): Promise<SeasonPlanResponse> =>
  apiCall(`/v2/season-plan/blocks/${id}`, { method: 'PATCH', body });

/** Starts the next block, in place of the program being followed. */
export const startSeasonBlock = (
  id: string,
  body: StartSeasonBlockBody
): Promise<StartSeasonBlockResponse> =>
  apiCall(`/v2/season-plan/blocks/${id}/start`, { method: 'POST', body });

export const skipSeasonBlock = (id: string): Promise<SeasonPlanResponse> =>
  apiCall(`/v2/season-plan/blocks/${id}/skip`, { method: 'POST', body: {} });
