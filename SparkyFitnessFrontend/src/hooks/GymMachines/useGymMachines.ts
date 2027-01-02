import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import type {
  CreateGymMachineBody,
  GymMachineKind,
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
import { useInvalidateExerciseEquipmentLinks } from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';

const failedToSave = (kind: GymMachineKind) =>
  kind === 'fixed_weight'
    ? i18n.t('fixedWeights.failedToSave', 'Failed to save the fixed weights.')
    : i18n.t('machines.failedToSave', 'Failed to save machine.');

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

/** Only the messages differ: fixed weights are rows of the same list. */
export const useCreateGymMachineMutation = (
  kind: GymMachineKind = 'machine'
) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateGymMachineBody) => createGymMachine(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
    },
    meta: {
      successMessage:
        kind === 'fixed_weight'
          ? i18n.t('fixedWeights.added', 'Fixed weights added.')
          : i18n.t('machines.added', 'Machine added.'),
      errorMessage: failedToSave(kind),
    },
  });
};

export const useUpdateGymMachineMutation = (
  kind: GymMachineKind = 'machine'
) => {
  const queryClient = useQueryClient();
  const invalidateLinks = useInvalidateExerciseEquipmentLinks();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateGymMachineBody }) =>
      updateGymMachine(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      // Presets carry the machine's name and settings.
      queryClient.invalidateQueries({ queryKey: presetKeys.all });
      // Switching plate loading changes whether linked exercises count it.
      invalidateLinks();
    },
    meta: {
      successMessage:
        kind === 'fixed_weight'
          ? i18n.t('fixedWeights.updated', 'Fixed weights updated.')
          : i18n.t('machines.updated', 'Machine updated.'),
      errorMessage: failedToSave(kind),
    },
  });
};

export const useDeleteGymMachineMutation = (
  kind: GymMachineKind = 'machine'
) => {
  const queryClient = useQueryClient();
  const invalidateLinks = useInvalidateExerciseEquipmentLinks();
  return useMutation({
    mutationFn: (id: string) => deleteGymMachine(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: gymMachineKeys.all });
      // Linked preset exercises and exercise links lose the machine.
      queryClient.invalidateQueries({ queryKey: presetKeys.all });
      invalidateLinks();
    },
    meta: {
      successMessage:
        kind === 'fixed_weight'
          ? i18n.t('fixedWeights.deleted', 'Fixed weights deleted.')
          : i18n.t('machines.deleted', 'Machine deleted.'),
      errorMessage:
        kind === 'fixed_weight'
          ? i18n.t(
              'fixedWeights.failedToDelete',
              'Failed to delete the fixed weights.'
            )
          : i18n.t('machines.failedToDelete', 'Failed to delete machine.'),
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
