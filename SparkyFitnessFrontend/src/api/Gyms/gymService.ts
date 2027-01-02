import { apiCall } from '@/api/api';
import type {
  CreateGymBody,
  GymListResponse,
  GymResponse,
  UpdateGymBody,
} from '@workspace/shared';

/** A server from before saved gyms has no route: that reads as "no gyms". */
export const fetchGyms = async (): Promise<GymListResponse> =>
  (await apiCall<GymListResponse | null>('/v2/gyms', {
    method: 'GET',
    suppress404Toast: true,
  })) ?? [];

export const createGym = async (data: CreateGymBody): Promise<GymResponse> =>
  apiCall('/v2/gyms', { method: 'POST', body: data });

export const updateGym = async (
  id: string,
  data: UpdateGymBody
): Promise<GymResponse> =>
  apiCall(`/v2/gyms/${id}`, { method: 'PUT', body: data });

export const deleteGym = async (id: string): Promise<{ success: boolean }> =>
  apiCall(`/v2/gyms/${id}`, { method: 'DELETE' });
