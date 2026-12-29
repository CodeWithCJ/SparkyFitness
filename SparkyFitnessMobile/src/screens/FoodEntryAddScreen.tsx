import { setPendingRecipeImportSelection } from '../services/recipeImportSelection';
import Button from '../components/ui/Button';
import AllergenWarning from '../components/AllergenWarning';
import BarcodeSources from '../components/BarcodeSources';
import React, {
  useState,
  useRef,
  useMemo,
  useEffect,
  useLayoutEffect,
  useCallback,
  memo,
} from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatLocalizedNumber } from '../localization';
import KitchenScaleChip from '../components/KitchenScaleChip';
import { useKitchenScale } from '../hooks/useKitchenScale';
import { gramsToQuantity } from '../services/scale/massUnits';
import type { ScaleNutritionProfile } from '../services/scale/ScaleDriver';
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Keyboard,
  Platform,
  StyleSheet,
} from 'react-native';
import Toast from 'react-native-toast-message';
import {
  KeyboardAwareScrollView,
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { StackActions, useFocusEffect } from '@react-navigation/native';
import { useCSSVariable } from 'uniwind';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Icon from '../components/Icon';
import StepperInput from '../components/StepperInput';
import MarkdownNotesField from '../components/MarkdownNotesField';
import { NoteMarkdown } from '../components/NoteMarkdown';
import { externalFoodImage, usableFoodImages } from '../utils/foodImages';
import {
  splitPickerImages,
  type ImageUploadArgs,
  type PickerImage,
} from '../utils/pickerImages';
import FoodImagePicker from '../components/FoodImagePicker';
import Switch from '../components/ui/Switch';
import BottomSheetPicker from '../components/BottomSheetPicker';
import { localizeFoodUnit } from '../utils/foodUnitLocalization';
import {
  compatibleConvertibleUnits,
  convertQuantityToUnit,
  useUnitConversion,
} from '../hooks/useUnitConversion';
import IngredientQuantityModal from '../components/IngredientQuantityModal';
import {
  FoodNutritionHeader,
  FoodNutrientBreakdown,
} from '../components/FoodNutritionSummary';
import LiveDailyTotalsStrip, {
  useWrapLiveDailyTotals,
} from '../components/LiveDailyTotalsStrip';
import { fetchGoalsRange } from '../services/api/goalsApi';
import {
  setPendingMealIngredientSelection,
  consumePendingMealIngredientSelection,
} from '../services/mealBuilderSelection';
import {
  buildMealPlanFoodAssignment,
  buildMealPlanMealAssignment,
  setPendingMealPlanSelection,
} from '../services/mealPlanSelection';
import { setPendingContainerLinkSelection } from '../services/waterContainerLinkSelection';
import { setPendingActionTagSelection } from '../services/actionTagSelection';
import { isFoodSelectionMode } from '../utils/foodPickerMode';
import { CreateFoodEntryPayload } from '../services/api/foodEntriesApi';
import { addDays, getTodayDate, getDeviceTimezone } from '../utils/dateUtils';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import {
  prefillEntryTime,
  userHourMinute,
  recipeImportInitialQuantity,
  isCookedWeightUnit,
  isRecipeImportProviderType,
  evaluateArithmetic,
  convertMetricServingForPreference,
  toDisplayCarbs,
  toStoredTotalCarbs,
  buildFoodUnitVariant,
  canAddFoodUnit,
  quantityInExistingUnit,
  checkFoodUnitName,
  foodPortionReference,
  getFoodPortionUnit,
  isGtinBarcode,
  normalizeBarcodeValue,
  calculateMealIngredientsWeightGrams,
  convertMealPortionOnUnitSwitch,
  convertMealWeight,
  formatMealWeightInput,
  isMealWeightUnit,
  mealLoggingUnitOptions,
  resolveMealBatchWeight,
} from '@workspace/shared';
import FoodUnitAmountSheet from '../components/FoodUnitAmountSheet';
import { useAddFoodUnit } from '../hooks/useAddFoodUnit';
import CookedWeightSection, {
  type CookedWeightResult,
} from '../components/CookedWeightSection';
import MealBatchWeightSection from '../components/MealBatchWeightSection';
import { useLastCookedFoodEntry } from '../hooks/useLastCookedFoodEntry';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import {
  getMealTypeDisplayLabel,
  buildMealDisplayValuesFromFoods,
  draftToMealFood,
  ingredientScale,
  mealFoodsToPayload,
} from '../utils/mealNutrition';
import { goalsRangeQueryKey } from '../hooks/queryKeys';
import {
  useFavorites,
  useMealTypes,
  usePreferences,
  useProfile,
  useServerConnection,
  useToggleFavorite,
} from '../hooks';
import type { FoodItem, FoodVariantDetail } from '../types/foods';
import {
  useRecipeImportAccess,
  observeRecipeImportOwner,
} from '../hooks/useRecipeImport';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';
import { getNetCarbsValue } from '../utils/nutrientUtils';
import {
  useCreateFoodVariant,
  useFoodVariants,
} from '../hooks/useFoodVariants';
import { useSaveFood } from '../hooks/useSaveFood';
import { useFoodLoggingPreferences } from '../hooks/useFoodLoggingPreferences';
import { useLastLoggedPortion } from '../hooks/useLastLoggedPortion';
import {
  labelledServingStart,
  lastUsedStart,
  type StartingVariant,
} from '../utils/startingQuantity';
import { useAddFoodEntry } from '../hooks/useAddFoodEntry';
import { useAddFoodEntryMeal } from '../hooks/useAddFoodEntryMeal';
import type { FoodEntryMealCreateData } from '../types/foodEntryMeals';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import DateSelectRow from '../components/DateSelectRow';
import { FooterSaveBar } from '../components/FormScreenChrome';
import type { FoodFormData } from '../components/FoodForm';
import {
  FOOD_VARIANT_FIELDS,
  buildFormValuesFromVariant,
  unsaturatedFatsFromForm,
  hasFoodFormChanges,
} from './foodForm/persistence';
import type { Meal, MealFood, MealIngredientDraft } from '../types/meals';
import type {
  EquivalentUnit,
  FoodUnitSelectionResult,
  FoodUnitVariant,
} from '../types/foodUnitVariants';
import {
  type FoodInfoItem,
  foodItemToFoodInfo,
  toFormString,
  parseOptional,
} from '../types/foodInfo';
import type { RootStackScreenProps } from '../types/navigation';
import {
  buildCreateFoodVariantInput,
  buildCreateFoodVariantPayload,
  buildExternalUnitVariants,
  buildExternalVariantOptions,
  buildLocalUnitVariants,
  buildLocalVariantOptions,
  convertEquivalentVariantQuantity,
  equivalentQuantityOnSwitch,
  foodInfoToUnitVariant,
  formatQuantityUnitLabel,
  formatConvertedQuantity,
  formatServingSizeDisplay,
  formatVariantLabel,
  formatServingChoiceLabel,
  nutritionMatches,
  formatVariantServingLabel,
  resolveFoodDisplayValues,
  resolveLocalPickerVariantId,
  sameServingAndNutrition,
  toPersistedServingUnit,
  unitVariantToDisplayValues,
  type FoodDisplayValues,
  nextQuantity,
  formatMacroForDisplay,
} from '../utils/foodDetails';
import {
  buildLinkedMealIngredientDraft,
  buildMealIngredientDraft,
} from '../utils/mealBuilderDraft';
import { persistExternalVariants } from '../utils/persistExternalVariants';
import {
  EXPRESSION_INPUT_REGEX,
  hasOperator,
  parseDecimalInput,
} from '../utils/numericInput';

type FoodEntryAddScreenProps = RootStackScreenProps<'FoodEntryAdd'>;

/**
 * Estimated height of {@link QuantityOperatorChipBar} until its
 * first layout reports the real one. Added to the scroll view's
 * `bottomOffset` so the quantity field clears the bar while it is up.
 */
const QUANTITY_CHIP_BAR_HEIGHT = 104;

/**
 * Keyboard progress below which the bar stays transparent, so the first
 * frames of an open, before it has cleared the screen edge, never show.
 */
const QUANTITY_CHIP_OPACITY_GUARD_PROGRESS = 0.1;

const QUANTITY_CHIP_STICKY_STYLE = {
  position: 'absolute',
  bottom: 0,
  left: 0,
  right: 0,
} as const;

interface QuantityOperatorChipBarProps {
  /** True while the quantity field is focused (and unlocked). */
  visible: boolean;
  /** Appends the operator to the quantity text. */
  onAppend: (operator: string) => void;
  onConfirm: () => void;
  height: number;
  onMeasure: (height: number) => void;
}

/**
 * Operator chip bar for the quantity field: a `KeyboardStickyView` sibling of
 * the scroll view (modelled on `StickySetInputAccessoryBar`) that parks just
 * below the screen edge while the keyboard is down and rises from behind the
 * keyboard's top edge when it opens, so the operators sit at the bottom of the
 * visible viewport, directly above the digits-only `decimal-pad`.
 *
 * When `visible` is false the bar is parked below the screen, untappable,
 * and hidden from accessibility.
 */
const QuantityOperatorChipBar = memo(function QuantityOperatorChipBar({
  visible,
  onAppend,
  onConfirm,
  height,
  onMeasure,
}: QuantityOperatorChipBarProps) {
  const { t } = useTranslation();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const { progress } = useReanimatedKeyboardAnimation();
  const offset = useMemo(() => ({ closed: height, opened: 0 }), [height]);
  const guardStyle = useAnimatedStyle(() => ({
    opacity: progress.value < QUANTITY_CHIP_OPACITY_GUARD_PROGRESS ? 0 : 1,
  }));

  // Parked below the screen edge, or not focused: nothing for a screen reader
  // to land on.
  const hiddenFromAccessibility = !keyboardVisible || !visible;

  return (
    <KeyboardStickyView
      testID="quantity-operator-chips-sticky"
      style={QUANTITY_CHIP_STICKY_STYLE}
      offset={offset}
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityElementsHidden={hiddenFromAccessibility}
      importantForAccessibility={
        hiddenFromAccessibility ? 'no-hide-descendants' : 'auto'
      }
      onLayout={(e) => {
        // An empty bar lays out at zero; keep the last real height so the
        // next open is parked by the right amount from its first frame.
        const height = Math.ceil(e.nativeEvent.layout.height);
        if (height > 0) onMeasure(height);
      }}
    >
      <Animated.View style={guardStyle}>
        {visible && (
          <View
            testID="quantity-operator-chips"
            accessibilityRole="toolbar"
            accessibilityLabel={t('foodEntryAdd.quantity.chips.toolbar', {
              defaultValue: 'Quantity operators',
            })}
            className="flex-row flex-wrap items-center justify-end gap-1 bg-surface border-border-subtle px-2 py-1"
            style={{ borderTopWidth: StyleSheet.hairlineWidth }}
          >
            <View className="flex-row basis-[274px] grow items-center gap-0.5">
              <Button
                variant="secondary"
                onPress={() => onAppend('+')}
                accessibilityRole="button"
                accessibilityLabel={t('foodEntryAdd.quantity.chips.plus', {
                  defaultValue: 'Plus',
                })}
                className="min-h-11 flex-1 px-0 py-1.5"
                textClassName="text-base font-bold"
              >
                {'+'}
              </Button>
              <Button
                variant="secondary"
                onPress={() => onAppend('-')}
                accessibilityRole="button"
                accessibilityLabel={t('foodEntryAdd.quantity.chips.minus', {
                  defaultValue: 'Minus',
                })}
                className="min-h-11 flex-1 px-0 py-1.5"
                textClassName="text-base font-bold"
              >
                {'−'}
              </Button>
              <Button
                variant="secondary"
                onPress={() => onAppend('*')}
                accessibilityRole="button"
                accessibilityLabel={t('foodEntryAdd.quantity.chips.multiply', {
                  defaultValue: 'Multiply',
                })}
                className="min-h-11 flex-1 px-0 py-1.5"
                textClassName="text-base font-bold"
              >
                {'×'}
              </Button>
              <Button
                variant="secondary"
                onPress={() => onAppend('/')}
                accessibilityRole="button"
                accessibilityLabel={t('foodEntryAdd.quantity.chips.divide', {
                  defaultValue: 'Divide',
                })}
                className="min-h-11 flex-1 px-0 py-1.5"
                textClassName="text-base font-bold"
              >
                {'÷'}
              </Button>
              <Button
                variant="secondary"
                onPress={() => onAppend('(')}
                accessibilityRole="button"
                accessibilityLabel={t('foodEntryAdd.quantity.chips.parenOpen', {
                  defaultValue: 'Open parenthesis',
                })}
                className="min-h-11 flex-1 px-0 py-1.5"
                textClassName="text-base font-bold"
              >
                {'('}
              </Button>
              <Button
                variant="secondary"
                onPress={() => onAppend(')')}
                accessibilityRole="button"
                accessibilityLabel={t(
                  'foodEntryAdd.quantity.chips.parenClose',
                  {
                    defaultValue: 'Close parenthesis',
                  }
                )}
                className="min-h-11 flex-1 px-0 py-1.5"
                textClassName="text-base font-bold"
              >
                {')'}
              </Button>
            </View>
            <Button
              variant="secondary"
              onPress={onConfirm}
              accessibilityRole="button"
              className="min-h-11 self-end px-3 py-1.5"
            >
              {t('common.done', { defaultValue: 'Done' })}
            </Button>
          </View>
        )}
      </Animated.View>
    </KeyboardStickyView>
  );
});

// Picker-only value. The live serving can now have the same UUID as the snapshot.
const LOGGED_SERVING = '__logged-serving__';
const EXTERNAL_DRAFT_VARIANT_ID = '__draft-external-unit__';
// Sentinel written by FoodForm for AI-converted draft units; never a real DB ID.
const FORM_DRAFT_UNIT_ID = '__food-form-draft-unit__';
// Picker value of a unit to convert to, as opposed to a saved unit's id.
const CONVERT_UNIT_PREFIX = '__convert-unit__:';
// Picker value of the "Use typed name" row.
const NEW_UNIT_PREFIX = '__new-unit__:';
const MAX_ENTRY_PHOTOS = 4;

const NUTRITION_FIELDS = [
  'fiber',
  'saturatedFat',
  'sodium',
  'sugars',
  'transFat',
  'potassium',
  'calcium',
  'iron',
  'caffeineMg',
  'waterMl',
  'alcoholG',
  'cholesterol',
  'vitaminA',
  'vitaminC',
] as const;

function toFiniteNumber(value: unknown, fallback: number): number {
  const numericValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : Number.NaN;

  return Number.isFinite(numericValue) ? numericValue : fallback;
}

function toOptionalFiniteNumber(
  value: unknown,
  fallback: number | undefined
): number | undefined {
  if (value == null || value === '') {
    return fallback;
  }

  const numericValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : Number.NaN;

  return Number.isFinite(numericValue) ? numericValue : fallback;
}

function toNonEmptyString(value: unknown, fallback: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : fallback;
}

function mergeVariantDisplayValues(
  variant: Partial<FoodUnitVariant> | null | undefined,
  fallback: FoodDisplayValues
): FoodDisplayValues {
  const mergedValues: FoodDisplayValues = {
    servingSize: toFiniteNumber(variant?.serving_size, fallback.servingSize),
    servingUnit: toNonEmptyString(variant?.serving_unit, fallback.servingUnit),
    calories: toFiniteNumber(variant?.calories, fallback.calories),
    protein: toFiniteNumber(variant?.protein, fallback.protein),
    carbs: toFiniteNumber(variant?.carbs, fallback.carbs),
    fat: toFiniteNumber(variant?.fat, fallback.fat),
  };

  for (const field of NUTRITION_FIELDS) {
    const variantFieldKey =
      field === 'fiber'
        ? 'dietary_fiber'
        : field === 'saturatedFat'
          ? 'saturated_fat'
          : field === 'transFat'
            ? 'trans_fat'
            : field === 'vitaminA'
              ? 'vitamin_a'
              : field === 'vitaminC'
                ? 'vitamin_c'
                : field;

    mergedValues[field] = toOptionalFiniteNumber(
      variant?.[variantFieldKey as keyof FoodUnitVariant],
      fallback[field]
    );
  }
  mergedValues.addedSugars = variant?.added_sugars ?? fallback.addedSugars;

  return mergedValues;
}

/**
 * Parse the quantity text for recipe-unit conversion. Operator-bearing text
 * goes through the shared evaluator (so `100/2` converts as 50); plain text
 * keeps the locale-aware decimal parse. Invalid input returns NaN, so
 * `recipeImportInitialQuantity` returns undefined and the field clears.
 */
function parseQuantityInput(text: string): number {
  return hasOperator(text)
    ? (evaluateArithmetic(text) ?? NaN)
    : parseDecimalInput(text);
}

/**
 * The amount a food opened from the diary already carries (editing an entry),
 * if it has one. Such a food keeps its own amount instead of starting from the
 * "starting quantity" setting.
 */
function originalEntryQuantity(item: FoodInfoItem): number | undefined {
  if (
    item.source === 'local' &&
    'quantity' in item.originalItem &&
    item.originalItem.quantity != null
  ) {
    const quantity = parseDecimalInput(String(item.originalItem.quantity));
    if (quantity && quantity > 0) return quantity;
  }
  return undefined;
}

/** The provider variant the "labelled serving" start begins from, if it has one. */
function externalServingStartId(
  item: FoodInfoItem,
  t: TFunction
): string | undefined {
  const external = item.externalVariants ?? [];
  const startVariants: StartingVariant[] = external.map((variant, index) => ({
    id: `ext-${index}`,
    serving_size: variant.serving_size,
    serving_unit: variant.serving_unit,
    serving_description: variant.serving_description,
  }));
  const pickable = buildExternalVariantOptions(t, external).map(
    (option) => option.id
  );
  return labelledServingStart(startVariants, pickable)?.variantId;
}

const FoodEntryAddScreen: React.FC<FoodEntryAddScreenProps> = ({
  navigation,
  route,
}) => {
  const { item, date: initialDate } = route.params;
  const { t } = useTranslation();
  const scrollDailyTotals = useWrapLiveDailyTotals();
  const pickerMode = route.params?.pickerMode ?? 'log-entry';
  const returnDepth = route.params?.returnDepth ?? 1;
  const ingredientIndex = route.params?.ingredientIndex;
  const recipeImportTarget = route.params?.recipeImportTarget;
  const recipeOwnerScope = useRecipeImportAccess();
  const recipeClient = useQueryClient();
  const [recipeTargetOwner, setRecipeTargetOwner] = useState(recipeOwnerScope);
  const recipeOwnerRetained = useRef(true);
  const recipeOperation = useRef(0);
  const recipeIdentity = `${recipeOwnerScope}:${route.key}:${item.source}:${item.id}:${JSON.stringify(recipeImportTarget)}`;
  const recipeIdentityRef = useRef(recipeIdentity);
  useLayoutEffect(() => {
    recipeIdentityRef.current = recipeIdentity;
  });
  const isRecipeImportSelection = !!recipeImportTarget;
  const recipeSelectionAvailable =
    !isRecipeImportSelection ||
    (!!recipeTargetOwner && recipeOwnerScope === recipeTargetOwner);
  useEffect(() => {
    if (isRecipeImportSelection) recipeOperation.current += 1;
  }, [recipeIdentity, isRecipeImportSelection]);
  useEffect(() => {
    const owner = observeRecipeImportOwner(recipeClient, () => {
      recipeOwnerRetained.current = false;
      setRecipeTargetOwner(null);
      recipeOperation.current += 1;
    });
    return owner.unsubscribe;
  }, [recipeClient, recipeOwnerScope]);
  useEffect(() => {
    const stop = navigation.addListener('blur', () => {
      recipeOperation.current += 1;
    });
    return () => {
      stop();
      recipeOperation.current += 1;
    };
  }, [navigation]);
  const isMealPlanMode = pickerMode === 'meal-plan';
  const isContainerLinkMode = pickerMode === 'container-link';
  const isActionTagMode = pickerMode === 'action-tag';
  const isSelectionMode =
    isFoodSelectionMode(pickerMode) || !!recipeImportTarget;
  const mealPlanTarget = route.params?.mealPlanTarget;
  const [selectedDate, setSelectedDateState] = useState(
    initialDate ?? useDiaryDateStore.getState().selectedDate
  );
  // Logging always targets the Dashboard/Diary date; changing it here should
  // carry back so the other views stay on the same day, not just inherit it.
  const setSelectedDate = useCallback((date: string) => {
    setSelectedDateState(date);
    useDiaryDateStore.getState().setSelectedDate(date);
  }, []);
  const calendarRef = useRef<CalendarSheetRef>(null);
  const timeSheetRef = useRef<TimeSheetRef>(null);
  const { mealTypes, defaultMealTypeId } = useMealTypes();
  const { isConnected, status: connectionStatus } = useServerConnection();
  const energyUnit = useEnergyUnit();
  // The preferences are kept on the phone, so they are read with the server
  // away too; a food from the saved library can still be logged then.
  const { preferences } = usePreferences({
    enabled: isConnected || connectionStatus === 'unreachable',
  });
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';
  const [selectedMealId, setSelectedMealId] = useState<string | undefined>(
    route.params?.mealTypeId
  );
  const [adjustedState, setAdjustedState] = useState<{
    values: FoodFormData;
    basis: 'total' | 'excluding_fiber';
  } | null>(null);
  const adjustedValues = adjustedState?.values ?? null;
  const setAdjustedValues = useCallback(
    (next: FoodFormData | null) => {
      setAdjustedState(
        next
          ? { values: next, basis: showNetCarbs ? 'excluding_fiber' : 'total' }
          : null
      );
    },
    [showNetCarbs]
  );
  // Custom-nutrient overrides returned from the adjust screen. `undefined`
  // means "not adjusted" (fall back to the variant/item snapshot).
  const [adjustedCustomNutrients, setAdjustedCustomNutrients] = useState<
    Record<string, string | number> | null | undefined
  >(undefined);
  const [savedFoodOverride, setSavedFoodOverride] =
    useState<FoodInfoItem | null>(null);
  const [selectedVariantOverride, setSelectedVariantOverride] =
    useState<FoodUnitVariant | null>(
      route.params?.selectedVariantOverride ?? null
    );
  const activeItem = savedFoodOverride ?? item;
  const isMealItem = activeItem.source === 'meal';
  const routeInitialQuantity = route.params?.initialQuantity;
  // A meal picked while building a meal is linked as is: it cannot carry
  // custom ingredients, so its ingredient list is read-only here.
  const isLinkedMealPick = isMealItem && pickerMode === 'meal-builder';
  // The saved meal's own ingredients: what Reset returns to. Edits made on
  // MealDetail arrive separately as customizedFoods and start out applied.
  const initialMealFoods = useMemo(() => {
    if (!isMealItem) return null;
    const originalMeal = activeItem.originalItem as Meal | undefined;
    return originalMeal?.foods ?? null;
  }, [isMealItem, activeItem.originalItem]);

  const [mealCustomizedFoods, setMealCustomizedFoods] = useState<
    MealFood[] | null
  >(route.params?.customizedFoods ?? null);
  const [editingMealIngredientIndex, setEditingMealIngredientIndex] = useState<
    number | null
  >(null);

  const effectiveMealFoods = mealCustomizedFoods ?? initialMealFoods;
  const mealFoodsDirty = mealCustomizedFoods !== null;

  useFocusEffect(
    useCallback(() => {
      if (!isMealItem) return;
      const selection = consumePendingMealIngredientSelection();
      if (!selection) return;
      setMealCustomizedFoods((current) => {
        const base = current ?? initialMealFoods ?? [];
        const next = [...base];
        if (
          selection.ingredientIndex != null &&
          selection.ingredientIndex >= 0 &&
          selection.ingredientIndex < next.length
        ) {
          next[selection.ingredientIndex] = draftToMealFood(
            selection.ingredient,
            next[selection.ingredientIndex]?.id
          );
          return next;
        }
        next.push(draftToMealFood(selection.ingredient));
        return next;
      });
    }, [isMealItem, initialMealFoods])
  );
  const effectiveMealId = selectedMealId ?? defaultMealTypeId;
  const selectedMealType = mealTypes.find((mt) => mt.id === effectiveMealId);

  const [entryTime, setEntryTime] = useState(route.params.entryTime ?? '');
  // The note for THIS diary entry. The food's own note is shown read-only
  // beside it and is never copied in.
  const [entryNotes, setEntryNotes] = useState(route.params.entryNotes ?? '');
  // Photos of this serving. They belong to the diary entry; the switch under
  // them also makes them the food's own photos.
  const [entryPhotos, setEntryPhotos] = useState<PickerImage[]>(
    route.params.entryPhotos ?? []
  );
  // null follows the default, so the switch tracks the food on screen when it
  // changes (a barcode source switch) until the user sets it by hand.
  const [foodPhotoChoice, setFoodPhotoChoice] = useState<boolean | null>(
    route.params.foodPhotoChoice ?? null
  );
  const { profile } = useProfile();
  const foodHasPicture =
    activeItem.source === 'external'
      ? externalFoodImage(activeItem) !== null
      : usableFoodImages(activeItem.images).length > 0;
  // A barcode-scanned local food arrives without its owner, so an unknown
  // owner is allowed and the server has the final say.
  const canSetFoodPhoto =
    activeItem.source === 'external' ||
    (activeItem.source === 'local' &&
      (activeItem.userId == null ||
        profile?.id == null ||
        activeItem.userId === profile.id));
  const alsoFoodPhoto = canSetFoodPhoto && (foodPhotoChoice ?? !foodHasPicture);
  const entryPhotoInput = (): {
    entryImages?: ImageUploadArgs;
    alsoSetFoodImages?: boolean;
  } =>
    entryPhotos.length > 0
      ? {
          entryImages: splitPickerImages(entryPhotos),
          alsoSetFoodImages: alsoFoodPhoto,
        }
      : {};
  // "Weighed it cooked" (#3534), only when logging a single food by weight.
  const [cookedEnabled, setCookedEnabled] = useState(false);
  const [cookedResult, setCookedResult] = useState<CookedWeightResult | null>(
    null
  );
  const entryTimeTouched = useRef(route.params.entryTime !== undefined);
  useEffect(() => {
    if (entryTimeTouched.current) return;
    setEntryTime(
      prefillEntryTime({
        defaultTime: selectedMealType?.default_time,
        isToday: selectedDate === getTodayDate(),
        tz: getDeviceTimezone(),
      })
    );
  }, [selectedDate, selectedMealType?.default_time]);
  const handleSelectEntryTime = (time: string) => {
    entryTimeTouched.current = true;
    setEntryTime(time);
  };
  const handleSetEntryTimeNow = () => {
    const { hour, minute } = userHourMinute(getDeviceTimezone());
    handleSelectEntryTime(
      `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    );
  };

  const isLocalFood = activeItem.source === 'local';
  const hasExternalVariants = !!(
    activeItem.externalVariants && activeItem.externalVariants.length >= 1
  );
  // Where the amount starts when a food is opened to log (#3929). Only a food being
  // added starts from the setting: one carrying its own amount (an entry being
  // edited), a meal, a recipe import and a unit already chosen keep theirs.
  const { quantityMode, foodServingUnit } = useFoodLoggingPreferences();

  const canLogMealByWeight = isMealItem && !isSelectionMode;
  const mealTemplateUnit = activeItem.servingUnit || 'serving';
  const mealYieldCount =
    activeItem.mealTotalServings && activeItem.mealTotalServings > 0
      ? activeItem.mealTotalServings
      : 1;
  const mealTemplateTotalAmount =
    mealTemplateUnit === 'serving'
      ? mealYieldCount
      : (activeItem.servingSize || 1) * mealYieldCount;
  const [mealLogUnit, setMealLogUnit] = useState<string>(mealTemplateUnit);
  const [mealBatchWeightText, setMealBatchWeightText] = useState<string>(
    isMealWeightUnit(mealTemplateUnit) ? String(mealTemplateTotalAmount) : ''
  );
  const [mealBatchWeightSource, setMealBatchWeightSource] = useState<
    'template' | 'ingredients' | 'custom'
  >('template');
  const [retainedMealBatchWeight, setRetainedMealBatchWeight] = useState<{
    grams: number;
    source: 'template' | 'ingredients' | 'custom';
  } | null>(null);
  const mealIngredientsWeightGrams = useMemo(
    () =>
      effectiveMealFoods
        ? calculateMealIngredientsWeightGrams(effectiveMealFoods)
        : 0,
    [effectiveMealFoods]
  );
  const rawMealBatchWeight = parseDecimalInput(mealBatchWeightText) || 0;
  const parsedMealBatchWeight = Number.isFinite(rawMealBatchWeight)
    ? rawMealBatchWeight
    : 0;
  const isWeightLoggingMeal =
    canLogMealByWeight && isMealWeightUnit(mealLogUnit);
  const mealWeightIncomplete =
    isWeightLoggingMeal && parsedMealBatchWeight <= 0;

  const [prevMealIngredientsGrams, setPrevMealIngredientsGrams] =
    useState<number>(mealIngredientsWeightGrams);
  if (mealIngredientsWeightGrams !== prevMealIngredientsGrams) {
    setPrevMealIngredientsGrams(mealIngredientsWeightGrams);
    if (isWeightLoggingMeal && mealBatchWeightSource === 'ingredients') {
      if (mealIngredientsWeightGrams > 0) {
        const nextWeight = convertMealWeight(
          mealIngredientsWeightGrams,
          'g',
          mealLogUnit
        );
        setMealBatchWeightText(formatMealWeightInput(nextWeight));
      } else {
        setMealBatchWeightText('');
      }
    }
  }

  const mealUnitOptions = useMemo(
    () =>
      canLogMealByWeight
        ? mealLoggingUnitOptions(mealTemplateUnit, foodServingUnit)
        : [],
    [canLogMealByWeight, mealTemplateUnit, foodServingUnit]
  );

  const activeMealBatchWeight = useMemo(() => {
    if (!isWeightLoggingMeal) return null;
    return resolveMealBatchWeight({
      targetUnit: mealLogUnit,
      templateUnit: mealTemplateUnit,
      templateTotalAmount: mealTemplateTotalAmount,
      ingredientsWeightGrams: mealIngredientsWeightGrams,
    });
  }, [
    isWeightLoggingMeal,
    mealLogUnit,
    mealTemplateUnit,
    mealTemplateTotalAmount,
    mealIngredientsWeightGrams,
  ]);
  // A food from search, recents or the library carries its default variant's id, which is
  // no choice of the person's; only another variant counts as one.
  const defaultVariantId =
    item.source === 'local' && 'default_variant' in item.originalItem
      ? item.originalItem.default_variant?.id
      : undefined;
  const startsFromSetting =
    !recipeImportTarget &&
    !isMealItem &&
    !route.params?.selectedVariantOverride &&
    (item.variantId === undefined || item.variantId === defaultVariantId) &&
    originalEntryQuantity(item) === undefined;
  const startsBlank = startsFromSetting && quantityMode === 'blank';
  // What the setting was last applied for, so a setting that arrives after the screen
  // opened still applies once, and a last amount that arrives applies once.
  const [appliedMode, setAppliedMode] = useState(quantityMode);
  const [appliedLastStartKey, setAppliedLastStartKey] = useState<
    string | undefined
  >();
  const [appliedServingKey, setAppliedServingKey] = useState<
    string | undefined
  >();
  const [appliedImperialKey, setAppliedImperialKey] = useState<
    string | undefined
  >();
  // A unit picked by the person: the late labelled-serving and last-used starts leave it alone.
  const [unitChosen, setUnitChosen] = useState(false);
  const [selectedVariantId, setSelectedVariantId] = useState<
    string | undefined
  >(
    hasExternalVariants
      ? (item.variantId ??
          (startsFromSetting && quantityMode === 'serving'
            ? externalServingStartId(item, t)
            : undefined) ??
          'ext-0')
      : item.variantId
  );

  const { variants } = useFoodVariants(activeItem.id, { enabled: isLocalFood });
  // "Last used": the amount last logged for a saved food, read as the screen opens.
  const lastPortionQuery = useLastLoggedPortion(
    activeItem.id,
    startsFromSetting && quantityMode === 'last_used' && isLocalFood
  );
  const { createVariant, isPending: isCreateVariantPending } =
    useCreateFoodVariant();

  const localVariantOptions = useMemo(
    () => buildLocalVariantOptions(t, variants, energyUnit),
    [variants, energyUnit, t]
  );
  const localUnitVariants = useMemo(
    () => buildLocalUnitVariants(variants),
    [variants]
  );
  // The picker merges equivalent servings. A logged row can have different
  // labels or nutrition from that group's first variant, or no live link at
  // all. Keep its snapshot until the user chooses a different serving.
  const [pickedLibraryServing, setPickedLibraryServing] = useState(false);
  const loggedIngredient =
    !pickedLibraryServing &&
    pickerMode === 'meal-builder' &&
    ingredientIndex != null &&
    selectedVariantId === activeItem.variantId &&
    'food_entry_id' in activeItem.originalItem
      ? activeItem.originalItem
      : undefined;
  const resolvedLocalPickerVariantId = useMemo(
    () =>
      isLocalFood && !selectedVariantOverride && !loggedIngredient
        ? resolveLocalPickerVariantId(variants, selectedVariantId)
        : undefined,
    [
      isLocalFood,
      selectedVariantId,
      selectedVariantOverride,
      variants,
      loggedIngredient,
    ]
  );
  const externalVariantOptions = useMemo(
    () =>
      buildExternalVariantOptions(t, activeItem.externalVariants, energyUnit),
    [activeItem.externalVariants, energyUnit, t]
  );
  const externalUnitVariants = useMemo(
    () => buildExternalUnitVariants(activeItem.externalVariants),
    [activeItem.externalVariants]
  );
  // The variants the starting quantity reads, and which of them the unit picker offers.
  const startingVariants = useMemo<StartingVariant[]>(
    () =>
      isLocalFood
        ? (variants ?? []).map((variant) => ({
            id: variant.id,
            serving_size: variant.serving_size,
            serving_unit: variant.serving_unit,
          }))
        : (activeItem.externalVariants ?? []).map((variant, index) => ({
            id: `ext-${index}`,
            serving_size: variant.serving_size,
            serving_unit: variant.serving_unit,
            serving_description: variant.serving_description,
          })),
    [activeItem.externalVariants, isLocalFood, variants]
  );
  const pickableStartIds = useMemo(
    () =>
      (isLocalFood ? localVariantOptions : externalVariantOptions).map(
        (option) => option.id
      ),
    [externalVariantOptions, isLocalFood, localVariantOptions]
  );
  const activeItemVariant = useMemo(
    () => ({
      ...foodInfoToUnitVariant(activeItem),
      ...(loggedIngredient && {
        isLoggedSnapshot: true as const,
        glycemic_index: loggedIngredient.glycemic_index,
      }),
      polyunsaturated_fat: loggedIngredient?.polyunsaturated_fat,
      monounsaturated_fat: loggedIngredient?.monounsaturated_fat,
    }),
    [activeItem, loggedIngredient]
  );

  const selectorVariants = useMemo(() => {
    if (loggedIngredient) return [activeItemVariant, ...localUnitVariants];
    if (isLocalFood) {
      const currentVariant =
        selectedVariantId &&
        !localUnitVariants.some((variant) => variant.id === selectedVariantId)
          ? {
              ...activeItemVariant,
              id: selectedVariantId,
            }
          : null;
      const loadedVariants =
        selectedVariantOverride?.id &&
        !localUnitVariants.some(
          (variant) => variant.id === selectedVariantOverride.id
        )
          ? [selectedVariantOverride, ...localUnitVariants]
          : currentVariant
            ? [currentVariant, ...localUnitVariants]
            : localUnitVariants;

      return loadedVariants.length > 0 ? loadedVariants : [activeItemVariant];
    }

    const loadedVariants =
      selectedVariantOverride &&
      !externalUnitVariants.some(
        (variant) => variant.id === selectedVariantOverride.id
      )
        ? [selectedVariantOverride, ...externalUnitVariants]
        : externalUnitVariants;

    return loadedVariants.length > 0 ? loadedVariants : [activeItemVariant];
  }, [
    activeItemVariant,
    loggedIngredient,
    externalUnitVariants,
    isLocalFood,
    localUnitVariants,
    selectedVariantId,
    selectedVariantOverride,
  ]);

  const libraryPickerOptions = useMemo(() => {
    if (loggedIngredient) return localVariantOptions;
    const effectiveId =
      isLocalFood && !selectedVariantOverride
        ? (resolvedLocalPickerVariantId ?? selectedVariantId)
        : selectedVariantId;
    const baseOptions = isLocalFood
      ? localVariantOptions
      : externalVariantOptions;
    if (
      effectiveId &&
      !baseOptions.some((variant) => variant.id === effectiveId)
    ) {
      const fallbackVariant: FoodDisplayValues =
        selectedVariantOverride &&
        selectedVariantOverride.id === selectedVariantId
          ? unitVariantToDisplayValues(selectedVariantOverride)
          : unitVariantToDisplayValues(activeItemVariant);

      return [
        {
          id: selectedVariantId,
          label: formatVariantLabel(t, fallbackVariant, energyUnit),
          quantityUnitLabel: formatQuantityUnitLabel(t, fallbackVariant),
          perServingLabel: formatVariantServingLabel(t, fallbackVariant),
          ...fallbackVariant,
        },
        ...baseOptions,
      ];
    }

    if (
      !selectedVariantOverride?.id ||
      selectedVariantOverride.id === EXTERNAL_DRAFT_VARIANT_ID
    ) {
      return baseOptions;
    }

    if (
      baseOptions.some((variant) => variant.id === selectedVariantOverride.id)
    ) {
      return baseOptions;
    }

    return [
      {
        id: selectedVariantOverride.id,
        label: formatVariantLabel(
          t,
          unitVariantToDisplayValues(selectedVariantOverride),
          energyUnit
        ),
        quantityUnitLabel: formatQuantityUnitLabel(
          t,
          unitVariantToDisplayValues(selectedVariantOverride)
        ),
        perServingLabel: formatVariantServingLabel(
          t,
          unitVariantToDisplayValues(selectedVariantOverride)
        ),
        ...unitVariantToDisplayValues(selectedVariantOverride),
      },
      ...baseOptions,
    ];
  }, [
    activeItemVariant,
    energyUnit,
    t,
    loggedIngredient,
    externalVariantOptions,
    isLocalFood,
    localVariantOptions,
    resolvedLocalPickerVariantId,
    selectedVariantId,
    selectedVariantOverride,
  ]);

  const selectedUnitSelection = useMemo<
    FoodUnitSelectionResult | undefined
  >(() => {
    if (selectedVariantOverride) {
      return {
        kind:
          !selectedVariantOverride.id ||
          selectedVariantOverride.id === EXTERNAL_DRAFT_VARIANT_ID ||
          selectedVariantOverride.id === FORM_DRAFT_UNIT_ID
            ? 'draft'
            : 'existing',
        variant: selectedVariantOverride,
      };
    }

    const selectedVariant =
      selectorVariants.find((variant) => variant.id === selectedVariantId) ??
      null;
    return selectedVariant
      ? { kind: 'existing', variant: selectedVariant }
      : undefined;
  }, [selectedVariantId, selectedVariantOverride, selectorVariants]);

  const selectedExternalVariant = useMemo(
    () =>
      !isLocalFood && selectedVariantId
        ? externalUnitVariants.find(
            (variant) => variant.id === selectedVariantId
          )
        : undefined,
    [externalUnitVariants, isLocalFood, selectedVariantId]
  );

  const selectedBaseVariant = useMemo(
    () =>
      selectedExternalVariant
        ? unitVariantToDisplayValues(selectedExternalVariant)
        : resolveFoodDisplayValues({
            item: activeItem,
            selectedVariantId: loggedIngredient ? undefined : selectedVariantId,
            localVariantOptions,
          }),
    [
      activeItem,
      loggedIngredient,
      selectedVariantId,
      localVariantOptions,
      selectedExternalVariant,
    ]
  );

  const activeVariant = useMemo(
    () =>
      selectedVariantOverride
        ? unitVariantToDisplayValues(selectedVariantOverride)
        : selectedBaseVariant,
    [selectedBaseVariant, selectedVariantOverride]
  );

  const selectedCustomNutrients = useMemo(() => {
    // Edits from the adjust screen take priority over the stored snapshot.
    if (adjustedCustomNutrients !== undefined) {
      return adjustedCustomNutrients;
    }

    if (selectedVariantOverride) {
      return selectedVariantOverride.custom_nutrients ?? null;
    }

    if (loggedIngredient) return activeItem.customNutrients ?? null;

    if (isLocalFood && variants && selectedVariantId) {
      const selectedVariant = variants.find(
        (variant) => variant.id === selectedVariantId
      );
      if (selectedVariant) {
        return selectedVariant.custom_nutrients ?? null;
      }
    }

    if (selectedExternalVariant) {
      return selectedExternalVariant.custom_nutrients;
    }

    if ((selectedVariantId ?? null) === (activeItem.variantId ?? null)) {
      return activeItem.customNutrients ?? null;
    }

    return undefined;
  }, [
    adjustedCustomNutrients,
    loggedIngredient,
    activeItem.customNutrients,
    activeItem.variantId,
    selectedExternalVariant,
    isLocalFood,
    selectedVariantId,
    selectedVariantOverride,
    variants,
  ]);

  const displayValues = useMemo(() => {
    if (isWeightLoggingMeal) {
      const perServingWeight =
        parsedMealBatchWeight > 0 ? parsedMealBatchWeight / mealYieldCount : 0;
      if (effectiveMealFoods && effectiveMealFoods.length > 0) {
        const computed = buildMealDisplayValuesFromFoods(
          effectiveMealFoods,
          {
            serving_size: perServingWeight > 0 ? perServingWeight : 1,
            serving_unit: mealLogUnit,
            total_servings: mealYieldCount,
          },
          'perServing'
        );
        return {
          ...computed,
          servingSize: perServingWeight,
          servingUnit: mealLogUnit,
        };
      }
      return {
        ...activeVariant,
        servingSize: perServingWeight,
        servingUnit: mealLogUnit,
      };
    }
    if (isMealItem && effectiveMealFoods && effectiveMealFoods.length > 0) {
      return buildMealDisplayValuesFromFoods(
        effectiveMealFoods,
        {
          serving_size: activeItem.servingSize,
          serving_unit: activeItem.servingUnit,
          total_servings: activeItem.mealTotalServings,
        },
        'perServing'
      );
    }
    if (!adjustedValues) return activeVariant;
    return {
      servingSize:
        parseDecimalInput(adjustedValues.servingSize) ||
        activeVariant.servingSize,
      servingUnit: adjustedValues.servingUnit || activeVariant.servingUnit,
      calories: parseDecimalInput(adjustedValues.calories) || 0,
      protein: parseDecimalInput(adjustedValues.protein) || 0,
      carbs: toStoredTotalCarbs(
        parseDecimalInput(adjustedValues.carbs) || 0,
        parseOptional(adjustedValues.fiber) ?? 0,
        adjustedState?.basis ?? 'total'
      ),
      fat: parseDecimalInput(adjustedValues.fat) || 0,
      fiber: parseOptional(adjustedValues.fiber),
      saturatedFat: parseOptional(adjustedValues.saturatedFat),
      sodium: parseOptional(adjustedValues.sodium),
      sugars: parseOptional(adjustedValues.sugars),
      transFat: parseOptional(adjustedValues.transFat),
      potassium: parseOptional(adjustedValues.potassium),
      calcium: parseOptional(adjustedValues.calcium),
      iron: parseOptional(adjustedValues.iron),
      caffeineMg: parseOptional(adjustedValues.caffeineMg),
      waterMl: parseOptional(adjustedValues.waterMl),
      alcoholG: parseOptional(adjustedValues.alcoholG),
      addedSugars: parseOptional(adjustedValues.addedSugars),
      cholesterol: parseOptional(adjustedValues.cholesterol),
      vitaminA: parseOptional(adjustedValues.vitaminA),
      vitaminC: parseOptional(adjustedValues.vitaminC),
    };
  }, [
    adjustedValues,
    adjustedState?.basis,
    activeVariant,
    isWeightLoggingMeal,
    parsedMealBatchWeight,
    mealYieldCount,
    mealLogUnit,
    isMealItem,
    effectiveMealFoods,
    activeItem.servingSize,
    activeItem.servingUnit,
    activeItem.mealTotalServings,
  ]);

  // A draft keeps the logged row ID. Choose the source before reading its
  // fields so an unknown value cannot inherit the old serving's metadata.
  const servingMetadata =
    selectedVariantOverride ??
    loggedIngredient ??
    selectedUnitSelection?.variant;
  const displayVariantNutrition = useMemo<FoodUnitVariant>(
    () => ({
      serving_size: displayValues.servingSize,
      serving_unit: displayValues.servingUnit,
      calories: displayValues.calories,
      protein: displayValues.protein,
      carbs: displayValues.carbs,
      fat: displayValues.fat,
      saturated_fat: displayValues.saturatedFat,
      ...unsaturatedFatsFromForm(adjustedValues, servingMetadata),
      glycemic_index: servingMetadata?.glycemic_index,
      trans_fat: displayValues.transFat,
      cholesterol: displayValues.cholesterol,
      sodium: displayValues.sodium,
      potassium: displayValues.potassium,
      dietary_fiber: displayValues.fiber,
      sugars: displayValues.sugars,
      vitamin_a: displayValues.vitaminA,
      vitamin_c: displayValues.vitaminC,
      calcium: displayValues.calcium,
      iron: displayValues.iron,
      caffeine_mg: displayValues.caffeineMg,
      water_ml: displayValues.waterMl,
      alcohol_g: displayValues.alcoholG,
      added_sugars: displayValues.addedSugars,
      custom_nutrients: selectedCustomNutrients,
    }),
    [displayValues, selectedCustomNutrients, adjustedValues, servingMetadata]
  );

  // A library edit can keep the UUID, size and calories. Both pickers must
  // compare the full serving before collapsing the two choices.
  const identicalLibraryServing = useMemo(() => {
    if (!loggedIngredient) return undefined;
    return localUnitVariants.find(
      (variant) =>
        variant.id === selectedVariantId &&
        sameServingAndNutrition(variant, displayVariantNutrition)
    );
  }, [
    loggedIngredient,
    localUnitVariants,
    selectedVariantId,
    displayVariantNutrition,
  ]);

  const variantPickerOptions = useMemo(() => {
    if (!loggedIngredient) return libraryPickerOptions;
    const options = identicalLibraryServing
      ? libraryPickerOptions.filter(
          (option) => option.id !== identicalLibraryServing.id
        )
      : libraryPickerOptions;
    const label = formatVariantLabel(t, displayValues, energyUnit);
    const sameLabel = options.some((option) => option.label === label);
    return [
      {
        id: LOGGED_SERVING,
        label: sameLabel ? formatServingChoiceLabel(label, 'logged', t) : label,
        quantityUnitLabel: formatQuantityUnitLabel(t, displayValues),
        perServingLabel: formatVariantServingLabel(t, displayValues),
      },
      ...options.map((option) =>
        option.label === label
          ? {
              ...option,
              label: formatServingChoiceLabel(label, 'current', t),
            }
          : option
      ),
    ];
  }, [
    displayValues,
    energyUnit,
    identicalLibraryServing,
    libraryPickerOptions,
    loggedIngredient,
    t,
  ]);
  const labelLookupId = loggedIngredient
    ? LOGGED_SERVING
    : (selectedVariantOverride?.id ?? selectedVariantId);
  const matchedLabelOption = variantPickerOptions.find(
    (option) => option.id === labelLookupId
  );
  const quantityUnitLabel =
    matchedLabelOption?.quantityUnitLabel ??
    formatQuantityUnitLabel(t, displayValues);
  const perServingLabel =
    matchedLabelOption?.perServingLabel ??
    formatVariantServingLabel(t, displayValues);

  const pendingVariantToPersist = useMemo<FoodUnitVariant | null>(() => {
    if (!selectedVariantOverride) return null;
    return { ...selectedVariantOverride, ...displayVariantNutrition };
  }, [selectedVariantOverride, displayVariantNutrition]);

  const baseCustomNutrients = selectedExternalVariant
    ? selectedExternalVariant.custom_nutrients
    : activeItem.customNutrients;

  const saveFoodSourceValues = useMemo(() => {
    if (activeItem.source === 'external' && pendingVariantToPersist) {
      return selectedBaseVariant;
    }
    return displayValues;
  }, [
    activeItem.source,
    displayValues,
    pendingVariantToPersist,
    selectedBaseVariant,
  ]);

  const initialQuantity = useMemo(() => {
    if (recipeImportTarget) {
      if (!activeVariant.servingUnit)
        return recipeImportTarget.quantity != null &&
          Number.isFinite(recipeImportTarget.quantity) &&
          recipeImportTarget.quantity > 0
          ? recipeImportTarget.quantity
          : undefined;
      return recipeImportInitialQuantity(
        recipeImportTarget.quantity,
        recipeImportTarget.unit,
        activeVariant.servingUnit
      );
    }
    const originalQuantity = originalEntryQuantity(activeItem);
    if (originalQuantity !== undefined) return originalQuantity;
    // Editing a linked meal row in the meal builder starts from its quantity.
    if (
      isMealItem &&
      routeInitialQuantity !== undefined &&
      Number.isFinite(routeInitialQuantity) &&
      routeInitialQuantity > 0
    )
      return routeInitialQuantity;
    // "Empty, I type the amount" (#3929): no starting amount at all.
    if (startsBlank) return undefined;
    return activeVariant.servingSize;
  }, [
    activeItem,
    activeVariant.servingSize,
    activeVariant.servingUnit,
    isMealItem,
    recipeImportTarget,
    routeInitialQuantity,
    startsBlank,
  ]);

  const [quantityText, setQuantityText] = useState(
    initialQuantity === undefined ? '' : String(initialQuantity)
  );
  const [quantityEdited, setQuantityEdited] = useState(false);
  // The draft amount belongs to its current unit, including edits and incomplete input.
  const [recipeUnit, setRecipeUnit] = useState(
    activeVariant.servingUnit || recipeImportTarget?.unit
  );
  if (
    recipeImportTarget &&
    activeVariant.servingUnit &&
    recipeUnit !== activeVariant.servingUnit
  ) {
    const previousUnit = recipeUnit;
    setRecipeUnit(activeVariant.servingUnit);
    if (previousUnit || !quantityEdited) {
      const amount = recipeImportInitialQuantity(
        parseQuantityInput(quantityText),
        previousUnit,
        activeVariant.servingUnit
      );
      setQuantityText(amount === undefined ? '' : String(amount));
    }
  }
  // Expression-aware: operator text goes through the shared evaluator (whose
  // undefined/non-finite result means "invalid" → 0); plain numbers keep the
  // locale-aware parse path.
  const quantity = hasOperator(quantityText)
    ? (evaluateArithmetic(quantityText) ?? 0)
    : parseDecimalInput(quantityText) || 0;
  const cookedSectionShown =
    !isSelectionMode &&
    !isMealItem &&
    isCookedWeightUnit(displayValues.servingUnit);
  const quantityLocked = cookedSectionShown && cookedEnabled;
  const scaleSubmitRef = useRef<(() => void) | null>(null);
  const scaleNutritionProfile = useMemo<ScaleNutritionProfile | null>(() => {
    if (quantityLocked || !(displayValues.servingSize > 0)) return null;
    const unitNorm = (displayValues.servingUnit || '').trim().toLowerCase();
    const unitsPer100g =
      gramsToQuantity(100, unitNorm) ??
      (/^ml$|^millilit/.test(unitNorm) ? 100 : null);
    if (unitsPer100g === null) return null;
    const factor = unitsPer100g / displayValues.servingSize;
    return {
      name: activeItem.name || 'Food',
      calories100g: (displayValues.calories || 0) * factor,
      protein100g: (displayValues.protein || 0) * factor,
      fat100g: (displayValues.fat || 0) * factor,
      saturatedFat100g: (displayValues.saturatedFat || 0) * factor,
      transFat100g: (displayValues.transFat || 0) * factor,
      carbs100g: (displayValues.carbs || 0) * factor,
      fiber100g: (displayValues.fiber || 0) * factor,
      sugars100g: (displayValues.sugars || 0) * factor,
      cholesterolMg100g: (displayValues.cholesterol || 0) * factor,
      sodiumMg100g: (displayValues.sodium || 0) * factor,
      ironMg100g: (displayValues.iron || 0) * factor,
    };
  }, [activeItem.name, displayValues, quantityLocked]);
  const kitchenScale = useKitchenScale({
    servingUnit: displayValues.servingUnit,
    nutritionProfile: scaleNutritionProfile,
    onQuantity: (scaleQuantity) => {
      // "Weighed it cooked" calculates the raw quantity itself.
      if (quantityLocked) return;
      setQuantityEdited(true);
      setQuantityText(formatServingSizeDisplay(scaleQuantity));
    },
    onConfirm: (grams) => {
      if (quantityLocked || grams < 1) return;
      const converted = gramsToQuantity(grams, displayValues.servingUnit);
      if (converted !== null) {
        setQuantityEdited(true);
        setQuantityText(formatServingSizeDisplay(converted));
      }
      setTimeout(() => {
        scaleSubmitRef.current?.();
      }, 0);
    },
  });

  // Units the shown serving can be converted into, offered under the saved
  // ones like the web's unit list. Saved foods only: a draft or adjusted
  // serving, a recipe import, a cooked-weight entry and the pick-an-item modes
  // (which hand back a variant id) keep their own flows.
  // Only a saved unit: while the food's units load, the shown serving is a
  // stand-in, and converting from it could offer a unit the food already has.
  const shownUnitVariant = useMemo(
    () =>
      localUnitVariants.find((variant) => variant.id === selectedVariantId) ??
      null,
    [localUnitVariants, selectedVariantId]
  );
  const { buildConvertedVariant } = useUnitConversion({
    variants: localUnitVariants,
    selectedVariant: shownUnitVariant,
  });
  const convertibleUnits = useMemo(
    () =>
      isLocalFood &&
      !isSelectionMode &&
      !selectedVariantOverride &&
      !adjustedValues &&
      !recipeImportTarget &&
      !quantityLocked
        ? compatibleConvertibleUnits(localUnitVariants, shownUnitVariant)
        : [],
    [
      adjustedValues,
      isLocalFood,
      isSelectionMode,
      localUnitVariants,
      quantityLocked,
      recipeImportTarget,
      selectedVariantOverride,
      shownUnitVariant,
    ]
  );
  const { data: lastCookedEntry } = useLastCookedFoodEntry(
    activeItem.source === 'local' ? activeItem.id : undefined,
    cookedSectionShown
  );
  if (!cookedSectionShown && (cookedEnabled || cookedResult !== null)) {
    setCookedEnabled(false);
    setCookedResult(null);
  }
  const handleCookedChange = useCallback(
    (enabled: boolean, result: CookedWeightResult | null) => {
      setCookedEnabled(enabled);
      setCookedResult(result);
      if (enabled && result) {
        setQuantityEdited(true);
        setQuantityText(String(result.rawQuantity));
      }
    },
    []
  );
  const servings =
    displayValues.servingSize > 0 ? quantity / displayValues.servingSize : 0;
  const pendingEquivalentsRef = useRef<EquivalentUnit[] | null>(null);

  const adjustedFromNav = route.params?.adjustedValues;
  const adjustedUnitSelectionFromNav = route.params?.adjustedUnitSelection;
  const adjustedCustomNutrientsFromNav = route.params?.adjustedCustomNutrients;
  const pendingEquivalentsFromNav = route.params?.pendingEquivalents;
  const hasAdjustedFromNav =
    !!adjustedFromNav ||
    !!adjustedUnitSelectionFromNav ||
    adjustedCustomNutrientsFromNav !== undefined;
  const [appliedNav, setAppliedNav] = useState<{
    values: typeof adjustedFromNav;
    unitSelection: typeof adjustedUnitSelectionFromNav;
    customNutrients: typeof adjustedCustomNutrientsFromNav;
  } | null>(null);
  if (!hasAdjustedFromNav) {
    if (appliedNav !== null) setAppliedNav(null);
  } else if (
    appliedNav === null ||
    appliedNav.values !== adjustedFromNav ||
    appliedNav.unitSelection !== adjustedUnitSelectionFromNav ||
    appliedNav.customNutrients !== adjustedCustomNutrientsFromNav
  ) {
    setAppliedNav({
      values: adjustedFromNav,
      unitSelection: adjustedUnitSelectionFromNav,
      customNutrients: adjustedCustomNutrientsFromNav,
    });
    // A unit picked on the Adjust nutrition screen is a deliberate choice: the late
    // labelled-serving and last-used starts leave it alone.
    if (adjustedUnitSelectionFromNav) setUnitChosen(true);
    const previousServingSize = displayValues.servingSize;
    const nextServingSize =
      parseDecimalInput(adjustedFromNav?.servingSize ?? '') ||
      adjustedUnitSelectionFromNav?.variant.serving_size ||
      previousServingSize;
    // A raw quantity calculated from the cooked weight stays as it is while
    // the unit does not change. A new unit remounts the cooked section, so the
    // quantity starts again from the new serving size, even when the number
    // is the same (100 g -> 100 kg).
    const previousServingUnit = displayValues.servingUnit;
    const nextServingUnit =
      adjustedFromNav?.servingUnit ||
      adjustedUnitSelectionFromNav?.variant.serving_unit ||
      previousServingUnit;
    const resetsQuantity = quantityLocked
      ? nextServingUnit !== previousServingUnit
      : nextServingSize !== previousServingSize;

    if (adjustedUnitSelectionFromNav) {
      if (adjustedUnitSelectionFromNav.kind === 'draft') {
        const draftVariant = {
          ...adjustedUnitSelectionFromNav.variant,
          id:
            adjustedUnitSelectionFromNav.variant.id ??
            EXTERNAL_DRAFT_VARIANT_ID,
        };
        setSelectedVariantOverride(draftVariant);
        // selectedUnitSelection prefers selectedVariantOverride for UI/re-entry
        // consistency. For local foods, preserve the real persisted
        // selectedVariantId so save payloads use the real variant_id, not a
        // draft ID that was never written to the database.
        if (!isLocalFood) {
          setSelectedVariantId(draftVariant.id);
        }
      } else {
        const knownVariants = isLocalFood
          ? localUnitVariants
          : externalUnitVariants;
        const isKnownVariant = knownVariants.some(
          (variant) => variant.id === adjustedUnitSelectionFromNav.variant.id
        );
        setSelectedVariantOverride(
          isKnownVariant ? null : adjustedUnitSelectionFromNav.variant
        );
        // For local foods, guard against draft sentinel IDs that were classified
        // as 'existing' by the selectedUnitSelection memo (e.g. FORM_DRAFT_UNIT_ID
        // from AI-converted units, which isn't EXTERNAL_DRAFT_VARIANT_ID so the
        // memo assigns kind:'existing' even though it's never a real DB ID).
        const isDraftSentinel =
          adjustedUnitSelectionFromNav.variant.id ===
            EXTERNAL_DRAFT_VARIANT_ID ||
          adjustedUnitSelectionFromNav.variant.id === FORM_DRAFT_UNIT_ID;
        if (
          adjustedUnitSelectionFromNav.variant.id &&
          !(isLocalFood && isDraftSentinel)
        ) {
          if (
            loggedIngredient &&
            !adjustedUnitSelectionFromNav.variant.isLoggedSnapshot
          ) {
            setPickedLibraryServing(true);
          }
          setSelectedVariantId(adjustedUnitSelectionFromNav.variant.id);
        }
      }
    }

    if (adjustedFromNav) {
      setAdjustedValues(adjustedFromNav);
    }

    if (
      adjustedCustomNutrientsFromNav !== undefined ||
      adjustedUnitSelectionFromNav
    ) {
      setAdjustedCustomNutrients(adjustedCustomNutrientsFromNav);
    }

    if (!recipeImportTarget && resetsQuantity) {
      setQuantityText(String(nextServingSize));
    }
  }
  useEffect(() => {
    if (!hasAdjustedFromNav && pendingEquivalentsFromNav === undefined) return;
    // A completed adjustment replaces the previous draft, including an empty list.
    pendingEquivalentsRef.current = pendingEquivalentsFromNav ?? null;
    navigation.setParams({
      ...(hasAdjustedFromNav
        ? {
            adjustedValues: undefined,
            adjustedUnitSelection: undefined,
            adjustedCustomNutrients: undefined,
          }
        : {}),
      ...(pendingEquivalentsFromNav !== undefined
        ? { pendingEquivalents: undefined }
        : {}),
    });
  }, [
    hasAdjustedFromNav,
    adjustedFromNav,
    adjustedUnitSelectionFromNav,
    adjustedCustomNutrientsFromNav,
    pendingEquivalentsFromNav,
    navigation,
  ]);

  if (
    resolvedLocalPickerVariantId &&
    resolvedLocalPickerVariantId !== selectedVariantId
  ) {
    const selectedVariant = selectorVariants.find(
      (variant) => variant.id === selectedVariantId
    );
    const resolvedVariant = localVariantOptions.find(
      (variant) => variant.id === resolvedLocalPickerVariantId
    );
    const convertedQuantity = convertEquivalentVariantQuantity(
      quantity,
      selectedVariant?.serving_size,
      resolvedVariant?.servingSize
    );
    setSelectedVariantId(resolvedLocalPickerVariantId);
    if (convertedQuantity !== undefined) {
      if (recipeImportTarget && resolvedVariant)
        setRecipeUnit(resolvedVariant.servingUnit);
      // An empty amount ("Empty, I type the amount") has nothing to convert and stays empty.
      if (quantityText.trim() !== '')
        setQuantityText(formatServingSizeDisplay(convertedQuantity));
    }
  } else if (!selectedVariantId && !loggedIngredient) {
    // "Labelled serving" (#3929): start from the serving a label names, if the food has one.
    const servingStart =
      startsFromSetting && quantityMode === 'serving'
        ? labelledServingStart(startingVariants, pickableStartIds)
        : undefined;
    const firstVariant =
      [...localVariantOptions, ...externalVariantOptions].find(
        (variant) => variant.id === servingStart?.variantId
      ) ??
      localVariantOptions[0] ??
      externalVariantOptions[0] ??
      null;
    if (firstVariant) {
      setSelectedVariantId(firstVariant.id);
      // An amount already typed, or left empty on purpose, stays.
      const keepsAmount =
        startsFromSetting &&
        quantityMode !== 'current' &&
        (quantityMode === 'blank' || quantityEdited);
      if (!(recipeImportTarget && quantityEdited) && !keepsAmount) {
        const amount = recipeImportTarget
          ? recipeImportInitialQuantity(
              recipeImportTarget.quantity,
              recipeImportTarget.unit,
              firstVariant.servingUnit
            )
          : (servingStart?.quantity ?? firstVariant.servingSize);
        if (recipeImportTarget) setRecipeUnit(firstVariant.servingUnit);
        setQuantityText(amount === undefined ? '' : String(amount));
      }
    }
  }

  // A setting that arrives after the screen opened (a cold start) applies once, to an
  // amount nobody has typed.
  if (appliedMode !== quantityMode) {
    setAppliedMode(quantityMode);
    if (startsFromSetting && !quantityEdited && quantityMode === 'blank') {
      setQuantityText('');
    }
  }

  // "Labelled serving" (#3929) for a food that already has its default unit selected: once
  // its units are known, start from the serving a label names, once per food, unless the
  // person has already typed an amount.
  const labelledStart =
    startsFromSetting && quantityMode === 'serving'
      ? labelledServingStart(startingVariants, pickableStartIds)
      : undefined;
  const labelledStartKey = labelledStart
    ? `${activeItem.id}:${labelledStart.variantId}`
    : undefined;
  if (labelledStart && labelledStartKey !== appliedServingKey) {
    setAppliedServingKey(labelledStartKey);
    if (!quantityEdited && !unitChosen) {
      setSelectedVariantId(labelledStart.variantId);
      setQuantityText(String(labelledStart.quantity));
    }
  }

  // "Last used" (#3929): once the last logged amount arrives, start from it, once per
  // amount, unless the person has already typed one.
  const lastStart =
    startsFromSetting && quantityMode === 'last_used'
      ? lastUsedStart(startingVariants, pickableStartIds, lastPortionQuery.data)
      : undefined;
  const lastStartKey = lastStart
    ? `${activeItem.id}:${lastStart.variantId}:${lastStart.quantity}`
    : undefined;
  if (lastStart && lastStartKey !== appliedLastStartKey) {
    setAppliedLastStartKey(lastStartKey);
    if (!quantityEdited && !unitChosen) {
      setSelectedVariantId(lastStart.variantId);
      setQuantityText(String(lastStart.quantity));
    }
  }

  // "Pick or type" (#4161, #1940): a typed name adds a unit to the food.
  const { addUnit } = useAddFoodUnit();
  const [newUnitName, setNewUnitName] = useState<string | null>(null);
  const canAddUnit =
    !isMealItem &&
    !adjustedValues &&
    !quantityLocked &&
    // A saved food's units must be known, or a typed name could repeat one.
    (!isLocalFood || !!variants) &&
    canAddFoodUnit({
      saved: isLocalFood,
      ownerId: activeItem.userId,
      viewerId: profile?.id,
    });
  const foodUnitVariants = isLocalFood
    ? localUnitVariants
    : externalUnitVariants;
  // The amount is measured against the food's weight or volume serving; a food
  // without one counts the serving shown ("1 Sleeve = 3 piece").
  const newUnitReference = foodPortionReference(foodUnitVariants) ?? {
    ...selectedUnitSelection?.variant,
    ...displayVariantNutrition,
  };
  const createUnitOption = (query: string) => {
    const check = checkFoodUnitName(
      query,
      [...foodUnitVariants, ...selectorVariants].map(
        (variant) => variant.serving_unit
      )
    );
    return check.ok
      ? {
          label: t('foodUnit.useTyped', {
            defaultValue: 'Use "{{name}}"',
            name: check.name,
          }),
          value: `${NEW_UNIT_PREFIX}${check.name}`,
        }
      : null;
  };
  const handleSaveNewUnit = async (amount: number) => {
    if (newUnitName === null) return;
    const built = buildFoodUnitVariant({
      name: newUnitName,
      amount,
      reference: newUnitReference,
    });
    if (!built) throw new Error('No serving to measure the unit against');
    const unit = await addUnit({
      foodId: activeItem.id,
      saved: isLocalFood,
      built,
    });
    setNewUnitName(null);
    setUnitChosen(true);
    setSelectedVariantOverride(unit);
    if (isLocalFood && unit.id) setSelectedVariantId(unit.id);
    setAdjustedValues(null);
    setAdjustedCustomNutrients(undefined);
    pendingEquivalentsRef.current = null;
    setQuantityEdited(true);
    setQuantityText('1');
  };

  // A unit the food does not have yet: shown as a draft serving, saved to the
  // food with the entry (`pendingVariantToPersist`), as for Adjust nutrition.
  const handleConvertUnit = useCallback(
    (unit: string) => {
      const converted = buildConvertedVariant(unit);
      if (!converted || !shownUnitVariant) return;
      setUnitChosen(true);
      setSelectedVariantOverride({ ...converted, id: FORM_DRAFT_UNIT_ID });
      setAdjustedValues(null);
      const amount = convertQuantityToUnit(
        quantity,
        shownUnitVariant.serving_unit,
        unit
      );
      setQuantityText(
        amount === undefined
          ? String(converted.serving_size)
          : formatConvertedQuantity(amount)
      );
    },
    [buildConvertedVariant, quantity, setAdjustedValues, shownUnitVariant]
  );

  // #3745: Default raw metric mass/volume servings to oz / fl oz when user prefers imperial.
  const labelledAppliedThisRender = Boolean(
    labelledStart && labelledStartKey !== appliedServingKey
  );
  const imperialWaitingForLast =
    isLocalFood &&
    quantityMode === 'last_used' &&
    (lastPortionQuery.isPending || Boolean(lastStart));
  const imperialSourceVariant =
    shownUnitVariant ??
    (!isLocalFood && !isMealItem
      ? {
          id: selectedExternalVariant?.id ?? activeItem.id,
          serving_size: activeVariant.servingSize,
          serving_unit: activeVariant.servingUnit,
          calories: activeVariant.calories,
          protein: activeVariant.protein,
          carbs: activeVariant.carbs,
          fat: activeVariant.fat,
          dietary_fiber: activeVariant.fiber,
          saturated_fat: activeVariant.saturatedFat,
          trans_fat: activeVariant.transFat,
          cholesterol: activeVariant.cholesterol,
          sodium: activeVariant.sodium,
          potassium: activeVariant.potassium,
          sugars: activeVariant.sugars,
          vitamin_a: activeVariant.vitaminA,
          vitamin_c: activeVariant.vitaminC,
          calcium: activeVariant.calcium,
          iron: activeVariant.iron,
          caffeine_mg: activeVariant.caffeineMg,
          water_ml: activeVariant.waterMl,
          alcohol_g: activeVariant.alcoholG,
          added_sugars: activeVariant.addedSugars,
          custom_nutrients:
            selectedExternalVariant?.custom_nutrients ??
            activeItem.customNutrients,
        }
      : null);
  const imperialCandidateKey =
    startsFromSetting &&
    !isSelectionMode &&
    !labelledAppliedThisRender &&
    foodServingUnit === 'imperial' &&
    !unitChosen &&
    !quantityEdited &&
    !imperialWaitingForLast &&
    imperialSourceVariant
      ? `${activeItem.id}:${imperialSourceVariant.id ?? ''}:${foodServingUnit}`
      : undefined;
  if (imperialCandidateKey && imperialCandidateKey !== appliedImperialKey) {
    setAppliedImperialKey(imperialCandidateKey);
    if (imperialSourceVariant) {
      const convertedPref = convertMetricServingForPreference(
        imperialSourceVariant.serving_size,
        imperialSourceVariant.serving_unit,
        foodServingUnit
      );
      if (convertedPref.unit !== imperialSourceVariant.serving_unit) {
        let converted = shownUnitVariant
          ? buildConvertedVariant(convertedPref.unit)
          : null;
        if (
          !converted &&
          !isLocalFood &&
          imperialSourceVariant.serving_size > 0
        ) {
          const factor = convertQuantityToUnit(
            1,
            convertedPref.unit,
            imperialSourceVariant.serving_unit
          );
          if (factor !== undefined) {
            const ratio = factor / imperialSourceVariant.serving_size;
            const scaleOpt = (v: number | undefined) =>
              v != null ? v * ratio : undefined;
            const scaledCustomNutrients = imperialSourceVariant.custom_nutrients
              ? Object.fromEntries(
                  Object.entries(imperialSourceVariant.custom_nutrients).map(
                    ([k, v]) => [k, typeof v === 'number' ? v * ratio : v]
                  )
                )
              : undefined;
            converted = {
              serving_size: 1,
              serving_unit: convertedPref.unit,
              calories: (imperialSourceVariant.calories || 0) * ratio,
              protein: (imperialSourceVariant.protein || 0) * ratio,
              carbs: (imperialSourceVariant.carbs || 0) * ratio,
              fat: (imperialSourceVariant.fat || 0) * ratio,
              dietary_fiber: scaleOpt(imperialSourceVariant.dietary_fiber),
              saturated_fat: scaleOpt(imperialSourceVariant.saturated_fat),
              trans_fat: scaleOpt(imperialSourceVariant.trans_fat),
              cholesterol: scaleOpt(imperialSourceVariant.cholesterol),
              sodium: scaleOpt(imperialSourceVariant.sodium),
              potassium: scaleOpt(imperialSourceVariant.potassium),
              sugars: scaleOpt(imperialSourceVariant.sugars),
              vitamin_a: scaleOpt(imperialSourceVariant.vitamin_a),
              vitamin_c: scaleOpt(imperialSourceVariant.vitamin_c),
              calcium: scaleOpt(imperialSourceVariant.calcium),
              iron: scaleOpt(imperialSourceVariant.iron),
              caffeine_mg: scaleOpt(imperialSourceVariant.caffeine_mg),
              water_ml: scaleOpt(imperialSourceVariant.water_ml),
              alcohol_g: scaleOpt(imperialSourceVariant.alcohol_g),
              added_sugars: scaleOpt(
                imperialSourceVariant.added_sugars ?? undefined
              ),
              ...(scaledCustomNutrients
                ? { custom_nutrients: scaledCustomNutrients }
                : {}),
            };
          }
        }
        if (converted) {
          setSelectedVariantOverride({ ...converted, id: FORM_DRAFT_UNIT_ID });
          if (quantityMode !== 'blank') {
            setQuantityText(String(convertedPref.quantity));
          }
        }
      }
    }
  }

  const handleVariantChange = useCallback(
    (variantId: string) => {
      // Re-picking the displayed snapshot or draft keeps the current edits.
      if (
        variantId === LOGGED_SERVING ||
        variantId === selectedVariantOverride?.id
      )
        return;
      setPickedLibraryServing(true);
      const previousVariantId = selectedVariantId;
      setUnitChosen(true);
      setSelectedVariantId(variantId);
      setSelectedVariantOverride(null);
      setAdjustedValues(null);
      setAdjustedCustomNutrients(undefined);
      pendingEquivalentsRef.current = null;
      // "Empty, I type the amount": changing the unit does not fill in an amount.
      if (startsBlank && quantityText.trim() === '') return;

      const localVariant = localVariantOptions.find(
        (variant) => variant.id === variantId
      );
      if (localVariant) {
        if (recipeImportTarget && recipeUnit === localVariant.servingUnit)
          return;
        // Between units saved as equal, keep the same amount of food.
        const sameFoodAmount = recipeImportTarget
          ? undefined
          : equivalentQuantityOnSwitch(
              variants,
              previousVariantId,
              variantId,
              quantity,
              displayValues
            );
        if (sameFoodAmount !== undefined) {
          setQuantityText(formatConvertedQuantity(sameFoodAmount));
          return;
        }
        const amount = recipeImportTarget
          ? recipeImportInitialQuantity(
              parseQuantityInput(quantityText),
              recipeUnit,
              localVariant.servingUnit
            )
          : localVariant.servingSize;
        if (recipeImportTarget) setRecipeUnit(localVariant.servingUnit);
        setQuantityText(amount === undefined ? '' : String(amount));
        return;
      }

      const externalUnitVariant = externalUnitVariants.find(
        (variant) => variant.id === variantId
      );
      const externalVariant = externalUnitVariant
        ? unitVariantToDisplayValues(externalUnitVariant)
        : undefined;
      if (externalVariant) {
        if (recipeImportTarget && recipeUnit === externalVariant.servingUnit)
          return;
        const amount = recipeImportTarget
          ? recipeImportInitialQuantity(
              parseQuantityInput(quantityText),
              recipeUnit,
              externalVariant.servingUnit
            )
          : externalVariant.servingSize;
        if (recipeImportTarget) setRecipeUnit(externalVariant.servingUnit);
        setQuantityText(amount === undefined ? '' : String(amount));
      }
    },
    [
      externalUnitVariants,
      localVariantOptions,
      recipeImportTarget,
      recipeUnit,
      quantityText,
      quantity,
      selectedVariantId,
      selectedVariantOverride?.id,
      setAdjustedValues,
      startsBlank,
      variants,
      displayValues,
    ]
  );

  const updateQuantityText = (text: string) => {
    // While "Weighed it cooked" is on, the raw quantity is calculated.
    if (quantityLocked) return;
    // Permissive gate: operator characters are allowed at keystroke time;
    // evaluateArithmetic applies strict validation when the value is read.
    if (EXPRESSION_INPUT_REGEX.test(text)) {
      kitchenScale.markManual();
      setQuantityEdited(true);
      setQuantityText(text);
    }
  };

  const clampQuantity = () => {
    if (recipeImportTarget) return;
    // An unfinished expression (e.g. `1 +`) evaluates to undefined; leave it
    // as-is — submit stays blocked through quantity <= 0, and wiping it would
    // destroy the user's in-progress expression. Empty and valid-but-<=0
    // values still clamp to the minimum.
    if (
      hasOperator(quantityText) &&
      evaluateArithmetic(quantityText) === undefined
    ) {
      return;
    }
    if (quantity <= 0) {
      // "Empty, I type the amount": an empty field stays empty, and Add waits for an amount.
      if (startsBlank && quantityText.trim() === '') return;
      const minQuantity = displayValues.servingSize * 0.5 || 1;
      setQuantityText(String(minQuantity));
    }
  };

  const [quantityFieldFocused, setQuantityFieldFocused] = useState(false);
  const [quantityBarHeight, setQuantityBarHeight] = useState(
    QUANTITY_CHIP_BAR_HEIGHT
  );

  const confirmQuantity = () => {
    if (quantityLocked) return;
    if (hasOperator(quantityText) && quantity > 0) {
      // Extreme results may stringify as scientific notation. Keep a valid
      // expression if replacing it would change what the decimal field parses.
      if (parseDecimalInput(String(quantity)) === quantity) {
        const decimal = formatConvertedQuantity(quantity);
        const rounded = parseDecimalInput(decimal);
        // Drop fractional precision only when the whole amount stays the same.
        if (rounded > 0 && Math.trunc(rounded) === Math.trunc(quantity)) {
          const localized = formatLocalizedNumber(rounded, {
            useGrouping: false,
            maximumSignificantDigits: 21,
          });
          setQuantityText(
            parseDecimalInput(localized) === rounded ? localized : decimal
          );
        }
      }
    }
    setQuantityFieldFocused(false);
    Keyboard.dismiss();
  };

  const appendQuantityOperator = (operator: string) => {
    if (quantityLocked) return;
    kitchenScale.markManual();
    setQuantityEdited(true);
    // TextInput has no cursor-position API; the quantity field is short, so
    // append-at-end is the insertion.
    setQuantityText((text) => text + operator);
  };

  const adjustQuantity = (delta: number) => {
    if (quantityLocked) return;
    kitchenScale.markManual();
    setQuantityEdited(true);
    setQuantityText(
      String(nextQuantity(quantity, delta, displayValues.servingSize))
    );
  };

  const scaled = (value: number) => value * servings;

  const [accentColor, textPrimary] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-primary',
  ]) as [string, string];

  const buildSaveFoodPayload = useCallback(() => {
    return {
      name: adjustedValues?.name || activeItem.name,
      brand: adjustedValues?.brand ?? activeItem.brand ?? null,
      barcode: activeItem.barcode ?? null,
      provider_type: activeItem.provider_type ?? null,
      provider_external_id: activeItem.provider_external_id ?? null,
      provider_verified: activeItem.provider_verified === true,
      is_custom: activeItem.is_custom ?? true,
      serving_size: saveFoodSourceValues.servingSize,
      serving_unit: toPersistedServingUnit({
        serving_size: saveFoodSourceValues.servingSize,
        serving_unit: saveFoodSourceValues.servingUnit,
        serving_description: saveFoodSourceValues.servingDescription,
      }),
      calories: saveFoodSourceValues.calories,
      protein: saveFoodSourceValues.protein,
      carbs: saveFoodSourceValues.carbs,
      fat: saveFoodSourceValues.fat,
      dietary_fiber: saveFoodSourceValues.fiber,
      saturated_fat: saveFoodSourceValues.saturatedFat,
      sodium: saveFoodSourceValues.sodium,
      sugars: saveFoodSourceValues.sugars,
      trans_fat: saveFoodSourceValues.transFat,
      potassium: saveFoodSourceValues.potassium,
      calcium: saveFoodSourceValues.calcium,
      iron: saveFoodSourceValues.iron,
      caffeine_mg: saveFoodSourceValues.caffeineMg,
      water_ml: saveFoodSourceValues.waterMl,
      alcohol_g: saveFoodSourceValues.alcoholG,
      added_sugars: saveFoodSourceValues.addedSugars,
      cholesterol: saveFoodSourceValues.cholesterol,
      vitamin_a: saveFoodSourceValues.vitaminA,
      vitamin_c: saveFoodSourceValues.vitaminC,
      custom_nutrients: pendingVariantToPersist
        ? (baseCustomNutrients ?? undefined)
        : (selectedCustomNutrients ?? undefined),
      // Carry the provider photo through import. The server localizes remote
      // URLs into /uploads after COMMIT; dropping these here is the exact
      // hand-enumerated-payload trap called out in the food-provider-images
      // developer doc.
      images: activeItem.images ?? undefined,
      image_url: activeItem.image_url ?? null,
      image_source_url: activeItem.image_source_url ?? null,
    };
  }, [
    activeItem.barcode,
    activeItem.brand,
    activeItem.is_custom,
    activeItem.name,
    activeItem.provider_external_id,
    activeItem.provider_type,
    activeItem.provider_verified,
    activeItem.images,
    activeItem.image_url,
    activeItem.image_source_url,
    adjustedValues,
    saveFoodSourceValues,
    pendingVariantToPersist,
    baseCustomNutrients,
    selectedCustomNutrients,
  ]);

  const { saveFoodAsync, isPending: isSavePending } = useSaveFood();

  const buildFoodEntryPayload = (): CreateFoodEntryPayload => {
    const base = {
      meal_type_id: effectiveMealId!,
      // The raw quantity always comes from the same result as the cooked weight.
      quantity:
        quantityLocked && cookedResult ? cookedResult.rawQuantity : quantity,
      unit: displayValues.servingUnit,
      entry_date: selectedDate,
      entry_time: entryTime || null,
      notes: entryNotes.trim() || null,
      // Only sent when weighed cooked; the server stores NULL otherwise.
      ...(quantityLocked && cookedResult
        ? { cooked_quantity: cookedResult.cookedQuantity }
        : {}),
    };

    switch (activeItem.source) {
      case 'local':
        if (!selectedVariantId)
          throw new Error('Missing variant ID for local food');
        if (adjustedValues) {
          return {
            ...base,
            food_id: activeItem.id,
            variant_id: selectedVariantId,
            food_name: adjustedValues.name || activeItem.name,
            brand_name: adjustedValues.brand ?? activeItem.brand,
            serving_size: displayValues.servingSize,
            serving_unit: displayValues.servingUnit,
            calories: displayValues.calories,
            protein: displayValues.protein,
            carbs: displayValues.carbs,
            fat: displayValues.fat,
            dietary_fiber: displayValues.fiber,
            saturated_fat: displayValues.saturatedFat,
            sodium: displayValues.sodium,
            sugars: displayValues.sugars,
            trans_fat: displayValues.transFat,
            potassium: displayValues.potassium,
            calcium: displayValues.calcium,
            iron: displayValues.iron,
            caffeine_mg: displayValues.caffeineMg,
            water_ml: displayValues.waterMl,
            alcohol_g: displayValues.alcoholG,
            added_sugars: displayValues.addedSugars ?? null,
            cholesterol: displayValues.cholesterol,
            vitamin_a: displayValues.vitaminA,
            vitamin_c: displayValues.vitaminC,
            ...(selectedCustomNutrients !== undefined
              ? { custom_nutrients: selectedCustomNutrients }
              : {}),
          };
        }
        return {
          ...base,
          food_id: activeItem.id,
          variant_id: selectedVariantId,
        };
      case 'external':
        return base;
      case 'meal':
        // Meal entries are dispatched via useAddFoodEntryMeal, not addEntry.
        throw new Error('Meal entries must use buildFoodEntryMealPayload');
    }
  };

  const handleMealUnitChange = (nextUnit: string) => {
    if (nextUnit === mealLogUnit) return;
    const fromUnit = mealLogUnit;
    const fromTotalAmount = isMealWeightUnit(fromUnit)
      ? parsedMealBatchWeight
      : mealTemplateTotalAmount;
    const currentQty = quantity > 0 ? quantity : 1;

    if (isMealWeightUnit(nextUnit)) {
      let nextBatchWeight: number | null;
      let nextSource: 'template' | 'ingredients' | 'custom';

      if (isMealWeightUnit(fromUnit) && parsedMealBatchWeight > 0) {
        nextBatchWeight = convertMealWeight(
          parsedMealBatchWeight,
          fromUnit,
          nextUnit
        );
        nextSource = mealBatchWeightSource;
      } else if (retainedMealBatchWeight !== null) {
        if (retainedMealBatchWeight.source === 'ingredients') {
          nextBatchWeight =
            mealIngredientsWeightGrams > 0
              ? convertMealWeight(mealIngredientsWeightGrams, 'g', nextUnit)
              : null;
          nextSource = 'ingredients';
        } else {
          nextBatchWeight = convertMealWeight(
            retainedMealBatchWeight.grams,
            'g',
            nextUnit
          );
          nextSource = retainedMealBatchWeight.source;
        }
      } else {
        const resolved = resolveMealBatchWeight({
          targetUnit: nextUnit,
          templateUnit: mealTemplateUnit,
          templateTotalAmount: mealTemplateTotalAmount,
          ingredientsWeightGrams: mealIngredientsWeightGrams,
        });
        nextBatchWeight = resolved.weight;
        nextSource = resolved.source === 'none' ? 'custom' : resolved.source;
      }

      setMealBatchWeightText(
        nextBatchWeight !== null ? formatMealWeightInput(nextBatchWeight) : ''
      );
      setMealBatchWeightSource(nextSource);

      const convertedQty = convertMealPortionOnUnitSwitch({
        currentQuantity: currentQty,
        fromUnit,
        toUnit: nextUnit,
        fromTotalAmount,
        toTotalAmount: nextBatchWeight,
      });
      setQuantityEdited(true);
      setQuantityText(
        convertedQty !== null ? formatMealWeightInput(convertedQty) : ''
      );
    } else {
      if (isMealWeightUnit(fromUnit) && parsedMealBatchWeight > 0) {
        setRetainedMealBatchWeight({
          grams: convertMealWeight(parsedMealBatchWeight, fromUnit, 'g'),
          source: mealBatchWeightSource,
        });
      }
      setMealBatchWeightSource('template');
      const convertedQty = convertMealPortionOnUnitSwitch({
        currentQuantity: currentQty,
        fromUnit,
        toUnit: nextUnit,
        fromTotalAmount,
        toTotalAmount: mealTemplateTotalAmount,
      });
      setQuantityEdited(true);
      setQuantityText(
        convertedQty !== null ? formatMealWeightInput(convertedQty) : ''
      );
    }

    setMealLogUnit(nextUnit);
  };

  const buildFoodEntryMealPayload = (): FoodEntryMealCreateData => {
    if (item.source !== 'meal') {
      throw new Error('buildFoodEntryMealPayload called for non-meal item');
    }
    const mealTypeName = selectedMealType?.name ?? '';
    const foodsForPayload =
      mealCustomizedFoods && mealCustomizedFoods.length > 0
        ? mealCustomizedFoods
        : isWeightLoggingMeal &&
            parsedMealBatchWeight > 0 &&
            effectiveMealFoods &&
            effectiveMealFoods.length > 0
          ? effectiveMealFoods
          : null;
    return {
      meal_template_id: item.id,
      meal_type: mealTypeName,
      meal_type_id: effectiveMealId ?? undefined,
      entry_date: selectedDate,
      entry_time: entryTime || null,
      name: item.name,
      // The note field is shown for meals too, so it has to travel with the
      // meal payload — this builder is used instead of buildFoodEntryPayload
      // when the item is a meal.
      notes: entryNotes.trim() || null,
      quantity,
      unit: isWeightLoggingMeal ? mealLogUnit : displayValues.servingUnit,
      ...(isWeightLoggingMeal && parsedMealBatchWeight > 0
        ? { entry_total_servings: parsedMealBatchWeight }
        : {}),
      ...(foodsForPayload
        ? { foods: mealFoodsToPayload(foodsForPayload) }
        : {}),
    };
  };

  // Destination after a food/meal is saved. A basket in progress (returnDepth)
  // must return to FoodSearch to stay alive, so it wins over a named returnRoute.
  // A named returnRoute (set by a screen such as a meal-type view) pops back to
  // that screen, so the entry returns where it came from rather than the diary
  // root. Falls back to the diary root when neither is set. Read the params
  // directly — the `returnDepth` local above defaults to 1 for the picker-mode
  // flows, and using it here would turn every plain add into a one-screen pop.
  const dispatchPostSaveNavigation = (date = selectedDate) => {
    if (route.params?.returnDepth) {
      navigation.dispatch(StackActions.pop(route.params.returnDepth));
      return;
    }
    const returnDestination = route.params?.returnRoute;
    if (returnDestination) {
      const state = navigation.getState();
      if (state.routes.some((entry) => entry.name === returnDestination)) {
        // merge:true preserves the target route's existing params; a bare
        // popTo rewrites them to undefined (createParamsFromAction with no
        // params), which crashed screens that destructure route.params
        // (e.g. MealTypeDetailScreen) and App.tsx's header-options getter.
        // Merge the saved date so the returned screen shows the day the entry
        // was written to (the user may have changed it before saving).
        navigation.dispatch(
          StackActions.popTo(returnDestination, { date }, { merge: true })
        );
        return;
      }
    }
    navigation.dispatch(StackActions.popToTop());
  };

  const {
    addEntry,
    addEntryAsync,
    isPending: isAddPending,
  } = useAddFoodEntry({
    onSuccess: (entry) => {
      pendingEquivalentsRef.current = null;
      dispatchPostSaveNavigation(entry.entry_date);
    },
  });

  const {
    addMeal,
    isPending: isAddMealPending,
    invalidateCache: invalidateMealCache,
  } = useAddFoodEntryMeal({
    onSuccess: () => {
      invalidateMealCache(selectedDate);
      dispatchPostSaveNavigation();
    },
  });

  /**
   * A tag logs one of the food's saved servings on every tap, never this
   * screen's one-off changes. A unit picked here that the food does not have
   * yet is saved as a serving first, as an online food's unit is; a serving
   * edited to another unit cannot be kept, so the person picks a saved one.
   */
  const pickLocalFoodForActionTag = async (variantId: string) => {
    let tagVariantId = variantId;
    let tagUnit = displayValues.servingUnit;
    // A unit just typed is used before the list is read again.
    const saved =
      variants?.find((variant) => variant.id === variantId) ??
      (selectedVariantOverride?.id === variantId
        ? selectedVariantOverride
        : undefined);
    const isAdjusted =
      !!adjustedValues || adjustedCustomNutrients !== undefined;
    // Nutrition adjusted here without saving it for future use: each tap would
    // log the saved serving's values, not the ones shown. Custom nutrients come
    // back from the adjust screen apart from the form values.
    const adjustedAwayFrom = (variant: FoodUnitVariant) =>
      (!!adjustedValues &&
        hasFoodFormChanges(
          buildFormValuesFromVariant(variant),
          adjustedValues,
          FOOD_VARIANT_FIELDS
        )) ||
      (adjustedCustomNutrients !== undefined &&
        !nutritionMatches(
          { custom_nutrients: variant.custom_nutrients },
          { custom_nutrients: adjustedCustomNutrients }
        ));
    const isSavedServing = saved
      ? toNonEmptyString(saved.serving_unit, 'serving').trim().toLowerCase() ===
          tagUnit.trim().toLowerCase() && !adjustedAwayFrom(saved)
      : // Servings not loaded: the item's own serving, unless one was picked
        // or its nutrition was adjusted (nothing to compare it with).
        !pendingVariantToPersist && !isAdjusted;
    if (!isSavedServing) {
      if (!pendingVariantToPersist) {
        Toast.show({
          type: 'error',
          text1: t('foodEntryAdd.errors.tagNeedsSavedServing', {
            defaultValue: "Choose one of this food's servings",
          }),
          text2: t('foodEntryAdd.errors.tagNeedsSavedServingDetails', {
            defaultValue:
              'A tag logs a saved serving each time, so a serving changed here cannot be used.',
          }),
        });
        return;
      }
      const created = await createVariant(
        buildCreateFoodVariantPayload(activeItem.id, {
          ...pendingVariantToPersist,
          custom_nutrients: selectedCustomNutrients ?? null,
        })
      );
      // Left while the serving was saving: handing the pick back now would pop
      // whatever screen is on top and leave a stale pick for the next tag.
      if (!navigation.isFocused()) return;
      tagVariantId = toNonEmptyString(created.id, '');
      tagUnit = toNonEmptyString(created.serving_unit, tagUnit);
      if (!tagVariantId) {
        throw new Error('Server did not return a created variant ID');
      }
    }
    finishFoodSelection(
      buildMealIngredientDraft({
        foodId: activeItem.id,
        variantId: tagVariantId,
        quantity,
        unit: tagUnit,
        foodName: adjustedValues?.name || activeItem.name,
        brand: adjustedValues?.brand ?? activeItem.brand,
        values: displayValues,
      })
    );
  };

  const finishFoodSelection = (ingredient: MealIngredientDraft) => {
    if (recipeImportTarget) {
      setPendingRecipeImportSelection(recipeImportTarget, ingredient);
      navigation.dispatch(StackActions.pop(returnDepth));
      return;
    }
    if (isActionTagMode) {
      if (ingredient.food_id && ingredient.variant_id) {
        // The amount picked here is what one tap of the tag logs.
        setPendingActionTagSelection({
          kind: 'food',
          foodId: ingredient.food_id,
          variantId: ingredient.variant_id,
          name: ingredient.food_name ?? '',
          quantity: ingredient.quantity,
          unit: ingredient.unit,
        });
      }
      navigation.dispatch(StackActions.pop(returnDepth));
      return;
    }
    if (isContainerLinkMode) {
      if (ingredient.food_id && ingredient.variant_id) {
        setPendingContainerLinkSelection({
          kind: 'food',
          foodId: ingredient.food_id,
          variantId: ingredient.variant_id,
          foodName: ingredient.food_name ?? '',
          // The quantity picked here is what one press of the container logs,
          // so it has to travel back with the food rather than reset to 1.
          quantity: ingredient.quantity,
        });
      }
      navigation.dispatch(StackActions.pop(returnDepth));
      return;
    }
    if (isMealPlanMode && mealPlanTarget) {
      setPendingMealPlanSelection({
        ...(mealPlanTarget.assignmentIndex === undefined
          ? {}
          : { assignmentIndex: mealPlanTarget.assignmentIndex }),
        assignment: buildMealPlanFoodAssignment(
          ingredient,
          mealPlanTarget,
          hasOperator(quantityText) ? String(ingredient.quantity) : quantityText
        ),
      });
    } else {
      setPendingMealIngredientSelection({
        ingredient,
        ingredientIndex,
      });
    }
    navigation.dispatch(StackActions.pop(returnDepth));
  };

  const handleSelectionAdd = async () => {
    const operation = recipeOperation.current;
    const identity = recipeIdentity;
    const recipeSelectionCurrent = () =>
      !recipeImportTarget ||
      (!!recipeTargetOwner &&
        recipeOwnerRetained.current &&
        recipeOwnerScope === recipeTargetOwner &&
        navigation.isFocused() &&
        recipeOperation.current === operation &&
        recipeIdentityRef.current === identity);
    if (!recipeSelectionCurrent()) return;
    if (quantity <= 0) {
      Toast.show({
        type: 'error',
        text1: t('foodEntryAdd.errors.invalidAmount', {
          defaultValue: 'Invalid amount',
        }),
        text2: t('foodEntryAdd.errors.amountGreaterThanZero', {
          defaultValue: 'Amount must be greater than zero.',
        }),
      });
      return;
    }
    if (isMealPlanMode && !mealPlanTarget) {
      Toast.show({
        type: 'error',
        text1: t('foodEntryAdd.errors.failedToAddFood', {
          defaultValue: 'Failed to add food',
        }),
        text2: t('foodEntryAdd.errors.tryAgain', {
          defaultValue: 'Please try again.',
        }),
      });
      return;
    }

    switch (activeItem.source) {
      case 'local': {
        try {
          const variantId = selectedVariantId ?? activeItem.variantId;
          if (
            loggedIngredient &&
            !adjustedValues &&
            !selectedVariantOverride &&
            adjustedCustomNutrients === undefined
          ) {
            finishFoodSelection({ ...loggedIngredient, quantity });
            return;
          }
          if (!variantId && !loggedIngredient) {
            throw new Error('Missing variant ID for local food');
          }

          if (isActionTagMode && variantId) {
            await pickLocalFoodForActionTag(variantId);
            return;
          }

          if (!recipeSelectionCurrent()) return;
          const draft = buildMealIngredientDraft({
            foodId: activeItem.id || undefined,
            variantId,
            quantity,
            foodName: adjustedValues?.name || activeItem.name,
            brand: adjustedValues?.brand ?? activeItem.brand,
            values: displayValues,
          });
          // The picker can switch from a logged snapshot to a live serving
          // with the same ID. Keep the chosen serving's full nutrition.
          finishFoodSelection(
            pickerMode === 'meal-builder'
              ? {
                  ...loggedIngredient,
                  ...draft,
                  polyunsaturated_fat:
                    displayVariantNutrition.polyunsaturated_fat,
                  monounsaturated_fat:
                    displayVariantNutrition.monounsaturated_fat,
                  glycemic_index: displayVariantNutrition.glycemic_index,
                  custom_nutrients: selectedCustomNutrients ?? undefined,
                }
              : draft
          );
        } catch {
          if (!recipeSelectionCurrent()) return;
          Toast.show({
            type: 'error',
            text1: t('foodEntryAdd.errors.failedToAddFood', {
              defaultValue: 'Failed to add food',
            }),
            text2: t('foodEntryAdd.errors.tryAgain', {
              defaultValue: 'Please try again.',
            }),
          });
        }
        return;
      }
      case 'external': {
        let savedFood;
        try {
          savedFood = await saveFoodAsync(
            buildSaveFoodPayload(),
            undefined,
            recipeImportTarget ? recipeSelectionCurrent : undefined
          );
          if (!recipeSelectionCurrent()) return;
        } catch {
          return;
        }

        try {
          if (pendingVariantToPersist) {
            const createdVariant = await createVariant(
              buildCreateFoodVariantPayload(
                savedFood.id,
                pendingVariantToPersist
              )
            );
            if (!recipeSelectionCurrent()) return;
            const createdVariantValues = mergeVariantDisplayValues(
              createdVariant,
              unitVariantToDisplayValues(pendingVariantToPersist)
            );
            const createdVariantId = toNonEmptyString(createdVariant.id, '');

            if (!createdVariantId) {
              throw new Error('Server did not return a created variant ID');
            }

            await persistExternalVariants(
              savedFood,
              activeItem.externalVariants,
              recipeImportTarget ? recipeSelectionCurrent : undefined
            );

            if (!recipeSelectionCurrent()) return;
            finishFoodSelection(
              buildMealIngredientDraft({
                foodId: savedFood.id,
                variantId: createdVariantId,
                quantity,
                unit: createdVariantValues.servingUnit,
                foodName: adjustedValues?.name || activeItem.name,
                brand: adjustedValues?.brand ?? activeItem.brand,
                values: createdVariantValues,
              })
            );
            return;
          }

          if (!savedFood.default_variant?.id) {
            throw new Error(
              'Server did not return a variant ID for the saved food'
            );
          }

          await persistExternalVariants(
            savedFood,
            activeItem.externalVariants,
            recipeImportTarget ? recipeSelectionCurrent : undefined
          );
          if (!recipeSelectionCurrent()) return;

          finishFoodSelection(
            buildMealIngredientDraft({
              foodId: savedFood.id,
              variantId: savedFood.default_variant.id,
              quantity,
              unit: displayValues.servingUnit,
              foodName: adjustedValues?.name || activeItem.name,
              brand: adjustedValues?.brand ?? activeItem.brand,
              values: displayValues,
            })
          );
        } catch {
          if (!recipeSelectionCurrent()) return;
          Toast.show({
            type: 'error',
            text1: t('foodEntryAdd.errors.failedToAddFood', {
              defaultValue: 'Failed to add food',
            }),
            text2: t('foodEntryAdd.errors.tryAgain', {
              defaultValue: 'Please try again.',
            }),
          });
        }
        return;
      }
      case 'meal':
        if (isActionTagMode) {
          // The same quantity and unit a logged meal sends
          // (buildFoodEntryMealPayload), so a tag logs servings or grams of
          // the saved meal exactly as logging it by hand does.
          setPendingActionTagSelection({
            kind: 'meal',
            mealId: activeItem.id,
            name: adjustedValues?.name || activeItem.name,
            quantity,
            unit: displayValues.servingUnit,
          });
          navigation.dispatch(StackActions.pop(returnDepth));
          return;
        }
        if (isContainerLinkMode) {
          // A drink logs this much of the saved meal per press (#2898).
          setPendingContainerLinkSelection({
            kind: 'meal',
            mealId: activeItem.id,
            name: adjustedValues?.name || activeItem.name,
            quantity,
            unit: displayValues.servingUnit,
          });
          navigation.dispatch(StackActions.pop(returnDepth));
          return;
        }
        if (isMealPlanMode && mealPlanTarget) {
          setPendingMealPlanSelection({
            ...(mealPlanTarget.assignmentIndex === undefined
              ? {}
              : { assignmentIndex: mealPlanTarget.assignmentIndex }),
            assignment: buildMealPlanMealAssignment(
              {
                ...activeItem,
                name: adjustedValues?.name || activeItem.name,
                servingSize: displayValues.servingSize,
                servingUnit: displayValues.servingUnit,
                calories: displayValues.calories,
                protein: displayValues.protein,
                carbs: displayValues.carbs,
                fat: displayValues.fat,
              },
              mealPlanTarget,
              quantity,
              hasOperator(quantityText) ? String(quantity) : quantityText
            ),
          });
          navigation.dispatch(StackActions.pop(returnDepth));
          return;
        }
        if (pickerMode === 'meal-builder') {
          if (recipeImportTarget) {
            Toast.show({
              type: 'error',
              text1: t('foodEntryAdd.errors.mealsNotSupported', {
                defaultValue: 'Meals not supported here',
              }),
              text2: t('foodEntryAdd.errors.selectFoodInstead', {
                defaultValue: 'Select a food instead of another meal.',
              }),
            });
            return;
          }
          finishFoodSelection(
            buildLinkedMealIngredientDraft(
              activeItem.originalItem as Meal,
              quantity
            )
          );
          return;
        }
        Toast.show({
          type: 'error',
          text1: t('foodEntryAdd.errors.mealsNotSupported', {
            defaultValue: 'Meals not supported here',
          }),
          text2: t('foodEntryAdd.errors.selectFoodInstead', {
            defaultValue: 'Select a food instead of another meal.',
          }),
        });
        return;
    }
  };

  // A unit picked under "Convert to" does not exist on the food yet: save it
  // first, then log the entry against it, so the unit is there next time.
  const addConvertedUnitEntry = async (unit: FoodUnitVariant) => {
    // Saving a unit edits the food, which only its owner may do; anyone else
    // logs the same amount in the serving they converted from.
    const factor = shownUnitVariant
      ? convertQuantityToUnit(
          1,
          unit.serving_unit,
          shownUnitVariant.serving_unit
        )
      : undefined;
    if (
      shownUnitVariant?.id &&
      factor !== undefined &&
      !canAddFoodUnit({
        saved: true,
        ownerId: activeItem.userId,
        viewerId: profile?.id,
      })
    ) {
      const payload = buildFoodEntryPayload();
      addEntry({
        createEntryPayload: {
          ...payload,
          quantity: quantityInExistingUnit(payload.quantity, factor),
          variant_id: shownUnitVariant.id,
          unit: shownUnitVariant.serving_unit,
        },
        ...entryPhotoInput(),
      });
      return;
    }
    let created: FoodVariantDetail;
    try {
      created = await createVariant(
        buildCreateFoodVariantPayload(activeItem.id, {
          ...unit,
          custom_nutrients: selectedCustomNutrients ?? null,
        })
      );
    } catch {
      Toast.show({
        type: 'error',
        text1: t('foodEntryAdd.errors.unitNotSaved', {
          defaultValue: "Couldn't save the new unit",
        }),
        text2: t('foodEntryAdd.errors.unitNotSavedDetails', {
          defaultValue: 'Check your connection and try again.',
        }),
      });
      return;
    }
    // Keep the saved unit selected, and shown from what the server returned
    // until the variants list includes it, so a retry after a failed entry
    // reuses it instead of saving the same unit twice.
    setSelectedVariantId(created.id);
    setSelectedVariantOverride(created);
    addEntry({
      createEntryPayload: {
        ...buildFoodEntryPayload(),
        variant_id: created.id,
        unit: created.serving_unit,
      },
      ...entryPhotoInput(),
    });
  };

  const handleSaveExternalFood = async () => {
    try {
      const savedFood = await saveFoodAsync(buildSaveFoodPayload());
      const savedFoodInfo = foodItemToFoodInfo(savedFood);
      let nextVariantId = savedFoodInfo.variantId;
      let nextVariantOverride: FoodUnitVariant | null = null;

      if (pendingVariantToPersist) {
        try {
          const createdVariant = await createVariant(
            buildCreateFoodVariantPayload(savedFood.id, pendingVariantToPersist)
          );
          nextVariantId = createdVariant.id;
          nextVariantOverride = createdVariant;
        } catch {
          Toast.show({
            type: 'error',
            text1: t('foodEntryAdd.errors.savedFoodUnitFailed', {
              defaultValue: 'Saved food, but not the new unit',
            }),
            text2: t('foodEntryAdd.errors.savedFoodUnitFailedDetails', {
              defaultValue:
                'You can still add the food, then try saving that unit again.',
            }),
          });
        }
      }

      // Persist all external (Yazio) variants after initial save
      await persistExternalVariants(savedFood, activeItem.externalVariants);

      setSavedFoodOverride(savedFoodInfo);
      setSelectedVariantOverride(nextVariantOverride);
      setSelectedVariantId(nextVariantId);
      setAdjustedValues(null);
      setAdjustedCustomNutrients(undefined);
      setQuantityText(
        String(nextVariantOverride?.serving_size ?? savedFoodInfo.servingSize)
      );
    } catch {
      return;
    }
  };

  // The day's goal as the Diary shows it (adaptive, goal mode and calorie
  // cycling applied), so "% of goal" matches the Diary's numbers.
  const { data: goals, isLoading: isGoalsLoading } = useQuery({
    queryKey: goalsRangeQueryKey(selectedDate, selectedDate, true),
    queryFn: () => fetchGoalsRange(selectedDate, selectedDate, true),
    select: (range) => range[selectedDate],
    staleTime: 1000 * 60 * 5,
  });

  const goalPercent = (value: number, goalValue: number | undefined) => {
    if (!goalValue || goalValue === 0) return null;
    return Math.round((value / goalValue) * 100);
  };

  const carbsForGoal =
    showNetCarbs && displayValues.fiber !== undefined
      ? getNetCarbsValue(displayValues.carbs, displayValues.fiber)
      : displayValues.carbs;
  const calorieGoalPct = goalPercent(
    scaled(displayValues.calories),
    goals?.calories
  );
  const proteinGoalPct = goalPercent(
    scaled(displayValues.protein),
    goals?.protein
  );
  const carbsGoalPct = goalPercent(scaled(carbsForGoal), goals?.carbs);
  const fatGoalPct = goalPercent(scaled(displayValues.fat), goals?.fat);

  const mealPickerOptions = mealTypes.map((mealType) => ({
    label: getMealTypeDisplayLabel(mealType, t),
    value: mealType.id,
  }));

  const isActionPending =
    isAddPending || isAddMealPending || isSavePending || isCreateVariantPending;

  // Navigate to FoodForm in adjust-nutrition mode. Shared by the inline header
  // edit button (Android) and the native header Edit item (iOS).
  const handleAdjustNutrition = useCallback(() => {
    // Keep the variant metadata, but use the current form's nutrition for
    // both the variant selection and the separate custom-nutrient prop.
    const displayVariant: FoodUnitVariant = {
      ...selectedUnitSelection?.variant,
      ...displayVariantNutrition,
    };
    const displayUnitSelection: FoodUnitSelectionResult | undefined =
      selectedUnitSelection
        ? { kind: selectedUnitSelection.kind, variant: displayVariant }
        : undefined;
    navigation.navigate('FoodForm', {
      mode: 'adjust-entry-nutrition',
      returnTo: 'FoodEntryAdd',
      returnKey: route.key,
      foodId: isLocalFood ? activeItem.id : undefined,
      variantId: isLocalFood ? selectedVariantId : undefined,
      customNutrients: isLocalFood
        ? (selectedCustomNutrients ?? null)
        : selectedCustomNutrients,
      availableUnitVariants: displayVariant.isLoggedSnapshot
        ? [
            displayVariant,
            ...localUnitVariants.filter(
              (variant) => variant.id !== identicalLibraryServing?.id
            ),
          ]
        : selectorVariants,
      selectedUnitSelection: displayUnitSelection,
      ...(!isLocalFood && pendingEquivalentsRef.current?.length
        ? {
            initialEquivalents: pendingEquivalentsRef.current.map((eq) => ({
              ...eq,
            })),
          }
        : {}),
      initialValues: {
        name: adjustedValues?.name || activeItem.name,
        brand: adjustedValues?.brand ?? activeItem.brand ?? '',
        servingSize: String(displayValues.servingSize),
        servingUnit: displayValues.servingUnit,
        calories: String(displayValues.calories),
        protein: String(displayValues.protein),
        carbs: String(
          toDisplayCarbs(
            displayValues.carbs,
            displayValues.fiber ?? 0,
            showNetCarbs ? 'excluding_fiber' : 'total'
          )
        ),
        fat: String(displayValues.fat),
        fiber: toFormString(displayValues.fiber),
        saturatedFat: toFormString(displayValues.saturatedFat),
        polyunsaturatedFat: toFormString(displayVariant.polyunsaturated_fat),
        monounsaturatedFat: toFormString(displayVariant.monounsaturated_fat),
        sodium: toFormString(displayValues.sodium),
        sugars: toFormString(displayValues.sugars),
        transFat: toFormString(displayValues.transFat),
        potassium: toFormString(displayValues.potassium),
        calcium: toFormString(displayValues.calcium),
        iron: toFormString(displayValues.iron),
        caffeineMg: toFormString(displayValues.caffeineMg),
        waterMl: toFormString(displayValues.waterMl),
        alcoholG: toFormString(displayValues.alcoholG),
        addedSugars: toFormString(displayValues.addedSugars),
        cholesterol: toFormString(displayValues.cholesterol),
        vitaminA: toFormString(displayValues.vitaminA),
        vitaminC: toFormString(displayValues.vitaminC),
      },
    });
  }, [
    navigation,
    route.key,
    isLocalFood,
    activeItem.id,
    activeItem.name,
    activeItem.brand,
    selectedVariantId,
    selectedCustomNutrients,
    selectorVariants,
    localUnitVariants,
    identicalLibraryServing,
    selectedUnitSelection,
    adjustedValues,
    displayValues,
    displayVariantNutrition,
    showNetCarbs,
  ]);

  const showHeaderActions = activeItem.source !== 'meal' && !recipeImportTarget;
  const showSaveExternalAction = activeItem.source === 'external';

  // Favorites: persisted local foods and saved meals can be starred. External
  // (unsaved) foods must be saved to the library first (via the bookmark
  // action) before they gain a stable id to favorite.
  const canFavorite = isLocalFood || isMealItem;
  const { favoriteFoods, favoriteMeals } = useFavorites({
    enabled: isConnected && canFavorite,
  });
  const isFavorite = useMemo(
    () =>
      isMealItem
        ? favoriteMeals.some((m) => m.id === activeItem.id)
        : favoriteFoods.some((f) => f.id === activeItem.id),
    [isMealItem, favoriteMeals, favoriteFoods, activeItem.id]
  );
  const { toggleFavorite, isPending: isFavoritePending } = useToggleFavorite();
  const handleToggleFavorite = useCallback(() => {
    // originalItem is the source FoodItem/Meal, used for the optimistic insert.
    if (isMealItem) {
      toggleFavorite({
        type: 'meal',
        id: activeItem.id,
        isFavorite,
        meal: activeItem.originalItem as Meal,
      });
    } else {
      toggleFavorite({
        type: 'food',
        id: activeItem.id,
        isFavorite,
        food: activeItem.originalItem as FoodItem,
      });
    }
  }, [
    isMealItem,
    toggleFavorite,
    activeItem.id,
    activeItem.originalItem,
    isFavorite,
  ]);

  // The food name lives in the body's nutrition summary, so the header title
  // stays blank. The favorite star is accent-tinted (role:'primary') so it
  // reads as a button; edit/save stay neutral. The sticky footer "Add Food"/
  // "Add Meal" button remains this screen's main accent action.
  const header = useScreenHeader({
    topInset: 'android-only',
    nativeTitle: '',
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      disabled: isActionPending,
      identifier: 'food-entry-add-cancel',
    },
    // The star renders for any favoritable item (incl. meals, which suppress the
    // edit/save actions); edit + save only render when showHeaderActions is true.
    right:
      canFavorite || showHeaderActions
        ? [
            ...(canFavorite
              ? [
                  {
                    kind: 'icon',
                    sfSymbol: isFavorite ? 'star.fill' : 'star',
                    ionicon: isFavorite ? 'star' : 'star-outline',
                    // Accent-tinted (role:'primary') so the star reads as a
                    // tappable button rather than a neutral glyph.
                    role: 'primary',
                    // Also gated on the toggle's own mutation: onMutate flips the
                    // cache optimistically, so a second tap before the first
                    // settles sends the OPPOSITE operation. Two in-flight writes
                    // can then land out of order and leave the server in the
                    // state opposite the user's last tap.
                    // Also disabled offline: the favorites query is gated on
                    // isConnected, so a tap offline would fire a guaranteed-fail
                    // request and surface an error toast.
                    disabled:
                      isActionPending || isFavoritePending || !isConnected,
                    onPress: handleToggleFavorite,
                    accessibilityLabel: isFavorite
                      ? t('foodEntryAdd.actions.removeFavorite', {
                          defaultValue: 'Remove from favorites',
                        })
                      : t('foodEntryAdd.actions.addFavorite', {
                          defaultValue: 'Add to favorites',
                        }),
                    identifier: 'food-entry-add-favorite',
                  } as const,
                ]
              : []),
            ...(showHeaderActions
              ? [
                  {
                    kind: 'icon',
                    sfSymbol: 'pencil',
                    ionicon: 'create-outline',
                    role: 'secondary',
                    disabled: isActionPending,
                    onPress: handleAdjustNutrition,
                    accessibilityLabel: t(
                      'foodEntryAdd.actions.adjustNutrition',
                      { defaultValue: 'Adjust nutrition' }
                    ),
                    identifier: 'food-entry-add-edit',
                  } as const,
                  ...(showSaveExternalAction
                    ? [
                        {
                          kind: 'icon',
                          sfSymbol: 'bookmark',
                          ionicon: 'bookmark-outline',
                          role: 'secondary',
                          busy: isSavePending || isCreateVariantPending,
                          disabled: isActionPending,
                          onPress: () => void handleSaveExternalFood(),
                          accessibilityLabel: t(
                            'foodEntryAdd.actions.saveFood',
                            { defaultValue: 'Save Food' }
                          ),
                          identifier: 'food-entry-add-save',
                        } as const,
                      ]
                    : []),
                ]
              : []),
          ]
        : null,
  });

  const liveDailyDelta = useMemo(
    () => ({
      calories: displayValues.calories * servings,
      protein: displayValues.protein * servings,
      carbs: displayValues.carbs * servings,
      fat: displayValues.fat * servings,
      fiber: (displayValues.fiber ?? 0) * servings,
    }),
    [displayValues, servings]
  );

  const dailyTotals = !isSelectionMode && (
    <LiveDailyTotalsStrip
      date={selectedDate}
      delta={liveDailyDelta}
      showNetCarbs={showNetCarbs}
      className={scrollDailyTotals ? '-mx-4 -mt-4' : undefined}
    />
  );

  const handleSubmitEntry = () => {
    if (
      isActionPending ||
      !recipeSelectionAvailable ||
      (!isSelectionMode && !effectiveMealId) ||
      quantity <= 0 ||
      (quantityLocked && !cookedResult) ||
      mealWeightIncomplete
    ) {
      return;
    }
    if (isSelectionMode) {
      void handleSelectionAdd();
      return;
    }

    if (!effectiveMealId) return;

    if (activeItem.source === 'meal') {
      addMeal(buildFoodEntryMealPayload());
      return;
    }
    if (
      activeItem.source === 'local' &&
      selectedVariantOverride?.id === FORM_DRAFT_UNIT_ID &&
      pendingVariantToPersist &&
      !adjustedValues
    ) {
      void addConvertedUnitEntry(pendingVariantToPersist);
      return;
    }
    // Build independent payloads at submit, not from a later render.
    const equivalents = pendingEquivalentsRef.current;
    const deferredEquivalents = equivalents?.length
      ? {
          deferredEquivalentVariants: equivalents.map((eq) =>
            buildCreateFoodVariantInput({
              ...displayVariantNutrition,
              serving_size: eq.serving_size,
              serving_unit: eq.serving_unit,
              custom_nutrients:
                selectedCustomNutrients == null
                  ? undefined
                  : { ...selectedCustomNutrients },
            })
          ),
        }
      : {};
    if (activeItem.source === 'external' && pendingVariantToPersist) {
      void addEntryAsync({
        ...deferredEquivalents,
        saveFoodPayload: buildSaveFoodPayload(),
        saveThenCreateVariantPayload: buildCreateFoodVariantInput(
          pendingVariantToPersist
        ),
        ...(activeItem.externalVariants
          ? { externalVariants: activeItem.externalVariants }
          : {}),
        createEntryPayload: buildFoodEntryPayload(),
        ...entryPhotoInput(),
      }).catch(() => undefined);
      return;
    }

    const saveFoodPayload =
      activeItem.source === 'external' ? buildSaveFoodPayload() : undefined;
    addEntry({
      ...deferredEquivalents,
      saveFoodPayload,
      ...(activeItem.source === 'external'
        ? { externalVariants: activeItem.externalVariants }
        : {}),
      createEntryPayload: buildFoodEntryPayload(),
      ...entryPhotoInput(),
    });
  };
  useEffect(() => {
    scaleSubmitRef.current = handleSubmitEntry;
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      {!scrollDailyTotals && dailyTotals}

      <KeyboardAwareScrollView
        className="flex-1"
        contentContainerClassName="px-4 pt-4 pb-4 gap-4"
        keyboardShouldPersistTaps="handled"
        // The operator chip bar sits above the keyboard while the quantity
        // field is focused; clear it from the scroll bottom.
        bottomOffset={
          quantityFieldFocused && !quantityLocked ? quantityBarHeight + 16 : 0
        }
      >
        {scrollDailyTotals && dailyTotals}
        {recipeImportTarget && (
          <Text className="text-text-secondary">
            {t('recipeImport.amountRequired', {
              defaultValue:
                'Enter the whole-recipe amount in the selected unit. Volume is never automatically treated as mass.',
            })}
          </Text>
        )}
        {!recipeSelectionAvailable && (
          <Text accessibilityRole="alert" className="text-danger">
            {t('recipeImport.reopenReview', {
              defaultValue:
                'Reopen the recipe import review and choose this ingredient again.',
            })}
          </Text>
        )}
        <AllergenWarning
          allergens={activeItem.allergens}
          traces={activeItem.traces}
        />
        {!isRecipeImportSelection &&
          !isFoodSelectionMode(pickerMode) &&
          recipeOwnerScope &&
          activeItem.recipeImportScope === recipeOwnerScope &&
          isRecipeImportProviderType(activeItem.provider_type) &&
          activeItem.recipe_has_nutrition === false &&
          activeItem.recipeProviderId &&
          activeItem.provider_external_id && (
            <View className="rounded-xl border border-border-subtle p-3 gap-2">
              <Text className="text-text-secondary">
                {t('recipeImport.missingNutritionHint', {
                  defaultValue:
                    'This recipe has no declared nutrition. Calculate it from matched ingredients.',
                })}
              </Text>
              <Button
                variant="secondary"
                onPress={() =>
                  navigation.navigate('RecipeImport', {
                    providerId: activeItem.recipeProviderId!,
                    recipeSlug: activeItem.provider_external_id!,
                    scope: recipeOwnerScope,
                  })
                }
              >
                {t('recipeImport.importAsMeal', {
                  defaultValue: 'Import ingredients as a meal',
                })}
              </Button>
            </View>
          )}

        <FoodNutritionHeader
          name={adjustedValues?.name || activeItem.name}
          brand={adjustedValues?.brand ?? activeItem.brand}
          values={displayValues}
          servings={servings}
          goalPercentages={{
            calories: calorieGoalPct,
            protein: proteinGoalPct,
            carbs: carbsGoalPct,
            fat: fatGoalPct,
          }}
          goalsLoading={isGoalsLoading}
          showNetCarbs={showNetCarbs}
          provider_verified={activeItem.provider_verified}
          provider_type={activeItem.provider_type}
        />

        {route.params.barcodeLookup &&
          isGtinBarcode(
            normalizeBarcodeValue(route.params.barcodeLookup.barcode)
          ) && (
            <BarcodeSources
              context={route.params.barcodeLookup}
              disabled={isActionPending}
              onSelect={(nextItem, barcodeLookup) => {
                // A fresh route clears serving overrides and saved import identity.
                // Keep the diary/selection destination and the user's entry fields.
                navigation.replace('FoodEntryAdd', {
                  item: nextItem,
                  barcodeLookup,
                  date: selectedDate,
                  mealTypeId: effectiveMealId ?? undefined,
                  pickerMode: route.params.pickerMode,
                  returnDepth: route.params.returnDepth,
                  returnRoute: route.params.returnRoute,
                  mealPlanTarget,
                  ...(recipeImportTarget ? { recipeImportTarget } : {}),
                  entryNotes,
                  entryTime: entryTimeTouched.current ? entryTime : undefined,
                  entryPhotos: entryPhotos.length > 0 ? entryPhotos : undefined,
                  foodPhotoChoice: foodPhotoChoice ?? undefined,
                });
              }}
            />
          )}

        <View className="mt-2">
          <View className="flex-row items-center">
            <StepperInput
              value={quantityText}
              onChangeText={updateQuantityText}
              onBlur={clampQuantity}
              onDecrement={() => adjustQuantity(-1)}
              onIncrement={() => adjustQuantity(1)}
              hideSteppers={hasOperator(quantityText)}
              inputWidth={
                quantityText.length > 4 && !hasOperator(quantityText)
                  ? Math.min(112, quantityText.length * 12 + 8)
                  : undefined
              }
              inputProps={{
                editable: !quantityLocked,
                onFocus: () => setQuantityFieldFocused(true),
                onBlur: () => setQuantityFieldFocused(false),
                returnKeyType: Platform.OS === 'android' ? 'done' : undefined,
                onSubmitEditing: confirmQuantity,
              }}
            />
            {canLogMealByWeight ? (
              <BottomSheetPicker
                value={mealLogUnit}
                options={mealUnitOptions.map((unit) => ({
                  label: localizeFoodUnit(unit, t),
                  value: unit,
                }))}
                onSelect={handleMealUnitChange}
                title={t('mealWeight.selectUnit', {
                  defaultValue: 'Select Unit',
                })}
                renderTrigger={({ onPress }) => (
                  <TouchableOpacity
                    onPress={onPress}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={t('mealWeight.selectUnit', {
                      defaultValue: 'Select Unit',
                    })}
                    className="flex-1 flex-row items-center justify-between bg-raised border border-border-subtle rounded-lg px-3 py-3 ml-2 gap-2"
                  >
                    <Text className="text-text-primary text-base font-medium flex-1">
                      {localizeFoodUnit(mealLogUnit, t)}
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
            ) : variantPickerOptions.length > 1 ||
              convertibleUnits.length > 0 ||
              canAddUnit ? (
              <BottomSheetPicker
                createOption={canAddUnit ? createUnitOption : undefined}
                searchPlaceholder={
                  canAddUnit
                    ? t('foodUnit.pickOrType', {
                        defaultValue: 'Pick or type a unit',
                      })
                    : undefined
                }
                value={labelLookupId ?? variantPickerOptions[0]?.id ?? ''}
                sections={[
                  {
                    options: variantPickerOptions.map((variant) => ({
                      label: variant.label,
                      value: variant.id ?? '',
                    })),
                  },
                  ...(convertibleUnits.length > 0
                    ? [
                        {
                          title: t('foodEntryAdd.pickers.convertTo', {
                            defaultValue: 'Convert to',
                          }),
                          options: convertibleUnits.map((unit) => ({
                            label: localizeFoodUnit(unit, t),
                            value: `${CONVERT_UNIT_PREFIX}${unit}`,
                          })),
                        },
                      ]
                    : []),
                ]}
                onSelect={(value) => {
                  if (value.startsWith(NEW_UNIT_PREFIX)) {
                    setNewUnitName(value.slice(NEW_UNIT_PREFIX.length));
                  } else if (value.startsWith(CONVERT_UNIT_PREFIX)) {
                    handleConvertUnit(value.slice(CONVERT_UNIT_PREFIX.length));
                  } else {
                    handleVariantChange(value);
                  }
                }}
                title={t('foodEntryAdd.pickers.selectServing', {
                  defaultValue: 'Select Serving',
                })}
                renderTrigger={({ onPress }) => (
                  <TouchableOpacity
                    onPress={onPress}
                    accessibilityRole="button"
                    accessibilityLabel={t(
                      'foodEntryAdd.pickers.selectServing',
                      { defaultValue: 'Select Serving' }
                    )}
                    disabled={isCreateVariantPending}
                    className="flex-1 flex-row items-center justify-between bg-raised border border-border-subtle rounded-lg px-3 py-3 ml-2 gap-2"
                  >
                    <Text className="text-text-primary text-base font-medium flex-1">
                      {quantityUnitLabel}
                    </Text>
                    {isCreateVariantPending ? (
                      <ActivityIndicator size="small" color={accentColor} />
                    ) : (
                      <Icon
                        name="chevron-down"
                        size={16}
                        color={textPrimary}
                        weight="medium"
                      />
                    )}
                  </TouchableOpacity>
                )}
              />
            ) : (
              <Text className="text-text-primary text-base font-medium ml-2">
                {quantityUnitLabel}
              </Text>
            )}
          </View>
          {!quantityLocked && <KitchenScaleChip scale={kitchenScale} />}
          <View className="flex-row items-center mt-2">
            <Text className="text-text-secondary text-sm">
              {formatLocalizedNumber(servings, { maximumFractionDigits: 1 })}{' '}
              {t('foodEntryAdd.labels.serving', {
                defaultValue: 'servings',
                defaultValue_one: 'serving',
                defaultValue_other: 'servings',
                count: servings,
              })}
            </Text>
            {/* Suppress the redundant "X serving per serving" suffix when the
                unit is already 'serving' \u2014 that would just say e.g.
                "1 serving \u00b7 1 serving per serving". Keep it for ml/g/etc.
                where "X ml per serving" is meaningful info. */}
            {displayValues.servingUnit !== 'serving' &&
              !displayValues.servingDescription
                ?.toLowerCase()
                .includes('serving') && (
                <Text className="text-text-secondary text-sm">
                  {' · '}
                  {perServingLabel}{' '}
                  {t('foodEntryAdd.labels.perServing', {
                    defaultValue: 'per serving',
                  })}
                </Text>
              )}
            {/* Serving-unit meals: surface the meal's yield count as a
                substitute for the suppressed "per serving" suffix above.
                Singular meals (total_servings <= 1) don't need this \u2014 there's
                no yield context to convey. */}
            {displayValues.servingUnit === 'serving' &&
              item.source === 'meal' &&
              (item.mealTotalServings ?? 1) > 1 && (
                <Text className="text-text-secondary text-sm">
                  {' \u00b7 '}
                  {t('foodEntryAdd.labels.mealMakes', {
                    defaultValue: 'meal makes {{formattedCount}} servings',
                    defaultValue_one: 'meal makes {{formattedCount}} serving',
                    defaultValue_other:
                      'meal makes {{formattedCount}} servings',
                    count: item.mealTotalServings ?? 1,
                    formattedCount: formatLocalizedNumber(
                      item.mealTotalServings ?? 1,
                      { maximumFractionDigits: 1 }
                    ),
                  })}
                </Text>
              )}
          </View>
          {isWeightLoggingMeal && activeMealBatchWeight ? (
            <MealBatchWeightSection
              unit={mealLogUnit}
              batchWeightText={mealBatchWeightText}
              resolved={activeMealBatchWeight}
              onChangeBatchWeight={(text, source) => {
                setMealBatchWeightText(text);
                setMealBatchWeightSource(source);
                const parsed = parseDecimalInput(text);
                setRetainedMealBatchWeight(
                  Number.isFinite(parsed) && parsed > 0
                    ? {
                        grams: convertMealWeight(parsed, mealLogUnit, 'g'),
                        source,
                      }
                    : null
                );
              }}
            />
          ) : null}
          {cookedSectionShown ? (
            <CookedWeightSection
              key={`${activeItem.id}-${displayValues.servingUnit}`}
              unit={displayValues.servingUnit}
              energyUnit={energyUnit}
              previousEntry={lastCookedEntry ?? null}
              caloriesFor={(rawQuantity) =>
                displayValues.servingSize > 0
                  ? (displayValues.calories * rawQuantity) /
                    displayValues.servingSize
                  : null
              }
              onChange={handleCookedChange}
            />
          ) : null}
        </View>

        {!isSelectionMode ? (
          <>
            <View className="flex-row items-center mt-2">
              <DateSelectRow
                date={selectedDate}
                onPress={() => calendarRef.current?.present()}
              />

              {selectedDate === getTodayDate() ? (
                <TouchableOpacity
                  activeOpacity={0.7}
                  className="flex-row items-center mx-4"
                  onPress={() => setSelectedDate(addDays(getTodayDate(), -1))}
                >
                  <Text className="text-text-link text-sm font-medium mx-1.5">
                    {t('foodEntryAdd.actions.useYesterday', {
                      defaultValue: 'Use Yesterday',
                    })}
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  activeOpacity={0.7}
                  className="flex-row items-center mx-4"
                  onPress={() => setSelectedDate(getTodayDate())}
                >
                  <Text className="text-text-link text-sm font-medium mx-1.5">
                    {t('foodEntryAdd.actions.useToday', {
                      defaultValue: 'Use Today',
                    })}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <View className="flex-row items-center mt-2">
              <TouchableOpacity
                onPress={() => timeSheetRef.current?.present()}
                activeOpacity={0.7}
                className="flex-row items-center"
              >
                <Text className="text-text-secondary text-base">
                  {t('foodEntryAdd.labels.time', { defaultValue: 'Time' })}
                </Text>
                <Text className="text-text-primary text-base font-medium mx-1.5">
                  {formatTimeLabel(entryTime, preferences?.time_format) ??
                    t('foodEntryAdd.labels.none', { defaultValue: 'None' })}
                </Text>
                <Icon
                  name="chevron-down"
                  size={12}
                  color={textPrimary}
                  weight="medium"
                />
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.7}
                className="flex-row items-center mx-4"
                onPress={handleSetEntryTimeNow}
              >
                <Text className="text-text-link text-sm font-medium mx-1.5">
                  {t('foodEntryAdd.actions.now', { defaultValue: 'Now' })}
                </Text>
              </TouchableOpacity>

              {entryTime !== '' && (
                <TouchableOpacity
                  activeOpacity={0.7}
                  className="flex-row items-center"
                  onPress={() => handleSelectEntryTime('')}
                >
                  <Text className="text-text-link text-sm font-medium mx-1.5">
                    {t('foodEntryAdd.actions.clear', { defaultValue: 'Clear' })}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {selectedMealType ? (
              <View className="flex-row items-center mt-2">
                <Text className="text-text-secondary text-base">
                  {t('foodEntryAdd.labels.meal', { defaultValue: 'Meal' })}
                </Text>
                <BottomSheetPicker
                  value={effectiveMealId!}
                  options={mealPickerOptions}
                  onSelect={setSelectedMealId}
                  title={t('foodEntryAdd.pickers.selectMeal', {
                    defaultValue: 'Select Meal',
                  })}
                  renderTrigger={({ onPress }) => (
                    <TouchableOpacity
                      onPress={onPress}
                      activeOpacity={0.7}
                      className="flex-row items-center"
                    >
                      <Text className="text-text-primary text-base font-medium mx-1.5">
                        {getMealTypeDisplayLabel(selectedMealType, t)}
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
            ) : null}
          </>
        ) : null}

        {isMealItem && effectiveMealFoods && effectiveMealFoods.length > 0 ? (
          <View className="bg-surface rounded-xl p-4 shadow-sm mt-3 border border-border-subtle">
            <View className="flex-row items-center mb-3">
              <Text className="text-base font-bold text-text-secondary flex-1">
                {t('mealDetail.foodsInMeal', { defaultValue: 'Foods in Meal' })}
              </Text>
              {mealFoodsDirty && !isLinkedMealPick ? (
                <TouchableOpacity
                  onPress={() => setMealCustomizedFoods(null)}
                  className="mr-3"
                  accessibilityRole="button"
                  accessibilityLabel={t('mealDetail.resetToTemplate', {
                    defaultValue: 'Reset to template',
                  })}
                >
                  <Text className="text-accent-primary text-xs font-semibold">
                    {t('common.reset', { defaultValue: 'Reset' })}
                  </Text>
                </TouchableOpacity>
              ) : null}
              <Text className="text-xs text-text-muted font-medium">
                {t('mealDetail.items', {
                  defaultValue: '{{formattedCount}} items',
                  count: effectiveMealFoods.length,
                  formattedCount: formatLocalizedNumber(
                    effectiveMealFoods.length
                  ),
                })}
              </Text>
            </View>
            {effectiveMealFoods.map((food, index) => {
              const itemScale = ingredientScale(food);
              const calories = roundedEnergy(
                food.calories * itemScale,
                energyUnit
              );
              const protein = formatMacroForDisplay(food.protein * itemScale);
              const carbs = formatMacroForDisplay(food.carbs * itemScale);
              const fat = formatMacroForDisplay(food.fat * itemScale);
              const isLinkedMeal = food.item_type === 'meal';

              return (
                <TouchableOpacity
                  key={`${food.id ?? food.food_id ?? index}-${index}`}
                  activeOpacity={0.7}
                  onPress={() =>
                    !isLinkedMeal && setEditingMealIngredientIndex(index)
                  }
                  disabled={isLinkedMeal || isLinkedMealPick}
                  className={`flex-row items-start justify-between gap-3 py-3 ${
                    index === 0 ? '' : 'border-t border-border-subtle'
                  }`}
                  accessibilityRole="button"
                  accessibilityLabel={t('mealDetail.editIngredientQuantity', {
                    defaultValue:
                      'Edit {{name}} quantity: {{quantity}} {{unit}}',
                    name:
                      food.food_name ||
                      t('common.food', { defaultValue: 'Food' }),
                    quantity: food.quantity,
                    unit: food.unit,
                  })}
                >
                  <View className="flex-1">
                    <Text
                      className={`text-base font-semibold ${
                        isLinkedMeal
                          ? 'text-accent-primary'
                          : 'text-text-primary'
                      }`}
                      numberOfLines={1}
                    >
                      {isLinkedMeal
                        ? food.child_meal_name || food.food_name
                        : food.food_name ||
                          t('common.food', { defaultValue: 'Food' })}
                      {food.brand ? (
                        <Text className="text-text-secondary font-normal">
                          {' · '}
                          {food.brand}
                        </Text>
                      ) : null}
                    </Text>
                    <Text className="text-text-muted text-sm mt-1">
                      {protein}g{' '}
                      {t('mealDetail.protein', { defaultValue: 'protein' })} ·{' '}
                      {carbs}g{' '}
                      {t('mealDetail.carbs', { defaultValue: 'carbs' })} · {fat}
                      g {t('mealDetail.fat', { defaultValue: 'fat' })}
                    </Text>
                  </View>
                  <View className="items-end">
                    <Text className="text-text-primary text-base font-semibold">
                      {calories} {energyUnitLabel(energyUnit, t)}
                    </Text>
                    <Text className="text-text-muted text-sm mt-1">
                      {formatLocalizedNumber(food.quantity, {
                        maximumFractionDigits: 2,
                      })}{' '}
                      {food.unit}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}

            {isLinkedMealPick ? (
              <Text className="text-text-muted text-xs pt-3 border-t border-border-subtle mt-1">
                {t('foodEntryAdd.labels.linkedMealHint', {
                  defaultValue:
                    'Added as a linked meal. Changes to it update this meal.',
                })}
              </Text>
            ) : (
              <View className="items-center pt-3 border-t border-border-subtle mt-1">
                <Button
                  variant="ghost"
                  onPress={() =>
                    navigation.push('FoodSearch', {
                      pickerMode: 'meal-builder',
                    })
                  }
                  className="min-h-11 flex-row items-center gap-1.5 rounded-xl px-3 py-2"
                  accessibilityLabel={t('mealDetail.addFood', {
                    defaultValue: 'Add Food',
                  })}
                >
                  <Icon name="add" size={16} color={accentColor} />
                  <Text className="text-accent-primary text-sm font-semibold">
                    {t('mealDetail.addFood', {
                      defaultValue: 'Add Food',
                    })}
                  </Text>
                </Button>
              </View>
            )}
          </View>
        ) : null}

        <FoodNutrientBreakdown
          values={displayValues}
          servings={servings}
          showNetCarbs={showNetCarbs}
          customNutrients={selectedCustomNutrients}
        />

        {/*
          Notes sit below the nutrient breakdown on purpose: the numbers are
          what this screen is opened to check, and a long recipe above them
          would push them off-screen.
        */}
        {!isSelectionMode ? (
          <>
            {activeItem.notes ? (
              <View className="mt-3">
                <Text className="text-xs font-semibold uppercase text-text-muted mb-1">
                  {t('foodEntryAdd.labels.aboutThisFood', {
                    defaultValue: 'About this food',
                  })}
                </Text>
                <View className="rounded-lg border border-border-subtle bg-raised px-3 py-2">
                  <NoteMarkdown
                    text={activeItem.notes}
                    fontSize={14}
                    images={usableFoodImages(activeItem.images)}
                  />
                </View>
              </View>
            ) : null}

            <View className="mt-3">
              <MarkdownNotesField
                images={usableFoodImages(activeItem.images)}
                value={entryNotes}
                onCommit={setEntryNotes}
                label={t('foodEntryAdd.labels.entryNotes', {
                  defaultValue: 'Note for this entry',
                })}
                placeholder={t('foodEntryAdd.labels.entryNotesPlaceholder', {
                  defaultValue: 'Anything specific about this time you ate it',
                })}
              />
            </View>

            {activeItem.source !== 'meal' ? (
              <View className="mt-3">
                <FoodImagePicker
                  items={entryPhotos}
                  onItemsChange={setEntryPhotos}
                  label={t('foodEntryAdd.labels.photo', {
                    defaultValue: 'Photo',
                  })}
                  maxImages={MAX_ENTRY_PHOTOS}
                  disabled={isActionPending}
                />
                {canSetFoodPhoto && entryPhotos.length > 0 ? (
                  <View className="flex-row items-center justify-between mt-1.5">
                    <Text className="text-text-secondary text-base flex-1 mr-3">
                      {t('foodEntryAdd.labels.alsoFoodPhoto', {
                        defaultValue: "Also use as this food's photo",
                      })}
                    </Text>
                    <Switch
                      accessibilityLabel={t(
                        'foodEntryAdd.labels.alsoFoodPhoto',
                        { defaultValue: "Also use as this food's photo" }
                      )}
                      value={alsoFoodPhoto}
                      onValueChange={setFoodPhotoChoice}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}

        <IngredientQuantityModal
          visible={editingMealIngredientIndex !== null}
          ingredient={
            editingMealIngredientIndex !== null && effectiveMealFoods
              ? (effectiveMealFoods[editingMealIngredientIndex] ?? null)
              : null
          }
          onClose={() => setEditingMealIngredientIndex(null)}
          onSave={(newQty, updatedFood) => {
            if (editingMealIngredientIndex === null) return;
            setMealCustomizedFoods((current) => {
              const base = current ?? initialMealFoods ?? [];
              const next = [...base];
              next[editingMealIngredientIndex] = {
                ...next[editingMealIngredientIndex],
                quantity: newQty,
                ...(updatedFood ?? {}),
              };
              return next;
            });
            setEditingMealIngredientIndex(null);
          }}
          // The last ingredient stays: an empty list would log the template.
          onRemove={
            (effectiveMealFoods?.length ?? 0) > 1
              ? () => {
                  if (editingMealIngredientIndex === null) return;
                  setMealCustomizedFoods((current) => {
                    const base = current ?? initialMealFoods ?? [];
                    return base.filter(
                      (_, i) => i !== editingMealIngredientIndex
                    );
                  });
                  setEditingMealIngredientIndex(null);
                }
              : undefined
          }
        />
      </KeyboardAwareScrollView>

      <QuantityOperatorChipBar
        visible={quantityFieldFocused && !quantityLocked}
        onAppend={appendQuantityOperator}
        onConfirm={confirmQuantity}
        height={quantityBarHeight}
        onMeasure={setQuantityBarHeight}
      />

      {/* Sticky footer */}
      <FooterSaveBar
        label={
          activeItem.source === 'meal'
            ? t('foodEntryAdd.actions.addMeal', { defaultValue: 'Add Meal' })
            : t('foodEntryAdd.actions.addFood', { defaultValue: 'Add Food' })
        }
        busy={isActionPending}
        disabled={
          isActionPending ||
          !recipeSelectionAvailable ||
          (!isSelectionMode && !effectiveMealId) ||
          quantity <= 0 ||
          (quantityLocked && !cookedResult) ||
          mealWeightIncomplete
        }
        onPress={handleSubmitEntry}
      />

      <FoodUnitAmountSheet
        name={newUnitName}
        unitLabel={
          getFoodPortionUnit(newUnitReference.serving_unit) ??
          localizeFoodUnit(newUnitReference.serving_unit, t)
        }
        onSave={handleSaveNewUnit}
        onClose={() => setNewUnitName(null)}
      />
      <CalendarSheet
        ref={calendarRef}
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
      />
      <TimeSheet
        ref={timeSheetRef}
        value={entryTime}
        onSelectTime={handleSelectEntryTime}
      />
    </View>
  );
};

export default FoodEntryAddScreen;
