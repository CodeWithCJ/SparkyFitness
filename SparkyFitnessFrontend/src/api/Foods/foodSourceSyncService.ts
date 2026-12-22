import {
  activeFoodSourceSyncResponseSchema,
  foodSourceRefreshResultSchema,
  foodSourceSyncJobResponseSchema,
  type ActiveFoodSourceSyncResponse,
  type FoodSourceRefreshResult,
  type FoodSourceSyncJobResponse,
} from '@workspace/shared';
import { apiCall } from '../api';

export interface StartFoodSourceSyncPayload {
  foodIds: string[];
  updateDiaryEntries: boolean;
  syncDiaryPhotos: boolean;
}

/** Starts a bulk "Sync from source" job, or returns the active job. */
export const startFoodSourceSync = async (
  payload: StartFoodSourceSyncPayload
): Promise<FoodSourceSyncJobResponse> => {
  const response = await apiCall('/foods/source-sync', {
    method: 'POST',
    body: {
      food_ids: payload.foodIds,
      update_diary_entries: payload.updateDiaryEntries,
      sync_diary_photos: payload.syncDiaryPhotos,
    },
  });
  return foodSourceSyncJobResponseSchema.parse(response);
};

export interface SyncFoodFromSourcePayload {
  foodId: string;
  updateDiaryEntries: boolean;
}

/**
 * Syncs one food from its source right away (the same rules as a bulk job)
 * and reports what changed. The food is saved by the server.
 */
export const syncFoodFromSource = async (
  payload: SyncFoodFromSourcePayload
): Promise<FoodSourceRefreshResult> => {
  const response = await apiCall(
    `/foods/${encodeURIComponent(payload.foodId)}/refresh-from-source`,
    {
      method: 'POST',
      body: { update_diary_entries: payload.updateDiaryEntries },
    }
  );
  return foodSourceRefreshResultSchema.parse(response);
};

/** The person's queued or running sync job, if any. */
export const getActiveFoodSourceSync =
  async (): Promise<ActiveFoodSourceSyncResponse> => {
    const response = await apiCall('/foods/source-sync/active', {
      method: 'GET',
    });
    return activeFoodSourceSyncResponseSchema.parse(response);
  };

export const getFoodSourceSyncJob = async (
  jobId: string
): Promise<FoodSourceSyncJobResponse> => {
  const response = await apiCall(
    `/foods/source-sync/${encodeURIComponent(jobId)}`,
    { method: 'GET' }
  );
  return foodSourceSyncJobResponseSchema.parse(response);
};

export const cancelFoodSourceSync = async (
  jobId: string
): Promise<FoodSourceSyncJobResponse> => {
  const response = await apiCall(
    `/foods/source-sync/${encodeURIComponent(jobId)}/cancel`,
    { method: 'POST' }
  );
  return foodSourceSyncJobResponseSchema.parse(response);
};
