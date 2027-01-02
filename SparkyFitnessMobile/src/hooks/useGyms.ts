import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateGymBody, UpdateGymBody } from '@workspace/shared';
import {
  createGym,
  deleteGym,
  fetchGyms,
  updateGym,
} from '../services/api/gymsApi';
import {
  exerciseAlternativesQueryKeyRoot,
  gymMachinesQueryKey,
  gymsQueryKey,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/** The places the person trains. */
export function useGyms() {
  const query = useQuery({
    queryKey: [...gymsQueryKey],
    queryFn: fetchGyms,
  });

  return {
    gyms: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** Screens that list gyms read them again when they come back into view. */
export function useRefreshGymsOnFocus(refetch: () => unknown) {
  useRefetchOnFocus(refetch, true);
}

export function useGymMutations() {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [...gymsQueryKey] });
    // The first gym takes the machines; deleting one unlinks them.
    void queryClient.invalidateQueries({ queryKey: [...gymMachinesQueryKey] });
    // What fits a gym depends on its equipment.
    void queryClient.invalidateQueries({
      queryKey: [...exerciseAlternativesQueryKeyRoot],
    });
  };

  const createMutation = useMutation({
    mutationFn: (data: CreateGymBody) => createGym(data),
    onSuccess: refresh,
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateGymBody }) =>
      updateGym(id, data),
    onSuccess: refresh,
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteGym(id),
    onSuccess: refresh,
  });

  return { createMutation, updateMutation, deleteMutation };
}
