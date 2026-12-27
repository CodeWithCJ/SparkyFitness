import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import type { CreateGymBody, UpdateGymBody } from '@workspace/shared';
import {
  createGym,
  deleteGym,
  fetchGyms,
  updateGym,
} from '@/api/Gyms/gymService';
import { gymKeys } from '@/api/keys/gyms';
import { gymMachineKeys } from '@/api/keys/gymMachines';

export const useGyms = (options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: gymKeys.lists(),
    queryFn: fetchGyms,
    enabled: options?.enabled ?? true,
    meta: {
      errorMessage: i18n.t('gyms.failedToLoad', 'Failed to load gyms.'),
    },
  });

const useInvalidateGyms = () => {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: gymKeys.all });
    // The first gym takes the machines; deleting one frees them.
    queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
    // Ranked alternatives depend on what a gym has.
    queryClient.invalidateQueries({ queryKey: ['exercises'] });
  };
};

export const useSaveGymMutation = () => {
  const invalidate = useInvalidateGyms();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }:
      | { id: string; data: UpdateGymBody }
      | { id?: undefined; data: CreateGymBody }) =>
      id ? updateGym(id, data) : createGym(data as CreateGymBody),
    onSuccess: invalidate,
    meta: {
      successMessage: i18n.t('gyms.saved', 'Gym saved.'),
      errorMessage: i18n.t('gyms.failedToSave', 'Failed to save gym.'),
    },
  });
};

export const useDeleteGymMutation = () => {
  const invalidate = useInvalidateGyms();
  return useMutation({
    mutationFn: (id: string) => deleteGym(id),
    onSuccess: invalidate,
    meta: {
      successMessage: i18n.t('gyms.deleted', 'Gym deleted.'),
      errorMessage: i18n.t('gyms.failedToDelete', 'Failed to delete gym.'),
    },
  });
};
