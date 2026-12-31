import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateRaceBody, UpdateRaceBody } from '@workspace/shared';
import {
  createRace,
  deleteRace,
  dismissRacePrompt,
  fetchRaceRuns,
  fetchRaces,
  updateRace,
} from '../services/api/racesApi';
import { raceRunsQueryKey, racesQueryKey, runGoalsQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export function useRaces() {
  const query = useQuery({
    queryKey: racesQueryKey,
    queryFn: fetchRaces,
    staleTime: 0,
  });
  useRefetchOnFocus(query.refetch, true);
  return query;
}

export function useRaceRuns(date: string | null) {
  return useQuery({
    queryKey: raceRunsQueryKey(date ?? ''),
    queryFn: () => fetchRaceRuns(date!),
    enabled: date !== null,
    staleTime: 0,
  });
}

export function useRaceMutations() {
  const queryClient = useQueryClient();
  // The running goals count down to one of these races.
  const onSuccess = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: racesQueryKey }),
      queryClient.invalidateQueries({ queryKey: runGoalsQueryKey }),
    ]);
  return {
    create: useMutation({
      mutationFn: (body: CreateRaceBody) => createRace(body),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, body }: { id: string; body: UpdateRaceBody }) =>
        updateRace(id, body),
      onSuccess,
    }),
    remove: useMutation({ mutationFn: deleteRace, onSuccess }),
    dismissPrompt: useMutation({ mutationFn: dismissRacePrompt, onSuccess }),
  };
}
