import { useCallback, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  copyFoodEntries,
  type CopyFoodEntriesPayload,
} from '../services/api/foodEntriesApi';
import { invalidateFoodCache } from './invalidateFoodCache';
import { getActiveServerConfig } from '../services/storage';

interface UseCopyFoodEntriesOptions {
  onSuccess?: (payload: CopyFoodEntriesPayload) => void;
  /** After a copy to several days, with the days that were copied. */
  onManySuccess?: (copiedDates: string[]) => void;
}

/** The most days one meal is copied to at once (#2920). */
export const COPY_MEAL_MAX_DAYS = 31;

export function useCopyFoodEntries(options?: UseCopyFoodEntriesOptions) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (payload: CopyFoodEntriesPayload) => copyFoodEntries(payload),
    onSuccess: (_data, payload) => {
      // Only the target day changes; the source day is left untouched.
      invalidateFoodCache(queryClient, payload.targetDate);
      Toast.show({
        type: 'success',
        text1: t('foodEntryCopy.success', { defaultValue: 'Meal copied' }),
      });
      options?.onSuccess?.(payload);
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('foodEntryCopy.failed', {
          defaultValue: 'Failed to copy meal',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    },
  });

  // #2920: one meal to several days. The server copies to one day per call,
  // so the days go one after another; a day that fails does not stop the
  // rest, and the toast names the days that failed.
  const [isCopyingMany, setIsCopyingMany] = useState(false);
  const copyMealToDays = useCallback(
    async (payloads: CopyFoodEntriesPayload[]) => {
      if (payloads.length === 0) return;
      setIsCopyingMany(true);
      const copied: string[] = [];
      const failed: string[] = [];
      try {
        // Every day goes to the account the copy started for, even if the
        // active account changes part-way through.
        // null: the account could not be read; nothing is sent.
        const serverConfig = await getActiveServerConfig().then(
          (config) => config ?? undefined,
          () => null
        );
        if (serverConfig === null) {
          Toast.show({
            type: 'error',
            text1: t('foodEntryCopy.failed', {
              defaultValue: 'Failed to copy meal',
            }),
            text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
          });
          return;
        }
        for (const payload of payloads.slice(0, COPY_MEAL_MAX_DAYS)) {
          try {
            await copyFoodEntries(payload, serverConfig);
            copied.push(payload.targetDate);
            invalidateFoodCache(queryClient, payload.targetDate);
          } catch {
            failed.push(payload.targetDate);
          }
        }
      } finally {
        setIsCopyingMany(false);
      }
      if (failed.length === 0) {
        Toast.show({
          type: 'success',
          text1: t('foodEntryCopy.successDays', {
            defaultValue: 'Meal copied to {{count}} days',
            count: copied.length,
          }),
        });
      } else {
        Toast.show({
          type: 'error',
          text1: t('foodEntryCopy.failedDays', {
            defaultValue: 'Copied to {{copied}} of {{total}} days',
            copied: copied.length,
            total: copied.length + failed.length,
          }),
          text2: t('foodEntryCopy.failedDaysList', {
            defaultValue: 'Not copied: {{days}}',
            days: failed.join(', '),
          }),
        });
      }
      if (copied.length > 0) options?.onManySuccess?.(copied);
    },
    [options, queryClient, t]
  );

  return {
    copyMeal: mutation.mutate,
    copyMealToDays,
    isPending: mutation.isPending || isCopyingMany,
  };
}
