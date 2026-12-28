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
import { startedOn } from '@/utils/queryOwner';
import type {
  BreathingPatternResponse,
  BreathingPatternsResponse,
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

const withSavedPattern = (
  old: BreathingPatternsResponse | undefined,
  saved: BreathingPatternResponse
): BreathingPatternsResponse | undefined =>
  old && {
    ...old,
    patterns: [...old.patterns.filter(({ id }) => id !== saved.id), saved],
  };

export const useSaveBreathingPatternMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: SaveBreathingPatternBody) => saveBreathingPattern(data),
    onMutate: () => startedOn(queryClient, mindfulnessKeys.breathingPatterns()),
    onSuccess: (saved, _data, started) => {
      // A save made for a profile no longer on screen is not shown on this one.
      if (!started?.isCurrent()) return;
      // The saved pattern joins the list now, so choosing it does not depend on
      // the refresh below succeeding.
      queryClient.setQueryData<BreathingPatternsResponse>(
        mindfulnessKeys.breathingPatterns(),
        (old) => withSavedPattern(old, saved)
      );
      return queryClient.invalidateQueries({
        queryKey: mindfulnessKeys.breathingPatterns(),
      });
    },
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
