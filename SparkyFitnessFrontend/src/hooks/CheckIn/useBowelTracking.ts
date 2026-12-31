import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  CreateBowelMovementBody,
  UpdateBowelMovementBody,
} from '@workspace/shared';
import {
  createBowelMovement,
  deleteBowelMovement,
  fetchBowelContext,
  fetchBowelDaySummary,
  fetchBowelHistory,
  fetchBowelImportPreview,
  importBowelFromSymptoms,
  markNoBowelMovement,
  unmarkNoBowelMovement,
  updateBowelMovement,
} from '@/api/CheckIn/bowelTrackingService';
import { bowelTrackingKeys } from '@/api/keys/checkin';

export const useBowelDaySummary = (date: string) =>
  useQuery({
    queryKey: bowelTrackingKeys.daySummary(date),
    queryFn: () => fetchBowelDaySummary(date),
    enabled: Boolean(date),
  });

export const useBowelHistory = (startDate: string, endDate: string) =>
  useQuery({
    queryKey: bowelTrackingKeys.history(startDate, endDate),
    queryFn: () => fetchBowelHistory(startDate, endDate),
    enabled: Boolean(startDate && endDate),
  });

export const useBowelContext = (ids: string[], enabled: boolean) =>
  useQuery({
    queryKey: bowelTrackingKeys.context(ids),
    queryFn: () => fetchBowelContext(ids),
    enabled: enabled && ids.length > 0,
  });

export const useBowelImportPreview = (enabled: boolean) =>
  useQuery({
    queryKey: bowelTrackingKeys.importPreview(),
    queryFn: fetchBowelImportPreview,
    enabled,
  });

// Every write can change the day's counts, the last movement and the history,
// so the whole family is refreshed.
const useInvalidateBowel = () => {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: bowelTrackingKeys.all }),
      // Custom reports can plot movements, so their data is stale too.
      queryClient.invalidateQueries({
        queryKey: ['reports', 'customReportData'],
      }),
    ]);
};

export const useCreateBowelMovementMutation = () => {
  const { t } = useTranslation();
  const invalidate = useInvalidateBowel();
  return useMutation({
    mutationFn: (data: CreateBowelMovementBody) => createBowelMovement(data),
    onSuccess: invalidate,
    meta: {
      errorMessage: t('bowel.errors.save', 'Could not save the entry.'),
    },
  });
};

export const useUpdateBowelMovementMutation = () => {
  const { t } = useTranslation();
  const invalidate = useInvalidateBowel();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateBowelMovementBody }) =>
      updateBowelMovement(id, data),
    onSuccess: invalidate,
    meta: {
      errorMessage: t('bowel.errors.save', 'Could not save the entry.'),
    },
  });
};

export const useDeleteBowelMovementMutation = () => {
  const { t } = useTranslation();
  const invalidate = useInvalidateBowel();
  return useMutation({
    mutationFn: (id: string) => deleteBowelMovement(id),
    onSuccess: invalidate,
    meta: {
      errorMessage: t('bowel.errors.delete', 'Could not delete the entry.'),
    },
  });
};

/** `marked` true marks the day "no movement", false removes the mark. */
export const useNoBowelMovementMutation = () => {
  const { t } = useTranslation();
  const invalidate = useInvalidateBowel();
  return useMutation({
    mutationFn: ({ date, marked }: { date: string; marked: boolean }) =>
      marked ? markNoBowelMovement(date) : unmarkNoBowelMovement(date),
    onSuccess: invalidate,
    meta: {
      errorMessage: t('bowel.errors.save', 'Could not save the entry.'),
    },
  });
};

export const useImportBowelMutation = () => {
  const { t } = useTranslation();
  const invalidate = useInvalidateBowel();
  return useMutation({
    mutationFn: importBowelFromSymptoms,
    onSuccess: invalidate,
    meta: {
      errorMessage: t('bowel.errors.import', 'Could not copy the entries.'),
    },
  });
};
