import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  fetchMindfulnessDaySummary,
  createMindfulnessSession,
  updateMindfulnessSession,
  deleteMindfulnessSession,
  fetchBreathingPatterns,
  saveBreathingPattern,
  deleteBreathingPattern,
} from '@/api/CheckIn/mindfulnessService';
import { mindfulnessKeys } from '@/api/keys/checkin';
import type {
  CreateMindfulnessSessionBody,
  SaveBreathingPatternBody,
  UpdateMindfulnessSessionBody,
} from '@workspace/shared';

export const useMindfulnessDaySummary = (date: string) => {
  return useQuery({
    queryKey: mindfulnessKeys.daySummary(date),
    queryFn: () => fetchMindfulnessDaySummary(date),
    enabled: Boolean(date),
  });
};

export const useCreateMindfulnessSessionMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMindfulnessSessionBody) =>
      createMindfulnessSession(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: mindfulnessKeys.all });
    },
  });
};

export const useUpdateMindfulnessSessionMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: UpdateMindfulnessSessionBody;
    }) => updateMindfulnessSession(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: mindfulnessKeys.all });
    },
  });
};

export const useDeleteMindfulnessSessionMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteMindfulnessSession(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: mindfulnessKeys.all });
    },
  });
};

/** The person's saved breathing patterns, read only while the guide is open. */
export const useBreathingPatterns = ({ enabled }: { enabled: boolean }) =>
  useQuery({
    queryKey: mindfulnessKeys.breathingPatterns(),
    queryFn: fetchBreathingPatterns,
    select: (data) => data.patterns,
    enabled,
  });

export const useSaveBreathingPatternMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: SaveBreathingPatternBody) => saveBreathingPattern(data),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: mindfulnessKeys.breathingPatterns(),
      }),
    meta: {
      errorMessage: t(
        'mindfulness.pacer.saveError',
        'Could not save the pattern.'
      ),
    },
  });
};

export const useDeleteBreathingPatternMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteBreathingPattern(id),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: mindfulnessKeys.breathingPatterns(),
      }),
    meta: {
      errorMessage: t(
        'mindfulness.pacer.deleteError',
        'Could not delete the pattern.'
      ),
    },
  });
};
