import { api } from '@/api/api';
import type {
  CreateGymMachineBody,
  GymMachineListResponse,
  GymMachineResponse,
  UpdateGymMachineBody,
} from '@workspace/shared';

export const fetchGymMachines = async (): Promise<GymMachineListResponse> => {
  return api.get('/v2/gym-machines');
};

export const createGymMachine = async (
  data: CreateGymMachineBody
): Promise<GymMachineResponse> => {
  return api.post('/v2/gym-machines', { body: data });
};

export const updateGymMachine = async (
  id: string,
  data: UpdateGymMachineBody
): Promise<GymMachineResponse> => {
  return api.put(`/v2/gym-machines/${id}`, { body: data });
};

export const deleteGymMachine = async (
  id: string
): Promise<{ success: boolean }> => {
  return api.delete(`/v2/gym-machines/${id}`);
};

/** Sets (or replaces) a machine's photo. */
export const setGymMachineImage = async (
  id: string,
  file: File
): Promise<GymMachineResponse> => {
  const formData = new FormData();
  formData.append('image', file);
  return api.post(`/v2/gym-machines/${id}/image`, {
    body: formData,
    isFormData: true,
  });
};

export const deleteGymMachineImage = async (
  id: string
): Promise<GymMachineResponse> => {
  return api.delete(`/v2/gym-machines/${id}/image`);
};
