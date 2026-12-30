import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateInjuryBody,
  CreateInjuryCheckinBody,
  UpdateInjuryBody,
} from '@workspace/shared';
import {
  addInjuryCheckin,
  createInjury,
  deleteInjury,
  deleteInjuryCheckin,
  fetchInjuries,
  fetchInjury,
  updateInjury,
} from '../services/api/injuriesApi';
import { injuriesQueryKey, injuryQueryKey } from './queryKeys';

export function useInjuries(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: injuriesQueryKey,
    queryFn: fetchInjuries,
    enabled: options.enabled ?? true,
  });
}

export function useInjury(id: string) {
  return useQuery({
    queryKey: injuryQueryKey(id),
    queryFn: () => fetchInjury(id),
  });
}

function useInjuryMutation<TArgs, TResult>(
  mutationFn: (args: TArgs) => Promise<TResult>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: injuriesQueryKey }),
  });
}

export const useSaveInjury = () =>
  useInjuryMutation(
    ({
      id,
      body,
    }: {
      id?: string;
      body: CreateInjuryBody | UpdateInjuryBody;
    }) => (id ? updateInjury(id, body) : createInjury(body as CreateInjuryBody))
  );

export const useDeleteInjury = () =>
  useInjuryMutation((id: string) => deleteInjury(id));

export const useDeleteInjuryCheckin = () =>
  useInjuryMutation(
    ({ injuryId, checkinId }: { injuryId: string; checkinId: string }) =>
      deleteInjuryCheckin(injuryId, checkinId)
  );

export const useAddInjuryCheckin = () =>
  useInjuryMutation(
    ({ injuryId, body }: { injuryId: string; body: CreateInjuryCheckinBody }) =>
      addInjuryCheckin(injuryId, body)
  );
