import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listTestEntries,
  createTestEntry,
  updateTestEntry,
  deleteTestEntry,
} from '../services/api/cycleApi';
import { cycleTestsQueryKey, cycleFertilityQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import type {
  CycleTestEntryBody,
  SharedCycleTestEntry,
} from '@workspace/shared';

export function useCycleTests(startDate: string, endDate: string) {
  const query = useQuery<SharedCycleTestEntry[]>({
    queryKey: [...cycleTestsQueryKey, startDate, endDate],
    queryFn: () => listTestEntries(startDate, endDate),
  });

  useRefetchOnFocus(query.refetch);

  return {
    tests: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCycleTestMutations() {
  const queryClient = useQueryClient();

  // A test moves the ovulation estimate, so everything built on it reloads.
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: cycleTestsQueryKey });
    queryClient.invalidateQueries({ queryKey: cycleFertilityQueryKey });
    queryClient.invalidateQueries({ queryKey: ['cycleOverview'] });
    queryClient.invalidateQueries({ queryKey: ['cycleInsights'] });
  };

  const createMutation = useMutation({
    mutationFn: (body: CycleTestEntryBody) => createTestEntry(body),
    onSuccess: invalidate,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: CycleTestEntryBody }) =>
      updateTestEntry(id, body),
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation<void, Error, string>({
    mutationFn: (id) => deleteTestEntry(id),
    onSuccess: invalidate,
  });

  return {
    createTestEntryAsync: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    updateTestEntryAsync: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,
    deleteTestEntryAsync: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,
  };
}
