import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Toast from 'react-native-toast-message';
import { CommonActions } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import {
  REFRESH_SCALABLE_FIELDS,
  getFoodPortionUnit,
  getVariantRefreshRatio,
  parseNamedFoodPortion,
  providerFieldWasReported,
  scaleVariantNutrients,
  toStoredTotalCarbs,
  variantsHaveEquivalentNutrients,
  type FoodHealthScore,
  type ProviderFieldPresenceVariant,
} from '@workspace/shared';
import { useFoodLoggingPreferences } from '../../hooks/useFoodLoggingPreferences';
import {
  saveNamedFoodPortions,
  isCalculatedFoodPortion,
  type EditableFoodPortion,
} from '../../utils/namedFoodPortions';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from '../../components/ActionSheet';
import FoodForm, {
  type FoodFormData,
  type FoodFormSubmitMeta,
} from '../../components/FoodForm';
import Button from '../../components/ui/Button';
import FoodImagePicker from '../../components/FoodImagePicker';
import { ScanNutritionLabelButton } from './ScanNutritionLabelButton';
import { usableFoodImages } from '../../utils/foodImages';
import {
  pickerImagesDiffer,
  splitPickerImages,
  toSavedImages,
  type PickerImage,
} from '../../utils/pickerImages';
import {
  useCreateFoodVariant,
  useFoodVariants,
} from '../../hooks/useFoodVariants';
import { parseOptional } from '../../types/foodInfo';
import {
  createFoodVariant,
  fetchFoodHealthScore,
  fetchFoodVariants,
  deleteFoodVariant,
  refreshFoodFromSource,
  setDefaultFoodVariant,
  updateFoodVariant,
  updateFood,
  updateFoodEntriesSnapshot,
  type CreateFoodVariantPayload,
  type UpdateFoodVariantPayload,
  type UpdateFoodPayload,
} from '../../services/api/foodsApi';
import type { FoodFormScreenProps } from '../FoodFormScreen';
import type { FoodInfoItem } from '../../types/foodInfo';
import type { FoodVariantDetail } from '../../types/foods';
import type {
  EquivalentUnit,
  FoodUnitSelectionResult,
  FoodUnitVariant,
} from '../../types/foodUnitVariants';
import {
  buildLocalUnitVariants,
  buildCreateFoodVariantPayload,
  customNutrientsMatch,
  diffSiblingRows,
  formatServingSizeForDisplay,
  groupEquivalentVariants,
  toEquivalentUnit,
} from '../../utils/foodDetails';
import { formatLocalizedNumber } from '../../localization';
import { localizeFoodUnit } from '../../utils/foodUnitLocalization';
import { parseDecimalInput } from '../../utils/numericInput';
import { useNativeIOSHeadersActive } from '../../services/nativeTabBarPreference';
import {
  useScreenHeader,
  SAVE_LABEL,
  SAVING_LABEL,
} from '../../hooks/useScreenHeader';
import {
  FOOD_VARIANT_FIELDS,
  buildFormValuesFromVariant,
  buildVariantFromFormData,
  buildVariantFromInitialValues,
  confirmDiscardEquivalents,
  confirmSyncPastEntries,
  confirmVariantOverwrite,
  equivalentsDiffer,
  hasFoodFormChanges,
  isBlankEquivalent,
  validateFoodForm,
} from './persistence';
import { invalidateFoodCaches } from '../../hooks/invalidateFoodCache';

type EditFoodParams = Extract<
  FoodFormScreenProps['route']['params'],
  { mode: 'edit-food' }
>;

function buildUpdatedFoodInfo(
  item: FoodInfoItem,
  data: FoodFormData,
  variantId: string,
  healthScore: FoodHealthScore | null
): FoodInfoItem {
  const servingSize = parseDecimalInput(data.servingSize) || item.servingSize;
  const servingUnit = data.servingUnit || item.servingUnit;
  return {
    ...item,
    nutriScoreCategory: data.nutriScoreCategory || null,
    healthScore,
    name: data.name,
    brand: data.brand || null,
    servingSize,
    servingUnit,
    calories: parseDecimalInput(data.calories) || 0,
    protein: parseDecimalInput(data.protein) || 0,
    carbs: parseDecimalInput(data.carbs) || 0,
    fat: parseDecimalInput(data.fat) || 0,
    fiber: parseOptional(data.fiber),
    saturatedFat: parseOptional(data.saturatedFat),
    sodium: parseOptional(data.sodium),
    sugars: parseOptional(data.sugars),
    transFat: parseOptional(data.transFat),
    potassium: parseOptional(data.potassium),
    calcium: parseOptional(data.calcium),
    iron: parseOptional(data.iron),
    cholesterol: parseOptional(data.cholesterol),
    vitaminA: parseOptional(data.vitaminA),
    vitaminC: parseOptional(data.vitaminC),
    caffeineMg: parseOptional(data.caffeineMg),
    waterMl: parseOptional(data.waterMl),
    alcoholG: parseOptional(data.alcoholG),
    addedSugars: parseOptional(data.addedSugars),
    variantId,
  };
}

/** Food form mode that edits a saved food, its variants, equivalents and custom nutrients. */
export function EditFoodMode({
  params,
  navigation,
  routeKey,
}: {
  params: EditFoodParams;
  navigation: FoodFormScreenProps['navigation'];
  routeKey: string;
}) {
  const { item, initialValues, returnKey, foodId, variantId, customNutrients } =
    params;
  const { t } = useTranslation();
  const { carbDisplayBasis } = useFoodLoggingPreferences();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const queryClient = useQueryClient();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // A failed response may still mean the write committed, so a key sent once is
  // sent again on a retry even when the form is back at its initial value.
  const attemptedMetadataKeysRef = useRef(new Set<keyof UpdateFoodPayload>());
  const variantSaveSheetRef = useRef<ActionSheetRef>(null);
  const variantSaveResolveRef = useRef<
    ((choice: 'single' | 'all' | 'new' | 'cancel') => void) | null
  >(null);
  const [variantSaveUnitLabel, setVariantSaveUnitLabel] = useState('');

  const resolveVariantSaveSheet = useCallback(
    (choice: 'single' | 'all' | 'new' | 'cancel') => {
      const resolve = variantSaveResolveRef.current;
      variantSaveResolveRef.current = null;
      resolve?.(choice);
    },
    []
  );

  const promptPairedVariantSave = useCallback((unitLabel: string) => {
    return new Promise<'single' | 'all' | 'new' | 'cancel'>((resolve) => {
      variantSaveResolveRef.current = resolve;
      setVariantSaveUnitLabel(unitLabel);
      variantSaveSheetRef.current?.present();
    });
  }, []);

  const variantSaveSheetItems = useMemo<ActionSheetItem[]>(
    () => [
      {
        key: 'single',
        label: t('foodForm.saveOnlyThisServing', {
          defaultValue: 'Only "{{unitLabel}}"',
          unitLabel: variantSaveUnitLabel,
        }),
        description: t('foodForm.saveOnlyThisServingDesc', {
          defaultValue:
            'Updates only this serving and separates it from the paired ones.',
        }),
        onPress: () => resolveVariantSaveSheet('single'),
      },
      {
        key: 'all',
        label: t('foodForm.saveAllPairedServings', {
          defaultValue: 'All paired servings',
        }),
        description: t('foodForm.saveAllPairedServingsDesc', {
          defaultValue:
            'Updates "{{unitLabel}}" and its paired servings together.',
          unitLabel: variantSaveUnitLabel,
        }),
        onPress: () => resolveVariantSaveSheet('all'),
      },
      {
        key: 'new',
        label: t('foodFormPersistence.saveAsNew', {
          defaultValue: 'Add as new serving',
        }),
        description: t('foodForm.saveAsNewServingDesc', {
          defaultValue: 'Keeps existing servings unchanged and adds a new one.',
        }),
        onPress: () => resolveVariantSaveSheet('new'),
      },
    ],
    [resolveVariantSaveSheet, t, variantSaveUnitLabel]
  );
  const [pickerImages, setPickerImages] = useState<PickerImage[]>(() =>
    toSavedImages(item?.images)
  );

  // Only already-saved photos can be embedded in a note: a staged file exists
  // solely on the device until the food is saved, so it has no path to link to.
  const savedNoteImages = useMemo(
    () =>
      usableFoodImages(
        pickerImages
          .filter((image) => image.kind === 'saved')
          .map((image) => image.path)
      ),
    [pickerImages]
  );
  const imagesChanged = pickerImagesDiffer(pickerImages, item?.images);
  const { createVariant } = useCreateFoodVariant();
  const { variants } = useFoodVariants(foodId, { enabled: true });

  // When the server's score cannot be read, the one shown before the save
  // still holds only if nothing it is scored from changed.
  const scoreAfterSave = async (
    scoringInputsMayChange: boolean
  ): Promise<FoodHealthScore | null> =>
    (await fetchFoodHealthScore(foodId)) ??
    (scoringInputsMayChange ? null : (item.healthScore ?? null));
  const savedUnitVariants = useMemo(
    () => buildLocalUnitVariants(variants),
    [variants]
  );
  const fallbackVariant = useMemo(
    () => buildVariantFromInitialValues(initialValues, variantId),
    [initialValues, variantId]
  );
  const availableUnitVariants = useMemo(
    () =>
      savedUnitVariants.length > 0
        ? savedUnitVariants
        : fallbackVariant
          ? [fallbackVariant]
          : [],
    [fallbackVariant, savedUnitVariants]
  );
  const [pendingUnitSelection, setPendingUnitSelection] =
    useState<FoodUnitSelectionResult | null>(() =>
      fallbackVariant
        ? {
            kind: 'existing',
            variant: fallbackVariant,
          }
        : null
    );
  // initialValues (from FoodFormData) doesn't carry source/ai_confidence, so
  // the fallback selection lands without AI provenance. When the server-backed
  // variants resolve, swap in the matching saved variant so the inline AI
  // badge surfaces on first render (not only after switching units and back).
  if (
    savedUnitVariants.length > 0 &&
    pendingUnitSelection?.kind === 'existing' &&
    pendingUnitSelection.variant.id
  ) {
    const match = savedUnitVariants.find(
      (v) => v.id === pendingUnitSelection.variant.id
    );
    if (match && match !== pendingUnitSelection.variant) {
      setPendingUnitSelection({ ...pendingUnitSelection, variant: match });
    }
  }
  const [currentVariantId, setCurrentVariantId] = useState(variantId);
  const selectionVersionRef = useRef(0);
  const [refreshedHiddenFields, setRefreshedHiddenFields] = useState<{
    variantId: string | undefined;
    polyunsaturated_fat?: number;
    monounsaturated_fat?: number;
    glycemic_index?: string;
  } | null>(null);
  const initialServingSize = parseDecimalInput(initialValues.servingSize ?? '');
  const liveServingRef = useRef({
    servingSize: initialValues.servingSize ?? '',
    preciseServingSize: Number.isFinite(initialServingSize)
      ? initialServingSize
      : null,
    servingUnit: initialValues.servingUnit ?? '',
  });
  const liveFiberRef = useRef<number | null>(
    parseDecimalInput(initialValues.fiber ?? '')
  );
  const handleServingChange = useCallback(
    (
      servingSize: string,
      servingUnit: string,
      scaleRatio: number | null,
      preciseServingSize: number | null
    ) => {
      liveServingRef.current = {
        servingSize,
        preciseServingSize,
        servingUnit,
      };
      if (scaleRatio === null || scaleRatio === 1) return;
      setRefreshedHiddenFields((current) => {
        if (!current) return current;
        const scale = (value: number | undefined): number | undefined =>
          value === undefined
            ? undefined
            : Number((value * scaleRatio).toFixed(4));
        return {
          ...current,
          polyunsaturated_fat: scale(current.polyunsaturated_fat),
          monounsaturated_fat: scale(current.monounsaturated_fat),
        };
      });
    },
    []
  );
  const handleFiberChange = useCallback(
    (_fiber: string, preciseFiber: number | null) => {
      liveFiberRef.current = preciseFiber;
    },
    []
  );
  const [refreshPatch, setRefreshPatch] = useState<{
    revision: number;
    values: Partial<FoodFormData>;
  } | null>(null);
  const refreshRevisionRef = useRef(0);
  const carbDisplayBasisRef = useRef(carbDisplayBasis);
  useEffect(() => {
    carbDisplayBasisRef.current = carbDisplayBasis;
  }, [carbDisplayBasis]);
  const stagedRefreshCarbBasisRef = useRef<typeof carbDisplayBasis | null>(
    null
  );
  const [isRefreshingFromSource, setIsRefreshingFromSource] = useState(false);
  const [variantBaselineValues, setVariantBaselineValues] = useState<
    Partial<FoodFormData>
  >(() => {
    if (fallbackVariant) {
      return buildFormValuesFromVariant(fallbackVariant, carbDisplayBasis);
    }

    return initialValues;
  });
  const [currentCustomNutrients, setCurrentCustomNutrients] = useState<
    Record<string, string | number> | null | undefined
  >(customNutrients);

  const sourceProviderType = item?.provider_type ?? null;
  const sourceProviderExternalId = item?.provider_external_id ?? null;
  const canRefreshFromSource = Boolean(
    sourceProviderType && sourceProviderExternalId
  );

  const handleRefreshFromSource = useCallback(async () => {
    if (!foodId || isRefreshingFromSource || isSubmitting) return;
    const requestVariantId = currentVariantId;
    const requestSelectionVersion = selectionVersionRef.current;
    const servingAtStart = liveServingRef.current;
    const carbDisplayBasisAtStart = carbDisplayBasisRef.current;
    setIsRefreshingFromSource(true);
    try {
      const { food: refreshed } = await refreshFoodFromSource(foodId);
      const carbBasisChanged =
        carbDisplayBasisRef.current !== carbDisplayBasisAtStart;
      if (
        selectionVersionRef.current !== requestSelectionVersion ||
        carbBasisChanged ||
        liveServingRef.current.servingSize !== servingAtStart.servingSize ||
        liveServingRef.current.preciseServingSize !==
          servingAtStart.preciseServingSize ||
        liveServingRef.current.servingUnit !== servingAtStart.servingUnit
      ) {
        Toast.show({
          type: 'error',
          text1: carbBasisChanged
            ? t('foodForm.refreshBasisStale', {
                defaultValue:
                  'Carbohydrate display changed while refreshing. Try again.',
              })
            : t('foodForm.refreshStale', {
                defaultValue:
                  'The serving changed while refreshing. Try again.',
              }),
        });
        return;
      }
      const providerVariant = refreshed.default_variant;
      const baseVariant =
        savedUnitVariants.find((variant) => variant.id === requestVariantId) ??
        fallbackVariant;
      const existingSize =
        (servingAtStart.preciseServingSize ??
          parseDecimalInput(servingAtStart.servingSize)) ||
        parseDecimalInput(
          String(baseVariant?.serving_size ?? initialValues.servingSize ?? '')
        );
      const existingUnit = (
        servingAtStart.servingUnit.trim() ||
        baseVariant?.serving_unit ||
        initialValues.servingUnit ||
        ''
      ).trim();
      if (
        !providerVariant ||
        !baseVariant ||
        !(existingSize > 0) ||
        !existingUnit
      ) {
        Toast.show({
          type: 'error',
          text1: t('foodForm.refreshFromSourceFailed', {
            defaultValue: 'Could not refresh food from source.',
          }),
        });
        return;
      }
      const providerType = refreshed.provider_type ?? sourceProviderType;
      const providerVariantInput =
        providerVariant as unknown as ProviderFieldPresenceVariant;
      const providerVariantRecord = providerVariant as unknown as Record<
        string,
        unknown
      >;
      const coreFields = ['calories', 'protein', 'carbs', 'fat'] as const;
      const coreNutritionMissing =
        refreshed.has_core_nutrition === false ||
        refreshed.has_calories === false ||
        coreFields.some((field) => {
          const value = providerVariantRecord[field];
          return (
            !providerFieldWasReported(
              field,
              providerVariantInput,
              providerType
            ) ||
            typeof value !== 'number' ||
            !Number.isFinite(value)
          );
        });
      if (coreNutritionMissing) {
        Toast.show({
          type: 'error',
          text1: t('foodForm.refreshFromSourceFailed', {
            defaultValue: 'Could not refresh food from source.',
          }),
        });
        return;
      }
      const savedBaseSize = parseDecimalInput(
        String(baseVariant.serving_size ?? '')
      );
      const savedBaseUnit = String(baseVariant.serving_unit ?? '').trim();
      const equivalentPeers =
        savedBaseSize !== null &&
        savedBaseSize > 0 &&
        existingUnit === savedBaseUnit
          ? savedUnitVariants
              .filter(
                (candidate) =>
                  candidate.id !== baseVariant.id &&
                  variantsHaveEquivalentNutrients(baseVariant, candidate)
              )
              .map((candidate) => {
                const peerSize = parseDecimalInput(
                  String(candidate.serving_size ?? '')
                );
                if (peerSize === null || peerSize <= 0) return candidate;
                return {
                  ...candidate,
                  serving_size: Number(
                    ((peerSize * existingSize) / savedBaseSize).toFixed(4)
                  ),
                };
              })
          : [];
      const converted = getVariantRefreshRatio(
        {
          serving_size: providerVariant.serving_size,
          serving_unit: providerVariant.serving_unit,
        },
        { serving_size: existingSize, serving_unit: existingUnit },
        equivalentPeers
      );
      if (!converted) {
        Toast.show({
          type: 'error',
          text1: t('foodForm.refreshUnitMismatch', {
            defaultValue:
              "Cannot convert the source serving to this food's serving unit.",
          }),
        });
        return;
      }
      const reportedProviderVariant = { ...providerVariantRecord };
      for (const field of REFRESH_SCALABLE_FIELDS) {
        if (
          !providerFieldWasReported(field, providerVariantInput, providerType)
        ) {
          delete reportedProviderVariant[field];
        }
      }
      const scaled = scaleVariantNutrients(
        reportedProviderVariant as unknown as FoodUnitVariant,
        converted.ratio
      );
      const existingCustom =
        currentCustomNutrients ?? baseVariant.custom_nutrients ?? null;
      const providerCustom = (scaled.custom_nutrients ?? {}) as Record<
        string,
        string | number
      >;
      const mergedCustom: Record<string, string | number> = {
        ...(existingCustom ?? {}),
        ...providerCustom,
      };
      const nextVariant: FoodUnitVariant = {
        ...baseVariant,
        ...scaled,
        id: baseVariant.id,
        food_id: baseVariant.food_id,
        is_default: baseVariant.is_default,
        serving_size: existingSize,
        serving_unit: existingUnit,
        custom_nutrients:
          Object.keys(mergedCustom).length > 0
            ? mergedCustom
            : baseVariant.custom_nutrients,
      };
      const scaledRecord = scaled as Record<string, unknown>;
      const reportedScaled = (field: string): boolean =>
        Object.prototype.hasOwnProperty.call(scaledRecord, field) &&
        scaledRecord[field] !== undefined;
      const providerReportedCarbs = reportedScaled('carbs');
      const providerReportedFiber = reportedScaled('dietary_fiber');
      const providerCarbs =
        typeof scaledRecord.carbs === 'number' &&
        Number.isFinite(scaledRecord.carbs)
          ? scaledRecord.carbs
          : null;
      const refreshedTotalCarbs = providerReportedCarbs
        ? providerCarbs
        : typeof nextVariant.carbs === 'number'
          ? nextVariant.carbs
          : null;
      // Use submission-precision fiber (provider value when reported, else the
      // live draft value) so saving reconstructs the refreshed total.
      const effectiveCarbsFiber = providerReportedFiber
        ? (nextVariant.dietary_fiber ?? 0)
        : (liveFiberRef.current ?? 0);
      const carbsFiberConflict =
        carbDisplayBasis === 'excluding_fiber' &&
        (providerReportedCarbs || providerReportedFiber) &&
        refreshedTotalCarbs !== null &&
        effectiveCarbsFiber > refreshedTotalCarbs;
      const nextValues = buildFormValuesFromVariant(
        { ...nextVariant, dietary_fiber: effectiveCarbsFiber },
        carbDisplayBasis
      );
      // Only fields the provider actually reported update the live draft;
      // unsaved edits to omitted fields and Notes stay untouched.
      const refreshedValues: Partial<FoodFormData> = {};
      const copyField = <
        K extends Exclude<keyof FoodFormData, 'nutriScoreCategory'>,
      >(
        formField: K,
        reported: boolean
      ): void => {
        if (reported && nextValues[formField] !== undefined) {
          refreshedValues[formField] = nextValues[formField] as FoodFormData[K];
        }
      };
      copyField('calories', reportedScaled('calories'));
      copyField('protein', reportedScaled('protein'));
      copyField(
        'carbs',
        (providerReportedCarbs || providerReportedFiber) && !carbsFiberConflict
      );
      copyField('fat', reportedScaled('fat'));
      copyField('fiber', providerReportedFiber && !carbsFiberConflict);
      copyField('saturatedFat', reportedScaled('saturated_fat'));
      copyField('transFat', reportedScaled('trans_fat'));
      copyField('sodium', reportedScaled('sodium'));
      copyField('sugars', reportedScaled('sugars'));
      copyField('potassium', reportedScaled('potassium'));
      copyField('cholesterol', reportedScaled('cholesterol'));
      copyField('calcium', reportedScaled('calcium'));
      copyField('iron', reportedScaled('iron'));
      copyField('vitaminA', reportedScaled('vitamin_a'));
      copyField('vitaminC', reportedScaled('vitamin_c'));
      copyField('caffeineMg', reportedScaled('caffeine_mg'));
      copyField('waterMl', reportedScaled('water_ml'));
      copyField('alcoholG', reportedScaled('alcohol_g'));
      copyField('addedSugars', reportedScaled('added_sugars'));
      if (typeof refreshed.name === 'string' && refreshed.name.trim()) {
        refreshedValues.name = refreshed.name;
      }
      if (typeof refreshed.brand === 'string' && refreshed.brand.trim()) {
        refreshedValues.brand = refreshed.brand;
      }
      if (typeof refreshed.nutri_score_category === 'string') {
        refreshedValues.nutriScoreCategory =
          refreshed.nutri_score_category as FoodFormData['nutriScoreCategory'];
      }
      setRefreshedHiddenFields((previous) => {
        const sameVariant = previous?.variantId === requestVariantId;
        return {
          variantId: requestVariantId,
          polyunsaturated_fat: reportedScaled('polyunsaturated_fat')
            ? nextVariant.polyunsaturated_fat
            : sameVariant
              ? previous?.polyunsaturated_fat
              : undefined,
          monounsaturated_fat: reportedScaled('monounsaturated_fat')
            ? nextVariant.monounsaturated_fat
            : sameVariant
              ? previous?.monounsaturated_fat
              : undefined,
          glycemic_index: nextVariant.glycemic_index,
        };
      });
      if (
        Object.prototype.hasOwnProperty.call(refreshedValues, 'carbs') ||
        Object.prototype.hasOwnProperty.call(refreshedValues, 'fiber')
      ) {
        stagedRefreshCarbBasisRef.current = carbDisplayBasisAtStart;
      }
      refreshRevisionRef.current += 1;
      setRefreshPatch({
        revision: refreshRevisionRef.current,
        values: refreshedValues,
      });
      if (Object.keys(providerCustom).length > 0) {
        // Only provider-reported keys replace the live draft; edits made to
        // other custom nutrients while the request was pending stay intact.
        setCurrentCustomNutrients((current) => ({
          ...(current ?? baseVariant.custom_nutrients ?? {}),
          ...providerCustom,
        }));
      }
      const providerImage =
        refreshed.images?.[0] ||
        refreshed.image_source_url ||
        refreshed.image_url;
      if (providerImage) {
        setPickerImages((current) =>
          current.length === 0 ? toSavedImages([providerImage]) : current
        );
      }
      if (carbsFiberConflict) {
        Toast.show({
          type: 'error',
          text1: t('foodForm.refreshCarbsFiberConflict', {
            defaultValue: 'Carbohydrates were not refreshed',
          }),
          text2: t('foodForm.refreshCarbsFiberConflictHint', {
            defaultValue:
              'The refreshed carbohydrates are lower than the fiber value kept for this food, so they could not be reconciled. Carbohydrates and fiber were left unchanged.',
          }),
        });
      } else {
        Toast.show({
          type: 'success',
          text1: t('foodForm.refreshedFromSource', {
            defaultValue: 'Refreshed from source',
          }),
          text2: t('foodForm.refreshedFromSourceReview', {
            defaultValue: 'Review the values and save to apply.',
          }),
        });
      }
    } catch {
      Toast.show({
        type: 'error',
        text1: t('foodForm.refreshFromSourceFailed', {
          defaultValue: 'Could not refresh food from source.',
        }),
      });
    } finally {
      setIsRefreshingFromSource(false);
    }
  }, [
    carbDisplayBasis,
    currentCustomNutrients,
    currentVariantId,
    fallbackVariant,
    foodId,
    initialValues,
    isRefreshingFromSource,
    isSubmitting,
    savedUnitVariants,
    sourceProviderType,
    t,
  ]);

  const [portionDraft, setPortionDraft] = useState<EditableFoodPortion[]>([]);
  const [portionSeeded, setPortionSeeded] = useState(false);
  const [portionBaselineIds, setPortionBaselineIds] = useState<string[]>([]);
  const attemptedPortionUnits = useRef(new Set<string>());
  if (variants && !portionSeeded) {
    setPortionSeeded(true);
    setPortionBaselineIds(
      variants
        .filter((variant) => parseNamedFoodPortion(variant.serving_unit))
        .map((variant) => variant.id)
    );
    setPortionDraft(
      variants.flatMap((variant) => {
        const definition = parseNamedFoodPortion(variant.serving_unit);
        if (!definition) return [];
        const metricReferences = variants.filter(
          (reference) =>
            getFoodPortionUnit(reference.serving_unit) === definition.unit
        );
        const reference =
          metricReferences.find((reference) => reference.id === variantId) ??
          metricReferences.find((reference) => reference.is_default) ??
          metricReferences[0];
        return [
          {
            ...definition,
            id: variant.id,
            preserveNutrition:
              !reference || !isCalculatedFoodPortion(reference, variant),
          },
        ];
      })
    );
  }

  const groups = useMemo(
    () =>
      groupEquivalentVariants(
        variants?.filter(
          (variant) =>
            !parseNamedFoodPortion(variant.serving_unit) ||
            variant.id === currentVariantId
        )
      ),
    [variants, currentVariantId]
  );
  const activeGroup = useMemo(
    () =>
      groups.find(
        (g) =>
          g.base.id === currentVariantId ||
          g.equivalents.some((eq) => eq.id === currentVariantId)
      ),
    [groups, currentVariantId]
  );
  const otherSiblings = useMemo<EquivalentUnit[]>(() => {
    if (!activeGroup) return [];
    const all: EquivalentUnit[] = [
      toEquivalentUnit(activeGroup.base),
      ...activeGroup.equivalents,
    ];
    return all.filter((eq) => eq.id !== currentVariantId);
  }, [activeGroup, currentVariantId]);

  const [equivalentDraft, setEquivalentDraft] = useState<EquivalentUnit[]>([]);
  const [equivalentBaseline, setEquivalentBaseline] = useState<
    EquivalentUnit[]
  >([]);

  // Seed the editable equivalents from the current variant's siblings whenever
  // the source signature changes. Done during render (instead of in an effect)
  // so the draft matches the active variant on the first render after a switch.
  const seedKey = `${currentVariantId}|${otherSiblings
    .map((eq) => `${eq.id ?? ''}:${eq.serving_size}:${eq.serving_unit}`)
    .join(',')}`;
  const [seededKey, setSeededKey] = useState<string | null>(null);
  if (seededKey !== seedKey) {
    const variantChanged =
      seededKey === null || !seededKey.startsWith(`${currentVariantId}|`);
    setSeededKey(seedKey);
    if (
      variantChanged ||
      !equivalentsDiffer(equivalentDraft, equivalentBaseline)
    ) {
      setEquivalentDraft(otherSiblings);
    } else {
      setEquivalentDraft((prev) =>
        prev.map((eq) => {
          if (eq.id) return eq;
          const saved = otherSiblings.find(
            (s) =>
              Number(s.serving_size) === Number(eq.serving_size) &&
              (s.serving_unit ?? '').trim().toLowerCase() ===
                (eq.serving_unit ?? '').trim().toLowerCase()
          );
          return saved ? { ...eq, id: saved.id } : eq;
        })
      );
    }
    setEquivalentBaseline(otherSiblings);
  }

  const isSavingRef = useRef(false);

  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e) => {
      if (isSavingRef.current) return;
      if (!equivalentsDiffer(equivalentDraft, equivalentBaseline)) return;
      e.preventDefault();
      void confirmDiscardEquivalents().then((ok) => {
        if (ok) navigation.dispatch(e.data.action);
      });
    });
    return unsub;
  }, [navigation, equivalentDraft, equivalentBaseline]);

  const handleUnitSelectionChange = useCallback(
    async (
      selection: FoodUnitSelectionResult
    ): Promise<FoodUnitSelectionResult> => {
      const isSwappingActive =
        selection.kind === 'existing' &&
        selection.variant.id !== currentVariantId;

      if (
        isSwappingActive &&
        equivalentsDiffer(equivalentDraft, equivalentBaseline)
      ) {
        const confirmed = await confirmDiscardEquivalents();
        if (!confirmed) {
          return pendingUnitSelection ?? selection;
        }
      }

      const selectionChanged =
        selection.kind !== 'existing' ||
        selection.variant.id !== currentVariantId;
      if (selectionChanged) {
        selectionVersionRef.current += 1;
        // Keep any staged refresh basis: a unit or variant change can keep or
        // re-derive carbohydrate values from the saved food, so a later display
        // basis change must still block Save until the form is refreshed again.
        setRefreshedHiddenFields(null);
      }
      if (selection.kind === 'existing') {
        setPendingUnitSelection(selection);
        setCurrentVariantId(selection.variant.id ?? variantId);
        setVariantBaselineValues(
          buildFormValuesFromVariant(selection.variant, carbDisplayBasis)
        );
        setCurrentCustomNutrients(selection.variant.custom_nutrients ?? null);
        return selection;
      }
      setPendingUnitSelection(selection);
      // The draft carries the custom nutrients of the variant it was built
      // from, scaled to its serving. Take them even when empty: a conversion
      // can start from a variant with none, and keeping the previous values
      // would save them next to nutrients scaled from another variant.
      setCurrentCustomNutrients(selection.variant.custom_nutrients ?? {});
      return selection;
    },
    [
      variantId,
      currentVariantId,
      equivalentDraft,
      equivalentBaseline,
      pendingUnitSelection,
      carbDisplayBasis,
    ]
  );

  const isDraftSelection = pendingUnitSelection?.kind === 'draft';

  const activeRefreshedFields =
    refreshedHiddenFields?.variantId === currentVariantId
      ? refreshedHiddenFields
      : null;
  const refreshedPolyunsaturatedFat =
    activeRefreshedFields?.polyunsaturated_fat;
  const refreshedMonounsaturatedFat =
    activeRefreshedFields?.monounsaturated_fat;
  const refreshedGlycemicIndex = activeRefreshedFields?.glycemic_index;

  const withRefreshedHiddenFields = useCallback(
    <T extends Partial<FoodUnitVariant>>(variant: T): T => {
      if (!activeRefreshedFields) return variant;
      return {
        ...variant,
        polyunsaturated_fat:
          refreshedPolyunsaturatedFat ?? variant.polyunsaturated_fat,
        monounsaturated_fat:
          refreshedMonounsaturatedFat ?? variant.monounsaturated_fat,
        glycemic_index: refreshedGlycemicIndex ?? variant.glycemic_index,
      };
    },
    [
      activeRefreshedFields,
      refreshedGlycemicIndex,
      refreshedMonounsaturatedFat,
      refreshedPolyunsaturatedFat,
    ]
  );

  const buildFormVariant = useCallback(
    (
      data: FoodFormData,
      selection?: FoodUnitSelectionResult | null,
      customNutrientsForVariant?: Record<string, string | number> | null,
      retainedTotalCarbs?: number
    ) => {
      const variant = buildVariantFromFormData(
        data,
        selection,
        customNutrientsForVariant
      );
      return withRefreshedHiddenFields({
        ...variant,
        carbs:
          retainedTotalCarbs ??
          toStoredTotalCarbs(
            variant.carbs,
            variant.dietary_fiber ?? 0,
            carbDisplayBasis
          ),
      });
    },
    [carbDisplayBasis, withRefreshedHiddenFields]
  );

  const buildGroupNutrition = useCallback(
    (
      data: FoodFormData,
      snapshot: FoodVariantDetail | undefined,
      retainedTotalCarbs?: number
    ): Partial<FoodVariantDetail> => ({
      calories: parseDecimalInput(data.calories) || 0,
      protein: parseDecimalInput(data.protein) || 0,
      carbs:
        retainedTotalCarbs ??
        toStoredTotalCarbs(
          parseDecimalInput(data.carbs) || 0,
          parseOptional(data.fiber) ?? 0,
          carbDisplayBasis
        ),
      fat: parseDecimalInput(data.fat) || 0,
      dietary_fiber: parseOptional(data.fiber),
      saturated_fat: parseOptional(data.saturatedFat),
      sodium: parseOptional(data.sodium),
      sugars: parseOptional(data.sugars),
      trans_fat: parseOptional(data.transFat),
      potassium: parseOptional(data.potassium),
      calcium: parseOptional(data.calcium),
      iron: parseOptional(data.iron),
      cholesterol: parseOptional(data.cholesterol),
      vitamin_a: parseOptional(data.vitaminA),
      vitamin_c: parseOptional(data.vitaminC),
      caffeine_mg: parseOptional(data.caffeineMg),
      water_ml: parseOptional(data.waterMl),
      alcohol_g: parseOptional(data.alcoholG),
      added_sugars: parseOptional(data.addedSugars) ?? null,
      polyunsaturated_fat:
        refreshedPolyunsaturatedFat ?? snapshot?.polyunsaturated_fat,
      monounsaturated_fat:
        refreshedMonounsaturatedFat ?? snapshot?.monounsaturated_fat,
      glycemic_index: refreshedGlycemicIndex ?? snapshot?.glycemic_index,
      custom_nutrients:
        currentCustomNutrients ?? snapshot?.custom_nutrients ?? undefined,
    }),
    [
      carbDisplayBasis,
      currentCustomNutrients,
      refreshedGlycemicIndex,
      refreshedMonounsaturatedFat,
      refreshedPolyunsaturatedFat,
    ]
  );

  const handleSubmit = async (
    data: FoodFormData,
    meta?: FoodFormSubmitMeta
  ) => {
    if (isSubmitting || isRefreshingFromSource) {
      return;
    }
    if (
      stagedRefreshCarbBasisRef.current !== null &&
      stagedRefreshCarbBasisRef.current !== carbDisplayBasisRef.current
    ) {
      Toast.show({
        type: 'error',
        text1: t('foodForm.refreshBasisChanged', {
          defaultValue: 'Carbohydrate display changed since refresh.',
        }),
        text2: t('foodForm.refreshBasisChangedHint', {
          defaultValue:
            'Refresh from source again to review carbohydrates before saving.',
        }),
      });
      return;
    }
    if (!validateFoodForm(data)) {
      return;
    }

    const metricUnit = getFoodPortionUnit(data.servingUnit);
    if (
      portionDraft.some((portion) => !portion.id && portion.unit !== metricUnit)
    ) {
      Toast.show({
        type: 'error',
        text1: t('foodForm.portions.metricReferenceRequired', {
          defaultValue:
            'Select a gram or milliliter serving that matches your new portions.',
        }),
      });
      return;
    }

    const draftSelection =
      pendingUnitSelection?.kind === 'draft' ? pendingUnitSelection : null;
    const retainedTotalCarbs = meta?.retainedTotalCarbs;
    if (!draftSelection && !variants) {
      // Without the current variant list we can't diff sibling rows: the active
      // row would be misclassified as a create and duplicate the existing variant.
      Toast.show({
        type: 'error',
        text1: t('foodForm.loadingDetails', {
          defaultValue: 'Still loading food details. Try again in a moment.',
        }),
      });
      return;
    }

    setIsSubmitting(true);
    try {
      let nextVariantId = currentVariantId;
      let returnedFormData = data;
      let nextVariantBaselineValues = variantBaselineValues;
      let nextCustomNutrients = currentCustomNutrients;

      const attemptedKeys = attemptedMetadataKeysRef.current;
      const metadataChanged = (
        key: keyof UpdateFoodPayload,
        changed: boolean
      ) => changed || attemptedKeys.has(key);
      const foodPayload: UpdateFoodPayload = {};
      if (metadataChanged('name', data.name !== initialValues.name))
        foodPayload.name = data.name;
      if (metadataChanged('brand', data.brand !== initialValues.brand))
        foodPayload.brand = data.brand || '';
      // Key presence is the update signal, so only set `notes` when it really
      // changed; an unchanged save must leave the stored note untouched.
      if (
        metadataChanged(
          'notes',
          (data.notes ?? '') !== (initialValues.notes ?? '')
        )
      )
        foodPayload.notes = (data.notes ?? '').trim() || null;
      if (
        metadataChanged(
          'nutri_score_category',
          data.nutriScoreCategory !== initialValues.nutriScoreCategory
        )
      )
        foodPayload.nutri_score_category = data.nutriScoreCategory || null;
      let scoringInputsMayChange = 'nutri_score_category' in foodPayload;
      // Only send images when they actually changed: the server treats a
      // supplied `images` array as authoritative and deletes anything omitted,
      // so an unchanged round-trip is wasted work at best.
      const imageArgs = imagesChanged
        ? splitPickerImages(pickerImages)
        : undefined;
      const hasFoodMetadataChange =
        Object.keys(foodPayload).length > 0 || imagesChanged;
      const sendFoodMetadata = () => {
        for (const key of Object.keys(
          foodPayload
        ) as (keyof UpdateFoodPayload)[])
          attemptedKeys.add(key);
        return updateFood(foodId, foodPayload, imageArgs);
      };

      let equivalentChangedCount = 0;
      let skipPortionScaling = false;

      const persistPortions = async () => {
        const snapshot = variants?.find(
          (variant) => variant.id === currentVariantId
        );
        const snapshotForPortions =
          snapshot && activeRefreshedFields
            ? {
                ...snapshot,
                polyunsaturated_fat:
                  activeRefreshedFields.polyunsaturated_fat ??
                  snapshot.polyunsaturated_fat,
                monounsaturated_fat:
                  activeRefreshedFields.monounsaturated_fat ??
                  snapshot.monounsaturated_fat,
                glycemic_index:
                  activeRefreshedFields.glycemic_index ??
                  snapshot.glycemic_index,
              }
            : snapshot;
        const canScale = !!metricUnit;
        // Editing a named row changes that row; metric reference edits recalculate
        // all named sizes from the latest values without touching diary snapshots.
        // When "Only this serving" is chosen, keep newly added portions (!id)
        // while leaving existing calculated portions untouched.
        const scalablePortions = portionDraft.filter(
          (portion) =>
            !portion.preserveNutrition &&
            portion.unit === metricUnit &&
            (!skipPortionScaling || !portion.id)
        );
        // Only rows shown in the original draft can be explicitly removed.
        // Refetches must not turn unseen additions into deletions or lose intent.
        const removedIds = portionBaselineIds.filter(
          (id) => !portionDraft.some((portion) => portion.id === id)
        );
        if (
          portionDraft.length === 0 &&
          removedIds.length === 0 &&
          attemptedPortionUnits.current.size === 0
        )
          return;
        if (!canScale && removedIds.length === 0) return;
        const source = {
          ...snapshotForPortions,
          ...buildFormVariant(
            data,
            pendingUnitSelection,
            undefined,
            retainedTotalCarbs
          ),
          custom_nutrients:
            currentCustomNutrients ?? snapshotForPortions?.custom_nutrients,
        };
        if (canScale) {
          for (const portion of scalablePortions)
            attemptedPortionUnits.current.add(
              `${portion.name} (${portion.amount} ${portion.unit})`
            );
        }
        // Include rows created by an earlier partially failed attempt when the
        // user removed them before retrying this same save.
        if (attemptedPortionUnits.current.size > 0) {
          const currentRows = await fetchFoodVariants(foodId);
          removedIds.push(
            ...currentRows
              .filter(
                (variant) =>
                  attemptedPortionUnits.current.has(variant.serving_unit) &&
                  !portionDraft.some(
                    (portion) =>
                      variant.serving_unit ===
                      `${portion.name} (${portion.amount} ${portion.unit})`
                  )
              )
              .map((variant) => variant.id)
          );
        }
        const confirmed = await saveNamedFoodPortions(
          foodId,
          source,
          canScale ? scalablePortions : [],
          removedIds
        );
        queryClient.setQueryData(['foodVariants', foodId], confirmed);
        if (!confirmed.some((variant) => variant.id === nextVariantId)) {
          const fallback =
            confirmed.find((variant) => variant.is_default) ?? confirmed[0];
          if (fallback) {
            nextVariantId = fallback.id;
            returnedFormData = {
              ...data,
              ...buildFormValuesFromVariant(fallback, carbDisplayBasis),
            };
          }
        }
        invalidateFoodCaches(queryClient, foodId);
      };

      if (draftSelection) {
        const createdVariant = await createVariant(
          buildCreateFoodVariantPayload(
            foodId,
            buildFormVariant(
              data,
              draftSelection,
              currentCustomNutrients,
              retainedTotalCarbs
            )
          )
        );
        nextVariantId = createdVariant.id;
        setCurrentVariantId(createdVariant.id);
        setPendingUnitSelection({
          kind: 'existing',
          variant: createdVariant,
        });
        nextVariantBaselineValues = buildFormValuesFromVariant(
          createdVariant,
          carbDisplayBasis
        );
        nextCustomNutrients = createdVariant.custom_nutrients ?? null;
        setVariantBaselineValues(nextVariantBaselineValues);
        setCurrentCustomNutrients(nextCustomNutrients);

        if (hasFoodMetadataChange) {
          await sendFoodMetadata();
        }
        invalidateFoodCaches(queryClient, foodId);
      } else {
        const activeSnapshot = variants?.find((v) => v.id === currentVariantId);
        const groupNutrition = buildGroupNutrition(
          data,
          activeSnapshot,
          retainedTotalCarbs
        );

        const activeRow: Partial<FoodVariantDetail> & { id?: string } = {
          id: currentVariantId,
          food_id: foodId,
          serving_size: parseDecimalInput(data.servingSize) || 0,
          serving_unit: data.servingUnit || 'serving',
          ...groupNutrition,
        };

        const cleanEquivalents = equivalentDraft.filter(
          (eq) => !isBlankEquivalent(eq)
        );
        const siblingRows = cleanEquivalents.map((eq) => ({
          id: eq.id,
          food_id: foodId,
          serving_size: eq.serving_size,
          serving_unit: eq.serving_unit,
          ...groupNutrition,
        }));
        const desired = [activeRow, ...siblingRows];

        const activeGroupIds = new Set<string>();
        if (activeGroup) {
          activeGroupIds.add(activeGroup.base.id);
          activeGroup.equivalents.forEach((eq) => {
            if (eq.id) activeGroupIds.add(eq.id);
          });
        }
        const currentRows: FoodVariantDetail[] = (variants ?? []).filter((v) =>
          activeGroupIds.has(v.id)
        );

        // If the active variant's nutrition changed, ask whether to overwrite
        // the existing variant or save as a new one.
        // Custom nutrients sit outside the form fields; a change to them alone
        // still asks before overwriting the saved variant.
        const activeStoredVariant = variants?.find(
          (v) => v.id === currentVariantId
        );
        const activeStoredCustom = activeStoredVariant?.custom_nutrients;
        const hiddenNutritionChanged =
          (refreshedPolyunsaturatedFat !== undefined &&
            (refreshedPolyunsaturatedFat ?? null) !==
              (activeStoredVariant?.polyunsaturated_fat ?? null)) ||
          (refreshedMonounsaturatedFat !== undefined &&
            (refreshedMonounsaturatedFat ?? null) !==
              (activeStoredVariant?.monounsaturated_fat ?? null)) ||
          (refreshedGlycemicIndex !== undefined &&
            (refreshedGlycemicIndex ?? null) !==
              (activeStoredVariant?.glycemic_index ?? null));
        const nutritionChanged =
          hasFoodFormChanges(
            variantBaselineValues,
            data,
            FOOD_VARIANT_FIELDS
          ) ||
          hiddenNutritionChanged ||
          (currentCustomNutrients != null &&
            !customNutrientsMatch(currentCustomNutrients, activeStoredCustom));
        let effectiveCurrentRows = currentRows;
        let effectiveDesired = desired;
        if (nutritionChanged && currentVariantId) {
          const activeVariant = variants?.find(
            (v) => v.id === currentVariantId
          );
          const unitLabel = activeVariant
            ? `${formatServingSizeForDisplay(activeVariant.serving_size)} ${localizeFoodUnit(activeVariant.serving_unit, t)}`
            : data.servingUnit;
          const choice =
            cleanEquivalents.length > 0
              ? await promptPairedVariantSave(unitLabel)
              : await confirmVariantOverwrite(unitLabel);
          if (choice === 'cancel') {
            setIsSubmitting(false);
            return;
          }
          if (choice === 'single') {
            skipPortionScaling = true;
            effectiveCurrentRows = (variants ?? []).filter(
              (v) => v.id === currentVariantId
            );
            effectiveDesired = [activeRow];
          }
          if (choice === 'new') {
            const pendingSelection =
              pendingUnitSelection?.kind === 'existing'
                ? pendingUnitSelection
                : null;
            const createdVariant = await createVariant(
              buildCreateFoodVariantPayload(
                foodId,
                buildFormVariant(
                  data,
                  pendingSelection,
                  currentCustomNutrients,
                  retainedTotalCarbs
                )
              )
            );
            nextVariantId = createdVariant.id;
            setCurrentVariantId(createdVariant.id);
            setPendingUnitSelection({
              kind: 'existing',
              variant: createdVariant,
            });
            nextVariantBaselineValues = buildFormValuesFromVariant(
              createdVariant,
              carbDisplayBasis
            );
            nextCustomNutrients = createdVariant.custom_nutrients ?? null;
            setVariantBaselineValues(nextVariantBaselineValues);
            setCurrentCustomNutrients(nextCustomNutrients);
            if (hasFoodMetadataChange) {
              await sendFoodMetadata();
            }
            // Create drafted equivalent units only for rows the user added or
            // edited; unchanged baseline rows must not be cloned onto the new
            // variant even if another equivalent row was changed or removed.
            const newSiblings = equivalentDraft.filter((eq) => {
              if (isBlankEquivalent(eq)) return false;
              const match = eq.id
                ? equivalentBaseline.find((base) => base.id === eq.id)
                : undefined;
              if (!match) return true;
              return (
                Number(match.serving_size) !== Number(eq.serving_size) ||
                (match.serving_unit ?? '') !== (eq.serving_unit ?? '')
              );
            });
            if (newSiblings.length > 0) {
              const groupNutrition = buildGroupNutrition(
                data,
                variants?.find((v) => v.id === currentVariantId),
                retainedTotalCarbs
              );
              await Promise.all(
                newSiblings.map((eq) =>
                  createFoodVariant({
                    food_id: foodId,
                    serving_size: eq.serving_size,
                    serving_unit: eq.serving_unit,
                    ...groupNutrition,
                  } as CreateFoodVariantPayload)
                )
              ).catch(() => {
                // The new variant is already saved, so a failed unit must not
                // reach the outer catch: a retry would create a second one.
                Toast.show({
                  type: 'error',
                  text1: t('foodForm.equivalentUnitsFailed', {
                    defaultValue: 'Some equivalent units could not be saved',
                  }),
                });
              });
            }
            invalidateFoodCaches(queryClient, foodId);
            await persistPortions();
            // Skip the diff/overwrite path — new variant is already saved.
            setEquivalentBaseline(equivalentDraft);
            Toast.show({
              type: 'success',
              text1: t('foodForm.savedNewVariant', {
                defaultValue: 'Saved as new variant',
              }),
            });

            // Same prompt as the main path: one rule — every save of a food
            // you own asks before touching diary history.
            const syncChoice = await confirmSyncPastEntries(imagesChanged);
            if (syncChoice !== 'none') {
              try {
                await updateFoodEntriesSnapshot(
                  foodId,
                  undefined,
                  syncChoice === 'nutrition-and-photos'
                );
                invalidateFoodCaches(queryClient, foodId);
                Toast.show({
                  type: 'success',
                  text1: t('foodForm.pastEntriesUpdated', {
                    defaultValue: 'Past entries updated',
                  }),
                });
              } catch {
                Toast.show({
                  type: 'error',
                  text1: t('foodForm.pastEntriesFailed', {
                    defaultValue: 'Could not update past entries',
                  }),
                  text2: t('foodForm.foodSaved', {
                    defaultValue: 'Your food was saved.',
                  }),
                });
              }
            }

            stagedRefreshCarbBasisRef.current = null;

            isSavingRef.current = true;
            navigation.dispatch({
              ...CommonActions.setParams({
                updatedItem: buildUpdatedFoodInfo(
                  item,
                  returnedFormData,
                  nextVariantId,
                  await scoreAfterSave(scoringInputsMayChange)
                ),
                updatedSelectedVariantId: nextVariantId,
              }),
              source: returnKey,
            });
            navigation.goBack();
            return;
          }
          // choice === 'overwrite' / 'all' / 'single': fall through to diff/update path
        }

        const diff = diffSiblingRows(effectiveCurrentRows, effectiveDesired);
        equivalentChangedCount =
          diff.creates.length +
          diff.updates.filter((u) => u.id !== currentVariantId).length +
          diff.deletes.length;

        const isDefaultRow = (id: string) =>
          variants?.find((v) => v.id === id)?.is_default === true;
        const deletingDefault = diff.deletes.some(isDefaultRow);
        if (deletingDefault || diff.updates.some((row) => isDefaultRow(row.id)))
          scoringInputsMayChange = true;
        if (deletingDefault) {
          const deleteSet = new Set(diff.deletes);
          const fallback =
            (currentVariantId && !deleteSet.has(currentVariantId)
              ? variants?.find((v) => v.id === currentVariantId)
              : undefined) ?? variants?.find((v) => !deleteSet.has(v.id));
          if (fallback) {
            await setDefaultFoodVariant(foodId, fallback.id);
          }
        }

        const writes: Promise<unknown>[] = [];

        if (hasFoodMetadataChange) {
          writes.push(sendFoodMetadata());
        }

        for (const row of diff.creates) {
          writes.push(createFoodVariant(row as CreateFoodVariantPayload));
        }
        for (const row of diff.updates) {
          const { id, ...payload } = row;
          writes.push(
            updateFoodVariant(id, payload as UpdateFoodVariantPayload)
          );
        }
        for (const delId of diff.deletes) {
          writes.push(deleteFoodVariant(delId));
        }

        if (writes.length > 0) {
          await Promise.all(writes);
          invalidateFoodCaches(queryClient, foodId);
        }
      }

      await persistPortions();
      if (!skipPortionScaling) {
        setEquivalentBaseline(equivalentDraft);
      }

      Toast.show({
        type: 'success',
        text1:
          equivalentChangedCount > 0
            ? t('foodForm.equivalentUnitsUpdated', {
                count: equivalentChangedCount,
                formattedCount: formatLocalizedNumber(equivalentChangedCount),
                defaultValue:
                  'Saved · {{formattedCount}} equivalent units updated',
                defaultValue_one:
                  'Saved · {{formattedCount}} equivalent unit updated',
                defaultValue_other:
                  'Saved · {{formattedCount}} equivalent units updated',
              })
            : t('foodForm.saved', { defaultValue: 'Saved' }),
      });

      // Past diary entries keep the nutrition snapshot they were logged with.
      // Ask before rewriting that history. Prompted on every save, matching
      // web: one form saves nutrition, name, brand and photo together, so
      // gating on "did nutrition change" would make the prompt appear and
      // disappear for what looks to the user like the same action.
      const syncChoice = await confirmSyncPastEntries(imagesChanged);
      if (syncChoice !== 'none') {
        try {
          await updateFoodEntriesSnapshot(
            foodId,
            undefined,
            syncChoice === 'nutrition-and-photos'
          );
          invalidateFoodCaches(queryClient, foodId);
          Toast.show({
            type: 'success',
            text1: t('foodForm.pastEntriesUpdated', {
              defaultValue: 'Past entries updated',
            }),
          });
        } catch {
          // The food itself saved fine; only the optional sync failed, so say
          // so rather than implying the edit was lost.
          Toast.show({
            type: 'error',
            text1: t('foodForm.pastEntriesFailed', {
              defaultValue: 'Could not update past entries',
            }),
            text2: t('foodForm.foodSaved', {
              defaultValue: 'Your food was saved.',
            }),
          });
        }
      }

      stagedRefreshCarbBasisRef.current = null;

      isSavingRef.current = true;
      navigation.dispatch({
        ...CommonActions.setParams({
          updatedItem: buildUpdatedFoodInfo(
            item,
            returnedFormData,
            nextVariantId,
            await scoreAfterSave(scoringInputsMayChange)
          ),
          updatedSelectedVariantId: nextVariantId,
        }),
        source: returnKey,
      });

      navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('foodForm.updateFailed', {
          defaultValue: 'Could not update food',
        }),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const submitRequestRef = useRef<(() => void) | null>(null);

  const header = useScreenHeader({
    topInset: 'android-only',
    title: t('foodForm.editTitle', { defaultValue: 'Edit Food' }),
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      disabled: isSubmitting,
      identifier: 'food-edit-cancel',
    },
    right: {
      kind: 'primary',
      label: SAVE_LABEL,
      busyLabel: SAVING_LABEL,
      busy: isSubmitting,
      disabled: isSubmitting || isRefreshingFromSource,
      placement: 'native-only',
      onPress: () => submitRequestRef.current?.(),
      identifier: 'food-edit-save',
    },
  });

  return (
    <View className="flex-1 bg-background">
      {header}

      <FoodForm
        carbDisplayBasis={carbDisplayBasis}
        onSubmit={(data, meta) => {
          void handleSubmit(data, meta);
        }}
        submitRequestRef={submitRequestRef}
        initialValues={initialValues}
        onServingChange={handleServingChange}
        onFiberChange={handleFiberChange}
        refreshPatch={refreshPatch}
        nutritionLabelScan={params.pendingNutritionLabelScan}
        submitLabel={SAVE_LABEL}
        showNotes
        noteImages={savedNoteImages}
        isSubmitting={isSubmitting}
        submitDisabled={isRefreshingFromSource}
        hideSubmitButton={usesNativeHeader}
        headerChildren={
          <View className="mb-4">
            {canRefreshFromSource && (
              <Button
                variant="secondary"
                className="mb-3"
                disabled={isSubmitting || isRefreshingFromSource}
                onPress={() => {
                  void handleRefreshFromSource();
                }}
              >
                {isRefreshingFromSource
                  ? t('foodForm.refreshingFromSource', {
                      defaultValue: 'Refreshing…',
                    })
                  : t('foodForm.refreshFromSource', {
                      defaultValue: 'Refresh from source',
                    })}
              </Button>
            )}
            <ScanNutritionLabelButton
              navigation={navigation}
              returnKey={routeKey}
              disabled={isSubmitting}
            />
            <FoodImagePicker
              items={pickerImages}
              onItemsChange={setPickerImages}
              disabled={isSubmitting}
            />
          </View>
        }
        unitSelector={
          availableUnitVariants.length > 0
            ? {
                variants: availableUnitVariants,
                selectedSelection: pendingUnitSelection,
                onUnitSelectionChange: handleUnitSelectionChange,
              }
            : undefined
        }
        equivalents={{
          items: equivalentDraft,
          onChange: setEquivalentDraft,
          disabled: isDraftSelection,
        }}
        portions={{ items: portionDraft, onChange: setPortionDraft }}
        customNutrients={currentCustomNutrients}
        onCustomNutrientsChange={setCurrentCustomNutrients}
      />

      <ActionSheet
        ref={variantSaveSheetRef}
        title={t('foodFormPersistence.saveNutritionTitle', {
          defaultValue: 'Save nutrition',
        })}
        items={variantSaveSheetItems}
        showCancel
        onDismiss={() => resolveVariantSaveSheet('cancel')}
      />
    </View>
  );
}
