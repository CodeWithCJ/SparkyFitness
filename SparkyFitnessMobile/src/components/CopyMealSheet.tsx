import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { BottomSheetModal, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import DateTimePicker, { type DateType } from 'react-native-ui-datepicker';
import Button from './ui/Button';
import {
  sheetContainer,
  useSheetBackdrop,
  useSheetEdgeInsets,
} from './ui/sheetChrome';
import Icon from './Icon';
import { useMealTypes } from '../hooks/useMealTypes';
import { getLocalizedMealLabel } from '../constants/meals';
import { getHistoricalMealTypeLabel } from '../utils/mealNutrition';
import { formatDateLabel } from '../utils/dateUtils';
import { useCalendarPresentation } from '../utils/calendarLocalization';
import { addDays, dayToPickerDate, localDateToDay } from '@workspace/shared';
import type { CopyFoodEntriesPayload } from '../services/api/foodEntriesApi';

const QUICK_TARGETS = ['now', 'today', 'tomorrow'] as const;
export type QuickTarget = (typeof QUICK_TARGETS)[number];

/** Copying one food instead of a whole meal: titled by the food's name. */
export interface CopySingleFoodOptions {
  foodName: string;
}

export interface CopyMealSheetRef {
  present: (
    sourceDate: string,
    sourceMealTypeId: string | null,
    sourceMealTypeName: string,
    singleFood?: CopySingleFoodOptions
  ) => void;
  dismiss: () => void;
}

interface MoveMealAction {
  onConfirm: (date: string, mealTypeId: string) => void;
  onDismiss: () => void;
  isDestinationDisabled: (date: string, mealTypeId: string) => boolean;
}

type CopyMealSheetProps = { isPending?: boolean } & (
  | { move: MoveMealAction; onCopy?: never }
  | {
      move?: never;
      /**
       * `targetMealTypeId` is the picked meal type's id, for single-food copies;
       * `quickTarget` is the quick choice behind the date, if one was used.
       */
      onCopy: (
        payload: CopyFoodEntriesPayload,
        target: { targetMealTypeId: string; quickTarget: QuickTarget | null }
      ) => void;
    }
);

const CopyMealSheet = forwardRef<CopyMealSheetRef, CopyMealSheetProps>(
  ({ isPending = false, onCopy, move }, ref) => {
    const { t, i18n: translationI18n } = useTranslation();
    const dateLocale = translationI18n.language.startsWith('pl')
      ? 'pl-PL'
      : 'en-US';
    const { presentation } = useCalendarPresentation();
    const bottomSheetRef = useRef<BottomSheetModal>(null);
    const { topInset, sheetStyle } = useSheetEdgeInsets();

    const [surfaceBg, textMuted, accentPrimary, textPrimary, textSecondary] =
      useCSSVariable([
        '--color-surface',
        '--color-text-muted',
        '--color-accent-primary',
        '--color-text-primary',
        '--color-text-secondary',
      ]) as [string, string, string, string, string];

    const [source, setSource] = useState<{
      date: string;
      mealTypeId: string | null;
      mealTypeName: string;
      singleFood?: CopySingleFoodOptions;
    } | null>(null);
    const [targetDate, setTargetDate] = useState<string>('');
    const [targetMealTypeId, setTargetMealTypeId] = useState<string | null>(
      null
    );

    const { mealTypes, defaultMealTypeId } = useMealTypes();
    // The quick target the person tapped. It is about when to copy, so picking
    // another meal keeps it; picking a calendar day by hand clears it.
    const [quickTarget, setQuickTarget] = useState<QuickTarget | null>(null);

    useImperativeHandle(ref, () => ({
      present: (
        sourceDate: string,
        sourceMealTypeId: string | null,
        sourceMealTypeName: string,
        singleFood?: CopySingleFoodOptions
      ) => {
        setSource({
          date: sourceDate,
          singleFood,
          mealTypeId: sourceMealTypeId,
          mealTypeName: sourceMealTypeName,
        });
        // Default to the same slot the user is viewing; they pick a new date/meal
        // before copying.
        setTargetDate(sourceDate);
        setTargetMealTypeId(sourceMealTypeId);
        setQuickTarget(null);
        bottomSheetRef.current?.present();
      },
      dismiss: () => bottomSheetRef.current?.dismiss(),
    }));

    const renderBackdrop = useSheetBackdrop();

    const handleDateChange = useCallback(({ date }: { date: DateType }) => {
      if (!date) return;
      // The picker hands back a dayjs object; convert it to a Date, then to a
      // local YYYY-MM-DD day string via the shared helper so there is no
      // timezone day shift. A YYYY-MM-DD string is parsed with the same helper.
      let jsDate: Date;
      if (date instanceof Date) {
        jsDate = date;
      } else if (typeof date === 'object' && 'toDate' in date) {
        jsDate = date.toDate();
      } else if (typeof date === 'string') {
        jsDate = dayToPickerDate(date);
      } else {
        jsDate = new Date(date);
      }
      setTargetDate(localDateToDay(jsDate));
      setQuickTarget(null);
    }, []);

    const applyQuickTarget = useCallback(
      (target: QuickTarget) => {
        const today = localDateToDay(new Date());
        setTargetDate(target === 'tomorrow' ? addDays(today, 1) : today);
        // "Now" also picks the meal for the current time of day; Today and
        // Tomorrow keep the meal already chosen.
        if (target === 'now' && defaultMealTypeId) {
          setTargetMealTypeId(defaultMealTypeId);
        }
        setQuickTarget(target);
      },
      [defaultMealTypeId]
    );

    const quickTargetLabel = useCallback(
      (target: QuickTarget) => {
        switch (target) {
          case 'now':
            return t('copyMeal.quick.now', { defaultValue: 'Now' });
          case 'today':
            return t('copyMeal.quick.today', { defaultValue: 'Today' });
          case 'tomorrow':
            return t('copyMeal.quick.tomorrow', { defaultValue: 'Tomorrow' });
        }
      },
      [t]
    );

    const dateValue = useMemo(
      () => (targetDate ? dayToPickerDate(targetDate) : new Date()),
      [targetDate]
    );

    const displayMealType = useCallback(
      (mealType: { name: string; user_id: string | null }) => {
        if (mealType.user_id != null) return mealType.name;
        const key =
          mealType.name.toLowerCase() === 'snack'
            ? 'snacks'
            : mealType.name.toLowerCase();
        return getLocalizedMealLabel(t, key);
      },
      [t]
    );

    const sourceTitle = useMemo(() => {
      if (!source) return '';
      if (source.mealTypeId) {
        const mt = mealTypes.find((m) => m.id === source.mealTypeId);
        if (mt) return displayMealType(mt);
      }
      return getHistoricalMealTypeLabel(source.mealTypeName, t);
    }, [source, mealTypes, displayMealType, t]);

    const handleCopy = useCallback(() => {
      if (isPending || !source || !targetDate || !targetMealTypeId) return;
      if (move) {
        if (!move.isDestinationDisabled(targetDate, targetMealTypeId)) {
          move.onConfirm(targetDate, targetMealTypeId);
        }
        return;
      }
      // The server /food-entries/copy endpoint matches meal types by NAME only
      // (verified contract), so the payload carries names. Selection in the UI
      // is by canonical id; the name is resolved here so two categories that
      // share a name but differ by id stay unambiguous client-side.
      const targetType = mealTypes.find((mt) => mt.id === targetMealTypeId);
      if (!targetType) return;

      // A single food is copied by meal-type id, so duplicate names do not
      // matter for it.
      if (source.singleFood) {
        onCopy(
          {
            sourceDate: source.date,
            sourceMealType: source.mealTypeName,
            targetDate,
            targetMealType: targetType.name,
          },
          { targetMealTypeId: targetType.id, quickTarget }
        );
        return;
      }

      // A name-only endpoint cannot tell two same-named types apart. Block the
      // copy instead of silently copying to/from the wrong type.
      const nameIsAmbiguous = (name: string) => {
        const lower = name.toLowerCase();
        return (
          mealTypes.filter((mt) => mt.name.toLowerCase() === lower).length > 1
        );
      };
      if (
        nameIsAmbiguous(source.mealTypeName) ||
        nameIsAmbiguous(targetType.name)
      ) {
        Toast.show({
          type: 'error',
          text1: t('copyMeal.duplicateTitle', {
            defaultValue: "Can't copy meal",
          }),
          text2: t('copyMeal.duplicateMessage', {
            defaultValue:
              'Duplicate meal-type names cannot currently be used for Copy Meal.',
          }),
        });
        return;
      }

      onCopy(
        {
          sourceDate: source.date,
          sourceMealType: source.mealTypeName,
          targetDate,
          targetMealType: targetType.name,
        },
        { targetMealTypeId: targetType.id, quickTarget }
      );
    }, [
      source,
      targetDate,
      targetMealTypeId,
      mealTypes,
      onCopy,
      move,
      isPending,
      t,
      quickTarget,
    ]);

    const actionLabel = move
      ? t('diarySelection.move', { defaultValue: 'Move' })
      : t('copyMeal.copy', { defaultValue: 'Copy' });
    const pendingLabel = move
      ? t('diarySelection.moving', { defaultValue: 'Moving…' })
      : t('copyMeal.copying', { defaultValue: 'Copying...' });

    return (
      <BottomSheetModal
        ref={bottomSheetRef}
        topInset={topInset}
        style={sheetStyle}
        enableDynamicSizing
        onDismiss={move?.onDismiss}
        enablePanDownToClose={!move || !isPending}
        enableContentPanningGesture={Platform.OS !== 'android'}
        backdropComponent={renderBackdrop}
        containerComponent={sheetContainer}
        backgroundStyle={{ backgroundColor: surfaceBg }}
        handleIndicatorStyle={{ backgroundColor: textMuted }}
      >
        <BottomSheetScrollView contentContainerClassName="pb-safe-or-8">
          {source && (
            <View className="px-5">
              <View className="items-center mb-4">
                <Text className="text-text-primary text-lg font-semibold text-center">
                  {move
                    ? t('diarySelection.moveTitle', {
                        defaultValue: 'Move entries',
                      })
                    : source.singleFood
                      ? t('copyMeal.foodTitle', {
                          defaultValue: 'Copy food: {{food}}',
                          food: source.singleFood.foodName,
                        })
                      : t('copyMeal.title', {
                          defaultValue: 'Copy meal: {{meal}}',
                          meal: sourceTitle,
                        })}
                </Text>
                <Text className="text-text-secondary text-sm mt-1 text-center">
                  {t('copyMeal.sourceDate', {
                    defaultValue: 'Source date: {{date}}',
                    date: formatDateLabel(source.date, t, dateLocale),
                  })}
                </Text>
              </View>

              {/* Quick targets */}
              <Text className="text-xs font-semibold uppercase text-text-muted mb-2">
                {move
                  ? t('diarySelection.moveTo', { defaultValue: 'Move to' })
                  : t('copyMeal.copyTo', { defaultValue: 'Copy to' })}
              </Text>
              <View className="flex-row flex-wrap gap-2 mb-4">
                {/* Now logs a single food at the current time. The meal copy
                    endpoint keeps each entry's own time, so a whole meal gets
                    Today and Tomorrow only. */}
                {QUICK_TARGETS.filter(
                  (target) => source.singleFood || target !== 'now'
                ).map((target) => {
                  const isSelected = quickTarget === target;
                  const label = quickTargetLabel(target);
                  return (
                    <TouchableOpacity
                      key={target}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => applyQuickTarget(target)}
                      activeOpacity={0.7}
                      testID={`copy-meal-quick-${target}`}
                      className={`px-4 py-2 rounded-full border ${
                        isSelected
                          ? 'bg-accent-primary border-accent-primary'
                          : 'bg-raised border-border-subtle'
                      }`}
                    >
                      <Text
                        className={`text-sm ${
                          isSelected
                            ? 'text-white font-semibold'
                            : 'text-text-primary'
                        }`}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Target date */}
              <Text className="text-xs font-semibold uppercase text-text-muted mb-1">
                {t('copyMeal.targetDate', { defaultValue: 'Target date' })}
              </Text>
              <DateTimePicker
                mode="single"
                date={dateValue}
                onChange={handleDateChange}
                locale={presentation.locale}
                firstDayOfWeek={presentation.firstDayOfWeek}
                components={{
                  IconPrev: (
                    <Icon name="chevron-back" size={18} color={textPrimary} />
                  ),
                  IconNext: (
                    <Icon
                      name="chevron-forward"
                      size={18}
                      color={textPrimary}
                    />
                  ),
                }}
                styles={{
                  selected: { backgroundColor: accentPrimary },
                  selected_label: { color: '#FFFFFF' },
                  today: { borderColor: accentPrimary, borderWidth: 1 },
                  day_label: { color: textPrimary },
                  weekday_label: { color: textSecondary },
                  month_selector_label: {
                    color: textPrimary,
                    fontWeight: '600',
                  },
                  year_selector_label: {
                    color: textPrimary,
                    fontWeight: '600',
                  },
                  disabled_label: { color: textMuted },
                  month_label: { color: textPrimary },
                  year_label: { color: textPrimary },
                  selected_month: { backgroundColor: accentPrimary },
                  selected_month_label: { color: '#FFFFFF' },
                  selected_year: { backgroundColor: accentPrimary },
                  selected_year_label: { color: '#FFFFFF' },
                }}
              />

              {/* Target meal type */}
              <Text className="text-xs font-semibold uppercase text-text-muted mt-4 mb-2">
                {t('copyMeal.targetMeal', { defaultValue: 'Target meal' })}
              </Text>
              <View className="flex-row flex-wrap gap-2 mb-6">
                {mealTypes.map((mt) => {
                  const isSelected = mt.id === targetMealTypeId;
                  return (
                    <TouchableOpacity
                      key={mt.id}
                      accessibilityRole="button"
                      accessibilityLabel={displayMealType(mt)}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => setTargetMealTypeId(mt.id)}
                      activeOpacity={0.7}
                      className={`px-4 py-2 rounded-full border ${
                        isSelected
                          ? 'bg-accent-primary border-accent-primary'
                          : 'bg-raised border-border-subtle'
                      }`}
                    >
                      <Text
                        className={`text-sm ${
                          isSelected
                            ? 'text-white font-semibold'
                            : 'text-text-primary'
                        }`}
                      >
                        {displayMealType(mt)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Button
                variant="primary"
                onPress={handleCopy}
                accessibilityLabel={actionLabel}
                disabled={
                  isPending ||
                  !targetDate ||
                  !targetMealTypeId ||
                  // Copying a whole meal onto itself does nothing useful, but a
                  // single food can be logged again in the same meal.
                  (move
                    ? move.isDestinationDisabled(targetDate, targetMealTypeId)
                    : !source.singleFood &&
                      source.date === targetDate &&
                      source.mealTypeId === targetMealTypeId)
                }
              >
                {isPending ? pendingLabel : actionLabel}
              </Button>
              {move && (
                <Button
                  variant="ghost"
                  onPress={() => bottomSheetRef.current?.dismiss()}
                  disabled={isPending}
                >
                  {t('common.cancel', { defaultValue: 'Cancel' })}
                </Button>
              )}
            </View>
          )}
        </BottomSheetScrollView>
      </BottomSheetModal>
    );
  }
);

CopyMealSheet.displayName = 'CopyMealSheet';

export default CopyMealSheet;
