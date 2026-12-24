import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  runMealCopy,
  describeMealCopy,
  mealCopyDates,
  UnconfirmedMealCopy,
  type MealCopyChoice,
  type MealCopyRequest,
  type MealCopySelection,
} from '@workspace/shared';
import { accountGeneration } from '../offline/accountGeneration';
import { newUuid } from '../utils/ids';
import { getDeviceTimezone } from '../utils/dateUtils';
import { getMealTypeLabels } from '../utils/mealNutrition';
import {
  canCopyMealsAtomically,
  submitMealCopy,
} from '../services/api/foodEntriesApi';
import { ApiError } from '../services/api/errors';
import { getActiveServerConfig, type ServerConfig } from '../services/storage';
import { serverOnScreen } from './serverOnScreen';
import { invalidateFoodCache } from './invalidateFoodCache';
import { mealTypesQueryKey, profileQueryKey } from './queryKeys';
import type { MealType } from '../types/mealTypes';
import { useProfile } from './useProfile';

export class LegacyCopyFailure extends Error {
  constructor(
    readonly failed: string[],
    readonly unconfirmed: string[],
    readonly copied: string[]
  ) {
    super('Legacy copy incomplete');
  }
}
interface Options {
  onSuccess?: (request: MealCopySelection) => void;
  onSettled?: () => void;
}

export function useMealCopy(changePreference?: () => void) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { profile } = useProfile();
  const busy = useRef(false);
  const { mutate, isPending } = useMutation({
    // Do not enqueue a second copy while offline.
    networkMode: 'always',
    retry: false,
    mutationFn: (run: () => Promise<MealCopySelection | null>) => run(),
    onSettled: () => {
      busy.current = false;
    },
  });

  const prompt = (original?: MealCopyRequest) =>
    new Promise<MealCopyChoice>((resolve) => {
      const labels = getMealTypeLabels(
        client.getQueryData<MealType[]>(mealTypesQueryKey) ?? [],
        t
      );
      const message = original
        ? [
            describeMealCopy(
              original,
              labels,
              t('mealCopy.all', { defaultValue: 'All meals' })
            ),
            original.kind === 'meal' && original.useCurrentTime
              ? [
                  t('mealCopy.now', { defaultValue: 'Use current time' }),
                  original.copyTimezone,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : t('mealCopy.times', { defaultValue: 'Keep original times' }),
            t('mealCopy.warning', {
              defaultValue:
                'The original copy may already be saved. Retry it safely or start a new copy with your current selection. A new copy can add another serving.',
            }),
          ].join('\n\n')
        : t('mealCopy.legacy', {
            defaultValue:
              'This server may copy only part of your selection. Retrying can add duplicates. Check your diary before repeating a copy.',
          });
      Alert.alert(
        original
          ? t('mealCopy.retryTitle', { defaultValue: 'Retry original copy?' })
          : t('mealCopy.legacyTitle', {
              defaultValue: 'Older server detected',
            }),
        message,
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
            onPress: () => resolve('cancel'),
          },
          ...(original
            ? [
                {
                  text: t('mealCopy.retry', {
                    defaultValue: 'Retry original copy',
                  }),
                  onPress: () => resolve('retry'),
                },
              ]
            : []),
          {
            text: original
              ? t('mealCopy.new', { defaultValue: 'Start new copy' })
              : t('mealCopy.continue', { defaultValue: 'Continue' }),
            onPress: () => resolve('new'),
          },
        ],
        { cancelable: true, onDismiss: () => resolve('cancel') }
      );
    });

  const copy = (
    selection: MealCopySelection,
    legacy: (config: ServerConfig) => Promise<void>,
    options?: Options
  ) => {
    if (busy.current) return;
    busy.current = true;
    const ownerId = profile?.id;
    const generation = accountGeneration();
    const config = serverOnScreen(client);
    const current = () => {
      const active = serverOnScreen(client);
      return (
        !!config &&
        generation === accountGeneration() &&
        config.id === active?.id &&
        config.url === active.url &&
        ownerId === client.getQueryData<{ id: string }>(profileQueryKey)?.id
      );
    };
    mutate(
      async () => {
        try {
          if (!ownerId || !config) throw new Error('Diary unavailable');
          if (!current()) return null;
          const outcome = await runMealCopy(
            client,
            // The tracker also keys by ownerId. Returning to this account
            // should find uncertain copies, even after the generation changed.
            JSON.stringify([config.id, config.url]),
            {
              ownerId,
              newId: newUuid,
              selection:
                selection.kind === 'meal' && selection.useCurrentTime
                  ? { ...selection, copyTimezone: getDeviceTimezone() }
                  : selection,
              supportsAtomic: () => canCopyMealsAtomically(config),
              confirmLegacy: async () =>
                current() && (await prompt()) === 'new',
              legacy: () => legacy(config),
              choose: (original) =>
                current() ? prompt(original) : Promise.resolve('cancel'),
              isCurrent: async () => {
                const active = await getActiveServerConfig();
                return (
                  active?.id === config.id &&
                  active.url === config.url &&
                  current()
                );
              },
              status: (e) => (e instanceof ApiError ? e.statusCode : undefined),
              submit: (request) => submitMealCopy(request, config),
              refresh: (request) => {
                if (!current()) return;
                invalidateFoodCache(client, mealCopyDates(request));
              },
            }
          );
          if (!outcome || !current()) return null;
          const summary = outcome.summary;
          Toast.show({
            type: 'success',
            text1: summary
              ? t('mealCopy.result', {
                  defaultValue: 'Copied {{copied}} · Skipped {{skipped}} empty',
                  copied: summary.copied,
                  skipped: summary.skippedEmpty,
                })
              : t('foodEntryCopy.success', { defaultValue: 'Meal copied' }),
            text2:
              [
                summary?.replayed &&
                  t('mealCopy.replayed', {
                    defaultValue:
                      'Already saved. No additional entries were added.',
                  }),
                changePreference &&
                  t('copyFromYesterday.changePreference', {
                    defaultValue: 'Change preference',
                  }),
              ]
                .filter(Boolean)
                .join('\n') || undefined,
            ...(changePreference && {
              visibilityTime: 8000,
              props: {
                onPress: () => {
                  Toast.hide();
                  if (current()) changePreference();
                },
              },
            }),
          });
          return outcome.request;
        } catch (error) {
          if (config && ownerId && !current()) return null;
          if (error instanceof LegacyCopyFailure && selection.kind === 'meal') {
            Toast.show({
              type: 'error',
              text1: t('foodEntryCopy.confirmedDays', {
                defaultValue: 'Confirmed {{copied}} of {{count}} days',
                defaultValue_one: 'Confirmed {{copied}} of {{count}} day',
                defaultValue_other: 'Confirmed {{copied}} of {{count}} days',
                copied: error.copied.length,
                count: selection.targetDates.length,
              }),
              text2: [
                error.failed.length > 0 &&
                  t('foodEntryCopy.failedDaysList', {
                    defaultValue: 'Not copied: {{days}}',
                    days: error.failed.join(', '),
                  }),
                error.unconfirmed.length > 0 &&
                  t('foodEntryCopy.checkDays', {
                    defaultValue: 'Check your diary before retrying: {{days}}',
                    days: error.unconfirmed.join(', '),
                  }),
              ]
                .filter(Boolean)
                .join('\n'),
              visibilityTime: 8000,
            });
            return error.copied.length
              ? { ...selection, targetDates: error.copied }
              : null;
          }
          Toast.show({
            type: 'error',
            text1:
              error instanceof UnconfirmedMealCopy
                ? t('mealCopy.unconfirmed', {
                    defaultValue: 'Unable to confirm copy',
                  })
                : t('foodEntryCopy.failed', {
                    defaultValue: 'Failed to copy meal',
                  }),
            text2:
              error instanceof UnconfirmedMealCopy
                ? t('mealCopy.uncertain', {
                    defaultValue:
                      'Check your diary or retry the original copy.',
                  })
                : t('common.tryAgain', { defaultValue: 'Please try again.' }),
          });
          return null;
        }
      },
      {
        onSuccess: (confirmed) => {
          if (confirmed && current()) options?.onSuccess?.(confirmed);
        },
        onSettled: () => options?.onSettled?.(),
      }
    );
  };
  return { copy, isPending };
}
