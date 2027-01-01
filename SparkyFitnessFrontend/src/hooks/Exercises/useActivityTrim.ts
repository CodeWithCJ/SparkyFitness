import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TrimActivityRequest } from '@workspace/shared';
import {
  getTrimState,
  trimActivity,
  undoTrim,
} from '@/api/Exercises/activityTrim';

const trimKey = (entryId: string) => ['activityTrim', entryId] as const;

export const useTrimState = (entryId: string) =>
  useQuery({
    queryKey: trimKey(entryId),
    queryFn: () => getTrimState(entryId),
  });

export const useTrimActivity = (entryId: string) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // A trim moves the day's totals, records and training load along with the
  // report, so everything read from the diary is out of date.
  const onSuccess = () => queryClient.invalidateQueries();
  const meta = {
    errorMessage: t('reports.trim.failed', 'Could not change the activity.'),
  };
  return {
    trim: useMutation({
      mutationFn: (body: TrimActivityRequest) => trimActivity(entryId, body),
      onSuccess,
      meta,
    }),
    undo: useMutation({
      mutationFn: () => undoTrim(entryId),
      onSuccess,
      meta,
    }),
  };
};
