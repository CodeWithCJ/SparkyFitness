import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
} from '../services/api/gymMachinesApi';
import { gymMachinesQueryKey } from './queryKeys';
import { invalidateWorkoutPresetCaches } from './useWorkoutPresetMutations';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { invalidateEquipmentNameCaches } from './useExerciseMutations';
import Toast from 'react-native-toast-message';
import i18n from '../localization/i18n';

/** The person's gym machines (#3990). */
export function useGymMachines(options?: { enabled?: boolean }) {
  const query = useQuery({
    queryKey: [...gymMachinesQueryKey],
    queryFn: fetchGymMachines,
    enabled: options?.enabled ?? true,
  });

  useRefetchOnFocus(query.refetch, options?.enabled ?? true);

  return {
    machines: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    /** Set by a read in flight; a cached list may be older than it. */
    isFetching: query.isFetching,
    isSuccess: query.isSuccess,
    /** When the list was last read from the server (ms since epoch). */
    dataUpdatedAt: query.dataUpdatedAt,
    refetch: query.refetch,
  };
}

export function useGymMachineMutations() {
  const queryClient = useQueryClient();
  const refreshMachines = () => {
    void queryClient.invalidateQueries({ queryKey: [...gymMachinesQueryKey] });
  };
  // Presets carry the machine's name and settings, and lose the link when
  // the machine is deleted.
  const refreshMachinesAndPresets = () => {
    refreshMachines();
    invalidateWorkoutPresetCaches(queryClient);
  };

  const createMutation = useMutation({
    mutationFn: (data: CreateGymMachineBody) => createGymMachine(data),
    onSuccess: (saved) => {
      refreshMachines();
      // A plate-loaded machine's name counts as equipment for exercises.
      if (saved.plate_loaded) invalidateEquipmentNameCaches(queryClient);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateGymMachineBody }) =>
      updateGymMachine(id, data),
    onSuccess: (saved) => {
      refreshMachinesAndPresets();
      // A plate-loaded machine's name counts as equipment for exercises (the
      // switch may have just changed), and a renamed one was renamed in
      // exercise equipment too.
      invalidateEquipmentNameCaches(queryClient);
      const renamed = saved.exercises_renamed ?? 0;
      if (renamed > 0) {
        Toast.show({
          type: 'success',
          text1: i18n.t('machines.exercisesRenamed', {
            count: renamed,
            defaultValue: 'Updated the machine name in {{count}} exercises.',
            defaultValue_one: 'Updated the machine name in {{count}} exercise.',
            defaultValue_other:
              'Updated the machine name in {{count}} exercises.',
          }),
        });
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteGymMachine(id),
    onSuccess: () => {
      refreshMachinesAndPresets();
      // A plate-loaded machine's name no longer counts as equipment.
      invalidateEquipmentNameCaches(queryClient);
    },
  });

  // Presets carry the machine's photo too, so both caches are refreshed.
  const setImageMutation = useMutation({
    mutationFn: ({ id, uri }: { id: string; uri: string }) =>
      setGymMachineImage(id, uri),
    onSuccess: refreshMachinesAndPresets,
  });

  const removeImageMutation = useMutation({
    mutationFn: (id: string) => deleteGymMachineImage(id),
    onSuccess: refreshMachinesAndPresets,
  });

  return {
    createMutation,
    updateMutation,
    deleteMutation,
    setImageMutation,
    removeImageMutation,
  };
}
