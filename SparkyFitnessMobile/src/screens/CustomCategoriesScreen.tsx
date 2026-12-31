import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  SectionList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import {
  routineSummary as buildRoutineSummary,
  type CustomCategoryDeleteMode,
} from '@workspace/shared';
import FooterActionBar from '../components/FooterActionBar';
import Icon from '../components/Icon';
import StatusView from '../components/StatusView';
import ServerGate from '../components/ServerGate';
import Button from '../components/ui/Button';
import {
  useCustomCategories,
  useDeleteCustomCategory,
  useUpdateCustomCategory,
} from '../hooks/useCustomMeasurements';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useAppLocale } from '../localization';
import { CustomCategoryArchiveUnsupportedError } from '../services/api/measurementsApi';
import { getCalendarWeekdayShortNames } from '../utils/calendarLocalization';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import type { CustomCategory } from '../types/customMeasurements';
import type { RootStackScreenProps } from '../types/navigation';

type CustomCategoriesScreenProps = RootStackScreenProps<'CustomCategories'>;

const CustomCategoriesScreen: React.FC<CustomCategoriesScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [accentColor, dangerColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-icon-danger',
  ]) as [string, string];
  const [refreshing, setRefreshing] = useState(false);
  const {
    data: categories = [],
    isLoading,
    isError,
    refetch,
  } = useCustomCategories();
  const { mutateAsync: deleteCategory, isPending: isDeleting } =
    useDeleteCustomCategory();
  const { mutateAsync: updateCategory, isPending: isUpdating } =
    useUpdateCustomCategory();
  const busy = isDeleting || isUpdating;
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const routinesFeatureOn = isFeatureOn('routines');
  const { preferences } = usePreferences();
  const appLocale = useAppLocale();
  const weekdayNames = useMemo(
    () => getCalendarWeekdayShortNames(appLocale),
    [appLocale]
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const changeVisibility = async (
    id: string,
    action: CustomCategoryDeleteMode | 'restore'
  ) => {
    try {
      if (action === 'restore') {
        await updateCategory({ id, payload: { is_archived: false } });
      } else {
        await deleteCategory({ id, mode: action });
      }
      Toast.show({
        type: 'success',
        text1:
          action === 'restore'
            ? t('customCategories.restoreSuccess', {
                defaultValue: 'Category restored',
              })
            : action === 'hide'
              ? t('customCategories.hiddenSuccess', {
                  defaultValue: 'Category hidden',
                })
              : t('customCategories.deleteSuccess', {
                  defaultValue: 'Category deleted',
                }),
      });
    } catch (error) {
      if (error instanceof CustomCategoryArchiveUnsupportedError) {
        Toast.show({
          type: 'error',
          text1: t('customCategories.hideServerUpdateTitle', {
            defaultValue: 'Server update required',
          }),
          text2: t('customCategories.hideServerUpdateMessage', {
            defaultValue:
              'Update your server before hiding categories so logged history is kept.',
          }),
        });
        return;
      }
      Toast.show({
        type: 'error',
        text1:
          action === 'delete_with_history'
            ? t('customCategories.deleteFailed', {
                defaultValue: 'Failed to delete category',
              })
            : t('customCategories.changeFailed', {
                defaultValue: 'Failed to update category',
              }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  };

  const confirmDelete = (category: CustomCategory) => {
    const name = category.display_name || category.name;
    const cancel = {
      text: t('common.cancel', { defaultValue: 'Cancel' }),
      style: 'cancel' as const,
    };
    const confirmPermanent = () =>
      Alert.alert(
        t('customCategories.permanentTitle', {
          defaultValue: 'Delete permanently?',
        }),
        t('customCategories.permanentMessage', {
          defaultValue:
            'This permanently deletes {{name}} and all measurements logged under it. This cannot be undone.',
          name,
        }),
        [
          cancel,
          {
            text: t('customCategories.deletePermanently', {
              defaultValue: 'Delete permanently',
            }),
            style: 'destructive',
            onPress: () => changeVisibility(category.id, 'delete_with_history'),
          },
        ]
      );
    if (category.is_archived) {
      confirmPermanent();
      return;
    }
    Alert.alert(
      t('customCategories.removeTitle', {
        defaultValue: 'Hide or delete {{name}}?',
        name,
      }),
      t('customCategories.removeMessage', {
        defaultValue:
          'Hide this category to keep its history and remove it from new check-ins. You can show it again later. Deleting it also removes its history.',
      }),
      [
        cancel,
        {
          text: t('customCategories.hide', {
            defaultValue: 'Hide (keep history)',
          }),
          onPress: () => changeVisibility(category.id, 'hide'),
        },
        {
          text: t('customCategories.deleteWithHistory', {
            defaultValue: 'Delete including history',
          }),
          style: 'destructive',
          onPress: confirmPermanent,
        },
      ]
    );
  };

  const header = useScreenHeader({
    title: t('customCategories.title', { defaultValue: 'Custom measurements' }),
    left: { kind: 'back' },
    right: {
      kind: 'icon',
      sfSymbol: 'plus',
      ionicon: 'add',
      accessibilityLabel: t('customCategories.add', {
        defaultValue: 'Add category',
      }),
      onPress: () => navigation.navigate('CustomCategoryEdit', {}),
    },
  });

  const frequencyLabel = (frequency: string) => {
    switch (frequency) {
      case 'All':
        return t('customCategoryEdit.frequencyAllShort', {
          defaultValue: 'Unlimited',
        });
      case 'Hourly':
        return t('customCategoryEdit.frequencyHourlyShort', {
          defaultValue: 'Hourly',
        });
      case 'Daily':
        return t('customCategoryEdit.frequencyDailyShort', {
          defaultValue: 'Daily',
        });
      default:
        return frequency;
    }
  };

  const dataTypeLabel = (dataType?: string | null) => {
    if (dataType === 'text') {
      return t('customCategoryEdit.dataTypeText', { defaultValue: 'Text' });
    }
    if (dataType === 'boolean') {
      return t('customCategoryEdit.dataTypeBoolean', {
        defaultValue: 'Yes / No',
      });
    }
    return t('customCategoryEdit.dataTypeNumeric', {
      defaultValue: 'Numeric',
    });
  };

  const routineSummary = (category: CustomCategory): string | null => {
    if (!routinesFeatureOn) return null;
    return buildRoutineSummary(category, {
      routine: t('customCategories.routineLabel', { defaultValue: 'Routine' }),
      everyDay: t('customCategories.routineEveryDay', {
        defaultValue: 'Every day',
      }),
      specificDays: t('customCategories.routineSpecificDays', {
        defaultValue: 'Specific days',
      }),
      everyNDays: (days) =>
        t('customCategories.routineEveryNDays', {
          defaultValue: 'Every {{days}} days',
          days,
        }),
      reminders: (times) =>
        t('customCategories.routineReminders', {
          defaultValue: 'Reminder times: {{times}}',
          times: times.join(', '),
        }),
      weekday: (day) => weekdayNames[day] ?? '',
      formatTime: (time) =>
        formatTimeLabel(time, preferences?.time_format) ?? time,
    });
  };

  const renderCategory = ({ item }: { item: CustomCategory }) => {
    const label = item.display_name || item.name;
    if (item.is_archived) {
      return (
        <View className="bg-surface rounded-xl mb-3 px-4 flex-row items-center gap-3">
          <Text
            numberOfLines={1}
            className="text-base text-text-muted flex-1 py-4"
          >
            {label}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('customCategories.showNamed', {
              defaultValue: 'Show {{name}} again',
              name: label,
            })}
            disabled={busy}
            className="py-4 shrink-0"
            onPress={() => changeVisibility(item.id, 'restore')}
          >
            <Text
              numberOfLines={1}
              className="text-sm font-semibold text-accent-primary"
            >
              {t('customCategories.showAgain', { defaultValue: 'Show again' })}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('customCategories.deleteNamed', {
              defaultValue: 'Delete {{name}}',
              name: label,
            })}
            disabled={busy}
            hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
            className="py-4 shrink-0"
            onPress={() => confirmDelete(item)}
          >
            <Icon name="trash" size={20} color={dangerColor} />
          </Pressable>
        </View>
      );
    }
    const routine = routineSummary(item);
    const editLabel = t('customCategories.editNamed', {
      defaultValue: 'Edit {{name}}',
      name: label,
    });
    return (
      <View className="bg-surface rounded-xl mb-3 shadow-sm flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            routine
              ? `${editLabel}, ${routine.replaceAll(' • ', ', ')}`
              : editLabel
          }
          className="flex-1 px-4 py-4"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
          onPress={() =>
            navigation.navigate('CustomCategoryEdit', { categoryId: item.id })
          }
        >
          <Text className="text-lg font-semibold text-text-primary">
            {label}
          </Text>
          {item.display_name ? (
            <Text className="text-xs text-text-muted mt-0.5">{item.name}</Text>
          ) : null}
          <Text className="text-sm text-text-secondary mt-1">
            {[
              item.measurement_type,
              frequencyLabel(item.frequency),
              dataTypeLabel(item.data_type),
            ]
              .filter(Boolean)
              .join(' • ')}
          </Text>
          {routine ? (
            <Text
              className="text-sm text-text-primary mt-1"
              testID={`routine-summary-${item.id}`}
            >
              {routine}
            </Text>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('customCategories.deleteNamed', {
            defaultValue: 'Delete {{name}}',
            name: label,
          })}
          disabled={busy}
          className="p-4"
          onPress={() => confirmDelete(item)}
        >
          <Icon name="trash" size={20} color={dangerColor} />
        </Pressable>
      </View>
    );
  };

  const content = () => {
    if (isLoading) {
      return (
        <StatusView
          loading
          title={t('customCategories.loading', {
            defaultValue: 'Loading custom measurements...',
          })}
        />
      );
    }
    if (isError) {
      return (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('customCategories.loadFailed', {
            defaultValue: 'Failed to load custom measurements',
          })}
          subtitle={t('customCategories.loadFailedSubtitle', {
            defaultValue: 'Check your connection and try again.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
            variant: 'primary',
          }}
        />
      );
    }
    return (
      <SectionList
        sections={[
          {
            key: 'active',
            data: categories.filter((category) => !category.is_archived),
          },
          {
            key: 'hidden',
            data: categories.filter((category) => category.is_archived),
          },
        ].filter((section) => section.data.length > 0)}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) =>
          section.key === 'hidden' ? (
            <Text className="text-xs font-bold text-text-muted uppercase tracking-wider mb-3">
              {t('customCategories.hidden', { defaultValue: 'Hidden' })}
            </Text>
          ) : null
        }
        keyExtractor={(item) => item.id}
        renderItem={renderCategory}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 16,
          flexGrow: 1,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={accentColor}
          />
        }
        ListEmptyComponent={
          <StatusView
            inline
            icon="chart-bar"
            title={t('customCategories.emptyTitle', {
              defaultValue: 'No custom categories yet',
            })}
            subtitle={t('customCategories.emptySubtitle', {
              defaultValue:
                'Add a category such as blood sugar to track your own measurements.',
            })}
            action={{
              label: t('customCategories.add', {
                defaultValue: 'Add category',
              }),
              onPress: () => navigation.navigate('CustomCategoryEdit', {}),
              variant: 'primary',
            }}
          />
        }
      />
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ServerGate>{content()}</ServerGate>
      {categories.length > 0 && !isLoading && !isError ? (
        <FooterActionBar>
          <Button onPress={() => navigation.navigate('CustomCategoryEdit', {})}>
            {t('customCategories.add', { defaultValue: 'Add category' })}
          </Button>
        </FooterActionBar>
      ) : null}
    </View>
  );
};

export default CustomCategoriesScreen;
