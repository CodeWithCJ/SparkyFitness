import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  parseBarcode,
  toDisplayCarbs,
  toStoredTotalCarbs,
} from '@workspace/shared';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { useOnChange } from '@/hooks/useOnChange';
import { useAuth } from '@/hooks/useAuth';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { toast } from '@/hooks/use-toast';
import { useUpdateFoodEntriesSnapshotMutation } from '@/hooks/Foods/useFoods';
import type {
  FoodCreateProgress,
  ManagedFoodPortion,
} from '@/api/Foods/enhancedCustomFoodFormService';

/** The three outcomes of the "Sync Past Entries?" prompt. */
export type SyncPastEntriesChoice =
  'none' | 'nutrition' | 'nutrition-and-photos';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import {
  pickerImagesDiffer,
  splitPickerImages,
  toSavedImages,
  type PickerImage,
} from '@/utils/imagePickerItems';
import { useQueryClient } from '@tanstack/react-query';
import {
  foodVariantsOptions,
  useSaveFoodMutation,
} from '@/hooks/Foods/useFoodVariants';
import { searchBarcodeV2Options } from '@/hooks/Foods/useFoodsV2';
import { isUUID, deepClone } from '@/utils/foodSearch';
import { error } from '@/utils/logging';
import {
  createDefaultFormVariant,
  foodVariantToFormVariant,
  FormFoodVariant,
  formVariantToFoodVariant,
  sanitizeGlycemicIndexFrontend,
} from '@/utils/foodForm';
import { nutrientFields, UNSCALED_NUTRIENT_FIELDS } from '@/constants/foodForm';
import {
  getConversionFactor,
  shouldOfferAiConversion,
  convertNutrientAmount,
  buildNamedFoodPortion,
  checkFoodUnitName,
  getFoodPortionUnit,
  isCalculatedFoodPortion,
  parseNamedFoodPortion,
  type FoodPortionDefinition,
  type NutriScoreCategory,
} from '@workspace/shared';
import type { AiEstimateData } from '@/hooks/Foods/useUnitConversion';
import type {
  EquivalentUnit,
  Food,
  FoodVariant,
  FormFoodVariantWithEquivalents,
  GlycemicIndex,
  NumericFoodVariantKeys,
} from '@/types/food';

import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
interface UseCustomFoodFormProps {
  food?: Food;
  initialVariants?: FoodVariant[];
  onSave: (foodData: Food) => void;
  aiEstimatesAvailable?: boolean;
}

type GroupedFormFoodVariant = FormFoodVariantWithEquivalents;

interface FoodFormData {
  name: string;
  brand: string;
  is_quick_food: boolean;
  barcode: string;
  notes: string;
  shared_with_public: boolean;
  fruit_veg_legume_percent: number | undefined;
  nutri_score_category: NutriScoreCategory | null;
}

type VariantMeta = {
  manualUnitConversionPending: boolean;
  aiEstimatedUnit: string | null;
  autoScaleIntent: boolean;
  hasTrustedCompatibilityBase: boolean;
  managedPortion: boolean;
  initiallyProportionalPortion: boolean;
  error: string;
};

const DEFAULT_VARIANT_META: VariantMeta = {
  manualUnitConversionPending: false,
  aiEstimatedUnit: null,
  autoScaleIntent: false,
  hasTrustedCompatibilityBase: false,
  managedPortion: false,
  initiallyProportionalPortion: false,
  error: '',
};

type SwapOutcome = {
  variant: GroupedFormFoodVariant;
  metaPatch: Partial<VariantMeta>;
  originalPatch?: GroupedFormFoodVariant;
  scalingPatch?: GroupedFormFoodVariant;
} | null;

function toPositiveNumber(value: unknown): number | null {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return null;
  }

  return numericValue;
}

function buildManualConversionToast() {
  return {
    title: i18n.t(
      'hooks.useFoodForm.manualNutritionUpdate',
      'Manual Nutrition Update'
    ),
    description: i18n.t(
      'hooks.useFoodForm.canTConvertBetweenUnits',
      "Can't convert between units. Update nutrition values manually."
    ),
  } as const;
}

function canOfferAiConversionForUnits(
  fromUnits: Array<string | null | undefined>,
  toUnit: string
) {
  return fromUnits.some(
    (fromUnit) =>
      typeof fromUnit === 'string' &&
      fromUnit.length > 0 &&
      shouldOfferAiConversion(fromUnit, toUnit)
  );
}

function scaleVariantNutrition(
  variant: FormFoodVariant,
  ratio: number,
  precision: number = 4
): FormFoodVariant {
  const scaledVariant = {
    ...variant,
  };

  nutrientFields.forEach((nutrient) => {
    if (UNSCALED_NUTRIENT_FIELDS.includes(nutrient)) return;
    const raw: unknown = variant[nutrient];
    // Blank or null means unknown; Number() would turn it into 0.
    if (raw === null || raw === undefined || raw === '') return;
    const originalValue = Number(variant[nutrient]);
    if (!isNaN(originalValue)) {
      scaledVariant[nutrient] = Number(
        (originalValue * ratio).toFixed(precision)
      );
    }
  });

  if (variant.custom_nutrients) {
    const scaledCustomNutrients = { ...variant.custom_nutrients };
    Object.keys(variant.custom_nutrients).forEach((name) => {
      const originalValue = Number(variant.custom_nutrients?.[name]);
      if (!isNaN(originalValue)) {
        scaledCustomNutrients[name] = Number(
          (originalValue * ratio).toFixed(precision)
        );
      }
    });
    scaledVariant.custom_nutrients = scaledCustomNutrients;
  }

  return scaledVariant;
}

/**
 * Keep every variant consistent after the default variant was replaced from a
 * data source: re-derive each non-default variant from the new default using
 * the same unit-conversion rules the form uses for manual edits
 * (getConversionFactor + scaleVariantNutrition). Variants whose unit is not
 * compatible with the refreshed default's unit (e.g. g vs tbsp) are left
 * untouched — the form treats those as manual-conversion cases too.
 */
function rescaleVariantsFromRefreshedDefault(
  variants: FormFoodVariantWithEquivalents[],
  refreshedDefault: FormFoodVariant
): FormFoodVariantWithEquivalents[] {
  const baseSize = toPositiveNumber(refreshedDefault.serving_size);
  if (baseSize === null) return variants;
  return variants.map((variant) => {
    if (variant.is_default) return variant;
    const factor = getConversionFactor(
      String(refreshedDefault.serving_unit ?? ''),
      String(variant.serving_unit ?? '')
    );
    const size = toPositiveNumber(variant.serving_size);
    if (factor === null || size === null) return variant;
    const scaled = scaleVariantNutrition(
      refreshedDefault,
      (size / baseSize) * factor
    );
    return {
      ...variant,
      ...scaled,
      // Keep this variant's identity, serving data, and provenance intact —
      // `scaled` is derived from the refreshed default and would otherwise
      // clobber these with the default's values.
      id: variant.id,
      is_default: variant.is_default,
      equivalents: variant.equivalents,
      is_locked: variant.is_locked,
      serving_size: variant.serving_size,
      serving_unit: variant.serving_unit,
      source: variant.source,
      ai_confidence: variant.ai_confidence,
      provider_nutrients: variant.provider_nutrients,
      provider_nutrient_units: variant.provider_nutrient_units,
    };
  });
}

function buildExactVariantSnapshot(
  exactVariant: FormFoodVariant,
  currentVariant: GroupedFormFoodVariant,
  autoScaleIntent: boolean
): GroupedFormFoodVariant {
  return {
    ...deepClone(exactVariant),
    id: currentVariant.id,
    is_default: currentVariant.is_default,
    equivalents: deepClone(currentVariant.equivalents || []),
    is_locked: autoScaleIntent,
    ai_confidence: exactVariant.ai_confidence ?? null,
  };
}

function groupEquivalentVariants(
  variants: FormFoodVariant[]
): GroupedFormFoodVariant[] {
  const grouped: GroupedFormFoodVariant[] = [];

  for (const variant of variants) {
    const matchIndex = grouped.findIndex((g) => {
      // Named portions carry their own measured definition, even when their
      // nutrients happen to equal the reference (100g portions, water, etc.).
      if (
        parseNamedFoodPortion(g.serving_unit) ||
        parseNamedFoodPortion(variant.serving_unit)
      )
        return false;
      for (const field of nutrientFields) {
        if (g[field] !== variant[field]) return false;
      }
      const c1 = g.custom_nutrients || {};
      const c2 = variant.custom_nutrients || {};
      const keys1 = Object.keys(c1);
      const keys2 = Object.keys(c2);

      if (keys1.length !== keys2.length) return false;
      for (const key of keys1) {
        if (c1[key] !== c2[key]) return false;
      }
      return true;
    });
    const match = grouped[matchIndex];
    if (matchIndex !== -1) {
      match?.equivalents?.push({
        id: variant.id,
        serving_size: Number(variant.serving_size),
        serving_unit: variant.serving_unit,
      });
    } else {
      grouped.push({ ...variant, equivalents: [] });
    }
  }

  return grouped;
}

function portionReferenceSignature(
  variant: FormFoodVariant | undefined
): string {
  if (!variant) return '';
  return JSON.stringify([
    variant.serving_size,
    variant.serving_unit,
    ...nutrientFields.map((field) => variant[field]),
    variant.glycemic_index,
    Object.entries(variant.custom_nutrients ?? {}).sort(([left], [right]) =>
      left.localeCompare(right)
    ),
  ]);
}

function tryExactUnitSwap(
  currentVariant: GroupedFormFoodVariant,
  loadedVariants: (GroupedFormFoodVariant | null)[],
  index: number,
  targetUnit: string,
  autoScaleIntent: boolean,
  prevHasTrustedBase: boolean
): SwapOutcome {
  const loadedVariant = loadedVariants[index] ?? null;
  const exactSavedVariant =
    (loadedVariant && targetUnit === loadedVariant.serving_unit
      ? loadedVariant
      : null) ??
    loadedVariants.find(
      (donor, donorIndex) =>
        donorIndex !== index &&
        Boolean(donor?.id) &&
        donor?.serving_unit === targetUnit
    ) ??
    null;
  if (!exactSavedVariant) return null;

  const variant = buildExactVariantSnapshot(
    exactSavedVariant,
    currentVariant,
    autoScaleIntent
  );
  const isAi = exactSavedVariant.source === 'ai_estimate';
  return {
    variant,
    metaPatch: {
      manualUnitConversionPending: false,
      aiEstimatedUnit: isAi ? targetUnit : null,
      hasTrustedCompatibilityBase: !isAi || prevHasTrustedBase,
    },
    originalPatch: isAi ? undefined : deepClone(variant),
  };
}

function tryConversionWithTrustedBase(
  currentVariant: GroupedFormFoodVariant,
  loadedVariants: (GroupedFormFoodVariant | null)[],
  index: number,
  variantHasTrustedCompatibilityBase: boolean,
  trustedConversionBaseVariant: GroupedFormFoodVariant,
  targetUnit: string,
  autoScaleIntent: boolean
): SwapOutcome {
  const trustedOwnManualBase =
    variantHasTrustedCompatibilityBase &&
    trustedConversionBaseVariant?.source !== 'ai_estimate'
      ? trustedConversionBaseVariant
      : null;
  const trustedManualBaseCandidate =
    (trustedOwnManualBase &&
    getConversionFactor(trustedOwnManualBase.serving_unit, targetUnit) !== null
      ? trustedOwnManualBase
      : null) ??
    loadedVariants.find(
      (donor, donorIndex) =>
        donorIndex !== index &&
        Boolean(donor?.id) &&
        donor !== null &&
        donor?.source !== 'ai_estimate' &&
        getConversionFactor(donor.serving_unit, targetUnit) !== null
    ) ??
    null;
  if (!trustedManualBaseCandidate) return null;

  const baseServingSize = toPositiveNumber(
    trustedManualBaseCandidate.serving_size
  );
  const nextServingSize = toPositiveNumber(currentVariant.serving_size);
  const baseFactor = getConversionFactor(
    trustedManualBaseCandidate.serving_unit,
    targetUnit
  );
  if (
    baseServingSize === null ||
    nextServingSize === null ||
    baseFactor === null
  ) {
    return null;
  }

  const ratio = (nextServingSize * baseFactor) / baseServingSize;
  const variant = scaleVariantNutrition(
    trustedManualBaseCandidate,
    ratio
  ) as GroupedFormFoodVariant;
  variant.serving_size = currentVariant.serving_size;
  variant.serving_unit = targetUnit;
  variant.source = trustedManualBaseCandidate.source;
  variant.ai_confidence = null;
  variant.is_locked = autoScaleIntent;

  return {
    variant,
    metaPatch: {
      manualUnitConversionPending: false,
      aiEstimatedUnit: null,
      hasTrustedCompatibilityBase: true,
    },
  };
}

function evaluateAiSwapBack(
  newVariant: GroupedFormFoodVariant,
  fromUnit: string,
  savedAiUnit: string | null,
  targetUnit: string,
  autoScaleIntent: boolean,
  aiEstimatesAvailable: boolean
): {
  variant: GroupedFormFoodVariant;
  metaPatch: Partial<VariantMeta>;
  showManualToast: boolean;
} {
  const variant = { ...newVariant };
  if (savedAiUnit !== null && targetUnit === savedAiUnit) {
    variant.serving_unit = targetUnit;
    variant.is_locked = autoScaleIntent;
    return {
      variant,
      metaPatch: { manualUnitConversionPending: false },
      showManualToast: false,
    };
  }

  const canAiConvert =
    aiEstimatesAvailable &&
    canOfferAiConversionForUnits([fromUnit], targetUnit);
  variant.serving_unit = targetUnit;
  variant.is_locked = canAiConvert ? autoScaleIntent : false;
  return {
    variant,
    metaPatch: { manualUnitConversionPending: true },
    showManualToast: true,
  };
}

export function useCustomFoodForm({
  food,
  initialVariants,
  onSave,
  aiEstimatesAvailable = true,
}: UseCustomFoodFormProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { energyUnit, convertEnergy, loggingLevel, autoScaleOnlineImports } =
    usePreferences();
  const isMobile = useIsMobile();
  const platform = isMobile ? 'mobile' : 'desktop';

  const queryClient = useQueryClient();
  const { data: customNutrients } = useCustomNutrients();
  const { mutateAsync: updateFoodEntriesSnapshot } =
    useUpdateFoodEntriesSnapshotMutation();
  const { mutateAsync: saveFood } = useSaveFoodMutation();

  const [loading, setLoading] = useState(false);
  const partiallySavedFoodRef = useRef<Food | null>(null);
  const createProgressRef = useRef<FoodCreateProgress>({});
  const [initialPortionReference, setInitialPortionReference] = useState('');
  const canonicalCarbsByIdRef = useRef<
    Map<string, { carbs?: number; dietary_fiber?: number }>
  >(new Map());
  const [variantMeta, setVariantMeta] = useState<VariantMeta[]>([]);
  const [variants, setVariants] = useState<GroupedFormFoodVariant[]>([]);
  const portionReference =
    variants.find(
      (variant) =>
        variant.is_default && getFoodPortionUnit(variant.serving_unit)
    ) ?? variants.find((variant) => getFoodPortionUnit(variant.serving_unit));
  const referenceChanged =
    portionReferenceSignature(portionReference) !== initialPortionReference;
  const managedPortionRows = useMemo(
    () =>
      variants.map(
        (variant, index) =>
          !!parseNamedFoodPortion(variant.serving_unit) &&
          (variantMeta[index]?.managedPortion ||
            (referenceChanged &&
              variantMeta[index]?.initiallyProportionalPortion)) === true
      ),
    [variants, variantMeta, referenceChanged]
  );
  // Derive measured portions from the current reference, including unsaved
  // nutrition edits. Keep identity and grouping metadata on persisted rows.
  const resolvedVariants = useMemo(
    () =>
      variants.map((variant, index) => {
        const definition = parseNamedFoodPortion(variant.serving_unit);
        if (!definition || !portionReference || !managedPortionRows[index])
          return variant;
        const portion = buildNamedFoodPortion(
          {
            ...formVariantToFoodVariant(portionReference),
            serving_size: Number(portionReference.serving_size),
          },
          definition
        );
        return portion
          ? {
              ...variant,
              ...portion,
              glycemic_index: portionReference.glycemic_index,
              // A portion can also be logged/edited as multiples of its definition.
              ...(variant.serving_size !== 1
                ? scaleVariantNutrition(portion, Number(variant.serving_size))
                : {}),
              serving_size: variant.serving_size,
            }
          : variant;
      }),
    [variants, portionReference, managedPortionRows]
  );
  const [originalVariants, setOriginalVariants] = useState<
    GroupedFormFoodVariant[]
  >([]);
  const [servingSizeScalingBaseVariants, setServingSizeScalingBaseVariants] =
    useState<GroupedFormFoodVariant[]>([]);
  const [loadedVariants, setLoadedVariants] = useState<
    (GroupedFormFoodVariant | null)[]
  >([]);
  const [showSyncConfirmation, setShowSyncConfirmation] = useState(false);
  const [savedFoodResult, setSavedFoodResult] = useState<Food | null>(null);
  // Whether the save that triggered the sync prompt also replaced the food's
  // photos. Captured at save time rather than derived at render: `food` is a
  // prop and the sync dialog outlives the save that opened it.
  const [syncTouchesPhotos, setSyncTouchesPhotos] = useState(false);
  const [showBarcodeConflictConfirmation, setShowBarcodeConflictConfirmation] =
    useState(false);
  // One ordered list of saved images and staged files, so the user can drag a
  // new photo ahead of an existing one before saving.
  const [imageItems, setImageItems] = useState<PickerImage[]>([]);
  const [barcodeConflictFoodName, setBarcodeConflictFoodName] = useState('');
  // New foods start shared or private by the person's default (#2435).
  const { shareFoodsPublic, carbDisplayBasis, foodServingUnit } =
    useFoodLoggingPreferences();
  // Read through a ref so a preference that arrives late changes the sharing
  // control alone and never re-runs the form's initialization (which would
  // clear a draft the person has started).
  const shareFoodsPublicRef = useRef(shareFoodsPublic);
  const foodServingUnitRef = useRef(foodServingUnit);
  const shareTouched = useRef(false);
  const [formData, setFormData] = useState<FoodFormData>({
    name: '',
    brand: '',
    is_quick_food: false,
    shared_with_public: false,
    barcode: '',
    notes: '',
    fruit_veg_legume_percent: undefined,
    nutri_score_category: null,
  });

  // Provider nutrient values the user mapped onto this food (custom nutrient
  // name -> { provider field label, the nutrient's chosen unit }). Re-applied
  // whenever variants are rebuilt so the imported value survives — notably the
  // rebuild the effect below runs when creating a custom nutrient refetches the
  // list. Kept in a ref so recording a match doesn't retrigger that effect.
  const pendingProviderMatchesRef = useRef<
    Map<string, { label: string; unit?: string }>
  >(new Map());

  const applyProviderMatchesToVariants = useCallback(
    <T extends FormFoodVariant>(list: T[]): T[] => {
      if (pendingProviderMatchesRef.current.size === 0) return list;
      return list.map((variant) => {
        let next = variant;
        for (const [
          name,
          { label, unit },
        ] of pendingProviderMatchesRef.current) {
          const providerValue = Number(next.provider_nutrients?.[label]);
          if (!Number.isFinite(providerValue) || providerValue <= 0) continue;
          // Convert the provider amount into the nutrient's unit when both are
          // known and compatible; otherwise keep the provider's raw value.
          const providerUnit = next.provider_nutrient_units?.[label];
          const converted = convertNutrientAmount(
            providerValue,
            providerUnit,
            unit
          );
          const value =
            converted === null
              ? providerValue
              : Math.round(converted * 1e6) / 1e6;
          next = {
            ...next,
            custom_nutrients: {
              ...next.custom_nutrients,
              [name]: value,
            },
            // A concrete provider value counts as a manual edit for AI rows.
            ...(next.source === 'ai_estimate'
              ? { source: 'manual' as const, ai_confidence: null }
              : {}),
          };
        }
        return next;
      });
    },
    []
  );

  const applyVariantState = useCallback(
    (
      grouped: GroupedFormFoodVariant[],
      options: { autoScaleIntent: boolean; hasTrustedBase: boolean }
    ) => {
      const rawMatches = applyProviderMatchesToVariants(grouped);
      const nextCanonical = new Map<
        string,
        { carbs?: number; dietary_fiber?: number }
      >();
      for (const raw of rawMatches) {
        if (raw.id) {
          nextCanonical.set(raw.id, {
            carbs: raw.carbs,
            dietary_fiber: raw.dietary_fiber,
          });
        }
      }
      canonicalCarbsByIdRef.current = nextCanonical;
      const withMatches =
        carbDisplayBasis === 'excluding_fiber'
          ? rawMatches.map((v) => ({
              ...v,
              carbs: toDisplayCarbs(v.carbs, v.dietary_fiber, carbDisplayBasis),
            }))
          : rawMatches;
      const reference =
        withMatches.find(
          (variant) =>
            variant.is_default && getFoodPortionUnit(variant.serving_unit)
        ) ??
        withMatches.find((variant) => getFoodPortionUnit(variant.serving_unit));
      setInitialPortionReference(portionReferenceSignature(reference));
      const trustedSnapshot = deepClone(withMatches);
      const scalingSnapshot = deepClone(withMatches);
      setVariants(withMatches);
      setOriginalVariants(trustedSnapshot);
      setServingSizeScalingBaseVariants(scalingSnapshot);
      setLoadedVariants(deepClone(withMatches));
      setVariantMeta(
        withMatches.map((v) => ({
          ...DEFAULT_VARIANT_META,
          aiEstimatedUnit: v.source === 'ai_estimate' ? v.serving_unit : null,
          autoScaleIntent: options.autoScaleIntent,
          hasTrustedCompatibilityBase: options.hasTrustedBase,
          // Classify each row independently: identical units may have custom nutrition.
          initiallyProportionalPortion:
            !!reference &&
            isCalculatedFoodPortion(
              {
                ...formVariantToFoodVariant(reference),
                glycemic_index: sanitizeGlycemicIndexFrontend(
                  reference.glycemic_index
                ),
              },
              {
                ...formVariantToFoodVariant(v),
                glycemic_index: sanitizeGlycemicIndexFrontend(v.glycemic_index),
              }
            ),
        }))
      );
    },
    [applyProviderMatchesToVariants, carbDisplayBasis]
  );

  const initializeVariantState = useCallback(
    (
      grouped: GroupedFormFoodVariant[],
      options: { autoScaleIntent: boolean; hasTrustedBase: boolean }
    ) => {
      partiallySavedFoodRef.current = null;
      createProgressRef.current = {};
      applyVariantState(grouped, options);
    },
    [applyVariantState]
  );

  // State-only reset, safe to run while rendering.
  const resetFormState = useCallback(() => {
    setFormData({
      name: '',
      brand: '',
      is_quick_food: false,
      shared_with_public: shareFoodsPublicRef.current,
      barcode: '',
      notes: '',
      fruit_veg_legume_percent: undefined,
      nutri_score_category: null,
    });
    setImageItems([]);
    const defaultVariant = createDefaultFormVariant(
      customNutrients,
      foodServingUnitRef.current === 'imperial'
        ? { serving_size: 1, serving_unit: 'oz' }
        : {}
    );
    const grouped = groupEquivalentVariants([defaultVariant]);
    applyVariantState(grouped, {
      autoScaleIntent: false,
      hasTrustedBase: false,
    });
  }, [customNutrients, applyVariantState]);

  // The sharing default arriving (or changing) while a new food is open sets
  // only that control, unless the person has already chosen.
  useOnChange([shareFoodsPublic], () => {
    shareFoodsPublicRef.current = shareFoodsPublic;
    if (food || shareTouched.current) return;
    setFormData((prev) =>
      prev.shared_with_public === shareFoodsPublic
        ? prev
        : { ...prev, shared_with_public: shareFoodsPublic }
    );
  });

  useOnChange([foodServingUnit], () => {
    foodServingUnitRef.current = foodServingUnit;
    if (food || (initialVariants && initialVariants.length > 0)) return;
    setVariants((prev) => {
      if (prev.length !== 1) return prev;
      const v = prev[0];
      if (!v) return prev;
      const isUntouchedMetricDefault =
        v.serving_size === 100 &&
        v.serving_unit === 'g' &&
        v.calories === undefined &&
        v.protein === undefined &&
        v.carbs === undefined &&
        v.fat === undefined &&
        (!v.equivalents || v.equivalents.length === 0);
      if (foodServingUnit === 'imperial' && isUntouchedMetricDefault) {
        return [{ ...v, serving_size: 1, serving_unit: 'oz' }];
      }
      const isUntouchedImperialDefault =
        v.serving_size === 1 &&
        v.serving_unit === 'oz' &&
        v.calories === undefined &&
        v.protein === undefined &&
        v.carbs === undefined &&
        v.fat === undefined &&
        (!v.equivalents || v.equivalents.length === 0);
      if (foodServingUnit === 'metric' && isUntouchedImperialDefault) {
        return [{ ...v, serving_size: 100, serving_unit: 'g' }];
      }
      return prev;
    });
  });

  const resetForm = useCallback(() => {
    shareTouched.current = false;
    partiallySavedFoodRef.current = null;
    createProgressRef.current = {};
    resetFormState();
  }, [resetFormState]);

  const foodId = food?.id;
  const foodDefaultVariantId = food?.default_variant?.id;
  const loadExistingVariants = useCallback((): Promise<void> => {
    if (!foodId || !isUUID(foodId)) return Promise.resolve();

    return queryClient
      .fetchQuery(foodVariantsOptions(foodId))
      .then((data) => {
        let loaded: FormFoodVariant[];

        if (data && data.length > 0) {
          let defaultVariant =
            data.find((v) => v.is_default) ??
            (foodDefaultVariantId
              ? data.find((v) => v.id === foodDefaultVariantId)
              : undefined) ??
            data[0];

          if (defaultVariant) {
            defaultVariant = { ...defaultVariant, is_default: true };
            loaded = [
              foodVariantToFormVariant({
                ...defaultVariant,
                is_locked: autoScaleOnlineImports,
              }),
              ...data
                .filter((v) => v.id !== defaultVariant?.id)
                .map((v) =>
                  foodVariantToFormVariant({
                    ...v,
                    is_locked: autoScaleOnlineImports,
                  })
                ),
            ];
          } else {
            loaded = data.map((v) =>
              foodVariantToFormVariant({
                ...v,
                is_locked: autoScaleOnlineImports,
              })
            );
          }
        } else {
          loaded = [
            createDefaultFormVariant(customNutrients, {
              is_locked: autoScaleOnlineImports,
            }),
          ];
        }

        const grouped = groupEquivalentVariants(loaded);
        initializeVariantState(grouped, {
          autoScaleIntent: autoScaleOnlineImports,
          hasTrustedBase: true,
        });
      })
      .catch((err: unknown) => {
        console.error('Error loading variants:', err);
        const fallback = createDefaultFormVariant(customNutrients, {
          is_locked: autoScaleOnlineImports,
        });
        const grouped = groupEquivalentVariants([fallback]);
        initializeVariantState(grouped, {
          autoScaleIntent: autoScaleOnlineImports,
          hasTrustedBase: true,
        });
      });
  }, [
    autoScaleOnlineImports,
    customNutrients,
    foodDefaultVariantId,
    foodId,
    initializeVariantState,
    queryClient,
  ]);

  // Name, brand, barcode and notes belong to the form's identity (the food or
  // the provider result being edited), not to the nutrient list. They are
  // re-seeded only when that identity changes; a custom-nutrient refetch
  // rebuilds the variants below but keeps what the user already typed.
  const [formIdentity, setFormIdentity] = useState<
    readonly [typeof food, typeof initialVariants] | null
  >(null);

  useOnChange(
    [
      autoScaleOnlineImports,
      customNutrients,
      food,
      initialVariants,
      initializeVariantState,
      loadExistingVariants,
      resetForm,
    ],
    () => {
      const isNewForm =
        formIdentity === null ||
        formIdentity[0] !== food ||
        formIdentity[1] !== initialVariants;
      if (isNewForm) setFormIdentity([food, initialVariants]);

      if (food) {
        if (isNewForm) {
          setFormData({
            name: food.name || '',
            brand: food.brand || '',
            is_quick_food: food.is_quick_food || false,
            shared_with_public: food.shared_with_public ?? false,
            barcode: food.barcode || '',
            notes: food.notes || '',
            fruit_veg_legume_percent:
              food.fruit_veg_legume_percent ?? undefined,
            nutri_score_category: food.nutri_score_category ?? null,
          });
        }
        // A provider search result has no `images` array yet — its photo is the
        // single upstream `image_url`. Seed the picker with it so importing
        // keeps the image the user saw on the search card; the server downloads
        // remote URLs into /uploads on save (see utils/imageLocalizer.ts).
        // Precedence mirrors the server's resolveImageInput: stored array first,
        // then the full-size URL, then the thumbnail.
        const providerImage = food.image_source_url || food.image_url;
        const existingImages = toSavedImages(food.images);
        setImageItems(
          existingImages.length > 0
            ? existingImages
            : toSavedImages(providerImage ? [providerImage] : [])
        );

        if (food.variants && food.variants.length > 0) {
          const mapped = food.variants.map((v) =>
            foodVariantToFormVariant({
              ...v,
              is_locked: autoScaleOnlineImports,
              glycemic_index: sanitizeGlycemicIndexFrontend(v.glycemic_index),
            })
          );
          mapped.sort(
            (a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0)
          );

          const grouped = groupEquivalentVariants(mapped);
          applyVariantState(grouped, {
            autoScaleIntent: autoScaleOnlineImports,
            hasTrustedBase: true,
          });
        }
      } else if (initialVariants && initialVariants.length > 0) {
        if (isNewForm) {
          setFormData({
            name: '',
            brand: '',
            is_quick_food: false,
            shared_with_public: shareFoodsPublicRef.current,
            barcode: '',
            notes: '',
            fruit_veg_legume_percent: undefined,
            nutri_score_category: null,
          });
        }
        const mapped = initialVariants.map((variant) =>
          foodVariantToFormVariant({
            ...variant,
            is_locked: autoScaleOnlineImports,
          })
        );
        mapped.sort((a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0));

        const grouped = groupEquivalentVariants(mapped);
        applyVariantState(grouped, {
          autoScaleIntent: autoScaleOnlineImports,
          hasTrustedBase: true,
        });
      } else {
        resetFormState();
      }
    }
  );

  useEffect(() => {
    partiallySavedFoodRef.current = null;
    createProgressRef.current = {};
    if (food && !(food.variants && food.variants.length > 0)) {
      void loadExistingVariants();
    }
  }, [
    autoScaleOnlineImports,
    customNutrients,
    food,
    initialVariants,
    initializeVariantState,
    loadExistingVariants,
    resetForm,
  ]);

  const addVariant = () => {
    const newVariant = createDefaultFormVariant(customNutrients, {
      serving_size: 1,
      is_default: false,
      is_locked: false,
    });
    const groupedVariant = { ...newVariant, equivalents: [] };
    const clone = deepClone(groupedVariant);

    setVariants((prev) => [...prev, groupedVariant]);
    setOriginalVariants((prev) => [...prev, clone]);
    setServingSizeScalingBaseVariants((prev) => [...prev, deepClone(clone)]);
    setLoadedVariants((prev) => [...prev, null]);
    setVariantMeta((prev) => [...prev, { ...DEFAULT_VARIANT_META }]);
  };

  // Every unit the food has, saved or not; a new name cannot repeat one.
  const foodUnits = variants.flatMap((variant) => [
    variant.serving_unit,
    ...(variant.equivalents?.map((equivalent) => equivalent.serving_unit) ??
      []),
  ]);

  const addNamedPortion = (definition: FoodPortionDefinition): boolean => {
    if (!portionReference) return false;
    if (!checkFoodUnitName(definition.name, foodUnits).ok) return false;
    const portion = buildNamedFoodPortion(
      {
        ...formVariantToFoodVariant(portionReference),
        serving_size: Number(portionReference.serving_size),
      },
      definition
    );
    if (!portion) return false;
    const next: GroupedFormFoodVariant = {
      ...portion,
      glycemic_index: portionReference.glycemic_index,
      allergens: portionReference.allergens,
      traces: portionReference.traces,
      is_default: false,
      is_locked: false,
      equivalents: [],
    };
    setVariants((previous) => [...previous, next]);
    setOriginalVariants((previous) => [...previous, deepClone(next)]);
    setServingSizeScalingBaseVariants((previous) => [
      ...previous,
      deepClone(next),
    ]);
    setLoadedVariants((previous) => [...previous, null]);
    setVariantMeta((previous) => [
      ...previous,
      { ...DEFAULT_VARIANT_META, managedPortion: true },
    ]);
    return true;
  };

  /**
   * A typed unit with no known size: it is added as a new row of its own
   * (like mobile) with its nutrients left empty to type in, and the row the
   * name was typed into keeps its unit and nutrients.
   */
  const applyTypedUnit = (index: number, name: string) => {
    const current = resolvedVariants[index];
    if (!current) return;
    if (!checkFoodUnitName(name, foodUnits).ok) return;
    const blank: GroupedFormFoodVariant = {
      ...createDefaultFormVariant(customNutrients, {
        serving_size: 1,
        serving_unit: name,
        is_default: false,
      }),
      id: undefined,
      allergens: current.allergens,
      traces: current.traces,
      equivalents: [],
    };
    setVariants((previous) => [...previous, blank]);
    setOriginalVariants((previous) => [...previous, deepClone(blank)]);
    setServingSizeScalingBaseVariants((previous) => [
      ...previous,
      deepClone(blank),
    ]);
    setLoadedVariants((previous) => [...previous, null]);
    setVariantMeta((previous) => [...previous, { ...DEFAULT_VARIANT_META }]);
    toast({
      title: t('customFoodForm.unitAdded', 'Added "{{name}}" as a new unit', {
        name,
      }),
      description: t(
        'customFoodForm.unitAddedHint',
        'It is a new row below. Type its nutrients for 1 of it, then save the food to keep it.'
      ),
    });
  };

  const duplicateVariant = (index: number) => {
    const src = variants[index];
    const sourceOriginalVariant = originalVariants[index];
    const sourceServingSizeScalingBaseVariant =
      servingSizeScalingBaseVariants[index];
    const sourceMeta = variantMeta[index] ?? DEFAULT_VARIANT_META;
    const sourceRequiresManualConversion =
      sourceMeta.manualUnitConversionPending;
    const sourceAutoScaleIntent = sourceMeta.autoScaleIntent;

    if (!src) {
      error(
        loggingLevel,
        'Could not find variant to duplicate at index:',
        index
      );
      return;
    }

    const newVariant: FormFoodVariant & { equivalents: EquivalentUnit[] } = {
      ...src,
      id: undefined,
      is_default: false,
      is_locked: sourceAutoScaleIntent && !sourceRequiresManualConversion,
      equivalents: deepClone(src.equivalents || []),
    };

    const originalClone = deepClone(
      sourceRequiresManualConversion ? sourceOriginalVariant || src : newVariant
    );
    const scalingClone = deepClone(
      sourceServingSizeScalingBaseVariant || newVariant
    );

    setVariants((prev) => [...prev, newVariant]);
    setOriginalVariants((prev) => [...prev, originalClone]);
    setServingSizeScalingBaseVariants((prev) => [...prev, scalingClone]);
    setLoadedVariants((prev) => [...prev, null]);
    setVariantMeta((prev) => [
      ...prev,
      {
        ...DEFAULT_VARIANT_META,
        manualUnitConversionPending: sourceRequiresManualConversion,
        aiEstimatedUnit: src.source === 'ai_estimate' ? src.serving_unit : null,
        autoScaleIntent: sourceAutoScaleIntent,
        hasTrustedCompatibilityBase: sourceMeta.hasTrustedCompatibilityBase,
        managedPortion: sourceMeta.managedPortion,
        initiallyProportionalPortion: sourceMeta.initiallyProportionalPortion,
        error: '',
      },
    ]);
  };

  const removeVariant = (index: number) => {
    if (index === 0) {
      toast({
        title: t(
          'hooks.useFoodForm.cannotRemoveDefaultUnit',
          'Cannot remove default unit'
        ),
        description: t(
          'hooks.useFoodForm.theDefaultUnitRepresentsThe',
          "The default unit represents the food's primary serving and cannot be removed."
        ),
        variant: 'destructive',
      });
      return;
    }
    setVariants((prev) => prev.filter((_, i) => i !== index));
    setOriginalVariants((prev) => prev.filter((_, i) => i !== index));
    setServingSizeScalingBaseVariants((prev) =>
      prev.filter((_, i) => i !== index)
    );
    setLoadedVariants((prev) => prev.filter((_, i) => i !== index));
    setVariantMeta((prev) => prev.filter((_, i) => i !== index));
  };

  const updateVariant = (
    index: number,
    field: keyof FormFoodVariant | string,
    value:
      | string
      | number
      | boolean
      | undefined
      | GlycemicIndex
      | EquivalentUnit[]
      | string[]
  ) => {
    const updatedVariants = [...resolvedVariants];
    const updatedOriginalVariants = [...originalVariants];
    const updatedServingSizeScalingBaseVariants = [
      ...servingSizeScalingBaseVariants,
    ];
    const currentVariant = updatedVariants[index];

    if (!currentVariant) {
      error(loggingLevel, 'Could not find variant to update at index:', index);
      return;
    }

    const prevMeta = variantMeta[index] ?? DEFAULT_VARIANT_META;
    const metaPatch: Partial<VariantMeta> = {};
    const readMeta = <K extends keyof VariantMeta>(key: K): VariantMeta[K] =>
      metaPatch[key] !== undefined
        ? (metaPatch[key] as VariantMeta[K])
        : prevMeta[key];

    const isCustomNutrient = customNutrients?.some((n) => n.name === field);
    const isNutrientField =
      nutrientFields.includes(field as NumericFoodVariantKeys) ||
      isCustomNutrient;

    if (isNutrientField || field === 'glycemic_index') {
      metaPatch.initiallyProportionalPortion = false;
    }

    let newVariant: FormFoodVariant & { equivalents?: EquivalentUnit[] };

    if (isCustomNutrient) {
      newVariant = {
        ...currentVariant,
        custom_nutrients: {
          ...currentVariant.custom_nutrients,
          [field]: value === '' || value === undefined ? '' : Number(value),
        },
      };
    } else if (isNutrientField) {
      newVariant = {
        ...currentVariant,
        [field as keyof FormFoodVariant]:
          value === '' || value === undefined ? '' : Number(value),
      };
    } else {
      newVariant = {
        ...currentVariant,
      };
      (newVariant as Record<string, unknown>)[field] = value;
    }

    // Manual nutrient edits drop the AI tag (serving_size edits don't — they're scaling, not overriding).
    if (
      (isCustomNutrient || isNutrientField) &&
      currentVariant.source === 'ai_estimate'
    ) {
      newVariant.source = 'manual';
      newVariant.ai_confidence = null;
      metaPatch.aiEstimatedUnit = null;
      metaPatch.hasTrustedCompatibilityBase = true;
      updatedOriginalVariants[index] = deepClone(newVariant);
      updatedServingSizeScalingBaseVariants[index] = deepClone(newVariant);
    }

    if (field === 'serving_size') {
      const num = Number(value);
      metaPatch.error =
        isNaN(num) || num <= 0 ? 'Serving size must be a positive number.' : '';
    }

    if (field === 'calories' && value !== '' && typeof value === 'number') {
      newVariant.calories = convertEnergy(value, energyUnit, 'kcal');
    }

    if (field === 'is_locked') {
      const nextLocked = Boolean(value);
      metaPatch.autoScaleIntent = nextLocked;
      newVariant.is_locked = nextLocked;

      if (nextLocked) {
        metaPatch.manualUnitConversionPending = false;
        if (toPositiveNumber(newVariant.serving_size) !== null) {
          updatedServingSizeScalingBaseVariants[index] = deepClone(newVariant);
          if (newVariant.source !== 'ai_estimate') {
            updatedOriginalVariants[index] = deepClone(newVariant);
          }
          setOriginalVariants(updatedOriginalVariants);
          setServingSizeScalingBaseVariants(
            updatedServingSizeScalingBaseVariants
          );
        }
      }
    }

    if (field === 'serving_unit') {
      const oldUnit = currentVariant.serving_unit;
      const newUnit = String(value);
      const loadedVariant = loadedVariants[index] ?? null;
      const trustedConversionBaseVariant =
        updatedOriginalVariants[index] ?? loadedVariant ?? currentVariant;
      const trustedBaseUnit =
        trustedConversionBaseVariant?.serving_unit ?? oldUnit;
      const manualConversionPendingForVariant = readMeta(
        'manualUnitConversionPending'
      );
      const autoScaleIntentForVariant = readMeta('autoScaleIntent');

      const exactSwap = tryExactUnitSwap(
        currentVariant,
        loadedVariants,
        index,
        newUnit,
        autoScaleIntentForVariant,
        readMeta('hasTrustedCompatibilityBase')
      );
      if (exactSwap) {
        newVariant = exactSwap.variant;
        Object.assign(metaPatch, exactSwap.metaPatch);
        updatedServingSizeScalingBaseVariants[index] = deepClone(newVariant);
        if (exactSwap.originalPatch) {
          updatedOriginalVariants[index] = exactSwap.originalPatch;
        }

        const replacedVariant = newVariant;
        setVariants(
          updatedVariants.map((variant, i) =>
            i === index ? replacedVariant : variant
          )
        );
        setOriginalVariants(updatedOriginalVariants);
        setServingSizeScalingBaseVariants(
          updatedServingSizeScalingBaseVariants
        );
        setVariantMeta((prev) =>
          prev.map((m, i) => (i === index ? { ...m, ...metaPatch } : m))
        );
        return;
      }

      const trustedSwap = tryConversionWithTrustedBase(
        currentVariant,
        loadedVariants,
        index,
        readMeta('hasTrustedCompatibilityBase'),
        trustedConversionBaseVariant,
        newUnit,
        autoScaleIntentForVariant
      );
      if (trustedSwap) {
        newVariant = trustedSwap.variant;
        Object.assign(metaPatch, trustedSwap.metaPatch);
      } else if (currentVariant.source === 'ai_estimate') {
        // AI-tagged rows: swap back to the original AI unit clears pending; any other unit re-prompts via the AI flow.
        const aiSwap = evaluateAiSwapBack(
          newVariant,
          currentVariant.serving_unit,
          readMeta('aiEstimatedUnit'),
          newUnit,
          autoScaleIntentForVariant,
          aiEstimatesAvailable
        );
        newVariant = aiSwap.variant;
        Object.assign(metaPatch, aiSwap.metaPatch);
        if (aiSwap.showManualToast) {
          toast(buildManualConversionToast());
        }
        const swappedVariant = newVariant;
        setVariants(
          updatedVariants.map((variant, i) =>
            i === index ? swappedVariant : variant
          )
        );
        setVariantMeta((prev) =>
          prev.map((m, i) => (i === index ? { ...m, ...metaPatch } : m))
        );
        return;
      } else if (!readMeta('hasTrustedCompatibilityBase')) {
        newVariant.serving_unit = newUnit;
        metaPatch.manualUnitConversionPending = false;
        newVariant.is_locked = autoScaleIntentForVariant;
      } else if (loadedVariant && newUnit === loadedVariant.serving_unit) {
        for (const nutrient of nutrientFields) {
          newVariant[nutrient] = loadedVariant[nutrient];
        }
        newVariant.custom_nutrients = deepClone(loadedVariant.custom_nutrients);
        metaPatch.manualUnitConversionPending = false;
        newVariant.is_locked = autoScaleIntentForVariant;
      } else {
        const directFactor = getConversionFactor(oldUnit, newUnit);
        const trustedBaseFactor = getConversionFactor(trustedBaseUnit, newUnit);

        if (
          manualConversionPendingForVariant &&
          trustedBaseFactor !== null &&
          trustedConversionBaseVariant
        ) {
          const baseServingSize = toPositiveNumber(
            trustedConversionBaseVariant.serving_size
          );
          const newServingSize = toPositiveNumber(currentVariant.serving_size);

          if (baseServingSize !== null && newServingSize !== null) {
            const ratio =
              (newServingSize * trustedBaseFactor) / baseServingSize;
            newVariant = scaleVariantNutrition(
              trustedConversionBaseVariant,
              ratio
            );
          }
          newVariant.serving_size = currentVariant.serving_size;
          newVariant.serving_unit = newUnit;
          metaPatch.manualUnitConversionPending = false;
          newVariant.is_locked = autoScaleIntentForVariant;
        } else if (
          !manualConversionPendingForVariant &&
          directFactor !== null
        ) {
          newVariant = scaleVariantNutrition(currentVariant, directFactor);
          newVariant.serving_size = currentVariant.serving_size;
          newVariant.serving_unit = newUnit;
          metaPatch.manualUnitConversionPending = false;
          newVariant.is_locked = autoScaleIntentForVariant;
        } else {
          const canAiConvert =
            aiEstimatesAvailable &&
            canOfferAiConversionForUnits([oldUnit, trustedBaseUnit], newUnit);
          toast(buildManualConversionToast());
          metaPatch.manualUnitConversionPending = true;
          // Honor auto-scale only when this swap can be auto-converted; incompatible swaps clear it.
          newVariant.is_locked = canAiConvert
            ? autoScaleIntentForVariant
            : false;
        }
      }
    }

    if (field === 'is_default' && value === true) {
      updatedVariants.forEach((v, i) => {
        if (i !== index) v.is_default = false;
      });
    }

    if (
      field === 'serving_size' &&
      newVariant.is_locked &&
      !readMeta('manualUnitConversionPending')
    ) {
      const scalingBaseVariant =
        updatedServingSizeScalingBaseVariants[index] ?? currentVariant;
      if (!scalingBaseVariant) {
        error(
          loggingLevel,
          'Could not find serving-size scaling base variant at index:',
          index
        );
        return;
      }
      const baseServingSize = toPositiveNumber(scalingBaseVariant.serving_size);
      const nextServingSize = toPositiveNumber(value);
      if (baseServingSize !== null && nextServingSize !== null) {
        const ratio = nextServingSize / baseServingSize;
        newVariant = scaleVariantNutrition(scalingBaseVariant, ratio, 4);
        newVariant.serving_size = nextServingSize;
      }
    } else if (
      field !== 'serving_unit' ||
      !readMeta('manualUnitConversionPending')
    ) {
      updatedServingSizeScalingBaseVariants[index] = deepClone(newVariant);
      setServingSizeScalingBaseVariants(updatedServingSizeScalingBaseVariants);
      // originalVariants is the AI anchor and must stay frozen while a manual conversion is pending.
      if (
        newVariant.source !== 'ai_estimate' &&
        !readMeta('manualUnitConversionPending')
      ) {
        updatedOriginalVariants[index] = deepClone(newVariant);
        setOriginalVariants(updatedOriginalVariants);
      }
    }

    const replacedVariant = newVariant;
    setVariants(
      updatedVariants.map((variant, i) =>
        i === index ? replacedVariant : variant
      )
    );
    if (Object.keys(metaPatch).length > 0) {
      setVariantMeta((prev) =>
        prev.map((m, i) => (i === index ? { ...m, ...metaPatch } : m))
      );
    }
  };

  // Fill a custom nutrient's value across every variant from the matching
  // provider field (kept per-variant on provider_nutrients, already scaled).
  // Called when a user adds an alias / creates a nutrient from the provider
  // nutrient viewer, so the food being imported reflects it immediately.
  // Records the match so it survives the variant rebuild the create/update
  // triggers (custom nutrient list refetch), and applies it now in single
  // setState passes to avoid stale-state overwrites across variants.
  const applyProviderNutrientMatch = (
    nutrientName: string,
    providerLabel: string,
    nutrientUnit?: string
  ) => {
    pendingProviderMatchesRef.current.set(nutrientName, {
      label: providerLabel,
      unit: nutrientUnit,
    });
    setVariants((prev) => applyProviderMatchesToVariants(prev));
    setOriginalVariants((prev) => applyProviderMatchesToVariants(prev));
    setServingSizeScalingBaseVariants((prev) =>
      applyProviderMatchesToVariants(prev)
    );
  };

  // Apply an AI-estimated conversion to a row. Anchor is always the food's
  // default variant (so AI estimates don't compound on prior AI values); when
  // the row IS the default, fall back to originalVariants[default] (the
  // pre-swap snapshot — the default's serving_unit is the post-swap target
  // and not a valid anchor). Scaling = estimate.estimatedAmount / anchor.serving_size;
  // we preserve the row's serving_size rather than canonicalize to 1, and
  // restore is_locked from the row's saved auto-scale intent.
  const applyAiEstimate = useCallback(
    (index: number, estimate: AiEstimateData) => {
      const defaultIndex = variants.findIndex((v) => v.is_default);
      const fallbackDefaultIndex = defaultIndex !== -1 ? defaultIndex : 0;
      const isSwappingDefault = index === fallbackDefaultIndex;
      const anchorVariant = isSwappingDefault
        ? originalVariants[fallbackDefaultIndex]
        : variants[fallbackDefaultIndex];
      if (!anchorVariant) return;

      const baseSize = toPositiveNumber(anchorVariant.serving_size);
      if (baseSize === null) {
        toast({
          title: t(
            'hooks.useFoodForm.setTheDefaultVariantFirst',
            'Set the default variant first'
          ),
          description: t(
            'hooks.useFoodForm.theDefaultVariantNeedsA',
            'The default variant needs a positive serving size before AI can estimate other units.'
          ),
          variant: 'destructive',
        });
        return;
      }

      const ratio = estimate.estimatedAmount / baseSize;
      const scaled = scaleVariantNutrition(anchorVariant, ratio);
      const currentVariant = variants[index];
      if (!currentVariant) return;
      const autoScaleIntentForVariant =
        currentVariant.is_locked ??
        variantMeta[index]?.autoScaleIntent ??
        false;

      const aiEstimatedVariant = {
        ...currentVariant,
        calories: scaled.calories,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
        saturated_fat: scaled.saturated_fat,
        polyunsaturated_fat: scaled.polyunsaturated_fat,
        monounsaturated_fat: scaled.monounsaturated_fat,
        trans_fat: scaled.trans_fat,
        cholesterol: scaled.cholesterol,
        sodium: scaled.sodium,
        potassium: scaled.potassium,
        dietary_fiber: scaled.dietary_fiber,
        sugars: scaled.sugars,
        vitamin_a: scaled.vitamin_a,
        vitamin_c: scaled.vitamin_c,
        calcium: scaled.calcium,
        iron: scaled.iron,
        caffeine_mg: scaled.caffeine_mg,
        water_ml: scaled.water_ml,
        alcohol_g: scaled.alcohol_g,
        added_sugars: scaled.added_sugars,
        // Not scaled -- see UNSCALED_NUTRIENT_FIELDS.
        abv_percent: scaled.abv_percent,
        custom_nutrients: scaled.custom_nutrients
          ? { ...scaled.custom_nutrients }
          : currentVariant.custom_nutrients,
        is_locked: autoScaleIntentForVariant,
        source: 'ai_estimate' as const,
        ai_confidence: estimate.confidence,
      };

      setVariants((prev) => {
        const next = [...prev];
        if (!next[index]) return prev;
        next[index] = aiEstimatedVariant;
        return next;
      });

      setServingSizeScalingBaseVariants((prev) => {
        const next = [...prev];
        next[index] = deepClone(aiEstimatedVariant);
        return next;
      });

      setVariantMeta((prev) =>
        prev.map((m, i) =>
          i === index
            ? {
                ...m,
                autoScaleIntent: aiEstimatedVariant.is_locked ?? false,
                manualUnitConversionPending: false,
                aiEstimatedUnit: aiEstimatedVariant.serving_unit,
              }
            : m
        )
      );
    },
    [variants, originalVariants, variantMeta, t]
  );

  const updateField = (
    field: string,
    value: string | boolean | number | null | undefined
  ) => {
    if (field === 'shared_with_public') shareTouched.current = true;
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  /**
   * Applies freshly fetched source data to the open form in place: the food's
   * name/brand and the default variant's serving and nutrition. Nothing is
   * persisted until the user saves; saving then routes through the normal
   * post-save sync prompt so logged diary entries can optionally be updated.
   *
   * Non-default variants are scaled snapshots of the default (the app creates
   * them via unit conversion / serving-size edits), so the refresh re-derives
   * them from the refreshed default to keep every variant consistent.
   */
  const applyProviderRefresh = useCallback(
    (refreshed: Food) => {
      setFormData((prev) => ({
        ...prev,
        name: refreshed.name || prev.name,
        brand: refreshed.brand || prev.brand,
        nutri_score_category:
          refreshed.nutri_score_category ?? prev.nutri_score_category,
      }));

      const incoming = refreshed.default_variant;
      if (!incoming) return;

      const incomingForm = foodVariantToFormVariant(incoming);
      const patch: Partial<GroupedFormFoodVariant> = {
        serving_size: incoming.serving_size,
        serving_unit: incoming.serving_unit,
      };
      // Mirror a fresh import: overwrite every source field, including the
      // ones the source does not provide. foodVariantToFormVariant maps 0
      // (the server's "not provided" marker) to undefined, so assigning
      // unconditionally also clears values that predate this refresh —
      // previously those kept their stale values because the undefined
      // check below would have skipped them.
      for (const nutrient of nutrientFields) {
        patch[nutrient] = incomingForm[nutrient];
      }
      patch.glycemic_index = sanitizeGlycemicIndexFrontend(
        incoming.glycemic_index
      );

      let defaultIndex = -1;
      const nextVariants = variants.map((variant, index) => {
        if (!variant.is_default) return variant;
        defaultIndex = index;
        return {
          ...variant,
          ...patch,
          // Refreshed values replace any AI estimate on this variant.
          ...(variant.source === 'ai_estimate'
            ? { source: 'imported' as const, ai_confidence: null }
            : {}),
        };
      });
      if (defaultIndex === -1) return;

      const merged = nextVariants[defaultIndex];
      if (!merged) return;
      // Re-derive non-default variants from the refreshed default so every
      // variant stays consistent — the app is the scaling authority.
      const rescaledVariants = rescaleVariantsFromRefreshedDefault(
        nextVariants,
        merged
      );
      setVariants(rescaledVariants);
      setOriginalVariants((orig) =>
        orig.map((o, i) => {
          const target = rescaledVariants[i];
          if (!target) return o;
          return i === defaultIndex ? { ...o, ...merged } : { ...o, ...target };
        })
      );
      setLoadedVariants((loaded) =>
        loaded.map((l, i) => {
          if (!l) return l;
          const target = rescaledVariants[i];
          if (!target) return l;
          return i === defaultIndex ? { ...l, ...merged } : { ...l, ...target };
        })
      );
      // Update the serving-size scaling bases so post-refresh serving-size
      // edits scale from the refreshed values.
      setServingSizeScalingBaseVariants((prev) =>
        prev.map((b, i) => {
          const target = rescaledVariants[i];
          if (!target) return b;
          return i === defaultIndex ? deepClone(merged) : deepClone(target);
        })
      );
      // Refreshed values are no longer an AI estimate, so drop its unit badge.
      setVariantMeta((meta) =>
        meta.map((m, i) =>
          i === defaultIndex ? { ...m, aiEstimatedUnit: null } : m
        )
      );
    },
    [variants]
  );

  const validateBeforeSave = useCallback(() => {
    const newVariantErrors = variants.map((v) =>
      isNaN(Number(v.serving_size)) || Number(v.serving_size) <= 0
        ? 'Serving size must be a positive number.'
        : ''
    );
    setVariantMeta((prev) =>
      prev.map((m, i) => ({ ...m, error: newVariantErrors[i] ?? '' }))
    );

    if (newVariantErrors.some((entry) => entry !== '')) {
      toast({
        title: t('hooks.useFoodForm.validationError', 'Validation Error'),
        description: t(
          'hooks.useFoodForm.pleaseCorrectTheErrorsIn',
          'Please correct the errors in the unit variants.'
        ),
        variant: 'destructive',
      });
      return false;
    }

    const defaultCount = variants.filter((v) => v.is_default).length;
    if (defaultCount === 0) {
      toast({
        title: t('hooks.useFoodForm.validationError', 'Validation Error'),
        description: t(
          'hooks.useFoodForm.atLeastOneVariantMust',
          'At least one variant must be marked as the default unit.'
        ),
        variant: 'destructive',
      });
      return false;
    }
    if (defaultCount > 1) {
      toast({
        title: t('hooks.useFoodForm.validationError', 'Validation Error'),
        description: t(
          'hooks.useFoodForm.onlyOneVariantCanBe',
          'Only one variant can be marked as the default unit.'
        ),
        variant: 'destructive',
      });
      return false;
    }

    const barcode = formData.barcode ? formData.barcode.trim() : '';
    if (barcode && !parseBarcode(barcode)) {
      toast({
        title: t('hooks.useFoodForm.validationError', 'Validation Error'),
        description: t(
          'hooks.useFoodForm.barcodeFormat',
          'Use 8 to 14 digits, or 4 to 48 letters and digits.'
        ),
        variant: 'destructive',
      });
      return false;
    }

    return true;
  }, [variants, formData.barcode, t]);

  const persistFood = useCallback(async () => {
    if (!user) return;

    setLoading(true);
    try {
      // Split the ordered picker list into the wire format: an order array
      // with __new__<n> placeholders, plus the files in matching index order.
      const { order: imageOrder, files: imageFiles } =
        splitPickerImages(imageItems);

      const foodData: Food = {
        id: food?.id || partiallySavedFoodRef.current?.id || '',
        name: formData.name,
        brand: formData.brand,
        is_quick_food: formData.is_quick_food,
        // A quick-added food is not kept, so it is never shared.
        shared_with_public: formData.is_quick_food
          ? false
          : formData.shared_with_public,
        is_custom: true,
        barcode: formData.barcode.trim() || null,
        // Always send the key, even when empty: the server treats an omitted
        // `notes` as "leave unchanged", so clearing a note must send null.
        notes: formData.notes.trim() || null,
        // Null, not undefined, so clearing a value reaches the server.
        fruit_veg_legume_percent: formData.fruit_veg_legume_percent ?? null,
        nutri_score_category: formData.nutri_score_category,
        provider_external_id: food?.provider_external_id,
        provider_type: food?.provider_type,
        provider_verified: food?.provider_verified,
        // Placeholders mark where each staged file belongs in the final order.
        images: imageOrder,
      };

      const expandedVariants: FormFoodVariant[] = [];
      const managedPortions: ManagedFoodPortion[] = [];

      resolvedVariants.forEach((variant, index) => {
        const { equivalents, ...baseVariant } = variant;
        if (managedPortionRows[index]) {
          managedPortions.push(
            variant.id
              ? { id: variant.id }
              : { draftIndex: expandedVariants.length }
          );
        }
        expandedVariants.push(baseVariant as FormFoodVariant);

        if (equivalents && equivalents.length > 0) {
          equivalents.forEach((eq) => {
            expandedVariants.push({
              ...baseVariant,
              id: eq.id,
              is_default: false,
              serving_size: eq.serving_size,
              serving_unit: eq.serving_unit,
            } as FormFoodVariant);
          });
        }
      });

      const savedFood = await saveFood({
        foodData,
        variants: expandedVariants.map((v) => {
          const mapped = formVariantToFoodVariant(v);
          if (carbDisplayBasis !== 'excluding_fiber') return mapped;
          const canonical = mapped.id
            ? canonicalCarbsByIdRef.current.get(mapped.id)
            : undefined;
          if (
            canonical &&
            mapped.carbs ===
              toDisplayCarbs(
                canonical.carbs,
                canonical.dietary_fiber,
                carbDisplayBasis
              ) &&
            mapped.dietary_fiber === canonical.dietary_fiber
          ) {
            return {
              ...mapped,
              carbs: canonical.carbs ?? mapped.carbs,
            };
          }
          return {
            ...mapped,
            carbs: toStoredTotalCarbs(
              mapped.carbs,
              mapped.dietary_fiber,
              carbDisplayBasis
            ),
          };
        }),
        userId: user.id,
        foodId: food?.id || partiallySavedFoodRef.current?.id,
        createProgress: !food?.id ? createProgressRef.current : undefined,
        managedPortions,
        imageFiles,
        onFoodPersisted: (persistedFood: Food) => {
          partiallySavedFoodRef.current = persistedFood;
          setImageItems(toSavedImages(persistedFood.images));
        },
      });

      const photosChanged = pickerImagesDiffer(imageItems, food?.images);

      // The save consumed the staged files; the server echoes back the final
      // list including their new upload paths.
      setImageItems(toSavedImages(savedFood.images));

      if (food?.id && user?.id === food.user_id) {
        setSavedFoodResult(savedFood);
        setSyncTouchesPhotos(photosChanged);
        setShowSyncConfirmation(true);
      } else {
        if (!food?.id) resetForm();
        onSave(savedFood);
      }
    } catch (err) {
      console.error('Error saving food:', err);
    } finally {
      setLoading(false);
    }
  }, [
    food,
    formData,
    imageItems,
    onSave,
    resetForm,
    saveFood,
    user,
    resolvedVariants,
    managedPortionRows,
    carbDisplayBasis,
  ]);

  const handleBarcodeConflictConfirm = async () => {
    setShowBarcodeConflictConfirmation(false);
    await persistFood();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateBeforeSave()) {
      return;
    }

    const barcode = formData.barcode ? formData.barcode.trim() : '';
    // Separate provider products may intentionally share a barcode. The server
    // deduplicates imports by their explicit source identity instead.
    const isProviderImport =
      !food?.id && !!food?.provider_type && !!food?.provider_external_id;
    if (barcode && !isProviderImport) {
      try {
        const lookup = await queryClient.fetchQuery(
          searchBarcodeV2Options(
            barcode,
            undefined,
            user?.id,
            user?.activeUserId
          )
        );
        if (
          lookup?.source === 'local' &&
          lookup?.food &&
          lookup?.food?.id !== (food?.id || partiallySavedFoodRef.current?.id)
        ) {
          setBarcodeConflictFoodName(lookup.food.name || 'another food');
          setShowBarcodeConflictConfirmation(true);
          return;
        }
      } catch (err) {
        console.error('Barcode conflict check failed:', err);
      }
    }

    await persistFood();
  };

  /**
   * 'none' leaves history alone. 'nutrition' rewrites nutrition and leaves
   * every entry's photo as it is. 'nutrition-and-photos' additionally forces
   * the food's photos onto every entry, replacing photos the user set on
   * individual diary entries — the replaced files are unlinked server-side.
   */
  const handleSyncConfirmation = async (choice: SyncPastEntriesChoice) => {
    if (!savedFoodResult) return;

    if (choice !== 'none') {
      try {
        await updateFoodEntriesSnapshot({
          foodId: savedFoodResult.id,
          syncImages: choice === 'nutrition-and-photos',
        });
      } catch {
        /* toast handled by QueryClient */
      }
    }
    setShowSyncConfirmation(false);
    onSave(savedFoodResult);
    setSavedFoodResult(null);
  };

  const variantErrors = useMemo(
    () => variantMeta.map((m) => m.error),
    [variantMeta]
  );
  const manualUnitConversionPending = useMemo(
    () => variantMeta.map((m) => m.manualUnitConversionPending),
    [variantMeta]
  );
  const hasTrustedCompatibilityBase = useMemo(
    () => variantMeta.map((m) => m.hasTrustedCompatibilityBase),
    [variantMeta]
  );
  const aiEstimatedUnits = useMemo(
    () => variantMeta.map((m) => m.aiEstimatedUnit),
    [variantMeta]
  );

  return {
    formData,
    variants: resolvedVariants,
    managedPortionRows,
    variantErrors,
    loading,
    showSyncConfirmation,
    setShowSyncConfirmation,
    syncTouchesPhotos,
    loadedVariants,
    conversionBaseVariants: originalVariants,
    hasTrustedCompatibilityBase,
    manualUnitConversionPending,
    aiEstimatedUnits,
    platform,
    updateField,
    applyProviderRefresh,
    addVariant,
    addNamedPortion,
    applyTypedUnit,
    foodUnits,
    portionUnit: portionReference
      ? getFoodPortionUnit(portionReference.serving_unit)
      : null,
    duplicateVariant,
    removeVariant,
    updateVariant,
    applyProviderNutrientMatch,
    applyAiEstimate,
    handleSubmit,
    handleSyncConfirmation,
    imageItems,
    setImageItems,
    showBarcodeConflictConfirmation,
    setShowBarcodeConflictConfirmation,
    barcodeConflictFoodName,
    handleBarcodeConflictConfirm,
  };
}
