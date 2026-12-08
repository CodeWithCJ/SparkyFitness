import { apiFetch } from './apiClient';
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
