import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import type {
  CreateGymMachineBody,
  UpdateGymMachineBody,
} from '@workspace/shared';
import {
  createGymMachine,
  deleteGymMachine,
  deleteGymMachineImage,
  fetchGymMachines,
  setGymMachineImage,
  updateGymMachine,
} from '@/api/GymMachines/gymMachineService';
import { gymMachineKeys } from '@/api/keys/gymMachines';
import { presetKeys } from '@/api/keys/exercises';
import { toast } from '@/hooks/use-toast';
import { useExerciseInvalidation } from '@/hooks/useInvalidateKeys';

export const useGymMachines = (options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: gymMachineKeys.lists(),
    queryFn: fetchGymMachines,
    enabled: options?.enabled ?? true,
    meta: {
      errorMessage: i18n.t('machines.failedToLoad', 'Failed to load machines.'),
    },
  });

/**
 * Cancels machine list reads still in flight, so the next read starts fresh.
 * `refetch` alone joins a running read while nothing is cached yet.
 */
export const useCancelGymMachineListReads = () => {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.cancelQueries({ queryKey: gymMachineKeys.lists() }),
    [queryClient]
  );
};

export const useCreateGymMachineMutation = () => {
  const queryClient = useQueryClient();
  const invalidateExercises = useExerciseInvalidation();
  return useMutation({
    mutationFn: (data: CreateGymMachineBody) => createGymMachine(data),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      // A plate-loaded machine's name counts as equipment for exercises.
      if (saved.plate_loaded) invalidateExercises();
    },
    meta: {
      successMessage: i18n.t('machines.added', 'Machine added.'),
      errorMessage: i18n.t('machines.failedToSave', 'Failed to save machine.'),
    },
  });
};

export const useUpdateGymMachineMutation = () => {
  const queryClient = useQueryClient();
  const invalidateExercises = useExerciseInvalidation();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateGymMachineBody }) =>
      updateGymMachine(id, data),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      // Presets carry the machine's name and settings.
      queryClient.invalidateQueries({ queryKey: presetKeys.all });
      // A plate-loaded machine's name counts as equipment for exercises (the
      // switch may have just changed), and a renamed one was renamed in
      // exercise equipment too.
      invalidateExercises();
      const renamed = saved.exercises_renamed ?? 0;
      if (renamed > 0) {
        toast({
          description: i18n.t('machines.exercisesRenamed', {
            count: renamed,
            defaultValue: 'Updated the machine name in {{count}} exercises.',
            defaultValue_one: 'Updated the machine name in {{count}} exercise.',
            defaultValue_other:
              'Updated the machine name in {{count}} exercises.',
          }),
        });
      }
    },
    meta: {
      successMessage: i18n.t('machines.updated', 'Machine updated.'),
      errorMessage: i18n.t('machines.failedToSave', 'Failed to save machine.'),
    },
  });
};

export const useDeleteGymMachineMutation = () => {
  const queryClient = useQueryClient();
  const invalidateExercises = useExerciseInvalidation();
  return useMutation({
    mutationFn: (id: string) => deleteGymMachine(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      // Linked preset exercises lose the link, and a plate-loaded machine's
      // name no longer counts as equipment (this also refreshes presets).
      invalidateExercises();
    },
    meta: {
      successMessage: i18n.t('machines.deleted', 'Machine deleted.'),
      errorMessage: i18n.t(
        'machines.failedToDelete',
        'Failed to delete machine.'
      ),
    },
  });
};

export const useSetGymMachineImageMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      setGymMachineImage(id, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      // Presets carry the machine's photo.
      queryClient.invalidateQueries({ queryKey: presetKeys.all });
    },
    meta: {
      errorMessage: i18n.t(
        'machines.failedToSavePhoto',
        'Failed to save the photo.'
      ),
    },
  });
};

export const useDeleteGymMachineImageMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteGymMachineImage(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      queryClient.invalidateQueries({ queryKey: presetKeys.all });
    },
    meta: {
      errorMessage: i18n.t(
        'machines.failedToSavePhoto',
        'Failed to save the photo.'
      ),
    },
  });
};
