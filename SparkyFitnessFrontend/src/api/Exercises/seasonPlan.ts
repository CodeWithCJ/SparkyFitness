import { apiCall } from '@/api/api';
import type {
  ChangeSeasonBlocksBody,
  CreateSeasonPlanBody,
  SeasonPlanResponse,
  StartSeasonBlockBody,
  StartSeasonBlockResponse,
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

/** Changes the blocks still to come. */
export const changeSeasonBlocks = (
  body: ChangeSeasonBlocksBody
): Promise<SeasonPlanResponse> =>
  apiCall('/v2/season-plan/blocks', { method: 'PUT', body });

/** Starts the next block, in place of the program being followed. */
export const startSeasonBlock = (
  id: string,
  body: StartSeasonBlockBody
): Promise<StartSeasonBlockResponse> =>
  apiCall(`/v2/season-plan/blocks/${id}/start`, { method: 'POST', body });

export const skipSeasonBlock = (id: string): Promise<SeasonPlanResponse> =>
  apiCall(`/v2/season-plan/blocks/${id}/skip`, { method: 'POST', body: {} });
