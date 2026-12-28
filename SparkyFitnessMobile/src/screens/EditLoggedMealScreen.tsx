import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getAppLocale } from '../localization';
import ShareRow from '../components/share/ShareRow';
import { useTranslation } from 'react-i18next';
import { getLocalizedMealLabel } from '../constants/meals';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Button from '../components/ui/Button';
import FormInput from '../components/FormInput';
import MarkdownNotesField from '../components/MarkdownNotesField';
import { NoteMarkdown } from '../components/NoteMarkdown';
import EntryImageOverride from '../components/EntryImageOverride';
import Icon from '../components/Icon';
import { useScreenHeader } from '../hooks/useScreenHeader';
import StepperInput from '../components/StepperInput';
import BottomSheetPicker from '../components/BottomSheetPicker';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import {
  computeFoodNutritionDelta,
  toHourMinute,
  energyFromKcal,
} from '@workspace/shared';
import LiveDailyTotalsStrip from '../components/LiveDailyTotalsStrip';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import { usableFoodImages } from '../utils/foodImages';
import NutritionMacroCard from '../components/NutritionMacroCard';
import StatusView from '../components/StatusView';
import SwipeableIngredientRow from '../components/SwipeableIngredientRow';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useMealTypes,
  usePreferences,
  useSetFoodEntryMealImages,
  useClearFoodEntryMealImage,
} from '../hooks';
import { useFoodEntryMealDetails } from '../hooks/useFoodEntryMealDetails';
import { useUpdateFoodEntryMeal } from '../hooks/useUpdateFoodEntryMeal';
import { useDeleteFoodEntryMeal } from '../hooks/useDeleteFoodEntryMeal';
import { consumePendingMealIngredientSelection } from '../services/mealBuilderSelection';
import { formatDate, formatDateLabel, normalizeDate } from '../utils/dateUtils';
import { getFoodEntryMealTypeLabel } from '../utils/mealNutrition';
import { buildMealIngredientDraftFromEntryMealFood } from '../utils/mealBuilderDraft';
import {
  formatCaloriesDisplay,
  formatServingSizeDisplay,
  formatServingSizeForDisplay,
} from '../utils/foodDetails';
import { DECIMAL_INPUT_REGEX, parseDecimalInput } from '../utils/numericInput';
import { mealIngredientDraftToFoodInfo } from '../types/foodInfo';
import type { MealIngredientDraft } from '../types/meals';
import type { FoodEntryMealUpdateData } from '../types/foodEntryMeals';
import type { RootStackScreenProps } from '../types/navigation';
import { energyUnitLabel } from '../utils/energyUnit';
import { useEnergyUnit } from '../hooks/useEnergyUnit';

type EditLoggedMealScreenProps = RootStackScreenProps<'EditLoggedMeal'>;

interface IngredientTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
}

// Sum nutrition across the ingredient drafts at their stored quantities (each
// food scaled by its own quantity / serving_size). The meal-level servings
// factor is applied by the caller. Recomputing here (rather than reading
// meal.calories) keeps totals correct after foods are added/removed/edited.
function computeBaseTotals(
  ingredients: MealIngredientDraft[]
): IngredientTotals {
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let fiber = 0;
  let hasFiber = false;
  for (const food of ingredients) {
    const scale = food.serving_size > 0 ? food.quantity / food.serving_size : 0;
    calories += (food.calories ?? 0) * scale;
    protein += (food.protein ?? 0) * scale;
    carbs += (food.carbs ?? 0) * scale;
    fat += (food.fat ?? 0) * scale;
    if (food.dietary_fiber != null) {
      hasFiber = true;
      fiber += food.dietary_fiber * scale;
    }
  }
  return { calories, protein, carbs, fat, fiber: hasFiber ? fiber : undefined };
}

const EditLoggedMealScreen: React.FC<EditLoggedMealScreenProps> = ({
  navigation,
  route,
}) => {
  const { t, i18n: translationI18n } = useTranslation();
  const energyUnit = useEnergyUnit();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const { foodEntryMealId, initialMeal } = route.params;
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const calendarRef = useRef<CalendarSheetRef>(null);
  const timeSheetRef = useRef<TimeSheetRef>(null);

  const { meal, isLoading, isError, error } = useFoodEntryMealDetails(
    foodEntryMealId,
    { initialMeal }
  );

  // Per-entry override photo for this logged meal. Never written back to the
  // meal template, which is what an entry without an override falls back to.
  const { setImages: setMealEntryImages, isPending: isSettingMealImage } =
    useSetFoodEntryMealImages(foodEntryMealId, meal?.entry_date ?? '');
  const { clearImage: clearMealEntryImage, isPending: isClearingMealImage } =
    useClearFoodEntryMealImage(foodEntryMealId, meal?.entry_date ?? '');
  const isMealImagePending = isSettingMealImage || isClearingMealImage;
  const { mealTypes } = useMealTypes();
  const { preferences } = usePreferences();
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';

  const [name, setName] = useState<string | null>(null);
  // null means "untouched", matching the other fields on this screen.
  const [notes, setNotes] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [entryTime, setEntryTime] = useState<string | null>(null);
  const [selectedMealId, setSelectedMealId] = useState<string | undefined>(
    undefined
  );
  const [quantityText, setQuantityText] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState<MealIngredientDraft[]>([]);
  const [initializedMealId, setInitializedMealId] = useState<string | null>(
    null
  );
  const [foodsTouched, setFoodsTouched] = useState(false);
  // Latest displayScale, read inside useFocusEffect without re-creating it.
  const displayScaleRef = useRef(1);

  // Seed the editable ingredient list once the meal loads. meal.foods come back
  // at their stored quantities: for non-template meals that is the consumed
  // amount at the meal's logged servings (server multiplier is 1.0); for
  // template meals it is the recipe base, which the server rescales. Either way
  // the Servings stepper rescales via scaleFactor (defined below). Guard on
  // meal.id so returning from the food picker (which re-focuses and may refetch)
  // never clobbers in-progress edits.
  useEffect(() => {
    if (!meal || initializedMealId === meal.id) return;
    // One-time form initialization from the async-loaded meal, guarded by its id.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIngredients(meal.foods.map(buildMealIngredientDraftFromEntryMealFood));
    setInitializedMealId(meal.id);
  }, [meal, initializedMealId]);

  // Consume a food chosen via the meal-builder picker flow: append on add, or
  // replace at index on edit. Mirrors MealAddScreen's selection handoff.
  useFocusEffect(
    useCallback(() => {
      const selection = consumePendingMealIngredientSelection();
      if (!selection) return;
      // The picker works in CONSUMED amounts (what the user sees on the row), so
      // unscale back to the base quantity we store and save.
      const scale = displayScaleRef.current;
      const ingredient = {
        ...selection.ingredient,
        quantity:
          scale > 0
            ? selection.ingredient.quantity / scale
            : selection.ingredient.quantity,
      };
      setIngredients((current) => {
        const next = [...current];
        if (
          selection.ingredientIndex != null &&
          selection.ingredientIndex >= 0 &&
          selection.ingredientIndex < next.length
        ) {
          next[selection.ingredientIndex] = {
            ...ingredient,
            food_entry_id: current[selection.ingredientIndex]?.food_entry_id,
          };
          return next;
        }
        next.push({ ...ingredient, food_entry_id: null });
        return next;
      });
      setFoodsTouched(true);
    }, [])
  );

  const effectiveName = name ?? meal?.name ?? '';
  const effectiveNotes = notes ?? meal?.notes ?? '';
  const effectiveDate =
    selectedDate ?? (meal ? normalizeDate(meal.entry_date) : null);
  const effectiveEntryTime =
    entryTime ?? (meal ? (toHourMinute(meal.entry_time) ?? '') : '');
  const effectiveMealId = selectedMealId ?? meal?.meal_type_id ?? undefined;
  const effectiveQuantityText =
    quantityText ?? (meal ? String(meal.quantity) : '');
  const quantity = parseDecimalInput(effectiveQuantityText) || 0;
  const originalQuantity =
    meal?.quantity && meal.quantity > 0 ? meal.quantity : 1;
  // Rescale stored component quantities by the CHANGE in servings, not the raw
  // servings count: meal.foods are already at the logged-servings amount
  // (originalQuantity), so the factor is newServings / loadedServings. This
  // matches the server, which persists non-template components verbatim
  // (multiplier 1.0). Multiplying by `quantity` directly would double-count
  // whenever the meal was logged at servings != 1.
  const scaleFactor = originalQuantity > 0 ? quantity / originalQuantity : 0;

  const selectedMealType = mealTypes.find((mt) => mt.id === effectiveMealId);
  const mealTypeLabel = useCallback(
    (mealType: (typeof mealTypes)[number]) =>
      mealType.user_id == null
        ? getLocalizedMealLabel(
            t,
            mealType.name.toLowerCase() === 'snack'
              ? 'snacks'
              : mealType.name.toLowerCase()
          )
        : mealType.name,
    [t]
  );
  const mealPickerOptions = useMemo(
    () => mealTypes.map((mt) => ({ label: mealTypeLabel(mt), value: mt.id })),
    [mealTypes, mealTypeLabel]
  );
  const entryMealTypeLabel = selectedMealType
    ? mealTypeLabel(selectedMealType)
    : meal
      ? getFoodEntryMealTypeLabel(meal, mealTypes, t)
      : t('mealTypes.other', { defaultValue: 'Other' });

  const initialDate = meal ? normalizeDate(meal.entry_date) : null;
  const dirty =
    meal != null &&
    ((name !== null && name !== meal.name) ||
      (selectedDate !== null && selectedDate !== initialDate) ||
      (entryTime !== null &&
        entryTime !== (toHourMinute(meal.entry_time) ?? '')) ||
      (selectedMealId !== undefined && selectedMealId !== meal.meal_type_id) ||
      (quantityText !== null && quantity !== meal.quantity) ||
      (notes !== null && notes !== (meal.notes ?? '')) ||
      foodsTouched);

  const {
    updateMeal,
    isPending: isSavePending,
    invalidateCache: invalidateUpdateCache,
  } = useUpdateFoodEntryMeal({
    mealId: foodEntryMealId,
    entryDate: meal?.entry_date ?? '',
    onSuccess: () => {
      invalidateUpdateCache(effectiveDate ?? undefined);
      navigation.goBack();
    },
    // Kept on the phone: the day is read again with the meal on it.
    onKeptOnPhone: () => {
      invalidateUpdateCache(effectiveDate ?? undefined);
      navigation.goBack();
    },
  });

  const {
    confirmAndDelete,
    isPending: isDeletePending,
    invalidateCache: invalidateDeleteCache,
  } = useDeleteFoodEntryMeal({
    mealId: foodEntryMealId,
    entryDate: meal?.entry_date ?? '',
    onSuccess: () => {
      invalidateDeleteCache();
      navigation.goBack();
    },
  });

  const isRowBusy = isSavePending || isDeletePending;

  const baseTotals = useMemo(
    () => computeBaseTotals(ingredients),
    [ingredients]
  );

  // Whether the server applies a portion multiplier to this entry's components.
  // This mirrors the gate in resolveLoggedMealPortion: a linked template OR a
  // snapshotted yield is enough. Checking meal_template_id alone used to be
  // equivalent, but an entry whose template was deleted keeps its snapshot and
  // is still scaled, so the template check would both misrender it and
  // double-scale it on save.
  const serverScalesComponents = Boolean(
    meal?.meal_template_id || meal?.entry_total_servings
  );

  // Scaled meals come back with component foods at recipe BASE quantities but
  // meal.calories as the CONSUMED total (server divides foods by the storage
  // multiplier on read, foodEntryService.ts). Base totals alone would therefore
  // understate the meal, so recover that multiplier (consumed / base) from the
  // loaded snapshot and fold it into all display scaling. Unscaled meals
  // already store consumed amounts, so this is 1 for them.
  const templateScale = useMemo(() => {
    // Guard null/zero calories: without it a scaled meal with no aggregate
    // calories would yield templateScale 0 and zero out the whole display.
    if (!serverScalesComponents || !meal?.calories) return 1;
    const base = computeBaseTotals(
      meal.foods.map(buildMealIngredientDraftFromEntryMealFood)
    ).calories;
    return base > 0 ? meal.calories / base : 1;
  }, [meal, serverScalesComponents]);

  // Keep displayScaleRef current so the deferred handlers (editIngredient and
  // the meal-builder focus effect) unscale consumed amounts using the latest
  // scale. Updated in an effect rather than during render to satisfy
  // react-hooks/refs.
  useLayoutEffect(() => {
    displayScaleRef.current = templateScale * scaleFactor;
  });

  const [accentColor, textPrimary] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-primary',
  ]) as [string, string];

  const updateQuantityText = (text: string) => {
    if (DECIMAL_INPUT_REGEX.test(text)) {
      setQuantityText(text);
    }
  };

  const clampQuantity = () => {
    if (quantity <= 0) {
      setQuantityText('1');
    }
  };

  const adjustQuantity = (delta: number) => {
    const step = 0.5;
    const next = quantity + delta * step;
    setQuantityText(String(Math.max(step, next)));
  };

  const openIngredientPicker = () => {
    navigation.push('FoodSearch', { pickerMode: 'meal-builder' });
  };

  const editIngredient = (index: number) => {
    const ingredient = ingredients[index];
    if (!ingredient) return;
    // Open the editor on the CONSUMED quantity the user sees on the row; the
    // return path (useFocusEffect) unscales it back to base.
    const scaledIngredient = {
      ...ingredient,
      quantity: ingredient.quantity * displayScaleRef.current,
    };
    navigation.navigate('FoodEntryAdd', {
      item: mealIngredientDraftToFoodInfo(scaledIngredient),
      pickerMode: 'meal-builder',
      ingredientIndex: index,
      returnDepth: 1,
    });
  };

  // SwipeableIngredientRow confirms before invoking this. Removal is always
  // staged and committed on Save, including the last ingredient: canSave blocks
  // saving an empty meal, so the user can swap the final food (remove, Add Food)
  // without losing the meal entry. Deleting the whole meal is the dedicated
  // "Delete Meal" button.
  const handleRemoveIngredient = (index: number) => {
    setIngredients((current) => current.filter((_, i) => i !== index));
    setFoodsTouched(true);
  };

  const canSave =
    dirty &&
    Number.isFinite(quantity) &&
    quantity > 0 &&
    !!meal &&
    ingredients.length > 0 &&
    // Diary snapshots remain editable after their library food/variant is
    // deleted. Zero amounts are retained for unmeasured recipe ingredients.
    ingredients.every(
      (food) => Number.isFinite(food.quantity) && food.quantity >= 0
    ) &&
    ingredients.some((food) => food.quantity > 0) &&
    !!effectiveDate;

  const handleSave = () => {
    if (!meal || !canSave || !effectiveDate) return;

    const payload: FoodEntryMealUpdateData = {
      name: effectiveName,
      meal_type: selectedMealType?.name ?? meal.meal_type,
      meal_type_id: effectiveMealId,
      entry_date: effectiveDate,
      entry_time: effectiveEntryTime || null,
      notes: effectiveNotes.trim() || null,
      quantity,
      unit: meal.unit,
      meal_template_id: meal.meal_template_id,
      entry_total_servings: meal.entry_total_servings,
      foods: ingredients.map(({ brand: _brand, ...food }) => ({
        ...food,
        // Unscaled meals persist consumed component quantities verbatim; meals
        // the server rescales (linked template or snapshotted yield) take base
        // values, because it applies the multiplier itself on write.
        quantity: serverScalesComponents
          ? food.quantity
          : food.quantity * scaleFactor,
      })),
    };

    // The meal as one Diary entry while the save waits on the phone: the
    // totals are the ones this screen shows for the saved amounts.
    updateMeal(payload, {
      food_name: effectiveName,
      meal_type: payload.meal_type,
      meal_type_id: effectiveMealId,
      quantity,
      unit: meal.unit,
      entry_date: effectiveDate,
      entry_time: effectiveEntryTime || null,
      notes: effectiveNotes.trim() || null,
      calories: baseTotals.calories * templateScale * scaleFactor,
      protein: baseTotals.protein * templateScale * scaleFactor,
      carbs: baseTotals.carbs * templateScale * scaleFactor,
      fat: baseTotals.fat * templateScale * scaleFactor,
      dietary_fiber:
        baseTotals.fiber != null
          ? baseTotals.fiber * templateScale * scaleFactor
          : undefined,
    });
  };

  // Diary drill-in, so the left slot stays a back chevron (not a modal X).
  const header = useScreenHeader({
    left: { kind: 'back' },
    right: {
      kind: 'primary',
      label: t('common.save', { defaultValue: 'Save' }),
      busyLabel: t('common.saving', { defaultValue: 'Saving…' }),
      busy: isSavePending,
      disabled: !canSave || isRowBusy,
      onPress: handleSave,
      accessibilityLabel: t('editLoggedMeal.accessibility.saveMeal', {
        defaultValue: 'Save meal',
      }),
      identifier: 'edit-logged-meal-save',
    },
  });

  if (isLoading) {
    // The bar keeps the spinner where it was below the status bar, and gives
    // a way back while the meal loads (Save stays disabled until it does).
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView loading />
      </View>
    );
  }

  if (isError || !meal) {
    throw error instanceof Error ? error : new Error('Failed to load meal');
  }

  // displayScale converts a draft's stored quantity to the consumed amount:
  // templateScale (base -> consumed for template meals) x scaleFactor (the
  // change in servings). Used by both the nutrition card and the rows so they
  // always agree with each other and with the saved payload.
  const displayScale = templateScale * scaleFactor;
  const scaledCalories = baseTotals.calories * displayScale;
  const scaledProtein = baseTotals.protein * displayScale;
  const scaledCarbs = baseTotals.carbs * displayScale;
  const scaledFat = baseTotals.fat * displayScale;
  const scaledFiber =
    baseTotals.fiber != null ? baseTotals.fiber * displayScale : undefined;

  return (
    <View className="flex-1 bg-background">
      {header}
      {effectiveDate && (
        <LiveDailyTotalsStrip
          date={effectiveDate}
          delta={computeFoodNutritionDelta(
            {
              calories: scaledCalories,
              protein: scaledProtein,
              carbs: scaledCarbs,
              fat: scaledFat,
              fiber: scaledFiber ?? 0,
            },
            effectiveDate === initialDate
              ? {
                  calories: meal.calories,
                  protein: meal.protein,
                  carbs: meal.carbs,
                  fat: meal.fat,
                  fiber: meal.dietary_fiber ?? 0,
                }
              : null
          )}
          showNetCarbs={showNetCarbs}
        />
      )}

      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 py-4 gap-4"
        contentContainerStyle={{
          paddingBottom: insets.bottom + 16 + activeWorkoutBarPadding,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Name */}
        <View>
          <Text className="text-text-secondary text-sm mb-1">
            {t('editLoggedMeal.fields.mealName', { defaultValue: 'Meal name' })}
          </Text>
          <FormInput
            value={effectiveName}
            onChangeText={setName}
            placeholder={t('editLoggedMeal.fields.mealName', {
              defaultValue: 'Meal name',
            })}
            accessibilityLabel={t('editLoggedMeal.accessibility.mealName', {
              defaultValue: 'Meal name',
            })}
            autoCapitalize="sentences"
          />
        </View>

        {meal?.meal_notes ? (
          <View>
            <Text className="text-xs font-semibold uppercase text-text-muted mb-1">
              {t('editLoggedMeal.fields.aboutThisMeal', {
                defaultValue: 'About this meal',
              })}
            </Text>
            <View className="rounded-lg border border-border-subtle bg-raised px-3 py-2">
              <NoteMarkdown
                text={meal.meal_notes}
                fontSize={14}
                images={usableFoodImages(meal.meal_images)}
              />
            </View>
          </View>
        ) : null}

        <MarkdownNotesField
          images={[
            ...usableFoodImages(meal?.images),
            ...usableFoodImages(meal?.meal_images),
          ]}
          value={effectiveNotes}
          onCommit={setNotes}
          label={t('editLoggedMeal.fields.notes', {
            defaultValue: 'Note for this entry',
          })}
        />

        <EntryImageOverride
          images={meal?.images}
          inheritedImages={meal?.meal_images}
          onSave={setMealEntryImages}
          onClear={clearMealEntryImage}
          isPending={isMealImagePending}
        />

        {/* Aggregate nutrition */}
        <NutritionMacroCard
          calories={scaledCalories}
          protein={scaledProtein}
          carbs={scaledCarbs}
          fat={scaledFat}
          fiber={scaledFiber}
          showNetCarbs={showNetCarbs}
        />

        {/* Quantity */}
        <View>
          <Text className="text-text-secondary text-sm mb-1">
            {t('editLoggedMeal.fields.servings', { defaultValue: 'Servings' })}
          </Text>
          <View className="flex-row items-center">
            <StepperInput
              value={effectiveQuantityText}
              onChangeText={updateQuantityText}
              onBlur={clampQuantity}
              onIncrement={() => adjustQuantity(1)}
              onDecrement={() => adjustQuantity(-1)}
              keyboardType="decimal-pad"
            />
            <Text className="text-text-primary text-base font-medium ml-2">
              {meal.unit}
            </Text>
          </View>
        </View>

        {/* Date row */}
        <Animated.View
          layout={LinearTransition.duration(300)}
          className="flex-row items-center"
        >
          <View className="flex-1 flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {t('common.date', { defaultValue: 'Date' })}
            </Text>
            <TouchableOpacity
              onPress={() => calendarRef.current?.present()}
              activeOpacity={0.7}
              className="flex-row items-center"
              accessibilityRole="button"
              accessibilityLabel={t('editLoggedMeal.accessibility.date', {
                defaultValue: 'Select date: {{date}}',
                date: effectiveDate ?? '',
              })}
            >
              <Text className="text-text-primary text-base font-medium">
                {effectiveDate
                  ? formatDateLabel(effectiveDate, t, dateLocale)
                  : ''}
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

          {/* Meal type */}
          <View className="flex-1 flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {t('editLoggedMeal.fields.meal', { defaultValue: 'Meal' })}
            </Text>
            {selectedMealType && effectiveMealId ? (
              <BottomSheetPicker
                value={effectiveMealId}
                options={mealPickerOptions}
                onSelect={(id) => setSelectedMealId(id)}
                title={t('editLoggedMeal.fields.selectMeal', {
                  defaultValue: 'Select Meal',
                })}
                renderTrigger={({ onPress }) => (
                  <TouchableOpacity
                    onPress={onPress}
                    activeOpacity={0.7}
                    className="flex-row items-center"
                    accessibilityRole="button"
                    accessibilityLabel={t('editLoggedMeal.accessibility.meal', {
                      defaultValue: 'Select meal: {{meal}}',
                      meal: selectedMealType
                        ? mealTypeLabel(selectedMealType)
                        : '',
                    })}
                  >
                    <Text className="text-text-primary text-base font-medium">
                      {mealTypeLabel(selectedMealType)}
                    </Text>
                    <Icon
                      name="chevron-down"
                      size={12}
                      color={textPrimary}
                      style={{ marginLeft: 6 }}
                      weight="medium"
                    />
                  </TouchableOpacity>
                )}
              />
            ) : (
              <Text className="text-text-primary text-base font-medium">
                {entryMealTypeLabel}
              </Text>
            )}
          </View>
        </Animated.View>

        {/* Time row */}
        <Animated.View
          layout={LinearTransition.duration(300)}
          className="flex-row items-center"
        >
          <Text className="text-text-secondary text-base mr-2">
            {t('editLoggedMeal.fields.time', { defaultValue: 'Time' })}
          </Text>
          <TouchableOpacity
            onPress={() => timeSheetRef.current?.present()}
            activeOpacity={0.7}
            className="flex-row items-center"
            accessibilityRole="button"
            accessibilityLabel={t('editLoggedMeal.accessibility.time', {
              defaultValue: 'Select time: {{time}}',
              time:
                formatTimeLabel(effectiveEntryTime, preferences?.time_format) ??
                t('common.none', { defaultValue: 'None' }),
            })}
          >
            <Text className="text-text-primary text-base font-medium">
              {formatTimeLabel(effectiveEntryTime, preferences?.time_format) ??
                t('common.none', { defaultValue: 'None' })}
            </Text>
            <Icon
              name="chevron-down"
              size={12}
              color={textPrimary}
              style={{ marginLeft: 6 }}
              weight="medium"
            />
          </TouchableOpacity>
          {effectiveEntryTime !== '' && (
            <TouchableOpacity
              activeOpacity={0.7}
              className="flex-row items-center ml-4"
              onPress={() => setEntryTime('')}
              accessibilityRole="button"
              accessibilityLabel={t('editLoggedMeal.accessibility.clearTime', {
                defaultValue: 'Clear entry time',
              })}
            >
              <Text className="text-text-link text-sm font-medium">
                {t('common.clear', { defaultValue: 'Clear' })}
              </Text>
            </TouchableOpacity>
          )}
        </Animated.View>

        {/* Component foods: tap a row to edit, swipe to remove, button to add. */}
        <View className="mt-2">
          <Text className="text-text-secondary text-sm mb-2">
            {t('editLoggedMeal.fields.foodsInMeal', {
              defaultValue: 'Foods in this meal',
            })}
          </Text>
          {ingredients.length > 0 ? (
            <View className="bg-surface rounded-xl overflow-hidden">
              {ingredients.map((food, index) => {
                // Show consumed amounts (stored quantity x servings change), so
                // rows stay consistent with the nutrition card and the payload.
                const scaledQty = food.quantity * displayScale;
                const scale =
                  food.serving_size > 0 ? scaledQty / food.serving_size : 0;
                const foodCals = formatCaloriesDisplay(
                  energyFromKcal((food.calories ?? 0) * scale, energyUnit)
                );
                return (
                  <SwipeableIngredientRow
                    key={`${food.food_id}-${food.variant_id}-${index}`}
                    foodName={
                      food.food_name ??
                      t('common.food', { defaultValue: 'Food' })
                    }
                    quantityLabel={`${formatServingSizeDisplay(scaledQty)} ${food.unit}`}
                    caloriesLabel={`${foodCals} ${energyUnitLabel(energyUnit, t)}`}
                    showBottomBorder={index < ingredients.length - 1}
                    isLastIngredient={ingredients.length === 1}
                    disabled={isRowBusy}
                    onPress={() => editIngredient(index)}
                    onConfirmDelete={() => handleRemoveIngredient(index)}
                  />
                );
              })}
            </View>
          ) : (
            <Text className="text-text-muted text-sm">
              {t('editLoggedMeal.states.noFoods', {
                defaultValue: 'No foods in this meal yet.',
              })}
            </Text>
          )}

          <View className="items-center pt-3">
            <Button
              variant="ghost"
              onPress={openIngredientPicker}
              disabled={isRowBusy}
              className="min-h-11 flex-row items-center gap-1.5 rounded-xl px-3 py-2"
              accessibilityLabel={t('editLoggedMeal.actions.addFood', {
                defaultValue: 'Add Food',
              })}
            >
              <Icon name="add" size={16} color={accentColor} />
              <Text className="text-accent-primary text-sm font-semibold">
                {t('editLoggedMeal.actions.addFood', {
                  defaultValue: 'Add Food',
                })}
              </Text>
            </Button>
          </View>
        </View>

        {/* The post is built from what is saved, not from unsaved edits. */}
        {meal && !dirty ? (
          <ShareRow
            request={{
              kind: 'meal',
              social: { kind: 'meal', id: meal.id, label: meal.name },
              name: meal.name,
              subtitle: formatDate(meal.entry_date, getAppLocale()),
              nutrition: {
                calories: meal.calories,
                protein: meal.protein,
                carbs: meal.carbs,
                fat: meal.fat,
              },
              items: meal.foods.map((food) => ({
                name: food.food_name ?? '',
                amount: `${formatServingSizeForDisplay(food.quantity)} ${food.unit}`,
              })),
            }}
          />
        ) : null}

        {/* Delete meal */}
        <Button
          variant="destructive"
          onPress={confirmAndDelete}
          disabled={isRowBusy}
          className="mt-2"
        >
          {isDeletePending
            ? t('common.deleting', { defaultValue: 'Deleting...' })
            : t('editLoggedMeal.actions.deleteMeal', {
                defaultValue: 'Delete Meal',
              })}
        </Button>
      </ScrollView>

      <CalendarSheet
        ref={calendarRef}
        selectedDate={effectiveDate ?? ''}
        onSelectDate={(date) => setSelectedDate(date)}
      />
      <TimeSheet
        ref={timeSheetRef}
        value={effectiveEntryTime}
        onSelectTime={(time) => setEntryTime(time)}
      />
    </View>
  );
};

export default EditLoggedMealScreen;
