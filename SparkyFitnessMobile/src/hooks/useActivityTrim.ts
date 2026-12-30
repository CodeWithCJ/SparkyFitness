import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { TrimActivityRequest } from '@workspace/shared';
import {
  fetchTrimState,
  trimActivity,
  undoTrim,
} from '../services/api/activityTrimApi';

export const useTrimState = (entryId: string) =>
  useQuery({
    queryKey: ['activityTrim', entryId],
    queryFn: () => fetchTrimState(entryId),
  });

export const useTrimActivity = (entryId: string) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // A trim moves the day's totals, records and training load along with this
  // activity, so everything read from the diary is out of date.
  const options = {
    onSuccess: () => queryClient.invalidateQueries(),
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('trimActivity.failed', {
          defaultValue: 'Could not change the activity.',
        }),
      });
    },
  };
  return {
    trim: useMutation({
      mutationFn: (body: TrimActivityRequest) => trimActivity(entryId, body),
      ...options,
    }),
    undo: useMutation({
      mutationFn: () => undoTrim(entryId),
      ...options,
    }),
  };
};
