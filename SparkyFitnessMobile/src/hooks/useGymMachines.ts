import { useCallback } from 'react';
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
import { invalidateEquipmentLinkCaches } from './useExerciseMutations';

/** The person's gym machines (#3990). */
export function useGymMachines(options?: { enabled?: boolean }) {
  const query = useQuery({
    queryKey: [...gymMachinesQueryKey],
    queryFn: fetchGymMachines,
    enabled: options?.enabled ?? true,
  });

  // Every card on a workout screen calls this hook, so a focus refresh must
  // join a read already on its way instead of cancelling and restarting it,
  // or each card sends its own request.
  const { refetch } = query;
  const refetchShared = useCallback(
    () => void refetch({ cancelRefetch: false }),
    [refetch]
  );
  useRefetchOnFocus(refetchShared, options?.enabled ?? true);

  return {
    machines: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    /** The first read failed, so the list is unknown (not empty). */
    isLoadingError: query.isLoadingError,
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
    onSuccess: refreshMachines,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateGymMachineBody }) =>
      updateGymMachine(id, data),
    onSuccess: () => {
      refreshMachinesAndPresets();
      // Switching plate loading changes whether linked exercises count it.
      invalidateEquipmentLinkCaches(queryClient);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteGymMachine(id),
    onSuccess: () => {
      refreshMachinesAndPresets();
      // Exercise links to the machine are removed with it.
      invalidateEquipmentLinkCaches(queryClient);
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
