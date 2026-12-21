import {
  activeFoodSourceSyncResponseSchema,
  foodSourceSyncJobResponseSchema,
  type ActiveFoodSourceSyncResponse,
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
