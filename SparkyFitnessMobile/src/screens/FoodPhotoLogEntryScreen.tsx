import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity, Platform } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useQuery } from '@tanstack/react-query';
import { useCSSVariable } from 'uniwind';
import Button from '../components/ui/Button';
import FoodNutritionSummary from '../components/FoodNutritionSummary';
import LiveDailyTotalsStrip, {
  useWrapLiveDailyTotals,
} from '../components/LiveDailyTotalsStrip';
import Icon from '../components/Icon';
import { useQuantityKeypad } from '../components/QuantityKeypad';
import StepperInput from '../components/StepperInput';
import BottomSheetPicker from '../components/BottomSheetPicker';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { FooterSaveBar } from '../components/FormScreenChrome';
import { useAddFoodEntry } from '../hooks/useAddFoodEntry';
import { useCreatePhotoLoggedMeal } from '../hooks/useCreatePhotoLoggedMeal';
import { useMealTypes } from '../hooks/useMealTypes';
import { usePreferences } from '../hooks';
import { useHeaderActionColors } from '../hooks/useHeaderActionColors';
import { getNetCarbsValue } from '../utils/nutrientUtils';
import { goalsQueryKey } from '../hooks/queryKeys';
import { fetchDailyGoals } from '../services/api/goalsApi';
import { fireSuccessHaptic } from '../services/haptics';
import { getMealTypeDisplayLabel } from '../utils/mealNutrition';
import { formatDateLabel, getTodayDate } from '../utils/dateUtils';
import type { FoodDisplayValues } from '../utils/foodDetails';
import { splitPickerImages, toNewImage } from '../utils/pickerImages';
import { parseDecimalInput, DECIMAL_INPUT_REGEX } from '../utils/numericInput';
import type { SaveFoodPayload } from '../services/api/foodsApi';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type {
  FoodPhotoFlowScreenProps,
  RootStackParamList,
} from '../types/navigation';
import { closeFoodPhotoFlow } from '../utils/closeFoodPhotoFlow';

function saveFoodPayloadToDisplayValues(p: SaveFoodPayload): FoodDisplayValues {
  return {
    servingSize: p.serving_size,
    servingUnit: p.serving_unit,
    calories: p.calories,
    protein: p.protein,
    carbs: p.carbs,
    fat: p.fat,
    fiber: p.dietary_fiber,
    saturatedFat: p.saturated_fat,
    sodium: p.sodium,
    sugars: p.sugars,
    transFat: p.trans_fat,
    potassium: p.potassium,
    calcium: p.calcium,
    iron: p.iron,
    caffeineMg: p.caffeine_mg,
    waterMl: p.water_ml,
    alcoholG: p.alcohol_g,
    addedSugars: p.added_sugars,
    cholesterol: p.cholesterol,
    vitaminA: p.vitamin_a,
    vitaminC: p.vitamin_c,
  };
}

type Props = FoodPhotoFlowScreenProps<'LogEntry'>;

const FoodPhotoLogEntryScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n: translationI18n } = useTranslation();
  const {
    field: quantityField,
    pad: quantityPad,
    scrollRef: quantityScrollRef,
  } = useQuantityKeypad();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const insets = useSafeAreaInsets();
  const scrollDailyTotals = useWrapLiveDailyTotals();
  const textPrimary = useCSSVariable('--color-text-primary') as string;
  const { backColor } = useHeaderActionColors();

  const params = route.params;
  const initialMealTypeId = params.mealTypeId;
  const isGrouped = params.mode === 'grouped';

  // Grouped mode has no single food to show, so the recap is built by summing
  // the reviewed ingredient rows. Both modes then render the same chrome.
  const displayName = isGrouped ? params.mealName : params.saveFoodPayload.name;
  const displayBrand = isGrouped ? null : params.saveFoodPayload.brand;

  const { mealTypes, defaultMealTypeId } = useMealTypes();
  const [selectedMealTypeId, setSelectedMealTypeId] = useState<string | null>(
    null
  );
  const [entryDate, setEntryDate] = useState<string>(
    route.params.date ?? getTodayDate()
  );
  const [quantity, setQuantity] = useState<string>('1');

  const calendarRef = useRef<CalendarSheetRef>(null);

  const { data: goals, isLoading: isGoalsLoading } = useQuery({
    queryKey: goalsQueryKey(entryDate),
    queryFn: () => fetchDailyGoals(entryDate),
    staleTime: 1000 * 60 * 5,
  });

  const displayValues = useMemo(() => {
    if (params.mode === 'combined') {
      return saveFoodPayloadToDisplayValues(params.saveFoodPayload);
    }
    // Use the nutrition the user reviewed. Summing `ingredients` would drop
    // every item matched to a saved food, since those carry no nutrition of
    // their own, and the recap would under-report the meal.
    const n = params.nutrition;
    return {
      servingSize: n.grams || 1,
      servingUnit: 'g',
      calories: n.calories,
      protein: n.protein,
      carbs: n.carbs,
      fat: n.fat,
      fiber: n.fiber,
      sugars: n.sugars,
    } as FoodDisplayValues;
  }, [params]);

  const { preferences } = usePreferences();
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';

  const servingsNumber = useMemo(() => {
    // A grouped log has no meal-level multiplier: every ingredient already
    // carries the exact grams the user reviewed.
    if (isGrouped) return 1;
    const parsed = parseDecimalInput(quantity);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [quantity, isGrouped]);

  const goalPercent = (value: number, goalValue: number | undefined) => {
    if (!goalValue || goalValue === 0) return null;
    return Math.round((value / goalValue) * 100);
  };
  const carbsForGoal =
    showNetCarbs && displayValues.fiber !== undefined
      ? getNetCarbsValue(displayValues.carbs, displayValues.fiber)
      : displayValues.carbs;
  const goalPercentages = {
    calories: goalPercent(
      displayValues.calories * servingsNumber,
      goals?.calories
    ),
    protein: goalPercent(
      displayValues.protein * servingsNumber,
      goals?.protein
    ),
    carbs: goalPercent(carbsForGoal * servingsNumber, goals?.carbs),
    fat: goalPercent(displayValues.fat * servingsNumber, goals?.fat),
  };

  // Preselect the originating meal type (MealTypeDetail → search → photo flow)
  // ONLY when it still exists in the selectable list — a stale/hidden/deleted
  // id must never be submitted for a new entry. Otherwise default once the
  // default arrives. Done during render (instead of in an effect); the
  // `!selectedMealTypeId` guard makes it self-limiting.
  const originatingTypeExists =
    initialMealTypeId != null &&
    mealTypes.some((mt) => mt.id === initialMealTypeId);
  if (!selectedMealTypeId && originatingTypeExists) {
    setSelectedMealTypeId(initialMealTypeId);
  } else if (!selectedMealTypeId && defaultMealTypeId) {
    setSelectedMealTypeId(defaultMealTypeId);
  }

  const {
    logEstimateAsync,
    isPending: isLoggingEstimate,
    invalidateCache: invalidatePhotoLogCache,
  } = useCreatePhotoLoggedMeal({
    onSuccess: (_result, photoSaved) => {
      fireSuccessHaptic();
      // The hook's own toast says the photo was not saved; keep it on screen.
      if (photoSaved) {
        Toast.show({
          type: 'success',
          text1: t('foodPhotoLogEntry.estimateSaved', {
            defaultValue: 'Estimate saved',
          }),
        });
      }
      closeFoodPhotoFlow(
        navigation.getParent<NativeStackNavigationProp<RootStackParamList>>()
      );
    },
  });

  const {
    addEntryAsync,
    isPending: isAddingFood,
    invalidateCache,
  } = useAddFoodEntry({
    onSuccess: (_entry, photoOutcome) => {
      fireSuccessHaptic();
      // The hook's own toast says the photo was not saved; keep it on screen.
      if (photoOutcome === 'none' || photoOutcome === 'saved') {
        Toast.show({
          type: 'success',
          text1: t('foodPhotoLogEntry.estimateSaved', {
            defaultValue: 'Estimate saved',
          }),
        });
      }
      closeFoodPhotoFlow(
        navigation.getParent<NativeStackNavigationProp<RootStackParamList>>()
      );
    },
  });

  const handleQuantityChange = (text: string) => {
    if (text === '' || DECIMAL_INPUT_REGEX.test(text)) setQuantity(text);
  };

  const adjustQuantity = (delta: number, text: string) => {
    const current = parseDecimalInput(text);
    const base = Number.isFinite(current) && current > 0 ? current : 0;
    const next = String(Math.max(0, Math.round((base + delta) * 100) / 100));
    setQuantity(next);
    return next;
  };

  const mealPickerOptions = useMemo(
    () =>
      mealTypes.map((mt) => ({
        label: getMealTypeDisplayLabel(mt, t),
        value: mt.id,
      })),
    [mealTypes, t]
  );
  const selectedMealLabel = useMemo(() => {
    const found = mealTypes.find((mt) => mt.id === selectedMealTypeId);
    return found
      ? getMealTypeDisplayLabel(found, t)
      : t('foodPhotoLogEntry.selectMeal', { defaultValue: 'Select Meal' });
  }, [mealTypes, selectedMealTypeId, t]);

  const isPending = isAddingFood || isLoggingEstimate;

  const handleSave = async () => {
    if (isPending) return;

    if (!selectedMealTypeId) {
      Toast.show({
        type: 'error',
        text1: t('foodPhotoLogEntry.selectMealType', {
          defaultValue: 'Select a meal type',
        }),
      });
      return;
    }

    if (params.mode === 'grouped') {
      // The Servings row is hidden for a grouped log: the portion was already
      // described on the review screen, in that dish's own unit, and travels
      // with the payload for the server to apply.
      const selectedMealType = mealTypes.find(
        (mt) => mt.id === selectedMealTypeId
      );
      try {
        await logEstimateAsync({
          photoUris: params.photoUris,
          payload: {
            mode: 'grouped',
            entry_date: entryDate,
            entry_time: null,
            meal_type: selectedMealType?.name ?? '',
            meal_type_id: selectedMealTypeId,
            name: params.mealName,
            description: params.description ?? null,
            notes: params.notes ?? null,
            items: params.ingredients,
            serving_size: params.servingSize,
            serving_unit: params.servingUnit,
            total_servings: params.totalServings,
            consumed_quantity: params.consumedQuantity,
            // Only set when the user picked "Ingredients + reusable meal"; the
            // server rejects it outside grouped mode.
            ...(params.saveAsMeal
              ? { save_as_meal: { name: params.mealName } }
              : {}),
          },
        });
        invalidatePhotoLogCache(entryDate);
      } catch {
        // useCreatePhotoLoggedMeal shows its own toast on error.
      }
      return;
    }

    const { saveFoodPayload } = params;
    const servingsValue = parseDecimalInput(quantity);
    if (!Number.isFinite(servingsValue) || servingsValue <= 0) {
      Toast.show({
        type: 'error',
        text1: t('foodPhotoLogEntry.invalidServings', {
          defaultValue: 'Invalid servings',
        }),
        text2: t('foodPhotoLogEntry.positiveServings', {
          defaultValue: 'Servings must be a positive number.',
        }),
      });
      return;
    }

    const entryQuantity =
      Math.round(servingsValue * saveFoodPayload.serving_size * 1000) / 1000;

    try {
      await addEntryAsync({
        saveFoodPayload,
        createEntryPayload: {
          quantity: entryQuantity,
          unit: saveFoodPayload.serving_unit,
          meal_type_id: selectedMealTypeId,
          entry_date: entryDate,
        },
        entryImages: params.photoUris?.length
          ? splitPickerImages(params.photoUris.map(toNewImage))
          : undefined,
      });
      invalidateCache(entryDate);
    } catch {
      // useAddFoodEntry shows its own toast on error.
    }
  };

  const dailyTotals = (
    <LiveDailyTotalsStrip
      date={entryDate}
      delta={{
        calories: displayValues.calories * servingsNumber,
        protein: displayValues.protein * servingsNumber,
        carbs: displayValues.carbs * servingsNumber,
        fat: displayValues.fat * servingsNumber,
        fiber: (displayValues.fiber ?? 0) * servingsNumber,
      }}
      showNetCarbs={showNetCarbs}
      className={scrollDailyTotals ? '-mx-4 -mt-4 mb-4' : undefined}
    />
  );

  return (
    <View
      className="flex-1 bg-background"
      style={Platform.OS === 'android' ? { paddingTop: insets.top } : undefined}
    >
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border-subtle">
        <Button
          variant="ghost"
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          className="z-10 p-0"
          accessibilityLabel={t('foodPhotoLogEntry.back', {
            defaultValue: 'Back',
          })}
        >
          <Icon name="chevron-back" size={22} color={backColor} />
        </Button>
        <Text className="absolute left-0 right-0 text-center text-text-primary text-lg font-semibold">
          {t('foodPhotoLogEntry.title', { defaultValue: 'Log entry' })}
        </Text>
      </View>

      {!scrollDailyTotals && dailyTotals}

      <KeyboardAwareScrollView
        ref={quantityScrollRef}
        contentContainerClassName="px-4 py-4"
        bottomOffset={80}
        keyboardShouldPersistTaps="handled"
      >
        {scrollDailyTotals && dailyTotals}
        <View className="mb-4">
          <FoodNutritionSummary
            name={displayName}
            brand={displayBrand}
            values={displayValues}
            servings={servingsNumber}
            goalPercentages={goalPercentages}
            goalsLoading={isGoalsLoading}
            showNetCarbs={showNetCarbs}
          />
        </View>

        {/* Meal row */}
        <View className="flex-row items-center mb-4">
          <Text className="text-text-secondary text-base mr-2">
            {t('foodPhotoLogEntry.meal', { defaultValue: 'Meal' })}
          </Text>
          <BottomSheetPicker
            value={selectedMealTypeId ?? ''}
            options={mealPickerOptions}
            onSelect={(value) => setSelectedMealTypeId(value)}
            title={t('foodPhotoLogEntry.selectMeal', {
              defaultValue: 'Select Meal',
            })}
            renderTrigger={({ onPress }) => (
              <TouchableOpacity
                onPress={onPress}
                activeOpacity={0.7}
                className="flex-row items-center"
              >
                <Text className="text-text-primary text-base font-medium mx-1.5">
                  {selectedMealLabel}
                </Text>
                <Icon
                  name="chevron-down"
                  size={12}
                  color={textPrimary}
                  weight="medium"
                />
              </TouchableOpacity>
            )}
          />
        </View>

        {/* Date row */}
        <View className="flex-row items-center mb-4">
          <Text className="text-text-secondary text-base mr-2">
            {t('foodPhotoLogEntry.date', { defaultValue: 'Date' })}
          </Text>
          <TouchableOpacity
            onPress={() => calendarRef.current?.present()}
            activeOpacity={0.7}
            className="flex-row items-center"
          >
            <Text className="text-text-primary text-base font-medium">
              {formatDateLabel(entryDate, t, dateLocale)}
            </Text>
            <Icon
              name="chevron-down"
              size={12}
              color={textPrimary}
              style={{ marginLeft: 6 }}
              weight="medium"
            />
          </TouchableOpacity>
        </View>

        {/* Servings row — hidden for a grouped log, where the amounts live on
            each ingredient and a meal-level multiplier would be misleading. */}
        {isGrouped ? (
          <Text className="text-text-secondary text-sm mb-4">
            {t('foodPhotoLogEntry.groupedSummary', {
              defaultValue: '{{count}} ingredients will be logged as one meal.',
              count: params.mode === 'grouped' ? params.ingredients.length : 0,
            })}
          </Text>
        ) : (
          <View className="flex-row items-center justify-between mb-4">
            <Text className="text-text-secondary text-base">
              {t('foodPhotoLogEntry.servings', { defaultValue: 'Servings' })}
            </Text>
            <StepperInput
              keypad={quantityField}
              value={quantity}
              onChangeText={handleQuantityChange}
              onIncrement={(text) => adjustQuantity(1, text)}
              onDecrement={(text) => adjustQuantity(-1, text)}
              keyboardType="decimal-pad"
            />
          </View>
        )}
      </KeyboardAwareScrollView>

      {quantityPad ?? (
        <FooterSaveBar
          onPress={() => {
            void handleSave();
          }}
          disabled={isPending}
          busy={isPending}
        />
      )}

      <CalendarSheet
        ref={calendarRef}
        selectedDate={entryDate}
        onSelectDate={(date) => setEntryDate(date)}
      />
    </View>
  );
};

export default FoodPhotoLogEntryScreen;
