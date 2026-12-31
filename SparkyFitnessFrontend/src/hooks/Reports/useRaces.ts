import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateRaceBody, UpdateRaceBody } from '@workspace/shared';
import { reportKeys } from '@/api/keys/reports';
import {
  createRace,
  deleteRace,
  dismissRacePrompt,
  getRaceRuns,
  getRaces,
  updateRace,
} from '@/api/Reports/racesApi';
import { useAuth } from '@/hooks/useAuth';

export const useRaces = () => {
  const userId = useAuth().user?.activeUserId;
  return useQuery({
    queryKey: reportKeys.races(userId),
    queryFn: getRaces,
  });
};

export const useRaceRuns = (date: string) => {
  const userId = useAuth().user?.activeUserId;
  return useQuery({
    queryKey: reportKeys.raceRuns(date, userId),
    queryFn: () => getRaceRuns(date),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
};

export const useRaceMutations = () => {
  const queryClient = useQueryClient();
  const onSuccess = () =>
    queryClient.invalidateQueries({ queryKey: reportKeys.allRaces });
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
};
