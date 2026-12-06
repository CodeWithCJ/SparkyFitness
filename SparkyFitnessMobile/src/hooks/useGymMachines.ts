import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateGymMachineBody,
  UpdateGymMachineBody,
} from '@workspace/shared';
import {
  createGymMachine,
  deleteGymMachine,
  fetchGymMachines,
  updateGymMachine,
} from '../services/api/gymMachinesApi';
import { gymMachinesQueryKey } from './queryKeys';
import { invalidateWorkoutPresetCaches } from './useWorkoutPresetMutations';
import { useRefetchOnFocus } from './useRefetchOnFocus';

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
    onSuccess: refreshMachines,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateGymMachineBody }) =>
      updateGymMachine(id, data),
    onSuccess: refreshMachinesAndPresets,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteGymMachine(id),
    onSuccess: refreshMachinesAndPresets,
  });

  return { createMutation, updateMutation, deleteMutation };
}
