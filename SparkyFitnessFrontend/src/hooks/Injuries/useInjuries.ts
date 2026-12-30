import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import i18n from 'i18next';
import * as injuryApi from '@/api/Injuries/injuriesApi';
import { injuryKeys } from '@/api/keys/injuries';
import type {
  CreateInjuryBody,
  CreateInjuryCheckinBody,
  UpdateInjuryBody,
} from '@workspace/shared';

const invalidate = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: injuryKeys.all });

const saveError = () => ({
  errorMessage: i18n.t('injuries.saveFailed', 'Could not save'),
});

export const useInjuries = (enabled = true) =>
  useQuery({
    queryKey: injuryKeys.list(),
    queryFn: injuryApi.listInjuries,
    enabled,
  });

export const useInjury = (id: string) =>
  useQuery({
    queryKey: injuryKeys.detail(id),
    queryFn: () => injuryApi.getInjury(id),
  });

export const useCreateInjury = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateInjuryBody) => injuryApi.createInjury(body),
    onSuccess: () => invalidate(queryClient),
    meta: saveError(),
  });
};

export const useUpdateInjury = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateInjuryBody }) =>
      injuryApi.updateInjury(id, body),
    onSuccess: () => invalidate(queryClient),
    meta: saveError(),
  });
};

export const useDeleteInjury = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => injuryApi.deleteInjury(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: injuryKeys.detail(id) });
      return invalidate(queryClient);
    },
    meta: saveError(),
  });
};

export const useAddInjuryCheckin = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      injuryId,
      body,
    }: {
      injuryId: string;
      body: CreateInjuryCheckinBody;
    }) => injuryApi.addInjuryCheckin(injuryId, body),
    onSuccess: () => invalidate(queryClient),
    meta: saveError(),
  });
};

export const useDeleteInjuryCheckin = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      injuryId,
      checkinId,
    }: {
      injuryId: string;
      checkinId: string;
    }) => injuryApi.deleteInjuryCheckin(injuryId, checkinId),
    onSuccess: () => invalidate(queryClient),
    meta: saveError(),
  });
};
