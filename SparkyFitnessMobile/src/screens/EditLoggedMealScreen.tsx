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
import { useQuantityKeypad } from '../components/QuantityKeypad';
import StepperInput from '../components/StepperInput';
import BottomSheetPicker from '../components/BottomSheetPicker';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import {
  calculateMealIngredientsWeightGrams,
  computeFoodNutritionDelta,
  convertMealPortionOnUnitSwitch,
  convertMealWeight,
  energyFromKcal,
  formatMealWeightInput,
  isMealWeightUnit,
  mealLoggingUnitOptions,
  resolveMealBatchWeight,
  toHourMinute,
} from '@workspace/shared';
import MealBatchWeightSection from '../components/MealBatchWeightSection';
import { localizeFoodUnit } from '../utils/foodUnitLocalization';
import { useMeal } from '../hooks/useMeals';
import LiveDailyTotalsStrip, {
  useWrapLiveDailyTotals,
} from '../components/LiveDailyTotalsStrip';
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
  const scrollDailyTotals = useWrapLiveDailyTotals();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const {
    field: quantityField,
    pad: quantityPad,
    scrollRef: quantityScrollRef,
  } = useQuantityKeypad({
    bottomInset: activeWorkoutBarPadding,
  });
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
  const foodServingUnit =
    preferences?.default_food_serving_unit === 'imperial'
      ? 'imperial'
      : 'metric';
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';
  const { meal: templateMeal } = useMeal(meal?.meal_template_id ?? undefined, {
    enabled: !!meal?.meal_template_id,
  });

  const [name, setName] = useState<string | null>(null);
  // null means "untouched", matching the other fields on this screen.
  const [notes, setNotes] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [entryTime, setEntryTime] = useState<string | null>(null);
  const [selectedMealId, setSelectedMealId] = useState<string | undefined>(
    undefined
  );
  const [quantityText, setQuantityText] = useState<string | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const [selectedNonWeightTotal, setSelectedNonWeightTotal] = useState<
    number | null
  >(null);
  const [capturedOriginalTotal, setCapturedOriginalTotal] = useState<
    number | null
  >(null);
  const [batchWeightText, setBatchWeightText] = useState<string | null>(null);
  const [batchWeightSource, setBatchWeightSource] = useState<
    'entry' | 'template' | 'ingredients' | 'custom'
  >('entry');
  const [retainedBatchWeight, setRetainedBatchWeight] = useState<{
    grams: number;
    source: 'entry' | 'template' | 'ingredients' | 'custom';
  } | null>(null);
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

  const effectiveUnit = selectedUnit ?? meal?.unit ?? 'serving';
  const isWeightUnit = isMealWeightUnit(effectiveUnit);
  const templateUnit = templateMeal?.serving_unit ?? meal?.unit ?? 'serving';
  const templateTotalAmount = templateMeal
    ? templateMeal.serving_unit === 'serving'
      ? templateMeal.total_servings || 1
      : (templateMeal.serving_size || 1) * (templateMeal.total_servings || 1)
    : meal?.entry_total_servings && meal.entry_total_servings > 0
      ? meal.entry_total_servings
      : originalQuantity;
  const effectiveBatchWeightText =
    batchWeightText ??
    (meal?.entry_total_servings != null && isWeightUnit
      ? String(meal.entry_total_servings)
      : '');
  const rawBatchWeight = parseDecimalInput(effectiveBatchWeightText) || 0;
  const parsedBatchWeight = Number.isFinite(rawBatchWeight)
    ? rawBatchWeight
    : 0;
  const effectiveEntryTotal = isWeightUnit
    ? parsedBatchWeight > 0
      ? parsedBatchWeight
      : null
    : selectedUnit !== null
      ? selectedNonWeightTotal
      : (meal?.entry_total_servings ?? null);

  const serverScalesComponents = Boolean(
    meal?.meal_template_id || meal?.entry_total_servings
  );
  const isLegacyServingMath = meal?.legacy_serving_unit_math === true;
  const missingTemplateYield = Boolean(
    meal?.meal_template_id &&
    !(meal.entry_total_servings != null && meal.entry_total_servings > 0) &&
    !(isLegacyServingMath && meal.unit === 'serving') &&
    !templateMeal
  );
  const originalEntryTotal =
    meal?.entry_total_servings && meal.entry_total_servings > 0
      ? meal.entry_total_servings
      : (capturedOriginalTotal ?? templateTotalAmount);

  // Rescale stored component quantities by the change in consumed fraction,
  // preserving legacy serving-unit semantics only when the server's template-or-yield
  // scaling guard also holds.
  const originalMultiplier =
    isLegacyServingMath && meal?.unit === 'serving' && serverScalesComponents
      ? originalQuantity
      : originalEntryTotal > 0
        ? originalQuantity / originalEntryTotal
        : 0;
  const effectiveHasServerScaling = Boolean(
    meal?.meal_template_id ||
    (effectiveEntryTotal != null && effectiveEntryTotal > 0)
  );
  const effectiveMultiplier =
    isLegacyServingMath &&
    effectiveUnit === 'serving' &&
    effectiveHasServerScaling
      ? quantity
      : effectiveEntryTotal && effectiveEntryTotal > 0
        ? quantity / effectiveEntryTotal
        : null;

  const scaleFactor = serverScalesComponents
    ? originalMultiplier > 0 && effectiveMultiplier !== null
      ? effectiveMultiplier / originalMultiplier
      : originalQuantity > 0
        ? quantity / originalQuantity
        : 0
    : isWeightUnit && effectiveEntryTotal && effectiveEntryTotal > 0
      ? quantity / effectiveEntryTotal
      : originalQuantity > 0
        ? quantity / originalQuantity
        : 0;

  const ingredientsWeightGrams = useMemo(
    () => calculateMealIngredientsWeightGrams(ingredients),
    [ingredients]
  );
  const loggedUnit = meal?.unit;
  const unitPickerOptions = useMemo(() => {
    const opts = mealLoggingUnitOptions(templateUnit, foodServingUnit);
    if (loggedUnit && !opts.includes(loggedUnit)) {
      opts.push(loggedUnit);
    }
    if (effectiveUnit && !opts.includes(effectiveUnit)) {
      opts.push(effectiveUnit);
    }
    return opts;
  }, [templateUnit, foodServingUnit, loggedUnit, effectiveUnit]);
  const activeBatchWeight = useMemo(() => {
    if (!isWeightUnit) return null;
    return resolveMealBatchWeight({
      targetUnit: effectiveUnit,
      templateUnit,
      templateTotalAmount,
      ingredientsWeightGrams,
    });
  }, [
    isWeightUnit,
    effectiveUnit,
    templateUnit,
    templateTotalAmount,
    ingredientsWeightGrams,
  ]);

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
      (selectedUnit !== null && selectedUnit !== meal.unit) ||
      (batchWeightText !== null &&
        effectiveEntryTotal !== (meal.entry_total_servings ?? null)) ||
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

  const adjustQuantity = (delta: number, text: string) => {
    const step = isWeightUnit ? (effectiveUnit === 'g' ? 10 : 1) : 0.5;
    const value = parseDecimalInput(text) || 0;
    const next = String(Math.max(step, value + delta * step));
    setQuantityText(next);
    return next;
  };

  const handleUnitChange = (nextUnit: string) => {
    if (nextUnit === effectiveUnit || missingTemplateYield) return;
    const fromUnit = effectiveUnit;
    if (
      isMealWeightUnit(fromUnit) &&
      !isMealWeightUnit(nextUnit) &&
      parsedBatchWeight <= 0
    ) {
      return;
    }
    if (capturedOriginalTotal === null && originalEntryTotal > 0) {
      setCapturedOriginalTotal(originalEntryTotal);
    }
    const currentUnitTotal = isMealWeightUnit(fromUnit)
      ? parsedBatchWeight
      : effectiveEntryTotal && effectiveEntryTotal > 0
        ? effectiveEntryTotal
        : originalEntryTotal;
    const fromTotalAmount =
      isLegacyServingMath && fromUnit === 'serving' && effectiveHasServerScaling
        ? 1
        : currentUnitTotal;
    const currentQty = quantity > 0 ? quantity : 1;

    if (isMealWeightUnit(nextUnit)) {
      let nextBatchWeight: number | null;
      let nextSource: 'entry' | 'template' | 'ingredients' | 'custom';

      if (isMealWeightUnit(fromUnit) && parsedBatchWeight > 0) {
        nextBatchWeight = convertMealWeight(
          parsedBatchWeight,
          fromUnit,
          nextUnit
        );
        nextSource =
          batchWeightSource === 'entry' ? 'custom' : batchWeightSource;
      } else if (retainedBatchWeight !== null) {
        if (retainedBatchWeight.source === 'ingredients') {
          nextBatchWeight =
            ingredientsWeightGrams > 0
              ? convertMealWeight(ingredientsWeightGrams, 'g', nextUnit)
              : null;
          nextSource = 'ingredients';
        } else {
          nextBatchWeight = convertMealWeight(
            retainedBatchWeight.grams,
            'g',
            nextUnit
          );
          nextSource = retainedBatchWeight.source;
        }
      } else {
        const resolved = resolveMealBatchWeight({
          targetUnit: nextUnit,
          templateUnit,
          templateTotalAmount,
          ingredientsWeightGrams,
        });
        nextBatchWeight = resolved.weight;
        nextSource = resolved.source === 'none' ? 'custom' : resolved.source;
      }

      setBatchWeightText(
        nextBatchWeight !== null ? formatMealWeightInput(nextBatchWeight) : ''
      );
      setBatchWeightSource(nextSource);

      const convertedQty = convertMealPortionOnUnitSwitch({
        currentQuantity: currentQty,
        fromUnit,
        toUnit: nextUnit,
        fromTotalAmount,
        toTotalAmount: nextBatchWeight,
      });
      setQuantityText(
        convertedQty !== null ? formatMealWeightInput(convertedQty) : ''
      );
    } else {
      if (isMealWeightUnit(fromUnit) && parsedBatchWeight > 0) {
        setRetainedBatchWeight({
          grams: convertMealWeight(parsedBatchWeight, fromUnit, 'g'),
          source: batchWeightSource,
        });
      }

      const targetTotal =
        meal &&
        nextUnit === meal.unit &&
        meal.entry_total_servings != null &&
        meal.entry_total_servings > 0
          ? meal.entry_total_servings
          : templateTotalAmount;
      const nextEffectiveTotal =
        nextUnit !== meal?.unit
          ? templateTotalAmount
          : (meal?.entry_total_servings ?? null);
      const targetHasServerScaling = Boolean(
        meal?.meal_template_id ||
        (nextEffectiveTotal != null && nextEffectiveTotal > 0)
      );
      const conversionToTotal =
        isLegacyServingMath && nextUnit === 'serving' && targetHasServerScaling
          ? 1
          : targetTotal;

      setBatchWeightText(formatMealWeightInput(targetTotal));
      setSelectedNonWeightTotal(nextEffectiveTotal);
      setBatchWeightSource('template');
      const convertedQty = convertMealPortionOnUnitSwitch({
        currentQuantity: currentQty,
        fromUnit,
        toUnit: nextUnit,
        fromTotalAmount,
        toTotalAmount: conversionToTotal,
      });
      if (convertedQty !== null) {
        setQuantityText(formatMealWeightInput(convertedQty));
      }
    }

    setSelectedUnit(nextUnit);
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

  // Historical weight entries whose template was deleted before yield
  // snapshotting have entry_total_servings: null. Keep them editable without
  // forcing a batch total unless the user introduces weight-based scaling.
  const allowsNullBatchWeight =
    meal != null &&
    isMealWeightUnit(meal.unit) &&
    meal.entry_total_servings == null &&
    effectiveUnit === meal.unit &&
    effectiveBatchWeightText.trim() === '';

  const canSave =
    dirty &&
    Number.isFinite(quantity) &&
    quantity > 0 &&
    (!isWeightUnit || parsedBatchWeight > 0 || allowsNullBatchWeight) &&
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

    const willServerScale =
      serverScalesComponents || effectiveEntryTotal !== null;

    const payload: FoodEntryMealUpdateData = {
      name: effectiveName,
      meal_type: selectedMealType?.name ?? meal.meal_type,
      meal_type_id: effectiveMealId,
      entry_date: effectiveDate,
      entry_time: effectiveEntryTime || null,
      notes: effectiveNotes.trim() || null,
      quantity,
      unit: effectiveUnit,
      meal_template_id: meal.meal_template_id,
      entry_total_servings: effectiveEntryTotal,
      foods: ingredients.map(({ brand: _brand, ...food }) => ({
        ...food,
        // Unscaled meals persist consumed component quantities verbatim; meals
        // the server rescales (linked template or snapshotted yield) take base
        // values, because it applies the multiplier itself on write.
        quantity: willServerScale ? food.quantity : food.quantity * scaleFactor,
      })),
    };

    // The meal as one Diary entry while the save waits on the phone: the
    // totals are the ones this screen shows for the saved amounts.
    updateMeal(payload, {
      food_name: effectiveName,
      meal_type: payload.meal_type,
      meal_type_id: effectiveMealId,
      quantity,
      unit: effectiveUnit,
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

  const dailyTotals = effectiveDate && (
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
      className={scrollDailyTotals ? '-mx-4 -mt-4' : undefined}
    />
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      {!scrollDailyTotals && dailyTotals}

      <ScrollView
        ref={quantityScrollRef}
        className="flex-1"
        contentContainerClassName="px-4 py-4 gap-4"
        contentContainerStyle={{
          paddingBottom: insets.bottom + 16 + activeWorkoutBarPadding,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {scrollDailyTotals && dailyTotals}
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
              keypad={quantityField}
              value={effectiveQuantityText}
              onChangeText={updateQuantityText}
              onBlur={clampQuantity}
              onIncrement={(text) => adjustQuantity(1, text)}
              onDecrement={(text) => adjustQuantity(-1, text)}
              keyboardType="decimal-pad"
            />
            <BottomSheetPicker
              value={effectiveUnit}
              options={unitPickerOptions.map((unit) => ({
                label: localizeFoodUnit(unit, t),
                value: unit,
              }))}
              onSelect={handleUnitChange}
              title={t('mealWeight.selectUnit', {
                defaultValue: 'Select Unit',
              })}
              renderTrigger={({ onPress }) => (
                <TouchableOpacity
                  onPress={onPress}
                  disabled={missingTemplateYield}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: missingTemplateYield }}
                  accessibilityLabel={t('mealWeight.selectUnit', {
                    defaultValue: 'Select Unit',
                  })}
                  className={`flex-1 flex-row items-center justify-between bg-raised border border-border-subtle rounded-lg px-3 py-3 ml-2 gap-2${missingTemplateYield ? ' opacity-50' : ''}`}
                >
                  <Text className="text-text-primary text-base font-medium flex-1">
                    {localizeFoodUnit(effectiveUnit, t)}
                  </Text>
                  <Icon
                    name="chevron-down"
                    size={16}
                    color={textPrimary}
                    weight="medium"
                  />
                </TouchableOpacity>
              )}
            />
          </View>
          {isWeightUnit && activeBatchWeight ? (
            <MealBatchWeightSection
              unit={effectiveUnit}
              batchWeightText={effectiveBatchWeightText}
              resolved={activeBatchWeight}
              onChangeBatchWeight={(text, source) => {
                setBatchWeightText(text);
                setBatchWeightSource(source);
                const parsed = parseDecimalInput(text);
                setRetainedBatchWeight(
                  Number.isFinite(parsed) && parsed > 0
                    ? {
                        grams: convertMealWeight(parsed, effectiveUnit, 'g'),
                        source,
                      }
                    : null
                );
              }}
            />
          ) : null}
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
      {quantityPad}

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
