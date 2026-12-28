import { apiFetch } from './apiClient';
import { postImageMultipart } from './imageUploadClient';
import type {
  CreateGymMachineBody,
  GymMachineListResponse,
  GymMachineResponse,
  UpdateGymMachineBody,
} from '@workspace/shared';

const SERVICE = 'Gym Machines API';

export const fetchGymMachines = (): Promise<GymMachineListResponse> =>
  apiFetch<GymMachineListResponse>({
    endpoint: '/api/v2/gym-machines',
    serviceName: SERVICE,
    operation: 'fetch gym machines',
  });

export const createGymMachine = (
  data: CreateGymMachineBody
): Promise<GymMachineResponse> =>
  apiFetch<GymMachineResponse>({
    endpoint: '/api/v2/gym-machines',
    method: 'POST',
    body: data,
    serviceName: SERVICE,
    operation: 'create gym machine',
  });

export const updateGymMachine = (
  id: string,
  data: UpdateGymMachineBody
): Promise<GymMachineResponse> =>
  apiFetch<GymMachineResponse>({
    endpoint: `/api/v2/gym-machines/${encodeURIComponent(id)}`,
    method: 'PUT',
    body: data,
    serviceName: SERVICE,
    operation: 'update gym machine',
  });

export const deleteGymMachine = (id: string): Promise<{ success: boolean }> =>
  apiFetch<{ success: boolean }>({
    endpoint: `/api/v2/gym-machines/${encodeURIComponent(id)}`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'delete gym machine',
  });

/** Sets (or replaces) a machine's photo from a local image file. */
export const setGymMachineImage = (
  id: string,
  uri: string
): Promise<GymMachineResponse> =>
  postImageMultipart<GymMachineResponse>({
    endpoint: `/api/v2/gym-machines/${encodeURIComponent(id)}/image`,
    serviceName: SERVICE,
    operation: 'set gym machine photo',
    fileField: 'image',
    newUris: [uri],
  });

export const deleteGymMachineImage = (
  id: string
): Promise<GymMachineResponse> =>
  apiFetch<GymMachineResponse>({
    endpoint: `/api/v2/gym-machines/${encodeURIComponent(id)}/image`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'remove gym machine photo',
  });
