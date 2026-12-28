import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import FoodNutritionSummary from '../components/FoodNutritionSummary';
import ServingAdjustSheet, {
  type ServingAdjustSheetRef,
} from '../components/ServingAdjustSheet';
import CopyMealSheet, {
  type CopyMealSheetRef,
} from '../components/CopyMealSheet';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import SwipeableFoodRow from '../components/SwipeableFoodRow';
import { createDiaryEntrySelectionHeader } from '../components/DiaryEntrySelectionBar';
import { useDiaryEntrySelection } from '../hooks/useDiaryEntrySelection';
import StatusView from '../components/StatusView';
import ServerGate from '../components/ServerGate';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useDailySummary, useServerConnection, useMealTypes } from '../hooks';
import { useCopyFoodEntries } from '../hooks/useCopyFoodEntries';
import { useOfferJumpToCopiedDay } from '../hooks/useOfferJumpToCopiedDay';
import { subscribeAccountChanged } from '../offline/events';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatDateLabel } from '../utils/dateUtils';
import { diaryEntryImage } from '../utils/foodImages';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import {
  calculateEntryNutrition,
  calculateMealNutrition,
  filterFoodEntriesByMealTypeId,
  getHistoricalMealTypeLabel,
  getMealTargetCalories,
} from '../utils/mealNutrition';
import type { RootStackScreenProps } from '../types/navigation';
import { getLocalizedMealLabel } from '../constants/meals';

type MealTypeDetailScreenProps = RootStackScreenProps<'MealTypeDetail'>;

const MealTypeDetailScreen: React.FC<MealTypeDetailScreenProps> = ({
  navigation,
  route,
}) => {
  const { t, i18n: translationI18n } = useTranslation();
  const energyUnit = useEnergyUnit();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const { date, mealType, mealTypeId, mealLabel } = route.params;
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const servingSheetRef = useRef<ServingAdjustSheetRef>(null);
  const copySheetRef = useRef<CopyMealSheetRef>(null);
  const timeSheetRef = useRef<TimeSheetRef>(null);
  const accentColor = useCSSVariable('--color-accent-primary') as string;

  const { isConnected } = useServerConnection();
  const { summary, isLoading, isError, refetch } = useDailySummary({
    date,
    enabled: isConnected,
  });
  const { preferences } = usePreferences({ enabled: isConnected });
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';

  const { mealTypes, allMealTypes } = useMealTypes();

  const [refreshing, setRefreshing] = useState(false);

  // Resolve the display label from the canonical definition (ownership-aware):
  // a pre-resolved mealLabel wins (Diary sends it), otherwise resolve from the
  // active meal type by id, then fall back to the literal historical name.
  const resolvedType = useMemo(() => {
    if (mealTypeId) {
      return mealTypes.find((m) => m.id === mealTypeId) ?? null;
    }
    return null;
  }, [mealTypeId, mealTypes]);
  const mealTypeName = resolvedType?.name ?? mealType ?? '';
  const label =
    mealLabel ??
    (resolvedType
      ? resolvedType.user_id == null
        ? getLocalizedMealLabel(
            t,
            resolvedType.name.toLowerCase() === 'snack'
              ? 'snacks'
              : resolvedType.name.toLowerCase()
          )
        : resolvedType.name
      : getHistoricalMealTypeLabel(mealTypeName, t));

  const entries = useMemo(
    () =>
      filterFoodEntriesByMealTypeId(
        summary?.foodEntries ?? [],
        mealTypeId,
        mealTypeName,
        allMealTypes
      ),
    [summary?.foodEntries, mealTypeId, mealTypeName, allMealTypes]
  );
  const destinationSheetRef = useRef<CopyMealSheetRef>(null);
  const diarySelection = useDiaryEntrySelection({
    date,
    entries,
    enabled: isConnected,
    destinationSheetRef,
    timeSheetRef,
  });
  const { cancelSelection } = diarySelection;
  useEffect(
    () => navigation.addListener('blur', cancelSelection),
    [navigation, cancelSelection]
  );

  const nutrition = useMemo(() => calculateMealNutrition(entries), [entries]);
  const mealHasImages = useMemo(
    () => entries.some((entry) => diaryEntryImage(entry) !== null),
    [entries]
  );
  const isSystemMealType = resolvedType ? resolvedType.user_id === null : false;
  const targetCalories = useMemo(
    () =>
      getMealTargetCalories(
        mealTypeName,
        isSystemMealType,
        summary?.goals,
        summary?.calorieGoal
      ),
    [isSystemMealType, summary, mealTypeName]
  );

  const offerJumpToCopiedDay = useOfferJumpToCopiedDay();
  useEffect(() => {
    // Reauthentication can leave this screen mounted. Dismiss the old
    // selection now, before a late response could close a new copy sheet.
    return subscribeAccountChanged(() => copySheetRef.current?.dismiss());
  }, []);

  const {
    copyMeal,
    copyMealToDays,
    isPending: isCopying,
  } = useCopyFoodEntries({
    onSuccess: (payload) => {
      copySheetRef.current?.dismiss();
      offerJumpToCopiedDay(payload.sourceDate, payload.targetDate);
    },
    onManySuccess: () => copySheetRef.current?.dismiss(),
  });
  // "other" is a synthetic bucket that aggregates every non-standard meal type,
  // so it has no single real meal type to copy from (the server would match
  // nothing). Only offer copy for concrete meal types.
  const canCopy =
    isConnected &&
    entries.length > 0 &&
    (!!mealTypeId || mealTypeName.toLowerCase() !== 'other');

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const renderContent = () => {
    if (isLoading) {
      return (
        <StatusView
          loading
          title={t('mealTypeDetail.states.loading', {
            defaultValue: 'Loading meal…',
          })}
        />
      );
    }

    if (isError) {
      return (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          iconSize={64}
          title={t('mealTypeDetail.states.loadFailed', {
            defaultValue: 'Failed to load meal',
          })}
          subtitle={t('common.connectionRetry', {
            defaultValue: 'Please check your connection and try again.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => refetch(),
            variant: 'primary',
          }}
        />
      );
    }

    if (entries.length === 0) {
      return (
        <StatusView
          icon="food"
          iconTone="muted"
          iconSize={64}
          title={t('mealTypeDetail.states.noFoods', {
            defaultValue: 'No {{meal}} foods',
            meal: label.toLowerCase(),
          })}
          subtitle={t('mealTypeDetail.states.noFoodsHint', {
            defaultValue: '{{date}} has no foods logged for this meal.',
            date: formatDateLabel(date, t, dateLocale),
          })}
        />
      );
    }

    return (
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 py-4 gap-5"
        contentContainerStyle={{
          paddingBottom: insets.bottom + 16 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={accentColor}
          />
        }
      >
        <FoodNutritionSummary
          name={label}
          brand={
            targetCalories > 0
              ? `${formatDateLabel(date, t, dateLocale)} · ${t('mealTypeDetail.targetCaloriesWithUnit', { defaultValue: 'Target: {{calories}} {{unit}}', calories: formatEnergyNumber(targetCalories, energyUnit), unit: energyUnitLabel(energyUnit, t) })}`
              : formatDateLabel(date, t, dateLocale)
          }
          values={nutrition.values}
          showNetCarbs={showNetCarbs}
          customNutrients={
            Object.keys(nutrition.customNutrients).length > 0
              ? nutrition.customNutrients
              : null
          }
          calorieGoal={targetCalories > 0 ? targetCalories : undefined}
        />

        <View className="bg-surface rounded-xl p-4 shadow-sm">
          <View className="flex-row items-center mb-3">
            <Text className="text-base font-bold text-text-secondary flex-1">
              {t('mealTypeDetail.labels.foods', { defaultValue: 'Foods' })}
            </Text>
            <Text className="text-xs text-text-muted font-medium">
              {t('common.itemCount', {
                defaultValue: '{{count}} items',
                count: entries.length,
              })}
            </Text>
          </View>
          {entries.map((entry, index) => (
            <SwipeableFoodRow
              key={entry.id || index}
              entry={entry}
              nutrition={calculateEntryNutrition(entry)}
              selection={diarySelection.rowSelection(entry)}
              reserveThumbnailSpace={mealHasImages}
              onAdjustServing={(foodEntry) =>
                servingSheetRef.current?.present(foodEntry)
              }
            />
          ))}
        </View>
      </ScrollView>
    );
  };

  const { isSelecting } = diarySelection;
  const selectionHeader = isSelecting
    ? createDiaryEntrySelectionHeader(t, diarySelection)
    : null;
  const header = useScreenHeader({
    title: selectionHeader?.title,
    // The custom header normally centers its title over the entire bar.
    // Keep the count between Close and the four actions on narrow phones.
    center: selectionHeader ? (
      <Text
        className="self-stretch ml-10 mr-40 text-sm font-semibold text-text-primary"
        numberOfLines={1}
      >
        {selectionHeader.title}
      </Text>
    ) : undefined,
    nativeTitle:
      selectionHeader?.title ??
      mealLabel ??
      t('screens.meal', { defaultValue: 'Meal' }),
    nativeOptions: {
      headerBackVisible: !isSelecting,
      gestureEnabled: !isSelecting,
    },
    left: selectionHeader?.left ?? { kind: 'back' },
    right: selectionHeader?.right ?? [
      {
        kind: 'icon',
        sfSymbol: 'plus',
        ionicon: 'add',
        role: 'primary',
        onPress: () =>
          navigation.navigate('FoodSearch', {
            date,
            mealTypeId: resolvedType?.id,
            returnRoute: 'MealTypeDetail',
          }),
        accessibilityLabel: t('mealTypeDetail.accessibility.addFood', {
          defaultValue: 'Add Food',
        }),
        identifier: 'meal-type-detail-add',
      },
      ...(canCopy
        ? [
            {
              kind: 'menu' as const,
              sfSymbol: 'doc.on.doc',
              ionicon: 'copy-outline',
              items: [
                {
                  label: t('mealTypeDetail.accessibility.copyMeal', {
                    defaultValue: 'Copy meal to another day',
                  }),
                  icon: 'calendar' as const,
                  sfSymbol: 'calendar',
                  onPress: () =>
                    copySheetRef.current?.present(
                      date,
                      mealTypeId ?? null,
                      mealTypeName
                    ),
                },
                {
                  label: t('familyDiary.copyToFamily', {
                    defaultValue: 'Copy to family',
                  }),
                  icon: 'people' as const,
                  sfSymbol: 'person.2',
                  onPress: () =>
                    navigation.navigate('FamilyMembers', {
                      copySource: {
                        sourceDate: date,
                        mealTypeId: mealTypeId ?? null,
                        mealTypeName,
                      },
                    }),
                },
              ],
              accessibilityLabel: t('familyDiary.copyMealOptions', {
                defaultValue: 'Copy meal',
              }),
              identifier: 'meal-type-detail-copy',
            },
          ]
        : []),
      ...(diarySelection.canMoveMeal
        ? [
            {
              kind: 'icon' as const,
              sfSymbol: 'arrow.left.arrow.right',
              ionicon: 'swap-horizontal-outline' as const,
              onPress: () => diarySelection.openMove(entries),
              accessibilityLabel: t('diarySelection.moveMeal', {
                defaultValue: 'Move meal',
              }),
              identifier: 'meal-type-detail-move',
            },
          ]
        : []),
    ],
  });

  return (
    <View className="flex-1 bg-background">
      {header}

      <ServerGate>{renderContent()}</ServerGate>

      <ServingAdjustSheet
        ref={servingSheetRef}
        onViewEntry={(entry) => navigation.navigate('FoodEntryView', { entry })}
      />
      <CopyMealSheet
        ref={copySheetRef}
        isPending={isCopying}
        onCopy={(payload) => copyMeal(payload)}
        onCopyMany={(payloads) => void copyMealToDays(payloads)}
      />
      <CopyMealSheet
        ref={destinationSheetRef}
        isPending={diarySelection.isPending}
        entries={diarySelection.destination}
      />
      <TimeSheet
        ref={timeSheetRef}
        value=""
        commitOn="done"
        onSelectTime={(time) => diarySelection.applyTime(time || null)}
      />
    </View>
  );
};

export default MealTypeDetailScreen;
