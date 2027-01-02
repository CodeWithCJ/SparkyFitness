import type {
  CreateGymBody,
  GymListResponse,
  GymResponse,
  UpdateGymBody,
} from '@workspace/shared';
import { cachedRead } from '../../offline/cachedRead';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';

const SERVICE = 'Gyms API';

/** An older server has no gyms route, which reads as "no gyms". */
export async function fetchGymsFromServer(): Promise<GymListResponse> {
  try {
    return await apiFetch<GymListResponse>({
      endpoint: '/api/v2/gyms',
      serviceName: SERVICE,
      operation: 'fetch gyms',
    });
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return [];
    throw error;
  }
}

/** The person's gyms, answered from the phone when the server is away. */
export const fetchGyms = (): Promise<GymListResponse> =>
  cachedRead(CACHE_COLLECTIONS.gyms, SINGLE_DOCUMENT_KEY, fetchGymsFromServer);

export const createGym = (data: CreateGymBody): Promise<GymResponse> =>
  apiFetch<GymResponse>({
    endpoint: '/api/v2/gyms',
    method: 'POST',
    body: data,
    serviceName: SERVICE,
    operation: 'create gym',
  });

export const updateGym = (
  id: string,
  data: UpdateGymBody
): Promise<GymResponse> =>
  apiFetch<GymResponse>({
    endpoint: `/api/v2/gyms/${encodeURIComponent(id)}`,
    method: 'PUT',
    body: data,
    serviceName: SERVICE,
    operation: 'update gym',
  });

export const deleteGym = (id: string): Promise<{ success: boolean }> =>
  apiFetch<{ success: boolean }>({
    endpoint: `/api/v2/gyms/${encodeURIComponent(id)}`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'delete gym',
  });
