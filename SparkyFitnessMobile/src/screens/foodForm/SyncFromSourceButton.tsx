import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { useQueryClient } from '@tanstack/react-query';
import type { FoodSourceRefreshResult } from '@workspace/shared';
import Button from '../../components/ui/Button';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from '../../components/ActionSheet';
import { syncFoodFromSource } from '../../services/api/foodsApi';
import {
  invalidateFoodCache,
  invalidateFoodCaches,
} from '../../hooks/invalidateFoodCache';

interface SyncFromSourceButtonProps {
  foodId: string;
  disabled: boolean;
  /** Reports the request in flight, so the screen can hold its own Save. */
  onSyncingChange?: (syncing: boolean) => void;
  /**
   * Called after the server saved the sync; the screen hands back the result
   * and closes. The button stays busy until it settles.
   */
  onSynced: () => Promise<void> | void;
}

/**
 * "Sync from source" on the edit screen: the server applies the same rules as
 * the web's bulk sync to this one food and saves it, so the screen closes
 * afterwards instead of showing values that are no longer the saved ones.
 */
export function SyncFromSourceButton({
  foodId,
  disabled,
  onSyncingChange,
  onSynced,
}: SyncFromSourceButtonProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sheetRef = useRef<ActionSheetRef>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const reasonText = (reason: string | null): string => {
    switch (reason) {
      case 'no_active_provider':
        return t('foodForm.sourceSyncReasons.no_active_provider', {
          defaultValue:
            'No active provider is configured for this food’s source.',
        });
      case 'source_not_found':
        return t('foodForm.sourceSyncReasons.source_not_found', {
          defaultValue: 'The source no longer has this food.',
        });
      case 'source_changed':
        return t('foodForm.sourceSyncReasons.source_changed', {
          defaultValue: 'The food’s source changed during the sync.',
        });
      case 'missing_core_nutrition':
        return t('foodForm.sourceSyncReasons.missing_core_nutrition', {
          defaultValue: 'The source has no calories or macros for this food.',
        });
      case 'no_unit_conversion':
        return t('foodForm.sourceSyncReasons.no_unit_conversion', {
          defaultValue: 'None of this food’s servings match the source.',
        });
      case 'missing_variant':
        return t('foodForm.sourceSyncReasons.missing_variant', {
          defaultValue: 'This food has no serving to update.',
        });
      case 'provider_error':
        return t('foodForm.sourceSyncReasons.provider_error', {
          defaultValue: 'Could not read from the source.',
        });
      case 'food_not_found':
        return t('foodForm.sourceSyncReasons.food_not_found', {
          defaultValue: 'Food not found in your library.',
        });
      default:
        return t('foodForm.sourceSyncFailed', {
          defaultValue: 'Could not sync this food from its source.',
        });
    }
  };

  const summary = (result: FoodSourceRefreshResult): string => {
    const parts = [
      t('foodForm.sourceSyncServingsUpdated', {
        count: result.servings_updated,
        defaultValue: '{{count}} servings updated',
      }),
      t('foodForm.sourceSyncServingsAdded', {
        count: result.servings_added,
        defaultValue: '{{count}} added',
      }),
    ];
    if (result.diary_entries_updated > 0) {
      parts.push(
        t('foodForm.sourceSyncDiaryEntries', {
          count: result.diary_entries_updated,
          defaultValue: '{{count}} diary entries updated',
        })
      );
    }
    return parts.join(' · ');
  };

  const setSyncing = (syncing: boolean) => {
    setIsSyncing(syncing);
    onSyncingChange?.(syncing);
  };

  const warningText = (warning: string): string => {
    switch (warning) {
      case 'no_unit_conversion':
        return t('foodForm.sourceSyncWarnings.no_unit_conversion', {
          defaultValue:
            'Some servings match nothing at the source and were left unchanged.',
        });
      case 'meal_serving_conversion':
        return t('foodForm.sourceSyncWarnings.meal_serving_conversion', {
          defaultValue:
            'Some meal ingredients could not be converted and were left unchanged.',
        });
      case 'diary_sync_superseded':
        return t('foodForm.sourceSyncWarnings.diary_sync_superseded', {
          defaultValue:
            'Some diary entries were not updated because the food changed during the sync.',
        });
      case 'meal_update_failed':
        return t('foodForm.sourceSyncWarnings.meal_update_failed', {
          defaultValue: 'Your meals that use this food could not be updated.',
        });
      case 'diary_update_failed':
        return t('foodForm.sourceSyncWarnings.diary_update_failed', {
          defaultValue: 'Past diary entries could not be updated.',
        });
      default:
        return warning;
    }
  };

  const sync = async (updateDiaryEntries: boolean) => {
    setSyncing(true);
    try {
      const result = await syncFoodFromSource(foodId, updateDiaryEntries);
      if (result.outcome === 'skipped' || result.outcome === 'failed') {
        Toast.show({
          type: 'error',
          text1: t('foodForm.sourceSyncNotSynced', {
            defaultValue: 'Not synced',
          }),
          text2: reasonText(result.reason),
        });
        return;
      }
      invalidateFoodCaches(queryClient, foodId);
      if (result.diary_entries_updated > 0) invalidateFoodCache(queryClient);
      Toast.show({
        type: 'success',
        text1:
          result.outcome === 'updated'
            ? t('foodForm.sourceSyncUpdated', {
                defaultValue: 'Synced from source',
              })
            : t('foodForm.sourceSyncUnchanged', {
                defaultValue: 'Already matches the source',
              }),
        text2:
          [
            result.outcome === 'updated' ? summary(result) : '',
            ...result.warnings.map(warningText),
          ]
            .filter(Boolean)
            .join(' · ') || undefined,
      });
      await onSynced();
    } catch {
      // No answer means the server may still have saved the food, so the
      // values on screen can be stale: refresh what shows the food and close
      // this screen rather than let Save write them back.
      invalidateFoodCaches(queryClient, foodId);
      Toast.show({
        type: 'error',
        text1: t('foodForm.sourceSyncFailed', {
          defaultValue: 'Could not sync this food from its source.',
        }),
        text2: t('foodForm.sourceSyncUnconfirmed', {
          defaultValue:
            'It may have been saved in part. Open the food again to check.',
        }),
      });
      await onSynced();
    } finally {
      setSyncing(false);
    }
  };

  const items: ActionSheetItem[] = [
    {
      key: 'food',
      label: t('foodForm.sourceSyncNow', { defaultValue: 'Sync now' }),
      description: t('foodForm.sourceSyncNowDesc', {
        defaultValue:
          'Every serving takes the source’s nutrition and servings the source lists are added. Your servings, default serving and name stay. Unsaved changes on this screen are discarded.',
      }),
      onPress: () => void sync(false),
    },
    {
      key: 'diary',
      label: t('foodForm.sourceSyncWithDiary', {
        defaultValue: 'Sync and update past diary entries',
      }),
      description: t('foodForm.sourceSyncWithDiaryDesc', {
        defaultValue:
          'Also rewrites the diary entries you logged with this food.',
      }),
      onPress: () => void sync(true),
    },
  ];

  return (
    <>
      <Button
        variant="secondary"
        disabled={disabled || isSyncing}
        className="mb-4"
        onPress={() => sheetRef.current?.present()}
      >
        {isSyncing
          ? t('foodForm.sourceSyncing', { defaultValue: 'Syncing…' })
          : t('foodForm.sourceSync', { defaultValue: 'Sync from source' })}
      </Button>
      <ActionSheet
        ref={sheetRef}
        title={t('foodForm.sourceSyncTitle', {
          defaultValue: 'Sync from source?',
        })}
        items={items}
        showCancel
      />
    </>
  );
}
