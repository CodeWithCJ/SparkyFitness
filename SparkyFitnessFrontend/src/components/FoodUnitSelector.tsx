import { useTranslation } from 'react-i18next';
import { useOnChange } from '@/hooks/useOnChange';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { useLastLoggedPortion } from '@/hooks/Foods/useLastLoggedPortion';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Check, Sparkles, Clock, CalendarDays, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TimeInput } from '@/components/ui/TimeInput';
import { NumericInput } from '@/components/NumericInput';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { usePreferences } from '@/contexts/PreferencesContext';
import { debug, info, warn, error } from '@/utils/logging';
import type { Food, FoodVariant } from '@/types/food';
import { useQueryClient } from '@tanstack/react-query';
import {
  foodVariantsOptions,
  useCreateFoodVariantMutation,
} from '@/hooks/Foods/useFoodVariants';
import {
  canAutoConvertToUnit,
  useUnitConversion,
} from '@/hooks/Foods/useUnitConversion';
import { useActiveAIService } from '@/hooks/AI/useAIServiceSettings';
import { useUserAiConfigAllowed } from '@/hooks/AI/useUserAiConfigAllowed';
import {
  labelledServingOf,
  CONFIDENCE_TONES,
  aiConfidenceSchema,
  shouldOfferAiConversion,
  userHourMinute,
  defaultMealTypeForTime,
  getConversionFactor,
  recipeImportInitialQuantity,
  recipeImportNutritionGaps,
  toHourMinute,
  convertMetricServingForPreference,
  isCookedWeightUnit,
  toDisplayCarbs,
  type AiConfidence,
  type ConfidenceTone,
} from '@workspace/shared';
import {
  formatQuantityServingLabel,
  formatServingLabel,
} from '@/utils/foodServing';
import {
  getAiConfidenceLabel,
  getAiEstimateLabel,
} from '@/utils/aiConfidenceLabels';

// Confidence tone classes for the saved-AI-variant indicator in the picker dropdown.
const AI_PICKER_ICON_TONE_CLASSES: Record<ConfidenceTone, string> = {
  success: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  error: 'text-rose-600 dark:text-rose-400',
};

// Filled-pill version of the same tones for the inline post-estimate badge.
const AI_ESTIMATE_BADGE_TONE_CLASSES: Record<ConfidenceTone, string> = {
  success: 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  error: 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
};

const getValidAiConfidence = (
  confidence: FoodVariant['ai_confidence']
): AiConfidence | null => {
  const result = aiConfidenceSchema.safeParse(confidence);
  return result.success ? result.data : null;
};

import { AiEstimateSection } from '@/components/FoodUnitSelector/AiEstimateSection';
import {
  CookedWeightSection,
  type CookedWeightResult,
} from '@/components/FoodUnitSelector/CookedWeightSection';
import FavoriteStarButton from '@/components/FavoriteStarButton';
import { MarkdownView } from '@/components/ui/MarkdownView';
import { MarkdownEditor } from '@/components/ui/MarkdownEditor';
import { usableFoodImages } from '@/utils/foodImages';

interface FoodUnitSelectorProps {
  food: Food;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (
    food: Food,
    quantity: number,
    unit: string,
    selectedVariant: FoodVariant,
    entryTime?: string | null,
    mealType?: string | null,
    notes?: string | null,
    cookedQuantity?: number | null
  ) => void;
  showUnitSelector?: boolean;
  initialQuantity?: number;
  initialUnit?: string;
  /** Keep a recipe's initial amount paired with its unit; require explicit incompatible amounts. */
  preserveInitialAmountUnit?: boolean;
  initialVariantId?: string;
  showTimeInput?: boolean;
  initialTime?: string;
  defaultMealTime?: string | null;
  showMealTypeSelect?: boolean;
  availableMealTypes?: Array<{
    id: string;
    name: string;
    default_time?: string | null;
  }>;
  /**
   * Offer "Weighed it cooked" for weight units (#3534). Only the diary turns
   * it on: the meal builder, meal plans and recipe imports share this dialog
   * but store no cooked weight.
   */
  showCookedWeight?: boolean;
}

const FoodUnitSelector = ({
  food,
  open,
  onOpenChange,
  onSelect,
  showUnitSelector,
  initialQuantity,
  initialUnit,
  preserveInitialAmountUnit = false,
  initialVariantId,
  showTimeInput,
  initialTime,
  defaultMealTime,
  showMealTypeSelect,
  availableMealTypes,
  showCookedWeight = false,
}: FoodUnitSelectorProps) => {
  const { t } = useTranslation();
  const {
    loggingLevel,
    energyUnit,
    convertEnergy,
    getEnergyUnitString,
    aiAssistedConversions,
    timezone,
  } = usePreferences();
  debug(loggingLevel, 'FoodUnitSelector component rendered.', { food, open });

  // AI gate re-checked each render so toggling preferences mid-dialog takes effect live.
  const userAiConfigAllowedQuery = useUserAiConfigAllowed();
  const userAiConfigAllowed = userAiConfigAllowedQuery.data === true;
  const activeAiServiceQuery = useActiveAIService(open && userAiConfigAllowed);
  const aiEstimatesAvailable =
    aiAssistedConversions === true &&
    userAiConfigAllowed &&
    !!activeAiServiceQuery.data;

  // Where the quantity starts (#3929). Editing an entry keeps its own amount.
  const { quantityMode, foodServingUnit, carbDisplayBasis } =
    useFoodLoggingPreferences();
  // A temporary (not yet saved) food has no history to read.
  const lastPortionEnabled =
    open &&
    quantityMode === 'last_used' &&
    initialQuantity === undefined &&
    !preserveInitialAmountUnit &&
    Boolean(food?.id) &&
    !food?.id?.startsWith('temp-');
  const lastPortionQuery = useLastLoggedPortion(food?.id, lastPortionEnabled);
  // Set once the person types an amount, so a late last-portion answer or a
  // variants load never replaces it.
  const quantityEdited = useRef(false);
  const [variants, setVariants] = useState<FoodVariant[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<FoodVariant | null>(
    null
  );
  const [quantity, setQuantity] = useState<number | undefined>(1);
  const recipeAmount = useRef<{
    quantity: number | undefined;
    unit: string | undefined;
  } | null>(null);
  const [entryTime, setEntryTime] = useState('');
  // The note for THIS diary entry. Separate from the food's own note, which is
  // shown read-only above and never copied into the entry.
  const [entryNotes, setEntryNotes] = useState('');
  const [mealType, setMealType] = useState('');
  const [loading, setLoading] = useState(false);
  const [cookedEnabled, setCookedEnabled] = useState(false);
  const [cookedResult, setCookedResult] = useState<CookedWeightResult | null>(
    null
  );

  // Initialization must only run on the open transition; initialTime and the
  // other inputs are snapshotted then (a minute-boundary initialTime change
  // while open must not re-trigger).
  useOnChange([open], () => {
    if (open) {
      if (initialTime !== undefined) {
        setEntryTime(initialTime || '');
      } else {
        const { hour, minute } = userHourMinute(timezone);
        setEntryTime(
          `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
        );
      }

      // The dialog is not unmounted between foods (Diary only toggles `open`
      // and never clears `selectedFood`), so a note typed for one food would
      // otherwise still be in the box when the next one is logged.
      setEntryNotes('');

      if (
        showMealTypeSelect &&
        availableMealTypes &&
        availableMealTypes.length > 0
      ) {
        const nowTime = userHourMinute(timezone);
        const matched = defaultMealTypeForTime(availableMealTypes, nowTime);
        setMealType(matched);
      }
    }
  });

  const resolvedDefaultMealTime = (() => {
    if (showMealTypeSelect && availableMealTypes) {
      return (
        availableMealTypes.find(
          (t) => t.name.toLowerCase() === mealType.toLowerCase()
        )?.default_time || null
      );
    }
    return defaultMealTime;
  })();

  const handleSetCurrentTime = () => {
    const { hour, minute } = userHourMinute(timezone);
    setEntryTime(
      `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    );
  };

  const handleSetDefaultTime = () => {
    if (resolvedDefaultMealTime) {
      setEntryTime(toHourMinute(resolvedDefaultMealTime) || '');
    }
  };

  const queryClient = useQueryClient();
  const createFoodVariantMutation = useCreateFoodVariantMutation();
  const quantityInputRef = useRef<HTMLInputElement>(null);
  // A failed reload lists the primary unit only; the unit still selected has to
  // stay in the list, or the selector shows no label for what Add submits.
  const unitOptions = useMemo(
    () =>
      selectedVariant && !variants.some((v) => v.id === selectedVariant.id)
        ? [...variants, selectedVariant]
        : variants,
    [variants, selectedVariant]
  );
  const {
    pendingUnit,
    setPendingUnit,
    pendingUnitIsCustom,
    conversionFactor,
    setConversionFactor,
    autoConversionFactor,
    conversionBaseVariant,
    conversionError,
    setConversionError,
    aiEstimateData,
    setAiEstimateData,
    isConverting,
    convertibleUnits,
    dropdownValue,
    buildConvertedVariant,
    handleUnitChange,
    cancelConversion,
    resetConversionState,
  } = useUnitConversion({
    preserveUnknownNutrition: preserveInitialAmountUnit,
    variants: unitOptions,
    selectedVariant,
    onVariantSelect: (_variantId, variant) => {
      setSelectedVariant(variant);
      // A calculated raw quantity stays valid for another variant of the same
      // unit; resetting it would no longer match the cooked weight eaten.
      const keepsCookedQuantity =
        cookedEnabled &&
        cookedResult !== null &&
        variant.serving_unit === selectedVariant?.serving_unit;
      if (!preserveInitialAmountUnit && !keepsCookedQuantity)
        setQuantity(
          quantityMode === 'blank' && initialQuantity === undefined
            ? undefined
            : variant.serving_size
        );
    },
  });
  // A new dialog or another food starts untouched. A change of preference does
  // not count, so it cannot throw away a typed amount.
  useEffect(() => {
    quantityEdited.current = false;
  }, [open, food?.id]);

  // #3745: Default raw metric mass/volume servings to oz / fl oz when user prefers imperial.
  const imperialDefaultApplied = useRef(false);
  useOnChange(
    [
      open,
      selectedVariant,
      foodServingUnit,
      convertibleUnits,
      lastPortionQuery.isPending,
      lastPortionQuery.data,
    ],
    () => {
      if (!open) {
        imperialDefaultApplied.current = false;
        return;
      }
      const hasLastPortion =
        lastPortionEnabled &&
        (lastPortionQuery.isPending || Boolean(lastPortionQuery.data));
      if (
        imperialDefaultApplied.current ||
        foodServingUnit !== 'imperial' ||
        initialUnit ||
        preserveInitialAmountUnit ||
        quantityEdited.current ||
        hasLastPortion ||
        !selectedVariant
      ) {
        return;
      }
      const baseUnit = selectedVariant.serving_unit;
      const converted = convertMetricServingForPreference(
        selectedVariant.serving_size,
        baseUnit,
        foodServingUnit
      );
      if (
        converted.unit !== baseUnit &&
        convertibleUnits.includes(converted.unit)
      ) {
        imperialDefaultApplied.current = true;
        handleUnitChange(converted.unit);
        if (quantityMode !== 'blank' && initialQuantity === undefined) {
          setQuantity(converted.quantity);
        }
      }
    }
  );

  // "Last used" (#3929): once the last logged amount arrives, start from it.
  useOnChange([lastPortionQuery.data, variants], () => {
    const last = lastPortionQuery.data;
    if (!lastPortionEnabled || quantityEdited.current) return;
    if (!last || variants.length === 0) return;
    const match =
      variants.find((v) => v.id === last.variant_id) ??
      variants.find((v) => v.serving_unit === last.unit);
    if (!match) return;
    setSelectedVariant(match);
    setQuantity(last.quantity);
  });
  const selectedAiConfidence = getValidAiConfidence(
    selectedVariant?.ai_confidence
  );

  const optionalNutrient = useCallback(
    (value: number | null | undefined) =>
      preserveInitialAmountUnit ? (value ?? undefined) : value || 0,
    [preserveInitialAmountUnit]
  );

  // Starting choice of unit. Once an amount has been typed the unit it was
  // typed in stays too, or the same number would mean another amount.
  const startWithVariant = useCallback(
    (next: FoodVariant | null, all: FoodVariant[]) => {
      setSelectedVariant((current) =>
        quantityEdited.current && current
          ? (all.find((v) => v.id === current.id) ?? current)
          : next
      );
    },
    []
  );

  // A late preference re-runs the initialization; a conversion the person is
  // typing an amount in stays.
  const resetUntouchedConversion = useCallback(() => {
    if (!quantityEdited.current) resetConversionState();
  }, [resetConversionState]);

  const loadVariantsData = useCallback(() => {
    debug(loggingLevel, 'Loading food variants for food ID:', food?.id);
    return queryClient
      .fetchQuery(foodVariantsOptions(food.id))
      .then((data) => {
        const primaryUnit: FoodVariant = {
          id: food.default_variant?.id || food.id,
          serving_size: food.default_variant?.serving_size || 100,
          serving_unit: food.default_variant?.serving_unit || 'g',
          serving_description: food.default_variant?.serving_description,
          calories: preserveInitialAmountUnit
            ? (food.default_variant?.calories ?? Number.NaN)
            : food.default_variant?.calories || 0,
          protein: preserveInitialAmountUnit
            ? (food.default_variant?.protein ?? Number.NaN)
            : food.default_variant?.protein || 0,
          carbs: preserveInitialAmountUnit
            ? (food.default_variant?.carbs ?? Number.NaN)
            : food.default_variant?.carbs || 0,
          fat: preserveInitialAmountUnit
            ? (food.default_variant?.fat ?? Number.NaN)
            : food.default_variant?.fat || 0,
          saturated_fat: optionalNutrient(food.default_variant?.saturated_fat),
          polyunsaturated_fat: optionalNutrient(
            food.default_variant?.polyunsaturated_fat
          ),
          monounsaturated_fat: optionalNutrient(
            food.default_variant?.monounsaturated_fat
          ),
          trans_fat: optionalNutrient(food.default_variant?.trans_fat),
          cholesterol: optionalNutrient(food.default_variant?.cholesterol),
          sodium: optionalNutrient(food.default_variant?.sodium),
          potassium: optionalNutrient(food.default_variant?.potassium),
          dietary_fiber: optionalNutrient(food.default_variant?.dietary_fiber),
          sugars: optionalNutrient(food.default_variant?.sugars),
          vitamin_a: optionalNutrient(food.default_variant?.vitamin_a),
          vitamin_c: optionalNutrient(food.default_variant?.vitamin_c),
          calcium: optionalNutrient(food.default_variant?.calcium),
          iron: optionalNutrient(food.default_variant?.iron),
          caffeine_mg: optionalNutrient(food.default_variant?.caffeine_mg),
          water_ml: optionalNutrient(food.default_variant?.water_ml),
          alcohol_g: optionalNutrient(food.default_variant?.alcohol_g),
          added_sugars: food.default_variant?.added_sugars ?? null,
          abv_percent: food.default_variant?.abv_percent,
          custom_nutrients: food.default_variant?.custom_nutrients,
          source: food.default_variant?.source,
          ai_confidence: food.default_variant?.ai_confidence,
        };

        let combinedVariants: FoodVariant[] = [primaryUnit];

        if (data && data.length > 0) {
          info(loggingLevel, 'Food variants loaded successfully:', data);
          const variantsFromDb = data.map((variant) => ({
            id: variant.id,
            serving_size: variant.serving_size,
            serving_unit: variant.serving_unit,
            serving_description: variant.serving_description,
            calories: preserveInitialAmountUnit
              ? variant.calories
              : variant.calories || 0,
            protein: preserveInitialAmountUnit
              ? variant.protein
              : variant.protein || 0,
            carbs: preserveInitialAmountUnit
              ? variant.carbs
              : variant.carbs || 0,
            fat: preserveInitialAmountUnit ? variant.fat : variant.fat || 0,
            saturated_fat: optionalNutrient(variant.saturated_fat),
            polyunsaturated_fat: optionalNutrient(variant.polyunsaturated_fat),
            monounsaturated_fat: optionalNutrient(variant.monounsaturated_fat),
            trans_fat: optionalNutrient(variant.trans_fat),
            cholesterol: optionalNutrient(variant.cholesterol),
            sodium: optionalNutrient(variant.sodium),
            potassium: optionalNutrient(variant.potassium),
            dietary_fiber: optionalNutrient(variant.dietary_fiber),
            sugars: optionalNutrient(variant.sugars),
            vitamin_a: optionalNutrient(variant.vitamin_a),
            vitamin_c: optionalNutrient(variant.vitamin_c),
            calcium: optionalNutrient(variant.calcium),
            iron: optionalNutrient(variant.iron),
            caffeine_mg: optionalNutrient(variant.caffeine_mg),
            water_ml: optionalNutrient(variant.water_ml),
            alcohol_g: optionalNutrient(variant.alcohol_g),
            added_sugars: variant.added_sugars ?? null,
            abv_percent: variant.abv_percent,
            custom_nutrients: variant.custom_nutrients,
            // Preserve AI provenance so the dropdown can badge AI-source variants.
            source: variant.source,
            ai_confidence: variant.ai_confidence,
          }));

          const otherVariants = variantsFromDb.filter(
            (variant) => variant.id !== primaryUnit.id
          );
          combinedVariants = [primaryUnit, ...otherVariants];
        } else {
          info(
            loggingLevel,
            'No additional variants found, using primary food unit only.'
          );
        }

        setVariants(combinedVariants);
        const firstCombinedVariant = combinedVariants[0];
        const labelledSaved =
          quantityMode === 'serving' &&
          !initialVariantId &&
          initialQuantity === undefined
            ? labelledServingOf(combinedVariants)
            : undefined;
        if (labelledSaved) {
          startWithVariant(labelledSaved, combinedVariants);
          const size = labelledSaved.serving_size;
          if (size)
            setQuantity((typed) => (quantityEdited.current ? typed : size));
        } else if (initialVariantId && firstCombinedVariant) {
          const variantToSelect = combinedVariants.find(
            (v) => v.id === initialVariantId
          );
          startWithVariant(
            variantToSelect || firstCombinedVariant,
            combinedVariants
          );
        } else if (firstCombinedVariant) {
          startWithVariant(firstCombinedVariant, combinedVariants);
        }
      })
      .catch((err: unknown) => {
        error(loggingLevel, 'Error loading variants:', err);
        const primaryUnit: FoodVariant = {
          id: food.default_variant?.id || food.id,
          serving_size: food.default_variant?.serving_size || 100,
          serving_unit: food.default_variant?.serving_unit || 'g',
          serving_description: food.default_variant?.serving_description,
          calories: preserveInitialAmountUnit
            ? (food.default_variant?.calories ?? Number.NaN)
            : food.default_variant?.calories || 0,
          protein: preserveInitialAmountUnit
            ? (food.default_variant?.protein ?? Number.NaN)
            : food.default_variant?.protein || 0,
          carbs: preserveInitialAmountUnit
            ? (food.default_variant?.carbs ?? Number.NaN)
            : food.default_variant?.carbs || 0,
          fat: preserveInitialAmountUnit
            ? (food.default_variant?.fat ?? Number.NaN)
            : food.default_variant?.fat || 0,
          saturated_fat: optionalNutrient(food.default_variant?.saturated_fat),
          polyunsaturated_fat: optionalNutrient(
            food.default_variant?.polyunsaturated_fat
          ),
          monounsaturated_fat: optionalNutrient(
            food.default_variant?.monounsaturated_fat
          ),
          trans_fat: optionalNutrient(food.default_variant?.trans_fat),
          cholesterol: optionalNutrient(food.default_variant?.cholesterol),
          sodium: optionalNutrient(food.default_variant?.sodium),
          potassium: optionalNutrient(food.default_variant?.potassium),
          dietary_fiber: optionalNutrient(food.default_variant?.dietary_fiber),
          sugars: optionalNutrient(food.default_variant?.sugars),
          vitamin_a: optionalNutrient(food.default_variant?.vitamin_a),
          vitamin_c: optionalNutrient(food.default_variant?.vitamin_c),
          calcium: optionalNutrient(food.default_variant?.calcium),
          iron: optionalNutrient(food.default_variant?.iron),
          caffeine_mg: optionalNutrient(food.default_variant?.caffeine_mg),
          water_ml: optionalNutrient(food.default_variant?.water_ml),
          alcohol_g: optionalNutrient(food.default_variant?.alcohol_g),
          added_sugars: food.default_variant?.added_sugars ?? null,
          abv_percent: food.default_variant?.abv_percent,
          custom_nutrients: food.default_variant?.custom_nutrients,
          source: food.default_variant?.source,
          ai_confidence: food.default_variant?.ai_confidence,
        };
        setVariants([primaryUnit]);
        startWithVariant(primaryUnit, [primaryUnit]);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [
    food,
    queryClient,
    initialQuantity,
    quantityMode,
    startWithVariant,
    loggingLevel,
    initialVariantId,
    preserveInitialAmountUnit,
    optionalNutrient,
  ]);

  useOnChange(
    [
      open,
      food,
      initialQuantity,
      initialUnit,
      initialVariantId,
      initialTime,
      loadVariantsData,
      loggingLevel,
      resetConversionState,
      preserveInitialAmountUnit,
      optionalNutrient,
    ],
    () => {
      if (open && food) {
        if (food.id && !food.id.startsWith('temp-')) {
          setLoading(true);
        } else {
          const primaryUnit: FoodVariant = {
            id: food.default_variant?.id || 'default',
            serving_size: food.default_variant?.serving_size || 100,
            serving_unit: food.default_variant?.serving_unit || 'g',
            serving_description: food.default_variant?.serving_description,
            calories: preserveInitialAmountUnit
              ? (food.default_variant?.calories ?? Number.NaN)
              : food.default_variant?.calories || 0,
            protein: preserveInitialAmountUnit
              ? (food.default_variant?.protein ?? Number.NaN)
              : food.default_variant?.protein || 0,
            carbs: preserveInitialAmountUnit
              ? (food.default_variant?.carbs ?? Number.NaN)
              : food.default_variant?.carbs || 0,
            fat: preserveInitialAmountUnit
              ? (food.default_variant?.fat ?? Number.NaN)
              : food.default_variant?.fat || 0,
            saturated_fat: optionalNutrient(
              food.default_variant?.saturated_fat
            ),
            polyunsaturated_fat: optionalNutrient(
              food.default_variant?.polyunsaturated_fat
            ),
            monounsaturated_fat: optionalNutrient(
              food.default_variant?.monounsaturated_fat
            ),
            trans_fat: optionalNutrient(food.default_variant?.trans_fat),
            cholesterol: optionalNutrient(food.default_variant?.cholesterol),
            sodium: optionalNutrient(food.default_variant?.sodium),
            potassium: optionalNutrient(food.default_variant?.potassium),
            dietary_fiber: optionalNutrient(
              food.default_variant?.dietary_fiber
            ),
            sugars: optionalNutrient(food.default_variant?.sugars),
            vitamin_a: optionalNutrient(food.default_variant?.vitamin_a),
            vitamin_c: optionalNutrient(food.default_variant?.vitamin_c),
            calcium: optionalNutrient(food.default_variant?.calcium),
            iron: optionalNutrient(food.default_variant?.iron),
            caffeine_mg: optionalNutrient(food.default_variant?.caffeine_mg),
            water_ml: optionalNutrient(food.default_variant?.water_ml),
            alcohol_g: optionalNutrient(food.default_variant?.alcohol_g),
            added_sugars: food.default_variant?.added_sugars ?? null,
            abv_percent: food.default_variant?.abv_percent,
            custom_nutrients: food.default_variant?.custom_nutrients,
            source: food.default_variant?.source,
            ai_confidence: food.default_variant?.ai_confidence,
          };
          const allVariants =
            food.variants && food.variants.length > 0
              ? food.variants
              : [primaryUnit];
          setVariants(allVariants);
          // "Labelled serving": a provider food keeps its 100 g reference
          // first; start from the serving the label names instead, if any.
          const labelledServing =
            quantityMode === 'serving' && !initialVariantId
              ? labelledServingOf(allVariants)
              : undefined;
          const selected =
            (initialVariantId &&
              allVariants.find((v) => v.id === initialVariantId)) ||
            labelledServing ||
            allVariants[0] ||
            null;
          startWithVariant(selected, allVariants);
          if (
            labelledServing &&
            initialQuantity === undefined &&
            labelledServing.serving_size
          ) {
            const size = labelledServing.serving_size;
            setQuantity((typed) => (quantityEdited.current ? typed : size));
            resetUntouchedConversion();
            return;
          }
        }
        const start =
          initialQuantity !== undefined
            ? initialQuantity
            : quantityMode === 'blank'
              ? undefined
              : food.default_variant?.serving_size || 1;
        // A preference arriving late re-runs this; an amount already typed stays.
        setQuantity((typed) => (quantityEdited.current ? typed : start));
        resetUntouchedConversion();
      }
    }
  );

  useEffect(() => {
    debug(loggingLevel, 'FoodUnitSelector open/food useEffect triggered.', {
      open,
      food,
      initialQuantity,
      initialUnit,
      initialVariantId,
    });
    if (open && food) {
      recipeAmount.current = null;
      if (food.id && !food.id.startsWith('temp-')) {
        void loadVariantsData();
      }
    }
  }, [
    open,
    food,
    initialQuantity,
    initialUnit,
    initialVariantId,
    initialTime,
    loadVariantsData,
    loggingLevel,
    resetConversionState,
    preserveInitialAmountUnit,
    optionalNutrient,
  ]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    debug(loggingLevel, 'Handling submit.');

    if (quantity === undefined || recipeMissingCore) return;
    if (cookedSectionShown && cookedEnabled && !cookedResult) return;
    const cookedActive = cookedSectionShown && cookedEnabled && cookedResult;
    const cookedQuantity = cookedActive ? cookedResult.cookedQuantity : null;
    // The raw quantity always comes from the same result as the cooked weight.
    const submitQuantity = cookedActive ? cookedResult.rawQuantity : quantity;

    if (isConverting) {
      const convertedVariant = buildConvertedVariant();
      if (!convertedVariant) {
        setConversionError(
          'Please enter a valid unit name and conversion factor.'
        );
        return;
      }
      setConversionError('');
      try {
        const savedVariant = await createFoodVariantMutation.mutateAsync({
          foodId: food.id,
          variant: convertedVariant,
        });
        info(loggingLevel, 'Created converted variant:', savedVariant);
        const variantWithId: FoodVariant = {
          ...convertedVariant,
          ...savedVariant,
        };
        onSelect(
          food,
          submitQuantity,
          variantWithId.serving_unit,
          variantWithId,
          entryTime || null,
          showMealTypeSelect ? mealType : null,
          entryNotes.trim() || null,
          cookedQuantity
        );
        onOpenChange(false);
        setQuantity(1);
      } catch (err) {
        error(loggingLevel, 'Error creating converted variant:', err);
        setConversionError('Failed to save the new unit. Please try again.');
      }
      return;
    }

    if (selectedVariant) {
      info(loggingLevel, 'Submitting food selection:', {
        food,
        quantity,
        unit: selectedVariant.serving_unit,
        variantId: selectedVariant.id || undefined,
      });
      onSelect(
        food,
        submitQuantity,
        selectedVariant.serving_unit,
        selectedVariant,
        entryTime || null,
        showMealTypeSelect ? mealType : null,
        entryNotes.trim() || null,
        cookedQuantity
      );
      onOpenChange(false);
      setQuantity(1);
    } else {
      warn(loggingLevel, 'Submit called with no selected variant.');
    }
  };

  // The active variant used for nutrition display
  const activeVariant = isConverting
    ? buildConvertedVariant()
    : selectedVariant;

  // Photos of the food being logged, offered to the note editor. Already
  // resolved to a usable src, which is the form written into the markdown.
  const foodImagePaths = useMemo(
    () => usableFoodImages(food?.images),
    [food?.images]
  );
  const foodImageOptions = useMemo(
    () => foodImagePaths.map((src) => ({ path: src, src })),
    [foodImagePaths]
  );

  const nutritionGaps = recipeImportNutritionGaps(
    isConverting
      ? (conversionBaseVariant ?? undefined)
      : (activeVariant ?? undefined),
    []
  );
  const recipeMissingCore =
    preserveInitialAmountUnit && nutritionGaps.missingCore;
  const nutrition = (() => {
    if (!activeVariant || quantity === undefined) return null;
    const ratio = quantity / (activeVariant.serving_size || 1);
    const amount = (key: 'calories' | 'protein' | 'carbs' | 'fat') =>
      preserveInitialAmountUnit && nutritionGaps.missingNutrients.includes(key)
        ? null
        : (activeVariant[key] || 0) * ratio;
    return {
      calories: amount('calories'),
      protein: amount('protein'),
      carbs:
        amount('carbs') === null
          ? null
          : toDisplayCarbs(
              amount('carbs'),
              (activeVariant.dietary_fiber || 0) * ratio,
              carbDisplayBasis
            ),
      fat: amount('fat'),
    };
  })();

  useEffect(() => {
    if (open && quantityInputRef.current) {
      const timeoutId = setTimeout(() => {
        if (quantityInputRef.current) {
          quantityInputRef.current.focus();
          quantityInputRef.current.select();
        }
      }, 0);
      return () => clearTimeout(timeoutId);
    }
  }, [open, loading]);

  const displayUnit = isConverting
    ? pendingUnit.trim() || '?'
    : selectedVariant?.serving_unit || '';
  // Converting to a new unit saves a variant first; the cooked weight is only
  // offered on a unit the food already has.
  const cookedSectionShown =
    showCookedWeight && !isConverting && isCookedWeightUnit(displayUnit);
  useOnChange([cookedSectionShown], () => {
    if (cookedSectionShown) return;
    setCookedEnabled(false);
    setCookedResult(null);
  });
  const handleCookedChange = useCallback(
    (enabled: boolean, result: CookedWeightResult | null) => {
      setCookedEnabled(enabled);
      setCookedResult(result);
      if (enabled && result) setQuantity(result.rawQuantity);
    },
    []
  );
  const initialAmountFactor = initialUnit
    ? getConversionFactor(displayUnit, initialUnit)
    : null;
  useEffect(() => {
    if (
      !open ||
      !preserveInitialAmountUnit ||
      loading ||
      !displayUnit ||
      displayUnit === '?'
    )
      return;
    const amount = recipeAmount.current ?? {
      quantity: initialQuantity,
      unit: initialUnit,
    };
    let converted = recipeImportInitialQuantity(
      amount.quantity,
      amount.unit,
      displayUnit
    );
    const explicitFactor = autoConversionFactor ?? conversionFactor;
    if (
      converted === undefined &&
      amount.quantity != null &&
      amount.unit &&
      isConverting &&
      conversionBaseVariant &&
      typeof explicitFactor === 'number' &&
      Number.isFinite(explicitFactor) &&
      explicitFactor > 0
    ) {
      const toBase = getConversionFactor(
        conversionBaseVariant.serving_unit,
        amount.unit
      );
      if (toBase !== null)
        converted = (amount.quantity * toBase) / explicitFactor;
    }
    setQuantity(converted);
  }, [
    open,
    preserveInitialAmountUnit,
    loading,
    initialQuantity,
    initialUnit,
    displayUnit,
    selectedVariant?.id,
    isConverting,
    conversionBaseVariant,
    conversionFactor,
    autoConversionFactor,
  ]);
  const displayServing =
    quantity === undefined
      ? ''
      : isConverting
        ? formatQuantityServingLabel(Number(quantity.toFixed(3)), {
            serving_unit: displayUnit,
          })
        : selectedVariant
          ? formatQuantityServingLabel(quantity, selectedVariant)
          : `${quantity} ${displayUnit}`.trim();

  return (
    <Dialog
      open={open && (showUnitSelector ?? true)}
      onOpenChange={onOpenChange}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span>
              {initialQuantity
                ? t('foodUnitSelector.editTitle', {
                    name: food?.name,
                    defaultValue: `Edit ${food?.name}`,
                  })
                : t('foodUnitSelector.addTitle', {
                    name: food?.name,
                    defaultValue: `Add ${food?.name} to Meal`,
                  })}
            </span>
            {/* Only persisted local/saved foods can be favorited (external
                provider search results are not saved yet, so they have no
                stable id to star). */}
            {food?.id && (food?.is_custom || food?.user_id) && (
              <FavoriteStarButton type="food" id={food.id} />
            )}
          </DialogTitle>
          <DialogDescription>
            {initialQuantity
              ? t('foodUnitSelector.editDescription', {
                  name: food?.name,
                  defaultValue: `Edit the quantity and unit for ${food?.name}.`,
                })
              : t(
                  'foodUnitSelector.addDescription',
                  'Select the quantity and unit for your food entry.'
                )}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div>{t('foodUnitSelector.loadingUnits', 'Loading units...')}</div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="quantity">
                    {t('foodUnitSelector.quantity', 'Quantity')}
                  </Label>
                  <NumericInput
                    allowExpressions
                    ref={quantityInputRef}
                    id="quantity"
                    step="any"
                    min="0.01"
                    decimals={3}
                    required
                    disabled={cookedSectionShown && cookedEnabled}
                    value={quantity}
                    onValueChange={(newQuantity) => {
                      debug(loggingLevel, 'Quantity changed:', newQuantity);
                      if (preserveInitialAmountUnit && newQuantity !== quantity)
                        recipeAmount.current = {
                          quantity: newQuantity,
                          unit: displayUnit,
                        };
                      quantityEdited.current = true;
                      setQuantity(newQuantity);
                    }}
                  />
                  {preserveInitialAmountUnit &&
                    (initialQuantity === undefined ||
                      initialAmountFactor === null) && (
                      <p
                        role="status"
                        className="text-sm text-amber-700 dark:text-amber-300"
                      >
                        {t(
                          'recipeImport.explicitUnitAmount',
                          'Enter the whole-recipe amount in {{unit}} or provide an explicit unit conversion. The source amount is not converted across incompatible units.',
                          { unit: displayUnit }
                        )}
                      </p>
                    )}
                </div>
                <div>
                  <Label htmlFor="unit">
                    {t('foodUnitSelector.unit', 'Unit')}
                  </Label>
                  <div className="flex items-center gap-2">
                    <Select
                      value={dropdownValue}
                      onValueChange={handleUnitChange}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {unitOptions.map((variant) => {
                          const aiConfidence = getValidAiConfidence(
                            variant.ai_confidence
                          );

                          return (
                            variant.id && (
                              <SelectItem key={variant.id} value={variant.id}>
                                <span className="flex items-center gap-1.5">
                                  {formatServingLabel(variant)}
                                  {variant.source === 'ai_estimate' &&
                                    aiConfidence && (
                                      <Sparkles
                                        className={`h-3 w-3 ${AI_PICKER_ICON_TONE_CLASSES[CONFIDENCE_TONES[aiConfidence]]}`}
                                        aria-label={getAiEstimateLabel(
                                          t,
                                          'foodUnitSelector',
                                          aiConfidence
                                        )}
                                      />
                                    )}
                                </span>
                              </SelectItem>
                            )
                          );
                        })}
                        {convertibleUnits.length > 0 && (
                          <>
                            <SelectSeparator />
                            {convertibleUnits.map((u) => {
                              const compatible = canAutoConvertToUnit(
                                variants,
                                selectedVariant,
                                u
                              );
                              return (
                                <SelectItem key={u} value={u}>
                                  <span className="flex items-center gap-1.5">
                                    {u}
                                    {compatible && (
                                      <Check className="h-3 w-3 text-green-500" />
                                    )}
                                  </span>
                                </SelectItem>
                              );
                            })}
                          </>
                        )}
                        <SelectSeparator />
                        <SelectItem value="__custom__">
                          {t('foodUnitSelector.customUnit', 'Custom unit...')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    {selectedVariant?.source === 'ai_estimate' &&
                      selectedAiConfidence && (
                        <Sparkles
                          className={`h-4 w-4 ${AI_PICKER_ICON_TONE_CLASSES[CONFIDENCE_TONES[selectedAiConfidence]]}`}
                          aria-label={getAiEstimateLabel(
                            t,
                            'foodUnitSelector',
                            selectedAiConfidence
                          )}
                        />
                      )}
                  </div>
                </div>
              </div>

              {cookedSectionShown && (
                <CookedWeightSection
                  key={`${food.id}-${displayUnit}`}
                  unit={displayUnit}
                  previousFoodId={food.id}
                  caloriesFor={(rawQuantity) =>
                    activeVariant
                      ? ((activeVariant.calories || 0) * rawQuantity) /
                        (activeVariant.serving_size || 1)
                      : null
                  }
                  onChange={handleCookedChange}
                />
              )}

              {showMealTypeSelect &&
                availableMealTypes &&
                availableMealTypes.length > 0 && (
                  <div className="space-y-1">
                    <Label htmlFor="mealType">
                      {t('foodUnitSelector.meal', 'Meal')}
                    </Label>
                    <Select value={mealType} onValueChange={setMealType}>
                      <SelectTrigger id="mealType" className="w-full text-sm">
                        <SelectValue
                          placeholder={t(
                            'foodUnitSelector.selectMeal',
                            'Select meal'
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {availableMealTypes.map((t) => (
                          <SelectItem key={t.id} value={t.name}>
                            {t.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

              {showTimeInput && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label id="entryTime-label">
                      {t('foodUnitSelector.timeOptional', 'Time (optional)')}
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEntryTime('')}
                        disabled={!entryTime}
                        className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-muted-foreground shadow-sm hover:bg-destructive/10 hover:text-destructive transition-colors disabled:opacity-40 disabled:pointer-events-none"
                        title={t('foodUnitSelector.clearTime', 'Clear time')}
                      >
                        <X className="h-4 w-4" />
                        {t('foodUnitSelector.clear', 'Clear')}
                      </button>
                      <button
                        type="button"
                        onClick={handleSetCurrentTime}
                        className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-foreground shadow-sm hover:bg-accent hover:text-accent-foreground transition-colors"
                        title={t(
                          'foodUnitSelector.setCurrentTime',
                          'Set to current local time'
                        )}
                      >
                        <Clock className="h-4 w-4" />
                        {t('foodUnitSelector.now', 'Now')}
                      </button>
                      {resolvedDefaultMealTime && (
                        <button
                          type="button"
                          onClick={handleSetDefaultTime}
                          className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-foreground shadow-sm hover:bg-accent hover:text-accent-foreground transition-colors"
                          title={t('foodUnitSelector.setMealDefault', {
                            time: toHourMinute(resolvedDefaultMealTime),
                            defaultValue: `Set to meal default (${toHourMinute(resolvedDefaultMealTime)})`,
                          })}
                        >
                          <CalendarDays className="h-4 w-4" />
                          {t('foodUnitSelector.default', 'Default')}
                        </button>
                      )}
                    </div>
                  </div>
                  <TimeInput
                    id="entryTime"
                    aria-labelledby="entryTime-label"
                    value={entryTime}
                    onChange={setEntryTime}
                  />
                </div>
              )}

              {/* Custom unit name input */}
              {pendingUnitIsCustom && (
                <div className="border rounded-lg p-3 space-y-3 bg-muted/50">
                  <div>
                    <Label htmlFor="customUnitName">
                      {t('foodUnitSelector.unitName', 'Unit name')}
                    </Label>
                    <Input
                      id="customUnitName"
                      type="text"
                      placeholder={t(
                        'foodUnitSelector.unitNamePlaceholder',
                        'e.g. slice, bar, scoop'
                      )}
                      value={pendingUnit}
                      onChange={(e) => {
                        if (
                          preserveInitialAmountUnit &&
                          recipeAmount.current?.unit === displayUnit
                        ) {
                          recipeAmount.current = {
                            ...recipeAmount.current,
                            unit: e.target.value.trim() || '?',
                          };
                        }
                        setPendingUnit(e.target.value);
                        setConversionError('');
                      }}
                    />
                  </div>
                  {pendingUnit.trim() && (
                    <div>
                      <Label htmlFor="conversionFactor">
                        1 {pendingUnit.trim()} ={' '}
                        <span>{conversionBaseVariant?.serving_unit}</span>
                      </Label>
                      <Input
                        id="conversionFactor"
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder={t(
                          'foodUnitSelector.numberPlaceholder',
                          'e.g. 1'
                        )}
                        value={conversionFactor}
                        onChange={(e) => {
                          const val = e.target.value;
                          setConversionFactor(val === '' ? '' : Number(val));
                          setConversionError('');
                        }}
                      />
                    </div>
                  )}
                  {conversionError && (
                    <p className="text-sm text-destructive">
                      {conversionError}
                    </p>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelConversion}
                  >
                    {t('common.cancel', 'Cancel')}
                  </Button>
                </div>
              )}

              {/* Manual factor needed for incompatible standard units */}
              {pendingUnit &&
                !pendingUnitIsCustom &&
                autoConversionFactor === null && (
                  <div className="border rounded-lg p-3 space-y-3 bg-muted/50">
                    <p className="text-sm text-muted-foreground">
                      {t('foodUnitSelector.manualConversion', {
                        defaultValue:
                          "These units can't be converted automatically — enter how many {{baseUnit}} are in 1 {{unit}}.",
                        baseUnit: conversionBaseVariant?.serving_unit,
                        unit: pendingUnit,
                      })}
                    </p>

                    {/* AI estimate path: shown only when both units are
                        standard weight/volume AND AI is configured AND
                        preference is on AND no estimate has been auto-applied
                        yet. Auto-apply mode fires onAccept immediately, so
                        after success this whole block hides — the badge below
                        the label takes over as the AI indicator. */}
                    {aiEstimatesAvailable &&
                      conversionBaseVariant?.serving_unit &&
                      shouldOfferAiConversion(
                        conversionBaseVariant.serving_unit,
                        pendingUnit
                      ) &&
                      aiEstimateData === null && (
                        <AiEstimateSection
                          food={{
                            id: food.id,
                            name: food.name,
                            brand: food.brand,
                          }}
                          fromUnit={pendingUnit}
                          toUnit={conversionBaseVariant.serving_unit}
                          knownVariants={variants.map((v) => ({
                            amount: v.serving_size,
                            unit: v.serving_unit,
                          }))}
                          mode="auto-apply"
                          onAccept={setAiEstimateData}
                          onEdit={() => setAiEstimateData(null)}
                        />
                      )}

                    <div>
                      <Label
                        htmlFor="conversionFactor"
                        className="flex items-center gap-2"
                      >
                        <span>
                          1 {pendingUnit} = ?{' '}
                          <span>{conversionBaseVariant?.serving_unit}</span>
                        </span>
                        {aiEstimateData !== null && (
                          <span
                            className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold ${AI_ESTIMATE_BADGE_TONE_CLASSES[CONFIDENCE_TONES[aiEstimateData.confidence]]}`}
                            aria-label={getAiEstimateLabel(
                              t,
                              'foodUnitSelector',
                              aiEstimateData.confidence
                            )}
                          >
                            {t('foodUnitSelector.confidenceEstimate', {
                              defaultValue: '{{confidence}} estimate',
                              confidence: getAiConfidenceLabel(
                                t,
                                'foodUnitSelector',
                                aiEstimateData.confidence
                              ),
                            })}
                          </span>
                        )}
                      </Label>
                      <Input
                        id="conversionFactor"
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder={t(
                          'foodUnitSelector.numberPlaceholder',
                          'e.g. 1'
                        )}
                        value={conversionFactor}
                        onChange={(e) => {
                          const val = e.target.value;
                          setConversionFactor(val === '' ? '' : Number(val));
                          setConversionError('');
                          // Editing the factor manually invalidates the AI
                          // provenance tag — the user is overriding the AI.
                          if (aiEstimateData !== null) {
                            setAiEstimateData(null);
                          }
                        }}
                      />
                    </div>
                    {conversionError && (
                      <p className="text-sm text-destructive">
                        {conversionError}
                      </p>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={cancelConversion}
                    >
                      {t('common.cancel', 'Cancel')}
                    </Button>
                  </div>
                )}

              {nutrition && (
                <div className="bg-muted p-3 rounded-lg">
                  <h4 className="font-medium mb-2">
                    {t('foodUnitSelector.nutritionFor', {
                      defaultValue: 'Nutrition for {{serving}}:',
                      serving: displayServing,
                    })}
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      {nutrition.calories === null
                        ? '?'
                        : Math.round(
                            convertEnergy(
                              nutrition.calories,
                              'kcal',
                              energyUnit
                            )
                          )}{' '}
                      {getEnergyUnitString(energyUnit)}
                    </div>
                    <div>
                      {t('foodUnitSelector.proteinAmount', {
                        defaultValue: '{{amount}}g protein',
                        amount:
                          nutrition.protein === null
                            ? '?'
                            : nutrition.protein.toFixed(1),
                      })}
                    </div>
                    <div>
                      {t('foodUnitSelector.carbsAmount', {
                        defaultValue: '{{amount}}g carbs',
                        amount:
                          nutrition.carbs === null
                            ? '?'
                            : nutrition.carbs.toFixed(1),
                      })}
                    </div>
                    <div>
                      {t('foodUnitSelector.fatAmount', {
                        defaultValue: '{{amount}}g fat',
                        amount:
                          nutrition.fat === null
                            ? '?'
                            : nutrition.fat.toFixed(1),
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/*
                Below the nutrition panel on purpose: the figures are what this
                dialog is opened to check, and a long note above them would push
                them off-screen.
              */}
              {food?.notes ? (
                <div className="space-y-1">
                  <Label>
                    {t('foodUnitSelector.foodNotes', 'About this food')}
                  </Label>
                  <div className="rounded-md border bg-muted/40 px-3 py-2 max-h-48 overflow-y-auto">
                    <MarkdownView images={foodImagePaths}>
                      {food.notes}
                    </MarkdownView>
                  </div>
                </div>
              ) : null}

              {/*
                Not gated on `showTimeInput`: a per-occasion note has nothing to
                do with whether the time picker is shown.
              */}
              <div className="space-y-1">
                <Label htmlFor="entryNotes">
                  {t(
                    'foodUnitSelector.entryNotes',
                    'Note for this entry (optional)'
                  )}
                </Label>
                <MarkdownEditor
                  id="entryNotes"
                  value={entryNotes}
                  onChange={setEntryNotes}
                  rows={3}
                  placeholder={t(
                    'foodUnitSelector.entryNotesPlaceholder',
                    'Anything specific about this time you ate it'
                  )}
                  imageOptions={foodImageOptions}
                />
              </div>

              <div className="flex justify-end space-x-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                >
                  {t('common.cancel', 'Cancel')}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    createFoodVariantMutation.isPending ||
                    recipeMissingCore ||
                    (cookedSectionShown && cookedEnabled && !cookedResult) ||
                    ((preserveInitialAmountUnit || quantityMode === 'blank') &&
                      (quantity === undefined ||
                        !Number.isFinite(quantity) ||
                        quantity <= 0)) ||
                    (!isConverting && !selectedVariant) ||
                    (isConverting &&
                      (!pendingUnit.trim() ||
                        (autoConversionFactor === null &&
                          (!conversionFactor || conversionFactor <= 0))))
                  }
                >
                  {createFoodVariantMutation.isPending
                    ? t('common.saving', 'Saving...')
                    : initialQuantity
                      ? t('foodUnitSelector.updateFood', 'Update Food')
                      : t('foodUnitSelector.addToMeal', 'Add to Meal')}
                </Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default FoodUnitSelector;
